#!/usr/bin/env node
/**
 * Tata ulang PT & site akun migrasi sesuai Excel revisi (mis.
 * "data migrasi - siap tambah banyak_rev1.xlsx").
 *
 * Berbeda dengan impor-migrasi.mjs, skrip ini TIDAK membuat ulang akun yang
 * sudah ada: akun dicocokkan lewat email lalu DIPINDAHKAN ke PT & site baru,
 * sehingga wajah yang sudah terdaftar, sandi yang sudah diganti, dan riwayat
 * absensi tetap utuh. Yang diperbarui dari Excel: PT, site, nama, NIK, No HP,
 * peran. Kata sandi akun lama TIDAK diubah.
 *
 * - Kolom "Nama Perusahaan Mitra" (atau "Nama PT") = PERUSAHAAN.
 * - Kolom "SITE" = site di dalam perusahaan itu.
 * - Nama PT yang mengandung "CAKRAWALA KARYA" dipetakan ke perusahaan utama
 *   (--utama-id, tempat akun Super Admin) dengan nama --utama-nama.
 * - Site lama dipakai ulang (dipindah + diganti nama, titik GPS ikut) untuk
 *   site baru yang sebagian besar petugasnya berasal dari site lama itu.
 * - Email yang belum terdaftar dibuat sebagai akun baru: sandi awal 1234,
 *   wajib scan wajah lalu ganti sandi.
 * - Perusahaan hasil impor lama yang menjadi kosong (tanpa akun) dihapus.
 * - --reset-wajah: data wajah SEMUA akun (kecuali Super Admin) dikosongkan,
 *   sehingga setiap petugas/supervisor wajib scan wajah ulang saat masuk.
 *
 * MODE RENCANA (default, tidak mengubah apa pun):
 *   node scripts/tata-ulang-pt-site.mjs --file="data migrasi - siap tambah banyak_rev1.xlsx"
 * MODE SIMPAN (database dicadangkan otomatis lebih dulu):
 *   node scripts/tata-ulang-pt-site.mjs --file="..." --apply
 * Hentikan API (pm2 stop cakra-api) sebelum --apply.
 *
 * Berkas Excel berisi data pribadi: JANGAN di-commit ke repo.
 */
import Database from "better-sqlite3";
import XLSX from "xlsx";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const ROOT = process.cwd();
const DB_PATH = path.resolve(ROOT, typeof args.db === "string" ? args.db : path.join("data", "patroli.db"));
const FILE = path.resolve(ROOT, typeof args.file === "string" ? args.file : "data migrasi - siap tambah banyak_rev1.xlsx");
const UTAMA_ID = Number(args["utama-id"] || 1);
const UTAMA_NAMA = String(args["utama-nama"] || "PT. Cakrawala Karya Integrasi").trim();
const SANDI_AWAL = "1234";
const APPLY = Boolean(args.apply);
const RESET_WAJAH = Boolean(args["reset-wajah"]);
const LAT_SEMENTARA = -6.2;
const LNG_SEMENTARA = 106.816666;

const gagal = (pesan) => {
  console.error(`GAGAL: ${pesan}`);
  process.exit(1);
};
if (!fs.existsSync(DB_PATH)) gagal(`Database tidak ditemukan: ${DB_PATH}`);
if (!fs.existsSync(FILE)) gagal(`Berkas Excel tidak ditemukan: ${FILE}`);

const norm = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
const rapi = (v) => String(v ?? "").trim().replace(/\s+/g, " ");
const PERAN = { petugas: "guard", guard: "guard", supervisor: "supervisor", spv: "supervisor" };
/** Ejaan nama PT yang dikoreksi (kunci = norm(nama di Excel)). */
const KOREKSI_PT = {
  "PT FIBER TEKNOLOOGI INOVASI": "PT. Fiber Teknologi Inovasi",
  "PT FIBER TEKNOLOGI INOVASI": "PT. Fiber Teknologi Inovasi",
};
const namaPt = (mentah) => {
  const n = norm(mentah);
  if (n.includes("CAKRAWALA KARYA")) return { nama: UTAMA_NAMA, utama: true };
  return { nama: KOREKSI_PT[n] || rapi(mentah), utama: false };
};

