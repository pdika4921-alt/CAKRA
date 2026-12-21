/**
 * Uji: Tambah Banyak Pengguna (Super Admin), validasi wajah saat pertama
 * masuk, dan foto profil pilihan sendiri.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3997}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const DOMAIN = "@uji-banyak.cakra.test";
const hashSandi = (p: string) => {
  const s = crypto.randomBytes(16).toString("hex");
  return `${s}:${crypto.scryptSync(p, s, 64).toString("hex")}`;
};
const bersihkan = () => {
  const ids = (db.prepare(`SELECT id FROM users WHERE email LIKE ?`).all(`%${DOMAIN}`) as Array<{ id: number }>).map((r) => r.id);
  for (const id of ids) {
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    db.prepare("DELETE FROM user_devices WHERE user_id = ?").run(id);
    try { db.prepare("DELETE FROM refresh_tokens WHERE user_id = ?").run(id); } catch { /* opsional */ }
    db.prepare("DELETE FROM audit_logs WHERE actor_user_id = ? OR (entity_type = 'user' AND entity_id = ?)").run(id, id);
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
  }
};
bersihkan();

const site = db.prepare("SELECT id, code, name FROM sites WHERE company_id = 1 AND is_active = 1 ORDER BY id LIMIT 1").get() as
  | { id: number; code: string; name: string }
  | undefined;
if (!site) {
  console.log("GAGAL | butuh minimal satu site aktif di PT id 1");
  process.exit(1);
}

const buat = (email: string, role: string, siteId: number | null) =>
  Number(
    db
      .prepare(
        `INSERT INTO users (company_id, site_id, nik, full_name, email, password_hash, role, approval_status, is_active)
         VALUES (1, ?, ?, ?, ?, ?, ?, 'approved', 1)`,
      )
      .run(siteId, `UJIBNY${crypto.randomBytes(4).toString("hex")}`, `Uji ${role}`, email, hashSandi("UjiBanyak#2026"), role).lastInsertRowid,
  );
const superAdmin = buat(`sa${DOMAIN}`, "super_admin", null);
const adminPt = buat(`admin${DOMAIN}`, "company_admin", null);

const token = (id: number) => {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(id) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-akun-baru", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
};
const api = async (path: string, id: number, init: RequestInit = {}) => {
  const headers: Record<string, string> = { Authorization: `Bearer ${token(id)}` };
  if (typeof init.body === "string") headers["Content-Type"] = "application/json";
  const r = await fetch(`${BASE}${path}`, { ...init, headers: { ...headers, ...(init.headers as any) } });
  let body: any = null;
  try { body = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body };
};
const bulk = (id: number, rows: unknown[], dryRun: boolean) =>
  api("/api/admin/users/bulk", id, { method: "POST", body: JSON.stringify({ companyId: 1, dryRun, rows }) });

// Cap waktu diambil SEKALI: NIK(1) harus selalu sama agar uji "NIK ganda" stabil.
const CAP_NIK = Date.now() % 1_000_000;
const NIK = (n: number) => `UJIBNY${CAP_NIK}${n}`;
const baris = [
  { baris: 2, nik: NIK(1), nama: "Petugas Satu", email: `p1${DOMAIN}`, hp: "081234567890", sandi: "Rahasia123", site: site.code, peran: "Petugas" },
  { baris: 3, nik: NIK(2), nama: "Admin Dua", email: `a2${DOMAIN}`, hp: "", sandi: "Rahasia123", site: "", peran: "Admin" },
  { baris: 4, nik: NIK(3), nama: "Email Salah", email: "bukan-email", hp: "", sandi: "Rahasia123", site: site.name, peran: "" },
  { baris: 5, nik: NIK(4), nama: "Sandi Pendek", email: `p5${DOMAIN}`, hp: "", sandi: "123", site: site.code, peran: "" },
  { baris: 6, nik: NIK(5), nama: "Site Asing", email: `p6${DOMAIN}`, hp: "", sandi: "Rahasia123", site: "TIDAK-ADA", peran: "" },
  { baris: 7, nik: NIK(6), nama: "Peran Asing", email: `p7${DOMAIN}`, hp: "", sandi: "Rahasia123", site: site.code, peran: "Kapten" },
  { baris: 8, nik: NIK(7), nama: "Email Ganda", email: `p1${DOMAIN}`, hp: "", sandi: "Rahasia123", site: site.code, peran: "" },
  { baris: 9, nik: NIK(8), nama: "Email Terdaftar", email: `admin${DOMAIN}`, hp: "", sandi: "Rahasia123", site: site.code, peran: "" },
  { baris: 10, nik: "3.27011E+15", nama: "NIK Ilmiah", email: `p10${DOMAIN}`, hp: "", sandi: "Rahasia123", site: site.code, peran: "" },
  { baris: 11, nik: NIK(1), nama: "NIK Ganda", email: `p11${DOMAIN}`, hp: "", sandi: "Rahasia123", site: site.code, peran: "Supervisor" },
];
const galatBaris = (res: any, b: number) => (res.body?.hasil || []).find((h: any) => h.baris === b)?.galat?.join(" ") || "";

