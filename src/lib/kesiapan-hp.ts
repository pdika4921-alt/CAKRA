/**
 * Modul 1.5 — Pemeriksaan Kesiapan HP.
 *
 * Memeriksa hal-hal yang membuat SOS, notifikasi, dan patroli gagal saat
 * aplikasi ditinggal di latar belakang, lalu memberi tombol menuju halaman
 * pengaturan HP yang tepat beserta panduan sesuai merek.
 *
 * Catatan penting: hasil pemeriksaan hanya PERINGATAN, tidak memblokir absen
 * (sesuai 1.5). Beberapa item (autostart, aplikasi dikunci di menu aplikasi
 * terbaru) TIDAK dapat dibaca oleh aplikasi mana pun di Android — tidak ada
 * API resminya — sehingga item itu dikonfirmasi sendiri oleh pengguna.
 */
import { bukaPengaturanPerangkat, statusKesiapanOtomatis } from "./layanan-tugas";

export type StatusItem = "siap" | "belum" | "perlu_dicek_manual";

export interface ItemKesiapan {
  id:
    | "notifikasi"
    | "lokasiSelalu"
    | "optimasiBateraiMati"
    | "autostart"
    | "dikunciDiAplikasiTerbaru";
  judul: string;
  keterangan: string;
  status: StatusItem;
  /** Apakah status bisa dibaca otomatis atau harus dikonfirmasi pengguna. */
  otomatis: boolean;
  /** Panduan langkah sesuai merek HP. */
  panduan: string[];
  /** Tujuan tombol "Buka Pengaturan". */
  tujuanPengaturan: TujuanPengaturan;
}

export type TujuanPengaturan =
  | "notifikasi"
  | "lokasi"
  | "baterai"
  | "autostart"
  | "aplikasi";

// ---------------------------------------------------------------------------
// Deteksi merek HP
// ---------------------------------------------------------------------------

export type MerekHp =
  | "xiaomi"
  | "oppo"
  | "vivo"
  | "realme"
  | "infinix"
  | "samsung"
  | "huawei"
  | "tecno"
  | "lainnya";

/**
 * Pola pengenal merek dari user-agent WebView.
 *
 * Catatan: JANGAN menaruh `\b` setelah `\d` pada kode model, karena nomor
 * model berlanjut dengan digit lain (CPH2565, RMX3710) sehingga tidak ada
 * batas kata di sana dan pencocokan gagal. Pakai `\d+` tanpa `\b` penutup.
 */
const POLA_MEREK: Array<{ merek: MerekHp; pola: RegExp }> = [
  { merek: "xiaomi", pola: /\b(xiaomi|redmi|poco|miui|mi\s?\d+)/i },
  { merek: "oppo", pola: /\b(oppo|coloros|cph\d+)/i },
  { merek: "vivo", pola: /\b(vivo|funtouch|iqoo)/i },
  { merek: "realme", pola: /\b(realme|rmx\d+)/i },
  { merek: "infinix", pola: /\b(infinix|xos)/i },
  { merek: "tecno", pola: /\b(tecno|hios)/i },
  { merek: "samsung", pola: /\b(samsung|galaxy|oneui|sm-[a-z]\d+)/i },
  { merek: "huawei", pola: /\b(huawei|honor|emui|harmonyos)/i },
];

export function deteksiMerekHp(userAgent = navigator.userAgent): MerekHp {
  for (const { merek, pola } of POLA_MEREK) {
    if (pola.test(userAgent)) return merek;
  }
  return "lainnya";
}

export const NAMA_MEREK: Record<MerekHp, string> = {
  xiaomi: "Xiaomi / Redmi / POCO",
  oppo: "OPPO",
  vivo: "vivo",
  realme: "realme",
  infinix: "Infinix",
  tecno: "TECNO",
  samsung: "Samsung",
  huawei: "Huawei / Honor",
  lainnya: "HP Anda",
};

