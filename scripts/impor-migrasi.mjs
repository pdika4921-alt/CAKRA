#!/usr/bin/env node
/**
 * Impor data migrasi petugas dari Excel ke database Cakra Guard.
 *
 * Satu nilai kolom "Site" = satu PERUSAHAAN, dengan satu site bernama sama.
 * Nilai yang sama dengan --utama-nama dipetakan ke perusahaan yang sudah ada
 * (--utama-id, tempat akun Super Admin) dan namanya diganti.
 * Setiap akun: sandi awal dari kolom "Kata Sandi" (kosong = 1234), langsung
 * disetujui, dan WAJIB scan wajah lalu ganti sandi saat pertama masuk.
 *
 * MODE RENCANA (default, tidak mengubah apa pun):
 *   node scripts/impor-migrasi.mjs --file="data migrasi - siap tambah banyak.xlsx"
 * MODE SIMPAN (database dicadangkan otomatis lebih dulu):
 *   node scripts/impor-migrasi.mjs --file="..." --apply
 *
 * Kolom berkas (baris 1 = judul): NIK, Nama Lengkap, Email, No HP,
 * Kata Sandi, Site, Peran (Petugas/Supervisor).
 * Hentikan API (pm2 stop cakra-api) sebelum --apply.
 *
 * Berkas Excel berisi data pribadi: JANGAN di-commit ke repo.
 */
import Database from "better-sqlite3";
import XLSX from "xlsx";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const ROOT = process.cwd();
const DB_PATH = path.resolve(ROOT, typeof args.db === "string" ? args.db : path.join("data", "patroli.db"));
const FILE = path.resolve(ROOT, typeof args.file === "string" ? args.file : "data migrasi - siap tambah banyak.xlsx");
const UTAMA_ID = Number(args["utama-id"] || 1);
const UTAMA_NAMA = String(args["utama-nama"] || "PT. CAKRAWALA KARYA INTEGRITAS").trim();
const SANDI_AWAL = "1234";
const APPLY = Boolean(args.apply);
// Titik sementara (sama dengan registrasi perusahaan). location_source NULL
// = belum ditandai GPS; admin wajib menandai titik site dari lokasi aslinya.
const LAT_SEMENTARA = -6.2;
const LNG_SEMENTARA = 106.816666;

const gagal = (pesan) => {
  console.error(`GAGAL: ${pesan}`);
  process.exit(1);
};
if (!fs.existsSync(DB_PATH)) gagal(`Database tidak ditemukan: ${DB_PATH}`);
if (!fs.existsSync(FILE)) gagal(`Berkas Excel tidak ditemukan: ${FILE}`);

const norm = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
const rapi = (v) => String(v ?? "").trim().replace(/\s+/g, " ");
const PERAN = { petugas: "guard", guard: "guard", supervisor: "supervisor", spv: "supervisor" };

/* ---------- Baca Excel ---------- */
const wb = XLSX.readFile(FILE, { cellDates: false });
const sheet = wb.Sheets["Pengguna"] || wb.Sheets[wb.SheetNames[0]];
const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
const judul = (aoa[0] || []).map((h) => String(h).trim().toLowerCase());
const kol = (nama) => judul.indexOf(nama);
const K = {
  nik: kol("nik"),
  nama: kol("nama lengkap"),
  email: kol("email"),
  hp: kol("no hp"),
  sandi: kol("kata sandi"),
  site: kol("site"),
  peran: kol("peran"),
};
for (const [k, i] of Object.entries(K)) if (i < 0 && k !== "sandi" && k !== "hp") gagal(`Kolom "${k}" tidak ada di berkas.`);

