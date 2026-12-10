/**
 * Uji Modul 9 — slip gaji: mesin hitung komponen dinamis.
 *
 * Sasaran utama: angka wajib Bagian C harus cocok PERSIS.
 *   Total Pendapatan 8.149.884 / Total Potongan 284.600 / Gaji Bersih 7.865.284
 */
import {
  bulatkan,
  hitungKomponen,
  hitungSlip,
  type AturanPeriode,
  type DasarGaji,
  type Komponen,
  type RekapKehadiran,
} from "../server/payroll-komponen.js";

let lulus = 0;
let gagal = 0;
const pesanGagal: string[] = [];

function cek(nama: string, dapat: unknown, harap: unknown) {
  const a = JSON.stringify(dapat);
  const b = JSON.stringify(harap);
  const ok = a === b;
  if (ok) {
    lulus += 1;
  } else {
    gagal += 1;
    pesanGagal.push(`${nama}\n  dapat : ${a}\n  harap : ${b}`);
  }
  /* Penjalan uji (uji/jalankan-semua.mts) menghitung baris yang DIAWALI
     "LULUS"/"GAGAL". Tanpa format ini berkas uji terhitung 0 lulus / 0 gagal
     dan kegagalan tidak muncul di ringkasan. */
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${ok ? "" : ` | dapat ${a}, harap ${b}`}`);
}

// --------------------------------------------------------------- pembulatan
cek("bulatkan ke rupiah terdekat (naik)", bulatkan(339884.3931, 1), 339884);
cek("bulatkan ke rupiah terdekat (0,5 naik)", bulatkan(100.5, 1), 101);
cek("bulatkan kelipatan 100", bulatkan(339884, 100), 339900);
cek("bulatkan kelipatan 0 dianggap 1", bulatkan(55.6, 0), 56);
cek("bulatkan NaN jadi 0", bulatkan(Number.NaN, 1), 0);

// ------------------------------------------------- dasar: kasus Bagian C
const dasar: DasarGaji = {
  gaji_pokok: 5_600_000,
  tunjangan_jabatan: 1_800_000,
  tunjangan_parkir: 150_000,
  uang_makan_per_hari: 10_000, // 26 hari hadir -> 260.000
  tarif_lembur_per_jam: 0,
};

const rekap: RekapKehadiran = {
  hari_hadir: 26,
  hari_tidak_hadir: 1,
  hari_cuti: 0,
  hari_izin: 0,
  hari_sakit: 0,
  kali_terlambat: 8,
  kali_pulang_cepat: 0,
  kali_lupa_absen: 0,
  kali_izin_setengah_hari: 0,
  kali_izin_tengah_jam: 0,
  kali_shift_malam: 0,
  jam_lembur_terbobot: 10.5,
  persen_checkpoint: 0,
};

const aturan: AturanPeriode = {
  pembagi_lembur: 173,
  pembulatan_rupiah: 1,
  hari_kerja_standar: 26,
};

function k(p: Partial<Komponen> & Pick<Komponen, "kode" | "nama" | "tipe" | "metode" | "urutan">): Komponen {
  return {
    id: null,
    nilai: 0,
    dasar: null,
    batas_upah: null,
    pemicu: null,
    ambang: null,
    ...p,
  };
}

const komponenBagianC: Komponen[] = [
  k({ kode: "GAJI_POKOK", nama: "Gaji Pokok", tipe: "PENDAPATAN", metode: "TETAP", dasar: "gaji_pokok", urutan: 10 }),
  k({ kode: "TUNJ_JABATAN", nama: "Tunjangan Jabatan", tipe: "PENDAPATAN", metode: "TETAP", dasar: "tunjangan_jabatan", urutan: 20 }),
  k({ kode: "UANG_MAKAN", nama: "Uang Makan", tipe: "PENDAPATAN", metode: "PER_HARI_HADIR", dasar: "uang_makan_per_hari", urutan: 30 }),
  k({ kode: "TUNJ_PARKIR", nama: "Tunjangan Parkir", tipe: "PENDAPATAN", metode: "TETAP", dasar: "tunjangan_parkir", urutan: 40 }),
  k({ kode: "LEMBUR", nama: "Lembur", tipe: "PENDAPATAN", metode: "LEMBUR", nilai: 1, urutan: 50 }),
  k({ kode: "POT_ABSEN", nama: "Potongan Absen", tipe: "POTONGAN", metode: "PER_KEJADIAN", nilai: 20_000, pemicu: "tidak_hadir", urutan: 110 }),
  k({ kode: "POT_TERLAMBAT", nama: "Potongan Terlambat", tipe: "POTONGAN", metode: "PER_KEJADIAN", nilai: 1_950, pemicu: "terlambat", urutan: 120 }),
  k({ kode: "BPJS_KESEHATAN", nama: "BPJS Kesehatan", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 1, dasar: "gaji_pokok", urutan: 130 }),
  k({ kode: "BPJS_JHT", nama: "BPJS TK - JHT", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 2, dasar: "gaji_pokok", urutan: 140 }),
  k({ kode: "BPJS_JP", nama: "BPJS TK - JP", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 1, dasar: "gaji_pokok", urutan: 150 }),
  k({ kode: "PPH21", nama: "PPh 21", tipe: "POTONGAN", metode: "MANUAL", urutan: 160 }),
];

const hasil = hitungSlip(komponenBagianC, dasar, rekap, aturan, { PPH21: 25_000 });
const per = (kode: string) => hasil.baris.find((b) => b.kode === kode)?.jumlah;

// ------------------------------------------------------- komponen satuan
cek("gaji pokok", per("GAJI_POKOK"), 5_600_000);
cek("tunjangan jabatan", per("TUNJ_JABATAN"), 1_800_000);
cek("uang makan 26 hari", per("UANG_MAKAN"), 260_000);
cek("tunjangan parkir", per("TUNJ_PARKIR"), 150_000);
cek("lembur 10,5 jam / pembagi 173", per("LEMBUR"), 339_884);
cek("potongan absen 1 x 20.000", per("POT_ABSEN"), 20_000);
cek("potongan terlambat 8 x 1.950", per("POT_TERLAMBAT"), 15_600);
cek("BPJS Kesehatan 1%", per("BPJS_KESEHATAN"), 56_000);
cek("BPJS JHT 2%", per("BPJS_JHT"), 112_000);
cek("BPJS JP 1%", per("BPJS_JP"), 56_000);
cek("PPh21 manual", per("PPH21"), 25_000);

// --------------------------------------------- ANGKA WAJIB BAGIAN C
cek("TOTAL PENDAPATAN Bagian C", hasil.total_pendapatan, 8_149_884);
cek("TOTAL POTONGAN Bagian C", hasil.total_potongan, 284_600);
cek("GAJI BERSIH Bagian C", hasil.gaji_bersih, 7_865_284);

// Total harus benar-benar jumlah komponen yang sudah dibulatkan.
const jumlahPendapatan = hasil.baris
  .filter((b) => b.tipe === "PENDAPATAN")
  .reduce((t, b) => t + b.jumlah, 0);
cek("total = jumlah komponen dibulatkan", jumlahPendapatan, hasil.total_pendapatan);

// ------------------------------------------------------- urutan & isi slip
cek("jumlah baris slip", hasil.baris.length, 11);
cek(
  "urutan baris mengikuti kolom urutan",
  hasil.baris.map((b) => b.kode),
  [
    "GAJI_POKOK", "TUNJ_JABATAN", "UANG_MAKAN", "TUNJ_PARKIR", "LEMBUR",
    "POT_ABSEN", "POT_TERLAMBAT", "BPJS_KESEHATAN", "BPJS_JHT", "BPJS_JP", "PPH21",
  ],
);
cek(
  "dasar hitung lembur dijelaskan",
  hasil.baris.find((b) => b.kode === "LEMBUR")?.dasar_hitung,
  "10,5 jam-terbobot x (5.600.000 / 173)",
);
cek("PPh21 ditandai manual", hasil.baris.find((b) => b.kode === "PPH21")?.diisi_manual, true);

// --------------------------------------------- pembagi lembur dari pengaturan
const lembur173 = hitungKomponen(
  k({ kode: "L", nama: "Lembur", tipe: "PENDAPATAN", metode: "LEMBUR", nilai: 1, urutan: 1 }),
  dasar, rekap, aturan,
);
const lembur200 = hitungKomponen(
  k({ kode: "L", nama: "Lembur", tipe: "PENDAPATAN", metode: "LEMBUR", nilai: 1, urutan: 1 }),
  dasar, rekap, { ...aturan, pembagi_lembur: 200 },
);
cek("pembagi 173", lembur173?.jumlah, 339_884);
cek("pembagi 200 mengubah hasil", lembur200?.jumlah, Math.round(10.5 * (5_600_000 / 200)));
cek("pembagi 0 jatuh ke 173", hitungKomponen(
  k({ kode: "L", nama: "L", tipe: "PENDAPATAN", metode: "LEMBUR", nilai: 1, urutan: 1 }),
  dasar, rekap, { ...aturan, pembagi_lembur: 0 },
)?.jumlah, 339_884);

// Pengali lembur (misal 1,5x) harus berpengaruh.
cek("pengali lembur 1,5", hitungKomponen(
  k({ kode: "L", nama: "L", tipe: "PENDAPATAN", metode: "LEMBUR", nilai: 1.5, urutan: 1 }),
  dasar, rekap, aturan,
)?.jumlah, Math.round(10.5 * (5_600_000 / 173) * 1.5));

// --------------------------------------------------- batas upah persentase
cek("persentase dengan batas upah", hitungKomponen(
  k({ kode: "JP", nama: "JP", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 1, dasar: "gaji_pokok", batas_upah: 5_000_000, urutan: 1 }),
  dasar, rekap, aturan,
)?.jumlah, 50_000);
cek("batas upah lebih besar tidak membatasi", hitungKomponen(
  k({ kode: "JP", nama: "JP", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 1, dasar: "gaji_pokok", batas_upah: 99_000_000, urutan: 1 }),
  dasar, rekap, aturan,
)?.jumlah, 56_000);
cek("batas upah 0 diabaikan", hitungKomponen(
  k({ kode: "JP", nama: "JP", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 1, dasar: "gaji_pokok", batas_upah: 0, urutan: 1 }),
  dasar, rekap, aturan,
)?.jumlah, 56_000);

// ------------------------------------------------------ insentif patroli
const insentif = (persen: number, ambang: number | null) => hitungKomponen(
  k({ kode: "IP", nama: "Insentif", tipe: "PENDAPATAN", metode: "INSENTIF_PATROLI", nilai: 200_000, ambang, urutan: 1 }),
  dasar, { ...rekap, persen_checkpoint: persen }, aturan,
)?.jumlah;
cek("insentif: tepat di ambang -> dapat", insentif(90, 90), 200_000);
cek("insentif: di atas ambang -> dapat", insentif(95.5, 90), 200_000);
cek("insentif: di bawah ambang -> nol", insentif(89.9, 90), 0);
cek("insentif: ambang kosong -> nol (tidak asal bayar)", insentif(100, null), 0);

// ------------------------------------------------- shift malam & per kejadian
cek("tunjangan shift malam 8 shift", hitungKomponen(
  k({ kode: "SM", nama: "Shift Malam", tipe: "PENDAPATAN", metode: "PER_SHIFT", nilai: 15_000, pemicu: "shift_malam", urutan: 1 }),
  dasar, { ...rekap, kali_shift_malam: 8 }, aturan,
)?.jumlah, 120_000);
cek("per kejadian: lupa absen", hitungKomponen(
  k({ kode: "LA", nama: "Lupa Absen", tipe: "POTONGAN", metode: "PER_KEJADIAN", nilai: 25_000, pemicu: "lupa_absen", urutan: 1 }),
  dasar, { ...rekap, kali_lupa_absen: 3 }, aturan,
)?.jumlah, 75_000);
cek("pemicu tak dikenal -> nol", hitungKomponen(
  k({ kode: "X", nama: "X", tipe: "POTONGAN", metode: "PER_KEJADIAN", nilai: 50_000, pemicu: "entah_apa", urutan: 1 }),
  dasar, rekap, aturan,
)?.jumlah, 0);
cek("dasar tak dikenal -> nol", hitungKomponen(
  k({ kode: "Y", nama: "Y", tipe: "PENDAPATAN", metode: "TETAP", dasar: "tidak_ada_kolom", urutan: 1 }),
  dasar, rekap, aturan,
)?.jumlah, 0);

// --------------------------------- metode MANUAL tidak dihitung mesin
cek("hitungKomponen MANUAL -> null", hitungKomponen(
  k({ kode: "BONUS", nama: "Bonus", tipe: "PENDAPATAN", metode: "MANUAL", nilai: 999_999, urutan: 1 }),
  dasar, rekap, aturan,
), null);
const manualKosong = hitungSlip(
  [k({ kode: "BONUS", nama: "Bonus", tipe: "PENDAPATAN", metode: "MANUAL", urutan: 1 })],
  dasar, rekap, aturan, {},
);
cek("MANUAL tanpa isian -> baris tetap ada, nol", manualKosong.baris[0]?.jumlah, 0);
cek("MANUAL tanpa isian -> total nol", manualKosong.total_pendapatan, 0);
cek("MANUAL nilai master diabaikan", hitungSlip(
  [k({ kode: "BONUS", nama: "Bonus", tipe: "PENDAPATAN", metode: "MANUAL", nilai: 999_999, urutan: 1 })],
  dasar, rekap, aturan, { BONUS: 500_000 },
).total_pendapatan, 500_000);

// ------------------------------------- pembulatan per komponen, bukan total
const aturanRibuan: AturanPeriode = { ...aturan, pembulatan_rupiah: 1_000 };
const hasilRibuan = hitungSlip(komponenBagianC, dasar, rekap, aturanRibuan, { PPH21: 25_000 });
cek("pembulatan 1.000: lembur", hasilRibuan.baris.find((b) => b.kode === "LEMBUR")?.jumlah, 340_000);
cek("pembulatan 1.000: potongan terlambat", hasilRibuan.baris.find((b) => b.kode === "POT_TERLAMBAT")?.jumlah, 16_000);
cek(
  "pembulatan 1.000: total = jumlah komponen bulat",
  hasilRibuan.total_pendapatan,
  5_600_000 + 1_800_000 + 260_000 + 150_000 + 340_000,
);

// ----------------------------------------------- metode tak dikenal aman
const aneh = hitungKomponen(
  k({ kode: "Z", nama: "Z", tipe: "PENDAPATAN", metode: "METODE_BARU", nilai: 100, urutan: 1 }),
  dasar, rekap, aturan,
);
cek("metode tak dikenal -> nol", aneh?.jumlah, 0);
cek("metode tak dikenal -> ditandai di slip", aneh?.dasar_hitung, 'metode "METODE_BARU" tidak dikenal');

// ------------------------------------------------------------ slip kosong
const kosong = hitungSlip([], dasar, rekap, aturan);
cek("slip tanpa komponen: pendapatan 0", kosong.total_pendapatan, 0);
cek("slip tanpa komponen: bersih 0", kosong.gaji_bersih, 0);

// Gaji bersih boleh negatif bila potongan melebihi pendapatan — jangan
// dipaksa nol, karena itu menyembunyikan kesalahan input HRD.
const minus = hitungSlip(
  [k({ kode: "P", nama: "Potongan Besar", tipe: "POTONGAN", metode: "TETAP", nilai: 1_000_000, urutan: 1 })],
  dasar, rekap, aturan,
);
cek("gaji bersih negatif tidak disembunyikan", minus.gaji_bersih, -1_000_000);

// ---------------------------------------------------------------- laporan
console.log(`\nUji Modul 9 (slip gaji): ${lulus} lulus / ${gagal} gagal`);
if (pesanGagal.length) {
  console.log("\nRincian gagal:\n" + pesanGagal.join("\n\n"));
}
process.exit(gagal === 0 ? 0 : 1);
