/**
 * Uji: login trial (tanpa sandi) MATI secara bawaan supaya data asli tidak
 * terbuka ke siapa pun lewat tombol "akun trial".
 */
import "../server/env.ts";
import Database from "better-sqlite3";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3997}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const sebelum = (db.prepare("SELECT COUNT(*) n FROM users WHERE email LIKE '%@cakra.id'").get() as { n: number }).n;
for (const email of ["owner@cakra.id", "admin@cakra.id", "komandan@cakra.id", "petugas@cakra.id"]) {
  const r = await fetch(`${BASE}/api/auth/trial-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, deviceFingerprint: "DEV-uji-trial" }),
  });
  let body: any = null;
  try { body = await r.json(); } catch { /* bukan json */ }
  cek(`trial ${email} ditolak (404) tanpa token`, r.status === 404 && !body?.token, `status=${r.status}`);
}
const sesudah = (db.prepare("SELECT COUNT(*) n FROM users WHERE email LIKE '%@cakra.id'").get() as { n: number }).n;
cek("tidak ada akun trial baru yang dibuat", sesudah === sebelum, `sebelum=${sebelum} sesudah=${sesudah}`);

if (gagal) {
  console.log(`\n${gagal} uji GAGAL`);
  process.exit(1);
}
console.log("\nSEMUA UJI TRIAL NONAKTIF LULUS");
