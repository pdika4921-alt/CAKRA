/**
 * Uji "Buat Barcode" checkpoint: barcode harus tercatat di PT pemilik site.
 *
 * Dulu dialog hanya memilih site (Super Admin melihat site semua PT), tetapi
 * server selalu menyimpan barcode ke PT akun pembuat. Barcode untuk site PT
 * lain jadi tercatat di PT yang salah dan tidak terlihat petugas site itu.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-barcode-pt";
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
const kodeUji = () => `UJIBC-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

const sa = db.prepare(`SELECT id, company_id FROM users WHERE role = 'super_admin' ORDER BY id LIMIT 1`).get() as any;
const siteLain = sa
  ? (db.prepare(`SELECT id, company_id FROM sites WHERE company_id <> ? ORDER BY id LIMIT 1`).get(sa.company_id) as any)
  : null;
const siteSendiri = sa
  ? (db.prepare(`SELECT id FROM sites WHERE company_id = ? ORDER BY id LIMIT 1`).get(sa.company_id) as any)
  : null;
const adminPt = sa
  ? (db.prepare(`SELECT id, company_id FROM users WHERE company_id = ? AND role IN ('company_admin','owner') AND is_active = 1 ORDER BY id LIMIT 1`).get(sa.company_id) as any)
  : null;
const dibuat: string[] = [];

if (!sa || !siteLain || !siteSendiri) {
  cek("data uji tersedia (Super Admin + site di PT lain)", false);
} else {
  const tokSa = sesiUntuk(sa.id);

  let kode = kodeUji();
  let r = await api(tokSa, "/api/checkpoints", {
    method: "POST",
    body: JSON.stringify({ companyId: siteLain.company_id, siteId: siteLain.id, code: kode, name: "Uji barcode PT lain", ...lokasi }),
  });
  dibuat.push(kode);
  cek("Super Admin membuat barcode untuk site PT lain (PT dipilih)", r.status === 201 || r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
  let row = db.prepare(`SELECT company_id, site_id FROM checkpoints WHERE code = ?`).get(kode) as any;
  cek("  barcode tercatat di PT pemilik site", Number(row?.company_id) === Number(siteLain.company_id), JSON.stringify(row));

  kode = kodeUji();
  r = await api(tokSa, "/api/checkpoints", {
    method: "POST",
    body: JSON.stringify({ siteId: siteLain.id, code: kode, name: "Uji barcode tanpa PT", ...lokasi }),
  });
  dibuat.push(kode);
  row = db.prepare(`SELECT company_id FROM checkpoints WHERE code = ?`).get(kode) as any;
  cek("tanpa PT dipilih: PT diambil dari site (bukan PT akun Super Admin)",
    !row || Number(row.company_id) === Number(siteLain.company_id), JSON.stringify(row));

  kode = kodeUji();
  r = await api(tokSa, "/api/checkpoints", {
    method: "POST",
    body: JSON.stringify({ companyId: sa.company_id, siteId: siteLain.id, code: kode, name: "Uji PT-site tidak cocok", ...lokasi }),
  });
  dibuat.push(kode);
  cek("PT dan site yang tidak cocok DITOLAK", r.status === 400, `status=${r.status}`);

  if (adminPt) {
    kode = kodeUji();
    r = await api(sesiUntuk(adminPt.id), "/api/checkpoints", {
      method: "POST",
      body: JSON.stringify({ siteId: siteLain.id, code: kode, name: "Uji admin ke PT lain", ...lokasi }),
    });
    dibuat.push(kode);
    cek("admin PT TIDAK bisa membuat barcode di site PT lain", r.status === 400 || r.status === 403, `status=${r.status}`);
    kode = kodeUji();
    r = await api(sesiUntuk(adminPt.id), "/api/checkpoints", {
      method: "POST",
      body: JSON.stringify({ siteId: siteSendiri.id, code: kode, name: "Uji admin site sendiri", ...lokasi }),
    });
    dibuat.push(kode);
    cek("admin PT tetap bisa membuat barcode di site PT-nya", r.status === 201 || r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
  }
}

for (const kode of dibuat) db.prepare(`DELETE FROM checkpoints WHERE code = ?`).run(kode);
db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
console.log(`\n${gagal === 0 ? "SEMUA UJI BARCODE PT/SITE LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
