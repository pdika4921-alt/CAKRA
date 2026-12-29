/**
 * Antrean offline global — absen masuk/pulang dan laporan patroli yang dibuat
 * saat HP tidak terhubung ke server.
 *
 * - Data antrean disimpan di localStorage (kecil, sinkron dibaca).
 * - Foto (selfie absen, foto kondisi patroli) disimpan sebagai Blob di
 *   IndexedDB; di antrean dirujuk sebagai "idb:<kunci>". Saat sinkron, foto
 *   diunggah dulu ke /api/uploads, lalu rujukannya diganti URL server.
 * - Sinkron berjalan dari layout dasbor (bukan hanya dari halaman patroli):
 *   saat aplikasi dibuka, saat sinyal kembali, saat aplikasi kembali ke depan,
 *   dan tiap 60 detik.
 * - Urutan: absen dulu (laporan patroli butuh sesi absen), lalu patroli.
 *   Galat jaringan → berhenti, dicoba lagi nanti. Penolakan server (4xx) →
 *   item dibuang dan alasannya dicatat agar petugas tahu.
 *
 * Server tetap menentukan: waktu absen offline dibatasi umurnya, wajah tetap
 * dicocokkan, QR/radius checkpoint tetap diperiksa.
 */
import { useEffect, useState } from "react";
import { ApiError, apakahGalatJaringan, apiFetch } from "./api";

export const KUNCI_ANTREAN_PATROLI = "lp-patrol-offline-queue";
export const KUNCI_ANTREAN_ABSEN = "lp-absen-offline-queue";
const KUNCI_GALAT = "lp-antrean-galat";
const KUNCI_STATUS_ABSEN = "lp-absen-status";
const EVENT_BERUBAH = "cakra:antrean-berubah";
const AWALAN_IDB = "idb:";

export interface PatroliTertunda {
  userId?: number;
  checkpointId: number;
  checkpointName: string;
  idempotencyKey: string;
  notes: string;
  scannedAt: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  qrPayload: string;
  photoUrl?: string | null;
  /** URL server atau "idb:<kunci>" untuk foto yang belum terunggah. */
  photoUrls?: string[];
  offline?: boolean;
}

export interface AbsenTertunda {
  id: string;
  userId: number;
  jenis: "masuk" | "pulang";
  /** Waktu absen sebenarnya di HP (ISO). */
  waktu: string;
  siteId: number;
  shiftId?: number | null;
  shiftNama?: string | null;
  lat: number;
  lng: number;
  accuracyM: number | null;
  biometricConsent?: boolean;
  faceEmbedding?: number[] | null;
  /** URL server atau "idb:<kunci>". */
  selfie: string;
}

export interface GalatAntrean {
  waktu: string;
  jenis: "absen" | "patroli";
  judul: string;
  pesan: string;
}

/* ------------------------------------------------------------------ */
/* localStorage                                                        */
/* ------------------------------------------------------------------ */

function baca<T>(kunci: string, cadangan: T): T {
  try {
    const mentah = window.localStorage.getItem(kunci);
    if (!mentah) return cadangan;
    const nilai = JSON.parse(mentah);
    return (nilai ?? cadangan) as T;
  } catch {
    return cadangan;
  }
}

function tulis(kunci: string, nilai: unknown) {
  try {
    window.localStorage.setItem(kunci, JSON.stringify(nilai));
  } catch {
    /* penyimpanan penuh / tidak tersedia */
  }
}

function umumkan() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT_BERUBAH));
}

export function bacaAntreanPatroli(): PatroliTertunda[] {
  const v = baca<unknown>(KUNCI_ANTREAN_PATROLI, []);
  return Array.isArray(v) ? (v as PatroliTertunda[]) : [];
}

export function bacaAntreanAbsen(): AbsenTertunda[] {
  const v = baca<unknown>(KUNCI_ANTREAN_ABSEN, []);
  return Array.isArray(v) ? (v as AbsenTertunda[]) : [];
}

export function bacaGalatAntrean(): GalatAntrean[] {
  const v = baca<unknown>(KUNCI_GALAT, []);
  return Array.isArray(v) ? (v as GalatAntrean[]) : [];
}

export function hapusGalatAntrean() {
  tulis(KUNCI_GALAT, []);
  umumkan();
}

function catatGalat(g: GalatAntrean) {
  tulis(KUNCI_GALAT, [g, ...bacaGalatAntrean()].slice(0, 20));
}

export function tambahPatroliTertunda(item: PatroliTertunda) {
  tulis(KUNCI_ANTREAN_PATROLI, [...bacaAntreanPatroli(), { ...item, offline: true }]);
  umumkan();
}

export function tambahAbsenTertunda(item: AbsenTertunda) {
  tulis(KUNCI_ANTREAN_ABSEN, [...bacaAntreanAbsen(), item]);
  umumkan();
}

