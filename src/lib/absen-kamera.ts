/**
 * Aturan "kapan kamera Face ID boleh terbuka sendiri" di layar absensi.
 *
 * Dipisah dari komponen supaya bisa diuji sungguhan: salah di sini berarti
 * kamera menyala saat petugas hanya ingin membaca riwayat, atau sebaliknya
 * petugas harus menggulir mencari tombol setiap kali mau absen.
 */
export interface KeadaanKameraAbsen {
  /** Hanya APK yang membuka kamera sendiri; di web tetap lewat tombol. */
  apk: boolean;
  /** Sudah pernah dibuka otomatis pada kunjungan layar ini. */
  sudahOtomatis: boolean;
  /** Kamera sedang menyala. */
  kameraTerbuka: boolean;
  /** Foto sudah dibekukan (absensi selesai diproses). */
  adaPreview: boolean;
  /** Tidak ada yang perlu diabsen: sudah absen masuk/keluar hari ini. */
  terkunci: boolean;
  /** "in" = absen masuk, "out" = absen keluar. */
  mode: "in" | "out";
  /** Shift sudah dipilih; wajib untuk absen masuk (Modul 3). */
  adaShift: boolean;
}

/**
 * true berarti kamera boleh dibuka tanpa menunggu ketukan.
 *
 * Catatan penting: untuk absen MASUK, shift wajib sudah terpilih. Membuka
 * kamera lebih dulu hanya akan membuat petugas berfoto lalu ditolak server,
 * dan fotonya terbuang.
 */
export function bolehBukaKameraOtomatis(k: KeadaanKameraAbsen): boolean {
  if (!k.apk) return false;
  if (k.sudahOtomatis) return false;
  if (k.kameraTerbuka || k.adaPreview) return false;
  if (k.terkunci) return false;
  if (k.mode === "in" && !k.adaShift) return false;
  return true;
}
