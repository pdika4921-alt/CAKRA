/**
 * Uji Modul 8 — checkpoint: perpindahan kamera & aturan scan.
 *
 * Yang diuji di sini adalah hal yang paling mudah salah dan paling mahal bila
 * salah:
 *  - pengaturan checkpoint benar-benar BERPENGARUH (dulu semuanya mati),
 *  - aturan wajib foto/catatan/jeda ditegakkan SERVER, bukan hanya di layar,
 *  - radius per checkpoint menang atas radius pengaturan lokasi,
 *  - pengaturan bertingkat: lokasi -> PT -> global,
 *  - isolasi multi-PT,
 *  - kamera dipilih dengan urutan yang benar dan dihentikan saat berpindah.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
const cekSama = (nama: string, dapat: unknown, harap: unknown) =>
  cek(nama, String(dapat) === String(harap), `dapat=${dapat} harap=${harap}`);
const bacaBerkas = (jalur: string) => readFileSync(jalur, "utf8");

function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  if (!u) throw new Error(`user ${userId} tidak ada di database uji`);
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-cp", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}

const api = async (tok: string, jalur: string, opt: any = {}) => {
  const r = await fetch(BASE + jalur, {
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

/** Mengubah satu pengaturan lewat API, seperti yang dilakukan Super Admin. */
const setelPengaturan = async (
  tok: string,
  key: string,
  value: unknown,
  scope: "global" | "company" | "site",
  companyId = 0,
  siteId = 0,
) =>
  api(tok, "/api/settings/values", {
    method: "PUT",
    body: JSON.stringify({ key, scope, value, companyId, siteId }),
  });

const PT = 1;
const SITE = 1;
const superTok = sesiUntuk(1);
const guardRow = db
  .prepare("SELECT id FROM users WHERE company_id = ? AND role = 'guard' AND is_active = 1 ORDER BY id LIMIT 1")
  .get(PT) as { id: number } | undefined;
if (!guardRow) {
  console.error("Tidak ada user guard di database uji.");
  process.exit(1);
}
const guardTok = sesiUntuk(guardRow.id);

// Bersihkan sisa uji sebelumnya supaya hasilnya tidak bergantung urutan.
const bersihkan = () => {
  db.prepare("DELETE FROM patrol_logs WHERE idempotency_key LIKE 'uji-cp-%'").run();
  // Scan uji yang ditolak juga dicatat (patrol_scan_rejections) — jangan sampai tampil di log web.
  db.prepare("DELETE FROM patrol_scan_rejections WHERE idempotency_key LIKE 'uji-cp-%'").run();
  db.prepare("DELETE FROM checkpoints WHERE code LIKE 'UJICP%'").run();
  for (const k of [
    "checkpoint.radius_meter",
    "checkpoint.jeda_scan_ulang_detik",
    "checkpoint.wajib_foto_area",
    "checkpoint.wajib_catatan",
    "checkpoint.wajib_selfie",
    "checkpoint.izinkan_offline",
    "checkpoint.kamera_default",
    "checkpoint.izinkan_ganti_kamera",
    "checkpoint.format_barcode",
  ]) {
    db.prepare("DELETE FROM app_settings WHERE key = ? AND company_id IN (0, ?)").run(k, PT);
  }
};
bersihkan();

// ---------------------------------------------------------------------------
console.log("--- 1. Pengaturan checkpoint terbaca petugas (tanpa izin admin) ---");
// ---------------------------------------------------------------------------
const cfgAwal = await api(guardTok, `/api/checkpoints/config?siteId=${SITE}`);
cekSama("petugas boleh membaca pengaturan checkpoint", cfgAwal.status, 200);
cekSama("  kamera default pabrik = belakang", cfgAwal.body?.kameraDefault, "belakang");
cekSama("  ganti kamera diizinkan secara default", cfgAwal.body?.izinkanGantiKamera, true);
cekSama("  radius default pabrik = 35", cfgAwal.body?.radiusMeter, 35);
cek("  jam server dikirim (bukan jam HP)", Boolean(cfgAwal.body?.jamServer));
cek("  catatan batasan platform disertakan", Boolean(cfgAwal.body?.catatanPlatform?.android));
cek(
  "  format barcode berupa daftar dan selalu memuat qr_code",
  Array.isArray(cfgAwal.body?.formatBarcode) && cfgAwal.body.formatBarcode.includes("qr_code"),
  JSON.stringify(cfgAwal.body?.formatBarcode),
);