const baris = [];
const masalah = [];
aoa.slice(1).forEach((r, i) => {
  const no = i + 2;
  const email = rapi(r[K.email]).toLowerCase();
  if (!email && !rapi(r[K.nama])) return; // baris kosong
  const b = {
    no,
    nik: rapi(r[K.nik]),
    nama: rapi(r[K.nama]),
    email,
    hp: K.hp >= 0 ? rapi(r[K.hp]) : "",
    sandi: (K.sandi >= 0 ? String(r[K.sandi] ?? "").trim() : "") || SANDI_AWAL,
    site: rapi(r[K.site]),
    peran: PERAN[rapi(r[K.peran]).toLowerCase() || "petugas"],
  };
  const g = [];
  if (!b.nik) g.push("NIK kosong");
  if (!b.nama) g.push("nama kosong");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) g.push(`email tidak valid "${b.email}"`);
  if (!b.site) g.push("site kosong");
  if (!b.peran) g.push(`peran "${r[K.peran]}" tidak dikenal`);
  if (b.sandi.length < 4) g.push("sandi awal < 4 karakter");
  if (g.length) masalah.push(`baris ${no} (${b.nama || b.email}): ${g.join(", ")}`);
  else baris.push(b);
});

/* ---------- Periksa terhadap database ---------- */
const db = new Database(DB_PATH, { readonly: !APPLY });
db.pragma("foreign_keys = ON");
const kolomUsers = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
if (!kolomUsers.includes("must_change_password")) {
  gagal("Kolom users.must_change_password belum ada. Jalankan API versi terbaru (pm2 restart cakra-api) sekali, lalu ulangi.");
}
const utama = db.prepare("SELECT id, code, name FROM companies WHERE id = ?").get(UTAMA_ID);
if (!utama) gagal(`Perusahaan utama #${UTAMA_ID} tidak ditemukan.`);

const emailDb = db.prepare("SELECT id FROM users WHERE LOWER(email) = ?");
const nikDb = db.prepare("SELECT id FROM users WHERE nik = ?");
const emailFile = new Set();
const nikFile = new Set();
const siap = [];
for (const b of baris) {
  if (emailFile.has(b.email)) { masalah.push(`baris ${b.no} (${b.nama}): email ganda di berkas — dilewati`); continue; }
  if (emailDb.get(b.email)) { masalah.push(`baris ${b.no} (${b.nama}): email ${b.email} sudah terdaftar — dilewati`); continue; }
  if (nikFile.has(b.nik) || nikDb.get(b.nik)) { masalah.push(`baris ${b.no} (${b.nama}): NIK ${b.nik} ganda/sudah terdaftar — dilewati`); continue; }
  emailFile.add(b.email);
  nikFile.add(b.nik);
  siap.push(b);
}

// Rencana perusahaan: nilai Site -> perusahaan (ada / baru).
const perusahaanDb = db.prepare("SELECT id, code, name FROM companies").all();
const rencana = new Map(); // norm(site) -> { nama, companyId|null, petugas[] }
for (const b of siap) {
  const k = norm(b.site);
  if (!rencana.has(k)) {
    const adaUtama = k === norm(UTAMA_NAMA);
    const ada = adaUtama ? utama : perusahaanDb.find((c) => norm(c.name) === k);
    rencana.set(k, { nama: adaUtama ? UTAMA_NAMA : b.site, company: ada || null, utama: adaUtama, petugas: [] });
  }
  rencana.get(k).petugas.push(b);
}

console.log("==================== RENCANA IMPOR MIGRASI ====================");
console.log(`Database : ${DB_PATH}`);
console.log(`Berkas   : ${FILE}`);
console.log(`Akun siap: ${siap.length} | dilewati/bermasalah: ${masalah.length}\n`);
for (const r of rencana.values()) {
  const status = r.company
    ? `pakai #${r.company.id}${r.utama && r.company.name !== r.nama ? ` (ganti nama dari "${r.company.name}")` : ""}`
    : "BARU";
  const spv = r.petugas.filter((p) => p.peran === "supervisor").length;
  console.log(`- ${r.nama}  [${status}]  ${r.petugas.length} akun${spv ? ` (${spv} supervisor)` : ""}`);
}
if (masalah.length) {
  console.log("\nDilewati / perlu dicek:");
  for (const m of masalah) console.log(`  ${m}`);
}

