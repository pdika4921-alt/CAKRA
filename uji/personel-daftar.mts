// Wajib paling awal: memuat .env agar SESSION_SECRET sama dengan milik server.
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signSessionToken } from "../server/auth.ts";

/**
 * Uji daftar personel (13 Des 2026).
 *
 * Permintaan pengguna: sheet "Lihat Personel Hadir" di Peta dibuat mengikuti
 * model kartu (foto, ID, site, jam shift, jam absen), dan ditambah menu baru
 * "Personel Terdaftar" yang isinya mengikuti PT masing-masing.
 *
 * Yang dijaga di sini:
 *  - daftar SELALU terbatas PT yang sedang dibuka (tidak bocor antar-PT);
 *  - jam absen rekan hanya terlihat oleh pemegang izin absensi penuh;
 *  - nomor telepon hanya untuk pemegang users.manage;
 *  - status kartu (hadir/terlambat/selesai/belum) dihitung server, bukan
 *    ditebak tampilan;
 *  - kedua layar memakai satu komponen kartu yang sama.
 */
const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-personel", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}

const api = async (tok: string, path: string) => {
  const r = await fetch(BASE + path, {
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};

const PT = 1;
const PT_LAIN = 902;
const SUPER = 1, GUARD = 20, SPV = 12;
const hariIni = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

/** Sisa uji yang pernah terhenti tidak boleh mengubah hasil uji berikutnya. */
const bersihkan = () => {
  db.prepare("DELETE FROM attendance_logs WHERE correction_note = 'uji-personel'").run();
  db.prepare("DELETE FROM users WHERE email LIKE 'uji-personel-%'").run();
};
bersihkan();

const superTok = sesiUntuk(SUPER);
const guardTok = sesiUntuk(GUARD);

/* Dua absensi hari ini: satu terlambat & belum pulang (GUARD), satu sudah
   pulang (SPV). Keduanya memakai snapshot shift supaya kartu punya jam
   "Shift Masuk/Keluar" seperti pada model. */
db.prepare(
  `INSERT INTO attendance_logs
     (company_id, site_id, user_id, attendance_date, status, check_in_at,
      shift_name, shift_start_time, shift_end_time, minutes_late, correction_note)
   VALUES (?, 1, ?, ?, 'terlambat', ?, 'Shift Pagi', '07:00', '19:00', 29, 'uji-personel')`,
).run(PT, GUARD, hariIni, `${hariIni} 00:29:00`);
db.prepare(
  `INSERT INTO attendance_logs
     (company_id, site_id, user_id, attendance_date, status, check_in_at, check_out_at,
      shift_name, shift_start_time, shift_end_time, correction_note)
   VALUES (?, 1, ?, ?, 'hadir', ?, ?, 'Shift Pagi', '07:00', '19:00', 'uji-personel')`,
).run(PT, SPV, hariIni, `${hariIni} 23:50:00`, `${hariIni} 11:00:00`);

/* Personel PT lain: dipakai memastikan daftar tidak bocor antar-PT. */
db.prepare(
  `INSERT INTO users (company_id, nik, full_name, email, password_hash, role, approval_status, is_active)
   VALUES (?, '9999', 'Personel PT Lain', 'uji-personel-lain@contoh.id', 'x', 'guard', 'approved', 1)`,
).run(PT_LAIN);

console.log("--- Modul 1: daftar harian berisi seluruh personel PT ---");
let r = await api(superTok, `/api/personel/harian?companyId=${PT}`);
cek("Super Admin boleh membuka daftar harian", r.status === 200, `status=${r.status}`);
cek("tanggal dihitung server", r.body?.tanggal === hariIni, `${r.body?.tanggal} vs ${hariIni}`);
const orang: any[] = r.body?.personel ?? [];
cek("jumlah ringkas sama dengan jumlah baris",
  r.body?.ringkas?.total === orang.length, `${r.body?.ringkas?.total} vs ${orang.length}`);
cek("personel PT lain TIDAK ikut",
  !orang.some((p) => p.nama === "Personel PT Lain"), `${orang.length} baris`);
cek("yang belum absen tetap muncul",
  orang.some((p) => p.status === "belum"), JSON.stringify(orang.map((p) => p.status)));

const kartuGuard = orang.find((p) => p.userId === GUARD);
const kartuSpv = orang.find((p) => p.userId === SPV);
cek("absen terlambat berstatus terlambat", kartuGuard?.status === "terlambat", kartuGuard?.status);
cek("menit terlambat ikut dikirim", kartuGuard?.menitTerlambat === 29, String(kartuGuard?.menitTerlambat));
cek("yang sudah pulang berstatus selesai", kartuSpv?.status === "selesai", kartuSpv?.status);
cek("jam shift ikut untuk kartu",
  kartuGuard?.shiftMulai === "07:00" && kartuGuard?.shiftSelesai === "19:00",
  `${kartuGuard?.shiftMulai}-${kartuGuard?.shiftSelesai}`);
cek("ID pegawai memakai NIK", Boolean(kartuGuard?.idPegawai), String(kartuGuard?.idPegawai));
cek("nama site ikut", Boolean(kartuGuard?.site), String(kartuGuard?.site));

console.log("--- Modul 2: jam absen rekan dijaga izin ---");
r = await api(guardTok, `/api/personel/harian?companyId=${PT}`);
cek("Satpam tetap boleh melihat daftar regu", r.status === 200, `status=${r.status}`);
cek("server menandai detail terbatas", r.body?.bolehLihatDetail === false, String(r.body?.bolehLihatDetail));
const bagiGuard: any[] = r.body?.personel ?? [];
const sayaSendiri = bagiGuard.find((p) => p.userId === GUARD);
const rekan = bagiGuard.find((p) => p.userId === SPV);
cek("jam absen SENDIRI tetap terlihat", Boolean(sayaSendiri?.absenMasuk), String(sayaSendiri?.absenMasuk));
cek("jam absen rekan disembunyikan", rekan?.absenMasuk === null, String(rekan?.absenMasuk));
cek("penyembunyian dikatakan terus terang", rekan?.detailDisembunyikan === true,
  String(rekan?.detailDisembunyikan));
cek("nama & status rekan tetap terlihat (sama seperti peta)",
  Boolean(rekan?.nama) && rekan?.status === "selesai", `${rekan?.nama} / ${rekan?.status}`);

console.log("--- Modul 3: saringan site ---");
r = await api(superTok, `/api/personel/harian?companyId=${PT}&siteId=1`);
cek("saring site menyaring baris", (r.body?.personel ?? []).length <= orang.length,
  `${(r.body?.personel ?? []).length} dari ${orang.length}`);
cek("semua baris hasil saringan memakai site itu",
  (r.body?.personel ?? []).every((p: any) => p.site === "SCBD Sudirman Tower"));
r = await api(superTok, `/api/personel/harian?companyId=${PT}&siteId=99999`);
cek("site yang tidak ada menghasilkan daftar kosong",
  (r.body?.personel ?? []).length === 0, String((r.body?.personel ?? []).length));

console.log("--- Modul 4: menu Personel Terdaftar ---");
r = await api(superTok, `/api/personel/terdaftar?companyId=${PT}`);
cek("daftar terdaftar bisa dibuka", r.status === 200, `status=${r.status}`);
const daftar: any[] = r.body?.personel ?? [];
cek("hanya personel PT ini", !daftar.some((p) => p.nama === "Personel PT Lain"));
cek("ringkas aktif + nonaktif = total",
  (r.body?.ringkas?.aktif ?? 0) + (r.body?.ringkas?.nonaktif ?? 0) === (r.body?.ringkas?.total ?? -1),
  JSON.stringify(r.body?.ringkas));
cek("peran ikut dikirim", daftar.every((p) => Boolean(p.peran)));
cek("Super Admin melihat kontak", r.body?.bolehLihatKontak === true);
cek("nomor telepon terisi untuk yang punya",
  daftar.some((p) => Boolean(p.telepon)), "minimal satu");
cek("absen terakhir ikut (untuk memeriksa personel tidak aktif)",
  daftar.some((p) => p.absenTerakhir), "minimal satu");

r = await api(guardTok, `/api/personel/terdaftar?companyId=${PT}`);
cek("Satpam boleh melihat daftar anggota", r.status === 200, `status=${r.status}`);
cek("Satpam TIDAK melihat kontak", r.body?.bolehLihatKontak === false);
cek("nomor telepon disembunyikan untuk Satpam",
  (r.body?.personel ?? []).every((p: any) => p.telepon === null));

console.log("--- Modul 4b: Super Admin melihat semua PT ---");
r = await api(superTok, `/api/personel/terdaftar?companyId=semua`);
const semua: any[] = r.body?.personel ?? [];
cek("Super Admin boleh membuka semua PT", r.status === 200, `status=${r.status}`);
cek("personel PT lain ikut tampil", semua.some((p) => p.nama === "Personel PT Lain"));
cek("personel PT utama juga tampil", semua.some((p) => p.ptId === PT));
cek("nama PT ikut dikirim per personel", semua.every((p) => "pt" in p && "ptId" in p));
cek("total semua PT >= total satu PT", semua.length >= daftar.length, `${semua.length} vs ${daftar.length}`);
r = await api(guardTok, `/api/personel/terdaftar?companyId=semua`);
cek("Satpam TIDAK bisa membuka semua PT (tetap PT sendiri)",
  r.status === 200 && !(r.body?.personel ?? []).some((p: any) => p.nama === "Personel PT Lain"),
  `status=${r.status}`);
const halamanPersonel = readFileSync(join("src", "pages", "dashboard", "personel.tsx"), "utf8");
cek("saringan PT hanya untuk Super Admin",
  /superAdmin \? \(\s*<select/.test(halamanPersonel) && /aria-label=\{t\("peta\.saringPt"\)\}/.test(halamanPersonel));

console.log("--- Modul 4c: peta Super Admin bisa semua PT ---");
r = await api(superTok, `/api/personel/harian?companyId=semua`);
const harianSemua: any[] = r.body?.personel ?? [];
cek("Super Admin boleh membuka daftar harian semua PT", r.status === 200, `status=${r.status}`);
cek("daftar harian semua PT memuat personel PT lain",
  harianSemua.some((p) => p.nama === "Personel PT Lain"));
cek("daftar harian semua PT >= satu PT", harianSemua.length >= orang.length,
  `${harianSemua.length} vs ${orang.length}`);
r = await api(guardTok, `/api/personel/harian?companyId=semua`);
cek("Satpam TIDAK bisa melihat daftar harian semua PT",
  r.status === 200 && !(r.body?.personel ?? []).some((p: any) => p.nama === "Personel PT Lain"),
  `status=${r.status}`);
const situsPtLain = db
  .prepare("SELECT id FROM sites WHERE company_id <> ? AND is_active = 1 AND location_source = 'device_gps' LIMIT 1")
  .get(PT) as { id: number } | undefined;
r = await api(superTok, `/api/monitoring/live?companyId=semua`);
cek("peta live semua PT bisa dibuka Super Admin", r.status === 200, `status=${r.status}`);
const satuPt = await api(superTok, `/api/monitoring/live?companyId=${PT}`);
cek("peta live semua PT memuat >= site satu PT",
  (r.body?.sites ?? []).length >= (satuPt.body?.sites ?? []).length,
  `${(r.body?.sites ?? []).length} vs ${(satuPt.body?.sites ?? []).length}`);
if (situsPtLain) {
  cek("peta live semua PT memuat site PT lain",
    (r.body?.sites ?? []).some((s: any) => s.id === situsPtLain.id));
}
r = await api(guardTok, `/api/monitoring/live?companyId=semua`);
cek("peran lain tetap terkunci ke PT sendiri di peta live",
  r.status === 403 || (r.body?.sites ?? []).every((s: any) => s.company_id === PT),
  `status=${r.status}`);
cek("pilihan 'Semua PT' di peta hanya untuk Super Admin",
  /superAdmin \? \[\{ value: "semua", label: t\("peta\.semuaPt"\) \}\]/.test(readFileSync(join("src", "pages", "dashboard", "android-map-home.tsx"), "utf8")));

console.log("--- Modul 5: tanpa sesi ditolak ---");
r = await api("token-palsu", `/api/personel/harian?companyId=${PT}`);
cek("daftar harian butuh sesi", r.status === 401, `status=${r.status}`);
r = await api("token-palsu", `/api/personel/terdaftar?companyId=${PT}`);
cek("daftar terdaftar butuh sesi", r.status === 401, `status=${r.status}`);

console.log("--- Modul 6: satu kartu untuk dua layar ---");
const kartu = readFileSync(join("src", "components", "personel", "kartu-personel.tsx"), "utf8");
cek("komponen kartu ada", kartu.includes("export function KartuPersonel"));
cek("kartu memuat ID, site, dan rincian",
  /lp-personel-id/.test(kartu) && /SITE LOCATION/.test(kartu) && /lp-personel-rincian/.test(kartu));
cek("jam absen UTC diberi penanda Z sebelum ditampilkan", /replace\(" ", "T"\)\}Z/.test(kartu));
const peta = readFileSync(join("src", "pages", "dashboard", "android-map-home.tsx"), "utf8");
const halaman = readFileSync(join("src", "pages", "dashboard", "personel.tsx"), "utf8");
// Teks layar dipindah ke kamus bahasa; cek pemakaian kunci di komponen DAN isi kamusnya.
const kamusPeta = readFileSync(join("src", "lib", "bahasa", "modul", "peta.ts"), "utf8");
const kamusId = readFileSync(join("src", "lib", "bahasa", "id.ts"), "utf8");
cek("sheet peta memakai KartuPersonel", /<KartuPersonel/.test(peta));
cek("halaman Personel Terdaftar memakai KartuPersonel", /<KartuPersonel/.test(halaman));
cek("sheet peta punya pencarian nama/ID",
  /placeholder=\{t\("peta\.cariNamaId"\)\}/.test(peta) && /"peta\.cariNamaId": "Cari nama atau ID/.test(kamusPeta));
cek("sheet peta punya dua saringan", (peta.match(/<select/g) || []).length === 2,
  `${(peta.match(/<select/g) || []).length} select`);
cek("sheet peta punya legenda status", /<LegendaPersonel/.test(peta));
cek("angka kartu statistik dan isi sheet satu sumber",
  /personelQuery\.data\?\.ringkas/.test(peta) && !/\/api\/attendance\?/.test(peta));

console.log("--- Modul 7: menu & rute terpasang ---");
const beranda = readFileSync(join("src", "pages", "dashboard", "android-beranda.tsx"), "utf8");
cek("menu Personel Terdaftar ada di Beranda",
  /to: "\/dashboard\/personel",\s*label: t\("menu\.personel"\)/.test(beranda) &&
    /"menu\.personel": "Personel Terdaftar"/.test(kamusId));
cek("menu dipagari izin monitoring.view",
  /"\/dashboard\/personel": \["monitoring\.view"\]/.test(beranda));
const app = readFileSync(join("src", "App.tsx"), "utf8");
cek("rute /dashboard/personel terdaftar", /path="personel"/.test(app));
cek("rute dijaga izin yang sama",
  /path="personel" element=\{<RequirePermission permissions=\{\["monitoring\.view"\]\}/.test(app));
const layout = readFileSync(join("src", "pages", "dashboard", "layout.tsx"), "utf8");
cek("halaman baru memakai header standar", /"\/dashboard\/personel"/.test(layout));
cek("header bawaan dashboard disembunyikan (tidak dua header)",
  /location\.pathname === "\/dashboard\/personel" \|\|/.test(layout));

console.log("--- Modul 8: tema disamakan dengan halaman lain ---");
cek("halaman memakai kerangka sendiri, bukan div polos", /className="lp-personel-shell"/.test(halaman));
cek("kartu ringkasan + metrik jadi saringan",
  /lp-personel-ringkas/.test(halaman) && /lp-personel-metrik-sel is-\$\{tone\}/.test(halaman));
cek("saringan aktif ditandai aria-pressed", /aria-pressed=\{saring === key\}/.test(halaman));
const gayaPersonel = readFileSync(join("src", "personel.css"), "utf8");
cek("warna diambil dari token tema",
  /--pl-maroon: var\(--pf-matte-1/.test(gayaPersonel) && /--pl-line: var\(--pf-card-line/.test(gayaPersonel));
cek("saringan metrik aktif tidak hanya dibedakan warna",
  /\.lp-personel-metrik-sel\.is-active \{[\s\S]{0,160}background:/.test(gayaPersonel));
cek("metrik ringkasan tiga kolom",
  /\.lp-personel-metrik \{[\s\S]{0,160}repeat\(3, 1fr\)/.test(gayaPersonel));

bersihkan();
cek("jejak uji dibersihkan",
  !db.prepare("SELECT id FROM attendance_logs WHERE correction_note = 'uji-personel'").get() &&
    !db.prepare("SELECT id FROM users WHERE email LIKE 'uji-personel-%'").get());
// Sesi uji dihapus paling akhir supaya tokennya tidak mati di tengah uji.
db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-personel'").run();

console.log(gagal === 0 ? "\nSEMUA UJI PERSONEL LULUS" : `\n${gagal} UJI GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