/* ---------- Baca Excel ---------- */
const wb = XLSX.readFile(FILE, { cellDates: false });
const sheet = wb.Sheets["Pengguna"] || wb.Sheets[wb.SheetNames[0]];
const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
const judul = (aoa[0] || []).map((h) => String(h).trim().toLowerCase());
const kol = (...nama) => nama.map((n) => judul.indexOf(n)).find((i) => i >= 0) ?? -1;
const K = {
  nik: kol("nik"),
  nama: kol("nama lengkap"),
  email: kol("email"),
  hp: kol("no hp"),
  sandi: kol("kata sandi"),
  pt: kol("nama perusahaan mitra", "nama pt", "perusahaan"),
  site: kol("site"),
  peran: kol("peran"),
};
for (const k of ["nik", "nama", "email", "pt", "site", "peran"]) if (K[k] < 0) gagal(`Kolom "${k}" tidak ada di berkas.`);

const masalah = [];
const catatan = [];
const baris = [];
const emailFile = new Set();
aoa.slice(1).forEach((r, i) => {
  const no = i + 2;
  const email = rapi(r[K.email]).toLowerCase();
  if (!email && !rapi(r[K.nama])) return;
  const pt = namaPt(r[K.pt]);
  const b = {
    no,
    nik: rapi(r[K.nik]).replace(/\s/g, ""),
    nama: rapi(r[K.nama]),
    email,
    hp: K.hp >= 0 ? rapi(r[K.hp]) : "",
    sandi: (K.sandi >= 0 ? String(r[K.sandi] ?? "").trim() : "") || SANDI_AWAL,
    pt: pt.nama,
    ptUtama: pt.utama,
    site: rapi(r[K.site]),
    peran: PERAN[rapi(r[K.peran]).toLowerCase() || "petugas"],
  };
  const g = [];
  if (!b.nik) g.push("NIK kosong");
  if (!b.nama) g.push("nama kosong");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) g.push(`email tidak valid "${b.email}"`);
  if (!b.pt) g.push("PT kosong");
  if (!b.site) g.push("site kosong");
  if (!b.peran) g.push(`peran "${r[K.peran]}" tidak dikenal`);
  if (emailFile.has(b.email)) g.push("email ganda di berkas");
  if (g.length) return masalah.push(`baris ${no} (${b.nama || b.email}): ${g.join(", ")} — dilewati`);
  if (!/^\d{16}$/.test(b.nik)) catatan.push(`baris ${no} (${b.nama}): NIK "${b.nik}" bukan 16 digit — tetap disimpan, mohon dicek`);
  emailFile.add(b.email);
  baris.push(b);
});

/* ---------- Bandingkan dengan database ---------- */
const db = new Database(DB_PATH, { readonly: !APPLY });
db.pragma("foreign_keys = ON");
if (!db.prepare("PRAGMA table_info(users)").all().some((c) => c.name === "must_change_password")) {
  gagal("Kolom users.must_change_password belum ada. Jalankan API versi terbaru sekali, lalu ulangi.");
}
const utama = db.prepare("SELECT id, code, name FROM companies WHERE id = ?").get(UTAMA_ID);
if (!utama) gagal(`Perusahaan utama #${UTAMA_ID} tidak ditemukan.`);