function buangPatroli(kunci: string) {
  tulis(
    KUNCI_ANTREAN_PATROLI,
    bacaAntreanPatroli().filter((p) => p.idempotencyKey !== kunci),
  );
}

function buangAbsen(id: string) {
  tulis(
    KUNCI_ANTREAN_ABSEN,
    bacaAntreanAbsen().filter((a) => a.id !== id),
  );
}

function perbaruiPatroli(kunci: string, ubah: Partial<PatroliTertunda>) {
  tulis(
    KUNCI_ANTREAN_PATROLI,
    bacaAntreanPatroli().map((p) => (p.idempotencyKey === kunci ? { ...p, ...ubah } : p)),
  );
}

function perbaruiAbsen(id: string, ubah: Partial<AbsenTertunda>) {
  tulis(
    KUNCI_ANTREAN_ABSEN,
    bacaAntreanAbsen().map((a) => (a.id === id ? { ...a, ...ubah } : a)),
  );
}

/* ------------------------------------------------------------------ */
/* Status absen terakhir (agar tombol masuk/pulang benar saat offline)  */
/* ------------------------------------------------------------------ */

export interface StatusAbsenLokal {
  userId: number;
  aktif: boolean;
  pulang: boolean;
  /** Tanggal WIB saat status ini dibaca dari server. */
  tanggal: string;
  dicatat: string;
}

export function simpanStatusAbsen(s: Omit<StatusAbsenLokal, "dicatat">) {
  tulis(KUNCI_STATUS_ABSEN, { ...s, dicatat: new Date().toISOString() });
}

/**
 * Status absen pengguna menurut data terakhir dari server, ditimpa oleh absen
 * yang masih menunggu di antrean. Mengembalikan null bila tidak ada data.
 */
export function statusAbsenEfektif(
  userId: number | undefined,
  hariIni: string,
): { aktif: boolean; pulang: boolean; dariAntrean: boolean } | null {
  if (!userId) return null;
  const tertunda = bacaAntreanAbsen().filter((a) => a.userId === userId);
  const terakhir = tertunda[tertunda.length - 1];
  if (terakhir) {
    return { aktif: terakhir.jenis === "masuk", pulang: terakhir.jenis === "pulang", dariAntrean: true };
  }
  const s = baca<StatusAbsenLokal | null>(KUNCI_STATUS_ABSEN, null);
  if (!s || s.userId !== userId) return null;
  // Sesi aktif boleh berlanjut ke hari berikutnya (shift malam); status
  // "sudah pulang" hanya berlaku untuk hari itu.
  if (!s.aktif && s.tanggal !== hariIni) return { aktif: false, pulang: false, dariAntrean: false };
  return { aktif: s.aktif, pulang: s.pulang, dariAntrean: false };
}

/* ------------------------------------------------------------------ */
/* IndexedDB untuk berkas foto                                          */
/* ------------------------------------------------------------------ */

const NAMA_DB = "cakra-offline";
const STORE = "berkas";

function bukaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Penyimpanan offline tidak tersedia di perangkat ini."));
      return;
    }
    const req = indexedDB.open(NAMA_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB gagal dibuka."));
  });
}

async function transaksi<T>(mode: IDBTransactionMode, kerja: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await bukaDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = kerja(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = () => reject(tx.error ?? new Error("Penyimpanan offline gagal."));
      tx.onabort = () => reject(tx.error ?? new Error("Penyimpanan offline dibatalkan."));
    });
  } finally {
    db.close();
  }
}

/** Menyimpan foto ke HP; mengembalikan rujukan "idb:<kunci>". */
export async function simpanFotoLokal(blob: Blob): Promise<string> {
  const kunci = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  await transaksi("readwrite", (s) => s.put(blob, kunci));
  return AWALAN_IDB + kunci;
}

export function apakahFotoLokal(ref: string | null | undefined): ref is string {
  return typeof ref === "string" && ref.startsWith(AWALAN_IDB);
}

export async function ambilFotoLokal(ref: string): Promise<Blob | null> {
  if (!apakahFotoLokal(ref)) return null;
  const hasil = await transaksi<unknown>("readonly", (s) => s.get(ref.slice(AWALAN_IDB.length)));
  return hasil instanceof Blob ? hasil : null;
}

export async function hapusFotoLokal(ref: string) {
  if (!apakahFotoLokal(ref)) return;
  try {
    await transaksi("readwrite", (s) => s.delete(ref.slice(AWALAN_IDB.length)));
  } catch {
    /* tidak masalah: berkas yatim kecil */
  }
}

