#!/usr/bin/env node
/**
 * Kosongkan DATA OPERASIONAL Cakra Guard sebelum mulai operasional nyata.
 *
 * Yang DIKOSONGKAN (semua PT):
 *   absensi + selfie, patroli + foto, ronde patroli, insiden + foto,
 *   SOS + bukti, posisi terakhir petugas, pesan chat + lampiran + atensi,
 *   payroll & slip gaji (hasil hitung), izin/cuti, tukar shift, kasbon,
 *   notifikasi aplikasi, log aktivitas (audit).
 *
 * Yang DISIMPAN:
 *   PT, site, akun pengguna, FOTO WAJAH terdaftar, foto profil, checkpoint
 *   & barcode, rute & rencana patroli, master shift & jadwal, ruang chat &
 *   anggotanya, master gaji & komponen gaji, pengaturan, langganan, HP
 *   terikat, sesi login (tidak ada yang ter-logout), data Customer Service.
 *
 * MODE LAPORAN (default, tidak mengubah apa pun):
 *   node scripts/reset-operasional.mjs
 *
 * MODE KOSONGKAN:
 *   pm2 stop cakra-api
 *   node scripts/reset-operasional.mjs --apply --konfirmasi=KOSONGKAN
 *   pm2 start cakra-api
 *
 * Sebelum menghapus, database dicadangkan ke data/patroli-sebelum-reset-*.db.
 * Foto yang tidak dipakai lagi TIDAK dihapus, tetapi dipindah ke folder
 * uploads-terhapus-*; hapus folder itu sendiri setelah aplikasi dicek normal.
 *
 * Opsi uji: --db=path/ke.db --uploads=path/ke/uploads
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const DB_PATH = path.resolve(ROOT, typeof args.db === "string" ? args.db : path.join("data", "patroli.db"));
const UPLOAD_DIR = path.resolve(ROOT, typeof args.uploads === "string" ? args.uploads : "uploads");
const apply = Boolean(args.apply);

if (!fs.existsSync(DB_PATH)) {
  console.error(`Database tidak ditemukan: ${DB_PATH}\nJalankan skrip dari folder aplikasi.`);
  process.exit(1);
}
if (apply && args.konfirmasi !== "KOSONGKAN") {
  console.error("Mode kosongkan wajib disertai --konfirmasi=KOSONGKAN (huruf besar).");
  process.exit(1);
}

// Urutan: anak lebih dulu, lalu induk.
const DIKOSONGKAN = [
  ["attendance_logs", "Absensi (termasuk selfie)"],
  ["patrol_logs", "Scan patroli (termasuk foto)"],
  ["patrol_rounds", "Ronde patroli"],
  ["patrol_round_days", "Penanda ronde harian (dibuat ulang otomatis)"],
  ["incidents", "Laporan insiden (termasuk foto)"],
  ["sos_location_trail", "Jejak lokasi SOS"],
  ["sos_recipients", "Penerima SOS"],
  ["sos_responders", "Penanggap SOS"],
  ["sos_alerts", "SOS (termasuk bukti foto/suara)"],
  ["guard_positions", "Posisi terakhir petugas di peta"],
  ["chat_attention_acks", "Konfirmasi atensi chat"],
  ["chat_attentions", "Atensi chat"],
  ["chat_messages", "Pesan chat (termasuk lampiran)"],
  ["payroll_slip_komponen", "Rincian komponen slip"],
  ["payroll_detail", "Rincian payroll per karyawan"],
  ["payroll_periode", "Periode payroll"],
  ["payroll_slips", "Slip gaji (lama)"],
  ["payroll_periods", "Periode payroll (lama)"],
  ["leave_requests", "Pengajuan izin / cuti"],
  ["shift_swaps", "Pengajuan tukar shift"],
  ["cash_advances", "Kasbon"],
  ["app_notifications", "Notifikasi aplikasi"],
  ["audit_logs", "Log aktivitas (audit)"],
];

const DISIMPAN = [
  ["companies", "PT"],
  ["sites", "Site"],
  ["users", "Akun pengguna (foto wajah & profil tetap)"],
  ["checkpoints", "Checkpoint / barcode"],
  ["patrol_routes", "Rute patroli"],
  ["patrol_plans", "Rencana patroli"],
  ["shifts", "Master shift"],
  ["shift_rosters", "Jadwal shift"],
  ["chat_rooms", "Ruang chat"],
  ["master_gaji_karyawan", "Master gaji karyawan"],
  ["payroll_komponen", "Komponen gaji"],
  ["user_devices", "HP terikat"],
  ["sessions", "Sesi login"],
];

const db = new Database(DB_PATH, { readonly: !apply });
db.pragma("foreign_keys = ON");
const tabel = new Set(
  db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name),
);
const jumlah = (t) => (tabel.has(t) ? db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c : null);
const kolom = (t) => db.prepare(`PRAGMA table_info("${t}")`).all();

/** Nama berkas di uploads/ yang masih dirujuk oleh data mana pun. */
function berkasDirujuk() {
  const dirujuk = new Set();
  for (const t of tabel) {
    for (const c of kolom(t)) {
      if (c.type && !/TEXT|CHAR|CLOB/i.test(c.type)) continue;
      for (const r of db.prepare(`SELECT "${c.name}" v FROM "${t}" WHERE "${c.name}" LIKE '%/uploads/%'`).all()) {
        for (const m of String(r.v).matchAll(/\/uploads\/([A-Za-z0-9._-]+)/g)) dirujuk.add(m[1]);
      }
    }
  }
  return dirujuk;
}
const berkasUnggah = () =>
  fs.existsSync(UPLOAD_DIR)
    ? fs.readdirSync(UPLOAD_DIR).filter((f) => fs.statSync(path.join(UPLOAD_DIR, f)).isFile())
    : [];