// Endpoint ini TIDAK boleh membocorkan apa pun selain pengaturan checkpoint.
const teksCfg = JSON.stringify(cfgAwal.body || {});
for (const rahasia of ["password", "token", "secret", "qr_secret", "nik"]) {
  cek(`  tidak membocorkan "${rahasia}"`, !teksCfg.toLowerCase().includes(rahasia));
}

// ---------------------------------------------------------------------------
console.log("\n--- 2. Pengaturan bertingkat: lokasi mengalahkan PT ---");
// ---------------------------------------------------------------------------
const setPt = await setelPengaturan(superTok, "checkpoint.kamera_default", "depan", "company", PT);
cekSama("Super Admin dapat menyetel kamera default per PT", setPt.status, 200);
const cfgPt = await api(guardTok, `/api/checkpoints/config?siteId=${SITE}`);
cekSama("  nilai PT terpakai", cfgPt.body?.kameraDefault, "depan");

const setSite = await setelPengaturan(
  superTok,
  "checkpoint.kamera_default",
  "belakang",
  "site",
  PT,
  SITE,
);
cekSama("Super Admin dapat menyetel kamera default per LOKASI", setSite.status, 200);
const cfgSite = await api(guardTok, `/api/checkpoints/config?siteId=${SITE}`);
cekSama("  nilai LOKASI mengalahkan nilai PT", cfgSite.body?.kameraDefault, "belakang");

// Nilai ngawur tidak boleh membuat layar scan gagal: jatuh ke "belakang".
db.prepare(
  `INSERT OR REPLACE INTO app_settings (key, scope, company_id, site_id, value)
   VALUES ('checkpoint.kamera_default', 'company', ?, 0, 'blkg-salah-ketik')`,
).run(PT);
db.prepare("DELETE FROM app_settings WHERE key='checkpoint.kamera_default' AND scope='site'").run();
const cfgNgawur = await api(guardTok, `/api/checkpoints/config?siteId=${SITE}`);
cekSama(
  "nilai kamera yang tidak dikenal jatuh ke belakang (tidak menggagalkan scan)",
  cfgNgawur.body?.kameraDefault,
  "belakang",
);
db.prepare("DELETE FROM app_settings WHERE key='checkpoint.kamera_default'").run();

// Format barcode rusak juga tidak boleh mematikan pemindai.
db.prepare(
  `INSERT OR REPLACE INTO app_settings (key, scope, company_id, site_id, value)
   VALUES ('checkpoint.format_barcode', 'company', ?, 0, 'bukan-json')`,
).run(PT);
const cfgFmtRusak = await api(guardTok, `/api/checkpoints/config?siteId=${SITE}`);
cek(
  "format barcode rusak tetap menyisakan qr_code",
  Array.isArray(cfgFmtRusak.body?.formatBarcode) &&
    cfgFmtRusak.body.formatBarcode.includes("qr_code"),
  JSON.stringify(cfgFmtRusak.body?.formatBarcode),
);
db.prepare("DELETE FROM app_settings WHERE key='checkpoint.format_barcode'").run();

// ---------------------------------------------------------------------------
console.log("\n--- 3. Aturan scan ditegakkan SERVER ---");
// ---------------------------------------------------------------------------
/*
  Checkpoint uji dibuat langsung di database dengan location_source
  'device_gps' karena rute pembuatan mewajibkan GPS perangkat sungguhan.
  Koordinatnya dipakai apa adanya supaya jaraknya 0 meter.
*/
const LAT = -6.2255;
const LNG = 106.8095;
const qrSecret = "QRSEC-UJICP1-ABCDEF";
const cpId = Number(
  db
    .prepare(
      `INSERT INTO checkpoints (company_id, site_id, code, name, qr_secret, lat, lng,
                                accuracy_m, location_source, radius_m, sequence_order)
       VALUES (?, ?, 'UJICP1', 'Pos Uji Modul 8', ?, ?, ?, 8, 'device_gps', 50, 1)`,
    )
    .run(PT, SITE, qrSecret, LAT, LNG).lastInsertRowid,
);

