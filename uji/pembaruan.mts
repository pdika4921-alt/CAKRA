/**
 * Uji: pembaruan aplikasi (server/pembaruan.ts) — unggah APK per potongan,
 * tawaran Update ke HP, dan bundel tampilan dari dist-apk/.
 * Jalankan server dulu (PORT_UJI, bawaan 3997) dan `npm run build:ota`.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import fs from "fs";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3997}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const DOMAIN = "@uji-pembaruan.cakra.test";
const bersihkan = () => {
  const ids = (db.prepare(`SELECT id FROM users WHERE email LIKE ?`).all(`%${DOMAIN}`) as Array<{ id: number }>).map((r) => r.id);
  for (const id of ids) {
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    db.prepare("DELETE FROM audit_logs WHERE actor_user_id = ?").run(id);
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
  }
};
bersihkan();
const adaApkSebelumnya = fs.existsSync("pembaruan/apk/info.json");
if (adaApkSebelumnya) {
  console.log("LEWATI | pembaruan/apk/info.json sudah ada — uji tidak menimpa APK sungguhan.");
  process.exit(0);
}

const buat = (email: string, role: string) =>
  Number(
    db.prepare(
      `INSERT INTO users (company_id, site_id, nik, full_name, email, password_hash, role, approval_status, is_active)
       VALUES (1, NULL, ?, ?, ?, 'x:y', ?, 'approved', 1)`,
    ).run(`UJIPB${crypto.randomBytes(4).toString("hex")}`, `Uji ${role}`, email, role).lastInsertRowid,
  );
const token = (id: number) => {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(id) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-pembaruan", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
};
const sa = token(buat(`sa${DOMAIN}`, "super_admin"));
const admin = token(buat(`admin${DOMAIN}`, "company_admin"));
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

try {
  // APK palsu 9 MB berawalan "PK\x03\x04".
  const apk = crypto.randomBytes(9 * 1024 * 1024);
  apk.writeUInt32LE(0x04034b50, 0);
  const idUnggah = "uji" + crypto.randomBytes(6).toString("hex");
  const POT = 4 * 1024 * 1024;

  const ditolak = await fetch(`${BASE}/api/admin/pembaruan/apk/potongan?unggah=${idUnggah}&ke=0`, {
    method: "POST", headers: { ...auth(admin), "Content-Type": "application/octet-stream" }, body: apk.subarray(0, 10),
  });
  cek("admin PT tidak boleh mengunggah APK", ditolak.status === 403, `status=${ditolak.status}`);

  for (let i = 0; i * POT < apk.length; i++) {
    const r = await fetch(`${BASE}/api/admin/pembaruan/apk/potongan?unggah=${idUnggah}&ke=${i}`, {
      method: "POST", headers: { ...auth(sa), "Content-Type": "application/octet-stream" }, body: apk.subarray(i * POT, (i + 1) * POT),
    });
    cek(`potongan ${i} diterima`, r.status === 200, `status=${r.status}`);
  }
  const selesai = await fetch(`${BASE}/api/admin/pembaruan/apk/selesai`, {
    method: "POST", headers: { ...auth(sa), "Content-Type": "application/json" },
    body: JSON.stringify({ unggah: idUnggah, versionCode: 51, versionName: "1.4.1", catatan: "Uji", wajib: false }),
  });
  const jSelesai = (await selesai.json()) as any;
  cek("APK terbit", selesai.status === 200 && jSelesai.apk?.versionCode === 51, JSON.stringify(jSelesai).slice(0, 120));

  const cekLama = (await (await fetch(`${BASE}/api/pembaruan/cek?vc=50&web=0`)).json()) as any;
  cek("HP vc50 ditawari APK 1.4.1", cekLama.apk?.versionCode === 51);
  const cekBaru = (await (await fetch(`${BASE}/api/pembaruan/cek?vc=51&web=0`)).json()) as any;
  cek("HP vc51 tidak ditawari APK", cekBaru.apk === null);

  const unduh = Buffer.from(await (await fetch(`${BASE}${cekLama.apk.url}`)).arrayBuffer());
  cek("APK terunduh utuh (sha256 cocok)", crypto.createHash("sha256").update(unduh).digest("hex") === cekLama.apk.sha256);

  const bukanApk = "uji" + crypto.randomBytes(6).toString("hex");
  await fetch(`${BASE}/api/admin/pembaruan/apk/potongan?unggah=${bukanApk}&ke=0`, {
    method: "POST", headers: { ...auth(sa), "Content-Type": "application/octet-stream" }, body: Buffer.alloc(4096, 1),
  });
  const tolakBukanApk = await fetch(`${BASE}/api/admin/pembaruan/apk/selesai`, {
    method: "POST", headers: { ...auth(sa), "Content-Type": "application/json" },
    body: JSON.stringify({ unggah: bukanApk, versionCode: 52, versionName: "1.4.2" }),
  });
  cek("berkas bukan APK ditolak", tolakBukanApk.status === 400);

  // Bundel tampilan (butuh `npm run build:ota`).
  if (fs.existsSync("dist-apk/versi-web.json")) {
    const v = JSON.parse(fs.readFileSync("dist-apk/versi-web.json", "utf8"));
    const w = cekLama.web;
    cek("bundel web ditawarkan ke HP vc>=minNative", w?.id === v.id && w.berkas.length > 10);
    cek("bundel web tidak ditawarkan ke HP versi terbaru", ((await (await fetch(`${BASE}/api/pembaruan/cek?vc=50&web=${v.id}`)).json()) as any).web === null);
    const lama = ((await (await fetch(`${BASE}/api/pembaruan/cek?vc=${v.minNative - 1}&web=0`)).json()) as any);
    cek("bundel web TIDAK dikirim ke APK lama (perlu Update APK)", lama.web === null);
    const idx = w.berkas.find((b: any) => b.p === "index.html");
    const isi = Buffer.from(await (await fetch(`${BASE}${w.dasarUrl}index.html`)).arrayBuffer());
    cek("index.html bundel cocok hash", crypto.createHash("sha256").update(isi).digest("hex") === idx.h);
    const traversal = await fetch(`${BASE}${w.dasarUrl}..%2F..%2F.env`);
    cek("jalur ../ ditolak", traversal.status === 404 || traversal.status === 403, `status=${traversal.status}`);
  } else {
    console.log("LEWATI | dist-apk/ belum ada (jalankan npm run build:ota)");
  }

  const tarik = await fetch(`${BASE}/api/admin/pembaruan/apk`, { method: "DELETE", headers: auth(sa) });
  cek("tawaran APK bisa ditarik", tarik.status === 200 &&
    ((await (await fetch(`${BASE}/api/pembaruan/cek?vc=1&web=0`)).json()) as any).apk === null);
} finally {
  bersihkan();
  fs.rmSync("pembaruan", { recursive: true, force: true });
}
console.log(gagal ? `\n${gagal} uji GAGAL` : "\nSemua uji LULUS");
process.exit(gagal ? 1 : 0);
