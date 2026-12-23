// Wajib paling awal: memuat .env agar SESSION_SECRET sama dengan milik server.
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signSessionToken } from "../server/auth.ts";
import { DEFAULT_ROLE_PERMISSIONS } from "../src/lib/rbac.ts";

/**
 * Uji tindak lanjut "Lampiran A" panduan v1.3.11 (23 Des 2026).
 *
 *  #1  ganti sandi dari Profil mengirim sandi lama
 *  #4  SOS memakai tahan 3 detik (tidak ada lagi `immediate`)
 *  #5  eskalasi SOS hanya untuk status active
 *  #7  editor Master Gaji & Komponen Gaji ada, daftar master memuat karyawan baru
 *  #8  tombol scan palsu di antrean offline sudah dibuang
 *  #10 Klien tidak melihat Payroll
 *  #11 registrasi mandiri menolak wajah ganda
 *  #12 README sesuai kode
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
    .run(sid, u.id, "uji-lampiran-a", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}
const kirim = async (path: string, opts: { tok?: string; method?: string; body?: unknown } = {}) => {
  const r = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers: {
      "Content-Type": "application/json",
      ...(opts.tok ? { Authorization: `Bearer ${opts.tok}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};

const bersihkan = () => db.prepare("DELETE FROM users WHERE email LIKE 'uji-lampiran-a-%'").run();
bersihkan();

console.log("--- #10 izin bawaan ---");
cek("Klien tidak punya payroll.view_all", DEFAULT_ROLE_PERMISSIONS.client["payroll.view_all"] === false);
cek("Klien tidak punya payroll.self / payroll.manage",
  !DEFAULT_ROLE_PERMISSIONS.client["payroll.self"] && !DEFAULT_ROLE_PERMISSIONS.client["payroll.manage"]);
cek("Admin PT tetap boleh mengelola payroll", DEFAULT_ROLE_PERMISSIONS.company_admin["payroll.manage"] === true);

console.log("--- #11 registrasi mandiri: wajah ganda ditolak ---");
const site = db
  .prepare("SELECT id, company_id FROM sites WHERE is_active = 1 ORDER BY id LIMIT 1")
  .get() as { id: number; company_id: number } | undefined;
cek("ada site aktif untuk uji registrasi", !!site);
if (site) {
  // Vektor buatan yang jauh dari wajah nyata (nilai descriptor asli kecil).
  const wajah = Array.from({ length: 128 }, (_, i) => Number((0.9 * Math.sin(i * 7.3 + 1)).toFixed(4)));
  const daftar = (akhiran: string, embedding: number[]) =>
    kirim("/api/auth/register", {
      method: "POST",
      body: {
        companyId: site.company_id, siteId: site.id, nik: `99000000000${akhiran}`,
        fullName: `Uji Lampiran A ${akhiran}`, email: `uji-lampiran-a-${akhiran}@contoh.test`,
        password: "sandi-uji-123", biometricConsent: true,
        faceEnrollmentUrl: "/uploads/uji-lampiran-a.jpg", faceEmbedding: embedding,
      },
    });
  let r = await daftar("1", wajah);
  cek("pendaftaran pertama diterima", r.status === 201, `status=${r.status} ${JSON.stringify(r.body)}`);
  r = await daftar("2", wajah.map((v) => v + 0.001));
  cek("pendaftaran kedua dengan wajah sama ditolak 409", r.status === 409, `status=${r.status}`);
  cek("pesan menyebut satu orang satu akun", /satu akun/i.test(String(r.body?.error || "")));
  cek("akun kedua tidak dibuat",
    !db.prepare("SELECT 1 FROM users WHERE email = 'uji-lampiran-a-2@contoh.test'").get());
  r = await daftar("3", wajah.map((v) => -v));
  cek("wajah berbeda tetap boleh mendaftar", r.status === 201, `status=${r.status}`);
}
bersihkan();

console.log("--- #7 master gaji & komponen gaji ---");
const superTok = sesiUntuk(1);
const ptUji = 1;
const semua = await kirim(`/api/payroll/v2/master-gaji?semua=1&companyId=${ptUji}`, { tok: superTok });
const lama = await kirim(`/api/payroll/v2/master-gaji?companyId=${ptUji}`, { tok: superTok });
cek("daftar master gaji ?semua=1 dibuka", semua.status === 200 && Array.isArray(semua.body), `status=${semua.status}`);
cek("?semua=1 memuat kolom punya_master",
  (semua.body ?? []).every((b: any) => b.punya_master === 0 || b.punya_master === 1));
const jumlahBerMaster = (semua.body ?? []).filter((b: any) => b.punya_master === 1).length;
const idLama = new Set((lama.body ?? [])
  .filter((b: any) => ["guard", "supervisor"].includes(b.role))
  .map((b: any) => b.user_id));
const idSemua = new Set((semua.body ?? []).filter((b: any) => b.punya_master === 1).map((b: any) => b.user_id));
cek("?semua=1 tidak kehilangan karyawan yang sudah punya master",
  [...idLama].every((id) => idSemua.has(id) || !db.prepare(
    "SELECT 1 FROM users WHERE id = ? AND is_active = 1 AND COALESCE(approval_status,'approved') = 'approved'",
  ).get(id)),
  `${jumlahBerMaster} ber-master`);
const guardTok = sesiUntuk(20);
const terlarang = await kirim(`/api/payroll/v2/master-gaji?semua=1`, { tok: guardTok });
cek("petugas tidak bisa membuka master gaji", terlarang.status === 403, `status=${terlarang.status}`);
const panel = baca("src", "components", "dashboard", "payroll-master.tsx");
cek("editor master gaji memanggil PUT master-gaji", panel.includes("/api/payroll/v2/master-gaji/${b.user_id}"));
cek("editor komponen memanggil endpoint components", panel.includes("/api/payroll/v2/components"));
cek("panel master dipasang di halaman payroll",
  baca("src", "pages", "dashboard", "payroll-v2.tsx").includes("<PayrollMasterPanel"));

console.log("--- nada alarm SOS tidak tertelan rute /api/sos/:id ---");
const alarm = await kirim("/api/sos/alarm-settings", { tok: guardTok });
cek("GET /api/sos/alarm-settings -> 200 berisi nada", alarm.status === 200 && typeof alarm.body?.tone === "string",
  `status=${alarm.status} ${JSON.stringify(alarm.body).slice(0, 80)}`);

console.log("--- #1 #4 #5 #8 #9 #12 cek sumber ---");
const profil = baca("src", "pages", "dashboard", "profile.tsx");
cek("Profil mengirim currentPassword", /currentPassword/.test(profil) && /autoComplete="current-password"/.test(profil));
for (const f of ["android-map-home.tsx", "layout.tsx", "monitoring.tsx"]) {
  cek(`SOS di ${f} memakai tahan 3 detik`, !/<SosHoldButton[^>]*\bimmediate\b/.test(baca("src", "pages", "dashboard", f)));
}
const server = baca("server", "index.ts");
cek("eskalasi SOS hanya status active", /WHERE s\.status = 'active'/.test(server));
cek("registrasi memanggil cariWajahGanda", (server.match(/cariWajahGanda\(/g) || []).length >= 3);
cek("antrean offline tanpa scan palsu", !baca("src", "pages", "dashboard", "patrols.tsx").includes("queueOfflineScan"));
cek("teks hitung mundur statis hilang", !baca("src", "pages", "dashboard", "operational-summary.tsx").includes("00:24:18"));
const readme = baca("README.md");
cek("README menyebut 72 jam/minggu", readme.includes("72 jam/minggu") && !readme.includes("48 jam/minggu"));
cek("README tidak lagi mengklaim APK lama dihapus", !readme.includes("APK lama dihapus"));

db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-lampiran-a'").run();
console.log(gagal ? `\n${gagal} uji GAGAL` : "\nSemua uji Lampiran A LULUS");
process.exit(gagal ? 1 : 0);
