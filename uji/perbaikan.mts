// Wajib paling awal: memuat .env agar SESSION_SECRET sama dengan milik server.
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { hashPassword, signSessionToken, verifyPassword } from "../server/auth.ts";

/**
 * Uji Alat Perbaikan Super Admin (23 Des 2026).
 * Kendala akun harus bisa didiagnosis & dibereskan dari aplikasi tanpa
 * mengubah kode / basis data langsung. Hanya Super Admin yang boleh.
 */
const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
function sesiUntuk(userId: number, fp = "uji-perbaikan") {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, fp, Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}
const kirim = async (tok: string, path: string, body?: unknown) => {
  const r = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};
const cekDari = (body: any, kode: string) => (body?.cek ?? []).find((c: any) => c.kode === kode);

const EMAIL = "uji-perbaikan-1@contoh.test";
const bersihkan = () => {
  const ids = (db.prepare("SELECT id FROM users WHERE email LIKE 'uji-perbaikan-%'").all() as any[]).map((r) => r.id);
  for (const id of ids) {
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    db.prepare("DELETE FROM user_devices WHERE user_id = ?").run(id);
  }
  db.prepare("DELETE FROM users WHERE email LIKE 'uji-perbaikan-%'").run();
};
bersihkan();

const site = db.prepare("SELECT id, company_id FROM sites WHERE is_active = 1 ORDER BY id LIMIT 1").get() as any;
const id = Number(
  db.prepare(
    `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, approval_status, is_active)
     VALUES (?, ?, 'UJIPERBAIKAN01', 'Uji Perbaikan', ?, '0800', ?, 'guard', 'pending', 1)`,
  ).run(site.company_id, site.id, EMAIL, hashPassword("sandi-lama-123")).lastInsertRowid,
);
db.prepare(`INSERT INTO user_devices (user_id, device_fingerprint, device_model, os_version) VALUES (?, 'DEV-LAMA', 'Chrome di Android', 'Web/Mobile')`).run(id);

const superTok = sesiUntuk(1);
const guardTok = sesiUntuk(20);

console.log("--- hak akses ---");
for (const p of ["/api/admin/perbaikan/cari?q=uji", `/api/admin/perbaikan/pengguna/${id}`, "/api/admin/perbaikan/ringkasan"]) {
  const r = await kirim(guardTok, p);
  cek(`petugas ditolak: ${p.split("?")[0]}`, r.status === 403, `status=${r.status}`);
}
let r = await kirim(guardTok, `/api/admin/perbaikan/pengguna/${id}/aksi`, { aksi: "reset_perangkat" });
cek("petugas tidak bisa menjalankan aksi", r.status === 403, `status=${r.status}`);

console.log("--- cari & diagnosa ---");
r = await kirim(superTok, `/api/admin/perbaikan/cari?q=${encodeURIComponent(EMAIL)}`);
cek("cari lewat email menemukan akun", (r.body?.hasil ?? []).some((u: any) => u.id === id), `status=${r.status}`);
r = await kirim(superTok, `/api/admin/perbaikan/cari?q=UJIPERBAIKAN01`);
cek("cari lewat NIK menemukan akun", (r.body?.hasil ?? []).some((u: any) => u.id === id));
r = await kirim(superTok, `/api/admin/perbaikan/pengguna/${id}`);
cek("diagnosa terbuka", r.status === 200, `status=${r.status}`);
cek("akun pending terdeteksi sebagai masalah + aksi setujui",
  cekDari(r.body, "persetujuan")?.tingkat === "masalah" && cekDari(r.body, "persetujuan")?.aksi?.includes("setujui"));
cek("ikatan perangkat disebut nama perangkatnya",
  /Chrome di Android/.test(cekDari(r.body, "perangkat")?.pesan || "") && cekDari(r.body, "perangkat")?.aksi?.includes("reset_perangkat"));
cek("master gaji kosong diperingatkan", cekDari(r.body, "master_gaji")?.tingkat === "peringatan");

