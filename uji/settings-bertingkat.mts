// Wajib paling awal: memuat .env agar SESSION_SECRET sama dengan milik server.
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

function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-f0", Date.now() + 3600_000);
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

const K = "absen.toleransi_terlambat_menit";
const superTok = sesiUntuk(1);
const adminTok = sesiUntuk(18);
const guardTok = sesiUntuk(20);

// Bersihkan lebih dulu: uji yang pernah terhenti di tengah bisa meninggalkan
// override di database, membuat uji berikutnya gagal padahal kodenya benar.
// Dihapus lewat API (bukan langsung ke tabel) supaya cache server ikut
// dikosongkan — syarat Bagian C "jalankan dua kali, hasil tetap sama".
for (const konteks of [
  { scope: "global" as const },
  { scope: "company" as const, companyId: 1 },
  { scope: "company" as const, companyId: 2 },
]) {
  await api(superTok, "/api/settings/values", {
    method: "DELETE",
    body: JSON.stringify({ key: K, ...konteks }),
  });
}

console.log("--- A2: baca katalog & nilai efektif ---");
let r = await api(superTok, "/api/settings/values?companyId=1");
cek("Super Admin boleh baca", r.status === 200, `status=${r.status}`);
const items = r.body?.items || [];
cek("katalog terisi", items.length > 40, `${items.length} pengaturan`);
cek("canEditGlobal untuk Super Admin", r.body?.canEditGlobal === true);
const tol = items.find((i: any) => i.key === K);
cek("default toleransi terlambat = 10", tol?.value === 10, `value=${tol?.value}`);
cek("label asal Mengikuti Default Global", tol?.originLabel === "Mengikuti Default Global", tol?.originLabel);

console.log("--- A2: hierarki Global -> PT -> Lokasi ---");
r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "global", value: 15 }) });
cek("tulis global = 15", r.status === 200 && r.body?.value === 15, `status=${r.status} value=${r.body?.value}`);

r = await api(superTok, "/api/settings/values?companyId=1");
let t2 = (r.body.items || []).find((i: any) => i.key === K);
cek("PT ikut global (15)", t2?.value === 15 && t2?.originLabel === "Mengikuti Default Global", `${t2?.value} / ${t2?.originLabel}`);

r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "company", companyId: 1, value: 20 }) });
cek("tulis PT = 20", r.status === 200 && r.body?.value === 20);
r = await api(superTok, "/api/settings/values?companyId=1");
t2 = (r.body.items || []).find((i: any) => i.key === K);
cek("PT override jadi Diatur Khusus PT", t2?.value === 20 && t2?.originLabel === "Diatur Khusus PT", `${t2?.value} / ${t2?.originLabel}`);

r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "site", companyId: 1, siteId: 1, value: 5 }) });
cek("tulis Lokasi = 5", r.status === 200 && r.body?.value === 5);
r = await api(superTok, "/api/settings/values?companyId=1&siteId=1");
t2 = (r.body.items || []).find((i: any) => i.key === K);
cek("Lokasi menang jadi Diatur Khusus Lokasi", t2?.value === 5 && t2?.originLabel === "Diatur Khusus Lokasi", `${t2?.value} / ${t2?.originLabel}`);
cek("Bagian C: override lokasi > PT > global", t2?.value === 5);

console.log("--- A2: tombol Kembalikan ke default ---");
r = await api(superTok, "/api/settings/values", { method: "DELETE", body: JSON.stringify({ key: K, scope: "site", companyId: 1, siteId: 1 }) });
cek("reset lokasi turun ke nilai PT (20)", r.status === 200 && r.body?.value === 20, `value=${r.body?.value}`);
r = await api(superTok, "/api/settings/values", { method: "DELETE", body: JSON.stringify({ key: K, scope: "company", companyId: 1 }) });
cek("reset PT turun ke global (15)", r.status === 200 && r.body?.value === 15, `value=${r.body?.value}`);

console.log("--- A2: validasi di BACKEND ---");
r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "global", value: -5 }) });
cek("tolak nilai negatif", r.status === 400, r.body?.error);
r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "global", value: "" }) });
cek("tolak nilai kosong", r.status === 400, r.body?.error);
r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "global", value: 9999 }) });
cek("tolak di atas batas maksimal", r.status === 400, r.body?.error);
r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: "kunci.ngawur", scope: "global", value: 1 }) });
cek("tolak key tak dikenal", r.status === 400, r.body?.error);
r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: "cs.jam_operasional_mulai", scope: "global", value: "25:99" }) });
cek("tolak format jam salah", r.status === 400, r.body?.error);
r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: "absen.periode_mode", scope: "site", companyId: 1, siteId: 1, value: "CUT_OFF" }) });
cek("tolak override per-lokasi untuk key yang tidak boleh", r.status === 400, r.body?.error);
r = await api(superTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "site", companyId: 1, siteId: 9999, value: 7 }) });
cek("tolak lokasi yang bukan milik PT itu", r.status === 400, r.body?.error);

console.log("--- A2/A3: hak akses di BACKEND, bukan hanya tampilan ---");
r = await api(adminTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "global", value: 99 }) });
cek("Admin PT TIDAK boleh ubah Default Global", r.status === 403, `status=${r.status} ${r.body?.error || ""}`);
r = await api(adminTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "company", companyId: 1, value: 12 }) });
cek("Admin PT boleh ubah PT-nya sendiri", r.status === 200, `status=${r.status}`);
r = await api(adminTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "company", companyId: 999, value: 12 }) });
cek("Admin PT TIDAK boleh ubah PT lain (isolasi multi-PT)", r.status === 400 || r.status === 403, `status=${r.status} ${r.body?.error || ""}`);
r = await api(guardTok, "/api/settings/values", { method: "PUT", body: JSON.stringify({ key: K, scope: "company", companyId: 1, value: 1 }) });
cek("Satpam TIDAK boleh ubah pengaturan", r.status === 403, `status=${r.status}`);
r = await api("token-palsu", "/api/settings/values");
cek("tanpa sesi valid ditolak", r.status === 401, `status=${r.status}`);

console.log("--- A2: riwayat perubahan (audit log) ---");
const audit = db.prepare(
  "SELECT actor_name, action, details FROM audit_logs WHERE action IN ('SETTING_UPDATED','SETTING_RESET') ORDER BY id DESC LIMIT 5",
).all() as any[];
cek("perubahan pengaturan tercatat", audit.length >= 2, `${audit.length} baris`);
cek("audit memuat nilai lama -> baru", audit.some((a) => String(a.details).includes("->")), String(audit[0]?.details).slice(0, 100));
cek("audit memuat nama pelaku", Boolean(audit[0]?.actor_name), audit[0]?.actor_name);

// Bersihkan jejak uji supaya database kembali seperti semula.
// Lewat API agar cache di memori server juga dikosongkan; hapus langsung ke
// tabel akan membuat server tetap menyajikan nilai uji sampai restart.
for (const konteks of [
  { scope: "global" as const },
  { scope: "company" as const, companyId: 1 },
  { scope: "company" as const, companyId: 2 },
]) {
  await api(superTok, "/api/settings/values", {
    method: "DELETE",
    body: JSON.stringify({ key: K, ...konteks }),
  });
}
db.prepare("DELETE FROM app_settings WHERE key = ?").run(K);
db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-f0'").run();
db.prepare("DELETE FROM audit_logs WHERE action IN ('SETTING_UPDATED','SETTING_RESET')").run();

console.log(gagal === 0 ? "\n== SEMUA LULUS ==" : `\n== ${gagal} GAGAL ==`);
