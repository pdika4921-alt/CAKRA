/**
 * Uji Modul 9 — mesin perhitungan payroll benar-benar terpakai.
 *
 * Yang dijaga berkas ini adalah cacat-cacat yang pernah nyata terjadi dan
 * semuanya diam: tidak ada pesan galat, uji lama tetap hijau, dan baru
 * ketahuan ketika angkanya dibandingkan manual.
 *
 *  - `computeAndStoreSlip` pernah tidak dipanggil sama sekali. Seluruh master
 *    `payroll_komponen` menganggur sehingga tunjangan, uang makan, pembulatan,
 *    dan PPh 21 tidak ikut terhitung. Penanda paling jelas: tabel
 *    `payroll_slip_komponen` kosong walau master komponen terisi.
 *  - Pengaturan payroll pernah dibaca tanpa `company_id`, jadi semua PT
 *    memakai pengaturan PT dengan id terkecil.
 *  - Satu bulan bisa dibuat berkali-kali sampai menumpuk.
 *  - Status 'PUBLISHED' ditolak CHECK constraint sehingga slip tidak pernah
 *    bisa diterbitkan.
 *  - Lembur dihitung sebagai "jam kerja di atas 8", keliru untuk shift 12 jam.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
const cekSama = (nama: string, dapat: unknown, harap: unknown) =>
  cek(nama, String(dapat) === String(harap), `dapat=${dapat} harap=${harap}`);

function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  if (!u) throw new Error(`user ${userId} tidak ada di database uji`);
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-payroll", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}

const api = async (tok: string, path: string, opt: any = {}) => {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, ...(opt.headers || {}) },
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};

// ---------------------------------------------------------------------------
// Data uji terisolasi: PT sendiri, supaya data nyata tidak tersentuh.
// ---------------------------------------------------------------------------
const PT = 9301;
const TAHUN = 2031;        // jauh dari data nyata
const BULAN = "07";
const UID = 930101;
const SITE = 930191;

function bersihkan() {
  db.prepare("DELETE FROM payroll_slip_komponen WHERE payroll_detail_id IN (SELECT id FROM payroll_detail WHERE payroll_id IN (SELECT id FROM payroll_periode WHERE company_id = ?))").run(PT);
  db.prepare("DELETE FROM payroll_detail WHERE payroll_id IN (SELECT id FROM payroll_periode WHERE company_id = ?)").run(PT);
  db.prepare("DELETE FROM payroll_periode WHERE company_id = ?").run(PT);
  db.prepare("DELETE FROM attendance_logs WHERE company_id = ?").run(PT);
  db.prepare("DELETE FROM payroll_komponen WHERE company_id = ?").run(PT);
  db.prepare("DELETE FROM payroll_settings WHERE company_id = ?").run(PT);
  db.prepare("DELETE FROM master_gaji_karyawan WHERE user_id = ?").run(UID);
  db.prepare("DELETE FROM users WHERE id = ?").run(UID);
  db.prepare("DELETE FROM sites WHERE id = ?").run(SITE);
  db.prepare("DELETE FROM companies WHERE id = ?").run(PT);
}

bersihkan();

db.prepare("INSERT INTO companies (id, code, name) VALUES (?, ?, ?)").run(PT, "UJIMESIN9301", "PT Uji Mesin Payroll");
db.prepare(
  `INSERT INTO sites (id, company_id, code, name, address, lat, lng)
   VALUES (?, ?, 'UJIPOS', 'Pos Uji', 'Jl. Uji No. 1', -6.2, 106.8)`,
).run(SITE, PT);
db.prepare(
  `INSERT INTO users (id, company_id, nik, full_name, email, role, approval_status, is_active)
   VALUES (?, ?, ?, ?, ?, 'company_admin', 'approved', 1)`,
).run(UID, PT, "9301000000000001", "Admin Uji Payroll", "admin.payroll.uji@contoh.test");

const GAJI_POKOK = 4_000_000;
db.prepare(
  `INSERT INTO master_gaji_karyawan (user_id, company_id, jabatan, gaji_pokok, tarif_lembur_per_jam, ikut_bpjs,
     potongan_bpjs_tetap, tunjangan_jabatan, tunjangan_parkir, uang_makan_per_hari)
   VALUES (?, ?, 'Anggota', ?, 0, 0, 0, ?, ?, ?)`,
).run(UID, PT, GAJI_POKOK, 500_000, 100_000, 20_000);

// Pengaturan PT uji sengaja BERBEDA dari PT lain, supaya kebocoran lintas-PT terlihat.
db.prepare(
  `INSERT INTO payroll_settings (company_id, hari_kerja_standar, tarif_lembur_default, persen_bpjs_kesehatan,
     persen_bpjs_tk, progresif_tier_1, progresif_tier_2, progresif_tier_3, batas_maksimal_kasbon_persen,
     cutoff_mulai_hari, cutoff_selesai_hari, pembagi_lembur, pembulatan_rupiah, pph21_mode)
   VALUES (?, 20, 0, 1, 3, 0, 0, 0, 40, 1, 0, 100, 1000, 'NONAKTIF')`,
).run(PT);

// Tiga komponen saja, supaya angka harapannya bisa dihitung tangan.
const insKom = db.prepare(
  `INSERT INTO payroll_komponen (company_id, kode, nama, tipe, metode, nilai, dasar, urutan, aktif, berlaku_untuk)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'SEMUA')`,
);
insKom.run(PT, "GAJI_POKOK", "Gaji Pokok", "PENDAPATAN", "TETAP", 0, "gaji_pokok", 10);
insKom.run(PT, "UANG_MAKAN", "Uang Makan", "PENDAPATAN", "PER_HARI_HADIR", 0, "uang_makan_per_hari", 40);
insKom.run(PT, "LEMBUR", "Lembur", "PENDAPATAN", "LEMBUR", 1, null, 50);

/**
 * Dua hari kerja pada shift 12 jam (07:00-19:00) tanpa istirahat.
 * Hari 1 pulang tepat waktu  -> 0 jam lembur.
 * Hari 2 pulang 2 jam lebih  -> 2 jam lembur.
 * Dengan rumus lama ("di atas 8 jam") hasilnya 4 + 6 = 10 jam.
 */