function laporan(judul) {
  console.log(`\n=================== ${judul} ===================`);
  console.log(`Database: ${DB_PATH} (${(fs.statSync(DB_PATH).size / 1024 / 1024).toFixed(2)} MB)`);
  console.log("\n--- AKAN DIKOSONGKAN ---");
  for (const [t, label] of DIKOSONGKAN) {
    const n = jumlah(t);
    if (n !== null) console.log(`  ${label.padEnd(46)} ${String(n).padStart(7)}`);
  }
  console.log("\n--- TETAP DISIMPAN ---");
  for (const [t, label] of DISIMPAN) {
    const n = jumlah(t);
    if (n !== null) console.log(`  ${label.padEnd(46)} ${String(n).padStart(7)}`);
  }
  const semua = berkasUnggah();
  const dirujuk = berkasDirujuk();
  const terpakai = semua.filter((f) => dirujuk.has(f)).length;
  console.log(`\nFoto/berkas di ${UPLOAD_DIR}: ${semua.length} (dipakai ${terpakai}, tidak dipakai ${semua.length - terpakai})`);
}

if (!apply) {
  laporan("LAPORAN (belum ada yang diubah)");
  console.log("\nUntuk mengosongkan: hentikan aplikasi (pm2 stop cakra-api), lalu jalankan");
  console.log("  node scripts/reset-operasional.mjs --apply --konfirmasi=KOSONGKAN");
  db.close();
  process.exit(0);
}

laporan("SEBELUM");

// 1. Cadangan database (aman walau server masih berjalan).
const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
const cadangan = path.join(path.dirname(DB_PATH), `patroli-sebelum-reset-${stamp}.db`);
await db.backup(cadangan);
console.log(`\nCadangan database: ${cadangan}`);

// 2. Kosongkan dalam satu transaksi; gagal satu = batal semua.
const terhapus = {};
db.transaction(() => {
  for (const [t] of DIKOSONGKAN) {
    if (tabel.has(t)) terhapus[t] = db.prepare(`DELETE FROM "${t}"`).run().changes;
  }
  const rusak = db.pragma("foreign_key_check");
  if (rusak.length) throw new Error(`Relasi data rusak (${rusak.length} baris); semua perubahan dibatalkan.`);
  // Catatan pertama di log aktivitas baru: kapan data dikosongkan.
  const kolomAudit = new Set(kolom("audit_logs").map((c) => c.name));
  for (const { id } of db.prepare("SELECT id FROM companies").all()) {
    db.prepare(
      `INSERT INTO audit_logs (company_id, actor_name, action, entity_type, details${kolomAudit.has("created_at") ? ", created_at" : ""})
       VALUES (?, 'Sistem', 'data_operasional_dikosongkan', 'system', ?${kolomAudit.has("created_at") ? ", datetime('now')" : ""})`,
    ).run(id, `Data operasional dikosongkan untuk mulai operasional nyata. Cadangan: ${path.basename(cadangan)}`);
  }
})();

console.log("\nBaris terhapus per tabel:");
for (const [t, n] of Object.entries(terhapus)) if (n) console.log(`  ${t.padEnd(28)} ${n}`);

// 3. Pindahkan foto yang tidak dirujuk lagi (bukan dihapus).
const dirujuk = berkasDirujuk();
const sampah = path.join(path.dirname(UPLOAD_DIR), `uploads-terhapus-${stamp}`);
let dipindah = 0;
for (const f of berkasUnggah()) {
  if (dirujuk.has(f)) continue;
  fs.mkdirSync(sampah, { recursive: true });
  fs.renameSync(path.join(UPLOAD_DIR, f), path.join(sampah, f));
  dipindah += 1;
}
console.log(`\nFoto/berkas tidak dipakai lagi: ${dipindah} dipindah ke ${dipindah ? sampah : "-"}`);
console.log(`Foto yang tetap disimpan (wajah, profil, logo, dll): ${dirujuk.size}`);

// 4. Ringkas ukuran database.
try {
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.exec("VACUUM");
} catch (e) {
  console.log(`(Lewati VACUUM: ${e.message})`);
}

laporan("SESUDAH");
db.close();
console.log("\nSelesai. Nyalakan kembali aplikasi: pm2 start cakra-api");
console.log("Setelah aplikasi dicek normal, folder uploads-terhapus-* boleh dihapus.");
