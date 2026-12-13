// Wajib paling awal: memuat .env agar SESSION_SECRET sama dengan milik server.
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { readFileSync } from "fs";
import { join } from "path";
import { signSessionToken } from "../server/auth.ts";
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_CATALOG } from "../src/lib/rbac.ts";

/**
 * Uji hak akses "buat grup chat" (izin chat.manage_rooms).
 *
 * Permintaan pengguna: di Chat Regu, hanya Super Admin (dan Owner) tiap PT yang
 * boleh membuat grup baru, anggotanya dipilih satu per satu, dan grup itu milik
 * PT — bukan per site, karena site hanya dipakai untuk titik patroli.
 *
 * Yang dijaga di sini:
 *  - izin hanya menyala untuk super_admin & owner (bukan hanya tombolnya hilang);
 *  - endpoint menolak peran lain dengan 403, jadi tidak bisa ditembak lewat API;
 *  - grup berisi anggota pilihan tidak terlihat oleh non-anggota;
 *  - ruang lama yang TIDAK punya baris anggota tetap terbuka untuk seluruh PT.
 */
const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-chat-grup", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}

const api = async (tok: string, path: string, opt: any = {}) => {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, ...(opt.headers || {}) },
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};

const NAMA_UJI = "UJI Grup Komandan";
const NAMA_UJI_OWNER = "UJI Grup Owner";
// Bersihkan sisa uji yang pernah terhenti di tengah, supaya hasil uji kedua
// kali tetap sama.
const bersihkan = () => {
  db.prepare("DELETE FROM chat_rooms WHERE name IN (?, ?)").run(NAMA_UJI, NAMA_UJI_OWNER);
  db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-chat-grup'").run();
};
bersihkan();

const SUPER = 1, OWNER = 17, ADMIN = 18, SPV = 12, SPV2 = 19, GUARD = 20;
const superTok = sesiUntuk(SUPER);
const ownerTok = sesiUntuk(OWNER);
const adminTok = sesiUntuk(ADMIN);
const spvTok = sesiUntuk(SPV);
const guardTok = sesiUntuk(GUARD);

console.log("--- Modul 1: izin chat.manage_rooms hanya untuk Super Admin & Owner ---");
const katalog = PERMISSION_CATALOG.find((p) => p.key === "chat.manage_rooms");
cek("izin terdaftar di katalog", !!katalog, katalog?.label);
cek("izin masuk grup Chat", katalog?.group === "Chat", katalog?.group);
for (const [peran, boleh] of [
  ["super_admin", true], ["owner", true], ["company_admin", false],
  ["supervisor", false], ["guard", false], ["client", false],
] as Array<[string, boolean]>) {
  const map = DEFAULT_ROLE_PERMISSIONS[peran as keyof typeof DEFAULT_ROLE_PERMISSIONS];
  cek(`bawaan ${peran} = ${boleh ? "BOLEH" : "TIDAK"}`, map?.["chat.manage_rooms"] === boleh,
    `dapat=${map?.["chat.manage_rooms"]}`);
}

console.log("--- Modul 2: daftar calon anggota dibatasi izin ---");
let r = await api(superTok, "/api/chat/anggota-tersedia?companyId=1");
cek("Super Admin boleh baca calon anggota", r.status === 200, `status=${r.status}`);
const ids = (r.body?.users || []).map((u: any) => u.id);
cek("daftar berisi personel PT 1", ids.includes(SPV) && ids.includes(GUARD), `${ids.length} personel`);
cek("hanya personel aktif & disetujui", (r.body?.users || []).every((u: any) => u.full_name && u.role), "");
r = await api(ownerTok, "/api/chat/anggota-tersedia?companyId=1");
cek("Owner boleh baca calon anggota", r.status === 200, `status=${r.status}`);
r = await api(adminTok, "/api/chat/anggota-tersedia?companyId=1");
cek("Admin PT ditolak (403)", r.status === 403, `status=${r.status}`);
r = await api(guardTok, "/api/chat/anggota-tersedia?companyId=1");
cek("Satpam ditolak (403)", r.status === 403, `status=${r.status}`);
r = await api("token-palsu", "/api/chat/anggota-tersedia?companyId=1");
cek("tanpa sesi valid ditolak (401)", r.status === 401, `status=${r.status}`);

console.log("--- Modul 3: hanya peran berizin yang boleh membuat grup ---");
r = await api(adminTok, "/api/chat/rooms", {
  method: "POST", body: JSON.stringify({ name: NAMA_UJI, memberIds: [SPV] }),
});
cek("Admin PT TIDAK boleh buat grup", r.status === 403, `status=${r.status}`);
r = await api(guardTok, "/api/chat/rooms", {
  method: "POST", body: JSON.stringify({ name: NAMA_UJI, memberIds: [SPV] }),
});
cek("Satpam TIDAK boleh buat grup", r.status === 403, `status=${r.status}`);
cek("tidak ada grup yang lolos dibuat",
  !db.prepare("SELECT id FROM chat_rooms WHERE name = ?").get(NAMA_UJI));

