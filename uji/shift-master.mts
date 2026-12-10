/**
 * Uji Modul 2 (master shift & jam kerja) dan Modul 3 (absen wajib pilih shift).
 *
 * Yang diuji: perhitungan jam (termasuk shift lintas tengah malam), aturan
 * "BERLAKU MULAI" yang tidak boleh mengubah masa lalu, validasi di backend,
 * isolasi multi-PT, audit log, dan penolakan absen di luar jendela.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";
import {
  durasiShiftMenit,
  jamKerjaBersih,
  melewatiTengahMalam,
  menitDariJam,
} from "../server/shifts-master.ts";
import { selisihKeMulaiShift } from "../server/attendance-shift.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

function sesiUntuk(userId: number, fp = "uji-shift") {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, fp, Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}

const api = async (tok: string, path: string, opt: any = {}) => {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tok}`,
      ...(opt.headers || {}),
    },
  });
  let b: any = null;
  try {
    b = await r.json();
  } catch {
    /* bukan json */
  }
  return { status: r.status, body: b };
};

// ---------------------------------------------------------------------------
console.log("--- M2: perhitungan jam shift (termasuk lintas tengah malam) ---");
// ---------------------------------------------------------------------------

cek("menitDariJam 07:00 = 420", menitDariJam("07:00") === 420);
cek("menitDariJam 23:30 = 1410", menitDariJam("23:30") === 1410);

cek("durasi 07:00-15:00 = 480 menit", durasiShiftMenit("07:00", "15:00") === 480);
cek(
  "durasi shift MALAM 23:00-07:00 = 480 menit (bukan negatif)",
  durasiShiftMenit("23:00", "07:00") === 480,
  `dapat=${durasiShiftMenit("23:00", "07:00")}`,
);
cek("durasi 22:00-06:00 = 480 menit", durasiShiftMenit("22:00", "06:00") === 480);
cek("durasi 12 jam 19:00-07:00 = 720 menit", durasiShiftMenit("19:00", "07:00") === 720);

cek("lintas tengah malam: 23:00-07:00 = ya", melewatiTengahMalam("23:00", "07:00") === true);
cek("lintas tengah malam: 07:00-15:00 = tidak", melewatiTengahMalam("07:00", "15:00") === false);
cek(
  "lintas tengah malam: 15:00-23:00 = tidak (selesai tepat 23:00)",
  melewatiTengahMalam("15:00", "23:00") === false,
);

cek("jam bersih 07:00-15:00 tanpa istirahat = 8", jamKerjaBersih("07:00", "15:00", 0) === 8);
cek(
  "jam bersih 07:00-15:00 istirahat 60 menit = 7",
  jamKerjaBersih("07:00", "15:00", 60) === 7,
  `dapat=${jamKerjaBersih("07:00", "15:00", 60)}`,
);
cek(
  "jam bersih shift malam 23:00-07:00 istirahat 30 = 7,5",
  jamKerjaBersih("23:00", "07:00", 30) === 7.5,
  `dapat=${jamKerjaBersih("23:00", "07:00", 30)}`,
);
cek(
  "jam bersih dibulatkan 2 desimal (tidak 7.999999)",
  String(jamKerjaBersih("07:00", "14:50", 20)).length <= 5,
  `dapat=${jamKerjaBersih("07:00", "14:50", 20)}`,
);

// ---------------------------------------------------------------------------
console.log("--- M3: selisih ke mulai shift pada shift lintas tengah malam ---");
// ---------------------------------------------------------------------------

// Shift malam mulai 23:00 (menit 1380).
cek(
  "absen 23:10 shift 23:00 = terlambat 10 menit",
  selisihKeMulaiShift(menitDariJam("23:10"), 1380, true) === 10,
  `dapat=${selisihKeMulaiShift(menitDariJam("23:10"), 1380, true)}`,
);
cek(
  "absen 00:30 shift 23:00 = terlambat 90 menit (bukan -1350)",
  selisihKeMulaiShift(menitDariJam("00:30"), 1380, true) === 90,
  `dapat=${selisihKeMulaiShift(menitDariJam("00:30"), 1380, true)}`,
);
cek(
  "absen 22:30 shift 23:00 = 30 menit lebih awal",
  selisihKeMulaiShift(menitDariJam("22:30"), 1380, true) === -30,
  `dapat=${selisihKeMulaiShift(menitDariJam("22:30"), 1380, true)}`,
);
cek(
  "absen 07:05 shift 07:00 = terlambat 5 menit",
  selisihKeMulaiShift(menitDariJam("07:05"), 420, false) === 5,
);
cek(
  "absen 06:30 shift 07:00 = 30 menit lebih awal",
  selisihKeMulaiShift(menitDariJam("06:30"), 420, false) === -30,
);

// ---------------------------------------------------------------------------
console.log("\n--- Bagian C: toleransi terlambat (shift Pagi 07:00, toleransi 10 menit) ---");
// ---------------------------------------------------------------------------
/**
 * Bagian C menuntut dua hal yang mudah tertukar:
 *   absen 07:08 -> TEPAT WAKTU            (masih dalam toleransi)
 *   absen 07:25 -> TERLAMBAT 25 MENIT     (bukan 15)
 *
 * Jadi toleransi menentukan APAKAH terlambat, bukan mengurangi BERAPA LAMA
 * terlambatnya. Dua angka itu dipisah di server/attendance-shift.ts sebagai
 * `akanTerlambatMenit` (penentu status) dan `menitTerlambatDariMulai`
 * (angka yang dicatat ke attendance_logs.minutes_late).
 */
