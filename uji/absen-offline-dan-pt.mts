/**
 * Uji permintaan: import jadwal "absen cakra", mode shift manual/sesuai jadwal
 * per PT, kasbon aktif/nonaktif per PT, dan absen OFFLINE.
 *
 * Absen offline: HP menyimpan absen saat tanpa sinyal lalu mengirimnya
 * belakangan dengan `waktuOffline`. Server harus memakai waktu itu (bukan
 * waktu terima), membatasi umurnya, menolak waktu di masa depan, dan
 * menolak bila admin mematikan absen offline.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";
import { bacaBarisExcel, cocokkanPersonel, petakanKode, SHIFT_CAKRA } from "../src/lib/jadwal-cakra.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const FP = "uji-offline-pt";
function sesiUntuk(userId: number, fp = FP) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, fp, Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}

const api = async (tok: string, path: string, opt: any = {}) => {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, ...(opt.headers || {}) },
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
console.log("--- Import jadwal: pemetaan kode & pembacaan Excel ---");
// ---------------------------------------------------------------------------
cek("O = libur", petakanKode("O").code === null && petakanKode("O").dikenal);
cek("P = PREG (08–16)", petakanKode("p").code === "PREG");
cek("S = SIANG (15–23)", petakanKode("S").code === "SIANG");
cek("M = MALAM (23–07)", petakanKode("M").code === "MALAM");
cek("12P = P12 (07–19)", petakanKode("12P").code === "P12" && petakanKode("12 p").code === "P12");
cek("12M = M12 (19–07)", petakanKode("12M").code === "M12");
cek("DN tidak dikenal (peringatan)", petakanKode("DN").dikenal === false && petakanKode("DN").code === null);
cek(
  "jam shift standar sesuai keterangan",
  SHIFT_CAKRA.map((s) => `${s.kodeFile}:${s.start}-${s.end}`).join(",") ===
    "P:08:00-16:00,S:15:00-23:00,M:23:00-07:00,12P:07:00-19:00,12M:19:00-07:00",
);

const hari = Array.from({ length: 31 }, (_, i) => String(i + 1));
const pola = ["12P", "12P", "O", "12M", "12M", "O", "S"];
const rows: unknown[][] = [
  ["JADWAL ABSEN CAKRA BULAN Desember 2026"],
  [],
  ["No", "Nama", "Jabatan", ...hari, "Total"],
  ["1", "Agus R.B.", "Danru", ...hari.map((_, i) => pola[i % pola.length]), "200"],
  ["2", "Dedi Susanto", "Anggota", ...hari.map((_, i) => (i % 2 ? "M" : "O")), "120"],
  ["", "Keterangan: O off, S sore"],
];
const hasil = bacaBarisExcel(rows);
cek("bulan/tahun terbaca dari judul", hasil.bulan === 12 && hasil.tahun === 2026, `${hasil.bulan}/${hasil.tahun}`);
cek("31 hari", hasil.jumlahHari === 31);
cek("2 baris petugas (baris keterangan diabaikan)", hasil.baris.length === 2, `${hasil.baris.length}`);
cek("kode tanggal 4 = 12M", hasil.baris[0]?.kode[3] === "12M", hasil.baris[0]?.kode[3]);
cek("jabatan terbaca", hasil.baris[1]?.jabatan === "Anggota");
const cocok = cocokkanPersonel("DEDI SUSANTO", [
  { id: 7, full_name: "Dedi Susanto" },
  { id: 8, full_name: "Edi Fajar" },
]);
cek("nama dicocokkan ke personel", (cocok as any)?.id === 7 || (cocok as any)?.[0]?.id === 7, JSON.stringify(cocok));

// ---------------------------------------------------------------------------
const superUser = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' ORDER BY id LIMIT 1`).get() as
  | { id: number }
  | undefined;
const adminPt1 = db
  .prepare(`SELECT id FROM users WHERE company_id = 1 AND role IN ('company_admin','owner') ORDER BY id LIMIT 1`)
  .get() as { id: number } | undefined;
const satpam = db
  .prepare(`SELECT id, site_id FROM users WHERE company_id = 1 AND role = 'guard' ORDER BY id LIMIT 1`)
  .get() as { id: number; site_id: number } | undefined;

if (!superUser || !adminPt1 || !satpam) {
  cek("data uji tersedia (super admin, admin PT1, satpam PT1)", false);
} else {
  const tokSuper = sesiUntuk(superUser.id);
  const tokAdmin = sesiUntuk(adminPt1.id);
  const tokSatpam = sesiUntuk(satpam.id);
  const hapusSetting = (key: string) =>
    api(tokSuper, "/api/settings/values", {
      method: "DELETE",
      body: JSON.stringify({ key, scope: "company", companyId: 1 }),
    });

  // -------------------------------------------------------------------------
  console.log("--- Kasbon aktif/nonaktif per PT (khusus Super Admin) ---");
  // -------------------------------------------------------------------------
  let r = await api(tokAdmin, "/api/settings/values", {
    method: "PUT",
    body: JSON.stringify({ key: "modul.kasbon_aktif", scope: "company", companyId: 1, value: false }),
  });
  cek("admin PT TIDAK boleh mematikan kasbon", r.status === 403, `status=${r.status}`);
  r = await api(tokSuper, "/api/settings/values", {
    method: "PUT",
    body: JSON.stringify({ key: "modul.kasbon_aktif", scope: "company", companyId: 1, value: false }),
  });
  cek("super admin mematikan kasbon PT1", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
  r = await api(tokSatpam, "/api/auth/me");
  const izin = r.body?.user?.permissions ?? r.body?.permissions ?? {};
  cek(
    "izin kasbon petugas dicabut saat kasbon PT nonaktif",
    !Object.entries(izin).some(([k, v]) => k.startsWith("kasbon.") && v === true),
    JSON.stringify(Object.fromEntries(Object.entries(izin).filter(([k]) => k.startsWith("kasbon.")))),
  );
  r = await api(tokSatpam, "/api/kasbon");
  cek("endpoint kasbon ditolak (403) saat nonaktif", r.status === 403, `status=${r.status}`);
  await hapusSetting("modul.kasbon_aktif");
  r = await api(tokSatpam, "/api/kasbon");
  cek("kasbon kembali bisa dibuka setelah diaktifkan", r.status === 200, `status=${r.status}`);

  // -------------------------------------------------------------------------
  console.log("--- Mode shift Manual / Sesuai jadwal + import jadwal ---");
  // -------------------------------------------------------------------------
  r = await api(tokAdmin, "/api/settings/values", {
    method: "PUT",
    body: JSON.stringify({ key: "absen.mode_pilih_shift", scope: "company", companyId: 1, value: "TERJADWAL" }),
  });
  cek("admin PT TIDAK boleh mengubah mode shift", r.status === 403, `status=${r.status}`);

  r = await api(tokSuper, "/api/shifts/standar?companyId=1", { method: "POST", body: "{}" });
  cek("pasang shift standar Cakra", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
  const shiftBaru: string[] = r.body?.dibuat ?? [];
  const semuaStandar = [...shiftBaru, ...(r.body?.sudahAda ?? [])];
  cek(
    "kelima shift standar tersedia",
    ["PREG", "SIANG", "MALAM", "P12", "M12"].every((k) => semuaStandar.includes(k)),
    semuaStandar.join(","),
  );
  const pagiReg = db
    .prepare(`SELECT v.start_time, v.end_time FROM shift_versions v JOIN shifts s ON s.id = v.shift_id
               WHERE s.company_id = 1 AND s.code = 'PREG' ORDER BY v.effective_from DESC LIMIT 1`)
    .get() as any;
  cek("P = 08:00–16:00", pagiReg?.start_time === "08:00" && pagiReg?.end_time === "16:00", JSON.stringify(pagiReg));

  const tanggal = (await api(tokSatpam, `/api/attendance/shift-pilihan?siteId=${satpam.site_id}`)).body?.tanggal as string;
  const rosterLama = db
    .prepare(`SELECT * FROM shift_rosters WHERE user_id = ? AND roster_date = ?`)
    .all(satpam.id, tanggal) as Array<Record<string, unknown>>;

  r = await api(tokSuper, "/api/settings/values", {
    method: "PUT",
    body: JSON.stringify({ key: "absen.mode_pilih_shift", scope: "company", companyId: 1, value: "TERJADWAL" }),
  });
  cek("super admin set mode SESUAI JADWAL", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);

  // Simulasi hasil import: petugas dijadwalkan 12M (Malam 12 jam) hari ini.
  r = await api(tokSuper, "/api/shifts/rosters/bulk", {
    method: "POST",
    body: JSON.stringify({
      companyId: 1,
      siteId: satpam.site_id,
      shiftDefs: SHIFT_CAKRA.map(({ code, name, start, end, hours }) => ({ code, name, start, end, hours })),
      entries: [{ userId: satpam.id, date: tanggal, code: "M12" }],
      replaceExisting: true,
      patternName: "Import uji",
    }),
  });
  cek("simpan hasil import (bulk)", r.status === 200 || r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
  r = await api(tokSatpam, `/api/attendance/shift-pilihan?siteId=${satpam.site_id}`);
  const terjadwal = (r.body?.items ?? []).filter((i: any) => i.terjadwal);
  cek("mode yang dipakai absen = TERJADWAL", r.body?.mode === "TERJADWAL", r.body?.mode);
  cek(
    "hasil import langsung berlaku: shift terjadwal = M12",
    terjadwal.length === 1 && terjadwal[0].kode === "M12",
    terjadwal.map((i: any) => i.kode).join(","),
  );

  // Bersihkan: kembalikan jadwal & mode semula.
  db.prepare(`DELETE FROM shift_rosters WHERE user_id = ? AND roster_date = ?`).run(satpam.id, tanggal);
  for (const row of rosterLama) {
    const kol = Object.keys(row);
    db.prepare(`INSERT INTO shift_rosters (${kol.join(",")}) VALUES (${kol.map(() => "?").join(",")})`).run(
      ...kol.map((k) => row[k] as any),
    );
  }
  await hapusSetting("absen.mode_pilih_shift");

  // -------------------------------------------------------------------------
  console.log("--- Mode JADWAL BERPOLA: pilihan absen = kode PT (S, M, 12P, 12M) ---");
  // -------------------------------------------------------------------------
  r = await api(tokSatpam, `/api/attendance/shift-pilihan?siteId=${satpam.site_id}`);
  const kodeBerpola: string[] = (r.body?.items ?? []).map((i: any) => String(i.kode));
  cek("mode bawaan = BEBAS (berpola)", r.body?.mode === "BEBAS", r.body?.mode);
  cek(
    "kode PT S/M/12P/12M ditawarkan",
    ["SIANG", "MALAM", "P12", "M12"].every((k) => kodeBerpola.includes(k)),
    kodeBerpola.join(","),
  );
  cek(
    "shift bawaan non-kode (PAGI 07–15, P reguler, REG) TIDAK ditawarkan",
    !kodeBerpola.some((k) => ["PAGI", "PREG", "REG"].includes(k)),
    kodeBerpola.join(","),
  );
  const nama12p = (r.body?.items ?? []).find((i: any) => i.kode === "P12")?.nama;
  cek("nama tampil memakai kode jadwal (12P · ...)", String(nama12p).startsWith("12P"), String(nama12p));

  // -------------------------------------------------------------------------
  console.log("--- Absen OFFLINE (waktu asli dari HP) ---");
  // -------------------------------------------------------------------------
  const jamServer = String(
    (await api(tokSatpam, `/api/attendance/shift-pilihan?siteId=${satpam.site_id}`)).body?.jamServer,
  );
  const [jj, mm] = jamServer.split(":").map(Number);
  const mulai = (jj * 60 + mm - 25 + 1440) % 1440;
  const jamMulai = `${String(Math.floor(mulai / 60)).padStart(2, "0")}:${String(mulai % 60).padStart(2, "0")}`;
  const selesai = (mulai + 480) % 1440;
  const jamSelesai = `${String(Math.floor(selesai / 60)).padStart(2, "0")}:${String(selesai % 60).padStart(2, "0")}`;
  db.prepare(`DELETE FROM shift_versions WHERE shift_id IN (SELECT id FROM shifts WHERE code='UJIOFF')`).run();
  db.prepare(`DELETE FROM shifts WHERE code='UJIOFF'`).run();
  r = await api(tokSuper, "/api/shift-master?companyId=1", {
    method: "POST",
    body: JSON.stringify({
      code: "UJIOFF",
      name: "Shift Uji Offline",
      startTime: jamMulai,
      endTime: jamSelesai,
      breakMinutes: 0,
      wageMultiplier: 1,
      lateToleranceMinutes: 5,
      openBeforeMinutes: 60,
      closeAfterMinutes: 120,
      siteId: null,
    }),
  });
  cek("shift uji offline dibuat", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
  const shiftId = Number(r.body?.id);

  const absenLama = db
    .prepare(`SELECT * FROM attendance_logs WHERE user_id = ? AND attendance_date >= date('now','-2 day')`)
    .all(satpam.id) as Array<Record<string, unknown>>;
  db.prepare(`DELETE FROM attendance_logs WHERE user_id = ? AND attendance_date >= date('now','-2 day')`).run(satpam.id);

  const body = (tambahan: any = {}) => ({
    siteId: satpam.site_id,
    shiftId,
    lat: -6.2,
    lng: 106.8,
    accuracyM: 10,
    biometricConsent: true,
    selfieUrl: "/uploads/uji-offline.jpg",
    faceEmbedding: Array.from({ length: 128 }, () => 0.01),
    ...tambahan,
  });
  const masuk = (tambahan: any) =>
    api(tokSatpam, "/api/attendance/check-in", { method: "POST", body: JSON.stringify(body(tambahan)) });

  r = await masuk({ waktuOffline: "bukan-tanggal" });
  cek("waktu offline tidak valid ditolak (400)", r.status === 400 && r.body?.code === "OFFLINE_WAKTU", `status=${r.status}`);
  r = await masuk({ waktuOffline: new Date(Date.now() + 10 * 60_000).toISOString() });
  cek("waktu offline di masa depan ditolak", r.status === 400 && r.body?.code === "OFFLINE_WAKTU", `status=${r.status}`);
  r = await masuk({ waktuOffline: new Date(Date.now() - 30 * 3_600_000).toISOString() });
  cek(
    "absen offline lebih dari 24 jam ditolak",
    r.status === 422 && r.body?.code === "OFFLINE_KEDALUWARSA",
    `status=${r.status} ${r.body?.code}`,
  );

  await api(tokSuper, "/api/settings/values", {
    method: "PUT",
    body: JSON.stringify({ key: "absen.izinkan_offline", scope: "company", companyId: 1, value: false }),
  });
  const waktuOffline = new Date(Date.now() - 10 * 60_000);
  r = await masuk({ waktuOffline: waktuOffline.toISOString() });
  cek("absen offline ditolak bila admin mematikannya", r.status === 403 && r.body?.code === "OFFLINE_DIMATIKAN", `status=${r.status}`);
  await hapusSetting("absen.izinkan_offline");

  r = await masuk({ waktuOffline: waktuOffline.toISOString() });
  cek("absen masuk offline DITERIMA", r.status === 201 && r.body?.offline === true, `status=${r.status} ${r.body?.error || ""}`);
  // Shift mulai 25 menit lalu, absen 10 menit lalu → terlambat 15 menit
  // (dihitung dari waktu absen di HP, bukan waktu terima di server = 25).
  cek(
    "keterlambatan dihitung dari waktu absen di HP (15, bukan 25)",
    r.body?.menitTerlambat === 15,
    `menitTerlambat=${r.body?.menitTerlambat}`,
  );
  const baris = db
    .prepare(`SELECT check_in_at, is_offline FROM attendance_logs WHERE id = ?`)
    .get(Number(r.body?.id)) as any;
  const selisihDetik = Math.abs(Date.parse(String(baris?.check_in_at).replace(" ", "T") + "Z") - waktuOffline.getTime()) / 1000;
  cek("check_in_at = waktu offline", selisihDetik < 2, `tersimpan=${baris?.check_in_at} selisih=${selisihDetik}s`);
  cek("ditandai is_offline = 1", baris?.is_offline === 1);

  const waktuPulang = new Date(Date.now() - 2 * 60_000);
  r = await api(tokSatpam, "/api/attendance/check-out", {
    method: "POST",
    body: JSON.stringify({ lat: -6.2, lng: 106.8, accuracyM: 10, waktuOffline: waktuPulang.toISOString() }),
  });
  cek("absen pulang offline DITERIMA", r.status === 200 && r.body?.offline === true, `status=${r.status} ${r.body?.error || ""}`);
  const barisPulang = db
    .prepare(`SELECT check_out_at, check_out_offline FROM attendance_logs WHERE id = ?`)
    .get(Number(r.body?.id)) as any;
  const selisihPulang =
    Math.abs(Date.parse(String(barisPulang?.check_out_at).replace(" ", "T") + "Z") - waktuPulang.getTime()) / 1000;
  cek("check_out_at = waktu offline", selisihPulang < 2, `tersimpan=${barisPulang?.check_out_at}`);
  cek("ditandai check_out_offline = 1", barisPulang?.check_out_offline === 1);

  const audit = db
    .prepare(`SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'ATTENDANCE_CHECK_IN' AND details LIKE '[OFFLINE %' AND entity_id = ?`)
    .get(Number(r.body?.id)) as any;
  cek("audit mencatat absen sebagai OFFLINE", Number(audit?.n) >= 1, `n=${audit?.n}`);

  // Bersihkan & kembalikan absensi semula.
  db.prepare(`DELETE FROM attendance_logs WHERE user_id = ? AND shift_id = ?`).run(satpam.id, shiftId);
  db.prepare(`DELETE FROM attendance_logs WHERE user_id = ? AND attendance_date >= date('now','-2 day')`).run(satpam.id);
  for (const row of absenLama) {
    const kol = Object.keys(row);
    db.prepare(`INSERT INTO attendance_logs (${kol.join(",")}) VALUES (${kol.map(() => "?").join(",")})`).run(
      ...kol.map((k) => row[k] as any),
    );
  }
  db.prepare(`DELETE FROM shift_versions WHERE shift_id = ?`).run(shiftId);
  db.prepare(`DELETE FROM shifts WHERE id = ?`).run(shiftId);
  // Shift standar yang baru dibuat oleh uji ini dihapus lagi.
  for (const kode of shiftBaru) {
    const row = db.prepare(`SELECT id FROM shifts WHERE company_id = 1 AND code = ?`).get(kode) as any;
    if (!row) continue;
    const dipakai = db.prepare(`SELECT COUNT(*) AS n FROM attendance_logs WHERE shift_id = ?`).get(row.id) as any;
    if (Number(dipakai?.n) > 0) continue;
    db.prepare(`DELETE FROM shift_rosters WHERE shift_id = ?`).run(row.id);
    db.prepare(`DELETE FROM shift_versions WHERE shift_id = ?`).run(row.id);
    db.prepare(`DELETE FROM shifts WHERE id = ?`).run(row.id);
  }
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
}

// ---------------------------------------------------------------------------
console.log("--- Mode absen per SITE (pilih berpola / import di Jadwal & Roster) ---");
// ---------------------------------------------------------------------------
{
  const superU = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' ORDER BY id LIMIT 1`).get() as any;
  // Site kedua sementara supaya terbukti site lain tidak ikut berubah.
  db.prepare(`DELETE FROM sites WHERE company_id = 1 AND code = 'UJI-MODE-SITE'`).run();
  const siteSementara = Number(
    db
      .prepare(`INSERT INTO sites (company_id, code, name, address, lat, lng) VALUES (1, 'UJI-MODE-SITE', 'Site Uji Mode', '-', -6.2, 106.8)`)
      .run().lastInsertRowid,
  );
  const siteAsli = db.prepare(`SELECT id FROM sites WHERE company_id = 1 AND id <> ? ORDER BY id LIMIT 1`).get(siteSementara) as any;
  const duaSite = siteAsli ? [{ id: siteAsli.id as number }, { id: siteSementara }] : [];
  const satpamSite = duaSite[0]
    ? (db.prepare(`SELECT id FROM users WHERE company_id = 1 AND role = 'guard' ORDER BY id LIMIT 1`).get() as any)
    : null;
  if (!superU || duaSite.length < 2 || !satpamSite) {
    cek("data uji mode per site tersedia (2 site PT1)", false);
  } else {
    const tokS = sesiUntuk(superU.id);
    const tokG = sesiUntuk(satpamSite.id);
    const [s1, s2] = duaSite;
    let r = await api(tokS, "/api/settings/values", {
      method: "PUT",
      body: JSON.stringify({ key: "absen.mode_pilih_shift", scope: "site", companyId: 1, siteId: s1.id, value: "TERJADWAL" }),
    });
    cek("super admin memilih Import untuk satu site", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
    const m1 = (await api(tokG, `/api/attendance/shift-pilihan?siteId=${s1.id}`)).body?.mode;
    const m2 = (await api(tokG, `/api/attendance/shift-pilihan?siteId=${s2.id}`)).body?.mode;
    cek("site itu absen SESUAI JADWAL", m1 === "TERJADWAL", m1);
    cek("site lain di PT yang sama tetap seperti biasa", m2 === "BEBAS", m2);
    r = await api(tokS, `/api/settings/values?companyId=1&siteId=${s1.id}`);
    const it = (r.body?.items ?? []).find((i: any) => i.key === "absen.mode_pilih_shift");
    cek("mode per site terbaca di halaman Jadwal", it?.value === "TERJADWAL", JSON.stringify(it?.value));
    await api(tokS, "/api/settings/values", {
      method: "DELETE",
      body: JSON.stringify({ key: "absen.mode_pilih_shift", scope: "site", companyId: 1, siteId: s1.id }),
    });
    const m3 = (await api(tokG, `/api/attendance/shift-pilihan?siteId=${s1.id}`)).body?.mode;
    cek("kembali ke berpola = absen seperti biasa", m3 === "BEBAS", m3);

    // Tombol "Simpan" di Jadwal & Roster: pengelola jadwal (Danru/Admin/Owner/
    // Super Admin) menyimpan mode site lewat endpoint khusus jadwal.
    const kelolaShift = db
      .prepare(`SELECT id FROM users WHERE company_id = 1 AND role IN ('supervisor','company_admin','owner') AND is_active = 1 ORDER BY CASE role WHEN 'supervisor' THEN 0 ELSE 1 END, id LIMIT 1`)
      .get() as any;
    if (kelolaShift) {
      const tokK = sesiUntuk(kelolaShift.id);
      r = await api(tokK, "/api/shifts/mode-site", { method: "PUT", body: JSON.stringify({ siteId: s1.id, mode: "TERJADWAL" }) });
      cek("Danru/Admin PT BOLEH menyimpan mode Import untuk site", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
      r = await api(tokK, `/api/shifts/mode-site?siteId=${s1.id}`);
      cek("  mode tersimpan terbaca kembali", r.body?.mode === "TERJADWAL", r.body?.mode);
      const m4 = (await api(tokG, `/api/attendance/shift-pilihan?siteId=${s1.id}`)).body?.mode;
      cek("  absen site itu ikut SESUAI JADWAL", m4 === "TERJADWAL", m4);
      r = await api(tokK, "/api/shifts/mode-site", { method: "PUT", body: JSON.stringify({ siteId: s1.id, mode: "BEBAS" }) });
      cek("Danru/Admin PT BOLEH menyimpan mode Berpola", r.status === 200 && r.body?.mode === "BEBAS", `status=${r.status}`);
      r = await api(tokK, "/api/shifts/mode-site", { method: "PUT", body: JSON.stringify({ siteId: s1.id, mode: "ACAK" }) });
      cek("  mode tidak dikenal ditolak", r.status === 400, `status=${r.status}`);
    }
    r = await api(tokG, "/api/shifts/mode-site", { method: "PUT", body: JSON.stringify({ siteId: s1.id, mode: "TERJADWAL" }) });
    cek("karyawan TIDAK boleh mengubah mode jadwal", r.status === 403, `status=${r.status}`);
    const situsPtLain = db.prepare(`SELECT id FROM sites WHERE company_id <> 1 ORDER BY id LIMIT 1`).get() as any;
    if (kelolaShift && situsPtLain) {
      r = await api(sesiUntuk(kelolaShift.id), "/api/shifts/mode-site", { method: "PUT", body: JSON.stringify({ siteId: situsPtLain.id, mode: "TERJADWAL" }) });
      cek("pengelola PT TIDAK boleh mengubah mode site PT lain", r.status === 404 || r.status === 403, `status=${r.status}`);
    }
    await api(tokS, "/api/settings/values", {
      method: "DELETE",
      body: JSON.stringify({ key: "absen.mode_pilih_shift", scope: "site", companyId: 1, siteId: s1.id }),
    });
    db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  }
  db.prepare(`DELETE FROM sites WHERE id = ?`).run(siteSementara);
}

// ---------------------------------------------------------------------------
console.log("--- Karyawan hanya melihat jadwal site-nya sendiri ---");
// ---------------------------------------------------------------------------
{
  const g = db
    .prepare(`SELECT id, site_id FROM users WHERE company_id = 1 AND role = 'guard' AND site_id IS NOT NULL ORDER BY id LIMIT 1`)
    .get() as any;
  const siteLain = g ? (db.prepare(`SELECT id FROM sites WHERE company_id = 1 AND id <> ? ORDER BY id LIMIT 1`).get(g.site_id) as any) : null;
  const shiftAda = db.prepare(`SELECT id FROM shifts WHERE company_id = 1 AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
  const orangLain = g ? (db.prepare(`SELECT id FROM users WHERE company_id = 1 AND id <> ? AND role IN ('guard','supervisor') ORDER BY id LIMIT 1`).get(g.id) as any) : null;
  if (!g || !shiftAda || !orangLain) {
    cek("data uji batas jadwal karyawan tersedia", false);
  } else {
    // Satu roster di site LAIN milik orang lain: tidak boleh terlihat karyawan.
    let siteSementara: number | null = null;
    const siteUji = siteLain?.id ?? (siteSementara = Number(
      db.prepare(`INSERT INTO sites (company_id, code, name, address, lat, lng) VALUES (1, 'UJI-BATAS-SITE', 'Site Uji Batas', '-', -6.2, 106.8)`).run().lastInsertRowid,
    ));
    const rosterLain = Number(
      db.prepare(`INSERT INTO shift_rosters (company_id, site_id, user_id, shift_id, roster_date) VALUES (1, ?, ?, ?, '2099-01-02')`)
        .run(siteUji, orangLain.id, shiftAda.id).lastInsertRowid,
    );
    const tokG = sesiUntuk(g.id);
    const r = await api(tokG, "/api/shifts");
    const rosters: any[] = r.body?.rosters ?? [];
    cek("karyawan bisa membuka jadwal", r.status === 200, `status=${r.status}`);
    cek(
      "jadwal yang terlihat hanya site-nya sendiri (atau miliknya)",
      rosters.every((x) => Number(x.site_id) === Number(g.site_id) || Number(x.user_id) === Number(g.id)),
      `${rosters.length} baris`,
    );
    cek("roster site lain TIDAK terlihat karyawan", !rosters.some((x) => Number(x.id) === rosterLain));
    const personel: any[] = r.body?.personnel ?? [];
    const sitePersonel = personel.map((p) => Number(p.site_id));
    cek("daftar rekan hanya dari site yang sama", sitePersonel.every((x) => x === Number(g.site_id)), sitePersonel.join(","));
    cek(
      "riwayat tukar hanya yang melibatkan dirinya",
      (r.body?.swaps ?? []).every((w: any) => Number(w.requester_id) === Number(g.id) || Number(w.target_user_id) === Number(g.id)),
    );
    const su = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' ORDER BY id LIMIT 1`).get() as any;
    const semua = await api(sesiUntuk(su.id), "/api/shifts?companyId=1");
    cek("Super Admin tetap melihat keseluruhan jadwal", (semua.body?.rosters ?? []).some((x: any) => Number(x.id) === rosterLain));
    db.prepare(`DELETE FROM shift_rosters WHERE id = ?`).run(rosterLain);
    if (siteSementara) db.prepare(`DELETE FROM sites WHERE id = ?`).run(siteSementara);
    db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  }
}

// ---------------------------------------------------------------------------
console.log("--- Tukar shift: aturan H-1, siapa dengan siapa, jadwal ikut berubah ---");
// ---------------------------------------------------------------------------
{
  const superU = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' ORDER BY id LIMIT 1`).get() as any;
  const duaSatpam = db
    .prepare(
      `SELECT id, site_id, full_name FROM users WHERE company_id = 1 AND role = 'guard' AND approval_status = 'approved'
        AND site_id IS NOT NULL ORDER BY id LIMIT 2`,
    )
    .all() as Array<{ id: number; site_id: number; full_name: string }>;
  if (!superU || duaSatpam.length < 2) {
    cek("data uji tukar shift tersedia (2 satpam PT1)", false);
  } else {
    const [a, b] = duaSatpam;
    const tokS = sesiUntuk(superU.id);
    const tokA = sesiUntuk(a.id);
    const tokB = sesiUntuk(b.id);
    const saya = await api(tokA, "/api/shifts/saya");
    const hariIni = String(saya.body?.hariIni);
    const tambah = (n: number) => {
      const d = new Date(`${hariIni}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    const lusa = tambah(2);
    const tanggalUji = [hariIni, lusa];
    const simpanLama = db
      .prepare(`SELECT * FROM shift_rosters WHERE user_id IN (?, ?) AND roster_date IN (?, ?)`)
      .all(a.id, b.id, hariIni, lusa) as Array<Record<string, unknown>>;
    db.prepare(
      `DELETE FROM shift_swaps WHERE roster_id IN (SELECT id FROM shift_rosters WHERE user_id IN (?, ?) AND roster_date IN (?, ?))`,
    ).run(a.id, b.id, hariIni, lusa);
    db.prepare(`DELETE FROM shift_rosters WHERE user_id IN (?, ?) AND roster_date IN (?, ?)`).run(a.id, b.id, hariIni, lusa);

    // Jadwal hasil "import": A = 12M, B = 12P, hari ini & lusa.
    const r0 = await api(tokS, "/api/shifts/rosters/bulk", {
      method: "POST",
      body: JSON.stringify({
        companyId: 1,
        siteId: a.site_id,
        shiftDefs: SHIFT_CAKRA.map(({ code, name, start, end, hours }) => ({ code, name, start, end, hours })),
        entries: tanggalUji.flatMap((date) => [
          { userId: a.id, date, code: "M12" },
          { userId: b.id, date, code: "P12" },
        ]),
        replaceExisting: true,
      }),
    });
    cek("jadwal uji tersimpan", r0.status === 201, `status=${r0.status} ${r0.body?.error || ""}`);
    const rosterA = (tgl: string) =>
      db.prepare(`SELECT sr.id, sh.code FROM shift_rosters sr JOIN shifts sh ON sh.id = sr.shift_id WHERE sr.user_id = ? AND sr.roster_date = ?`).get(a.id, tgl) as any;
    const rosterB = (tgl: string) =>
      db.prepare(`SELECT sr.id, sh.code FROM shift_rosters sr JOIN shifts sh ON sh.id = sr.shift_id WHERE sr.user_id = ? AND sr.roster_date = ?`).get(b.id, tgl) as any;

    let r = await api(tokA, "/api/shifts/saya");
    cek(
      "jadwal hasil import muncul di Jadwal absen saya",
      (r.body?.jadwal ?? []).some((j: any) => j.roster_date === lusa && j.shift_code === "M12"),
      JSON.stringify((r.body?.jadwal ?? []).map((j: any) => `${j.roster_date}:${j.shift_code}`)),
    );
    cek("aturan H-1 dikirim ke aplikasi", r.body?.minHariTukar === 1, `${r.body?.minHariTukar}`);

    const ajukan = (tok: string, rosterId: number, targetUserId: number) =>
      api(tok, "/api/shifts/swaps", {
        method: "POST",
        body: JSON.stringify({ rosterId, targetUserId, reason: "Uji tukar shift" }),
      });
    r = await ajukan(tokA, rosterA(hariIni).id, b.id);
    cek("tukar untuk hari ini (kurang dari H-1) DITOLAK", r.status === 422 && r.body?.code === "TUKAR_TERLAMBAT", `status=${r.status} ${r.body?.error || ""}`);
    r = await ajukan(tokB, rosterA(lusa).id, b.id);
    cek("petugas tidak boleh menukar jadwal orang lain", r.status === 403, `status=${r.status}`);
    r = await ajukan(tokA, rosterA(lusa).id, a.id);
    cek("tidak boleh tukar dengan diri sendiri", r.status === 400, `status=${r.status}`);
    r = await ajukan(tokA, rosterA(lusa).id, b.id);
    cek("tukar untuk lusa (≥ H-1) DITERIMA", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
    const idTukar = Number(r.body?.id);
    r = await ajukan(tokA, rosterA(lusa).id, b.id);
    cek("pengajuan ganda untuk jadwal yang sama ditolak", r.status === 409, `status=${r.status}`);

    const sw = db.prepare(`SELECT requester_shift, target_shift FROM shift_swaps WHERE id = ?`).get(idTukar) as any;
    cek("tercatat shift pemohon (12M)", String(sw?.requester_shift).includes("M12"), sw?.requester_shift);
    cek("tercatat shift pengganti (12P)", String(sw?.target_shift).includes("P12"), sw?.target_shift);
    r = await api(tokB, "/api/shifts/saya");
    cek(
      "pengganti melihat pengajuan yang melibatkannya",
      (r.body?.tukar ?? []).some((x: any) => x.id === idTukar && x.status === "pending"),
    );
    cek("selama menunggu, jadwal lama tetap berlaku", rosterA(lusa)?.code === "M12");

    r = await api(tokS, `/api/shifts/swaps/${idTukar}?companyId=1`, {
      method: "PATCH",
      body: JSON.stringify({ status: "approved" }),
    });
    cek("Danru/Admin menyetujui tukar", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
    cek("jadwal A ikut berubah menjadi 12P", rosterA(lusa)?.code === "P12", rosterA(lusa)?.code);
    cek("jadwal B ikut berubah menjadi 12M", rosterB(lusa)?.code === "M12", rosterB(lusa)?.code);
    cek("jadwal hari lain tidak ikut berubah", rosterA(hariIni)?.code === "M12");
    r = await api(tokA, "/api/shifts/saya");
    const jLusa = (r.body?.jadwal ?? []).find((j: any) => j.roster_date === lusa);
    cek("Jadwal absen saya menampilkan hasil tukar", jLusa?.shift_code === "P12" && jLusa?.status_tukar === "approved", JSON.stringify(jLusa));
    r = await api(tokS, `/api/shifts/swaps/${idTukar}?companyId=1`, {
      method: "PATCH",
      body: JSON.stringify({ status: "rejected" }),
    });
    cek("pengajuan yang sudah diputus tidak bisa diproses ulang", r.status === 409, `status=${r.status}`);

    // Bersihkan & pulihkan.
    db.prepare(
      `DELETE FROM shift_swaps WHERE roster_id IN (SELECT id FROM shift_rosters WHERE user_id IN (?, ?) AND roster_date IN (?, ?))`,
    ).run(a.id, b.id, hariIni, lusa);
    db.prepare(`DELETE FROM shift_rosters WHERE user_id IN (?, ?) AND roster_date IN (?, ?)`).run(a.id, b.id, hariIni, lusa);
    for (const row of simpanLama) {
      const kol = Object.keys(row);
      db.prepare(`INSERT INTO shift_rosters (${kol.join(",")}) VALUES (${kol.map(() => "?").join(",")})`).run(
        ...kol.map((k) => row[k] as any),
      );
    }
    for (const kode of ["PREG", "P12", "M12"]) {
      const row = db.prepare(`SELECT id FROM shifts WHERE company_id = 1 AND code = ? AND created_at >= date('now','-1 day')`).get(kode) as any;
      if (!row) continue;
      const dipakai = db.prepare(`SELECT (SELECT COUNT(*) FROM attendance_logs WHERE shift_id = ?) + (SELECT COUNT(*) FROM shift_rosters WHERE shift_id = ?) AS n`).get(row.id, row.id) as any;
      if (Number(dipakai?.n) > 0) continue;
      db.prepare(`DELETE FROM shift_versions WHERE shift_id = ?`).run(row.id);
      db.prepare(`DELETE FROM shifts WHERE id = ?`).run(row.id);
    }
    db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  }
}

console.log(`\n${gagal === 0 ? "SEMUA LULUS" : `${gagal} GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
