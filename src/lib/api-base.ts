import { IS_ANDROID_BUILD } from "./platform";

// Alamat backend untuk webview APK. Pada build produksi APK, alamat ini
// "ditanam" permanen dan tidak dapat diubah pengguna.
// Isi lewat VITE_API_BASE_URL di .env.android.
const configuredBase = String(import.meta.env.VITE_API_BASE_URL || "")
  .trim()
  .replace(/\/+$/, "");

// Cadangan terakhir bila env build kosong, supaya APK produksi tidak pernah
// jatuh ke URL relatif (yang akan menunjuk ke aset lokal WebView).
const PRODUCTION_ANDROID_BASE = "https://app.teamcakra.com";

// Pada build APK produksi, pakai alamat yang ditanam lewat .env.android.
// Jika env kosong, pakai domain produksi sebagai cadangan.
const productionBase =
  IS_ANDROID_BUILD && !import.meta.env.DEV
    ? configuredBase || PRODUCTION_ANDROID_BASE
    : configuredBase;

// Override alamat manual hanya untuk build development. APK produksi selalu
// memakai alamat yang ditanam sehingga tidak ada lagi pengaturan server.
export const ALLOW_API_BASE_OVERRIDE = !IS_ANDROID_BUILD || import.meta.env.DEV;

// Alamat server yang diisi pengguna dari layar login APK. Disimpan di
// localStorage agar tetap dipakai setelah aplikasi ditutup, dan berguna saat
// IP komputer berubah, memakai tunnel, atau koneksi lewat USB (adb reverse).
const OVERRIDE_KEY = "cakra-guard.api-base";

function readOverrideBase(): string {
  if (!ALLOW_API_BASE_OVERRIDE) {
    // Bersihkan nilai lama agar APK produksi tidak memakai alamat lama.
    try {
      window.localStorage.removeItem(OVERRIDE_KEY);
    } catch {
      // abaikan
    }
    return "";
  }
  try {
    return normalizeBase(window.localStorage.getItem(OVERRIDE_KEY) || "");
  } catch {
    return "";
  }
}

let overrideBase = readOverrideBase();

/** Alamat server pilihan pengguna (kosong = pakai alamat bawaan APK). */
export function getApiBaseOverride(): string {
  return overrideBase;
}

/** Simpan/kosongkan alamat server pilihan pengguna (hanya build development). */
export function setApiBaseOverride(base: string): void {
  if (!ALLOW_API_BASE_OVERRIDE) return;
  overrideBase = normalizeBase(base);
  activeBase = "";
  try {
    if (overrideBase) {
      window.localStorage.setItem(OVERRIDE_KEY, overrideBase);
    } else {
      window.localStorage.removeItem(OVERRIDE_KEY);
    }
  } catch {
    // abaikan: alamat tetap dipakai di memori untuk sesi ini
  }
}

/**
 * Alias host khusus emulator Android: 10.0.2.2 selalu menunjuk ke komputer
 * host. Hanya dipakai sebagai cadangan pada build development.
 */
const ANDROID_FALLBACK_BASES =
  IS_ANDROID_BUILD && import.meta.env.DEV
    ? ["http://10.0.2.2:3001", "http://127.0.0.1:3001"]
    : [];

function normalizeBase(base: string): string {
  return base.trim().replace(/\/+$/, "");
}

// Base yang diketahui berhasil dipakai. Diisi oleh apiFetch setelah request
// pertama sukses agar permintaan berikutnya tidak mencoba ulang alamat lama.
let activeBase = "";

export const API_BASE_URL = productionBase;

/** Daftar alamat yang dicoba berurutan: aktif → pilihan pengguna → konfigurasi → cadangan. */
export function getApiBaseCandidates(): string[] {
  const unique = Array.from(
    new Set(
      [activeBase, overrideBase, productionBase, ...ANDROID_FALLBACK_BASES]
        .map(normalizeBase)
        .filter(Boolean),
    ),
  );
  // Mode web tanpa konfigurasi: pakai URL relatif (satu origin dengan halaman).
  return unique.length > 0 ? unique : [""];
}

export function getActiveApiBase(): string {
  return activeBase || overrideBase || productionBase;
}

export function setActiveApiBase(base: string): void {
  activeBase = normalizeBase(base);
}

function isAbsoluteUrl(url: string): boolean {
  return /^(https?:)?\/\//i.test(url) || /^(data|blob):/i.test(url);
}

/**
 * Ubah path API relatif menjadi URL absolut. Bila `base` tidak diberikan,
 * pakai alamat aktif atau alamat konfigurasi.
 */
export function apiUrl(path: string, base: string = getActiveApiBase()): string {
  if (!path || isAbsoluteUrl(path) || !base) return path;
  return `${normalizeBase(base)}/${path.replace(/^\/+/, "")}`;
}

/**
 * URL file hasil upload (/uploads/...) juga harus diarahkan ke backend.
 * Path diubah ke /api/uploads/... supaya tetap dilayani saat Nginx hanya
 * mem-proxy prefix /api/ (sebab /uploads/ bisa jatuh ke SPA fallback).
 */
export function mediaUrl(path: string | null | undefined): string {
  if (!path) return "";
  const normalized = path.replace(/^\/uploads\//, "/api/uploads/");
  return apiUrl(normalized);
}

/** Turunkan URL WebSocket dari base API yang sama. */
export function wsUrl(path: string): string {
  const base =
    getActiveApiBase() ||
    `${window.location.protocol}//${window.location.host}`;
  const url = new URL(base, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = path.startsWith("/") ? path : `/${path}`;
  url.search = "";
  url.hash = "";
  return url.toString();
}