const insAbsen = db.prepare(
  `INSERT INTO attendance_logs (company_id, site_id, user_id, attendance_date, status, check_in_at, check_out_at,
     shift_start_time, shift_end_time, shift_break_minutes, shift_crosses_midnight, shift_wage_multiplier)
   VALUES (?, ?, ?, ?, 'hadir', ?, ?, '07:00', '19:00', 0, 0, 1)`,
);
insAbsen.run(PT, SITE, UID, `${TAHUN}-${BULAN}-01`, `${TAHUN}-${BULAN}-01 07:00:00`, `${TAHUN}-${BULAN}-01 19:00:00`);
insAbsen.run(PT, SITE, UID, `${TAHUN}-${BULAN}-02`, `${TAHUN}-${BULAN}-02 07:00:00`, `${TAHUN}-${BULAN}-02 21:00:00`);

const tok = sesiUntuk(UID);

// ---------------------------------------------------------------------------
console.log("--- 1. Periode dibuat memakai mesin komponen ---");
// ---------------------------------------------------------------------------
const buat = await api(tok, "/api/payroll/v2/periods", {
  method: "POST",
  body: JSON.stringify({ bulan: Number(BULAN), tahun: TAHUN, site_lokasi: "" }),
});
cekSama("periode berhasil dibuat", buat.status, 201);
const periodId = Number(buat.body?.id || 0);
cek("id periode dikembalikan", periodId > 0, String(periodId));

const barisKomponen = db
  .prepare(
    `SELECT k.kode, k.jumlah FROM payroll_slip_komponen k
      JOIN payroll_detail d ON d.id = k.payroll_detail_id
     WHERE d.payroll_id = ? ORDER BY k.urutan`,
  )
  .all(periodId) as Array<{ kode: string; jumlah: number }>;

/* Penanda utama: dulu tabel ini SELALU kosong karena mesinnya tidak dipanggil. */
cek("slip dirinci per komponen (mesin benar-benar jalan)", barisKomponen.length >= 3,
  `jumlah baris=${barisKomponen.length}`);

const nilai = (kode: string) => Number(barisKomponen.find((b) => b.kode === kode)?.jumlah ?? -1);
cekSama("komponen GAJI_POKOK terhitung", nilai("GAJI_POKOK"), GAJI_POKOK);

/* Uang makan = 2 hari hadir x 20.000 = 40.000. Dulu diabaikan sepenuhnya. */
cekSama("komponen UANG_MAKAN terhitung dari hari hadir", nilai("UANG_MAKAN"), 40_000);

