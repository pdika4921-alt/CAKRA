/**
 * Modul 1.2 — penyimpanan token sesi yang awet & aman.
 *
 * Masalah sebelumnya:
 *  - Web memakai `sessionStorage`: token hilang begitu tab ditutup.
 *  - APK memakai `localStorage` WebView: bisa ikut terhapus oleh pembersih
 *    memori / "hemat baterai" pabrikan, sehingga petugas ter-logout sendiri.
 *
 * Sekarang:
 *  - APK menyimpan token di Android Keystore / iOS Keychain lewat
 *    `@aparajita/capacitor-secure-storage`, dengan `localStorage` hanya
 *    sebagai cermin agar pembacaan pertama (cold start) tetap cepat dan
 *    sinkron (API penyimpanan aman bersifat async).
 *  - Web memakai `localStorage` supaya sesi bertahan setelah tab ditutup;
 *    kerahasiaannya tetap dijaga oleh umur access token yang pendek + rotasi
 *    refresh token di server.
 *
 * Penyimpanan aman gagal (perangkat tanpa Keystore, izin ditolak)? Token
 * tetap hidup di memori + cermin lokal: aplikasi JANGAN sampai melogout
 * pengguna hanya karena penyimpanan tidak tersedia.
 */
import { SecureStorage } from "@aparajita/capacitor-secure-storage";
import { IS_ANDROID_BUILD } from "./platform";

const PREFIX = "cakra-guard.auth.";

/** Kunci penyimpanan. Nilai lama tetap dibaca agar sesi tidak hangus. */
export const TOKEN_KEYS = {
  access: `${PREFIX}access`,
  refresh: `${PREFIX}refresh`,
} as const;

const LEGACY_KEYS = {
  access: "aplikasi-patroli.session",
  refresh: "aplikasi-patroli.refresh",
} as const;

/** Apakah penyimpanan terenkripsi perangkat tersedia. */
const PAKAI_SECURE_STORAGE = IS_ANDROID_BUILD;

function cermin(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Pembacaan sinkron untuk start-up: dari cermin lokal / penyimpanan lama. */
export function bacaTokenSinkron(jenis: "access" | "refresh"): string | null {
  const store = cermin();
  if (!store) return null;
  try {
    return (
      store.getItem(TOKEN_KEYS[jenis]) ??
      store.getItem(LEGACY_KEYS[jenis]) ??
      window.sessionStorage?.getItem(LEGACY_KEYS[jenis]) ??
      null
    );
  } catch {
    return null;
  }
}

/**
 * Membaca token dari penyimpanan aman perangkat. Dipanggil sekali saat
 * aplikasi dibuka; hasilnya menimpa nilai dari cermin bila berbeda.
 */
export async function bacaTokenAman(jenis: "access" | "refresh"): Promise<string | null> {
  if (!PAKAI_SECURE_STORAGE) return bacaTokenSinkron(jenis);
  try {
    const nilai = await SecureStorage.get(TOKEN_KEYS[jenis]);
    if (typeof nilai === "string" && nilai) return nilai;
  } catch {
    // Keystore tidak tersedia: jatuh ke cermin lokal, jangan logout.
  }
  return bacaTokenSinkron(jenis);
}

/** Menulis token ke penyimpanan aman + cermin lokal. */
export async function tulisToken(
  jenis: "access" | "refresh",
  nilai: string | null,
): Promise<void> {
  const store = cermin();
  try {
    if (nilai) store?.setItem(TOKEN_KEYS[jenis], nilai);
    else store?.removeItem(TOKEN_KEYS[jenis]);
  } catch {
    // penyimpanan penuh / dibatasi: token tetap hidup di memori
  }
  // Bersihkan kunci lama agar tidak ada token basi yang tertinggal.
  try {
    store?.removeItem(LEGACY_KEYS[jenis]);
    window.sessionStorage?.removeItem(LEGACY_KEYS[jenis]);
  } catch {
    /* abaikan */
  }

  if (!PAKAI_SECURE_STORAGE) return;
  try {
    if (nilai) await SecureStorage.set(TOKEN_KEYS[jenis], nilai);
    else await SecureStorage.remove(TOKEN_KEYS[jenis]);
  } catch {
    // Gagal menulis ke Keystore bukan alasan untuk mengakhiri sesi.
  }
}

/**
 * Membaca umur sisa access token dari payloadnya (base64url, bukan rahasia).
 * Dipakai untuk refresh proaktif sebelum token benar-benar habis.
 */
export function waktuKedaluwarsaToken(token: string | null): number | null {
  if (!token) return null;
  const bagian = token.split(".");
  if (bagian.length !== 2) return null;
  try {
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(
          atob(bagian[0].replace(/-/g, "+").replace(/_/g, "/")),
          (c) => c.charCodeAt(0),
        ),
      ),
    ) as { exp?: number };
    return typeof payload.exp === "number" ? payload.exp : null;
  } catch {
    return null;
  }
}