const kirimScan = (ekstra: Record<string, unknown>) =>
  api(guardTok, "/api/patrols/sync", {
    method: "POST",
    body: JSON.stringify({
      checkpointId: cpId,
      qrPayload: qrSecret,
      lat: LAT,
      lng: LNG,
      accuracyM: 8,
      scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
      ...ekstra,
    }),
  });

// 3a. Wajib foto area.
await setelPengaturan(superTok, "checkpoint.wajib_foto_area", true, "company", PT);
const tanpaFoto = await kirimScan({ idempotencyKey: "uji-cp-foto-1", notes: "Aman." });
cekSama(
  "scan tanpa foto DITOLAK saat foto diwajibkan",
  tanpaFoto.body?.results?.[0]?.status,
  "photo_required",
);
cekSama("  tidak tersimpan", tanpaFoto.body?.results?.[0]?.inserted, false);

// 3b. Wajib catatan.
await setelPengaturan(superTok, "checkpoint.wajib_catatan", true, "company", PT);
const tanpaCatatan = await kirimScan({
  idempotencyKey: "uji-cp-catatan-1",
  photoUrl: "/uploads/uji.jpg",
  notes: "   ",
});
cekSama(
  "scan tanpa catatan DITOLAK saat catatan diwajibkan",
  tanpaCatatan.body?.results?.[0]?.status,
  "notes_required",
);

// 3c. Lengkap -> diterima.
const lengkap = await kirimScan({
  idempotencyKey: "uji-cp-ok-1",
  photoUrl: "/uploads/uji.jpg",
  notes: "Aman. Uji otomatis Modul 8",
});
cekSama("scan lengkap DITERIMA", lengkap.body?.results?.[0]?.status, "on_time");
cekSama("  tersimpan", lengkap.body?.results?.[0]?.inserted, true);

// 3d. Jeda scan ulang (anti ganda).
await setelPengaturan(superTok, "checkpoint.jeda_scan_ulang_detik", 600, "company", PT);
const terlaluCepat = await kirimScan({
  idempotencyKey: "uji-cp-ganda-1",
  photoUrl: "/uploads/uji.jpg",
  notes: "Aman. Scan kedua",
});
cekSama(
  "scan kedua pada checkpoint sama DITOLAK (terlalu cepat)",
  terlaluCepat.body?.results?.[0]?.status,
  "too_soon",
);
cek(
  "  sisa waktu tunggu diberi tahu petugas",
  Number(terlaluCepat.body?.results?.[0]?.tungguDetik) > 0,
  `tunggu=${terlaluCepat.body?.results?.[0]?.tungguDetik}`,
);

// Jeda 0 = fitur dimatikan admin, scan ulang kembali diizinkan.
await setelPengaturan(superTok, "checkpoint.jeda_scan_ulang_detik", 0, "company", PT);
const jedaMati = await kirimScan({
  idempotencyKey: "uji-cp-ganda-2",
  photoUrl: "/uploads/uji.jpg",
  notes: "Aman. Scan ketiga",
});
cekSama(
  "jeda 0 berarti scan ulang diizinkan kembali",
  jedaMati.body?.results?.[0]?.status,
  "on_time",
);

// 3e. Scan offline dimatikan admin.
await setelPengaturan(superTok, "checkpoint.izinkan_offline", false, "company", PT);
const offlineDitolak = await kirimScan({
  idempotencyKey: "uji-cp-offline-1",
  photoUrl: "/uploads/uji.jpg",
  notes: "Aman. Dari antrean offline",
  offline: true,
});
cekSama(
  "scan offline DITOLAK saat admin mematikannya",
  offlineDitolak.body?.results?.[0]?.status,
  "offline_disabled",
);
await setelPengaturan(superTok, "checkpoint.izinkan_offline", true, "company", PT);

