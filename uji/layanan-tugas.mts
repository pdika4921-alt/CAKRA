/**
 * Uji Modul 1.4 & 1.6 — layanan tugas, jalur SOS cepat, dan data shift yang
 * dipakai teks notifikasi "Sedang bertugas".
 *
 * Yang diuji di sini adalah bagian yang DAPAT diuji tanpa perangkat Android:
 *   1. Server mengirim nama & jam shift pada /api/attendance (dipakai judul
 *      notifikasi). Tanpa ini notifikasi hanya menulis "Sedang bertugas".
 *   2. Perilaku helper layanan-tugas di lingkungan non-Android: TIDAK melempar
 *      error dan mengembalikan nilai netral (web & APK lama harus tetap jalan).
 *   3. Komponen native terdaftar di manifest dan sumbernya menyertakan
 *      pengaman yang disyaratkan tiap versi Android.
 *
 * Pengujian tekan-tombol sesungguhnya (widget, tile, shortcut) hanya bisa
 * dilakukan di perangkat; dicatat di laporan sebagai uji manual.
 */
import "../server/env.ts";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-tugas", Date.now() + 3600_000);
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
console.log("--- 1.4 data shift untuk notifikasi 'Sedang bertugas' ---");
// ---------------------------------------------------------------------------

const admin = db
  .prepare(
    `SELECT id FROM users WHERE company_id = 1 AND role IN ('company_admin','owner','super_admin')
     ORDER BY id LIMIT 1`,
  )
  .get() as { id: number } | undefined;
const satpam = db
  .prepare(`SELECT id, site_id FROM users WHERE company_id = 1 AND role = 'guard' ORDER BY id LIMIT 1`)
  .get() as { id: number; site_id: number } | undefined;
const shift = db
  .prepare(`SELECT id, name, start_time, end_time FROM shifts WHERE company_id = 1 ORDER BY id LIMIT 1`)
  .get() as { id: number; name: string; start_time: string; end_time: string } | undefined;

if (!admin || !satpam || !shift) {
  cek("data uji tersedia (admin, satpam, shift di PT 1)", false);
} else {
  const tokAdmin = sesiUntuk(admin.id);
  const hariIni = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  // Siapkan: satu absen masuk aktif + roster shift hari ini.
  db.prepare(`DELETE FROM attendance_logs WHERE user_id = ? AND attendance_date = ?`).run(
    satpam.id,
    hariIni,
  );
  db.prepare(`DELETE FROM shift_rosters WHERE user_id = ? AND roster_date = ?`).run(
    satpam.id,
    hariIni,
  );
  db.prepare(
    `INSERT INTO attendance_logs (company_id, user_id, site_id, attendance_date, status, check_in_at)
     VALUES (1, ?, ?, ?, 'hadir', datetime('now'))`,
  ).run(satpam.id, satpam.site_id, hariIni);
  db.prepare(
    `INSERT INTO shift_rosters (company_id, user_id, site_id, shift_id, roster_date)
     VALUES (1, ?, ?, ?, ?)`,
  ).run(satpam.id, satpam.site_id, shift.id, hariIni);

  const r = await api(tokAdmin, "/api/attendance?companyId=1");
  cek("daftar absensi terbaca", r.status === 200, `status=${r.status}`);
  const log = (r.body?.logs || []).find(
    (l: any) => l.user_id === satpam.id && l.attendance_date === hariIni,
  );
  cek("log absen hari ini ditemukan", Boolean(log));
  cek(
    "nama shift dikirim server (judul notifikasi)",
    log?.shift_name === shift.name,
    `shift_name=${log?.shift_name}`,
  );
  cek(
    "jam mulai shift dikirim server",
    String(log?.shift_start_time || "").startsWith(shift.start_time.slice(0, 5)),
    `start=${log?.shift_start_time}`,
  );
  cek(
    "jam selesai shift dikirim server",
    String(log?.shift_end_time || "").startsWith(shift.end_time.slice(0, 5)),
    `end=${log?.shift_end_time}`,
  );
  cek("nama lokasi dikirim server (isi notifikasi)", Boolean(log?.site_name), `site=${log?.site_name}`);

  // Tanpa roster: field shift harus null, BUKAN menebak atau error.
  db.prepare(`DELETE FROM shift_rosters WHERE user_id = ? AND roster_date = ?`).run(
    satpam.id,
    hariIni,
  );
  const r2 = await api(tokAdmin, "/api/attendance?companyId=1");
  const log2 = (r2.body?.logs || []).find(
    (l: any) => l.user_id === satpam.id && l.attendance_date === hariIni,
  );
  cek(
    "tanpa jadwal shift: shift_name null (tidak menebak)",
    log2?.shift_name === null,
    `shift_name=${log2?.shift_name}`,
  );

  // Bersihkan jejak uji.
  db.prepare(`DELETE FROM attendance_logs WHERE user_id = ? AND attendance_date = ?`).run(
    satpam.id,
    hariIni,
  );
}

