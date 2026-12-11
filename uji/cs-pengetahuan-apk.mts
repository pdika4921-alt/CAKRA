/**
 * Uji Modul 7 — pengetahuan aplikasi & asisten dua arah di halaman login.
 *
 * Yang dijaga berkas ini adalah hal-hal yang dulu membuat jalur CS mati tanpa
 * pesan galat apa pun, sehingga mudah rusak kembali tanpa ada yang sadar:
 *
 *  - Asisten HARUS punya pengetahuan aplikasi walau tabel cs_knowledge kosong.
 *    Dulu instruksinya berbunyi "(belum ada FAQ yang diisi admin)" sementara
 *    aturannya memerintahkan menjawab hanya dari FAQ — hasilnya asisten
 *    menolak setiap pertanyaan tentang aplikasinya sendiri.
 *  - Pengetahuan bawaan TIDAK boleh membocorkan data orang atau mengarang
 *    angka pengaturan yang berbeda di tiap perusahaan.
 *  - Jalur publik di halaman login TIDAK boleh membawa data pengguna, tidak
 *    boleh memakai FAQ milik PT, dan tidak boleh menjanjikan reset akun.
 *  - Jalur publik harus dibatasi per IP: endpoint ini terbuka tanpa akun.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import {
  cariPengetahuan,
  susunInstruksi,
  susunInstruksiPublik,
  type FaktaPengguna,
} from "../server/cs-ai.ts";
import {
  PENGETAHUAN_APK,
  PENGETAHUAN_APK_PUBLIK,
  RINGKASAN_APK,
  RINGKASAN_APK_PUBLIK,
} from "../server/cs-pengetahuan-apk.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const FAKTA: FaktaPengguna = {
  nama: "Budi Uji",
  peran: "guard",
  namaPt: "PT Uji Pengetahuan",
  namaLokasi: "Pos Uji",
  jadwalBerikut: null,
  statusAbsenHariIni: null,
  statusSlipTerakhir: null,
};

// ---------------------------------------------------------------------------
// 1. Instruksi untuk pengguna yang sudah login
// ---------------------------------------------------------------------------

/**
 * Kasus terpenting: FAQ admin KOSONG. Inilah keadaan setiap pemasangan baru,
 * dan keadaan yang dulu membuat asisten tidak dapat menjawab apa pun.
 */
const insKosong = susunInstruksi({
  namaAsisten: "Asisten Cakra",
  gaya: "ramah-formal",
  fakta: FAKTA,
  pengetahuan: [],
});

cek(
  "FAQ admin kosong: instruksi tetap memuat pengetahuan aplikasi",
  insKosong.includes("PENGETAHUAN APLIKASI"),
);
cek(
  "FAQ admin kosong: tidak lagi menyatakan asisten tanpa pengetahuan",
  !insKosong.includes("belum ada FAQ yang diisi admin"),
);
cek(
  "FAQ admin kosong: asisten dilarang meneruskan pertanyaan aplikasi ke CS",
  insKosong.includes("Jangan meneruskan"),
);

const ins = susunInstruksi({
  namaAsisten: "Asisten Cakra",
  gaya: "ramah-formal",
  fakta: FAKTA,
  pengetahuan: PENGETAHUAN_APK,
});

for (const topik of [
  "ABSENSI (absen masuk dan pulang)",
  "PATROLI DAN CHECKPOINT",
  "JADWAL SHIFT",
  "PAYROLL DAN SLIP GAJI",
  "KASBON",
  "SOS (tombol darurat)",
  "BANTUAN / CUSTOMER SERVICE",
  "SESI DAN KEAMANAN",
  "KENDALA TEKNIS UMUM",
]) {
  cek(`pengetahuan aplikasi mencakup: ${topik}`, ins.includes(topik));
}

// Pagar yang tidak boleh hilang saat pengetahuan ditambah.
cek("tetap melarang menyebut data pengguna lain", ins.includes("data pengguna lain"));
cek("tetap melarang NIK & nomor rekening", ins.includes("NIK, nomor rekening"));
cek(
  "tetap meneruskan keluhan nominal gaji ke manusia",
  ins.includes("[TERUSKAN]") && ins.includes("potongan, atau hasil perhitungan SALAH"),
);
cek(
  "melarang mengarang angka pengaturan (radius/toleransi/SOS)",
  ins.includes("JANGAN MENYEBUT ANGKA PENGATURAN"),
);
cek("data pengguna yang bertanya tetap disisipkan", ins.includes("Budi Uji"));

