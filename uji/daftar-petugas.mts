/**
 * Uji pendaftaran petugas mandiri (14 Des 2026).
 *
 * Keluhan: pendaftaran gagal dengan "Terjadi kesalahan di server. Coba lagi
 * beberapa saat lagi." Log server produksi menunjukkan sebab aslinya:
 *
 *   SqliteError: FOREIGN KEY constraint failed
 *   code: 'SQLITE_CONSTRAINT_FOREIGNKEY'   (INSERT INTO users)
 *
 * Duduk perkaranya:
 *  - server memakai `Number(companyId) || 1` dan `siteId ? Number(siteId) : 1`,
 *    jadi diam-diam jatuh ke id 1;
 *  - formulir memulai dengan useState("1") untuk PT dan site;
 *  - setelah basis data dibersihkan 7 Des 2026, site id=1 TIDAK ADA lagi —
 *    di server hanya tersisa site id=5 milik PT id=1.
 *  - Saat nilai <select> tidak cocok dengan satu pun <option>, browser
 *    MENAMPILKAN opsi pertama sementara state tetap "1". Tampilan dan data
 *    yang terkirim berbeda tanpa tanda apa pun, lalu INSERT melanggar FK.
 *
 * Yang dijaga: id yang tidak ada ditolak dengan pesan yang bisa dibaca
 * (400), bukan 500 tanpa penjelasan, dan tidak ada lagi jatuh-ke-id-1.
 */
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ALAMAT = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

/*
 * Wajah acak per putaran. Registrasi mandiri kini menolak wajah yang sudah
 * dipakai akun lain (Lampiran A #11); vektor tetap seperti dulu akan bentrok
 * dengan akun uji putaran sebelumnya.
 */
const embedding = Array.from({ length: 128 }, () => Math.random() * 2 - 1);
const unik = Date.now();

