/**
 * Integritas lokasi (Fake GPS / HP root) — sisi JavaScript.
 *
 * Di APK, plugin native "Integritas" (PluginIntegritas.java) memeriksa apakah
 * lokasi terakhir yang dipakai WebView berasal dari aplikasi lokasi palsu,
 * dan apakah HP di-root. Hasil terakhir disimpan di sini lalu dikirim
 * apiFetch sebagai header `X-Integritas` pada setiap request; server yang
 * memutuskan ditolak atau hanya ditandai (pengaturan "Tolak Fake GPS" dan
 * "Tolak HP root" per PT/site).
 *
 * Browser biasa tidak bisa memeriksa ini -> tidak ada header -> server
 * menganggapnya "tidak diketahui" (tidak ditolak).
 */
import { Capacitor, registerPlugin } from "@capacitor/core";

interface HasilIntegritas {
  mock: boolean;
  root: boolean;
  sumberMock?: string;
  adaLokasi?: boolean;
  opsiPengembang?: boolean;
}
interface PluginIntegritas {
  periksa(): Promise<HasilIntegritas>;
}

const Integritas = registerPlugin<PluginIntegritas>("Integritas");

/** Hasil kedaluwarsa setelah 5 menit; sesudahnya header tidak dikirim. */
const UMUR_MAKS_MS = 5 * 60 * 1000;
let terakhir: (HasilIntegritas & { waktu: number }) | null = null;

export function integritasTersedia(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("Integritas");
}

/** Periksa sekarang (dipanggil sesudah GPS terbaca). Tidak pernah melempar. */
export async function periksaIntegritas(): Promise<HasilIntegritas | null> {
  if (!integritasTersedia()) return null;
  try {
    const h = await Integritas.periksa();
    terakhir = { mock: Boolean(h.mock), root: Boolean(h.root), sumberMock: h.sumberMock, waktu: Date.now() };
    return terakhir;
  } catch {
    return null;
  }
}

/** Nilai header X-Integritas, atau null bila belum ada hasil yang segar. */
export function headerIntegritas(): string | null {
  if (!terakhir || Date.now() - terakhir.waktu > UMUR_MAKS_MS) return null;
  return `mock=${terakhir.mock ? 1 : 0};root=${terakhir.root ? 1 : 0};t=${terakhir.waktu}`;
}
