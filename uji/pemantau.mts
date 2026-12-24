/**
 * Uji peran PEMANTAU: memantau SEMUA PT & area, tetapi HANYA melihat.
 *
 *  - Melihat: daftar PT & site semua PT, peta live semua PT, SOS, absensi,
 *    patroli, insiden, jadwal di PT mana pun.
 *  - Tidak bisa mengubah apa pun, di PT sendiri maupun PT lain.
 *  - Hanya Super Admin yang bisa menjadikan akun sebagai Pemantau.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-pemantau";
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

const EMAIL = "uji-pemantau@contoh.test";
db.prepare(`DELETE FROM users WHERE email = ?`).run(EMAIL);
const siteLain = db.prepare(`SELECT id, company_id FROM sites WHERE company_id <> 1 ORDER BY id LIMIT 1`).get() as any;
const ptLain = siteLain ? { id: Number(siteLain.company_id) } : null;
const sa = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' ORDER BY id LIMIT 1`).get() as any;
const adminPt = db.prepare(`SELECT id FROM users WHERE company_id = 1 AND role = 'company_admin' AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;

let idPemantau = 0;
try {
  console.log("--- Database menerima peran pemantau ---");
  try {
    idPemantau = Number(
      db.prepare(
        `INSERT INTO users (company_id, nik, full_name, email, password_hash, role, approval_status)
         VALUES (1, 'UJIPMT01', 'Uji Pemantau', ?, 'x', 'pemantau', 'approved')`,
      ).run(EMAIL).lastInsertRowid,
    );
    cek("akun berperan pemantau bisa disimpan", idPemantau > 0);
  } catch (e) {
    cek("akun berperan pemantau bisa disimpan", false, String(e));
  }

  cek("data uji tersedia (site di PT lain)", Boolean(sa && ptLain && siteLain));
  if (idPemantau && sa && ptLain && siteLain) {
    const tok = sesiUntuk(idPemantau);

    console.log("--- Melihat semua PT & area ---");
    let r = await api(tok, "/api/auth/me");
    const jumlahPt = (db.prepare(`SELECT COUNT(*) AS n FROM companies`).get() as any).n;
    cek("daftar PT berisi SEMUA PT", (r.body?.companies ?? []).length === Number(jumlahPt), `${r.body?.companies?.length}/${jumlahPt}`);
    cek("daftar site memuat site PT lain", (r.body?.sites ?? []).some((s: any) => Number(s.id) === Number(siteLain.id)));
    const izin = r.body?.user?.permissions ?? {};
    cek("izin melihat monitoring aktif", izin["monitoring.view"] === true);
    const izinUbah = ["users.manage", "settings.manage", "patrols.manage", "shifts.manage", "sos.trigger", "sos.respond",
      "attendance.approve", "incidents.manage", "payroll.manage", "kasbon.approve", "chat.moderate", "chat.manage_rooms", "rbac.manage"];
    const bocor = izinUbah.filter((k) => izin[k] === true);
    cek("TIDAK punya satu pun izin mengubah", bocor.length === 0, bocor.join(","));

    r = await api(tok, "/api/monitoring/live?companyId=semua");
    cek("peta live SEMUA PT bisa dibuka", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
    r = await api(tok, `/api/monitoring/live?companyId=${ptLain.id}`);
    cek("peta live PT lain bisa dibuka", r.status === 200, `status=${r.status}`);
    r = await api(tok, `/api/sos/alerts?companyId=${ptLain.id}`);
    cek("daftar SOS PT lain bisa dibuka", r.status === 200, `status=${r.status}`);

    console.log("--- Tidak bisa mengubah apa pun ---");
    const lokasi = { lat: -6.2, lng: 106.8, accuracyM: 8 };
    const tulis: Array<[string, string, string, any]> = [
      ["buat barcode di PT lain", "POST", "/api/checkpoints", { companyId: ptLain.id, siteId: siteLain.id, code: "UJIPMT", name: "x", ...lokasi }],
      ["ubah mode jadwal site", "PUT", "/api/shifts/mode-site", { companyId: ptLain.id, siteId: siteLain.id, mode: "TERJADWAL" }],
      ["picu SOS", "POST", "/api/sos/trigger", { siteId: siteLain.id, ...lokasi }],
      ["ubah pengaturan", "PUT", "/api/settings/values", { key: "absen.izinkan_offline", scope: "company", companyId: ptLain.id, value: false }],
      ["buat pengguna", "POST", "/api/admin/users", { companyId: ptLain.id, nik: "1", fullName: "x", email: "x@x.x", role: "guard", password: "12345678" }],
    ];
    for (const [nama, method, path, body] of tulis) {
      const h = await api(tok, path, { method, body: JSON.stringify(body) });
      cek(`Pemantau DITOLAK: ${nama}`, h.status === 403, `status=${h.status}`);
    }
    const cpBocor = db.prepare(`SELECT COUNT(*) AS n FROM checkpoints WHERE code = 'UJIPMT'`).get() as any;
    cek("  tidak ada data yang terlanjur tertulis", Number(cpBocor.n) === 0);

    console.log("--- Chat semua anggota & atensi seperti Danru (PT lain) ---");
    let rr = await api(tok, `/api/chat/rooms?companyId=${ptLain.id}`);
    const ruang = (rr.body?.rooms ?? []).find((x: any) => x.site_id === null) ?? rr.body?.rooms?.[0];
    cek("daftar ruang chat PT lain bisa dibuka", rr.status === 200 && Boolean(ruang), `status=${rr.status}`);
    if (ruang) {
      rr = await api(tok, `/api/chat/rooms/${ruang.id}/messages?companyId=${ptLain.id}`, {
        method: "POST",
        body: JSON.stringify({ body: "UJI-PEMANTAU-CHAT" }),
      });
      cek("Pemantau BISA kirim chat ke anggota PT lain", rr.status === 200 || rr.status === 201, `status=${rr.status} ${rr.body?.error || ""}`);
    }
    rr = await api(tok, `/api/chat/attentions?companyId=${ptLain.id}`, {
      method: "POST",
      body: JSON.stringify({ body: "UJI-PEMANTAU-ATENSI", duration: "shift", siteId: siteLain.id }),
    });
    cek("Pemantau BISA kirim atensi ke site PT lain", rr.status === 200 || rr.status === 201, `status=${rr.status} ${rr.body?.error || ""}`);
    const atensi = db.prepare(`SELECT company_id, site_id FROM chat_attentions WHERE body = 'UJI-PEMANTAU-ATENSI' ORDER BY id DESC LIMIT 1`).get() as any;
    cek("  atensi tercatat di PT & site tujuan", Number(atensi?.company_id) === ptLain.id && Number(atensi?.site_id) === Number(siteLain.id));
    rr = await api(tok, `/api/chat/attentions?companyId=${ptLain.id}`);
    cek("  panel atensi menandai Pemantau sebagai pengirim", rr.status === 200 && rr.body?.canSend === true, `canSend=${rr.body?.canSend}`);
  }

  console.log("--- Siapa yang boleh menjadikan Pemantau ---");
  if (sa) {
    db.prepare(`DELETE FROM users WHERE email = 'uji-pemantau-2@contoh.test'`).run();
    const r = await api(sesiUntuk(sa.id), "/api/admin/users?companyId=1", {
      method: "POST",
      body: JSON.stringify({ companyId: 1, nik: "UJIPMT02", fullName: "Uji Pemantau 2", email: "uji-pemantau-2@contoh.test", role: "pemantau", password: "rahasia123" }),
    });
    cek("Super Admin BOLEH membuat akun Pemantau", r.status === 201 || r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
    db.prepare(`DELETE FROM users WHERE email = 'uji-pemantau-2@contoh.test'`).run();
  }
  if (adminPt) {
    const r = await api(sesiUntuk(adminPt.id), "/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ nik: "UJIPMT03", fullName: "Uji Pemantau 3", email: "uji-pemantau-3@contoh.test", role: "pemantau", password: "rahasia123" }),
    });
    cek("Admin PT TIDAK boleh membuat akun Pemantau", r.status === 403 || r.status === 400, `status=${r.status}`);
    db.prepare(`DELETE FROM users WHERE email = 'uji-pemantau-3@contoh.test'`).run();
    if (idPemantau) {
      const r2 = await api(sesiUntuk(adminPt.id), `/api/admin/users/${idPemantau}`, {
        method: "PATCH",
        body: JSON.stringify({ nik: "UJIPMT01", fullName: "Uji Pemantau", email: EMAIL, role: "guard" }),
      });
      cek("Admin PT TIDAK boleh mengubah akun Pemantau", r2.status === 403, `status=${r2.status}`);
    }
  }
} finally {
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  try {
    const ids = (db.prepare(`SELECT id FROM chat_attentions WHERE body = 'UJI-PEMANTAU-ATENSI'`).all() as any[]).map((x) => x.id);
    for (const id of ids) {
      db.prepare(`DELETE FROM app_notifications WHERE kind = 'chat_attention' AND ref_id = ?`).run(id);
      try { db.prepare(`DELETE FROM chat_attention_acks WHERE attention_id = ?`).run(id); } catch { /* tabel opsional */ }
      db.prepare(`DELETE FROM chat_attentions WHERE id = ?`).run(id);
    }
    db.prepare(`DELETE FROM chat_messages WHERE body LIKE '%UJI-PEMANTAU-%'`).run();
  } catch (e) { console.log("bersih chat:", String(e)); }
  if (idPemantau) db.prepare(`DELETE FROM users WHERE id = ?`).run(idPemantau);
}
console.log(`\n${gagal === 0 ? "SEMUA UJI PEMANTAU LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
