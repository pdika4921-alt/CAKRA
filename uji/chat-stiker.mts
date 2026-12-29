/**
 * Uji stiker & GIF di chat interaktif.
 * - stiker bawaan diterima; stiker tak dikenal & URL luar ditolak
 * - GIF bisa diunggah dan tetap .gif (tidak dikonversi)
 * - moderasi menghapus lampiran
 * - berkas stiker untuk setiap id tersedia di public/stiker
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import fs from "fs";
import { signSessionToken } from "../server/auth.ts";
import { STIKER } from "../src/lib/stiker.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-chat-stiker";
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
const api = async (tok: string, path: string, opt: any = {}) => {
  const json = !(opt.body instanceof FormData);
  const r = await fetch(BASE + path, { ...opt, headers: { ...(json ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${tok}` } });
  let body: any = null;
  try { body = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body };
};

for (const s of STIKER) cek(`berkas stiker ${s.id} ada`, fs.existsSync(`public/stiker/${s.id}.svg`));
const server = fs.readFileSync("server/index.ts", "utf8");
for (const s of STIKER) cek(`server mengenal stiker ${s.id}`, server.includes(`"${s.id}"`));

const admin = db.prepare(`SELECT id, company_id FROM users WHERE role IN ('company_admin','owner') AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
const pesanUji: number[] = [];
const berkasUji: string[] = [];
let ruangUji = 0;
try {
  cek("data uji tersedia", Boolean(admin));
  if (admin) {
    ruangUji = Number(db.prepare(`INSERT INTO chat_rooms (company_id, room_type, name) VALUES (?, 'site_group', 'Uji Stiker')`).run(admin.company_id).lastInsertRowid);
    const tok = sesiUntuk(admin.id);
    const kirim = (isi: any) => api(tok, `/api/chat/rooms/${ruangUji}/messages`, { method: "POST", body: JSON.stringify(isi) });

    let r = await kirim({ body: "", messageType: "photo", attachmentUrl: "/stiker/siap.svg" });
    if (r.body?.id) pesanUji.push(r.body.id);
    cek("stiker bawaan diterima", r.status === 201 && r.body?.attachment_url === "/stiker/siap.svg", `status=${r.status} ${r.body?.error || ""}`);
    r = await kirim({ body: "", attachmentUrl: "/stiker/palsu.svg" });
    cek("stiker tak dikenal ditolak", r.status === 400, `status=${r.status}`);
    r = await kirim({ body: "", attachmentUrl: "https://contoh.com/a.gif" });
    cek("URL luar ditolak", r.status === 400, `status=${r.status}`);
    r = await kirim({ body: "", attachmentUrl: "/uploads/../data/patroli.db" });
    cek("jalur aneh ditolak", r.status === 400, `status=${r.status}`);

    // GIF 1x1 asli
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
    const fd = new FormData();
    fd.append("photos", new Blob([gif], { type: "image/gif" }), "lucu.gif");
    r = await api(tok, "/api/uploads", { method: "POST", body: fd });
    const urlGif = r.body?.urls?.[0] as string | undefined;
    if (urlGif) berkasUji.push(urlGif);
    cek("GIF bisa diunggah & tetap .gif", r.status === 201 && /\.gif$/.test(urlGif || ""), `status=${r.status} ${r.body?.error || ""}`);
    const fd2 = new FormData();
    fd2.append("photos", new Blob([gif], { type: "image/gif" }), "nyamar.jpg");
    r = await api(tok, "/api/uploads", { method: "POST", body: fd2 });
    cek("GIF berekstensi .jpg ditolak", r.status >= 400, `status=${r.status}`);
    if (urlGif) {
      r = await kirim({ body: "", messageType: "photo", attachmentUrl: urlGif });
      if (r.body?.id) pesanUji.push(r.body.id);
      cek("pesan GIF terkirim", r.status === 201, `status=${r.status}`);
      const id = r.body?.id;
      r = await api(tok, `/api/chat/messages/${id}/moderate`, { method: "PATCH" });
      const baris = db.prepare(`SELECT attachment_url, is_moderated FROM chat_messages WHERE id = ?`).get(id) as any;
      cek("moderasi menghapus lampiran", r.status === 200 && baris?.is_moderated === 1 && baris?.attachment_url === null, `status=${r.status}`);
    }
  }
} finally {
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  if (ruangUji) {
    db.prepare(`DELETE FROM chat_messages WHERE room_id = ?`).run(ruangUji);
    db.prepare(`DELETE FROM chat_rooms WHERE id = ?`).run(ruangUji);
  }
  for (const u of berkasUji) {
    try { fs.unlinkSync(`uploads/${u.split("/").pop()}`); } catch { /* sudah tidak ada */ }
  }
}
console.log(`\n${gagal === 0 ? "SEMUA UJI CHAT STIKER LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
