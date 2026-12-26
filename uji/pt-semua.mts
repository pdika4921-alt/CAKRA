/**
 * Uji mode "Semua PT" (companyId=semua).
 *
 * - Akun lintas PT (Super Admin) melihat data seluruh PT sekaligus.
 * - Akun PT (Owner) yang mengirim companyId=semua tetap terkunci ke PT-nya.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-pt-semua";
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
function sesi(u: { id: number; company_id: number; role: string }) {
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, FP, Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role as any });
}
const get = async (tok: string, path: string) => {
  const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}` } });
  let body: any = null;
  try { body = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body };
};

const sa = db.prepare(`SELECT id, company_id, role FROM users WHERE role = 'super_admin' AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
const owner = db.prepare(`SELECT id, company_id, role FROM users WHERE role = 'owner' AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
const ptDenganSite = db.prepare(`SELECT DISTINCT company_id FROM sites WHERE is_active = 1`).all() as Array<{ company_id: number }>;

try {
  cek("data uji tersedia (super admin, owner, >= 2 PT punya site)", Boolean(sa && owner && ptDenganSite.length >= 2));
  if (sa && owner && ptDenganSite.length >= 2) {
    const tSa = sesi(sa);
    const tOw = sesi(owner);
    const ptLain = ptDenganSite.find((p) => p.company_id !== owner.company_id)!.company_id;

    // Pastikan ruang chat bawaan ada untuk tiap PT.
    for (const p of ptDenganSite) await get(tSa, `/api/chat/rooms?companyId=${p.company_id}`);

    let r = await get(tSa, "/api/chat/rooms?companyId=semua");
    const ptRuang = new Set((r.body?.rooms ?? []).map((x: any) => x.company_id));
    cek("Super Admin: chat Semua PT memuat ruang dari >= 2 PT", r.status === 200 && ptRuang.size >= 2, `PT=${[...ptRuang].join(",")}`);

    r = await get(tOw, "/api/chat/rooms?companyId=semua");
    const ptRuangOwner = new Set((r.body?.rooms ?? []).map((x: any) => x.company_id));
    cek("Owner: companyId=semua tetap hanya PT sendiri (chat)", r.status === 200 && ptRuangOwner.size === 1 && ptRuangOwner.has(owner.company_id), `PT=${[...ptRuangOwner].join(",")}`);

    r = await get(tSa, "/api/patrol-plans?companyId=semua");
    const siteSemua = (r.body?.plans ?? []).length;
    const siteTotal = (db.prepare(`SELECT COUNT(*) c FROM sites WHERE is_active = 1`).get() as any).c;
    cek("Super Admin: Kendali Patroli Semua PT memuat semua site aktif", r.status === 200 && siteSemua === siteTotal, `${siteSemua}/${siteTotal}`);

    r = await get(tOw, `/api/patrol-plans?companyId=semua`);
    const siteOwner = (db.prepare(`SELECT COUNT(*) c FROM sites WHERE is_active = 1 AND company_id = ?`).get(owner.company_id) as any).c;
    cek("Owner: Kendali Patroli companyId=semua tetap PT sendiri", r.status === 200 && (r.body?.plans ?? []).length === siteOwner, `${(r.body?.plans ?? []).length}/${siteOwner}`);

    const satu = await get(tSa, `/api/dashboard/overview?companyId=${owner.company_id}`);
    const lain = await get(tSa, `/api/dashboard/overview?companyId=${ptLain}`);
    const semua = await get(tSa, "/api/dashboard/overview?companyId=semua");
    const n = (x: any) => Number(x.body?.kpis?.guardCount ?? -1);
    cek("Super Admin: Statistik Semua PT >= jumlah dua PT", semua.status === 200 && n(semua) >= n(satu) + n(lain), `${n(semua)} >= ${n(satu)}+${n(lain)}`);
    r = await get(tOw, "/api/dashboard/overview?companyId=semua");
    cek("Owner: Statistik companyId=semua sama dengan PT sendiri", r.status === 200 && n(r) === n(satu), `${n(r)} vs ${n(satu)}`);

    const q = "dateFrom=2026-01-01&dateTo=2026-12-31&fromUtc=2026-01-01+00:00:00&toUtc=2026-12-31+23:59:59";
    r = await get(tSa, `/api/reports/period?companyId=semua&${q}`);
    cek("Super Admin: laporan Semua PT berlabel 'Semua PT'", r.status === 200 && r.body?.company?.name === "Semua PT", `${r.status} ${r.body?.company?.name ?? r.body?.error ?? ""}`);

    for (const path of ["/api/attendance", "/api/incidents", "/api/shifts", "/api/patrols", "/api/team/active", "/api/team/insights", "/api/team/heatmap"]) {
      r = await get(tSa, `${path}?companyId=semua`);
      cek(`Super Admin: ${path}?companyId=semua tidak galat`, r.status === 200, `status=${r.status} ${r.body?.error ?? ""}`);
    }
  }
} finally {
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
}
console.log(`\n${gagal === 0 ? "SEMUA UJI PT SEMUA LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