// ---------------------------------------------------------------------------
console.log("\n--- 2. Lembur mengikuti jam shift, bukan ambang 8 jam ---");
// ---------------------------------------------------------------------------
const detail = db
  .prepare("SELECT total_hadir, jam_lembur_terbobot, gaji_absen FROM payroll_detail WHERE payroll_id = ?")
  .get(periodId) as any;
cekSama("hari hadir terbaca", detail?.total_hadir, 2);
cekSama("jam lembur = 2 (shift 12 jam), bukan 10", Number(detail?.jam_lembur_terbobot), 2);

/* Upah lembur = 2 jam x (4.000.000 / pembagi 100) x 1 = 80.000,
   lalu dibulatkan ke kelipatan 1.000 -> tetap 80.000.
   Ini sekaligus membuktikan pembagi_lembur & pembulatan_rupiah milik PT ini
   yang dipakai, bukan nilai bawaan 173 / 1 milik PT lain. */
cekSama("upah lembur memakai pembagi & pembulatan milik PT ini", nilai("LEMBUR"), 80_000);

/* gaji_absen dulu salah diisi nilai UANG_MAKAN. */
cekSama("kolom gaji_absen berisi gaji pokok, bukan uang makan", Number(detail?.gaji_absen), GAJI_POKOK);

// ---------------------------------------------------------------------------
console.log("\n--- 3. Periode kembar ditolak ---");
// ---------------------------------------------------------------------------
const kembar = await api(tok, "/api/payroll/v2/periods", {
  method: "POST",
  body: JSON.stringify({ bulan: Number(BULAN), tahun: TAHUN, site_lokasi: "" }),
});
cekSama("periode kembar ditolak 409", kembar.status, 409);
cekSama("menunjuk periode yang sudah ada", Number(kembar.body?.id), periodId);
cekSama("jumlah periode tetap 1",
  (db.prepare("SELECT COUNT(*) n FROM payroll_periode WHERE company_id = ?").get(PT) as any).n, 1);

// ---------------------------------------------------------------------------
console.log("\n--- 4. Masukan tidak masuk akal ditolak ---");
// ---------------------------------------------------------------------------
for (const [label, muatan] of [
  ["bulan 13", { bulan: 13, tahun: TAHUN }],
  ["bulan 0", { bulan: 0, tahun: TAHUN }],
  ["tahun kosong", { bulan: 1 }],
] as Array<[string, any]>) {
  const r = await api(tok, "/api/payroll/v2/periods", { method: "POST", body: JSON.stringify(muatan) });
  cekSama(`ditolak 400: ${label}`, r.status, 400);
}

// ---------------------------------------------------------------------------
console.log("\n--- 5. Aturan periode dibekukan di baris periode ---");
// ---------------------------------------------------------------------------
const per = db.prepare("SELECT * FROM payroll_periode WHERE id = ?").get(periodId) as any;
cekSama("company_id terisi (dulu NULL sehingga periode hilang dari UI)", per?.company_id, PT);
cekSama("pembagi lembur dibekukan", Number(per?.pembagi_lembur), 100);
cekSama("pembulatan dibekukan", Number(per?.pembulatan_rupiah), 1000);
cekSama("cutoff mulai dibekukan", per?.cutoff_mulai, `${TAHUN}-${BULAN}-01`);
cekSama("cutoff selesai = akhir bulan", per?.cutoff_selesai, `${TAHUN}-${BULAN}-31`);

// ---------------------------------------------------------------------------
console.log("\n--- 6. Isi manual, hitung otomatis ---");
// ---------------------------------------------------------------------------
const detailId = Number(
  (db.prepare("SELECT id FROM payroll_detail WHERE payroll_id = ?").get(periodId) as any)?.id || 0,
);
cek("detail slip ada", detailId > 0, String(detailId));

const komponenSlip = () =>
  db
    .prepare(
      "SELECT kode, jumlah, diisi_manual FROM payroll_slip_komponen WHERE payroll_detail_id = ?",
    )
    .all(detailId) as Array<{ kode: string; jumlah: number; diisi_manual: number }>;
const nilaiKode = (kode: string) => {
  const r = komponenSlip().find((x) => x.kode === kode);
  return r ? Number(r.jumlah) : null;
};
const detailRow = () => db.prepare("SELECT * FROM payroll_detail WHERE id = ?").get(detailId) as any;