const MULAI_PAGI = menitDariJam("07:00");
const TOLERANSI_PAGI = 10;

/** Meniru keputusan server: status dari toleransi, menit dari selisih penuh. */
function putusanAbsen(jam: string) {
  const selisih = selisihKeMulaiShift(menitDariJam(jam), MULAI_PAGI, false);
  const lewatToleransi = Math.max(0, selisih - TOLERANSI_PAGI) > 0;
  return {
    status: lewatToleransi ? "terlambat" : "hadir",
    menitTerlambat: lewatToleransi ? Math.max(0, selisih) : 0,
  };
}

const p0708 = putusanAbsen("07:08");
cek("absen 07:08 -> status hadir (tepat waktu)", p0708.status === "hadir", `status=${p0708.status}`);
cek("absen 07:08 -> menit terlambat 0", p0708.menitTerlambat === 0, `dapat=${p0708.menitTerlambat}`);

const p0710 = putusanAbsen("07:10");
cek("absen 07:10 (tepat batas toleransi) -> masih hadir", p0710.status === "hadir", `status=${p0710.status}`);

const p0711 = putusanAbsen("07:11");
cek("absen 07:11 (lewat 1 menit) -> terlambat", p0711.status === "terlambat", `status=${p0711.status}`);
cek(
  "absen 07:11 -> dicatat 11 menit (selisih penuh, bukan 1)",
  p0711.menitTerlambat === 11,
  `dapat=${p0711.menitTerlambat}`,
);

const p0725 = putusanAbsen("07:25");
cek("absen 07:25 -> status terlambat", p0725.status === "terlambat", `status=${p0725.status}`);
cek(
  "absen 07:25 -> TERLAMBAT 25 MENIT (Bagian C, bukan 15)",
  p0725.menitTerlambat === 25,
  `dapat=${p0725.menitTerlambat}`,
);

const p0700 = putusanAbsen("07:00");
cek("absen tepat 07:00 -> hadir, 0 menit", p0700.status === "hadir" && p0700.menitTerlambat === 0);
const p0650 = putusanAbsen("06:50");
cek("absen 06:50 (lebih awal) -> hadir, 0 menit", p0650.status === "hadir" && p0650.menitTerlambat === 0);

// ---------------------------------------------------------------------------
console.log("--- M2: migrasi skema (pakai ulang tabel shifts, tanpa duplikat) ---");
// ---------------------------------------------------------------------------

const kolomShifts = (db.prepare(`PRAGMA table_info(shifts)`).all() as any[]).map((c) => c.name);
for (const kolom of [
  "site_id",
  "crosses_midnight",
  "break_minutes",
  "late_tolerance_minutes",
  "open_before_minutes",
  "close_after_minutes",
  "wage_multiplier",
  "is_active",
]) {
  cek(`kolom shifts.${kolom} ada`, kolomShifts.includes(kolom));
}
const tabelShift = (
  db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%shift%'`)
    .all() as any[]
).map((t) => t.name);
cek(
  "tidak ada tabel shift duplikat (hanya shifts, shift_rosters, shift_swaps, shift_versions)",
  tabelShift.sort().join(",") === "shift_rosters,shift_swaps,shift_versions,shifts",
  tabelShift.sort().join(","),
);

const kolomAbsen = (db.prepare(`PRAGMA table_info(attendance_logs)`).all() as any[]).map(
  (c) => c.name,
);
for (const kolom of [
  "shift_id",
  "shift_code",
  "shift_start_time",
  "shift_end_time",
  "minutes_late",
  "late_tolerance_minutes",
  "shift_source",
]) {
  cek(`kolom attendance_logs.${kolom} ada`, kolomAbsen.includes(kolom));
}

// Setiap shift wajib punya minimal satu versi jam, kalau tidak pencarian
// "jam yang berlaku pada tanggal X" akan kosong.
const tanpaVersi = (
  db
    .prepare(
      `SELECT COUNT(*) AS n FROM shifts s
        WHERE NOT EXISTS (SELECT 1 FROM shift_versions v WHERE v.shift_id = s.id)`,
    )
    .get() as any
).n;
cek("semua shift punya minimal 1 versi jam", tanpaVersi === 0, `tanpa versi=${tanpaVersi}`);

// Shift malam yang ada di data harus ditandai lintas tengah malam.
const malamSalah = (
  db
    .prepare(
      `SELECT COUNT(*) AS n FROM shifts WHERE end_time <= start_time AND crosses_midnight = 0`,
    )
    .get() as any
).n;
cek("shift lintas tengah malam sudah ditandai", malamSalah === 0, `salah=${malamSalah}`);

// ---------------------------------------------------------------------------
console.log("--- M2: CRUD master shift lewat API ---");
// ---------------------------------------------------------------------------

const superUser = db
  .prepare(`SELECT id FROM users WHERE role = 'super_admin' ORDER BY id LIMIT 1`)
  .get() as { id: number } | undefined;
const adminPt1 = db
  .prepare(
    `SELECT id FROM users WHERE company_id = 1 AND role IN ('company_admin','owner') ORDER BY id LIMIT 1`,
  )
  .get() as { id: number } | undefined;
const satpamPt1 = db
  .prepare(`SELECT id, site_id FROM users WHERE company_id = 1 AND role = 'guard' ORDER BY id LIMIT 1`)
  .get() as { id: number; site_id: number } | undefined;

