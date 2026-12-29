/**
 * Uji hapus barcode checkpoint.
 *
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-barcode-hapus";
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, FP, Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}
const api = async (tok: string, path: string, opt: any = {}) => {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, ...(opt.headers || {}) },
  });
  let body: any = null;
  try { body = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body };
};
const lokasi = { lat: -6.2, lng: 106.8, accuracyM: 8, locationSource: "device_gps" };
const kode = `UJIHPS-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

const adminPt = db.prepare(`SELECT id, company_id FROM users WHERE role IN ('company_admin','owner') AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
const site = adminPt ? (db.prepare(`SELECT id FROM sites WHERE company_id = ? ORDER BY id LIMIT 1`).get(adminPt.company_id) as any) : null;
const adminLain = adminPt
  ? (db.prepare(`SELECT id FROM users WHERE company_id <> ? AND role IN ('company_admin','owner') AND is_active = 1 ORDER BY id LIMIT 1`).get(adminPt.company_id) as any)
  : null;
const guard = adminPt
  ? (db.prepare(`SELECT id FROM users WHERE company_id = ? AND role = 'guard' AND is_active = 1 ORDER BY id LIMIT 1`).get(adminPt.company_id) as any)
  : null;
let idCp = 0;
try {
  cek("data uji tersedia", Boolean(adminPt && site));
  if (adminPt && site) {
    const tok = sesiUntuk(adminPt.id);
    let r = await api(tok, "/api/checkpoints", {
      method: "POST",
      body: JSON.stringify({ siteId: site.id, code: kode, name: "Uji hapus", ...lokasi }),
    });
    idCp = Number(r.body?.id) || 0;
    cek("barcode uji dibuat", r.status === 201 && idCp > 0, `status=${r.status} ${r.body?.error || ""}`);

    if (guard) {
      r = await api(sesiUntuk(guard.id), `/api/checkpoints/${idCp}`, { method: "DELETE" });
      cek("petugas TIDAK bisa menghapus barcode", r.status === 403, `status=${r.status}`);
    }
    if (adminLain) {
      r = await api(sesiUntuk(adminLain.id), `/api/checkpoints/${idCp}`, { method: "DELETE" });
      cek("admin PT lain TIDAK bisa menghapus barcode", r.status === 404 || r.status === 403, `status=${r.status}`);
    }

    r = await api(tok, `/api/checkpoints/${idCp}`, { method: "DELETE" });
    cek("admin PT bisa menghapus barcode PT-nya", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
    const row = db.prepare(`SELECT is_active, code FROM checkpoints WHERE id = ?`).get(idCp) as any;
    cek("barcode dinonaktifkan (riwayat tetap)", Number(row?.is_active) === 0);
    r = await api(tok, `/api/patrols?siteId=${site.id}`);
    cek("barcode terhapus tidak tampil di daftar", r.status === 200 && !(r.body?.checkpoints ?? []).some((c: any) => c.id === idCp), `status=${r.status}`);
    r = await api(tok, `/api/checkpoints/${idCp}`, { method: "DELETE" });
    cek("hapus dua kali -> 404", r.status === 404, `status=${r.status}`);

    if (guard) {
      r = await api(sesiUntuk(guard.id), "/api/patrols/sync", {
        method: "POST",
        body: JSON.stringify({ checkpointId: idCp, idempotencyKey: `uji-hps-${idCp}`, qrPayload: kode, ...lokasi }),
      });
      const hasil = r.body?.results?.[0]?.status;
      cek("scan QR barcode terhapus ditolak", hasil === "checkpoint_dihapus", `status=${r.status} hasil=${hasil} ${r.body?.error || ""}`);
    }

    r = await api(tok, "/api/checkpoints", {
      method: "POST",
      body: JSON.stringify({ siteId: site.id, code: kode, name: "Uji hapus baru", ...lokasi }),
    });
    cek("kode yang sama bisa dipakai lagi", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
    if (r.body?.id) db.prepare(`DELETE FROM checkpoints WHERE id = ?`).run(Number(r.body.id));
  }
} finally {
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  if (idCp) {
    db.prepare(`DELETE FROM patrol_logs WHERE checkpoint_id = ?`).run(idCp);
    db.prepare(`DELETE FROM patrol_scan_rejections WHERE checkpoint_id = ?`).run(idCp);
    db.prepare(`DELETE FROM checkpoints WHERE id = ?`).run(idCp);
  }
}
console.log(`\n${gagal === 0 ? "SEMUA UJI HAPUS BARCODE LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