// ---------------------------------------------------------------------------
console.log("--- 1.4/1.6 helper aman dipakai di luar Android ---");
// ---------------------------------------------------------------------------

// Lingkungan non-browser: helper tidak boleh melempar error, dan harus
// mengembalikan nilai netral agar build web & APK versi lama tetap jalan.
(globalThis as any).window = {
  addEventListener() {},
  removeEventListener() {},
};
// navigator di Node modern hanya punya getter, jadi diganti lewat
// defineProperty, bukan penugasan biasa.
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "node" },
  configurable: true,
  writable: true,
});

const tugas = await import(`../src/lib/layanan-tugas.ts?t=${Date.now()}`);

const mulai = await tugas.mulaiLayananTugas({
  namaShift: "Pagi",
  namaLokasi: "Pos Utama",
  jamShift: "07:00 – 15:00",
});
cek("mulaiLayananTugas tidak melempar di non-Android", mulai.berjalan === false);
cek("tidak mengaku berjalan padahal plugin tidak ada", mulai.galat === undefined);

let lolos = true;
try {
  await tugas.hentikanLayananTugas();
} catch {
  lolos = false;
}
cek("hentikanLayananTugas aman di non-Android", lolos);

cek("layananTugasBerjalan = false di non-Android", (await tugas.layananTugasBerjalan()) === false);
cek(
  "bukaPengaturanPerangkat = false di non-Android (UI pakai panduan manual)",
  (await tugas.bukaPengaturanPerangkat("autostart")) === false,
);

const kesiapan = await tugas.statusKesiapanOtomatis();
cek(
  "statusKesiapanOtomatis: optimasiBateraiMati null (belum diketahui, bukan false)",
  kesiapan.optimasiBateraiMati === null,
  `nilai=${kesiapan.optimasiBateraiMati}`,
);
cek("adaSosTertunda = false di non-Android", (await tugas.adaSosTertunda()) === false);

const widget = await tugas.pasangWidgetSos();
cek(
  "pasangWidgetSos memberi alasan, bukan gagal diam-diam",
  widget.diminta === false && Boolean(widget.alasan),
  widget.alasan,
);
const tile = await tugas.pasangTileSos();
cek(
  "pasangTileSos memberi alasan, bukan gagal diam-diam",
  tile.diminta === false && Boolean(tile.alasan),
  tile.alasan,
);

// ---------------------------------------------------------------------------
console.log("--- 1.6 komponen native terdaftar & pengaman versi Android ---");
// ---------------------------------------------------------------------------

const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
cek("widget SOS terdaftar di manifest", manifest.includes('android:name=".WidgetSos"'));
cek(
  "widget exported=true (dipasang oleh launcher, aplikasi lain)",
  /\.WidgetSos"[\s\S]{0,120}android:exported="true"/.test(manifest),
);
cek("Quick Settings Tile terdaftar", manifest.includes('android:name=".TileSos"'));
cek(
  "tile memakai izin BIND_QUICK_SETTINGS_TILE",
  manifest.includes("android.permission.BIND_QUICK_SETTINGS_TILE"),
);
cek("pintasan tekan-lama ikon terdaftar", manifest.includes("android.app.shortcuts"));
cek(
  "layanan tugas bertipe location (syarat Android 14+)",
  manifest.includes('android:foregroundServiceType="location"'),
);

const pintasan = readFileSync("android/app/src/main/res/xml/pintasan.xml", "utf8");
cek(
  "pintasan memakai aksi SOS yang sama dengan notifikasi",
  pintasan.includes("com.aplikasipatroli.patroli.SOS_DARI_NOTIFIKASI"),
);

const tileJava = readFileSync(
  "android/app/src/main/java/com/aplikasipatroli/patroli/TileSos.java",
  "utf8",
);
cek(
  "tile menangani perubahan API Android 14 (startActivityAndCollapse)",
  tileJava.includes("UPSIDE_DOWN_CAKE") && tileJava.includes("PendingIntent.getActivity"),
);

const widgetJava = readFileSync(
  "android/app/src/main/java/com/aplikasipatroli/patroli/WidgetSos.java",
  "utf8",
);
cek(
  "widget memakai FLAG_IMMUTABLE (wajib Android 12+)",
  widgetJava.includes("FLAG_IMMUTABLE"),
);

const mainJava = readFileSync(
  "android/app/src/main/java/com/aplikasipatroli/patroli/MainActivity.java",
  "utf8",
);
cek(
  "SOS cold start disimpan agar tidak hilang sebelum JS siap",
  mainJava.includes("sosTertunda") && mainJava.includes("ambilSosTertunda"),
);
cek(
  "aksi intent dikosongkan agar SOS tidak terkirim dua kali",
  mainJava.includes("intent.setAction(null)"),
);

console.log(gagal === 0 ? "\n== SEMUA LULUS ==" : `\n== ${gagal} GAGAL ==`);
process.exit(gagal === 0 ? 0 : 1);
