/**
 * Uji absen tanpa kunci jam & akun "absen bebas".
 *
 *  - SEMUA PT: shift yang jam mulainya jauh dari sekarang (lebih awal/lewat
 *    dari jendela 60 menit) tetap bisa dipilih; jamnya diberi keterangan.
 *  - Akun absen_bebas = 1: semua shift boleh dipilih walau tidak terjadwal,
 *    dan absen di luar radius tetap dianggap sah lokasinya.
 *  - Hanya Super Admin yang boleh menyalakan absen bebas.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
const FP = "uji-absen-bebas";
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, FP, Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}
const api = async (tok: string, path: string, opt: any = {}) => {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, ...(opt.headers || {}) },
  });
  let body: any = null;
  try { body = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body };
};

/** Jam HH:MM di Jakarta, digeser `menit` dari sekarang. */
function jamGeser(menit: number) {
  const d = new Date(Date.now() + menit * 60_000);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
}

const EMAIL = "uji-absen-bebas@contoh.test";
const KODE = "UJIBB";
db.prepare(`DELETE FROM users WHERE email = ?`).run(EMAIL);
db.prepare(`DELETE FROM shifts WHERE code = ?`).run(KODE);
const site = db
  .prepare(`SELECT id, company_id, lat, lng FROM sites WHERE company_id = 1 AND location_source = 'device_gps' ORDER BY id LIMIT 1`)
  .get() as any ?? db.prepare(`SELECT id, company_id, lat, lng FROM sites WHERE company_id = 1 ORDER BY id LIMIT 1`).get() as any;
const sa = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' ORDER BY id LIMIT 1`).get() as any;
const adminPt = db.prepare(`SELECT id FROM users WHERE company_id = 1 AND role = 'company_admin' AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;

let idUser = 0;
let idShift = 0;
try {
  cek("data uji tersedia", Boolean(site && sa));
  if (site && sa) {
    // Shift 5 jam lagi: dulu terkunci "Absen dibuka 60 menit sebelum shift".
    const mulai = jamGeser(300);
    const selesai = jamGeser(780);
    idShift = Number(
      db.prepare(
        `INSERT INTO shifts (company_id, site_id, code, name, start_time, end_time, max_hours,
                             break_minutes, crosses_midnight, wage_multiplier, is_active)
         VALUES (1, ?, ?, 'Shift Uji Bebas', ?, ?, 8, 0, ?, 1.0, 1)`,
      ).run(site.id, KODE, mulai, selesai, selesai < mulai ? 1 : 0).lastInsertRowid,
    );
    idUser = Number(
      db.prepare(
        `INSERT INTO users (company_id, site_id, nik, full_name, email, password_hash, role, approval_status)
         VALUES (1, ?, 'UJIBB01', 'Uji Absen Bebas', ?, 'x', 'guard', 'approved')`,
      ).run(site.id, EMAIL).lastInsertRowid,
    );
    const tok = sesiUntuk(idUser);

    console.log("--- Jam tidak lagi mengunci absen ---");
    let r = await api(tok, `/api/attendance/shift-pilihan?siteId=${site.id}`);
    let item = (r.body?.items ?? []).find((i: any) => i.id === idShift);
    const modeImport = r.body?.mode === "TERJADWAL";
    if (modeImport) {
      cek("mode import: shift tak terjadwal tetap terkunci (bukan karena jam)", item && !item.bolehDipilih && /jadwal/i.test(item.alasan || ""), item?.alasan);
    } else {
      cek("shift 5 jam lagi BOLEH dipilih", item?.bolehDipilih === true, `${item?.alasan || ""}`);
    }
    cek("jam shift tetap ditampilkan", item?.jamMulai === mulai && item?.jamSelesai === selesai, `${item?.jamMulai}-${item?.jamSelesai}`);
    cek("keterangan jam lebih awal muncul", /Lebih awal/.test(item?.catatanJam || ""), item?.catatanJam);
    cek("akun biasa bukan absen bebas", r.body?.absenBebas === false);

    console.log("--- Akun absen bebas ---");
    db.prepare(`UPDATE users SET absen_bebas = 1 WHERE id = ?`).run(idUser);
    r = await api(tok, `/api/attendance/shift-pilihan?siteId=${site.id}`);
    cek("respons menandai absen bebas", r.body?.absenBebas === true);
    const semua = r.body?.items ?? [];
    cek("SEMUA shift boleh dipilih", semua.length > 0 && semua.every((i: any) => i.bolehDipilih), semua.filter((i: any) => !i.bolehDipilih).map((i: any) => i.kode).join(","));

    // Absen jauh dari lokasi (±50 km) dengan shift tak terjadwal.
    r = await api(tok, "/api/attendance/check-in", {
      method: "POST",
      body: JSON.stringify({
        siteId: site.id,
        shiftId: idShift,
        lat: Number(site.lat || -6.2) + 0.45,
        lng: Number(site.lng || 106.8),
        accuracyM: 10,
        biometricConsent: true,
        selfieUrl: "/uploads/uji-bebas.jpg",
        faceEmbedding: Array.from({ length: 128 }, () => 0.02),
      }),
    });
    cek("absen masuk di mana saja diterima", r.status === 201, `status=${r.status} ${r.body?.error || ""}`);
    const log = db.prepare(`SELECT is_geofence_valid, shift_id FROM attendance_logs WHERE user_id = ? ORDER BY id DESC LIMIT 1`).get(idUser) as any;
    cek("lokasi tercatat sah (tidak di luar radius)", Number(log?.is_geofence_valid) === 1);
    cek("shift yang dipilih tercatat", Number(log?.shift_id) === idShift);

    console.log("--- Siapa yang boleh menyalakan absen bebas ---");
    const isi = { nik: "UJIBB01", fullName: "Uji Absen Bebas", email: EMAIL, role: "guard", siteId: site.id };
    if (adminPt) {
      const h = await api(sesiUntuk(adminPt.id), `/api/admin/users/${idUser}`, { method: "PATCH", body: JSON.stringify({ ...isi, absenBebas: true }) });
      cek("Admin PT DITOLAK menyalakan absen bebas", h.status === 403, `status=${h.status}`);
    }
    let h = await api(sesiUntuk(sa.id), `/api/admin/users/${idUser}`, { method: "PATCH", body: JSON.stringify({ ...isi, companyId: 1, absenBebas: false }) });
    const nilai = (db.prepare(`SELECT absen_bebas FROM users WHERE id = ?`).get(idUser) as any)?.absen_bebas;
    cek("Super Admin bisa mematikan absen bebas", h.status === 200 && Number(nilai) === 0, `status=${h.status} nilai=${nilai}`);
    h = await api(sesiUntuk(sa.id), `/api/admin/overview?companyId=1`, {});
    cek("daftar pengguna membawa kolom absen_bebas", (h.body?.users ?? []).some((u: any) => u.id === idUser && "absen_bebas" in u));
  }
} finally {
  db.prepare(`DELETE FROM sessions WHERE device_fingerprint = ?`).run(FP);
  if (idUser) {
    db.prepare(`DELETE FROM attendance_logs WHERE user_id = ?`).run(idUser);
    db.prepare(`DELETE FROM users WHERE id = ?`).run(idUser);
  }
  if (idShift) db.prepare(`DELETE FROM shifts WHERE id = ?`).run(idShift);
}
console.log(`\n${gagal === 0 ? "SEMUA UJI ABSEN BEBAS LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