async function daftar(ubah: Record<string, unknown>) {
  const res = await fetch(`${ALAMAT}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      nik: `NIK${unik}${Math.random().toString(36).slice(2, 7)}`,
      fullName: "Petugas Uji",
      email: `uji${unik}${Math.random().toString(36).slice(2, 7)}@contoh.test`,
      phone: "08123456789",
      password: "rahasia123",
      biometricConsent: true,
      faceEnrollmentUrl: "/uploads/uji.jpg",
      faceEmbedding: embedding,
      ...ubah,
    }),
  });
  const teks = await res.text();
  return { status: res.status, teks };
}

console.log("--- Modul 1: id yang tidak ada ditolak dengan jelas ---");
/* Inti keluhan: site id=1 sudah tidak ada. Dulu ini 500 FOREIGN KEY. */
const siteHantu = await daftar({ companyId: 1, siteId: 999999 });
cek("site tidak ada -> 400, bukan 500", siteHantu.status === 400, `HTTP ${siteHantu.status}`);
cek("pesannya menyebut site penugasan", /[Ss]ite penugasan/.test(siteHantu.teks), siteHantu.teks.slice(0, 90));
cek("bukan galat umum 'kesalahan di server'", !/kesalahan di server/i.test(siteHantu.teks));

const ptHantu = await daftar({ companyId: 999999, siteId: 1 });
cek("perusahaan tidak ada -> 400", ptHantu.status === 400, `HTTP ${ptHantu.status}`);
cek("pesannya menyebut perusahaan", /[Pp]erusahaan/.test(ptHantu.teks), ptHantu.teks.slice(0, 90));

console.log("--- Modul 2: tidak boleh diam-diam jatuh ke PT nomor 1 ---");
/* Endpoint ini terbuka tanpa login. Dulu mengosongkan companyId membuat
   pendaftar menitipkan akun ke PT id 1 milik orang lain. */
const tanpaPt = await daftar({ companyId: undefined, siteId: undefined });
cek("tanpa companyId/siteId -> ditolak", tanpaPt.status === 400, `HTTP ${tanpaPt.status}`);
cek("diminta memilih dulu, bukan ditebak",
  /[Pp]ilih perusahaan dan site/.test(tanpaPt.teks), tanpaPt.teks.slice(0, 90));

const nolPt = await daftar({ companyId: 0, siteId: 0 });
cek("id nol ditolak", nolPt.status === 400, `HTTP ${nolPt.status}`);

console.log("--- Modul 3: site milik PT lain ditolak ---");
const daftarPublik = await (await fetch(`${ALAMAT}/api/public/sites`)).json() as {
  companies: Array<{ id: number }>;
  sites: Array<{ id: number; company_id: number }>;
};
const pasanganSalah = daftarPublik.sites.find((s) =>
  daftarPublik.companies.some((c) => c.id !== s.company_id),
);
if (pasanganSalah) {
  const ptLain = daftarPublik.companies.find((c) => c.id !== pasanganSalah.company_id);
  if (ptLain) {
    const silang = await daftar({ companyId: ptLain.id, siteId: pasanganSalah.id });
    cek("site milik PT lain -> ditolak", silang.status === 400, `HTTP ${silang.status}`);
  } else {
    cek("site milik PT lain -> ditolak", true, "dilewati: hanya satu PT di basis data uji");
  }
} else {
  cek("site milik PT lain -> ditolak", true, "dilewati: data uji tidak punya pasangan silang");
}

console.log("--- Modul 4: pasangan yang BENAR tetap diterima ---");
const siteSah = daftarPublik.sites[0];
if (siteSah) {
  const sah = await daftar({ companyId: siteSah.company_id, siteId: siteSah.id });
  cek("PT dan site yang benar -> 201", sah.status === 201, `HTTP ${sah.status}`);
  cek("statusnya menunggu persetujuan Admin",
    /[Mm]enunggu persetujuan/.test(sah.teks), sah.teks.slice(0, 90));
} else {
  cek("PT dan site yang benar -> 201", false, "tidak ada site aktif di basis data uji");
}

console.log("--- Modul 5: penjaga ada di kode ---");
const server = readFileSync(join("server", "index.ts"), "utf8");
cek("tidak ada lagi jatuh-ke-1 untuk companyId",
  !/const cid = Number\(companyId\) \|\| 1;/.test(server));
cek("tidak ada lagi jatuh-ke-1 untuk siteId",
  !/const sid = siteId \? Number\(siteId\) : 1;/.test(server));
cek("keberadaan perusahaan diperiksa",
  /SELECT id FROM companies WHERE id = \?/.test(server));
cek("site diperiksa harus milik PT itu dan aktif",
  /SELECT id FROM sites WHERE id = \? AND company_id = \? AND is_active = 1/.test(server));

const halamanMasuk = readFileSync(join("src", "pages", "login.tsx"), "utf8");
cek("formulir menarik pilihan ke data nyata saat daftar PT tiba",
  /const adaPt = res\.companies\.some\(\(c\) => String\(c\.id\) === regCompanyId\)/.test(halamanMasuk));
cek("site ikut disesuaikan bila yang tersimpan tidak ada",
  /if \(!adaSite\) setRegSiteId\(siteMilikPt\[0\] \? String\(siteMilikPt\[0\]\.id\) : ""\)/.test(halamanMasuk));
cek("ganti PT ikut mengganti site",
  /const ptBaru = event\.target\.value;[\s\S]{0,260}setRegSiteId\(/.test(halamanMasuk));

/* Akun uji tidak boleh menumpuk di basis data lokal. */
{
  const db = new Database("data/patroli.db");
  db.prepare(
    `DELETE FROM users WHERE full_name = 'Petugas Uji' AND email LIKE 'uji%@contoh.test'
       AND approval_status = 'pending'`,
  ).run();
  db.close();
}

console.log(gagal === 0 ? "\nSEMUA UJI DAFTAR PETUGAS LULUS" : `\n${gagal} UJI GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