// ---------------------------------------------------------------------------
console.log("\n--- 4. Radius: milik checkpoint menang atas pengaturan ---");
// ---------------------------------------------------------------------------
/*
  Checkpoint uji punya radius_m = 50. Pengaturan lokasi disetel 5 meter.
  Titik scan dibuat ~20 meter dari checkpoint: di luar 5 m, di dalam 50 m.
  Yang benar adalah DITERIMA, karena radius per pos dipakai untuk kasus nyata
  seperti pos basement yang GPS-nya buruk.
*/
await setelPengaturan(superTok, "checkpoint.radius_meter", 5, "company", PT);
await setelPengaturan(superTok, "checkpoint.jeda_scan_ulang_detik", 0, "company", PT);
const LAT_GESER = LAT + 0.00018; // ~20 meter ke utara
const geser = await api(guardTok, "/api/patrols/sync", {
  method: "POST",
  body: JSON.stringify({
    checkpointId: cpId,
    idempotencyKey: "uji-cp-radius-1",
    qrPayload: qrSecret,
    lat: LAT_GESER,
    lng: LNG,
    accuracyM: 8,
    photoUrl: "/uploads/uji.jpg",
    notes: "Aman. Uji radius",
    scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
  }),
});
cekSama(
  "radius checkpoint (50m) menang atas radius pengaturan (5m)",
  geser.body?.results?.[0]?.status,
  "on_time",
);

/*
  Checkpoint dengan radius_m = 0 berarti "ikuti pengaturan lokasi".

  Catatan penting: kolom radius_m bersifat NOT NULL DEFAULT 35, jadi tidak ada
  checkpoint yang benar-benar "tanpa radius". Nilai 0 dipakai sebagai penanda
  eksplisit "ikuti pengaturan". Konsekuensinya jujur: mengubah
  checkpoint.radius_meter TIDAK mengubah checkpoint lama yang sudah punya
  angka sendiri - hanya berlaku untuk checkpoint baru dan yang disetel 0.
*/
const cpTanpaRadius = Number(
  db
    .prepare(
      `INSERT INTO checkpoints (company_id, site_id, code, name, qr_secret, lat, lng,
                                accuracy_m, location_source, radius_m, sequence_order)
       VALUES (?, ?, 'UJICP2', 'Pos Uji Radius Nol', 'QRSEC-UJICP2-ABCDEF', ?, ?, 8, 'device_gps', 0, 2)`,
    )
    .run(PT, SITE, LAT, LNG).lastInsertRowid,
);
const luarRadius = await api(guardTok, "/api/patrols/sync", {
  method: "POST",
  body: JSON.stringify({
    checkpointId: cpTanpaRadius,
    idempotencyKey: "uji-cp-radius-2",
    qrPayload: "QRSEC-UJICP2-ABCDEF",
    lat: LAT_GESER,
    lng: LNG,
    accuracyM: 8,
    photoUrl: "/uploads/uji.jpg",
    notes: "Aman. Uji radius pengaturan",
    scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
  }),
});
cekSama(
  "checkpoint beradius 0 memakai radius pengaturan (5m) -> di luar radius",
  luarRadius.body?.results?.[0]?.status,
  "out_of_radius",
);
await setelPengaturan(superTok, "checkpoint.radius_meter", 35, "company", PT);

// 4b. Laporan patroli 3 foto kondisi (1 barcode, 1 caption, 3 foto).
const tigaFoto = await api(guardTok, "/api/patrols/sync", {
  method: "POST",
  body: JSON.stringify({
    checkpointId: cpId,
    idempotencyKey: "uji-cp-tiga-foto",
    qrPayload: qrSecret,
    lat: LAT,
    lng: LNG,
    accuracyM: 8,
    photoUrl: "/uploads/uji-1.jpg",
    photoUrls: ["/uploads/uji-1.jpg", "/uploads/uji-2.jpg", "https://jahat.example/x.jpg", "/uploads/uji-3.jpg", "/uploads/uji-4.jpg"],
    notes: "Aman. Satu caption untuk tiga foto",
    scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
  }),
});
cekSama("scan 3 foto tersimpan", tigaFoto.body?.results?.[0]?.inserted, true);
const barisTiga = db
  .prepare("SELECT photo_url, photo_urls FROM patrol_logs WHERE idempotency_key = 'uji-cp-tiga-foto'")
  .get() as { photo_url: string; photo_urls: string } | undefined;
cekSama("  photo_url = foto pertama", barisTiga?.photo_url, "/uploads/uji-1.jpg");
cekSama(
  "  photo_urls maks 3, URL luar dibuang",
  barisTiga?.photo_urls,
  JSON.stringify(["/uploads/uji-1.jpg", "/uploads/uji-2.jpg", "/uploads/uji-3.jpg"]),
);
const barisLama = db
  .prepare("SELECT photo_urls FROM patrol_logs WHERE idempotency_key = 'uji-cp-radius-1'")
  .get() as { photo_urls: string } | undefined;
