/**
 * Uji "alamat API tidak boleh pernah membalas HTML" (14 Des 2026).
 *
 * Keluhan pengguna: saat mendaftar muncul "Server mengembalikan halaman web,
 * bukan data API. Pastikan backend terbaru sudah dijalankan ulang." Pesan itu
 * menuduh server ketinggalan versi, padahal server sehat. Penyebab sebenarnya
 * ada dua, dan dua-duanya membuat Express membalas HALAMAN HTML:
 *
 *  1. Penjaga 404 satu-satunya adalah app.get("*") — HANYA metode GET. Setiap
 *     POST/PUT/PATCH/DELETE ke alamat /api yang tidak cocok jatuh ke penangan
 *     404 bawaan Express yang membalas HTML. Pendaftaran memakai POST.
 *  2. Tidak ada penangan galat global, sehingga body di atas 2 MB
 *     (entity.too.large) dan penolakan multer juga dibalas HTML.
 *
 * Terbukti pada server produksi 14 Des 2026:
 *   POST /api/health          -> 404 text/html
 *   POST 2,1 MB /api/auth/login -> 413 text/html
 *
 * api.ts baris 208 membaca balasan yang diawali <!doctype html / <html lalu
 * melempar pesan menyesatkan itu. Jadi syaratnya sederhana: apa pun yang
 * terjadi, alamat /api wajib membalas JSON.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ALAMAT = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

/** Benar bila badan balasan adalah halaman HTML, bukan data. */
const halamanHtml = (teks: string) => /^\s*(<!doctype html|<html[\s>])/i.test(teks);

async function coba(metode: string, jalur: string, init: RequestInit = {}) {
  const res = await fetch(`${ALAMAT}${jalur}`, { method: metode, ...init });
  const teks = await res.text();
  return { status: res.status, tipe: res.headers.get("content-type") || "", teks };
}

console.log("--- Modul 1: alamat API tak dikenal, SEMUA metode ---");
/* Inti keluhan: dulu hanya GET yang dijaga. */
for (const metode of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
  const r = await coba(metode, "/api/jalur-yang-tidak-ada", {
    headers: { "Content-Type": "application/json" },
    body: metode === "GET" ? undefined : "{}",
  });
  cek(`${metode} alamat tak dikenal -> JSON, bukan HTML`,
    !halamanHtml(r.teks) && r.tipe.includes("application/json") && r.status === 404,
    `HTTP ${r.status} ${r.tipe}`);
}

/* Alamat yang ADA tetapi metodenya salah. Inilah yang terjadi pada
   POST /api/health di produksi: dulu membalas HTML. */
const metodeSalah = await coba("POST", "/api/health", {
  headers: { "Content-Type": "application/json" },
  body: "{}",
});
cek("metode salah pada alamat yang ada -> JSON",
  !halamanHtml(metodeSalah.teks) && metodeSalah.tipe.includes("application/json"),
  `HTTP ${metodeSalah.status} ${metodeSalah.tipe}`);

console.log("--- Modul 2: body melebihi batas 2 MB ---");
/* express.json({ limit: "2mb" }) melempar entity.too.large. Tanpa penangan
   galat, Express membalas HTML dan pengguna disuruh me-restart backend. */
const besar = JSON.stringify({ identifier: "x".repeat(Math.round(2.2 * 1024 * 1024)), password: "y" });
const terlaluBesar = await coba("POST", "/api/auth/login", {
  headers: { "Content-Type": "application/json" },
  body: besar,
});
cek("body 2,2 MB -> JSON, bukan halaman HTML",
  !halamanHtml(terlaluBesar.teks) && terlaluBesar.tipe.includes("application/json"),
  `HTTP ${terlaluBesar.status} ${terlaluBesar.tipe}`);
cek("balasannya 413 dan menyebut batasnya",
  terlaluBesar.status === 413 && /2 MB/.test(terlaluBesar.teks),
  terlaluBesar.teks.slice(0, 90));
cek("tidak menuduh backend ketinggalan versi",
  !/dijalankan ulang/i.test(terlaluBesar.teks));

console.log("--- Modul 3: alamat pendaftaran membalas data, bukan halaman ---");
/* Badan kosong ditolak validasi SEBELUM menyentuh basis data, jadi aman. */
for (const jalur of [
  "/api/auth/register",
  "/api/auth/register-company",
  "/api/public/face-enrollment",
]) {
  const r = await coba("POST", jalur, {
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  cek(`POST ${jalur} -> JSON`,
    !halamanHtml(r.teks) && r.tipe.includes("application/json"),
    `HTTP ${r.status}`);
}

console.log("--- Modul 4: penjaga ada di kode, bukan kebetulan ---");
const kode = readFileSync(join("server", "index.ts"), "utf8");
cek("penjaga 404 API berlaku untuk semua metode",
  /app\.use\(\(req, res, next\) => \{\s*if \(req\.path === "\/api" \|\| req\.path\.startsWith\("\/api\/"\)\)/.test(kode));
cek("fallback SPA tidak lagi merangkap penjaga API",
  /app\.get\("\*", \(_req, res\) => \{\s*res\.sendFile/.test(kode));
cek("ada penangan galat global empat argumen",
  /app\.use\(\(err: unknown, req: express\.Request, res: express\.Response, _next: express\.NextFunction\)/.test(kode));
cek("body terlalu besar ditangani khusus",
  /galat\?\.type === "entity\.too\.large"/.test(kode));
cek("berkas terlalu besar ditangani khusus",
  /galat\?\.code === "LIMIT_FILE_SIZE"/.test(kode));
cek("hanya galat bertanda yang pesannya diteruskan",
  /galat\?\.galatPengguna && galat\.message/.test(kode));
cek("penolakan format berkas memakai penanda itu",
  (kode.match(/cb\(galatUnggahan\(/g) || []).length === 3,
  `ditemukan ${(kode.match(/cb\(galatUnggahan\(/g) || []).length} dari 3 (foto, Excel, ekstensi GIF)`);
cek("tidak ada lagi cb(new Error(...)) telanjang di multer",
  !/cb\(new Error\(/.test(kode));

console.log(gagal === 0 ? "\nSEMUA UJI API-SELALU-JSON LULUS" : `\n${gagal} UJI GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