const akunDb = db.prepare(
  `SELECT u.id, u.company_id, u.site_id, u.nik, u.full_name, u.phone, u.role, s.name AS site_name
     FROM users u LEFT JOIN sites s ON s.id = u.site_id WHERE LOWER(u.email) = ?`,
);
const nikDipakai = db.prepare("SELECT id FROM users WHERE nik = ? AND id <> ?");
for (const b of baris) {
  b.lama = akunDb.get(b.email) || null;
  if (b.lama?.role === "super_admin") {
    masalah.push(`baris ${b.no} (${b.nama}): akun Super Admin tidak dipindah — dilewati`);
    b.lewati = true;
    continue;
  }
  const nikBentrok = nikDipakai.get(b.nik, b.lama?.id ?? -1);
  if (nikBentrok) {
    if (b.lama) {
      catatan.push(`baris ${b.no} (${b.nama}): NIK ${b.nik} sudah dipakai akun lain — NIK lama dipertahankan`);
      b.nik = b.lama.nik;
    } else {
      masalah.push(`baris ${b.no} (${b.nama}): NIK ${b.nik} sudah dipakai akun lain — akun baru dilewati`);
      b.lewati = true;
    }
  }
}
const aktif = baris.filter((b) => !b.lewati);

/* Rencana perusahaan. */
const perusahaanDb = db.prepare("SELECT id, code, name FROM companies").all();
const rencanaPt = new Map(); // norm(nama) -> { nama, company, utama, sites: Map }
for (const b of aktif) {
  const k = b.ptUtama ? "__UTAMA__" : norm(b.pt);
  if (!rencanaPt.has(k)) {
    const company = b.ptUtama
      ? utama
      : perusahaanDb.find((c) => c.id !== UTAMA_ID && norm(c.name) === norm(b.pt)) || null;
    rencanaPt.set(k, { nama: b.pt, company, utama: b.ptUtama, sites: new Map() });
  }
  const pt = rencanaPt.get(k);
  const ks = norm(b.site);
  if (!pt.sites.has(ks)) pt.sites.set(ks, { nama: b.site, akun: [], siteLama: null, siteAda: null });
  pt.sites.get(ks).akun.push(b);
}

/* Site lama yang bisa dipakai ulang: asal mayoritas akun site baru. Bila satu site lama diincar beberapa site baru,
   site baru dengan akun terbanyak yang mendapatkannya. */
const incaran = new Map(); // siteLamaId -> [{ site, jumlah }]
for (const pt of rencanaPt.values()) {
  for (const s of pt.sites.values()) {
    // Site bernama sama yang SUDAH ada di perusahaan tujuan dipakai langsung.
    if (pt.company) {
      s.siteAda =
        db.prepare("SELECT id, name FROM sites WHERE company_id = ? AND UPPER(name) = UPPER(?)").get(pt.company.id, s.nama) ||
        null;
      if (s.siteAda) continue;
    }
    // Site lama asal mayoritas petugas site baru ini.
    const hitung = new Map();
    for (const bb of s.akun) {
      const id = bb.lama?.site_id;
      if (id) hitung.set(id, (hitung.get(id) || 0) + 1);
    }
    const [idLama, jumlah] = [...hitung].sort((x, y) => y[1] - x[1])[0] || [];
    if (!idLama) continue;
    if (!incaran.has(idLama)) incaran.set(idLama, []);
    incaran.get(idLama).push({ site: s, jumlah });
  }
}
for (const [idLama, daftar] of incaran) {
  daftar.sort((a, b) => b.jumlah - a.jumlah);
  const lama = db.prepare("SELECT id, company_id, name, location_source FROM sites WHERE id = ?").get(idLama);
  if (lama) daftar[0].site.siteLama = lama;
}

/* Perusahaan yang akan kosong setelah pemindahan (kandidat hapus): hanya
   perusahaan asal akun yang dipindah, bukan perusahaan lain di database. */
const idTujuan = new Set([...rencanaPt.values()].map((p) => p.company?.id).filter(Boolean));
const asalPt = new Set(aktif.map((b) => b.lama?.company_id).filter(Boolean));
const emailPindah = new Set(aktif.filter((b) => b.lama).map((b) => b.email));
const akanKosong = [...asalPt]
  .filter((id) => id !== UTAMA_ID && !idTujuan.has(id))
  .map((id) => {
    const c = db.prepare("SELECT id, name FROM companies WHERE id = ?").get(id);
    const sisa = db
      .prepare("SELECT email FROM users WHERE company_id = ?")
      .all(id)
      .filter((u) => !emailPindah.has(String(u.email || "").toLowerCase()));
    return { ...c, sisa: sisa.length };
  });