cekSama("APK lama (photoUrl saja) tetap tercatat di photo_urls", barisLama?.photo_urls, JSON.stringify(["/uploads/uji.jpg"]));

// ---------------------------------------------------------------------------
console.log("\n--- 5. QR tetap wajib & isolasi multi-PT ---");
// ---------------------------------------------------------------------------
const tanpaQr = await api(guardTok, "/api/patrols/sync", {
  method: "POST",
  body: JSON.stringify({
    checkpointId: cpId,
    idempotencyKey: "uji-cp-noqr-1",
    lat: LAT,
    lng: LNG,
    accuracyM: 8,
    photoUrl: "/uploads/uji.jpg",
    notes: "Aman.",
    scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
  }),
});
cekSama(
  "scan tanpa payload QR tetap DITOLAK (aturan lama tidak rusak)",
  tanpaQr.body?.results?.[0]?.status,
  "qr_required",
);

const qrSalah = await kirimScan({
  idempotencyKey: "uji-cp-qrsalah-1",
  qrPayload: "QRSEC-PALSU-000000",
  photoUrl: "/uploads/uji.jpg",
  notes: "Aman.",
});
cekSama("QR palsu DITOLAK", qrSalah.body?.results?.[0]?.status, "qr_invalid");

// Checkpoint milik PT lain tidak boleh bisa discan.
const cpPtLain = Number(
  db
    .prepare(
      `INSERT INTO checkpoints (company_id, site_id, code, name, qr_secret, lat, lng,
                                accuracy_m, location_source, radius_m, sequence_order)
       VALUES (902, 1, 'UJICP3', 'Pos PT Lain', 'QRSEC-UJICP3-ABCDEF', ?, ?, 8, 'device_gps', 50, 1)`,
    )
    .run(LAT, LNG).lastInsertRowid,
);
const silang = await api(guardTok, "/api/patrols/sync", {
  method: "POST",
  body: JSON.stringify({
    checkpointId: cpPtLain,
    idempotencyKey: "uji-cp-silang-1",
    qrPayload: "QRSEC-UJICP3-ABCDEF",
    lat: LAT,
    lng: LNG,
    accuracyM: 8,
    photoUrl: "/uploads/uji.jpg",
    notes: "Aman.",
    scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
  }),
});
cekSama("checkpoint PT lain ditolak (hasil eksplisit, bukan kosong)", silang.body?.results?.[0]?.status, "checkpoint_tidak_ditemukan");
cek(
  "  tidak ada baris patrol_logs lintas PT",
  !db.prepare("SELECT 1 FROM patrol_logs WHERE checkpoint_id = ?").get(cpPtLain),
);

// Petugas tidak boleh membuat checkpoint (itu izin patrols.manage).
const buatOlehGuard = await api(guardTok, "/api/checkpoints", {
  method: "POST",
  body: JSON.stringify({ siteId: SITE, code: "UJICP9", name: "Tidak boleh", lat: LAT, lng: LNG, accuracyM: 8 }),
});
cekSama("petugas DITOLAK membuat checkpoint", buatOlehGuard.status, 403);

// ---------------------------------------------------------------------------
console.log("\n--- 6. Tidak ada nilai ditulis langsung di kode (A2) ---");
// ---------------------------------------------------------------------------
const sumber = bacaBerkas("server/index.ts");
const katalog = bacaBerkas("server/settings.ts");
const KUNCI = [
  "checkpoint.kamera_default",
  "checkpoint.izinkan_ganti_kamera",
  "checkpoint.format_barcode",
  "checkpoint.radius_meter",
  "checkpoint.jeda_scan_ulang_detik",
  "checkpoint.wajib_selfie",
  "checkpoint.wajib_foto_area",
  "checkpoint.wajib_catatan",
  "checkpoint.izinkan_offline",
];
for (const k of KUNCI) {
  cek(`pengaturan ${k} ada di katalog`, katalog.includes(`"${k}"`));
  cek(`  ${k} BENAR-BENAR dibaca server`, sumber.includes(`"${k}"`));
  // Semua pengaturan checkpoint harus bisa diatur per lokasi: satu PT bisa
  // punya pos mall dan pos pabrik dengan kebutuhan berbeda.
  const i = katalog.indexOf(`key: "${k}"`);
  const entri = katalog.slice(i, katalog.indexOf("\n  },", i));
  cek(`  ${k} dapat diatur per lokasi`, entri.includes("perSite: true"));
}
cek(
  "radius default checkpoint baru mengikuti pengaturan, bukan angka 35 di kode",
  sumber.includes("checkpointSetting(companyId, Number(siteId)).radiusMeter"),
);