console.log("--- aksi perbaikan ---");
r = await kirim(superTok, `/api/admin/perbaikan/pengguna/${id}/aksi`, { aksi: "setujui" });
cek("setujui berhasil", r.status === 200 && cekDari(r.body, "persetujuan")?.tingkat === "ok", `status=${r.status}`);
cek("status di DB approved",
  (db.prepare("SELECT approval_status FROM users WHERE id = ?").get(id) as any).approval_status === "approved");

r = await kirim(superTok, `/api/admin/perbaikan/pengguna/${id}/aksi`, { aksi: "reset_perangkat" });
cek("reset perangkat berhasil", r.status === 200, `status=${r.status}`);
cek("tidak ada ikatan perangkat aktif lagi",
  !db.prepare("SELECT 1 FROM user_devices WHERE user_id = ? AND is_active = 1").get(id));
cek("diagnosa sesudah reset: belum terikat", cekDari(r.body, "perangkat")?.tingkat === "ok");

sesiUntuk(id, "uji-perbaikan-target");
r = await kirim(superTok, `/api/admin/perbaikan/pengguna/${id}/aksi`, { aksi: "reset_sandi" });
const row = db.prepare("SELECT password_hash, must_change_password FROM users WHERE id = ?").get(id) as any;
cek("reset sandi berhasil & mengembalikan sandi sementara", r.status === 200 && r.body?.sandiSementara === "1234");
cek("sandi baru = 1234 dan wajib ganti", verifyPassword("1234", row.password_hash) && row.must_change_password === 1);
cek("sesi lama ikut dikeluarkan saat reset sandi",
  !db.prepare("SELECT 1 FROM sessions WHERE user_id = ? AND revoked_at IS NULL").get(id));

sesiUntuk(id, "uji-perbaikan-target");
r = await kirim(superTok, `/api/admin/perbaikan/pengguna/${id}/aksi`, { aksi: "keluarkan_sesi" });
cek("keluarkan sesi berhasil", r.status === 200 && /1 sesi/.test(r.body?.pesan || ""), r.body?.pesan);

db.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run(id);
r = await kirim(superTok, `/api/admin/perbaikan/pengguna/${id}`);
cek("akun nonaktif terdeteksi + aksi aktifkan", cekDari(r.body, "persetujuan")?.aksi?.includes("aktifkan"));
r = await kirim(superTok, `/api/admin/perbaikan/pengguna/${id}/aksi`, { aksi: "aktifkan" });
cek("aktifkan berhasil", (db.prepare("SELECT is_active FROM users WHERE id = ?").get(id) as any).is_active === 1);

r = await kirim(superTok, `/api/admin/perbaikan/pengguna/${id}/aksi`, { aksi: "hapus_semua" });
cek("aksi tak dikenal ditolak 400", r.status === 400, `status=${r.status}`);
r = await kirim(superTok, `/api/admin/perbaikan/pengguna/1/aksi`, { aksi: "reset_sandi" });
cek("reset sandi akun sendiri ditolak", r.status === 400, `status=${r.status}`);
const audit = db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE entity_id = ? AND action LIKE 'PERBAIKAN_%'").get(id) as any;
cek("setiap aksi tercatat di audit log", audit.n >= 5, `n=${audit.n}`);

console.log("--- pemeriksaan sistem ---");
r = await kirim(superTok, "/api/admin/perbaikan/ringkasan");
const kode = (r.body?.item ?? []).map((i: any) => i.kode);
cek("ringkasan sistem terbuka", r.status === 200, `status=${r.status}`);
for (const k of ["pending", "nik_ganda", "tanpa_site", "site_gps", "langganan", "master_gaji", "belum_ganti_sandi", "belum_wajah"]) {
  cek(`ringkasan memuat "${k}"`, kode.includes(k));
}
cek("akun uji muncul di 'tanpa master gaji'",
  (r.body?.item ?? []).find((i: any) => i.kode === "master_gaji")?.contoh?.some((c: any) => c.id === id) ||
  ((r.body?.item ?? []).find((i: any) => i.kode === "master_gaji")?.jumlah ?? 0) > 15);

bersihkan();
db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-perbaikan'").run();
console.log(gagal ? `\n${gagal} uji GAGAL` : "\nSemua uji Alat Perbaikan LULUS");
process.exit(gagal ? 1 : 0);