/* ---------- Tampilkan rencana ---------- */
console.log("================ RENCANA TATA ULANG PT & SITE ================");
console.log(`Database : ${DB_PATH}`);
console.log(`Berkas   : ${FILE}`);
const pindah = aktif.filter((b) => b.lama).length;
console.log(`Akun di berkas: ${baris.length} | dipindah/diperbarui: ${pindah} | akun BARU: ${aktif.length - pindah}\n`);
for (const pt of rencanaPt.values()) {
  const status = pt.company
    ? `pakai #${pt.company.id}${pt.company.name !== pt.nama ? ` (ganti nama dari "${pt.company.name}")` : ""}`
    : "PT BARU";
  console.log(`■ ${pt.nama}  [${status}]`);
  for (const s of pt.sites.values()) {
    const st = s.siteAda
      ? `site #${s.siteAda.id} sudah ada`
      : s.siteLama
        ? `pakai ulang site #${s.siteLama.id} "${s.siteLama.name}"${s.siteLama.location_source ? " (titik GPS ikut)" : ""}`
        : "site BARU (titik GPS sementara)";
    console.log(`   - ${s.nama}  [${st}]  ${s.akun.length} akun`);
    for (const b of s.akun) {
      const ubah = [];
      if (!b.lama) ubah.push("AKUN BARU, sandi 1234");
      else {
        if (b.lama.role !== b.peran) ubah.push(`peran ${b.lama.role} → ${b.peran}`);
        if (b.lama.nik !== b.nik) ubah.push(`NIK ${b.lama.nik} → ${b.nik}`);
        if (b.lama.full_name !== b.nama) ubah.push("nama");
      }
      console.log(`       ${b.nama} <${b.email}>${ubah.length ? `  (${ubah.join("; ")})` : ""}`);
    }
  }
}
if (akanKosong.length) {
  console.log("\nPerusahaan lama yang DIHAPUS (kosong setelah dipindah):");
  for (const c of akanKosong) {
    console.log(`   - #${c.id} ${c.name}${c.sisa ? `  — DIBATALKAN: masih ada ${c.sisa} akun lain` : ""}`);
  }
}
const takTercantum = db
  .prepare("SELECT email, full_name, company_id FROM users WHERE role <> 'super_admin' AND company_id IN (" +
    [...new Set([...idTujuan, ...asalPt])].map(Number).join(",") + ")")
  .all()
  .filter((u) => !emailFile.has(String(u.email || "").toLowerCase()));
if (takTercantum.length) {
  console.log(`\nAkun di database yang TIDAK ada di berkas (tidak diubah): ${takTercantum.length}`);
  for (const u of takTercantum.slice(0, 15)) console.log(`   - ${u.full_name} <${u.email}> (PT #${u.company_id})`);
}
const jumlahWajah = db
  .prepare(
    `SELECT COUNT(*) n FROM users WHERE role <> 'super_admin'
       AND (face_embedding IS NOT NULL OR face_enrollment_url IS NOT NULL)`,
  )
  .get().n;
console.log(
  RESET_WAJAH
    ? `\nReset wajah: data wajah ${jumlahWajah} akun DIKOSONGKAN — semua wajib scan wajah ulang saat masuk.`
    : `\nData wajah: ${jumlahWajah} akun sudah punya wajah (TIDAK diubah; tambahkan --reset-wajah untuk mengosongkan).`,
);
if (masalah.length) {
  console.log("\nDilewati:");
  for (const m of masalah) console.log(`   ${m}`);
}
if (catatan.length) {
  console.log("\nCatatan:");
  for (const m of catatan) console.log(`   ${m}`);
}

