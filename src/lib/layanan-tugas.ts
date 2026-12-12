/**
 * Jembatan TypeScript ke plugin Android "Tugas".
 *
 * Modul 1.4 — foreground service dengan notifikasi tetap
 *             "Sedang bertugas — Shift [nama] di [lokasi]".
 * Modul 1.5 — membuka halaman pengaturan HP yang tepat + status yang bisa
 *             dibaca otomatis.
 * Modul 1.6 — menangkap SOS yang ditekan dari notifikasi / shortcut ikon.
 *
 * Semua fungsi aman dipanggil di web: bila plugin tidak ada (build web atau
 * APK versi lama), fungsinya mengembalikan nilai netral tanpa melempar error.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";

export interface PluginTugas {
  mulaiTugas(opsi: {
    namaShift: string;
    namaLokasi: string;
    jamShift: string;
  }): Promise<{ berjalan: boolean }>;
  hentikanTugas(): Promise<{ berjalan: boolean }>;
  statusTugas(): Promise<{ berjalan: boolean }>;
  bukaPengaturan(opsi: { tujuan: string }): Promise<{ dibuka: boolean }>;
  statusKesiapan(): Promise<{
    optimasiBateraiMati: boolean;
    layananTugasBerjalan: boolean;
  }>;
  ambilSosTertunda(): Promise<{ ada: boolean }>;
  pasangWidgetSos(): Promise<{ diminta: boolean; alasan?: string }>;
  pasangTileSos(): Promise<{ diminta: boolean; alasan?: string }>;
  ambilInsetSistem(): Promise<{ atas: number; bawah: number; kiri: number; kanan: number }>;
}

const Tugas = registerPlugin<PluginTugas>("Tugas");

/** Plugin hanya tersedia di APK Android. */
function tersedia(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("Tugas");
}

/**
 * Menyalakan notifikasi tetap saat petugas absen masuk.
 *
 * Dipanggil SETELAH absen masuk berhasil, dengan data shift yang dipilih
 * (Modul 3) agar teks notifikasi menyebut nama shift & lokasi yang benar.
 */
export async function mulaiLayananTugas(opsi: {
  namaShift: string;
  namaLokasi: string;
  jamShift: string;
}): Promise<{ berjalan: boolean; galat?: string }> {
  if (!tersedia()) return { berjalan: false };
  try {
    const hasil = await Tugas.mulaiTugas(opsi);
    return { berjalan: Boolean(hasil?.berjalan) };
  } catch (error) {
    // Android 12+ dapat menolak start foreground service dari latar
    // belakang. Kegagalan dilaporkan agar aplikasi bisa memberi tahu
    // petugas, bukan gagal diam-diam.
    return {
      berjalan: false,
      galat:
        error instanceof Error
          ? error.message
          : "Layanan tugas tidak dapat dinyalakan.",
    };
  }
}

/** Mematikan notifikasi tetap saat absen pulang. */
export async function hentikanLayananTugas(): Promise<void> {
  if (!tersedia()) return;
  try {
    await Tugas.hentikanTugas();
  } catch {
    // Service mungkin sudah mati; tidak perlu ditangani.
  }
}

export async function layananTugasBerjalan(): Promise<boolean> {
  if (!tersedia()) return false;
  try {
    const hasil = await Tugas.statusTugas();
    return Boolean(hasil?.berjalan);
  } catch {
    return false;
  }
}

/**
 * Modul 1.5 — membuka halaman pengaturan HP.
 * Mengembalikan false bila halamannya tidak ada di perangkat ini, supaya UI
 * menampilkan panduan manual.
 */
export async function bukaPengaturanPerangkat(tujuan: string): Promise<boolean> {
  if (!tersedia()) return false;
  try {
    const hasil = await Tugas.bukaPengaturan({ tujuan });
    return Boolean(hasil?.dibuka);
  } catch {
    return false;
  }
}

/** Modul 1.5 — status kesiapan yang dapat dibaca otomatis. */
export async function statusKesiapanOtomatis(): Promise<{
  optimasiBateraiMati: boolean | null;
  layananTugasBerjalan: boolean;
}> {
  if (!tersedia()) {
    return { optimasiBateraiMati: null, layananTugasBerjalan: false };
  }
  try {
    const hasil = await Tugas.statusKesiapan();
    return {
      optimasiBateraiMati: Boolean(hasil?.optimasiBateraiMati),
      layananTugasBerjalan: Boolean(hasil?.layananTugasBerjalan),
    };
  } catch {
    return { optimasiBateraiMati: null, layananTugasBerjalan: false };
  }
}

/**
 * Modul 1.6 — mendengarkan SOS yang dipicu dari notifikasi "Sedang bertugas"
 * atau shortcut tekan-lama ikon aplikasi. MainActivity memancarkan event
 * window "cakra:sos-dari-notifikasi" saat aplikasi dibuka oleh aksi itu.
 */
export function dengarkanSosDariNotifikasi(penangan: () => void): () => void {
  const nama = "cakra:sos-dari-notifikasi";
  window.addEventListener(nama, penangan);

  // Cold start: event di atas sudah terlewat karena JavaScript belum dimuat
  // saat SOS ditekan. Penanda yang disimpan MainActivity diambil di sini.
  void adaSosTertunda().then((ada) => {
    if (ada) penangan();
  });

  return () => window.removeEventListener(nama, penangan);
}

