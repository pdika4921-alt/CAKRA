// Wajib paling awal: memuat .env agar SESSION_SECRET sama dengan milik server.
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signSessionToken } from "../server/auth.ts";

/**
 * Uji deteksi Fake GPS / HP root (23 Des 2026) + filter PT di payroll.
 *
 * APK mengirim hasil plugin native lewat header X-Integritas. Server menolak
 * lokasi palsu (bawaan YA) dan hanya MENANDAI HP root (bawaan TIDAK menolak),
 * keduanya diatur per PT/site di Aturan Absen.
 */
const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
const baca = (...p: string[]) => readFileSync(join(...p), "utf8");
function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-integritas", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}
const absen = async (tok: string, integritas?: string) => {
  const r = await fetch(BASE + "/api/attendance/check-in", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tok}`,
      ...(integritas ? { "X-Integritas": integritas } : {}),
    },
    body: JSON.stringify({
      lat: -6.2, lng: 106.8, accuracyM: 10, biometricConsent: true,
      selfieUrl: "/uploads/uji-integritas.jpg",
      faceEmbedding: Array.from({ length: 128 }, () => 0.01),
    }),
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};

const GUARD = 20;
const tok = sesiUntuk(GUARD);
const auditSebelum = (db.prepare("SELECT COALESCE(MAX(id),0) m FROM audit_logs").get() as any).m;

console.log("--- absen dengan lokasi palsu ---");
let r = await absen(tok, `mock=1;root=0;t=${Date.now()}`);
cek("Fake GPS ditolak 403 LOKASI_PALSU", r.status === 403 && r.body?.code === "LOKASI_PALSU", `status=${r.status} ${r.body?.code}`);
cek("pesan menyebut aplikasi lokasi palsu", /lokasi palsu/i.test(String(r.body?.error || "")));
r = await absen(tok, `mock=0;root=1;t=${Date.now()}`);
cek("HP root bawaan TIDAK ditolak (hanya ditandai)", r.body?.code !== "LOKASI_PALSU", `status=${r.status} ${r.body?.code}`);
r = await absen(tok);
cek("klien lama tanpa header tidak ditolak sebagai lokasi palsu", r.body?.code !== "LOKASI_PALSU");
r = await absen(tok, `mock=0;root=0;t=${Date.now()}`);
cek("hasil bersih tidak ditolak", r.body?.code !== "LOKASI_PALSU");
const audit = db
  .prepare("SELECT action FROM audit_logs WHERE id > ? AND action LIKE 'INTEGRITAS_%'")
  .all(auditSebelum) as Array<{ action: string }>;
cek("penolakan Fake GPS tercatat di audit", audit.some((a) => a.action === "INTEGRITAS_DITOLAK"));
cek("HP root tercatat sebagai terdeteksi", audit.some((a) => a.action === "INTEGRITAS_TERDETEKSI"));

console.log("--- kabel APK & server ---");
const plugin = baca("android", "app", "src", "main", "java", "com", "aplikasipatroli", "patroli", "PluginIntegritas.java");
cek("plugin native memeriksa isMock()/isFromMockProvider()", plugin.includes("isMock()") && plugin.includes("isFromMockProvider()"));
cek("plugin terdaftar di MainActivity",
  baca("android", "app", "src", "main", "java", "com", "aplikasipatroli", "patroli", "MainActivity.java").includes("registerPlugin(PluginIntegritas.class)"));
cek("GPS memicu pemeriksaan integritas", baca("src", "lib", "device-location.ts").includes("periksaIntegritas()"));
cek("apiFetch mengirim header X-Integritas", baca("src", "lib", "api.ts").includes('headers.set("X-Integritas"'));
const server = baca("server", "index.ts");
cek("CORS mengizinkan header X-Integritas", server.includes("X-Device-Fingerprint, X-Integritas"));
cek("absen pulang & scan patroli ikut diperiksa",
  server.includes('"Absen pulang"') && (server.includes('status: "mock_location"') || server.includes('tolak("mock_location")')));
cek("pengaturan Tolak Fake GPS / HP root tersedia",
  baca("server", "settings.ts").includes('"absen.tolak_fake_gps"') && baca("server", "settings.ts").includes('"absen.tolak_hp_root"'));

console.log("--- payroll mengikuti PT yang dipilih ---");
const payroll = baca("src", "pages", "dashboard", "payroll-v2.tsx");
for (const pola of [
  'denganPt("/api/payroll/v2/periods")',
  "denganPt(`/api/payroll/v2/periods/${selectedPeriodId}/details`)",
  "denganPt(`/api/payroll/v2/periods/${selectedPeriodId}/finalize`)",
  "denganPt(`/api/payroll/v2/periods/${selectedPeriodId}/publish`)",
]) cek(`payroll kirim companyId: ${pola.slice(8, 60)}`, payroll.includes(pola));
cek("pilihan PT aktif bila PT > 1", payroll.includes("disabled={!bisaPilihPt}"));
cek("halaman payroll APK punya tombol kembali", payroll.includes("<AndroidTopBar"));
const superTok = sesiUntuk(1);
/* Dua periode uji di dua PT berbeda; daftar untuk PT A tidak boleh memuat milik PT B. */
const duaPt = db.prepare("SELECT id FROM companies ORDER BY id LIMIT 2").all() as Array<{ id: number }>;
if (duaPt.length === 2) {
  const buat = (cid: number) => Number(db.prepare(
    "INSERT INTO payroll_periode (bulan, tahun, site_lokasi, status, company_id) VALUES ('12', 1999, 'uji-integritas', 'DRAFT', ?)",
  ).run(cid).lastInsertRowid);
  const idA = buat(duaPt[0].id);
  const idB = buat(duaPt[1].id);
  try {
    const res = await fetch(`${BASE}/api/payroll/v2/periods?companyId=${duaPt[1].id}`, { headers: { Authorization: `Bearer ${superTok}` } });
    const daftar = (await res.json()) as any[];
    const ids = new Set((Array.isArray(daftar) ? daftar : []).map((p) => p.id));
    cek("periode PT yang dipilih ikut tampil", ids.has(idB));
    cek("periode PT lain TIDAK ikut tampil", !ids.has(idA));
  } finally {
    db.prepare("DELETE FROM payroll_periode WHERE site_lokasi = 'uji-integritas'").run();
  }
}

db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-integritas'").run();
console.log(gagal ? `\n${gagal} uji GAGAL` : "\nSemua uji integritas & payroll PT LULUS");
process.exit(gagal ? 1 : 0);
