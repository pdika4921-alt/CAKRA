/** Kendali Patroli: saringan "Semua site" & "Semua PT" (gabungan ronde). */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-kendali-semua";
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)").run(sid, u.id, FP, Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}
const get = async (tok: string, path: string) => {
  const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}` } });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const sa = db.prepare(`SELECT id FROM users WHERE role='super_admin' AND is_active=1 ORDER BY id LIMIT 1`).get() as any;
const admin = db.prepare(`SELECT id, company_id FROM users WHERE role IN ('company_admin','owner') AND is_active=1 ORDER BY id LIMIT 1`).get() as any;
try {
  if (sa) {
    const tok = sesiUntuk(sa.id);
    let r = await get(tok, "/api/patrol-rounds?siteId=semua&companyId=semua");
    const jumlahSite = (db.prepare(`SELECT COUNT(*) n FROM sites WHERE is_active=1`).get() as any).n;
    cek("Super Admin: semua PT & semua site", r.status === 200 && r.body?.site === null && Array.isArray(r.body?.rounds) && r.body?.siteCount === jumlahSite,
      `status=${r.status} siteCount=${r.body?.siteCount} harap=${jumlahSite}`);
    cek("  riwayat 7 hari tetap ada", r.body?.history?.length === 7);
    cek("  setiap ronde membawa nama site", (r.body?.rounds ?? []).every((x: any) => typeof x.siteName === "string"));
  }
  if (admin) {
    const tok = sesiUntuk(admin.id);
    const r = await get(tok, "/api/patrol-rounds?companyId=semua");
    const jumlah = (db.prepare(`SELECT COUNT(*) n FROM sites WHERE is_active=1 AND company_id=?`).get(admin.company_id) as any).n;
    cek("Admin PT: semua site hanya di PT-nya (companyId=semua diabaikan)", r.status === 200 && r.body?.siteCount === jumlah,
      `status=${r.status} siteCount=${r.body?.siteCount} harap=${jumlah}`);
    const site = db.prepare(`SELECT id FROM sites WHERE company_id=? AND is_active=1 LIMIT 1`).get(admin.company_id) as any;
    if (site) {
      const r2 = await get(tok, `/api/patrol-rounds?siteId=${site.id}`);
      cek("satu site tetap jalan", r2.status === 200 && r2.body?.site?.id === site.id, `status=${r2.status}`);
    }
  }
} finally {
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
}
console.log(`\n${gagal === 0 ? "SEMUA UJI KENDALI SEMUA LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