/** Mengunggah foto lokal ke server; foto lokal dihapus setelah berhasil. */
async function unggahFotoLokal(ref: string, nama: string): Promise<string> {
  if (!apakahFotoLokal(ref)) return ref;
  const blob = await ambilFotoLokal(ref);
  if (!blob) throw new ApiError(410, "Foto offline tidak ditemukan di HP (mungkin data aplikasi dibersihkan).");
  const fd = new FormData();
  fd.append("photos", blob, nama);
  const hasil = await apiFetch<{ urls: string[] }>("/api/uploads", { method: "POST", body: fd });
  const url = hasil.urls?.[0];
  if (!url) throw new ApiError(500, "Server tidak mengembalikan alamat foto.");
  return url;
}

/* ------------------------------------------------------------------ */
/* Sinkron                                                             */
/* ------------------------------------------------------------------ */

let sedangSinkron = false;

const PESAN_PATROLI: Record<string, string> = {
  qr_required: "QR checkpoint wajib dipindai.",
  qr_invalid: "QR checkpoint tidak valid.",
  location_invalid: "Lokasi GPS tidak valid atau checkpoint belum ditandai GPS.",
  mock_location: "Terdeteksi lokasi palsu.",
  photo_required: "Foto kondisi wajib.",
  selfie_required: "Selfie wajib.",
  notes_required: "Catatan wajib diisi.",
  offline_disabled: "Admin mematikan scan patroli offline.",
  too_soon: "Checkpoint ini baru saja discan (jeda scan ulang).",
  checkpoint_tidak_ditemukan: "Barcode checkpoint tidak dikenali untuk akun/PT ini.",
  checkpoint_dihapus: "Barcode checkpoint sudah dihapus admin.",
  data_tidak_lengkap: "Data laporan tidak lengkap.",
  tanpa_hasil: "Server tidak mencatat laporan ini.",
};

export interface HasilSinkron {
  terkirim: number;
  ditolak: number;
  tertunda: number;
  offline: boolean;
}

/**
 * Mengirim seluruh antrean milik `userId`. Aman dipanggil berkali-kali:
 * pemanggilan yang tumpang tindih langsung kembali.
 */
export async function sinkronkanAntrean(userId: number | undefined): Promise<HasilSinkron | null> {
  if (!userId || sedangSinkron) return null;
  const adaAbsen = bacaAntreanAbsen().some((a) => a.userId === userId);
  const adaPatroli = bacaAntreanPatroli().some((p) => !p.userId || p.userId === userId);
  if (!adaAbsen && !adaPatroli) return { terkirim: 0, ditolak: 0, tertunda: 0, offline: false };

  sedangSinkron = true;
  umumkan();
  let terkirim = 0;
  let ditolak = 0;
  let putus = false;
  try {
    // 1) Absen — berurutan sesuai waktu (masuk sebelum pulang).
    for (const a of bacaAntreanAbsen().filter((x) => x.userId === userId)) {
      try {
        let selfie = a.selfie;
        if (apakahFotoLokal(selfie)) {
          const ref = selfie;
          selfie = await unggahFotoLokal(ref, "selfie.jpg");
          perbaruiAbsen(a.id, { selfie });
          void hapusFotoLokal(ref);
        }
        const tubuh: Record<string, unknown> = {
          siteId: a.siteId,
          lat: a.lat,
          lng: a.lng,
          accuracyM: a.accuracyM,
          selfieUrl: selfie,
          waktuOffline: a.waktu,
        };
        if (a.jenis === "masuk") {
          tubuh.shiftId = a.shiftId;
          tubuh.biometricConsent = a.biometricConsent ?? true;
          tubuh.faceEmbedding = a.faceEmbedding;
        }
        await apiFetch(a.jenis === "masuk" ? "/api/attendance/check-in" : "/api/attendance/check-out", {
          method: "POST",
          body: JSON.stringify(tubuh),
        });
        buangAbsen(a.id);
        terkirim += 1;
        window.dispatchEvent(new Event("attendance:changed"));
      } catch (e) {
        if (apakahGalatJaringan(e) || !(e instanceof ApiError) || e.status === 401) {
          putus = true;
          break;
        }
        // Server menolak: absen ini tidak akan pernah diterima bila diulang.
        buangAbsen(a.id);
        void hapusFotoLokal(a.selfie);
        ditolak += 1;
        catatGalat({
          waktu: new Date().toISOString(),
          jenis: "absen",
          judul: `Absen ${a.jenis === "masuk" ? "masuk" : "pulang"} offline (${new Date(a.waktu).toLocaleString("id-ID")})`,
          pesan: e.message,
        });
      }
    }

    // 2) Patroli — satu per satu agar satu penolakan tidak menahan yang lain.
    if (!putus) {
      for (const p of bacaAntreanPatroli().filter((x) => !x.userId || x.userId === userId)) {
        try {
          const foto = [...(p.photoUrls ?? [])];
          for (let i = 0; i < foto.length; i += 1) {
            if (apakahFotoLokal(foto[i])) {
              const ref = foto[i];
              foto[i] = await unggahFotoLokal(ref, `foto-patroli-${i + 1}.jpg`);
              perbaruiPatroli(p.idempotencyKey, { photoUrls: [...foto], photoUrl: foto[0] ?? null });
              void hapusFotoLokal(ref);
            }
          }
          const { userId: _u, ...kirim } = p;
          void _u;
          const hasil = await apiFetch<{ results?: Array<{ status?: string; inserted?: boolean }> }>(
            "/api/patrols/sync",
            {
              method: "POST",
              body: JSON.stringify({ logs: [{ ...kirim, photoUrls: foto, photoUrl: foto[0] ?? null, offline: true }] }),
            },
          );
          buangPatroli(p.idempotencyKey);
          // Tanpa status = server tidak mencatat apa pun; itu penolakan, bukan sukses.
          const status = hasil.results?.[0]?.status || "tanpa_hasil";
          if (!["on_time", "late", "out_of_radius"].includes(status)) {
            ditolak += 1;
            catatGalat({
              waktu: new Date().toISOString(),
              jenis: "patroli",
              judul: `Patroli ${p.checkpointName}`,
              pesan: PESAN_PATROLI[status] ?? `Ditolak server (${status}).`,
            });
          } else {
            terkirim += 1;
          }
        } catch (e) {
          if (apakahGalatJaringan(e) || !(e instanceof ApiError)) {
            putus = true;
            break;
          }
          if (e.status === 401) {
            // Sesi habis: jangan buang — dikirim setelah login lagi.
            putus = true;
            break;
          }
          buangPatroli(p.idempotencyKey);
          (p.photoUrls ?? []).forEach((r) => void hapusFotoLokal(r));
          ditolak += 1;
          catatGalat({
            waktu: new Date().toISOString(),
            jenis: "patroli",
            judul: `Patroli ${p.checkpointName}`,
            pesan: e.message,
          });
        }
      }
    }
  } finally {
    sedangSinkron = false;
    umumkan();
  }
  const sisa =
    bacaAntreanAbsen().filter((a) => a.userId === userId).length +
    bacaAntreanPatroli().filter((p) => !p.userId || p.userId === userId).length;
  return { terkirim, ditolak, tertunda: sisa, offline: putus };
}

