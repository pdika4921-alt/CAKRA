#!/usr/bin/env node
/**
 * Bersihkan data simulasi/demo dari database Cakra Guard (data/patroli.db).
 *
 * MODE LAPORAN (default, tidak mengubah apa pun):
 *   node scripts/bersihkan-data-demo.mjs
 *
 * MODE HAPUS (wajib --apply; database dicadangkan otomatis lebih dulu):
 *   node scripts/bersihkan-data-demo.mjs --apply --users=2,3 --sites=4 --companies=2 \
 *        --rename-company=1:"PT Nama Asli" --rename-user=1:"Nama Asli"  *        --rename-site=1:"Nama Site Asli" --prune-uploads
 *
 * Hentikan aplikasi Node di aaPanel sebelum menjalankan mode hapus.
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, "data", "patroli.db");
const UPLOAD_DIR = path.join(ROOT, "uploads");

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const ids = (v) =>
  typeof v === "string" && v.trim()
    ? v.split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0)
    : [];

if (!fs.existsSync(DB_PATH)) {
  console.error(`Database tidak ditemukan: ${DB_PATH}\nJalankan skrip dari folder aplikasi.`);
  process.exit(1);
}

// Penanda data seed demo bawaan (server/db.ts seedInitialData).
const DEMO_COMPANY_CODES = new Set(["GARDA-ID", "SENTOSA-KWS"]);
const DEMO_SITE_CODES = new Set(["JKT-SCBD", "BALI-BENOA", "MKS-LOG", "CKG-JAB2"]);
const DEMO_EMAIL = /@(aplikasipatroli\.id|sentosakawasan\.id|scbd-tower\.co\.id)$/i;
const DEMO_ROOMS = new Set([
  "Grup Operasional SCBD Tower",
  "Koordinasi Danru & Shift Malam",
  "Direct: Danru Budi ↔ Arif Pratama",
]);

const apply = Boolean(args.apply);
const db = new Database(DB_PATH, { readonly: !apply });
db.pragma("foreign_keys = ON");

const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
  .all()
  .map((r) => r.name);
const has = (t) => tables.includes(t);
const cols = (t) => db.prepare(`PRAGMA table_info("${t}")`).all();
const count = (sql, ...p) => {
  try {
    return db.prepare(sql).get(...p)?.c ?? 0;
  } catch {
    return 0;
  }
};

/* ============================== LAPORAN ============================== */
function report() {
  const line = (s = "") => console.log(s);
  line("=================== LAPORAN DATA CAKRA GUARD ===================");
  line(`Database : ${DB_PATH} (${(fs.statSync(DB_PATH).size / 1024 / 1024).toFixed(2)} MB)`);
  const files = fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : [];
  line(`Foto/file: ${UPLOAD_DIR} (${files.length} berkas)`);
  line("[DEMO] = cocok dengan data simulasi bawaan aplikasi.\n");

  line("--- PERUSAHAAN ---");
  for (const c of db.prepare("SELECT id, code, name FROM companies ORDER BY id").all()) {
    const tag = DEMO_COMPANY_CODES.has(c.code) ? " [DEMO]" : "";
    line(
      `#${c.id} ${c.name} (kode ${c.code})${tag} | pengguna ${count("SELECT COUNT(*) c FROM users WHERE company_id=?", c.id)}` +
        ` | site ${count("SELECT COUNT(*) c FROM sites WHERE company_id=?", c.id)}` +
        ` | absensi ${count("SELECT COUNT(*) c FROM attendance_logs WHERE company_id=?", c.id)}` +
        ` | patroli ${count("SELECT COUNT(*) c FROM patrol_logs WHERE company_id=?", c.id)}`,
    );
  }

  line("\n--- SITE ---");
  for (const s of db.prepare("SELECT id, company_id, code, name FROM sites ORDER BY company_id, id").all()) {
    const tag = DEMO_SITE_CODES.has(s.code) ? " [DEMO]" : "";
    line(
      `#${s.id} [PT ${s.company_id}] ${s.name} (kode ${s.code})${tag} | checkpoint ${count("SELECT COUNT(*) c FROM checkpoints WHERE site_id=?", s.id)}` +
        ` | petugas ${count("SELECT COUNT(*) c FROM users WHERE site_id=?", s.id)}`,
    );
  }

  line("\n--- PENGGUNA ---");
  for (const u of db
    .prepare("SELECT id, company_id, site_id, role, full_name, email, approval_status FROM users ORDER BY company_id, id")
    .all()) {
    const tag = DEMO_EMAIL.test(u.email || "") ? " [DEMO]" : "";
    const act =
      count("SELECT COUNT(*) c FROM attendance_logs WHERE user_id=?", u.id) +
      count("SELECT COUNT(*) c FROM patrol_logs WHERE user_id=?", u.id);
    line(
      `#${u.id} [PT ${u.company_id}] ${u.role.padEnd(13)} ${u.full_name} <${u.email}>${tag}` +
        ` | aktivitas ${act}${u.approval_status && u.approval_status !== "approved" ? ` | ${u.approval_status}` : ""}`,
    );
  }

  line("\n--- RUANG CHAT ---");
  for (const r of db.prepare("SELECT id, company_id, name FROM chat_rooms ORDER BY company_id, id").all()) {
    const tag = DEMO_ROOMS.has(r.name) ? " [DEMO]" : "";
    line(`#${r.id} [PT ${r.company_id}] ${r.name}${tag} | pesan ${count("SELECT COUNT(*) c FROM chat_messages WHERE room_id=?", r.id)}`);
  }

  const demoUsers = db
    .prepare("SELECT id, role, email FROM users")
    .all()
    .filter((u) => DEMO_EMAIL.test(u.email || "") && u.role !== "super_admin")
    .map((u) => u.id);
  const demoSites = db
    .prepare("SELECT id, code FROM sites")
    .all()
    .filter((s) => DEMO_SITE_CODES.has(s.code))
    .map((s) => s.id);
  line("\n--- SARAN (periksa dulu sebelum dipakai) ---");
  line(`Pengguna demo (selain Super Admin): ${demoUsers.join(",") || "-"}`);
  line(`Site demo: ${demoSites.join(",") || "-"}`);
  line("Kirim laporan ini ke tim teknis untuk menentukan perintah hapus yang tepat.");
}

