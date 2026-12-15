/**
 * Sistem multi-bahasa APK (tahap 1: Indonesia + Inggris).
 *
 * Sengaja tanpa pustaka tambahan: kamus berupa objek biasa, pilihan bahasa
 * disimpan di localStorage, dan komponen berlangganan lewat
 * useSyncExternalStore sehingga mengganti bahasa langsung merender ulang
 * semua halaman yang memakai useBahasa() tanpa perlu Provider.
 *
 * Menambah bahasa baru: buat berkas kamus baru (salin en.ts), daftarkan di
 * KAMUS dan DAFTAR_BAHASA di bawah. Kunci yang belum diterjemahkan otomatis
 * jatuh ke Bahasa Indonesia, jadi aplikasi tidak pernah menampilkan kunci
 * mentah.
 */
import { useSyncExternalStore } from "react";
import { id, type KunciTeks } from "./id";
import { en } from "./en";

export type KodeBahasa = "id" | "en";
export type { KunciTeks };

const KAMUS: Record<KodeBahasa, Partial<Record<KunciTeks, string>>> = { id, en };

export const DAFTAR_BAHASA: { kode: KodeBahasa; nama: string; bendera: string }[] = [
  { kode: "id", nama: "Bahasa Indonesia", bendera: "ID" },
  { kode: "en", nama: "English", bendera: "EN" },
];

const KUNCI_SIMPAN = "cakra-bahasa";

function bacaTersimpan(): KodeBahasa {
  try {
    const v = localStorage.getItem(KUNCI_SIMPAN);
    if (v === "id" || v === "en") return v;
  } catch {
    /* penyimpanan tidak tersedia: pakai bawaan */
  }
  return "id";
}

let bahasaAktif: KodeBahasa = bacaTersimpan();
const pendengar = new Set<() => void>();

function terapkanKeDokumen(kode: KodeBahasa) {
  if (typeof document !== "undefined") document.documentElement.lang = kode;
}
terapkanKeDokumen(bahasaAktif);

export function ambilBahasa(): KodeBahasa {
  return bahasaAktif;
}

export function setBahasa(kode: KodeBahasa) {
  if (kode === bahasaAktif) return;
  bahasaAktif = kode;
  try {
    localStorage.setItem(KUNCI_SIMPAN, kode);
  } catch {
    /* abaikan: pilihan tetap berlaku sampai aplikasi ditutup */
  }
  terapkanKeDokumen(kode);
  pendengar.forEach((fn) => fn());
}

function langganan(fn: () => void) {
  pendengar.add(fn);
  return () => pendengar.delete(fn);
}

/**
 * Terjemahkan satu kunci. Variabel ditulis {nama} di kamus:
 *   t("beranda.halo", { nama: "Arif" })  ->  "Halo, Arif"
 */
export function t(kunci: KunciTeks, vars?: Record<string, string | number>): string {
  const teks = KAMUS[bahasaAktif][kunci] ?? id[kunci] ?? kunci;
  if (!vars) return teks;
  return teks.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

/** Locale untuk Intl (tanggal, jam, angka) sesuai bahasa aktif. */
export function localeAktif(): string {
  return bahasaAktif === "en" ? "en-GB" : "id-ID";
}

/** Hook: merender ulang komponen saat bahasa diganti. */
export function useBahasa() {
  const bahasa = useSyncExternalStore(langganan, ambilBahasa, ambilBahasa);
  return { bahasa, setBahasa, t, locale: bahasa === "en" ? "en-GB" : "id-ID" };
}