/** Panduan autostart per merek — jalur menu berbeda di tiap antarmuka. */
const PANDUAN_AUTOSTART: Record<MerekHp, string[]> = {
  xiaomi: [
    "Buka Pengaturan → Aplikasi → Kelola aplikasi → Cakra Guard",
    'Nyalakan "Mulai otomatis" (Autostart)',
    'Masih di halaman itu, pilih "Hemat baterai" → "Tanpa batasan"',
  ],
  oppo: [
    "Buka Pengaturan → Baterai → Penggunaan daya aplikasi",
    "Pilih Cakra Guard → izinkan aktivitas latar belakang",
    'Pengaturan → Kelola aplikasi → Cakra Guard → nyalakan "Mulai otomatis"',
  ],
  vivo: [
    "Buka Pengaturan → Baterai → Konsumsi daya tinggi di latar belakang",
    "Izinkan Cakra Guard berjalan di latar belakang",
    'Pengaturan → Aplikasi → Akses khusus → "Mulai otomatis" → aktifkan Cakra Guard',
  ],
  realme: [
    "Buka Pengaturan → Aplikasi → Kelola aplikasi → Cakra Guard",
    'Nyalakan "Mulai otomatis"',
    'Pengaturan → Baterai → Hemat daya aplikasi → Cakra Guard → "Jangan batasi"',
  ],
  infinix: [
    "Buka Pengaturan → Baterai → Hemat daya aplikasi",
    'Pilih Cakra Guard → "Tanpa batasan"',
    'Pengaturan → Aplikasi → Mulai otomatis → aktifkan Cakra Guard',
  ],
  tecno: [
    "Buka Pengaturan → Baterai → Hemat daya aplikasi → Cakra Guard",
    'Pilih "Tanpa batasan"',
    "Pengaturan → Aplikasi khusus → Mulai otomatis → aktifkan Cakra Guard",
  ],
  samsung: [
    "Buka Pengaturan → Baterai → Batas penggunaan latar belakang",
    'Pastikan Cakra Guard TIDAK ada di daftar "Aplikasi tidur" / "Aplikasi tidur lelap"',
    'Pengaturan → Baterai → Cakra Guard → "Tidak dibatasi"',
  ],
  huawei: [
    "Buka Pengaturan → Baterai → Peluncuran aplikasi",
    'Matikan "Kelola otomatis" untuk Cakra Guard',
    'Aktifkan "Peluncuran otomatis", "Peluncuran sekunder", dan "Jalan di latar belakang"',
  ],
  lainnya: [
    "Buka Pengaturan → Aplikasi → Cakra Guard",
    'Cari pengaturan "Mulai otomatis" / "Autostart" dan aktifkan',
    'Cari pengaturan baterai dan pilih "Tanpa batasan"',
  ],
};

const PANDUAN_KUNCI_APLIKASI: Record<MerekHp, string[]> = {
  xiaomi: [
    "Tekan tombol aplikasi terbaru (kotak / geser dari bawah)",
    "Tekan lama kartu Cakra Guard",
    "Ketuk ikon kunci 🔒 yang muncul",
  ],
  oppo: [
    "Buka menu aplikasi terbaru",
    "Tekan lama kartu Cakra Guard",
    'Pilih "Kunci"',
  ],
  vivo: [
    "Buka menu aplikasi terbaru",
    "Geser kartu Cakra Guard ke bawah",
    "Ketuk ikon kunci yang muncul",
  ],
  realme: [
    "Buka menu aplikasi terbaru",
    "Tekan lama kartu Cakra Guard",
    'Pilih "Kunci aplikasi"',
  ],
  infinix: [
    "Buka menu aplikasi terbaru",
    "Tekan lama kartu Cakra Guard",
    "Ketuk ikon kunci",
  ],
  tecno: [
    "Buka menu aplikasi terbaru",
    "Tekan lama kartu Cakra Guard",
    "Ketuk ikon kunci",
  ],
  samsung: [
    "Buka menu aplikasi terbaru",
    "Ketuk ikon aplikasi Cakra Guard di atas kartunya",
    'Pilih "Kunci aplikasi ini"',
  ],
  huawei: [
    "Buka menu aplikasi terbaru",
    "Geser kartu Cakra Guard ke bawah atau tekan lama",
    "Ketuk ikon kunci",
  ],
  lainnya: [
    "Buka menu aplikasi terbaru",
    "Tekan lama kartu Cakra Guard",
    "Cari opsi kunci / pin aplikasi",
  ],
};

// ---------------------------------------------------------------------------
// Pemeriksaan status
// ---------------------------------------------------------------------------

/** Izin notifikasi: dapat dibaca lewat Notification.permission di WebView. */
async function cekIzinNotifikasi(): Promise<StatusItem> {
  try {
    if (typeof Notification === "undefined") return "perlu_dicek_manual";
    if (Notification.permission === "granted") return "siap";
    return "belum";
  } catch {
    return "perlu_dicek_manual";
  }
}

/**
 * Izin lokasi. Permissions API hanya melaporkan izin lokasi secara umum,
 * TIDAK bisa membedakan "Saat aplikasi digunakan" dengan "Selalu". Karena itu
 * izin yang belum granted pasti "belum", sedangkan yang sudah granted masih
 * perlu dikonfirmasi pengguna bahwa pilihannya "Izinkan sepanjang waktu".
 */
async function cekIzinLokasi(): Promise<StatusItem> {
  try {
    const hasil = await navigator.permissions?.query({
      name: "geolocation" as PermissionName,
    });
    if (!hasil) return "perlu_dicek_manual";
    if (hasil.state === "granted") return "perlu_dicek_manual";
    return "belum";
  } catch {
    return "perlu_dicek_manual";
  }
}

/**
 * Membuat daftar checklist kesiapan.
 *
 * `konfirmasiPengguna` berisi item yang sudah dicentang sendiri oleh pengguna
 * (untuk hal yang tidak punya API pembacaan, mis. autostart).
 */