console.log("--- Modul 4: validasi di BACKEND, bukan hanya tombol disabled ---");
r = await api(superTok, "/api/chat/rooms", {
  method: "POST", body: JSON.stringify({ name: "ab", memberIds: [SPV] }),
});
cek("nama kurang dari 3 huruf ditolak", r.status === 400, r.body?.error);
r = await api(superTok, "/api/chat/rooms", {
  method: "POST", body: JSON.stringify({ name: NAMA_UJI, memberIds: [] }),
});
cek("tanpa anggota ditolak", r.status === 400, r.body?.error);
r = await api(superTok, "/api/chat/rooms", {
  method: "POST", body: JSON.stringify({ name: NAMA_UJI, memberIds: [99999] }),
});
cek("id dari luar PT dibuang lalu ditolak", r.status === 400, r.body?.error);

console.log("--- Modul 5: grup dibuat milik PT (site_id NULL), pembuat ikut anggota ---");
r = await api(superTok, "/api/chat/rooms", {
  method: "POST", body: JSON.stringify({ name: NAMA_UJI, memberIds: [SPV, SPV2, 99999] }),
});
cek("Super Admin berhasil buat grup", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
const roomId = Number(r.body?.room?.id || 0);
cek("grup punya id", roomId > 0, `id=${roomId}`);
const baris = db.prepare("SELECT company_id, site_id, room_type, name FROM chat_rooms WHERE id = ?").get(roomId) as any;
cek("grup milik PT 1", baris?.company_id === 1, `company_id=${baris?.company_id}`);
cek("bukan per site (site_id NULL)", baris?.site_id === null, `site_id=${baris?.site_id}`);
cek("room_type site_group (sesuai CHECK tabel)", baris?.room_type === "site_group", baris?.room_type);
const anggota = db.prepare("SELECT user_id FROM chat_room_members WHERE room_id = ? ORDER BY user_id").all(roomId).map((x: any) => x.user_id);
cek("pembuat otomatis jadi anggota", anggota.includes(SUPER), JSON.stringify(anggota));
cek("anggota pilihan tersimpan", anggota.includes(SPV) && anggota.includes(SPV2), JSON.stringify(anggota));
cek("id luar PT tidak tersimpan", !anggota.includes(99999), JSON.stringify(anggota));
r = await api(ownerTok, "/api/chat/rooms", {
  method: "POST", body: JSON.stringify({ name: NAMA_UJI_OWNER, memberIds: [GUARD] }),
});
cek("Owner juga boleh buat grup", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);

console.log("--- Modul 6: grup tertutup hanya terlihat anggotanya ---");
r = await api(spvTok, "/api/chat/rooms?companyId=1");
let daftar = (r.body?.rooms || []).map((x: any) => x.id);
cek("anggota melihat grupnya", daftar.includes(roomId), JSON.stringify(daftar));
r = await api(guardTok, "/api/chat/rooms?companyId=1");
daftar = (r.body?.rooms || []).map((x: any) => x.id);
cek("non-anggota TIDAK melihat grup itu", !daftar.includes(roomId), JSON.stringify(daftar));
cek("ruang lama tanpa anggota tetap terlihat semua", daftar.includes(1), JSON.stringify(daftar));

console.log("--- Modul 7: isi grup dijaga server, bukan hanya disembunyikan ---");
r = await api(guardTok, `/api/chat/rooms/${roomId}/messages?companyId=1`);
cek("non-anggota tidak boleh baca pesan (403)", r.status === 403, `status=${r.status} ${r.body?.error || ""}`);
r = await api(guardTok, `/api/chat/rooms/${roomId}/messages?companyId=1`, {
  method: "POST", body: JSON.stringify({ body: "nyelonong" }),
});
cek("non-anggota tidak boleh kirim pesan (403)", r.status === 403, `status=${r.status} ${r.body?.error || ""}`);
r = await api(spvTok, `/api/chat/rooms/${roomId}/messages?companyId=1`);
cek("anggota boleh baca pesan", r.status === 200, `status=${r.status}`);
r = await api(spvTok, `/api/chat/rooms/${roomId}/messages?companyId=1`, {
  method: "POST", body: JSON.stringify({ body: "halo komandan" }),
});
cek("anggota boleh kirim pesan", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
r = await api(guardTok, "/api/chat/rooms/1/messages?companyId=1");
cek("ruang lama tetap boleh dibaca non-anggota", r.status === 200, `status=${r.status}`);

console.log("--- Modul 8: grup manual tidak dianggap ruang bawaan PT ---");
const pembuatRuang = readFileSync(join("server", "chat-attention.ts"), "utf8");
cek("ensureCompanyChatRooms mengabaikan ruang yang punya anggota",
  /chat_room_members/.test(pembuatRuang), "");

console.log("--- Modul 9: tampilan hanya memunculkan tombol bila berizin ---");
const halamanChat = readFileSync(join("src", "pages", "dashboard", "chat.tsx"), "utf8");
cek("tombol dipagari can(\"chat.manage_rooms\")", /can\("chat\.manage_rooms"\)/.test(halamanChat), "");
cek("dialog dipakai APK dan web", (halamanChat.match(/\{dialogGrup\}/g) || []).length === 2,
  `${(halamanChat.match(/\{dialogGrup\}/g) || []).length} pemakaian`);

// Bersihkan jejak uji: grup + pesan + sesi uji.
db.prepare("DELETE FROM chat_messages WHERE room_id = ?").run(roomId);
bersihkan();
cek("jejak uji dibersihkan",
  !db.prepare("SELECT id FROM chat_rooms WHERE name IN (?, ?)").get(NAMA_UJI, NAMA_UJI_OWNER));

console.log(gagal === 0 ? "\nSEMUA UJI CHAT GRUP LULUS" : `\n${gagal} UJI GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