/** Modul 1.6 — SOS yang ditekan sebelum aplikasi selesai dimuat. */
export async function adaSosTertunda(): Promise<boolean> {
  if (!tersedia()) return false;
  try {
    const hasil = await Tugas.ambilSosTertunda();
    return Boolean(hasil?.ada);
  } catch {
    return false;
  }
}

/**
 * Modul 1.6 — menawarkan pemasangan widget SOS di layar utama.
 * Mengembalikan alasan bila launcher tidak mendukung, supaya UI menampilkan
 * panduan manual.
 */
export async function pasangWidgetSos(): Promise<{
  diminta: boolean;
  alasan?: string;
}> {
  if (!tersedia()) {
    return { diminta: false, alasan: "Widget hanya tersedia di aplikasi Android." };
  }
  try {
    return await Tugas.pasangWidgetSos();
  } catch (error) {
    return {
      diminta: false,
      alasan: error instanceof Error ? error.message : "Gagal memasang widget.",
    };
  }
}

/** Modul 1.6 — menawarkan penambahan Quick Settings Tile "SOS". */
export async function pasangTileSos(): Promise<{
  diminta: boolean;
  alasan?: string;
}> {
  if (!tersedia()) {
    return { diminta: false, alasan: "Tile hanya tersedia di aplikasi Android." };
  }
  try {
    return await Tugas.pasangTileSos();
  } catch (error) {
    return {
      diminta: false,
      alasan: error instanceof Error ? error.message : "Gagal menambahkan tile.",
    };
  }
}

/**
 * Menanam inset sistem (status bar & bilah navigasi) ke CSS custom property.
 *
 * Android WebView memberi env(safe-area-inset-*) = 0px dan variabel Capacitor
 * tidak selalu sampai, sementara targetSdk 36 memaksa aplikasi menggambar di
 * balik status bar. Nilai aslinya hanya diketahui dari sisi Android.
 *
 * Mengembalikan true bila nilai atas berhasil didapat (> 0), supaya pemanggil
 * tahu kapan harus berhenti mencoba.
 */
/**
 * Membaca inset sistem apa adanya, untuk ditampilkan di Pemeriksaan Kesiapan HP.
 *
 * Dipakai mendiagnosis keluhan "tampilan terlalu naik": kalau angka dari
 * Android nol atau pluginnya gagal, penyebabnya jembatan; kalau angkanya wajar
 * tetapi tata letak tetap mentok, penyebabnya ada di CSS halaman.
 */
export async function ukurInsetSistem(): Promise<{
  atas: number;
  bawah: number;
} | null> {
  try {
    const inset = await Tugas.ambilInsetSistem();
    return { atas: Number(inset?.atas) || 0, bawah: Number(inset?.bawah) || 0 };
  } catch {
    return null;
  }
}

export async function tanamInsetSistem(): Promise<boolean> {
  try {
    const inset = await Tugas.ambilInsetSistem();
    const atas = Math.max(0, Number(inset?.atas) || 0);
    const akar = document.documentElement;
    // Nilai 0 TIDAK ditulis: gaya inline akan mengalahkan nilai dasar di CSS
    // (kelas is-apk) dan justru mengembalikan masalah tertutup status bar.
    if (atas > 0) {
      akar.style.setProperty("--app-safe-top", `${atas}px`);
    }
    akar.style.setProperty("--app-safe-bottom", `${Math.max(0, Number(inset?.bawah) || 0)}px`);
    akar.style.setProperty("--app-safe-left", `${Math.max(0, Number(inset?.kiri) || 0)}px`);
    akar.style.setProperty("--app-safe-right", `${Math.max(0, Number(inset?.kanan) || 0)}px`);
    return atas > 0;
  } catch {
    // Jembatan belum siap: nilai dasar dari CSS (kelas is-apk) yang dipakai.
    return false;
  }
}

/**
 * Memasang inset saat APK dibuka lalu menyegarkannya pada rotasi, perubahan
 * ukuran jendela, dan saat aplikasi kembali ke depan.
 *
 * PENTING — jangan menjaga fungsi ini dengan Capacitor.isPluginAvailable():
 * fungsi ini dijalankan sebagai JavaScript paling pertama dari main.tsx, dan
 * pada saat itu jembatan Capacitor BELUM mendaftarkan pluginnya. Penjagaan
 * semacam itu membuat fungsi keluar diam-diam dan inset tidak pernah terpasang
 * (bug nyata pada APK versionCode 8). Karena itu dipakai penanda build, lalu
 * pemanggilan plugin diulang sampai berhasil.
 */
export function pantauInsetSistem(): void {
  let sudahDapat = false;

  /**
   * Satu percobaan. Pemeriksaan platform ada DI DALAM sini, bukan sebagai
   * penjaga di awal fungsi, supaya percobaan berikutnya tetap jalan bila
   * jembatan Capacitor belum terpasang saat modul ini pertama dijalankan.
   */
  const coba = async () => {
    if (sudahDapat) return;
    if (!Capacitor.isNativePlatform()) return;
    // Penanda dipasang lebih dulu: CSS langsung punya nilai dasar yang aman
    // walau pemanggilan plugin di bawah belum berhasil.
    document.documentElement.classList.add("is-apk");
    sudahDapat = await tanamInsetSistem();
  };

  void coba();
  for (const jeda of [50, 150, 400, 1000, 2500]) {
    window.setTimeout(() => void coba(), jeda);
  }

  const segarkan = () => {
    sudahDapat = false;
    void coba();
  };
  window.addEventListener("resize", segarkan);
  window.addEventListener("orientationchange", segarkan);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") segarkan();
  });
}
