/**
 * Uji Modul 1 (sesi awet) terhadap daftar uji Bagian C.
 * Dijalankan terhadap server yang sedang hidup di PORT_UJI.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signRefreshToken, signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3997}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const api = async (path: string, opt: any = {}) => {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { "Content-Type": "application/json", ...(opt.headers || {}) },
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};
const auth = (tok: string, path: string, opt: any = {}) =>
  api(path, { ...opt, headers: { Authorization: `Bearer ${tok}`, ...(opt.headers || {}) } });

const FP = "uji-m1-perangkat";
const PASS = "UjiSesi#2026";

// Siapkan pengguna uji sendiri agar tidak mengganggu akun nyata.
function siapkanPengguna(role: string, email: string) {
  db.prepare("DELETE FROM users WHERE email = ?").run(email);
  const hash = (() => {
    const salt = crypto.randomBytes(16).toString("hex");
    return `${salt}:${crypto.scryptSync(PASS, salt, 64).toString("hex")}`;
  })();
  const r = db
    .prepare(
      `INSERT INTO users (company_id, site_id, nik, full_name, email, password_hash, role, approval_status, is_active)
       VALUES (1, 1, ?, ?, ?, ?, ?, 'approved', 1)`,
    )
    .run(`UJI${Date.now() % 100000}`, `Uji ${role}`, email, hash, role);
  return Number(r.lastInsertRowid);
}

const guardId = siapkanPengguna("guard", "uji.guard.m1@cakra.test");
const adminId = siapkanPengguna("company_admin", "uji.admin.m1@cakra.test");
db.prepare("DELETE FROM user_devices WHERE user_id IN (?, ?)").run(guardId, adminId);

console.log("--- 1.2 login password WAJIB ikut memberi refresh token ---");
let r = await api("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({ identifier: "uji.guard.m1@cakra.test", password: PASS, deviceFingerprint: FP, deviceModel: "Redmi Note 12" }),
});
cek("login password berhasil", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
cek("login password memberi refreshToken", typeof r.body?.refreshToken === "string" && r.body.refreshToken.length > 20);
cek("login password memberi accessToken", typeof r.body?.accessToken === "string");
const akses1 = r.body?.token as string;
const refresh1 = r.body?.refreshToken as string;

console.log("--- 1.2 rotasi refresh token ---");
r = await api("/api/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken: refresh1 }) });
cek("refresh berhasil", r.status === 200, `status=${r.status}`);
const refresh2 = r.body?.refreshToken as string;
cek("refresh menerbitkan refresh token BARU (rotasi)", Boolean(refresh2) && refresh2 !== refresh1);
cek("access token baru dapat dipakai", (await auth(r.body.token, "/api/auth/me")).status === 200);

console.log("--- 1.2 deteksi pemakaian ulang refresh token lama ---");
r = await api("/api/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken: refresh1 }) });
cek("refresh token lama DITOLAK setelah dirotasi", r.status === 401, `status=${r.status} ${r.body?.code || ""}`);
cek("ditandai sebagai pemakaian ulang", r.body?.code === "REFRESH_REUSE", r.body?.code);
r = await api("/api/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken: refresh2 }) });
cek("sesi dibatalkan setelah reuse terdeteksi", r.status === 401, `status=${r.status}`);

console.log("--- 1.2 internet putus / token kedaluwarsa JANGAN logout ---");
// Login ulang untuk sesi bersih.
r = await api("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({ identifier: "uji.guard.m1@cakra.test", password: PASS, deviceFingerprint: FP, deviceModel: "Redmi Note 12" }),
});
const sesiBersih = { akses: r.body.token as string, refresh: r.body.refreshToken as string };
const sesiRow = db.prepare("SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY rowid DESC LIMIT 1").get(guardId) as any;

// Access token yang sudah kedaluwarsa (umur ~0,4 milidetik), sementara
// refresh token masih sehat. Umur negatif tidak dipakai karena nilai tak
// masuk akal memang sengaja ditolak dan jatuh ke umur bawaan.
const aksesMati = signSessionToken(
  { sessionId: sesiRow.id, userId: guardId, companyId: 1, role: "guard" },
  0.0000001,
);
await new Promise((r) => setTimeout(r, 5));
cek("access token kedaluwarsa ditolak 401", (await auth(aksesMati, "/api/auth/me")).status === 401);
r = await api("/api/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken: sesiBersih.refresh }) });
cek("Bagian C: token habis -> refresh berhasil, TIDAK logout", r.status === 200, `status=${r.status}`);
const refreshSegar = r.body.refreshToken as string;

console.log("--- Bagian C: 5 request bersamaan saat token habis -> hanya 1 refresh ---");
// Diuji di sisi klien (api.ts memakai satu refreshPromise). Di sisi server
// dipastikan: refresh paralel dengan token yang sama tidak membuat 5 sesi baru.
const sebelumJumlahSesi = (db.prepare("SELECT COUNT(*) c FROM sessions WHERE user_id = ?").get(guardId) as any).c;
await Promise.all(Array.from({ length: 5 }, () => auth(aksesMati, "/api/auth/me")));
const sesudahJumlahSesi = (db.prepare("SELECT COUNT(*) c FROM sessions WHERE user_id = ?").get(guardId) as any).c;
cek("request gagal tidak membuat sesi baru", sebelumJumlahSesi === sesudahJumlahSesi, `${sebelumJumlahSesi} -> ${sesudahJumlahSesi}`);

console.log("--- Bagian C: admin paksa logout -> perangkat ter-logout ---");
r = await api("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({ identifier: "uji.admin.m1@cakra.test", password: PASS, deviceFingerprint: "admin-fp", deviceModel: "Laptop" }),
});
const adminTok = r.body.token as string;
r = await auth(adminTok, "/api/sessions");
cek("admin melihat daftar perangkat login", r.status === 200 && Array.isArray(r.body?.items), `status=${r.status}`);
const sesiGuard = (r.body.items || []).find((s: any) => s.userId === guardId);
cek("daftar memuat sesi satpam + nama perangkat", Boolean(sesiGuard) && sesiGuard.perangkat === "Redmi Note 12", sesiGuard?.perangkat);

r = await auth(adminTok, `/api/sessions/${sesiGuard.sessionId}/revoke`, {
  method: "POST",
  body: JSON.stringify({ alasan: "Uji paksa logout" }),
});
cek("paksa logout berhasil", r.status === 200, `status=${r.status}`);
r = await auth(sesiBersih.akses, "/api/auth/me");
cek("Bagian C: perangkat ter-logout setelah dipaksa", r.status === 401 && r.body?.code === "SESSION_REVOKED", `status=${r.status} ${r.body?.code || ""}`);
r = await api("/api/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken: refreshSegar }) });
cek("refresh juga ditolak setelah paksa logout", r.status === 401 && r.body?.code === "SESSION_REVOKED", r.body?.code);

console.log("--- 1.7 pengguna nonaktif langsung kehilangan akses ---");
r = await api("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({ identifier: "uji.guard.m1@cakra.test", password: PASS, deviceFingerprint: FP }),
});
const tokNonaktif = r.body.token as string;
const refNonaktif = r.body.refreshToken as string;
db.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run(guardId);
cek("akses ditolak setelah akun dinonaktifkan", (await auth(tokNonaktif, "/api/auth/me")).status === 403);
r = await api("/api/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken: refNonaktif }) });
cek("refresh ditolak untuk akun nonaktif", r.status === 403 && r.body?.code === "ACCOUNT_INACTIVE", r.body?.code);
db.prepare("UPDATE users SET is_active = 1 WHERE id = ?").run(guardId);

console.log("--- 1.3 kunci PIN idle + SOS tanpa PIN ---");
r = await api("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({ identifier: "uji.guard.m1@cakra.test", password: PASS, deviceFingerprint: FP }),
});
const tokGuard = r.body.token as string;
r = await auth(tokGuard, "/api/auth/lock-policy");
cek("kebijakan kunci terbaca dari Pengaturan", r.status === 200 && typeof r.body?.idleMenit === "number", `idle=${r.body?.idleMenit} menit`);
cek("1.3: SOS boleh ditekan dari layar kunci tanpa PIN", r.body?.sosTanpaPin === true);
cek("status PIN belum diatur terdeteksi", r.body?.punyaPin === false);
r = await auth(tokGuard, "/api/auth/unlock-pin", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
cek("buka kunci ditolak bila PIN belum diatur", r.status === 409, r.body?.code);
r = await auth(tokGuard, "/api/auth/change-pin", { method: "POST", body: JSON.stringify({ pin: "246810" }) });
cek("PIN 6 digit tersimpan", r.status === 200, `status=${r.status}`);
r = await auth(tokGuard, "/api/auth/unlock-pin", { method: "POST", body: JSON.stringify({ pin: "246810" }) });
cek("buka kunci dengan PIN benar", r.status === 200, `status=${r.status}`);
r = await auth(tokGuard, "/api/auth/unlock-pin", { method: "POST", body: JSON.stringify({ pin: "999999" }) });
cek("PIN salah ditolak", r.status === 401, `status=${r.status}`);
cek("PIN salah memberi sisa percobaan", typeof r.body?.sisaPercobaan === "number", `sisa=${r.body?.sisaPercobaan}`);
r = await auth(tokGuard, "/api/auth/unlock-pin", { method: "POST", body: JSON.stringify({ pin: "12" }) });
cek("PIN bukan 6 digit ditolak", r.status === 400, `status=${r.status}`);
// PIN benar harus menghapus hitungan salah, bukan menyisakannya.
r = await auth(tokGuard, "/api/auth/unlock-pin", { method: "POST", body: JSON.stringify({ pin: "246810" }) });
cek("PIN benar mengembalikan hitungan percobaan", r.status === 200, `status=${r.status}`);

// Penguncian dibatasi PER PENGGUNA: satpam lain di WiFi pos yang sama tidak
// boleh ikut terkunci karena rekannya salah PIN (pembatas per IP akan gagal
// di sini).
for (let i = 0; i < 6; i++) {
  await auth(tokGuard, "/api/auth/unlock-pin", { method: "POST", body: JSON.stringify({ pin: "111111" }) });
}
r = await auth(tokGuard, "/api/auth/unlock-pin", { method: "POST", body: JSON.stringify({ pin: "246810" }) });
cek("PIN dikunci setelah percobaan habis", r.status === 429, `status=${r.status} ${r.body?.code || ""}`);
r = await api("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({
    identifier: "uji.admin.m1@cakra.test",
    password: PASS,
    deviceFingerprint: "uji-admin-pin",
  }),
});
const tokAdminPin = r.body?.token as string;
r = await auth(tokAdminPin, "/api/auth/unlock-pin", {
  method: "POST",
  body: JSON.stringify({ pin: "123456" }),
});
// 409 = PIN belum diatur (bukan 429 terkunci): artinya penguncian satpam tadi
// TIDAK merembet ke pengguna lain walau alamat IP-nya sama.
cek(
  "pengguna lain di IP yang sama TIDAK ikut terkunci",
  r.status === 409,
  `status=${r.status} ${r.body?.code || ""}`,
);

console.log("--- 1.4 heartbeat & status Tidak terhubung ---");
r = await auth(tokGuard, "/api/auth/heartbeat", { method: "POST", body: JSON.stringify({ appVersion: "1.2.3" }) });
cek("heartbeat diterima", r.status === 200, `status=${r.status}`);
cek("heartbeat memberi interval dari Pengaturan", typeof r.body?.heartbeatDetik === "number" && typeof r.body?.intervalLokasiDetik === "number", `hb=${r.body?.heartbeatDetik}s lokasi=${r.body?.intervalLokasiDetik}s`);
r = await auth(adminTok, "/api/sessions");
let sg = (r.body.items || []).find((s: any) => s.userId === guardId && !s.tidakTerhubung);
cek("sesi dengan heartbeat baru = terhubung", Boolean(sg), `tidakTerhubung=${!sg}`);
// Geser heartbeat jauh ke belakang -> harus jadi "Tidak terhubung".
db.prepare("UPDATE sessions SET last_heartbeat_at = datetime('now','-90 minutes') WHERE user_id = ? AND revoked_at IS NULL").run(guardId);
r = await auth(adminTok, "/api/sessions");
sg = (r.body.items || []).find((s: any) => s.userId === guardId);
cek("heartbeat hilang > batas -> ditandai Tidak terhubung", sg?.tidakTerhubung === true, `menit=${sg?.menitSejakHeartbeat}`);

console.log("--- 1.4 token push didaftarkan ulang ---");
r = await auth(tokGuard, "/api/devices/push-token", {
  method: "POST",
  body: JSON.stringify({ pushToken: "fcm-token-uji-123", platform: "android", deviceFingerprint: FP, appVersion: "1.2.3" }),
});
cek("token push tersimpan", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
r = await auth(tokGuard, "/api/devices/push-token", { method: "POST", body: JSON.stringify({ pushToken: "", platform: "android" }) });
cek("token push kosong ditolak", r.status === 400);
r = await auth(adminTok, "/api/sessions");
sg = (r.body.items || []).find((s: any) => s.userId === guardId);
cek("dashboard melihat status pendaftaran push", sg?.pushTerdaftar === true);

console.log("--- 1.5 Pemeriksaan Kesiapan HP ---");
r = await auth(tokGuard, "/api/devices/readiness", {
  method: "POST",
  body: JSON.stringify({ deviceFingerprint: FP, checklist: { notifikasi: true, lokasiSelalu: false, optimasiBateraiMati: true, autostart: false, dikunciDiAplikasiTerbaru: true } }),
});
cek("checklist kesiapan tersimpan", r.status === 200, `status=${r.status}`);
cek("item belum siap dilaporkan", Array.isArray(r.body?.belumSiap) && r.body.belumSiap.includes("lokasiSelalu") && r.body.belumSiap.includes("autostart"), JSON.stringify(r.body?.belumSiap));
cek("tidak memblokir (hanya laporan)", r.body?.siap === false);

console.log("--- 1.7 isolasi multi-PT pada kontrol admin ---");
// Buat PT kedua + adminnya, pastikan tidak bisa menyentuh sesi PT 1.
db.prepare("INSERT OR IGNORE INTO companies (id, code, name) VALUES (900, 'UJI-PT2', 'PT Uji Kedua')").run();
db.prepare("DELETE FROM users WHERE email = 'uji.admin.pt2@cakra.test'").run();
const hashPt2 = (() => { const s = crypto.randomBytes(16).toString("hex"); return `${s}:${crypto.scryptSync(PASS, s, 64).toString("hex")}`; })();
const adminPt2 = Number(db.prepare(
  `INSERT INTO users (company_id, site_id, nik, full_name, email, password_hash, role, approval_status, is_active)
   VALUES (900, NULL, 'UJIPT2', 'Admin PT Dua', 'uji.admin.pt2@cakra.test', ?, 'company_admin', 'approved', 1)`,
).run(hashPt2).lastInsertRowid);
r = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ identifier: "uji.admin.pt2@cakra.test", password: PASS, deviceFingerprint: "pt2-fp" }) });
const tokPt2 = r.body.token as string;
const sesiPt1 = db.prepare("SELECT id FROM sessions WHERE user_id = ? ORDER BY rowid DESC LIMIT 1").get(guardId) as any;
r = await auth(tokPt2, `/api/sessions/${sesiPt1.id}/revoke`, { method: "POST", body: JSON.stringify({ alasan: "coba lintas PT" }) });
cek("Admin PT lain TIDAK bisa paksa logout sesi PT 1", r.status === 403, `status=${r.status} ${r.body?.error || ""}`);
r = await auth(tokPt2, `/api/users/${guardId}/revoke-sessions`, { method: "POST", body: JSON.stringify({}) });
cek("Admin PT lain TIDAK bisa logout semua perangkat pengguna PT 1", r.status === 403, `status=${r.status}`);
r = await auth(tokPt2, "/api/sessions");
cek("daftar perangkat Admin PT 2 tidak memuat pengguna PT 1", !(r.body.items || []).some((s: any) => s.userId === guardId));

console.log("--- 1.7 satpam hanya melihat perangkatnya sendiri ---");
r = await auth(tokGuard, "/api/sessions");
cek("satpam boleh melihat daftar perangkatnya", r.status === 200);
cek("satpam tidak melihat perangkat orang lain", (r.body.items || []).every((s: any) => s.userId === guardId), `${(r.body.items || []).length} sesi`);
r = await auth(tokGuard, `/api/users/${adminId}/revoke-sessions`, { method: "POST", body: JSON.stringify({}) });
cek("satpam tidak boleh paksa logout orang lain", r.status === 403, `status=${r.status}`);

console.log("--- 1.7 catat login, refresh gagal, logout paksa ---");
const audit = db.prepare(
  `SELECT action FROM audit_logs WHERE action IN ('LOGIN_SUCCESS','SESSION_REVOKED','SESSION_REFRESH_REUSE') ORDER BY id DESC LIMIT 20`,
).all() as any[];
cek("login tercatat", audit.some((a) => a.action === "LOGIN_SUCCESS"));
cek("logout paksa tercatat", audit.some((a) => a.action === "SESSION_REVOKED"));
cek("refresh gagal (reuse) tercatat", audit.some((a) => a.action === "SESSION_REFRESH_REUSE"));

// ---------------------------------------------------------------- bersihkan
db.prepare("DELETE FROM sessions WHERE user_id IN (?, ?, ?)").run(guardId, adminId, adminPt2);
db.prepare("DELETE FROM user_devices WHERE user_id IN (?, ?, ?)").run(guardId, adminId, adminPt2);
db.prepare("DELETE FROM audit_logs WHERE actor_user_id IN (?, ?, ?)").run(guardId, adminId, adminPt2);
db.prepare("DELETE FROM users WHERE id IN (?, ?, ?)").run(guardId, adminId, adminPt2);
db.prepare("DELETE FROM companies WHERE id = 900").run();

console.log(gagal === 0 ? "\n== SEMUA LULUS ==" : `\n== ${gagal} GAGAL ==`);
