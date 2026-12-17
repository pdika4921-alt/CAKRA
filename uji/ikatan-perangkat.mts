/**
 * Uji device binding: ID perangkat stabil + migrasi dari sidik jari lama.
 *
 * Latar: sidik jari lama memuat versi Chrome/WebView sehingga berubah setiap
 * kali browser diperbarui, dan petugas ditolak "Perangkat ditolak: akun
 * terikat pada perangkat Chrome di Android".
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3997}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const PASS = "UjiPerangkat#2026";
const EMAIL = "uji.guard.perangkat@cakra.test";

db.prepare("DELETE FROM users WHERE email = ?").run(EMAIL);
const salt = crypto.randomBytes(16).toString("hex");
const hash = `${salt}:${crypto.scryptSync(PASS, salt, 64).toString("hex")}`;
const userId = Number(
  db
    .prepare(
      `INSERT INTO users (company_id, site_id, nik, full_name, email, password_hash, role, approval_status, is_active)
       VALUES (1, 1, ?, 'Uji Perangkat', ?, ?, 'guard', 'approved', 1)`,
    )
    .run(`UJIP${Date.now() % 100000}`, EMAIL, hash).lastInsertRowid,
);
db.prepare("DELETE FROM user_devices WHERE user_id = ?").run(userId);

const login = async (body: Record<string, unknown>) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: EMAIL, password: PASS, deviceModel: "Chrome di Android", ...body }),
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};
const terikat = () =>
  (db.prepare("SELECT device_fingerprint FROM user_devices WHERE user_id = ? AND is_active = 1").get(userId) as
    | { device_fingerprint: string }
    | undefined)?.device_fingerprint;

const LAMA_V130 = "WEB-lama-chrome130";
const LAMA_V131 = "WEB-lama-chrome131"; // sidik jari lama setelah Chrome update
const STABIL = "DEV-0123456789abcdef0123456789abcdef";

console.log("--- klien lama mengikat perangkat ---");
let r = await login({ deviceFingerprint: LAMA_V130 });
cek("login pertama klien lama berhasil", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
cek("perangkat terikat ke sidik jari lama", terikat() === LAMA_V130);

console.log("--- klien baru (ID stabil) pada HP yang sama ---");
r = await login({ deviceFingerprint: STABIL, legacyFingerprint: LAMA_V130 });
cek("login klien baru diterima lewat sidik jari lama", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
cek("ikatan dipindah ke ID stabil", terikat() === STABIL, `terikat=${terikat()}`);

console.log("--- Chrome/WebView diperbarui: sidik jari lama berubah ---");
r = await login({ deviceFingerprint: STABIL, legacyFingerprint: LAMA_V131 });
cek("tetap bisa login setelah update Chrome", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
cek("ikatan tetap ID stabil", terikat() === STABIL);

console.log("--- HP lain tetap ditolak ---");
r = await login({ deviceFingerprint: "DEV-ffffffffffffffffffffffffffffffff", legacyFingerprint: "WEB-hp-lain" });
cek("HP lain ditolak 403", r.status === 403 && /Perangkat ditolak/.test(r.body?.error || ""), `status=${r.status}`);
r = await login({ deviceFingerprint: "DEV-ffffffffffffffffffffffffffffffff", legacyFingerprint: LAMA_V130 });
cek("sidik jari lama yang sudah dipindah tidak bisa dipakai lagi", r.status === 403, `status=${r.status}`);
cek("ikatan tidak berubah oleh percobaan HP lain", terikat() === STABIL);

console.log("--- Reset Device hanya untuk PT sendiri ---");
const PT_LAIN = 9471; // ID unik: 901–903 dipakai berkas uji lain
db.prepare("DELETE FROM users WHERE email IN (?, ?)").run("uji.admin.pt1.perangkat@cakra.test", "uji.admin.pt2.perangkat@cakra.test");
db.prepare("DELETE FROM companies WHERE id = ?").run(PT_LAIN);
db.prepare("INSERT INTO companies (id, code, name) VALUES (?, 'UJIPRKT', 'PT Uji Perangkat Lain')").run(PT_LAIN);
const buatAdmin = (companyId: number, siteId: number | null, email: string) =>
  Number(
    db
      .prepare(
        `INSERT INTO users (company_id, site_id, nik, full_name, email, password_hash, role, approval_status, is_active)
         VALUES (?, ?, ?, 'Uji Admin', ?, ?, 'company_admin', 'approved', 1)`,
      )
      .run(companyId, siteId, `UJIA${crypto.randomInt(1e6)}`, email, hash).lastInsertRowid,
  );
const adminPt1 = buatAdmin(1, 1, "uji.admin.pt1.perangkat@cakra.test");
const adminPt2 = buatAdmin(PT_LAIN, null, "uji.admin.pt2.perangkat@cakra.test");
const token = (id: number) => {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(id) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-ikatan-perangkat", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
};
const reset = async (adminId: number) =>
  (await fetch(`${BASE}/api/admin/users/${userId}/reset-device`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token(adminId)}`, "Content-Type": "application/json" },
    body: "{}",
  })).status;
let st = await reset(adminPt2);
cek("admin PT lain TIDAK bisa reset perangkat petugas", st === 404, `status=${st}`);
cek("ikatan tetap aktif setelah percobaan PT lain", terikat() === STABIL);
st = await reset(adminPt1);
cek("admin PT sendiri bisa reset perangkat", st === 200, `status=${st}`);
cek("ikatan nonaktif setelah reset", terikat() === undefined);
r = await login({ deviceFingerprint: "DEV-ffffffffffffffffffffffffffffffff", legacyFingerprint: "WEB-hp-baru" });
cek("setelah reset, HP baru bisa login & terikat", r.status === 200 && terikat() === "DEV-ffffffffffffffffffffffffffffffff", `status=${r.status}`);

for (const id of [adminPt1, adminPt2]) {
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  db.prepare("DELETE FROM audit_logs WHERE actor_user_id = ?").run(id);
  db.prepare("DELETE FROM users WHERE id = ?").run(id);
}
db.prepare("DELETE FROM companies WHERE id = ?").run(PT_LAIN);

db.prepare("DELETE FROM user_devices WHERE user_id = ?").run(userId);
db.prepare("DELETE FROM audit_logs WHERE entity_type = 'user' AND entity_id = ? AND action = 'DEVICE_BINDING_RESET'").run(userId);
db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
try { db.prepare("DELETE FROM refresh_tokens WHERE user_id = ?").run(userId); } catch { /* tabel opsional */ }
db.prepare("DELETE FROM audit_logs WHERE actor_user_id = ?").run(userId);
db.prepare("DELETE FROM users WHERE id = ?").run(userId);

if (gagal) {
  console.log(`\n${gagal} uji GAGAL`);
  process.exit(1);
}
console.log("\nSemua uji ikatan perangkat LULUS");