/* ============================== HAPUS ============================== */
function fkChildren(parent) {
  const out = [];
  for (const t of tables) {
    for (const fk of db.prepare(`PRAGMA foreign_key_list("${t}")`).all()) {
      if (fk.table === parent) out.push({ table: t, column: fk.from, onDelete: fk.on_delete });
    }
  }
  return out;
}

const deleted = {};
const bump = (t, n) => n && (deleted[t] = (deleted[t] || 0) + n);

// Hapus baris berdasarkan id, termasuk anak yang tidak punya ON DELETE CASCADE.
function deleteByIds(table, idList) {
  if (!idList.length || !has(table)) return;
  const ph = idList.map(() => "?").join(",");
  for (const child of fkChildren(table)) {
    if (child.onDelete === "CASCADE" || child.onDelete === "SET NULL") {
      if (child.onDelete === "CASCADE") {
        // Hitung & teruskan ke cucu yang mungkin NO ACTION.
        const childIds = db
          .prepare(`SELECT rowid AS id FROM "${child.table}" WHERE "${child.column}" IN (${ph})`)
          .all(...idList)
          .map((r) => r.id);
        deleteByIds(child.table, childIds);
      }
      continue;
    }
    const nullable = cols(child.table).find((c) => c.name === child.column)?.notnull === 0;
    if (nullable) {
      db.prepare(`UPDATE "${child.table}" SET "${child.column}" = NULL WHERE "${child.column}" IN (${ph})`).run(...idList);
    } else {
      const childIds = db
        .prepare(`SELECT rowid AS id FROM "${child.table}" WHERE "${child.column}" IN (${ph})`)
        .all(...idList)
        .map((r) => r.id);
      deleteByIds(child.table, childIds);
    }
  }
  bump(table, db.prepare(`DELETE FROM "${table}" WHERE rowid IN (${ph})`).run(...idList).changes);
}

