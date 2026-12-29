/**
 * Uji Log Aktivitas Patroli (web) + scan yang tidak boleh hilang diam-diam.
 * - scan ke checkpoint PT lain -> hasil "checkpoint_tidak_ditemukan" (dulu results kosong = dianggap sukses)
 * - scan ditolak (QR salah) tercatat di patrol_scan_rejections & tampil di /api/patrols/log
 * - scan sah tercatat dengan 3 foto; /api/patrols/log memuat photo_urls
 * - Super Admin bisa melihat "Semua PT" (companyId=semua)
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-log-patroli";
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
const sqlNow = (geserMs = 0) => new Date(Date.now() + geserMs).toISOString().replace("T", " ").slice(0, 19);
const rentang = `fromUtc=${encodeURIComponent(sqlNow(-3600_000))}&toUtc=${encodeURIComponent(sqlNow(3600_000))}`;

const admin = db.prepare(`SELECT id, company_id FROM users WHERE role IN ('company_admin','owner') AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
const site = admin ? (db.prepare(`SELECT id FROM sites WHERE company_id = ? ORDER BY id LIMIT 1`).get(admin.company_id) as any) : null;
const guard = admin ? (db.prepare(`SELECT id, site_id FROM users WHERE company_id = ? AND role = 'guard' AND is_active = 1 ORDER BY id LIMIT 1`).get(admin.company_id) as any) : null;
const siteLain = admin ? (db.prepare(`SELECT id, company_id FROM sites WHERE company_id <> ? ORDER BY id LIMIT 1`).get(admin.company_id) as any) : null;
const sa = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
const kode = `UJILOG-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
const cpIds: number[] = [];
const kunci: string[] = [];
const fotoUji = ["/uploads/uji-log-1.jpg", "/uploads/uji-log-2.jpg", "/uploads/uji-log-3.jpg"];
try {
  cek("data uji tersedia", Boolean(admin && site && guard));
  if (admin && site && guard) {
    db.prepare(`UPDATE users SET site_id = ? WHERE id = ?`).run(site.id, guard.id);
    const tokA = sesiUntuk(admin.id);
    let r = await api(tokA, "/api/checkpoints", { method: "POST", body: JSON.stringify({ siteId: site.id, code: kode, name: "Uji log", ...lokasi }) });
    const idCp = Number(r.body?.id) || 0;
    if (idCp) cpIds.push(idCp);
    cek("checkpoint uji dibuat", idCp > 0, `status=${r.status} ${r.body?.error || ""}`);
    const tokG = sesiUntuk(guard.id);

    // QR salah -> ditolak & dicatat
    const k1 = `uji-log-salah-${Date.now()}`; kunci.push(k1);
    r = await api(tokG, "/api/patrols/sync", { method: "POST", body: JSON.stringify({ checkpointId: idCp, idempotencyKey: k1, qrPayload: "SALAH", ...lokasi, photoUrls: fotoUji }) });
    cek("QR salah ditolak qr_invalid", r.body?.results?.[0]?.status === "qr_invalid", JSON.stringify(r.body));
    const rej = db.prepare(`SELECT * FROM patrol_scan_rejections WHERE idempotency_key = ?`).get(k1) as any;
    cek("penolakan tercatat di patrol_scan_rejections", rej?.reason === "qr_invalid" && JSON.parse(rej.photo_urls || "[]").length === 3);

    // Scan sah dengan 3 foto
    const k2 = `uji-log-sah-${Date.now()}`; kunci.push(k2);
    db.prepare(`DELETE FROM patrol_logs WHERE checkpoint_id = ?`).run(idCp);
    r = await api(tokG, "/api/patrols/sync", { method: "POST", body: JSON.stringify({ checkpointId: idCp, idempotencyKey: k2, qrPayload: kode, ...lokasi, photoUrls: fotoUji, notes: "Aman. uji" }) });
    const st = r.body?.results?.[0]?.status;
    cek("scan sah tersimpan", ["on_time", "late", "out_of_radius"].includes(st), JSON.stringify(r.body));

    r = await api(tokA, `/api/patrols/log?${rentang}`);
    const log = (r.body?.logs ?? []).find((l: any) => l.idempotency_key === k2);
    cek("/api/patrols/log memuat scan sah + 3 foto", r.status === 200 && JSON.parse(log?.photo_urls || "[]").length === 3, `status=${r.status}`);
    cek("/api/patrols/log memuat scan ditolak", (r.body?.ditolak ?? []).some((d: any) => d.reason === "qr_invalid" && d.checkpoint_id === idCp));
    r = await api(tokA, `/api/patrols/log`);
    cek("rentang wajib (400 tanpa fromUtc)", r.status === 400);

    // Checkpoint PT lain (guard bukan di site itu) -> hasil eksplisit, bukan kosong
    if (siteLain) {
      const cpLain = db.prepare(
        `INSERT INTO checkpoints (company_id, site_id, code, name, qr_secret, lat, lng, location_source, radius_m, sequence_order)
         VALUES (?, ?, ?, 'Uji lain', ?, -6.2, 106.8, 'device_gps', 50, 1)`,
      ).run(siteLain.company_id, siteLain.id, `${kode}L`, `SEC-${kode}L`).lastInsertRowid as number;
      cpIds.push(Number(cpLain));
      const k3 = `uji-log-lain-${Date.now()}`; kunci.push(k3);
      r = await api(tokG, "/api/patrols/sync", { method: "POST", body: JSON.stringify({ checkpointId: cpLain, idempotencyKey: k3, qrPayload: `${kode}L`, ...lokasi }) });
      cek("checkpoint PT lain -> checkpoint_tidak_ditemukan (bukan hasil kosong)", r.body?.results?.[0]?.status === "checkpoint_tidak_ditemukan", JSON.stringify(r.body));
      cek("tidak tersimpan di patrol_logs", !db.prepare(`SELECT 1 FROM patrol_logs WHERE idempotency_key = ?`).get(k3));

      if (sa) {
        r = await api(sesiUntuk(sa.id), `/api/patrols/log?companyId=semua&${rentang}`);
        cek("Super Admin: Semua PT memuat log PT uji", r.status === 200 && (r.body?.logs ?? []).some((l: any) => l.idempotency_key === k2), `status=${r.status}`);
      }
    }
    r = await api(tokG, "/api/patrols/sync", { method: "POST", body: JSON.stringify({ idempotencyKey: "x" }) });
    cek("item tanpa checkpointId -> data_tidak_lengkap", r.body?.results?.[0]?.status === "data_tidak_lengkap", JSON.stringify(r.body));
    db.prepare(`UPDATE users SET site_id = ? WHERE id = ?`).run(guard.site_id, guard.id);
  }
} finally {
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  for (const k of kunci) {
    db.prepare(`DELETE FROM patrol_logs WHERE idempotency_key = ?`).run(k);
    db.prepare(`DELETE FROM patrol_scan_rejections WHERE idempotency_key = ?`).run(k);
  }
  db.prepare(`DELETE FROM patrol_scan_rejections WHERE idempotency_key = 'x'`).run();
  for (const id of cpIds) {
    db.prepare(`DELETE FROM patrol_logs WHERE checkpoint_id = ?`).run(id);
    db.prepare(`DELETE FROM patrol_scan_rejections WHERE checkpoint_id = ?`).run(id);
    db.prepare(`DELETE FROM checkpoints WHERE id = ?`).run(id);
  }
}
console.log(`\n${gagal === 0 ? "SEMUA UJI LOG PATROLI LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