// (a) HRD mengetik nominal lembur sendiri dan menambah satu item baru.
const simpan = await api(tok, `/api/payroll/v2/details/${detailId}/components`, {
  method: "PUT",
  body: JSON.stringify({
    items: [
      { kode: "GAJI_POKOK", nama: "Gaji Pokok", tipe: "PENDAPATAN", jumlah: 4_000_000, urutan: 10 },
      { kode: "UANG_MAKAN", nama: "Uang Makan", tipe: "PENDAPATAN", jumlah: 40_000, urutan: 40 },
      { kode: "LEMBUR", nama: "Lembur", tipe: "PENDAPATAN", jumlah: 150_000, urutan: 50 },
      { kode: "TUNJ_RAPEL", nama: "Rapel Tunjangan", tipe: "PENDAPATAN", jumlah: 25_000, urutan: 60 },
    ],
  }),
});
cekSama("komponen manual tersimpan", simpan.status, 200);
cekSama("lembur memakai angka HRD, bukan angka mesin", nilaiKode("LEMBUR"), 150_000);
cekSama("item tambahan HRD tersimpan", nilaiKode("TUNJ_RAPEL"), 25_000);
/* Total tidak pernah dikirim klien — selalu diturunkan dari baris komponen. */
cekSama("total pendapatan diturunkan server", simpan.body?.total_pendapatan, 4_215_000);
cekSama("THP diturunkan server", Number(detailRow()?.total_thp), 4_215_000);
cekSama("kolom ringkasan nominal_lembur ikut manual", Number(detailRow()?.nominal_lembur), 150_000);

// (b) Hitung ulang: angka yang diketik HRD tidak boleh tergeser.
const ulang1 = await api(tok, `/api/payroll/v2/details/${detailId}/hitung-ulang`, { method: "POST" });
cekSama("hitung ulang berhasil", ulang1.status, 200);
cekSama("penimpaan manual dipertahankan", nilaiKode("LEMBUR"), 150_000);
cekSama("item tambahan HRD tidak hilang", nilaiKode("TUNJ_RAPEL"), 25_000);

// (c) Baris yang dihapus HRD benar-benar hilang (dulu hanya ditimpa).
const hapus = await api(tok, `/api/payroll/v2/details/${detailId}/components`, {
  method: "PUT",
  body: JSON.stringify({
    items: [
      { kode: "GAJI_POKOK", nama: "Gaji Pokok", tipe: "PENDAPATAN", jumlah: 4_000_000, urutan: 10 },
      { kode: "LEMBUR", nama: "Lembur", tipe: "PENDAPATAN", jumlah: 150_000, urutan: 50 },
    ],
  }),
});
cekSama("penyimpanan tanpa uang makan berhasil", hapus.status, 200);
cek("uang makan terhapus dari slip", nilaiKode("UANG_MAKAN") === null, String(nilaiKode("UANG_MAKAN")));
cek("item tambahan ikut terhapus", nilaiKode("TUNJ_RAPEL") === null, String(nilaiKode("TUNJ_RAPEL")));
cekSama("THP menyesuaikan setelah penghapusan", Number(detailRow()?.total_thp), 4_150_000);

// (d) "Kembalikan ke hitungan otomatis" membuang seluruh penimpaan manual
//     dan memuat kembali komponen milik PT.
const ulang2 = await api(tok, `/api/payroll/v2/details/${detailId}/hitung-ulang`, {
  method: "POST",
  body: JSON.stringify({ lepas_manual: true }),
});
cekSama("reset ke otomatis berhasil", ulang2.status, 200);
cekSama("lembur kembali ke angka mesin", nilaiKode("LEMBUR"), 80_000);
cekSama("komponen PT yang sempat dihapus dimuat lagi", nilaiKode("UANG_MAKAN"), 40_000);
cek(
  "tidak ada lagi baris bertanda manual",
  komponenSlip().every((x) => Number(x.diisi_manual) === 0),
  komponenSlip().map((x) => `${x.kode}:${x.diisi_manual}`).join(" "),
);
/* 4.000.000 gaji pokok + 40.000 uang makan + 80.000 lembur. */
cekSama("THP kembali ke hitungan mesin", Number(detailRow()?.total_thp), 4_120_000);

// (e) Master gaji diisi manual -> slip DRAFT dihitung ulang sendiri.
const mg = await api(tok, `/api/payroll/v2/master-gaji/${UID}`, {
  method: "PUT",
  body: JSON.stringify({
    jabatan: "Anggota",
    gaji_pokok: 5_000_000,
    tarif_lembur_per_jam: 0,
    uang_makan_per_hari: 25_000,
    ikut_bpjs: 1,
  }),
});
cekSama("master gaji tersimpan", mg.status, 200);
cekSama("slip draft ikut dihitung ulang", mg.body?.slip_dihitung_ulang, 1);
cekSama("gaji pokok slip mengikuti master baru", nilaiKode("GAJI_POKOK"), 5_000_000);
/* Uang makan per hari kini benar-benar tersimpan; dulu endpoint master gaji
   tidak pernah menulis kolom ini sehingga selalu 0. */