// Kolom yang menyimpan id pengguna tanpa foreign key resmi.
const USER_COL = /^(user_id|sender_id|requester_id|target_user_id|actor_user_id|created_by|acked_by|guard_id|assigned_user_id|reviewed_by|approved_by|verified_by|responded_by|recipient_id)$/;
const SITE_COL = /^site_id$/;

function deleteReferencing(colPattern, idList, skipTable) {
  if (!idList.length) return;
  const ph = idList.map(() => "?").join(",");
  for (const t of tables) {
    if (t === skipTable) continue;
    for (const c of cols(t)) {
      if (!colPattern.test(c.name)) continue;
      const rows = db
        .prepare(`SELECT rowid AS id FROM "${t}" WHERE "${c.name}" IN (${ph})`)
        .all(...idList)
        .map((r) => r.id);
      if (!rows.length) continue;
      if (c.notnull === 0 && !/^(user_id|sender_id|requester_id|guard_id)$/.test(c.name) && colPattern === USER_COL) {
        db.prepare(`UPDATE "${t}" SET "${c.name}" = NULL WHERE rowid IN (${rows.map(() => "?").join(",")})`).run(...rows);
      } else {
        deleteByIds(t, rows);
      }
    }
  }
}

function applyCleanup() {
  const userIds = ids(args.users);
  const siteIds = ids(args.sites);
  const companyIds = ids(args.companies);
  const roomIds = ids(args.rooms);
  const pick = (k) => (typeof args[k] === "string" ? args[k].match(/^(\d+):(.+)$/) : null);
  const rename = pick("rename-company");
  const renameUser = pick("rename-user");
  const renameSite = pick("rename-site");

  if (!userIds.length && !siteIds.length && !companyIds.length && !roomIds.length && !rename && !renameUser && !renameSite) {
    console.error("Tidak ada yang dipilih. Isi --users=, --sites=, --companies=, --rooms= atau --rename-company=.");
    process.exit(1);
  }
  const superIds = db.prepare("SELECT id FROM users WHERE role='super_admin'").all().map((r) => r.id);
  const blocked = userIds.filter((id) => superIds.includes(id));
  if (blocked.length) {
    console.error(`Akun Super Admin (#${blocked.join(",")}) tidak boleh dihapus lewat skrip ini.`);
    process.exit(1);
  }
  const superCompanies = db.prepare("SELECT DISTINCT company_id c FROM users WHERE role='super_admin'").all().map((r) => r.c);
  const blockedCo = companyIds.filter((id) => superCompanies.includes(id));
  if (blockedCo.length) {
    console.error(
      `Perusahaan #${blockedCo.join(",")} berisi akun Super Admin dan tidak bisa dihapus. Gunakan --rename-company untuk mengganti namanya.`,
    );
    process.exit(1);
  }

  // Cadangan dulu.
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const backup = path.join(ROOT, "data", `patroli-sebelum-bersih-${stamp}.db`);
  db.pragma("wal_checkpoint(TRUNCATE)");
  fs.copyFileSync(DB_PATH, backup);
  console.log(`Cadangan database: ${backup}`);

  const run = db.transaction(() => {
    if (roomIds.length) deleteByIds("chat_rooms", roomIds);
    if (userIds.length) {
      deleteReferencing(USER_COL, userIds, "users");
      deleteByIds("users", userIds);
    }
    if (siteIds.length) {
      const ph = siteIds.map(() => "?").join(",");
      const siteUsers = db.prepare(`SELECT id FROM users WHERE site_id IN (${ph})`).all(...siteIds).map((r) => r.id);
      if (siteUsers.length) {
        db.prepare(`UPDATE users SET site_id = NULL WHERE site_id IN (${ph})`).run(...siteIds);
      }
      deleteReferencing(SITE_COL, siteIds, "sites");
      deleteByIds("sites", siteIds);
    }
    if (companyIds.length) {
      const ph = companyIds.map(() => "?").join(",");
      const coUsers = db.prepare(`SELECT id FROM users WHERE company_id IN (${ph})`).all(...companyIds).map((r) => r.id);
      deleteReferencing(USER_COL, coUsers, "users");
      for (const t of tables) {
        if (t === "companies") continue;
        if (!cols(t).some((c) => c.name === "company_id")) continue;
        const rows = db.prepare(`SELECT rowid AS id FROM "${t}" WHERE company_id IN (${ph})`).all(...companyIds).map((r) => r.id);
        deleteByIds(t, rows);
      }
      deleteByIds("companies", companyIds);
    }
    if (rename) {
      const n = db.prepare("UPDATE companies SET name = ? WHERE id = ?").run(rename[2].trim(), Number(rename[1])).changes;
      if (n) console.log(`Nama perusahaan #${rename[1]} diganti menjadi "${rename[2].trim()}".`);
    }
    if (renameUser) {
      const n = db.prepare("UPDATE users SET full_name = ? WHERE id = ?").run(renameUser[2].trim(), Number(renameUser[1])).changes;
      if (n) console.log(`Nama pengguna #${renameUser[1]} diganti menjadi "${renameUser[2].trim()}".`);
    }
    if (renameSite) {
      const n = db.prepare("UPDATE sites SET name = ? WHERE id = ?").run(renameSite[2].trim(), Number(renameSite[1])).changes;
      if (n) console.log(`Nama site #${renameSite[1]} diganti menjadi "${renameSite[2].trim()}".`);
    }
    // Cegah data demo dibuat ulang oleh server saat database kosong.
    db.exec("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)");
    db.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demo_seed_disabled', '1')").run();

    const problems = db.pragma("foreign_key_check");
    if (problems.length) {
      throw new Error(`Relasi data rusak (${problems.length} baris), semua perubahan dibatalkan.`);
    }
  });
  run();

  console.log("\nBaris terhapus per tabel:");
  for (const [t, n] of Object.entries(deleted).sort()) console.log(`  ${t.padEnd(28)} ${n}`);

  if (args["prune-uploads"] && fs.existsSync(UPLOAD_DIR)) {
    const referenced = new Set();
    for (const t of tables.concat(["app_meta"])) {
      if (!has(t)) continue;
      const textCols = cols(t).filter((c) => !c.type || /TEXT|CHAR|CLOB/i.test(c.type)).map((c) => c.name);
      for (const c of textCols) {
        for (const r of db.prepare(`SELECT "${c}" v FROM "${t}" WHERE "${c}" LIKE '%/uploads/%'`).all()) {
          for (const m of String(r.v).matchAll(/\/uploads\/([A-Za-z0-9._-]+)/g)) referenced.add(m[1]);
        }
      }
    }
    const trash = path.join(ROOT, "uploads-terhapus-" + stamp);
    let moved = 0;
    for (const f of fs.readdirSync(UPLOAD_DIR)) {
      const full = path.join(UPLOAD_DIR, f);
      if (!fs.statSync(full).isFile() || referenced.has(f)) continue;
      fs.mkdirSync(trash, { recursive: true });
      fs.renameSync(full, path.join(trash, f));
      moved += 1;
    }
    console.log(`\nFoto/file yang tidak dipakai lagi: ${moved} berkas dipindah ke ${trash}`);
    console.log("Hapus folder itu setelah aplikasi dicek dan semuanya normal.");
  }
  console.log("\nSelesai. Nyalakan kembali aplikasi Node di aaPanel.");
}

if (apply) applyCleanup();
else report();