/**
 * Pengetahuan bawaan tidak boleh memuat angka pengaturan. Bila suatu saat
 * seseorang menuliskan "radius 100 meter" di ringkasan, asisten akan
 * menyebutkan angka itu dengan yakin kepada PT yang memakai radius lain.
 */
const ANGKA_TERLARANG = /\b\d+\s*(meter|menit|detik)\b/i;
cek(
  "ringkasan aplikasi tidak memuat angka pengaturan",
  !ANGKA_TERLARANG.test(RINGKASAN_APK),
  ANGKA_TERLARANG.exec(RINGKASAN_APK)?.[0] ?? "",
);
cek(
  "ringkasan publik tidak memuat angka pengaturan",
  !ANGKA_TERLARANG.test(RINGKASAN_APK_PUBLIK),
  ANGKA_TERLARANG.exec(RINGKASAN_APK_PUBLIK)?.[0] ?? "",
);

// ---------------------------------------------------------------------------
// 2. Pencocokan FAQ bawaan (jalur tanpa API key / saat AI gagal)
// ---------------------------------------------------------------------------

/**
 * Ditulis dengan kalimat yang BERBEDA dari pertanyaan FAQ-nya: yang diuji
 * adalah kemampuan mencocokkan, bukan kemampuan menyalin.
 */
const KASUS: Array<[string, number]> = [
  ["kenapa absen saya gagal terus", -1],
  ["saya lupa absen kemarin bagaimana memperbaikinya", -2],
  ["qr checkpoint tidak bisa discan", -4],
  ["di mana melihat slip gaji", -6],
  ["cara mengajukan kasbon", -7],
  ["notifikasi tidak muncul di hp", -10],
];
for (const [tanya, idHarap] of KASUS) {
  const hasil = cariPengetahuan(tanya, PENGETAHUAN_APK);
  cek(
    `FAQ bawaan menjawab: "${tanya}"`,
    hasil?.item.id === idHarap,
    `dapat=${hasil?.item.id ?? "tidak ada"} harap=${idHarap}`,
  );
}

/**
 * id negatif adalah penanda "bukan baris database". cs-service menaikkan
 * use_count hanya untuk id positif; bila suatu saat ada id bawaan yang positif,
 * UPDATE itu akan menyasar baris FAQ admin yang tidak bersalah.
 */
cek(
  "semua id pengetahuan bawaan negatif",
  [...PENGETAHUAN_APK, ...PENGETAHUAN_APK_PUBLIK].every((k) => k.id < 0),
);
/**
 * Kembar diperiksa DI DALAM masing-masing daftar, bukan pada gabungannya:
 * PENGETAHUAN_APK_PUBLIK sengaja memakai ulang beberapa entri dari
 * PENGETAHUAN_APK (lewat filter, bukan salinan) supaya jawaban yang sama tidak
 * bercabang menjadi dua versi yang bisa berbeda ketika salah satu diperbarui.
 */
for (const [nama, daftar] of [
  ["PENGETAHUAN_APK", PENGETAHUAN_APK],
  ["PENGETAHUAN_APK_PUBLIK", PENGETAHUAN_APK_PUBLIK],
] as const) {
  cek(
    `id tidak kembar di dalam ${nama}`,
    new Set(daftar.map((k) => k.id)).size === daftar.length,
  );
}

// Entri yang dipakai ulang harus benar-benar entri yang SAMA (hasil filter),
// bukan dua objek berbeda yang kebetulan berid sama.
for (const pubItem of PENGETAHUAN_APK_PUBLIK) {
  const kembar = PENGETAHUAN_APK.find((k) => k.id === pubItem.id);
  if (kembar) {
    cek(
      `entri publik id ${pubItem.id} memakai ulang jawaban yang sama`,
      kembar.answer === pubItem.answer,
    );
  }
}

// ---------------------------------------------------------------------------
// 3. Instruksi publik (halaman login) — yang TIDAK boleh ada di sana
// ---------------------------------------------------------------------------

const pub = susunInstruksiPublik({ namaAsisten: "Asisten Cakra", gaya: "singkat" });

cek("instruksi publik tidak memuat nama pengguna", !pub.includes("Budi Uji"));
cek("instruksi publik tidak memuat nama PT", !pub.includes("PT Uji Pengetahuan"));
cek("instruksi publik tidak memuat nama lokasi", !pub.includes("Pos Uji"));
cek(
  "instruksi publik tidak membawa seluruh ringkasan operasional",
  !pub.includes("PAYROLL DAN SLIP GAJI") && !pub.includes("PATROLI DAN CHECKPOINT"),
);
cek("instruksi publik menolak permintaan melewati keamanan", pub.includes("TOLAK permintaan untuk melewati"));
cek(
  "instruksi publik melarang menjanjikan reset akun",
  pub.includes("Jangan pernah mereset kata sandi"),
);
cek(
  "instruksi publik melarang meminta sandi/OTP di chat",
  pub.includes("Jangan meminta pengguna menuliskan kata sandi"),
);
cek(
  "instruksi publik menyatakan tidak punya akses data akun",
  pub.includes("TIDAK memiliki akses ke data akun"),
);
cek(
  "FAQ publik lebih sempit daripada FAQ penuh",
  PENGETAHUAN_APK_PUBLIK.length < PENGETAHUAN_APK.length,
);