export async function periksaKesiapanHp(
  konfirmasiPengguna: Partial<Record<ItemKesiapan["id"], boolean>> = {},
): Promise<{ merek: MerekHp; namaMerek: string; items: ItemKesiapan[] }> {
  const merek = deteksiMerekHp();
  const [statusNotif, statusLokasi, statusNative] = await Promise.all([
    cekIzinNotifikasi(),
    cekIzinLokasi(),
    statusKesiapanOtomatis(),
  ]);

  const konfirmasi = (id: ItemKesiapan["id"], bawaan: StatusItem): StatusItem =>
    konfirmasiPengguna[id] === true ? "siap" : bawaan;

  // Pengecualian hemat baterai BISA dibaca otomatis lewat plugin Android.
  // Di web / APK tanpa plugin, nilainya null sehingga tetap dikonfirmasi
  // pengguna.
  const statusBaterai: StatusItem =
    statusNative.optimasiBateraiMati === null
      ? konfirmasi("optimasiBateraiMati", "perlu_dicek_manual")
      : statusNative.optimasiBateraiMati
        ? "siap"
        : "belum";
  const bateraiOtomatis = statusNative.optimasiBateraiMati !== null;

  const items: ItemKesiapan[] = [
    {
      id: "notifikasi",
      judul: "Izin notifikasi",
      keterangan:
        "Tanpa izin ini, panggilan SOS dan perintah patroli tidak muncul di HP Anda.",
      status: statusNotif,
      otomatis: true,
      tujuanPengaturan: "notifikasi",
      panduan: [
        "Buka Pengaturan → Notifikasi → Cakra Guard",
        "Aktifkan semua notifikasi, terutama kategori SOS",
        'Pastikan kategori SOS diizinkan tampil saat HP terkunci',
      ],
    },
    {
      id: "lokasiSelalu",
      judul: 'Izin lokasi "Selalu"',
      keterangan:
        'Pilih "Izinkan sepanjang waktu" agar posisi tetap terkirim saat aplikasi di latar belakang.',
      status: konfirmasi("lokasiSelalu", statusLokasi),
      otomatis: false,
      tujuanPengaturan: "lokasi",
      panduan: [
        "Buka Pengaturan → Aplikasi → Cakra Guard → Izin → Lokasi",
        'Pilih "Izinkan sepanjang waktu"',
        'Aktifkan juga "Gunakan lokasi presisi"',
      ],
    },
    {
      id: "optimasiBateraiMati",
      judul: "Optimasi baterai dimatikan",
      keterangan:
        "Penghemat baterai dapat menghentikan aplikasi di latar belakang sehingga SOS tidak terkirim.",
      status: statusBaterai,
      otomatis: bateraiOtomatis,
      tujuanPengaturan: "baterai",
      panduan: [
        "Buka Pengaturan → Baterai → Cakra Guard",
        'Pilih "Tanpa batasan" / "Jangan optimalkan"',
        ...PANDUAN_AUTOSTART[merek].slice(-1),
      ],
    },
    {
      id: "autostart",
      judul: "Mulai otomatis (Autostart)",
      keterangan: `Khusus ${NAMA_MEREK[merek]}: tanpa autostart, aplikasi tidak hidup lagi setelah HP restart.`,
      status: konfirmasi("autostart", "perlu_dicek_manual"),
      otomatis: false,
      tujuanPengaturan: "autostart",
      panduan: PANDUAN_AUTOSTART[merek],
    },
    {
      id: "dikunciDiAplikasiTerbaru",
      judul: "Aplikasi dikunci di menu aplikasi terbaru",
      keterangan:
        "Mengunci aplikasi mencegahnya ditutup saat HP membersihkan memori.",
      status: konfirmasi("dikunciDiAplikasiTerbaru", "perlu_dicek_manual"),
      otomatis: false,
      tujuanPengaturan: "aplikasi",
      panduan: PANDUAN_KUNCI_APLIKASI[merek],
    },
  ];

  return { merek, namaMerek: NAMA_MEREK[merek], items };
}

/** Semua item sudah siap? Dipakai untuk peringatan saat absen masuk. */
export function semuaSiap(items: ItemKesiapan[]): boolean {
  return items.every((item) => item.status === "siap");
}

export function itemBelumSiap(items: ItemKesiapan[]): ItemKesiapan[] {
  return items.filter((item) => item.status !== "siap");
}

/**
 * Membuka halaman pengaturan HP yang tepat lewat plugin Android.
 *
 * Mengembalikan false bila halamannya tidak ada di perangkat ini (jalur menu
 * autostart berbeda antarpabrikan dan dapat berubah antarversi), supaya UI
 * menampilkan panduan langkah manual — lebih baik daripada tombol yang
 * diam-diam tidak melakukan apa pun.
 */
export async function bukaPengaturanHp(tujuan: TujuanPengaturan): Promise<boolean> {
  return bukaPengaturanPerangkat(tujuan);
}