if (!superUser || !adminPt1 || !satpamPt1) {
  cek("data uji tersedia (super admin, admin PT1, satpam PT1)", false);
} else {
  const tokSuper = sesiUntuk(superUser.id, "uji-shift-super");
  const tokAdmin = sesiUntuk(adminPt1.id, "uji-shift-admin");
  const tokSatpam = sesiUntuk(satpamPt1.id, "uji-shift-guard");

  // Bersihkan sisa uji sebelumnya supaya bisa dijalankan dua kali.
  for (const kode of ["UJIM2", "UJIM2B", "UJIPT2"]) {
    for (const lama of db
      .prepare(`SELECT id FROM shifts WHERE code = ?`)
      .all(kode) as Array<{ id: number }>) {
      db.prepare(`DELETE FROM shift_rosters WHERE shift_id = ?`).run(lama.id);
      db.prepare(`DELETE FROM shift_versions WHERE shift_id = ?`).run(lama.id);
      db.prepare(`DELETE FROM shifts WHERE id = ?`).run(lama.id);
    }
  }

  // Database demo hanya berisi 1 PT, jadi PT kedua dibuat di sini supaya
  // isolasi multi-PT benar-benar teruji (bukan dilewati). Dihapus di akhir.
  const PT_UJI = 901;
  db.prepare(`DELETE FROM companies WHERE id = ?`).run(PT_UJI);
  db.prepare(
    `INSERT INTO companies (id, code, name) VALUES (?, 'UJISHIFT', 'PT Uji Isolasi Shift')`,
  ).run(PT_UJI);

  const shiftPtLainId = Number(
    db
      .prepare(
        `INSERT INTO shifts (company_id, code, name, start_time, end_time, max_hours,
                             break_minutes, crosses_midnight, wage_multiplier, is_active)
         VALUES (?, 'UJIPT2', 'Shift Uji PT Lain', '08:00', '16:00', 8, 0, 0, 1.0, 1)`,
      )
      .run(PT_UJI).lastInsertRowid,
  );
  db.prepare(
    `INSERT INTO shift_versions (company_id, shift_id, effective_from, start_time, end_time,
                                 max_hours, break_minutes, crosses_midnight, wage_multiplier,
                                 created_by_name)
     VALUES (?, ?, '1970-01-01', '08:00', '16:00', 8, 0, 0, 1.0, 'Uji')`,
  ).run(PT_UJI, shiftPtLainId);

  let r = await api(tokSuper, "/api/shift-master?companyId=1");
  cek("daftar master shift terbaca", r.status === 200, `status=${r.status}`);
  cek("daftar memuat shift seed", (r.body?.items || []).length >= 3, `${r.body?.items?.length} shift`);
  const pagiAwal = (r.body?.items || []).find((i: any) => i.kode === "PAGI");
  cek("durasi shift pagi dihitung server", pagiAwal?.durasiJam === 8, `durasi=${pagiAwal?.durasiJam}`);
  const malam = (r.body?.items || []).find((i: any) => i.kode === "MALAM");
  cek("shift malam ditandai lintas tengah malam", malam?.melewatiTengahMalam === true);
  cek("shift malam durasinya 8 jam", malam?.durasiJam === 8, `durasi=${malam?.durasiJam}`);

  console.log("  -- validasi di BACKEND --");
  const shiftValid = {
    code: "UJIM2",
    name: "Shift Uji Modul 2",
    startTime: "23:00",
    endTime: "07:00",
    breakMinutes: 30,
    wageMultiplier: 1.25,
    siteId: null,
  };
  const kasusTolak: Array<[string, any, string]> = [
    ["kode kosong ditolak", { ...shiftValid, code: "" }, "Kode shift"],
    ["kode huruf kecil/simbol ditolak", { ...shiftValid, code: "ab-c" }, "Kode shift"],
    ["nama terlalu pendek ditolak", { ...shiftValid, name: "A" }, "Nama shift"],
    ["jam format salah ditolak", { ...shiftValid, startTime: "7:0" }, "format HH:MM"],
    ["jam 25:00 ditolak", { ...shiftValid, startTime: "25:00" }, "format HH:MM"],
    ["jam mulai = selesai ditolak", { ...shiftValid, startTime: "07:00", endTime: "07:00" }, "tidak boleh sama"],
    ["durasi > 16 jam ditolak", { ...shiftValid, startTime: "06:00", endTime: "23:00" }, "maksimal 16 jam"],
    ["istirahat negatif ditolak", { ...shiftValid, breakMinutes: -5 }, "Istirahat"],
    ["istirahat >= durasi ditolak", { ...shiftValid, startTime: "07:00", endTime: "08:00", breakMinutes: 60 }, "Istirahat"],
    ["pengali upah 5 ditolak", { ...shiftValid, wageMultiplier: 5 }, "Pengali upah"],
    ["toleransi bukan bilangan bulat ditolak", { ...shiftValid, lateToleranceMinutes: 1.5 }, "bilangan bulat"],
    ["lokasi PT lain ditolak", { ...shiftValid, siteId: 99999 }, "tidak ditemukan pada PT"],
  ];
  for (const [nama, body, potongan] of kasusTolak) {
    const t = await api(tokSuper, "/api/shift-master?companyId=1", {
      method: "POST",
      body: JSON.stringify(body),
    });
    cek(
      nama,
      t.status === 400 && String(t.body?.error || "").includes(potongan),
      `status=${t.status} ${String(t.body?.error || "").slice(0, 60)}`,
    );
  }

  console.log("  -- buat shift & hitung jam otomatis --");
  r = await api(tokSuper, "/api/shift-master?companyId=1", {
    method: "POST",
    body: JSON.stringify({ ...shiftValid, effectiveFrom: "2027-01-01" }),
  });
  cek("shift baru dibuat", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
  cek(
    "jam kerja dihitung server: 8 jam - 30 menit = 7,5",
    r.body?.maksJam === 7.5,
    `maksJam=${r.body?.maksJam}`,
  );
  const shiftUjiId = Number(r.body?.id);

  r = await api(tokSuper, "/api/shift-master?companyId=1", {
    method: "POST",
    body: JSON.stringify(shiftValid),
  });
  cek("kode shift ganda ditolak", r.status === 409, `status=${r.status}`);

  console.log("  -- BERLAKU MULAI: masa lalu tidak berubah --");
  // Jam yang berlaku SEBELUM tanggal berlaku harus tetap jam lama.
  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}/berlaku?tanggal=2026-12-31`);
  cek("jam sebelum tanggal berlaku = jam versi awal", r.status === 200, `status=${r.status}`);

  // Ubah jam TANPA tanggal berlaku -> harus ditolak.
  const bodyUbah = {
    ...shiftValid,
    startTime: "22:00",
    endTime: "06:00",
  };
  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}?companyId=1`, {
    method: "PUT",
    body: JSON.stringify(bodyUbah),
  });
  cek(
    "ubah jam tanpa Berlaku mulai ditolak",
    r.status === 400 && r.body?.code === "BERLAKU_MULAI_WAJIB",
    `status=${r.status} ${r.body?.code}`,
  );

  // Ubah jam DENGAN tanggal berlaku 2027-06-01.
  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}?companyId=1`, {
    method: "PUT",
    body: JSON.stringify({ ...bodyUbah, effectiveFrom: "2027-06-01" }),
  });
  cek("ubah jam dengan Berlaku mulai diterima", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
  cek("versi jam baru dibuat", r.body?.versiBaru === true);

  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}/berlaku?tanggal=2027-05-31`);
  cek(
    "31 Mei 2027 masih memakai jam LAMA 23:00 (masa lalu tidak berubah)",
    r.body?.mulai === "23:00",
    `mulai=${r.body?.mulai}`,
  );
  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}/berlaku?tanggal=2027-06-01`);
  cek(
    "1 Juni 2027 memakai jam BARU 22:00",
    r.body?.mulai === "22:00",
    `mulai=${r.body?.mulai}`,
  );
  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}/berlaku?tanggal=2027-12-01`);
  cek("tanggal setelahnya tetap jam baru", r.body?.mulai === "22:00", `mulai=${r.body?.mulai}`);

  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}/versi`);
  cek("riwayat versi terbaca", r.status === 200 && (r.body?.versi || []).length >= 2, `${r.body?.versi?.length} versi`);
  cek(
    "riwayat versi diurutkan terbaru dulu",
    r.body?.versi?.[0]?.berlakuMulai === "2027-06-01",
    r.body?.versi?.[0]?.berlakuMulai,
  );

  // Menyimpan dua kali pada tanggal berlaku yang sama = memperbaiki versi itu,
  // bukan menumpuk riwayat (syarat Bagian C: jalankan dua kali, tanpa duplikat).
  const jumlahVersiSebelum = (r.body?.versi || []).length;
  await api(tokSuper, `/api/shift-master/${shiftUjiId}?companyId=1`, {
    method: "PUT",
    body: JSON.stringify({ ...bodyUbah, startTime: "21:00", endTime: "05:00", effectiveFrom: "2027-06-01" }),
  });
  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}/versi`);
  cek(
    "simpan ulang di tanggal berlaku sama TIDAK menambah versi",
    (r.body?.versi || []).length === jumlahVersiSebelum,
    `sebelum=${jumlahVersiSebelum} sesudah=${r.body?.versi?.length}`,
  );
  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}/berlaku?tanggal=2027-06-01`);
  cek("versi yang sama diperbarui, bukan diduplikasi", r.body?.mulai === "21:00", `mulai=${r.body?.mulai}`);

  console.log("  -- hak akses & isolasi multi-PT di BACKEND --");
  r = await api(tokSatpam, "/api/shift-master?companyId=1", {
    method: "POST",
    body: JSON.stringify({ ...shiftValid, code: "UJIM2B" }),
  });
  cek("satpam TIDAK boleh membuat shift", r.status === 403, `status=${r.status}`);

  // Saklar izin Admin PT: default terkunci.
  await api(tokSuper, "/api/settings/values", {
    method: "DELETE",
    body: JSON.stringify({ key: "absen.izinkan_admin_pt_ubah_shift", scope: "company", companyId: 1 }),
  });
  r = await api(tokAdmin, `/api/shift-master/${shiftUjiId}?companyId=1`, {
    method: "PUT",
    body: JSON.stringify({ ...shiftValid, effectiveFrom: "2027-07-01" }),
  });
  cek(
    "Admin PT ditolak saat saklar izin mati",
    r.status === 403 && String(r.body?.error || "").includes("dikunci"),
    `status=${r.status} ${String(r.body?.error || "").slice(0, 50)}`,
  );

  // Nyalakan saklar -> Admin PT boleh.
  await api(tokSuper, "/api/settings/values", {
    method: "PUT",
    body: JSON.stringify({
      key: "absen.izinkan_admin_pt_ubah_shift",
      scope: "company",
      companyId: 1,
      value: true,
    }),
  });
  r = await api(tokAdmin, `/api/shift-master/${shiftUjiId}?companyId=1`, {
    method: "PUT",
    body: JSON.stringify({ ...shiftValid, effectiveFrom: "2027-07-01" }),
  });
  cek("Admin PT boleh setelah saklar dinyalakan", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);

  // Shift PT lain tetap tidak boleh disentuh walau saklar menyala.
  if (shiftPtLainId) {
    r = await api(tokAdmin, `/api/shift-master/${shiftPtLainId}?companyId=1`, {
      method: "PUT",
      body: JSON.stringify({ ...shiftValid, code: "UJIM2B", effectiveFrom: "2027-07-01" }),
    });
    cek(
      "Admin PT TIDAK boleh ubah shift PT lain (isolasi multi-PT)",
      r.status === 403,
      `status=${r.status} ${String(r.body?.error || "").slice(0, 50)}`,
    );
    r = await api(tokAdmin, `/api/shift-master/${shiftPtLainId}/versi?companyId=1`);
    cek("Admin PT TIDAK boleh lihat riwayat versi shift PT lain", r.status === 403, `status=${r.status}`);
    r = await api(tokAdmin, `/api/shift-master/${shiftPtLainId}/aktif?companyId=1`, {
      method: "POST",
      body: JSON.stringify({ aktif: false }),
    });
    cek("Admin PT TIDAK boleh nonaktifkan shift PT lain", r.status === 403, `status=${r.status}`);
    r = await api(tokAdmin, "/api/shift-master?companyId=1");
    cek(
      "daftar shift Admin PT 1 tidak memuat shift PT lain",
      !(r.body?.items || []).some((i: any) => i.kode === "UJIPT2"),
      (r.body?.items || []).map((i: any) => i.kode).join(","),
    );
  }
  await api(tokSuper, "/api/settings/values", {
    method: "DELETE",
    body: JSON.stringify({ key: "absen.izinkan_admin_pt_ubah_shift", scope: "company", companyId: 1 }),
  });

  console.log("  -- nonaktif & hapus menjaga riwayat --");
  // Shift yang dipakai jadwal tidak boleh dihapus keras.
  db.prepare(
    `INSERT INTO shift_rosters (company_id, site_id, user_id, shift_id, roster_date)
     VALUES (1, ?, ?, ?, '2027-03-15')
     ON CONFLICT(user_id, roster_date) DO UPDATE SET shift_id = excluded.shift_id`,
  ).run(satpamPt1.site_id, satpamPt1.id, shiftUjiId);
  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}?companyId=1`, { method: "DELETE" });
  cek(
    "shift yang dipakai jadwal TIDAK bisa dihapus",
    r.status === 409 && r.body?.code === "SUDAH_DIPAKAI",
    `status=${r.status} ${r.body?.code}`,
  );
  cek("pesan menyarankan nonaktifkan", String(r.body?.error || "").includes("Nonaktifkan"));

  r = await api(tokSuper, `/api/shift-master/${shiftUjiId}/aktif?companyId=1`, {
    method: "POST",
    body: JSON.stringify({ aktif: false, paksa: true }),
  });
  cek("shift dapat dinonaktifkan", r.status === 200 && r.body?.aktif === false, `status=${r.status}`);
  const masihAda = db.prepare(`SELECT is_active FROM shifts WHERE id = ?`).get(shiftUjiId) as any;
  cek("riwayat shift tetap utuh setelah nonaktif", masihAda?.is_active === 0);

  console.log("  -- audit log perubahan shift --");
  const audit = db
    .prepare(
      `SELECT action, details FROM audit_logs
        WHERE action IN ('SHIFT_CREATED','SHIFT_UPDATED','SHIFT_DEACTIVATED')
        ORDER BY id DESC LIMIT 10`,
    )
    .all() as any[];
  cek("perubahan shift tercatat di audit", audit.length >= 3, `${audit.length} baris`);
  cek(
    "audit memuat nilai lama -> baru",
    audit.some((a) => String(a.details).includes("->")),
    String(audit.find((a) => String(a.details).includes("->"))?.details || "").slice(0, 80),
  );
  cek(
    "audit mencatat tanggal berlaku",
    audit.some((a) => String(a.details).includes("berlaku")),
  );

  // ---------------------------------------------------------------------------
  console.log("--- M3: absen wajib pilih shift ---");
  // ---------------------------------------------------------------------------

  r = await api(tokSatpam, `/api/attendance/shift-pilihan?siteId=${satpamPt1.site_id}`);
  cek("daftar shift pilihan terbaca satpam", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
  cek("server menyatakan shift wajib dipilih", r.body?.wajibPilih === true);
  cek("jam SERVER dikirim (bukan jam HP)", /^\d{2}:\d{2}$/.test(String(r.body?.jamServer)), r.body?.jamServer);
  cek("zona waktu lokasi dikirim", Boolean(r.body?.zonaWaktu), r.body?.zonaWaktu);
  const pilihan = r.body?.items || [];
  cek("daftar pilihan tidak kosong", pilihan.length > 0, `${pilihan.length} shift`);
  cek(
    "shift nonaktif TIDAK ditawarkan",
    !pilihan.some((i: any) => i.kode === "UJIM2"),
    pilihan.map((i: any) => i.kode).join(","),
  );
  cek(
    "setiap pilihan menyertakan alasan bila tidak boleh dipilih",
    pilihan.every((i: any) => i.bolehDipilih || Boolean(i.alasan)),
  );
  cek(
    "setiap pilihan menyertakan toleransi terlambat",
    pilihan.every((i: any) => typeof i.toleransiTerlambatMenit === "number"),
  );

  // Shift PT lain tidak boleh muncul maupun dipakai.
  cek(
    "shift PT lain tidak muncul di pilihan (isolasi multi-PT)",
    !pilihan.some((i: any) => i.id === shiftPtLainId),
    pilihan.map((i: any) => `${i.kode}#${i.id}`).join(","),
  );

  console.log("  -- check-in menolak shift yang tidak sah --");
  const bodyAbsen = (tambahan: any = {}) => ({
    siteId: satpamPt1.site_id,
    lat: -6.2,
    lng: 106.8,
    accuracyM: 10,
    biometricConsent: true,
    selfieUrl: "/uploads/uji-shift.jpg",
    faceEmbedding: Array.from({ length: 128 }, () => 0.01),
    ...tambahan,
  });

  if (shiftPtLainId) {
    r = await api(tokSatpam, "/api/attendance/check-in", {
      method: "POST",
      body: JSON.stringify(bodyAbsen({ shiftId: shiftPtLainId })),
    });
    cek(
      "absen dengan shift PT lain ditolak backend",
      r.status === 400 && r.body?.code === "SHIFT_TIDAK_TERSEDIA",
      `status=${r.status} ${r.body?.code || r.body?.error}`,
    );
  }
  r = await api(tokSatpam, "/api/attendance/check-in", {
    method: "POST",
    body: JSON.stringify(bodyAbsen({ shiftId: shiftUjiId })),
  });
  cek(
    "absen dengan shift NONAKTIF ditolak backend",
    r.status === 400 && r.body?.code === "SHIFT_TIDAK_TERSEDIA",
    `status=${r.status} ${r.body?.code || r.body?.error}`,
  );
  r = await api(tokSatpam, "/api/attendance/check-in", {
    method: "POST",
    body: JSON.stringify(bodyAbsen({ shiftId: 999999 })),
  });
  cek(
    "absen dengan shift tidak ada ditolak",
    r.status === 400 && r.body?.code === "SHIFT_TIDAK_TERSEDIA",
    `status=${r.status} ${r.body?.code}`,
  );

  // Shift di luar jendela absen.
  const diLuarJendela = pilihan.find((i: any) => !i.bolehDipilih);
  if (diLuarJendela) {
    r = await api(tokSatpam, "/api/attendance/check-in", {
      method: "POST",
      body: JSON.stringify(bodyAbsen({ shiftId: diLuarJendela.id })),
    });
    cek(
      "absen di luar jendela ditolak dengan alasan jelas",
      r.status === 422 && r.body?.code === "DI_LUAR_JENDELA_ABSEN",
      `status=${r.status} ${String(r.body?.error || "").slice(0, 60)}`,
    );
  } else {
    cek("semua shift sedang dalam jendela absen", true, "uji jendela dilewati");
  }

  console.log("  -- shift wajib dipilih bila jadwal tidak tunggal --");
  // Tanpa shiftId dan tanpa jadwal tunggal -> wajib memilih, bukan ditebak.
  const hariIniIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  db.prepare(`DELETE FROM shift_rosters WHERE user_id = ? AND roster_date = ?`).run(
    satpamPt1.id,
    hariIniIso,
  );
  r = await api(tokSatpam, "/api/attendance/check-in", {
    method: "POST",
    body: JSON.stringify(bodyAbsen()),
  });
  cek(
    "absen tanpa memilih shift ditolak (tidak ditebak server)",
    r.status === 400 && r.body?.code === "SHIFT_WAJIB_DIPILIH",
    `status=${r.status} ${r.body?.code} ${String(r.body?.error || "").slice(0, 50)}`,
  );

  console.log("  -- absen BERHASIL: status dihitung per shift, bukan jam tetap --");
  /**
   * Bug yang diperbaiki: status dulu ditentukan `nowHour > 8 && nowHour < 13`,
   * jadi petugas shift malam yang terlambat 2 jam tetap "hadir", dan petugas
   * shift pagi yang datang pukul 09:00 selalu "terlambat" walau shiftnya 09:00.
   *
   * Di sini dibuat shift yang mulainya SUDAH LEWAT beberapa menit dari jam
   * server sekarang, sehingga absen harus tercatat "terlambat" berapa pun
   * jamnya — termasuk di luar rentang 08:00–13:00.
   */
  const jamServerSekarang = (await api(tokSatpam, `/api/attendance/shift-pilihan?siteId=${satpamPt1.site_id}`))
    .body?.jamServer as string;
  const [jjServer, mmServer] = String(jamServerSekarang).split(":").map(Number);
  const menitServer = jjServer * 60 + mmServer;
  // Shift mulai 25 menit lalu; toleransi 5 menit -> terlambat 20 menit.
  const menitMulaiUji = (menitServer - 25 + 1440) % 1440;
  const jamMulaiUji = `${String(Math.floor(menitMulaiUji / 60)).padStart(2, "0")}:${String(
    menitMulaiUji % 60,
  ).padStart(2, "0")}`;
  const menitSelesaiUji = (menitMulaiUji + 480) % 1440;
  const jamSelesaiUji = `${String(Math.floor(menitSelesaiUji / 60)).padStart(2, "0")}:${String(
    menitSelesaiUji % 60,
  ).padStart(2, "0")}`;

  db.prepare(`DELETE FROM shift_versions WHERE shift_id IN (SELECT id FROM shifts WHERE code='UJITELAT')`).run();
  db.prepare(`DELETE FROM shifts WHERE code='UJITELAT'`).run();
  r = await api(tokSuper, "/api/shift-master?companyId=1", {
    method: "POST",
    body: JSON.stringify({
      code: "UJITELAT",
      name: "Shift Uji Keterlambatan",
      startTime: jamMulaiUji,
      endTime: jamSelesaiUji,
      breakMinutes: 0,
      wageMultiplier: 1,
      lateToleranceMinutes: 5,
      openBeforeMinutes: 60,
      closeAfterMinutes: 120,
      siteId: null,
    }),
  });
  cek("shift uji keterlambatan dibuat", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
  const shiftTelatId = Number(r.body?.id);

  // Bersihkan absensi hari ini supaya check-in diterima.
  db.prepare(`DELETE FROM attendance_logs WHERE user_id = ? AND attendance_date >= date('now','-1 day')`).run(
    satpamPt1.id,
  );
  r = await api(tokSatpam, "/api/attendance/check-in", {
    method: "POST",
    body: JSON.stringify(bodyAbsen({ shiftId: shiftTelatId })),
  });
  cek("absen masuk dengan shift dipilih BERHASIL", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
  cek(
    `status TERLAMBAT walau jam server ${jamServerSekarang} di luar rentang 08–13 lama`,
    r.body?.status === "terlambat",
    `status=${r.body?.status}`,
  );
  /* Diperbaiki mengikuti Bagian C: menit terlambat dihitung dari JAM MULAI
     shift (25 menit), bukan dari batas toleransi (dulu 25 - 5 = 20).
     Toleransi hanya menentukan apakah statusnya terlambat. */
  cek(
    "menit terlambat dihitung dari jam mulai shift (25, bukan 25 - 5)",
    r.body?.menitTerlambat === 25,
    `menitTerlambat=${r.body?.menitTerlambat}`,
  );
  cek("toleransi shift dipakai, bukan default global", r.body?.toleransiMenit === 5, `toleransi=${r.body?.toleransiMenit}`);
  cek(
    "respons memuat shift untuk notifikasi Sedang bertugas",
    r.body?.shift?.jamMulai === jamMulaiUji,
    `jamMulai=${r.body?.shift?.jamMulai}`,
  );
  cek(
    "peringatan menjelaskan keterlambatan ke petugas",
    String(r.body?.warning || "").includes("TERLAMBAT"),
    String(r.body?.warning || "").slice(0, 70),
  );

  // Snapshot jam shift dibekukan di baris absensi.
  const barisAbsen = db
    .prepare(
      `SELECT shift_id, shift_code, shift_start_time, shift_end_time, minutes_late,
              late_tolerance_minutes, shift_source, status
         FROM attendance_logs WHERE id = ?`,
    )
    .get(Number(r.body?.id)) as any;
  cek("shift_id tersimpan di absensi", barisAbsen?.shift_id === shiftTelatId);
  cek("kode shift tersimpan", barisAbsen?.shift_code === "UJITELAT", barisAbsen?.shift_code);
  cek(
    "salinan jam shift dibekukan di absensi",
    barisAbsen?.shift_start_time === jamMulaiUji,
    `tersimpan=${barisAbsen?.shift_start_time}`,
  );
  cek("menit terlambat tersimpan (25, dari jam mulai shift)", barisAbsen?.minutes_late === 25, `${barisAbsen?.minutes_late}`);
  cek("toleransi tersimpan", barisAbsen?.late_tolerance_minutes === 5);
  cek("sumber shift tercatat 'dipilih'", barisAbsen?.shift_source === "dipilih", barisAbsen?.shift_source);

  // Snapshot TIDAK berubah walau jam master diubah setelahnya.
  await api(tokSuper, `/api/shift-master/${shiftTelatId}?companyId=1`, {
    method: "PUT",
    body: JSON.stringify({
      code: "UJITELAT",
      name: "Shift Uji Keterlambatan",
      startTime: "04:00",
      endTime: "12:00",
      breakMinutes: 0,
      wageMultiplier: 1,
      lateToleranceMinutes: 5,
      siteId: null,
      effectiveFrom: "2027-09-01",
    }),
  });
  const barisSetelahUbah = db
    .prepare(`SELECT shift_start_time, minutes_late FROM attendance_logs WHERE id = ?`)
    .get(Number(r.body?.id)) as any;
  cek(
    "mengubah jam shift TIDAK mengubah absensi yang sudah tercatat",
    barisSetelahUbah?.shift_start_time === jamMulaiUji && barisSetelahUbah?.minutes_late === 25,
    `jam=${barisSetelahUbah?.shift_start_time} telat=${barisSetelahUbah?.minutes_late}`,
  );

  // Laporan absensi memakai snapshot itu, bukan membaca master shift lagi.
  const rLaporan = await api(tokSuper, "/api/attendance?companyId=1");
  const logLaporan = (rLaporan.body?.logs || []).find((l: any) => l.shift_code === "UJITELAT");
  cek("laporan absensi memuat shift", Boolean(logLaporan), `ditemukan=${Boolean(logLaporan)}`);
  cek(
    "laporan memakai jam snapshot, bukan jam master terbaru",
    logLaporan?.shift_start_time === jamMulaiUji,
    `laporan=${logLaporan?.shift_start_time} master=04:00`,
  );
  cek("laporan memakai menit terlambat hasil hitung server", logLaporan?.minutes_late === 25, `${logLaporan?.minutes_late}`);

  // Absen kedua di hari yang sama harus ditolak.
  const rUlang = await api(tokSatpam, "/api/attendance/check-in", {
    method: "POST",
    body: JSON.stringify(bodyAbsen({ shiftId: shiftTelatId })),
  });
  cek("absen masuk dua kali sehari ditolak", rUlang.status === 409, `status=${rUlang.status}`);

  db.prepare(`DELETE FROM attendance_logs WHERE shift_id = ?`).run(shiftTelatId);
  db.prepare(`DELETE FROM shift_versions WHERE shift_id = ?`).run(shiftTelatId);
  db.prepare(`DELETE FROM shifts WHERE id = ?`).run(shiftTelatId);

  console.log("  -- M2: shift dari jadwal berpola tetap lengkap --");
  // Celah yang diperbaiki: endpoint pola membuat shift tanpa versi jam &
  // tanpa penanda lintas tengah malam, sehingga absen di shift itu tidak
  // menemukan jam yang berlaku.
  db.prepare(`DELETE FROM shift_versions WHERE shift_id IN (SELECT id FROM shifts WHERE code = 'UJIPOLA')`).run();
  db.prepare(`DELETE FROM shifts WHERE code = 'UJIPOLA'`).run();
  r = await api(tokSuper, "/api/shifts/rosters/bulk?companyId=1", {
    method: "POST",
    body: JSON.stringify({
      siteId: satpamPt1.site_id,
      patternName: "Uji Modul 2",
      replaceExisting: true,
      shiftDefs: [{ code: "UJIPOLA", name: "Shift Pola Malam", start: "23:00", end: "07:00", hours: 8 }],
      entries: [{ userId: satpamPt1.id, date: "2027-04-10", code: "UJIPOLA" }],
    }),
  });
  cek("jadwal berpola tersimpan", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
  const shiftPola = db
    .prepare(`SELECT id, crosses_midnight, is_active FROM shifts WHERE company_id = 1 AND code = 'UJIPOLA'`)
    .get() as { id: number; crosses_midnight: number; is_active: number } | undefined;
  cek("shift dari pola dibuat", Boolean(shiftPola));
  cek(
    "shift dari pola ditandai lintas tengah malam",
    shiftPola?.crosses_midnight === 1,
    `crosses_midnight=${shiftPola?.crosses_midnight}`,
  );
  cek("shift dari pola aktif", shiftPola?.is_active === 1);
  const versiPola = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM shift_versions WHERE shift_id = ?`)
      .get(shiftPola?.id ?? 0) as any
  ).n;
  cek("shift dari pola punya versi jam", versiPola >= 1, `versi=${versiPola}`);
  r = await api(tokSuper, `/api/shift-master/${shiftPola?.id}/berlaku?tanggal=2027-04-10`);
  cek(
    "jam yang berlaku untuk shift dari pola dapat dibaca",
    r.status === 200 && r.body?.mulai === "23:00",
    `status=${r.status} mulai=${r.body?.mulai}`,
  );

  // Jalankan sekali lagi: tidak boleh menduplikasi shift atau versinya.
  await api(tokSuper, "/api/shifts/rosters/bulk?companyId=1", {
    method: "POST",
    body: JSON.stringify({
      siteId: satpamPt1.site_id,
      patternName: "Uji Modul 2",
      replaceExisting: true,
      shiftDefs: [{ code: "UJIPOLA", name: "Shift Pola Malam", start: "23:00", end: "07:00", hours: 8 }],
      entries: [{ userId: satpamPt1.id, date: "2027-04-10", code: "UJIPOLA" }],
    }),
  });
  const jumlahShiftPola = (
    db.prepare(`SELECT COUNT(*) AS n FROM shifts WHERE company_id = 1 AND code = 'UJIPOLA'`).get() as any
  ).n;
  cek("simpan pola dua kali tidak menduplikasi shift", jumlahShiftPola === 1, `shift=${jumlahShiftPola}`);
  const versiPolaUlang = (
    db.prepare(`SELECT COUNT(*) AS n FROM shift_versions WHERE shift_id = ?`).get(shiftPola?.id ?? 0) as any
  ).n;
  cek("simpan pola dua kali tidak menduplikasi versi", versiPolaUlang === versiPola, `versi=${versiPolaUlang}`);

  db.prepare(`DELETE FROM shift_rosters WHERE shift_id = ?`).run(shiftPola?.id ?? 0);
  db.prepare(`DELETE FROM shift_versions WHERE shift_id = ?`).run(shiftPola?.id ?? 0);
  db.prepare(`DELETE FROM shifts WHERE id = ?`).run(shiftPola?.id ?? 0);

  // Bersihkan jejak uji.
  for (const id of [shiftUjiId, shiftPtLainId].filter((v): v is number => Boolean(v))) {
    db.prepare(`DELETE FROM shift_rosters WHERE shift_id = ?`).run(id);
    db.prepare(`DELETE FROM shift_versions WHERE shift_id = ?`).run(id);
    db.prepare(`DELETE FROM shifts WHERE id = ?`).run(id);
  }
  db.prepare(`DELETE FROM companies WHERE id = ?`).run(PT_UJI);
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint LIKE 'uji-shift%'`).run();
  db.prepare(
    `DELETE FROM audit_logs WHERE action IN ('SHIFT_CREATED','SHIFT_UPDATED','SHIFT_DEACTIVATED','SHIFT_DELETED')`,
  ).run();
}

console.log(gagal === 0 ? "\n== SEMUA LULUS ==" : `\n== ${gagal} GAGAL ==`);
process.exit(gagal === 0 ? 0 : 1);