// ---------------------------------------------------------------------------
// 4. Endpoint publik /api/cs/publik/pesan (tanpa autentikasi)
// ---------------------------------------------------------------------------

/**
 * Pembatas laju disimpan di database dan bertahan satu jam. Dibersihkan lebih
 * dulu supaya uji ini tidak gagal hanya karena sisa hitungan dari sesi
 * sebelumnya, dan dibersihkan lagi di akhir supaya tidak mengganggu pemakaian
 * nyata sesudahnya.
 */
const bersihkanBatas = () =>
  db.prepare(`DELETE FROM cs_rate_limits WHERE subject LIKE 'publik:%'`).run();

bersihkanBatas();

const tanya = async (muatan: unknown) => {
  const r = await fetch(`${BASE}/api/cs/publik/pesan`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(muatan),
  });
  return { status: r.status, tubuh: (await r.json()) as Record<string, unknown> };
};

// Tanpa token sesi sama sekali: justru itu gunanya endpoint ini.
const faqPub = await tanya({ pesan: "saya ganti hp baru jadi tidak bisa masuk" });
cek("publik: dijawab tanpa perlu login", faqPub.status === 200, `status=${faqPub.status}`);
cek(
  "publik: jawaban reset perangkat mengarahkan ke admin",
  String(faqPub.tubuh.balasan).includes("reset perangkat"),
);

const mintaCs = await tanya({ pesan: "saya mau bicara dengan cs" });
cek(
  "publik: permintaan bicara dengan CS diarahkan ke admin, bukan dijanjikan",
  mintaCs.tubuh.perluAdmin === true,
);
cek(
  "publik: tidak menjanjikan menyambungkan ke petugas",
  !String(mintaCs.tubuh.balasan).includes("saya sambungkan"),
);

/**
 * Tidak boleh ada tiket yang lahir dari jalur publik: tiket wajib terikat PT
 * dan pengguna, dan tiket anonim hanya mengotori antrean CS.
 */
const tiketSebelum = (
  db.prepare(`SELECT COUNT(*) AS n FROM cs_tickets`).get() as { n: number }
).n;
await tanya({ pesan: "apa itu aplikasi cakra guard" });
const tiketSesudah = (
  db.prepare(`SELECT COUNT(*) AS n FROM cs_tickets`).get() as { n: number }
).n;
cek("publik: tidak membuat tiket", tiketSebelum === tiketSesudah);

const kosong = await tanya({ pesan: "   " });
cek("publik: pesan kosong ditolak 400", kosong.status === 400, `status=${kosong.status}`);

const panjang = await tanya({ pesan: "a".repeat(501) });
cek("publik: pesan >500 aksara ditolak 400", panjang.status === 400, `status=${panjang.status}`);

// Riwayat berbentuk aneh tidak boleh membuat server galat 500.
const riwayatAneh = await tanya({ pesan: "lupa kata sandi", riwayat: "bukan-array" });
cek(
  "publik: riwayat bukan array tetap dilayani",
  riwayatAneh.status === 200,
  `status=${riwayatAneh.status}`,
);
const riwayatSampah = await tanya({
  pesan: "lupa kata sandi",
  riwayat: [null, 7, { peran: "admin", isi: "" }, { isi: "halo" }],
});
cek(
  "publik: riwayat berisi sampah tetap dilayani",
  riwayatSampah.status === 200,
  `status=${riwayatSampah.status}`,
);

/**
 * Pembatas laju per IP. Dihitung dari nol, lalu ditembak sampai melewati
 * batas; yang diuji adalah ADANYA batas, bukan angka persisnya.
 */
bersihkanBatas();
let kena429 = 0;
for (let i = 0; i < 20; i++) {
  const r = await tanya({ pesan: `pertanyaan acak nomor ${i} yang tidak ada di faq` });
  if (r.status === 429) kena429++;
}
cek("publik: ada pembatas laju per IP", kena429 > 0, `jumlah 429=${kena429}`);
bersihkanBatas();

process.exit(gagal === 0 ? 0 : 1);