cekSama("uang makan mengikuti master baru", nilaiKode("UANG_MAKAN"), 50_000);
/* Lembur = 2 jam x (5.000.000 / 100) = 100.000, otomatis tanpa diketik. */
cekSama("lembur ikut naik otomatis", nilaiKode("LEMBUR"), 100_000);
/* BPJS dari pengaturan PT (1% + 3%), bukan patokan 4% di kode. */
cekSama(
  "potongan BPJS memakai persentase pengaturan PT",
  Number((db.prepare("SELECT potongan_bpjs_tetap p FROM master_gaji_karyawan WHERE user_id = ?").get(UID) as any)?.p),
  200_000,
);

// ---------------------------------------------------------------------------
console.log("\n--- 7. Finalisasi lalu penerbitan slip ---");
// ---------------------------------------------------------------------------
const fin = await api(tok, `/api/payroll/v2/periods/${periodId}/finalize`, { method: "POST" });
cekSama("finalisasi berhasil", fin.status, 200);
const pub = await api(tok, `/api/payroll/v2/periods/${periodId}/publish`, { method: "POST" });
/* Dulu selalu 500: CHECK constraint menolak 'PUBLISHED'. */
cekSama("penerbitan slip berhasil", pub.status, 200);
cekSama("status periode menjadi PUBLISHED",
  (db.prepare("SELECT status FROM payroll_periode WHERE id = ?").get(periodId) as any)?.status, "PUBLISHED");


// ---------------------------------------------------------------------------
console.log("\n--- 8. Angka ringkasan dasbor payroll ---");
// ---------------------------------------------------------------------------
/* Endpoint /ringkasan menyuapi grafik dasbor. Dua cacat yang bisa terjadi
   tanpa suara: agregat dihitung tanpa company_id sehingga angka PT lain ikut
   terbawa, dan periode gaya lama (belum punya baris payroll_slip_komponen)
   tampil sebagai grafik kosong padahal datanya ada di kolom ringkasan. */

// Periode kedua, bulan lebih awal, supaya urutan grafik ikut teruji.
const buat2 = await api(tok, "/api/payroll/v2/periods", {
  method: "POST",
  body: JSON.stringify({ bulan: 6, tahun: TAHUN, site_lokasi: "" }),
});
cekSama("periode kedua dibuat", buat2.status, 201);
const periodId2 = Number(buat2.body?.id || 0);
const jumlahDetail2 = Number(
  (db.prepare("SELECT COUNT(*) n FROM payroll_detail WHERE payroll_id = ?").get(periodId2) as any)?.n || 0,
);
cek("periode kedua berisi slip karyawan", jumlahDetail2 > 0, String(jumlahDetail2));

const ring = await api(tok, `/api/payroll/v2/ringkasan?periodId=${periodId}`);
cekSama("ringkasan terbuka", ring.status, 200);
const tren: any[] = Array.isArray(ring.body?.tren) ? ring.body.tren : [];

const idPT = (db.prepare("SELECT id FROM payroll_periode WHERE company_id = ?").all(PT) as any[])
  .map((r) => Number(r.id));
cek(
  "tren hanya memuat periode PT ini",
  tren.length > 0 && tren.every((t) => idPT.includes(Number(t.id))),
  `tren=${tren.map((t) => t.id).join(",")} milik PT=${idPT.join(",")}`,
);
cekSama("kedua periode PT ikut terhitung", tren.length, 2);
/* Grafik dibaca kiri ke kanan, jadi periode terlama harus lebih dulu. */
cekSama("urutan tren dari terlama ke terbaru", tren.map((t) => Number(t.bulan)).join(">"), "6>7");

const agregat = db
  .prepare(
    `SELECT COUNT(id) n, COALESCE(SUM(total_pendapatan),0) p, COALESCE(SUM(total_potongan),0) q,
            COALESCE(SUM(total_thp),0) t, COALESCE(SUM(jam_lembur_terbobot),0) j
       FROM payroll_detail WHERE payroll_id = ?`,
  )
  .get(periodId) as any;