if (!APPLY) {
  console.log("\nMode RENCANA — belum ada yang disimpan. Tambahkan --apply untuk menyimpan.");
  process.exit(0);
}
if (!siap.length) gagal("Tidak ada akun yang bisa diimpor.");

/* ---------- Simpan ---------- */
const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
const cadangan = path.join(path.dirname(DB_PATH), `patroli-sebelum-impor-${stamp}.db`);
db.pragma("wal_checkpoint(TRUNCATE)");
fs.copyFileSync(DB_PATH, cadangan);
console.log(`\nCadangan database: ${cadangan}`);

const hash = (p) => {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(p, salt, 64).toString("hex")}`;
};
const kodeUnik = (nama) => {
  const dasar = norm(nama).replace(/^PT\s+/, "").replace(/\s+/g, "").slice(0, 10) || "PT";
  let kode = dasar;
  let n = 2;
  while (db.prepare("SELECT 1 FROM companies WHERE code = ?").get(kode)) kode = `${dasar.slice(0, 8)}${n++}`;
  return kode;
};
const DEMO_KODE = new Set(["GARDA-ID", "SENTOSA-KWS"]);

const hasil = { perusahaanBaru: 0, siteBaru: 0, akun: 0 };
db.transaction(() => {
  for (const r of rencana.values()) {
    let companyId = r.company?.id;
    if (!companyId) {
      companyId = Number(
        db.prepare("INSERT INTO companies (code, name, address) VALUES (?, ?, NULL)").run(kodeUnik(r.nama), r.nama).lastInsertRowid,
      );
      hasil.perusahaanBaru++;
    } else if (r.utama) {
      const kode = DEMO_KODE.has(r.company.code) ? kodeUnik(r.nama) : r.company.code;
      db.prepare("UPDATE companies SET name = ?, code = ? WHERE id = ?").run(r.nama, kode, companyId);
    }
    let site = db
      .prepare("SELECT id FROM sites WHERE company_id = ? AND UPPER(name) = UPPER(?)")
      .get(companyId, r.nama);
    if (!site) {
      const kodeSite = db.prepare("SELECT 1 FROM sites WHERE company_id = ? AND code = 'SITE1'").get(companyId)
        ? `SITE${crypto.randomInt(10, 99)}`
        : "SITE1";
      site = {
        id: Number(
          db
            .prepare(
              `INSERT INTO sites (company_id, code, name, address, timezone, lat, lng, geofence_radius_m, location_source)
               VALUES (?, ?, ?, '-', 'WIB', ?, ?, 150, NULL)`,
            )
            .run(companyId, kodeSite, r.nama, LAT_SEMENTARA, LNG_SEMENTARA).lastInsertRowid,
        ),
      };
      hasil.siteBaru++;
    }
    const sisip = db.prepare(
      `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role,
                          approval_status, is_active, must_change_password)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1, 1)`,
    );
    for (const p of r.petugas) {
      sisip.run(companyId, site.id, p.nik, p.nama, p.email, p.hp, hash(p.sandi), p.peran);
      hasil.akun++;
    }
  }
  db.exec("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)");
  db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demo_seed_disabled', '1')").run();
  const rusak = db.pragma("foreign_key_check");
  if (rusak.length) throw new Error(`Relasi data rusak (${rusak.length} baris), semua perubahan dibatalkan.`);
})();

console.log(`\nSelesai: ${hasil.perusahaanBaru} perusahaan baru, ${hasil.siteBaru} site baru, ${hasil.akun} akun dibuat.`);
console.log("Semua akun: sandi awal sesuai berkas (default 1234), wajib scan wajah lalu ganti sandi saat pertama masuk.");
console.log("PENTING: titik GPS tiap site masih sementara — tandai dari lokasi asli di Pengaturan > Site sebelum absensi.");
console.log("Nyalakan kembali API: pm2 start cakra-api");