console.log("--- hak akses ---");
let r = await bulk(adminPt, baris, true);
cek("admin perusahaan TIDAK boleh tambah banyak", r.status === 403, `status=${r.status}`);

console.log("--- pratinjau (dryRun) ---");
r = await bulk(superAdmin, baris, true);
cek("pratinjau 200", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
cek("2 baris valid, 8 bermasalah", r.body?.valid === 2 && r.body?.gagal === 8, `valid=${r.body?.valid} gagal=${r.body?.gagal}`);
cek("pratinjau tidak menyimpan apa pun", !db.prepare("SELECT 1 FROM users WHERE email = ?").get(`p1${DOMAIN}`));
cek("email tidak valid terdeteksi", /email tidak valid/i.test(galatBaris(r, 4)));
cek("sandi awal < 4 terdeteksi", /minimal 4/.test(galatBaris(r, 5)));
cek("site tidak dikenal terdeteksi", /tidak ditemukan/.test(galatBaris(r, 6)));
cek("peran tidak dikenal terdeteksi", /tidak dikenal/.test(galatBaris(r, 7)));
cek("email ganda dalam berkas terdeteksi", /ganda/.test(galatBaris(r, 8)));
cek("email yang sudah terdaftar terdeteksi", /sudah terdaftar/.test(galatBaris(r, 9)));
cek("NIK angka ilmiah terdeteksi", /angka ilmiah/.test(galatBaris(r, 10)));
cek("NIK ganda dalam berkas terdeteksi", /NIK ganda/.test(galatBaris(r, 11)));
cek("admin tanpa site diterima", galatBaris(r, 3) === "");

console.log("--- simpan ---");
r = await bulk(superAdmin, baris, false);
cek("simpan membuat 2 akun", r.body?.dibuat === 2, `status=${r.status} dibuat=${r.body?.dibuat}`);
const p1 = db.prepare("SELECT id, role, site_id, approval_status, face_embedding, biometric_consent_at FROM users WHERE email = ?").get(`p1${DOMAIN}`) as any;
const a2 = db.prepare("SELECT id, role, site_id FROM users WHERE email = ?").get(`a2${DOMAIN}`) as any;
cek("petugas dibuat: peran guard, site benar, disetujui", p1?.role === "guard" && p1?.site_id === site.id && p1?.approval_status === "approved");
cek("admin dibuat tanpa site", a2?.role === "company_admin" && a2?.site_id === null);
cek("akun baru belum punya wajah", !p1?.face_embedding && !p1?.biometric_consent_at);
const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ identifier: `p1${DOMAIN}`, password: "Rahasia123", deviceFingerprint: "DEV-uji-banyak-1", deviceModel: "Uji" }),
});
cek("akun baru bisa login dengan sandi dari berkas", login.status === 200, `status=${login.status}`);
r = await bulk(superAdmin, baris.slice(0, 2), false);
cek("unggah ulang baris yang sama ditolak (sudah terdaftar)", r.body?.dibuat === 0 && /sudah terdaftar/.test(galatBaris(r, 2)));
r = await bulk(superAdmin, Array.from({ length: 501 }, (_, i) => ({ ...baris[0], baris: i + 2 })), true);
cek("lebih dari 500 baris ditolak", r.status === 400, `status=${r.status}`);