const barisTren = tren.find((t) => Number(t.id) === periodId);
cek("periode uji ada di tren", Boolean(barisTren), String(barisTren?.id));
cekSama("jumlah karyawan tren", barisTren?.jumlah_karyawan, Number(agregat.n));
cekSama("total pendapatan tren", barisTren?.total_pendapatan, Number(agregat.p));
cekSama("total potongan tren", barisTren?.total_potongan, Number(agregat.q));
cekSama("total THP tren", barisTren?.total_thp, Number(agregat.t));
cekSama("jam lembur tren", barisTren?.jam_lembur, Number(agregat.j));
cekSama("status periode ikut terbawa", barisTren?.status, "PUBLISHED");

const komposisi: any[] = Array.isArray(ring.body?.komposisi) ? ring.body.komposisi : [];
cekSama("komposisi mengikuti periode yang diminta", Number(ring.body?.periode_komposisi), periodId);
const kodeSlip = (db
  .prepare(
    `SELECT k.kode FROM payroll_slip_komponen k JOIN payroll_detail d ON d.id = k.payroll_detail_id
      WHERE d.payroll_id = ? GROUP BY k.kode HAVING SUM(k.jumlah) > 0`,
  )
  .all(periodId) as any[]).map((r) => String(r.kode)).sort().join(",");
cekSama(
  "komposisi merangkum seluruh komponen slip",
  komposisi.map((k) => String(k.kode)).sort().join(","),
  kodeSlip,
);
cek(
  "nominal komposisi positif semua",
  komposisi.length > 0 && komposisi.every((k) => Number(k.jumlah) > 0),
  komposisi.map((k) => `${k.kode}:${k.jumlah}`).join(" "),
);
cekSama(
  "gaji pokok komposisi sama dengan slip",
  Number(komposisi.find((k) => String(k.kode) === "GAJI_POKOK")?.jumlah),
  5_000_000,
);

/* Periode gaya lama: rincian komponen dibuang, hanya kolom ringkasan terisi. */
db.prepare(
  "DELETE FROM payroll_slip_komponen WHERE payroll_detail_id IN (SELECT id FROM payroll_detail WHERE payroll_id = ?)",
).run(periodId2);
db.prepare(
  `UPDATE payroll_detail SET gaji_absen = ?, nominal_lembur = ?, tunjangan_progresif = 0,
       potongan_bpjs = ?, potongan_kasbon = 0 WHERE payroll_id = ?`,
).run(3_000_000, 200_000, 120_000, periodId2);

const ringLama = await api(tok, `/api/payroll/v2/ringkasan?periodId=${periodId2}`);
cekSama("ringkasan periode gaya lama terbuka", ringLama.status, 200);
const komLama: any[] = Array.isArray(ringLama.body?.komposisi) ? ringLama.body.komposisi : [];
const nilaiLama = (kode: string) => Number(komLama.find((k) => String(k.kode) === kode)?.jumlah ?? -1);
cek(
  "komposisi terisi walau tanpa rincian komponen",
  komLama.length === 3,
  komLama.map((k) => `${k.kode}:${k.jumlah}`).join(" "),
);
cekSama("gaji pokok dibaca dari kolom ringkasan", nilaiLama("GAJI_POKOK"), 3_000_000);
cekSama("lembur dibaca dari kolom ringkasan", nilaiLama("LEMBUR"), 200_000);
cekSama("potongan BPJS dibaca dari kolom ringkasan", nilaiLama("BPJS"), 120_000);
cekSama(
  "potongan BPJS ditandai POTONGAN, bukan pendapatan",
  komLama.find((k) => String(k.kode) === "BPJS")?.tipe,
  "POTONGAN",
);
cek(
  "komponen bernilai nol tidak digambar",
  nilaiLama("KASBON") === -1 && nilaiLama("TUNJANGAN") === -1,
  `kasbon=${nilaiLama("KASBON")} tunjangan=${nilaiLama("TUNJANGAN")}`,
);

/* Id periode PT lain tidak boleh membocorkan apa pun walau ditebak. */
const idLuar = Number(
  (db.prepare("SELECT id FROM payroll_periode WHERE company_id <> ? LIMIT 1").get(PT) as any)?.id || 0,
);
if (idLuar > 0) {
  const curi = await api(tok, `/api/payroll/v2/ringkasan?periodId=${idLuar}`);
  cekSama("periode PT lain tidak membocorkan komposisi", JSON.stringify(curi.body?.komposisi), "[]");
}

bersihkan();
process.exit(gagal === 0 ? 0 : 1);