/**
 * Menjalankan sinkron otomatis (dipasang sekali di layout dasbor).
 * Mengembalikan fungsi pembersih.
 */
export function mulaiSinkronOtomatis(ambilUserId: () => number | undefined): () => void {
  const jalan = () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    void sinkronkanAntrean(ambilUserId());
  };
  const saatTerlihat = () => {
    if (document.visibilityState === "visible") jalan();
  };
  const awal = window.setTimeout(jalan, 3_000);
  const interval = window.setInterval(jalan, 60_000);
  window.addEventListener("online", jalan);
  document.addEventListener("visibilitychange", saatTerlihat);
  return () => {
    window.clearTimeout(awal);
    window.clearInterval(interval);
    window.removeEventListener("online", jalan);
    document.removeEventListener("visibilitychange", saatTerlihat);
  };
}

/* ------------------------------------------------------------------ */
/* Hook React                                                          */
/* ------------------------------------------------------------------ */

export interface KeadaanAntrean {
  patroli: PatroliTertunda[];
  absen: AbsenTertunda[];
  galat: GalatAntrean[];
  sedangSinkron: boolean;
}

function potret(): KeadaanAntrean {
  return {
    patroli: bacaAntreanPatroli(),
    absen: bacaAntreanAbsen(),
    galat: bacaGalatAntrean(),
    sedangSinkron,
  };
}

export function useAntreanOffline(): KeadaanAntrean {
  const [keadaan, setKeadaan] = useState<KeadaanAntrean>(potret);
  useEffect(() => {
    const segarkan = () => setKeadaan(potret());
    window.addEventListener(EVENT_BERUBAH, segarkan);
    // Tab/jendela lain (web) juga bisa mengubah antrean.
    window.addEventListener("storage", segarkan);
    return () => {
      window.removeEventListener(EVENT_BERUBAH, segarkan);
      window.removeEventListener("storage", segarkan);
    };
  }, []);
  return keadaan;
}

/** Cache JSON sederhana untuk data yang dibutuhkan saat offline. */
export function simpanCache(kunci: string, nilai: unknown) {
  tulis(`lp-cache:${kunci}`, { dicatat: new Date().toISOString(), nilai });
}

export function bacaCache<T>(kunci: string): { dicatat: string; nilai: T } | null {
  return baca<{ dicatat: string; nilai: T } | null>(`lp-cache:${kunci}`, null);
}
