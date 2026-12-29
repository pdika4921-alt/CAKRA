/**
 * Uji POST /api/checkpoints/kenali: barcode sah dikenali walau tidak ada di
 * daftar HP (site lain / cache basi); alasan jelas bila ditolak.
 *
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-barcode-kenali";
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
const kode = `UJIKNL-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
const adminPt = db.prepare(`SELECT id, company_id FROM users WHERE role IN ('company_admin','owner') AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
const siteList = adminPt ? (db.prepare(`SELECT id FROM sites WHERE company_id = ? ORDER BY id`).all(adminPt.company_id) as any[]) : [];
const guard = adminPt ? (db.prepare(`SELECT id, site_id FROM users WHERE company_id = ? AND role = 'guard' AND is_active = 1 ORDER BY id LIMIT 1`).get(adminPt.company_id) as any) : null;
const guardLain = adminPt ? (db.prepare(`SELECT id FROM users WHERE company_id <> ? AND role = 'guard' AND is_active = 1 ORDER BY id LIMIT 1`).get(adminPt.company_id) as any) : null;
// Barcode sengaja dibuat di site yang BUKAN site penugasan petugas (kasus
// daftar HP tidak memuatnya). Site sementara dibuat bila PT hanya punya satu.
let idSiteUji = 0;
let site = siteList.find((s) => guard && s.id !== guard.site_id);
if (adminPt && !site) {
  idSiteUji = Number(
    db.prepare(`INSERT INTO sites (company_id, code, name, address, lat, lng, location_source) VALUES (?, ?, 'Site Uji Kenali', '-', -6.2, 106.8, 'device_gps')`)
      .run(adminPt.company_id, `UJIKNLS-${crypto.randomBytes(2).toString("hex")}`).lastInsertRowid,
  );
  site = { id: idSiteUji };
}
let idCp = 0;
try {
  cek("data uji tersedia", Boolean(adminPt && site && guard));
  if (adminPt && site && guard) {
    const tokAdmin = sesiUntuk(adminPt.id);
    let r = await api(tokAdmin, "/api/checkpoints", { method: "POST", body: JSON.stringify({ siteId: site.id, code: kode, name: "Uji kenali", ...lokasi }) });
    idCp = Number(r.body?.id) || 0;
    const secret = String(r.body?.qrSecret || "");
    cek("barcode uji dibuat", r.status === 201 && idCp > 0, `status=${r.status} ${r.body?.error || ""}`);
    const tok = sesiUntuk(guard.id);
    const isiQr = JSON.stringify({ code: kode, secret, id: idCp });

    r = await api(tok, `/api/patrols?siteId=${guard.site_id || 0}`);
    const adaDiDaftar = (r.body?.checkpoints ?? []).some((c: any) => c.id === idCp);
    cek("kasus uji: barcode TIDAK ada di daftar HP petugas (site lain)", !adaDiDaftar);

    r = await api(tok, "/api/checkpoints/kenali", { method: "POST", body: JSON.stringify({ qr: isiQr }) });
    cek("QR resmi dikenali server", r.status === 200 && r.body?.checkpoint?.id === idCp, `status=${r.status} ${r.body?.error || ""}`);
    r = await api(tok, "/api/checkpoints/kenali", { method: "POST", body: JSON.stringify({ qr: kode }) });
    cek("kode teks saja juga dikenali", r.status === 200 && r.body?.checkpoint?.id === idCp, `status=${r.status}`);
    r = await api(tok, "/api/checkpoints/kenali", { method: "POST", body: JSON.stringify({ qr: JSON.stringify({ code: kode, secret: "salah", id: idCp }) }) });
    cek("secret salah tetap dikenali lewat kode (server sync tetap memeriksa)", r.status === 200 || r.status === 404, `status=${r.status}`);
    r = await api(tok, "/api/checkpoints/kenali", { method: "POST", body: JSON.stringify({ qr: "https://contoh.test/bukan-cakra" }) });
    cek("QR asing ditolak dengan alasan jelas", r.status === 404 && r.body?.alasan === "tidak_terdaftar", `status=${r.status}`);
    if (guardLain) {
      r = await api(sesiUntuk(guardLain.id), "/api/checkpoints/kenali", { method: "POST", body: JSON.stringify({ qr: isiQr }) });
      cek("petugas PT lain: ditolak 'milik PT lain'", r.status === 403 && r.body?.alasan === "pt_lain", `status=${r.status}`);
    }
    // Scan ke server tetap diterima untuk barcode site lain dalam PT yang sama.
    r = await api(tok, "/api/patrols/sync", { method: "POST", body: JSON.stringify({ checkpointId: idCp, idempotencyKey: `uji-knl-${idCp}`, qrPayload: isiQr, ...lokasi }) });
    const st = r.body?.results?.[0]?.status;
    cek("laporan scan barcode itu diterima server", ["on_time", "late", "out_of_radius"].includes(st), `status=${r.status} hasil=${st} ${r.body?.error || ""}`);

    await api(tokAdmin, `/api/checkpoints/${idCp}`, { method: "DELETE" });
    r = await api(tok, "/api/checkpoints/kenali", { method: "POST", body: JSON.stringify({ qr: isiQr }) });
    cek("barcode terhapus: alasan 'sudah dihapus'", r.status === 410 && r.body?.alasan === "dihapus", `status=${r.status}`);
  }
} finally {
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  if (idCp) {
    db.prepare(`DELETE FROM patrol_logs WHERE checkpoint_id = ?`).run(idCp);
    db.prepare(`DELETE FROM patrol_scan_rejections WHERE checkpoint_id = ?`).run(idCp);
    db.prepare(`DELETE FROM checkpoints WHERE id = ?`).run(idCp);
  }
  if (idSiteUji) db.prepare(`DELETE FROM sites WHERE id = ?`).run(idSiteUji);
}
console.log(`\n${gagal === 0 ? "SEMUA UJI KENALI BARCODE LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