console.log("--- validasi wajah saat pertama masuk ---");
r = await api("/api/auth/me", p1.id);
cek("/auth/me: face_enrolled = false untuk akun baru", r.body?.user?.face_enrolled === false);
cek("/auth/me: profile_photo_url = null", r.body?.user?.profile_photo_url === null);

const vektor = () => Array.from({ length: 128 }, () => Math.random() - 0.5);
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const daftarWajah = (id: number, embedding: unknown, setuju = true) => {
  const f = new FormData();
  f.append("photo", new Blob([PNG], { type: "image/png" }), "wajah.png");
  f.append("faceEmbedding", JSON.stringify(embedding));
  if (setuju) f.append("biometricConsent", "1");
  return api("/api/me/face-enrollment", id, { method: "POST", body: f });
};
const wajahP1 = vektor();
r = await daftarWajah(p1.id, wajahP1, false);
cek("tanpa persetujuan UU PDP ditolak", r.status === 400, `status=${r.status}`);
r = await daftarWajah(p1.id, [1, 2, 3]);
cek("data wajah tidak valid ditolak", r.status === 400, `status=${r.status}`);
r = await daftarWajah(p1.id, wajahP1);
cek("scan wajah pertama diterima", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
r = await api("/api/auth/me", p1.id);
cek("/auth/me: face_enrolled = true setelah scan", r.body?.user?.face_enrolled === true);
const p1Db = db.prepare("SELECT face_embedding, face_enrollment_url, biometric_consent_at FROM users WHERE id = ?").get(p1.id) as any;
cek("acuan wajah & persetujuan tersimpan", JSON.parse(p1Db.face_embedding).length === 128 && /^\/uploads\//.test(p1Db.face_enrollment_url) && !!p1Db.biometric_consent_at);
r = await daftarWajah(p1.id, vektor());
cek("wajah yang sudah terdaftar tidak bisa ditimpa (409)", r.status === 409, `status=${r.status}`);

const p2 = buat(`p2${DOMAIN}`, "guard", site.id);
r = await daftarWajah(p2, wajahP1.map((v) => v + 0.001));
cek("wajah yang sama untuk akun lain ditolak (409)", r.status === 409 && /akun lain/.test(r.body?.error || ""), `status=${r.status}`);
r = await daftarWajah(p2, vektor());
cek("wajah berbeda untuk akun lain diterima", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);

// Wajah yang tersimpan di akun Super Admin tidak menghalangi petugas
// (pengelola sistem bisa saja orang yang sama dengan supervisor lapangan).
const wajahSa = vektor();
db.prepare("UPDATE users SET face_embedding = ? WHERE id = ?").run(JSON.stringify(wajahSa), superAdmin);
const p3 = buat(`p3${DOMAIN}`, "supervisor", site.id);
r = await daftarWajah(p3, wajahSa.map((v) => v + 0.001));
cek("wajah mirip akun Super Admin TIDAK ditolak", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
const p4 = buat(`p4${DOMAIN}`, "guard", site.id);
r = await daftarWajah(p4, wajahSa.map((v) => v + 0.002));
cek("...tetapi wajah itu kini milik akun p3, jadi akun ketiga ditolak (409)", r.status === 409, `status=${r.status}`);

// Dua orang berbeda sering berjarak 0,45–0,55: tidak boleh dianggap wajah ganda.
const geser = (v: number[], jarak: number) => v.map((x) => x + jarak / Math.sqrt(128));
const p5 = buat(`p5${DOMAIN}`, "guard", site.id);
r = await daftarWajah(p5, geser(wajahSa, 0.47));
cek("wajah berjarak 0,47 dari akun lain TIDAK dianggap ganda", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
const p6 = buat(`p6${DOMAIN}`, "guard", site.id);
r = await daftarWajah(p6, geser(wajahSa, 0.3));
cek("wajah berjarak 0,3 (orang yang sama) tetap ditolak (409)", r.status === 409, `status=${r.status}`);
const jejak = db.prepare("SELECT details FROM audit_logs WHERE entity_id = ? AND details LIKE 'Scan wajah ditolak%' ORDER BY id DESC").get(p6) as any;
cek("penolakan mencatat jarak wajah di log", /jarak 0\.\d{3}/.test(jejak?.details || ""), String(jejak?.details));

console.log("--- reset wajah oleh admin ---");
r = await api(`/api/admin/users/${p3}/reset-face`, p4, { method: "POST" });
cek("Satpam tidak boleh mereset wajah orang lain", r.status === 403, `status=${r.status}`);
r = await api(`/api/admin/users/${p3}/reset-face`, adminPt, { method: "POST" });
cek("Admin PT mereset wajah akun di PT-nya", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
r = await api("/api/auth/me", p3);
cek("setelah reset, face_enrolled = false (wajib scan ulang)", r.body?.user?.face_enrolled === false);
const p3Db = db.prepare("SELECT face_embedding, face_enrollment_url FROM users WHERE id = ?").get(p3) as any;
cek("acuan & foto wajah dikosongkan (tidak lagi jadi pembanding wajah ganda)",
  p3Db.face_embedding === null && p3Db.face_enrollment_url === null);
const auditReset = db.prepare("SELECT 1 FROM audit_logs WHERE action = 'FACE_RESET' AND entity_id = ?").get(p3);
cek("reset wajah tercatat di log audit", Boolean(auditReset));
r = await api(`/api/admin/users/${superAdmin}/reset-face`, adminPt, { method: "POST" });
cek("Admin PT tidak bisa mereset wajah Super Admin", r.status === 403 || r.status === 404, `status=${r.status}`);
r = await api(`/api/admin/users/999999999/reset-face`, adminPt, { method: "POST" });
cek("akun yang tidak ada -> 404", r.status === 404, `status=${r.status}`);
r = await api("/api/admin/overview", adminPt);
const barisP1 = (r.body?.users ?? []).find((u: any) => u.id === p1.id);
cek("daftar pengguna admin memuat status face_enrolled", barisP1?.face_enrolled === 1, JSON.stringify(barisP1?.face_enrolled));

console.log("--- foto profil ---");
const fotoForm = () => {
  const f = new FormData();
  f.append("photo", new Blob([PNG], { type: "image/png" }), "profil.png");
  return f;
};
r = await api("/api/me/photo", p1.id, { method: "POST", body: fotoForm() });
cek("unggah foto profil 200", r.status === 200 && /^\/uploads\//.test(r.body?.profile_photo_url || ""), `status=${r.status}`);
const urlFoto = r.body?.profile_photo_url;
r = await api("/api/auth/me", p1.id);
cek("/auth/me memuat foto profil baru", r.body?.user?.profile_photo_url === urlFoto);
const ambil = await fetch(`${BASE}/api${urlFoto}`);
cek("berkas foto bisa diambil", ambil.status === 200, `status=${ambil.status}`);
const teks = new FormData();
teks.append("photo", new Blob(["bukan foto"], { type: "text/plain" }), "x.txt");
r = await api("/api/me/photo", p1.id, { method: "POST", body: teks });
cek("berkas bukan gambar ditolak", r.status >= 400 && r.status < 500, `status=${r.status}`);
r = await api("/api/me/photo", p1.id, { method: "DELETE" });
cek("hapus foto profil", r.status === 200 && r.body?.profile_photo_url === null);
r = await api("/api/auth/me", p1.id);
cek("/auth/me kembali tanpa foto", r.body?.user?.profile_photo_url === null);

console.log("--- sandi awal 1234 + wajib ganti sandi ---");
const masuk = (identifier: string, password: string, fp: string) =>
  fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password, deviceFingerprint: fp, deviceModel: "Uji" }),
  });
r = await bulk(
  superAdmin,
  [
    { baris: 2, nik: NIK(21), nama: "Sandi Kosong", email: `p21${DOMAIN}`, hp: "", sandi: "", site: site.code, peran: "Petugas" },
    { baris: 3, nik: NIK(22), nama: "Sandi 1234", email: `p22${DOMAIN}`, hp: "", sandi: "1234", site: site.name, peran: "Supervisor" },
  ],
  false,
);
cek("tambah banyak: sandi kosong & '1234' diterima", r.body?.dibuat === 2, `dibuat=${r.body?.dibuat} ${JSON.stringify(r.body?.hasil?.map((h: any) => h.galat))}`);
const p21 = db.prepare("SELECT id, must_change_password FROM users WHERE email = ?").get(`p21${DOMAIN}`) as any;
const p22 = db.prepare("SELECT id, must_change_password FROM users WHERE email = ?").get(`p22${DOMAIN}`) as any;
cek("akun tambah banyak ditandai wajib ganti sandi", p21?.must_change_password === 1 && p22?.must_change_password === 1);
cek("sandi kosong = 1234 (bisa login)", (await masuk(`p21${DOMAIN}`, "1234", "DEV-uji-sandi-21")).status === 200);
cek("sandi '1234' bisa login", (await masuk(`p22${DOMAIN}`, "1234", "DEV-uji-sandi-22")).status === 200);
r = await api("/api/auth/me", p21.id);
cek("/auth/me: must_change_password = true", r.body?.user?.must_change_password === true);
const ganti = (id: number, body: object) =>
  api("/api/auth/change-password", id, { method: "POST", body: JSON.stringify(body) });
r = await ganti(p21.id, { newPassword: "1234567" });
cek("sandi baru < 8 ditolak", r.status === 400, `status=${r.status}`);
r = await ganti(p21.id, { newPassword: "SandiBaru#2026" });
cek("wajib ganti: sandi lama tidak ditanya, ganti berhasil", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
r = await api("/api/auth/me", p21.id);
cek("/auth/me: must_change_password = false setelah ganti", r.body?.user?.must_change_password === false);
cek("sandi 1234 tidak berlaku lagi", (await masuk(`p21${DOMAIN}`, "1234", "DEV-uji-sandi-21")).status === 401);
cek("sandi baru berlaku", (await masuk(`p21${DOMAIN}`, "SandiBaru#2026", "DEV-uji-sandi-21")).status === 200);
r = await ganti(p21.id, { newPassword: "SandiLain#2026" });
cek("setelah itu ganti sandi kembali butuh sandi lama", r.status === 401, `status=${r.status}`);

// Reset sandi oleh admin dari Edit Akun -> sandi awal, wajib diganti lagi.
const dataP21 = db.prepare("SELECT nik, full_name, email, role, site_id FROM users WHERE id = ?").get(p21.id) as any;
r = await api(`/api/admin/users/${p21.id}`, superAdmin, {
  method: "PATCH",
  body: JSON.stringify({
    companyId: 1, siteId: dataP21.site_id, nik: dataP21.nik, fullName: dataP21.full_name,
    email: dataP21.email, role: dataP21.role, password: "1234",
  }),
});
cek("admin reset sandi ke '1234' diterima", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
cek("reset admin -> wajib ganti sandi lagi", (db.prepare("SELECT must_change_password m FROM users WHERE id = ?").get(p21.id) as any)?.m === 1);
r = await ganti(p22.id, { newPassword: "1234" });
cek("sandi baru sama dengan sandi awal ditolak", r.status === 400, `status=${r.status}`);

// Berkas unggahan uji dibiarkan di uploads/ (sama seperti uji lain); data akun dibersihkan.
bersihkan();
if (gagal) {
  console.log(`\n${gagal} uji GAGAL`);
  process.exit(1);
}
console.log("\nSEMUA UJI AKUN BARU, WAJAH & FOTO LULUS");