if (!APPLY) {
  console.log("\nMode RENCANA — belum ada yang disimpan. Tambahkan --apply untuk menyimpan.");
  process.exit(0);
}
if (!aktif.length) gagal("Tidak ada akun yang bisa diproses.");

/* ---------- Simpan ---------- */
const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
const cadangan = path.join(path.dirname(DB_PATH), `patroli-sebelum-tata-ulang-${stamp}.db`);
db.pragma("wal_checkpoint(TRUNCATE)");
fs.copyFileSync(DB_PATH, cadangan);
console.log(`\nCadangan database: ${cadangan}`);

const hash = (p) => {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(p, salt, 64).toString("hex")}`;
};
const kodeUnik = (nama) => {
  const dasar = norm(nama).replace(/^PT\s+/, "").replace(/\s+/g, "").slice(0, 10) || "PT";
  let kode = dasar;
  let n = 2;
  while (db.prepare("SELECT 1 FROM companies WHERE code = ?").get(kode)) kode = `${dasar.slice(0, 8)}${n++}`;
  return kode;
};
const kodeSiteUnik = (companyId) => {
  let n = 1;
  while (db.prepare("SELECT 1 FROM sites WHERE company_id = ? AND code = ?").get(companyId, `SITE${n}`)) n++;
  return `SITE${n}`;
};
const DEMO_KODE = new Set(["GARDA-ID", "SENTOSA-KWS"]);

// Tabel yang menyimpan company_id + user_id: ikut dipindah bersama akunnya.
const tabelAkun = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
  .all()
  .map((t) => t.name)
  .filter((t) => t !== "users")
  .filter((t) => {
    const k = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
    return k.includes("company_id") && k.includes("user_id");
  });
const tabelSite = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
  .all()
  .map((t) => t.name)
  .filter((t) => db.prepare(`PRAGMA table_info("${t}")`).all().some((c) => c.name === "site_id"));

// Tabel yang menyimpan company_id + site_id: ikut pindah bila site dipakai ulang
// (checkpoint, jadwal, dsb.) supaya tidak terhapus bersama perusahaan lama.
const tabelSitePt = tabelSite.filter((t) =>
  db.prepare(`PRAGMA table_info("${t}")`).all().some((c) => c.name === "company_id"),
);
const idPtAkhir = new Set();
const idSiteDipakai = new Set();

const hasil = { ptBaru: 0, siteBaru: 0, sitePakaiUlang: 0, akunPindah: 0, akunBaru: 0, ptDihapus: 0, siteDihapus: 0 };
db.transaction(() => {
  for (const pt of rencanaPt.values()) {
    let companyId = pt.company?.id;
    if (!companyId) {
      companyId = Number(
        db.prepare("INSERT INTO companies (code, name, address) VALUES (?, ?, NULL)").run(kodeUnik(pt.nama), pt.nama).lastInsertRowid,
      );
      hasil.ptBaru++;
    } else if (pt.company.name !== pt.nama) {
      const kode = DEMO_KODE.has(pt.company.code) ? kodeUnik(pt.nama) : pt.company.code;
      db.prepare("UPDATE companies SET name = ?, code = ? WHERE id = ?").run(pt.nama, kode, companyId);
    }
    idPtAkhir.add(companyId);
    for (const s of pt.sites.values()) {
      let siteId = s.siteAda?.id;
      if (!siteId && s.siteLama) {
        siteId = s.siteLama.id;
        const kode = s.siteLama.company_id === companyId
          ? db.prepare("SELECT code FROM sites WHERE id = ?").get(siteId).code
          : kodeSiteUnik(companyId);
        db.prepare("UPDATE sites SET company_id = ?, name = ?, code = ? WHERE id = ?").run(companyId, s.nama, kode, siteId);
        if (s.siteLama.company_id !== companyId) {
          for (const t of tabelSitePt) {
            if (t === "users") continue;
            db.prepare(`UPDATE "${t}" SET company_id = ? WHERE site_id = ?`).run(companyId, siteId);
          }
        }
        hasil.sitePakaiUlang++;
      }
      if (!siteId) {
        siteId = Number(
          db
            .prepare(
              `INSERT INTO sites (company_id, code, name, address, timezone, lat, lng, geofence_radius_m, location_source)
               VALUES (?, ?, ?, '-', 'WIB', ?, ?, 150, NULL)`,
            )
            .run(companyId, kodeSiteUnik(companyId), s.nama, LAT_SEMENTARA, LNG_SEMENTARA).lastInsertRowid,
        );
        hasil.siteBaru++;
      }
      idSiteDipakai.add(siteId);
      for (const b of s.akun) {
        if (b.lama) {
          db.prepare(
            "UPDATE users SET company_id = ?, site_id = ?, full_name = ?, nik = ?, phone = ?, role = ? WHERE id = ?",
          ).run(companyId, siteId, b.nama, b.nik, b.hp || b.lama.phone, b.peran, b.lama.id);
          if (b.lama.company_id !== companyId) {
            for (const t of tabelAkun) {
              db.prepare(`UPDATE "${t}" SET company_id = ? WHERE user_id = ?`).run(companyId, b.lama.id);
            }
          }
          hasil.akunPindah++;
        } else {
          db.prepare(
            `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role,
                                approval_status, is_active, must_change_password)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1, 1)`,
          ).run(companyId, siteId, b.nik, b.nama, b.email, b.hp, hash(b.sandi), b.peran);
          hasil.akunBaru++;
        }
      }
    }
  }

  for (const c of akanKosong) {
    if (c.sisa) continue;
    const sisa = db.prepare("SELECT COUNT(*) n FROM users WHERE company_id = ?").get(c.id).n;
    if (sisa) continue;
    db.prepare("DELETE FROM companies WHERE id = ?").run(c.id);
    hasil.ptDihapus++;
  }

  // Site di perusahaan tujuan yang kini tidak dipakai & tanpa riwayat apa pun.
  for (const id of idPtAkhir) {
    for (const s of db.prepare("SELECT id FROM sites WHERE company_id = ?").all(id)) {
      if (idSiteDipakai.has(s.id)) continue;
      const ref = tabelSite.some((t) => db.prepare(`SELECT 1 FROM "${t}" WHERE site_id = ? LIMIT 1`).get(s.id));
      if (ref) continue;
      db.prepare("DELETE FROM sites WHERE id = ?").run(s.id);
      hasil.siteDihapus++;
    }
  }

  if (RESET_WAJAH) {
    hasil.wajahDireset = db
      .prepare(
        `UPDATE users SET face_embedding = NULL, face_enrollment_url = NULL
          WHERE role <> 'super_admin'
            AND (face_embedding IS NOT NULL OR face_enrollment_url IS NOT NULL)`,
      )
      .run().changes;
  }

  const rusak = db.pragma("foreign_key_check");
  if (rusak.length) throw new Error(`Relasi data rusak (${rusak.length} baris), semua perubahan dibatalkan.`);
})();

console.log(
  `\nSelesai: ${hasil.ptBaru} PT baru, ${hasil.siteBaru} site baru, ${hasil.sitePakaiUlang} site lama dipakai ulang, ` +
    `${hasil.akunPindah} akun dipindah/diperbarui, ${hasil.akunBaru} akun baru, ` +
    `${hasil.ptDihapus} PT lama dihapus, ${hasil.siteDihapus} site kosong dihapus` +
    (RESET_WAJAH ? `, data wajah ${hasil.wajahDireset || 0} akun direset.` : "."),
);
console.log(
  (RESET_WAJAH ? "Akun lama: sandi TIDAK berubah; wajah WAJIB discan ulang." : "Akun lama: sandi & wajah TIDAK berubah.") +
    " Akun baru: sandi 1234, wajib scan wajah lalu ganti sandi.",
);
console.log("PENTING: site BARU masih bertitik GPS sementara — tandai lokasinya di Pengaturan > Site.");
console.log("Nyalakan kembali API: pm2 start cakra-api");