// ---------------------------------------------------------------------------
console.log("\n--- 7. Perpindahan kamera di aplikasi ---");
// ---------------------------------------------------------------------------
const layar = bacaBerkas("src/pages/dashboard/patrols.tsx");
// Teks layar dipindah ke kamus bahasa: cek pemakaian kunci di layar DAN teks Indonesia di kamus.
const kamusPatroli = bacaBerkas("src/lib/bahasa/modul/patroli.ts");
cek(
  "ada tombol ganti kamera",
  layar.includes('t("patroli.gantiKameraDepan")') &&
    kamusPatroli.includes('"patroli.gantiKameraDepan": "Ganti ke kamera depan"'),
);
cek("  tombol dihormati pengaturan izinkan_ganti_kamera", layar.includes("bolehGantiKamera"));
cek(
  "kamera dibuka dengan facingMode exact lebih dulu, lalu mundur bertahap",
  layar.includes("facingMode: { exact: arah }") && layar.includes("video: true"),
);
cek(
  "stream lama dihentikan saat kamera berpindah (mencegah NotReadableError)",
  layar.includes("getTracks().forEach((t) => t.stop())"),
);
cek(
  "  efek kamera dijalankan ulang ketika kamera berubah",
  layar.includes("data?.checkpoints, kamera, formatAktif, tahap, cobaKamera]"),
);
cek(
  "  kamera scan hanya menyala di tahap scan (tidak bentrok dengan kamera foto)",
  layar.includes('barcodeMode || tahap !== "scan") return;'),
);
cek("pilihan kamera petugas diingat di perangkat", layar.includes("lp-patrol-kamera"));
cek(
  "  pilihan petugas tidak ditimpa pengaturan server",
  layar.includes("kameraDisetPengguna"),
);
cek("kamera depan dicerminkan di tampilan", layar.includes('is-depan'));
cek(
  "pesan galat kamera dibedakan agar bisa ditindaklanjuti",
  layar.includes("NotAllowedError") && layar.includes("NotReadableError"),
);
cek(
  "tombol balik kamera hanya tampil bila perangkat punya 2 kamera",
  layar.includes("adaDuaKamera"),
);
cek(
  "keterbatasan barcode 1D dikatakan apa adanya ke petugas",
  layar.includes('t("patroli.hanyaQr")') && kamusPatroli.includes("hanya dapat memindai QR"),
);
cek(
  "pemindaian tidak menumpuk saat detect() asinkron",
  layar.includes("sedangPindai"),
);
/*
  Komentar di berkas sumber menyebut /api/settings/values sebagai penjelasan
  mengapa endpoint itu TIDAK dipakai. Yang diuji adalah KODE-nya, jadi komentar
  dibuang lebih dulu - kesalahan yang sama pernah terjadi di uji Modul 7.
*/
const layarTanpaKomentar = layar
  .replace(new RegExp("\\/\\*[\\s\\S]*?\\*\\/", "g"), "")
  .split(String.fromCharCode(10))
  .filter((l) => !l.trim().startsWith("//"))
  .join(String.fromCharCode(10));
cek(
  "pengaturan dibaca dari endpoint khusus petugas, bukan endpoint admin",
  layarTanpaKomentar.includes("/api/checkpoints/config") &&
    !layarTanpaKomentar.includes("/api/settings/values"),
);

const css = bacaBerkas("src/checkpoint.css");
const cssTanpaKomentar = css.replace(/\/\*[\s\S]*?\*\//g, "");
cek("CSS checkpoint tidak memotong teks dengan ellipsis", !cssTanpaKomentar.includes("text-overflow"));
cek("  target sentuh minimal 44px", css.includes("min-height: 44px"));
cek("  checkpoint.css diimpor", bacaBerkas("src/index.css").includes("checkpoint.css"));

// ---------------------------------------------------------------------------
bersihkan();
db.prepare("DELETE FROM checkpoints WHERE company_id = 902 AND code LIKE 'UJICP%'").run();
db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-cp'").run();

console.log(`\n${gagal === 0 ? "SEMUA UJI CHECKPOINT LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
