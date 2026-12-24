/**
 * Uji Modul 6 — SOS hanya ke petugas yang SEDANG BERTUGAS.
 *
 * Ini uji pemeriksaan (audit), ditulis setelah modul dikerjakan agen lain.
 * Yang diuji adalah hal-hal yang paling mahal bila salah dan tidak bisa
 * dilihat dari membaca tampilan:
 *  - penerima difilter dari absensi (sudah absen pulang TIDAK menerima),
 *  - SOS tidak lagi disiarkan ke semua perangkat PT,
 *  - isolasi multi-PT: PT lain tidak menerima dan tidak bisa membuka detail,
 *  - hak akses tutup/batalkan SOS benar-benar ditegakkan di server,
 *  - pengaturan (durasi tahan, jeda eskalasi, dll) tidak ditulis di kode,
 *  - waktu memakai waktu server zona Asia/Jakarta, bukan jam HP.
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
    .run(sid, u.id, "uji-sos", Date.now() + 3600_000);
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

/** Tanggal hari ini di WIB — sama seperti yang dipakai server. */
const hariIniWib = () => {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const amb = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${amb("year")}-${amb("month")}-${amb("day")}`;
};

const sumber = bacaBerkas("server/index.ts");

// ---------------------------------------------------------------------------
console.log("--- 1. Penerima SOS difilter dari absensi ---");
// ---------------------------------------------------------------------------

const PT = 1;
const SITE = 1;
const penjaga = db
  .prepare(
    `SELECT id, full_name FROM users WHERE company_id = ? AND role = 'guard' AND is_active = 1 ORDER BY id`,
  )
  .all(PT) as Array<{ id: number; full_name: string }>;
const komandan = db
  .prepare(
    `SELECT id, full_name FROM users WHERE company_id = ? AND role = 'supervisor' AND is_active = 1 ORDER BY id`,
  )
  .all(PT) as Array<{ id: number; full_name: string }>;

cek("database uji punya minimal 2 petugas", penjaga.length >= 2, `ada=${penjaga.length}`);
cek("database uji punya minimal 1 komandan", komandan.length >= 1, `ada=${komandan.length}`);

if (penjaga.length >= 2) {
  const pengirim = penjaga[0];
  const rekanPulang = penjaga[1];

  // Bersihkan absensi uji lebih dulu agar hasilnya tidak tergantung sisa data.
  const hapusAbsen = db.prepare(
    `DELETE FROM attendance_logs WHERE company_id = ? AND user_id IN (?, ?) AND correction_note = 'uji-sos'`,
  );
  hapusAbsen.run(PT, pengirim.id, rekanPulang.id);

  /*
    Skenario inti Modul 6: dua petugas di lokasi yang sama.
    - pengirim: masuk, belum pulang (sedang bertugas)
    - rekanPulang: masuk DAN sudah pulang (seharusnya TIDAK menerima SOS)
    Inilah yang dikeluhkan di spesifikasi: dulu SOS tersiar ke semua perangkat
    PT, termasuk satpam yang sudah absen pulang dan sedang tidur.
  */
  const masuk = db.prepare(
    `INSERT INTO attendance_logs (company_id, site_id, user_id, attendance_date, status, check_in_at, check_out_at, correction_note)
     VALUES (?, ?, ?, ?, 'hadir', datetime('now'), ?, 'uji-sos')`,
  );
  masuk.run(PT, SITE, pengirim.id, hariIniWib(), null);
  masuk.run(PT, SITE, rekanPulang.id, hariIniWib(), new Date().toISOString());

  // Komandan juga diabsenkan masuk: aturan sos.sertakan_komandan memeriksa
  // isUserOnDuty, jadi komandan yang libur memang tidak boleh menerima.
  if (komandan.length) {
    db.prepare(
      `DELETE FROM attendance_logs WHERE company_id = ? AND user_id = ? AND correction_note = 'uji-sos'`,
    ).run(PT, komandan[0].id);
    masuk.run(PT, SITE, komandan[0].id, hariIniWib(), null);
  }

  const tokPengirim = sesiUntuk(pengirim.id);
  const picu = await api(tokPengirim, "/api/sos/trigger", {
    method: "POST",
    body: JSON.stringify({
      siteId: SITE,
      lat: -6.2255,
      lng: 106.8095,
      accuracyM: 12,
      emergencyType: "Kebakaran",
      note: "uji otomatis Modul 6",
    }),
  });
  cekSama("SOS berhasil dipicu petugas yang sedang bertugas", picu.status, 201);

  const sosId = Number(picu.body?.id);
  cek("  tiket SOS dibuat", Number.isFinite(sosId) && sosId > 0, `id=${sosId}`);

  if (sosId > 0) {
    const penerima = db
      .prepare(`SELECT user_id, user_role, reason FROM sos_recipients WHERE sos_id = ?`)
      .all(sosId) as Array<{ user_id: number; user_role: string; reason: string }>;
    const idPenerima = new Set(penerima.map((r) => r.user_id));

    cek(
      "petugas yang SUDAH ABSEN PULANG tidak menerima SOS",
      !idPenerima.has(rekanPulang.id),
      `penerima=${[...idPenerima].join(",")}`,
    );
    cek(
      "pengirim tidak dikirimi SOS-nya sendiri",
      !idPenerima.has(pengirim.id),
    );
    if (komandan.length) {
      cek(
        "komandan yang sedang bertugas menerima SOS",
        idPenerima.has(komandan[0].id),
        `alasan=${penerima.find((r) => r.user_id === komandan[0].id)?.reason ?? "-"}`,
      );
    }
    cek(
      "setiap penerima punya alasan yang tercatat (bertugas/komandan/admin_pt/...)",
      penerima.length > 0 &&
        penerima.every((r) =>
          ["bertugas", "komandan", "admin_pt", "super_admin", "lokasi_lain", "pelapor"].includes(
            r.reason,
          ),
        ),
      penerima.map((r) => r.reason).join(","),
    );
    cekSama(
      "recipient_count di sos_alerts sama dengan jumlah baris penerima",
      (db.prepare(`SELECT recipient_count FROM sos_alerts WHERE id = ?`).get(sosId) as any)
        ?.recipient_count,
      penerima.length,
    );

    // Admin PT selalu ikut (default sos.sertakan_admin_pt = true), walaupun
    // tidak absen — admin tidak melakukan absensi lapangan.
    const adminPt = db
      .prepare(
        `SELECT id FROM users WHERE company_id = ? AND role IN ('company_admin','owner') AND is_active = 1`,
      )
      .all(PT) as Array<{ id: number }>;
    cek(
      "admin PT ikut menerima walau tidak absen (sesuai default pengaturan)",
      adminPt.length === 0 || adminPt.some((a) => idPenerima.has(a.id)),
    );

    // ---------------------------------------------------------------------
    console.log("\n--- 2. Isolasi multi-PT ---");
    // ---------------------------------------------------------------------
    cek(
      "tidak ada penerima dari PT lain",
      penerima.every((r) => {
        const u = db.prepare(`SELECT company_id, role FROM users WHERE id = ?`).get(r.user_id) as any;
        return u && (Number(u.company_id) === PT || u.role === "super_admin");
      }),
    );

    // ---------------------------------------------------------------------
    console.log("\n--- 3. Hak akses aksi SOS ditegakkan server ---");
    // ---------------------------------------------------------------------
    /*
      Petugas biasa TIDAK punya izin sos.respond (lihat src/lib/rbac.ts:
      'sos.respond' ada di daftar yang DIMATIKAN untuk guard). Jadi petugas
      yang bukan pengirim tidak boleh menutup SOS orang lain.
    */
    const tokRekan = sesiUntuk(rekanPulang.id);
    const tutupOlehRekan = await api(tokRekan, `/api/sos/${sosId}/close`, {
      method: "POST",
      body: JSON.stringify({ closureStatus: "handled", note: "uji akses" }),
    });
    cek(
      "petugas lain DITOLAK menutup SOS milik orang lain",
      tutupOlehRekan.status === 403,
      `status=${tutupOlehRekan.status}`,
    );

    const batalOlehRekan = await api(tokRekan, `/api/sos/${sosId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: "uji akses tidak sah" }),
    });
    cek(
      "petugas lain DITOLAK membatalkan SOS milik orang lain",
      batalOlehRekan.status === 403,
      `status=${batalOlehRekan.status}`,
    );

    const statusMasihAktif = (
      db.prepare(`SELECT status FROM sos_alerts WHERE id = ?`).get(sosId) as any
    )?.status;
    cek(
      "  SOS masih aktif setelah dua percobaan tidak sah",
      statusMasihAktif !== "resolved",
      `status=${statusMasihAktif}`,
    );

    /*
      Sisi lain dari hak akses yang sama, dan inilah yang paling mudah luput:
      KOMANDAN/ADMIN yang MEMANG punya izin sos.respond harus BOLEH menutup SOS
      anggotanya. Kalau ini 403, artinya pemeriksaan izin di dalam rute salah
      sumber datanya dan petugas lapangan tidak bisa ditolong siapa pun.
    */
    if (komandan.length) {
      const tokKomandan = sesiUntuk(komandan[0].id);
      const lihatKomandan = await api(tokKomandan, `/api/sos/${sosId}`);
      cekSama("komandan BOLEH membuka detail SOS", lihatKomandan.status, 200);

      const responsKomandan = await api(tokKomandan, `/api/sos/${sosId}/respond`, {
        method: "POST",
        body: JSON.stringify({ action: "menuju", note: "uji otomatis" }),
      });
      cekSama("komandan BOLEH merespons SOS (menuju lokasi)", responsKomandan.status, 200);

      const tutupKomandan = await api(tokKomandan, `/api/sos/${sosId}/close`, {
        method: "POST",
        body: JSON.stringify({ closureStatus: "handled", note: "situasi aman, uji otomatis" }),
      });
      cekSama("komandan BOLEH menutup SOS anggotanya", tutupKomandan.status, 200);
      cekSama(
        "  status SOS menjadi resolved",
        (db.prepare(`SELECT status FROM sos_alerts WHERE id = ?`).get(sosId) as any)?.status,
        "resolved",
      );
    }

    // Pengirim sendiri BOLEH membatalkan (salah tekan adalah kasus nyata).
    const batalOlehPengirim = await api(tokPengirim, `/api/sos/${sosId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: "salah tekan, uji otomatis" }),
    });
    cek(
      "pengirim BOLEH membatalkan SOS-nya sendiri (bukan ditolak 403)",
      batalOlehPengirim.status !== 403,
      `status=${batalOlehPengirim.status}`,
    );

    // Bersih-bersih tiket uji.
    db.prepare(`DELETE FROM sos_location_trail WHERE sos_id = ?`).run(sosId);
    db.prepare(`DELETE FROM sos_responders WHERE sos_id = ?`).run(sosId);
    db.prepare(`DELETE FROM sos_recipients WHERE sos_id = ?`).run(sosId);
    db.prepare(`DELETE FROM sos_alerts WHERE id = ?`).run(sosId);
  }

  hapusAbsen.run(PT, pengirim.id, rekanPulang.id);
  if (komandan.length) {
    db.prepare(
      `DELETE FROM attendance_logs WHERE company_id = ? AND user_id = ? AND correction_note = 'uji-sos'`,
    ).run(PT, komandan[0].id);
  }
}

// ---------------------------------------------------------------------------
console.log("\n--- 4. Tidak disiarkan ke seluruh PT (A2) ---");
// ---------------------------------------------------------------------------
const blokDispatch = sumber.slice(
  sumber.indexOf("function dispatchSosAlert"),
  sumber.indexOf("function generateTicketNo"),
);
cek("dispatchSosAlert ditemukan", blokDispatch.length > 200, `panjang=${blokDispatch.length}`);
cek(
  "isi SOS dikirim hanya ke penerima terpilih (broadcastToUsers)",
  blokDispatch.includes("broadcastToUsers(recipients.map"),
);
cek(
  "  siaran ke seluruh PT hanya berisi ringkasan status, bukan detail penerima",
  blokDispatch.includes("broadcastToCompany(companyId, 'sos:updated'") &&
    !blokDispatch.includes("broadcastToCompany(companyId, 'sos:triggered'"),
);
cek(
  "penerima disimpan ke tabel sos_recipients (bisa diaudit)",
  blokDispatch.includes("persistSosRecipients"),
);
cek(
  "ada jaring pengaman bila tidak ada petugas bertugas (naik ke admin/komandan)",
  blokDispatch.includes("hasOnDutyGuard"),
);

// ---------------------------------------------------------------------------
console.log("\n--- 4b. Penerima disiarkan dengan kolom yang benar ---");
// ---------------------------------------------------------------------------
/*
  listSosRecipients() memberi alias "r.user_id as id". Siapa pun yang memakai
  r.user_id pada hasilnya akan mendapat undefined -> Number(undefined) = NaN,
  dan broadcastToUsers membuang NaN lewat Number.isFinite. Akibatnya penerima
  SOS tidak pernah diberi tahu saat bukti foto/audio diunggah. Bug ini nyata
  dan sudah diperbaiki; uji ini menjaga agar tidak kembali.
*/
const blokDaftar = sumber.slice(
  sumber.indexOf("function listSosRecipients"),
  sumber.indexOf("function listSosResponders"),
);
cek("listSosRecipients memberi alias user_id menjadi id", blokDaftar.includes("r.user_id as id"));
const pemakaiSalah = sumber
  .split(String.fromCharCode(10))
  .filter((l) => l.includes("listSosRecipients(") && l.includes("r.user_id"));
cek(
  "tidak ada pemakai listSosRecipients yang membaca r.user_id (jadi NaN)",
  pemakaiSalah.length === 0,
  pemakaiSalah.join(" | "),
);

// ---------------------------------------------------------------------------
console.log("\n--- 5. Tidak ada nilai ditulis langsung di kode (A2) ---");
// ---------------------------------------------------------------------------
const katalog = bacaBerkas("server/settings.ts");
for (const kunci of [
  "sos.durasi_tahan_detik",
  "sos.jeda_eskalasi_detik",
  "sos.sertakan_lokasi_lain_langsung",
  "sos.sertakan_komandan",
  "sos.sertakan_admin_pt",
  "sos.sertakan_super_admin",
  "sos.mode_diam",
  "sos.interval_gps_detik",
]) {
  cek(`pengaturan ${kunci} ada di katalog`, katalog.includes(`"${kunci}"`));
  cek(`  ${kunci} dibaca server, bukan ditulis di kode`, sumber.includes(`"${kunci}"`));
}

// ---------------------------------------------------------------------------
console.log("\n--- 5b. Notifikasi Telegram SOS terisolasi per PT (A2) ---");
// ---------------------------------------------------------------------------
/*
  Dulu fungsi ini memakai satu TELEGRAM_BOT_TOKEN + SOS_TELEGRAM_CHAT_IDS
  global dari .env untuk SEMUA PT, sehingga SOS milik PT A terkirim ke grup
  Telegram PT B lengkap dengan nama petugas dan koordinatnya. Sekarang memakai
  token milik PT itu sendiri dari cs_secrets (Modul 7).
*/
const blokTg = sumber.slice(
  sumber.indexOf("async function notifySosEscalationTelegram"),
  sumber.indexOf("function izinPengguna"),
);
cek("fungsi notifikasi Telegram SOS ditemukan", blokTg.length > 300, "panjang=" + blokTg.length);
cek(
  "tidak memakai token global dari .env",
  !blokTg.includes("TELEGRAM_BOT_TOKEN") && !blokTg.includes("SOS_TELEGRAM_CHAT_IDS"),
);
cek("token diambil per PT dari cs_secrets", blokTg.includes("cs_secrets"));
cek("  token dibaca terenkripsi, bukan teks biasa", blokTg.includes("bukaRahasia"));
cek("penerima dibatasi company_id PT itu", blokTg.includes("company_id = ?"));
cek("  hanya CS aktif yang sudah terhubung", blokTg.includes("telegram_chat_id IS NOT NULL"));
cek(
  "tidak memanggil api.telegram.org langsung (lewat lapisan telegram.ts)",
  !blokTg.includes("api.telegram.org"),
);
cek("teks disaring dengan teksAman (escape MarkdownV2)", blokTg.includes("teksAman("));
cek(
  "  tidak mengirim NIK/rekening/nominal gaji ke Telegram",
  !blokTg.includes("nik") && !blokTg.includes("rekening") && !blokTg.includes("salary"),
);
cek(
  "kegagalan Telegram tidak menggagalkan eskalasi SOS",
  blokTg.includes("catch") && blokTg.includes("console.warn"),
);

// ---------------------------------------------------------------------------
console.log("\n--- 6. Waktu memakai waktu server Asia/Jakarta (A2) ---");
// ---------------------------------------------------------------------------
const blokPenerima = sumber.slice(
  sumber.indexOf("function resolveSosRecipients"),
  sumber.indexOf("function persistSosRecipients"),
);
cek(
  "filter absensi memakai tanggal WIB dari server",
  blokPenerima.includes("jakartaDateIso()"),
);
cek(
  "  shift lintas tengah malam ikut dihitung (hari ini DAN kemarin)",
  blokPenerima.includes("jakartaDateIso(-1)"),
);
cek(
  "nomor tiket SOS memakai zona Asia/Jakarta",
  sumber.includes('timeZone: "Asia/Jakarta"') && sumber.includes("SOS-"),
);

// ---------------------------------------------------------------------------
console.log("\n--- 7. Super Admin menangani SOS dari PT lain ---");
// ---------------------------------------------------------------------------
/*
  Super Admin menerima SOS dari SEMUA PT. Dulu setiap rute tangani SOS
  mencari tiket memakai PT milik akun Super Admin sendiri, sehingga SOS dari
  PT lain dijawab 404 "SOS tidak ditemukan" saat ditekan "Tangani".
*/
{
  const sa = db.prepare(`SELECT id, company_id FROM users WHERE role = 'super_admin' AND is_active = 1 ORDER BY id LIMIT 1`).get() as any;
  const lain = sa
    ? (db.prepare(
        `SELECT s.id AS site_id, s.company_id, u.id AS user_id FROM sites s JOIN users u ON u.company_id = s.company_id
          WHERE s.company_id <> ? AND u.is_active = 1 ORDER BY s.id LIMIT 1`,
      ).get(sa.company_id) as any)
    : null;
  cek("database uji punya Super Admin dan PT lain", Boolean(sa && lain));
  if (sa && lain) {
    const buat = () =>
      Number(
        db.prepare(
          `INSERT INTO sos_alerts (company_id, site_id, user_id, lat, lng, accuracy_m, location_source, status, escalation_level, note, ticket_no, emergency_type, dispatch_mode)
           VALUES (?, ?, ?, -6.2, 106.8, 10, 'device_gps', 'active', 1, 'uji-sos-lintas-pt', ?, 'Darurat Umum', 'targeted')`,
        ).run(lain.company_id, lain.site_id, lain.user_id, `UJI-SOSX-${crypto.randomUUID().slice(0, 8)}`).lastInsertRowid,
      );
    const bersih = (id: number) => {
      for (const t of ["sos_location_trail", "sos_responders", "sos_recipients"]) db.prepare(`DELETE FROM ${t} WHERE sos_id = ?`).run(id);
      db.prepare(`DELETE FROM sos_alerts WHERE id = ?`).run(id);
    };
    const tokSa = sesiUntuk(sa.id);
    const a = buat();
    cekSama("Super Admin BOLEH membuka detail SOS PT lain", (await api(tokSa, `/api/sos/${a}`)).status, 200);
    const r = await api(tokSa, `/api/sos/${a}/respond`, { method: "POST", body: JSON.stringify({ action: "menuju" }) });
    cekSama("Super Admin BOLEH menangani (menuju) SOS PT lain", r.status, 200);
    cekSama("  responder tercatat di PT SOS, bukan PT Super Admin",
      (db.prepare(`SELECT company_id FROM sos_responders WHERE sos_id = ? LIMIT 1`).get(a) as any)?.company_id, lain.company_id);
    const tutup = await api(tokSa, `/api/sos/${a}/close`, { method: "POST", body: JSON.stringify({ closureStatus: "handled", note: "aman" }) });
    cekSama("Super Admin BOLEH menutup SOS PT lain", tutup.status, 200);
    cekSama("  status SOS menjadi resolved", (db.prepare(`SELECT status FROM sos_alerts WHERE id = ?`).get(a) as any)?.status, "resolved");
    bersih(a);

    const b = buat();
    const st = await api(tokSa, `/api/sos/${b}/status`, { method: "PATCH", body: JSON.stringify({ status: "acknowledged" }) });
    cekSama("Super Admin BOLEH ubah status SOS PT lain (monitoring)", st.status, 200);
    const selesai = await api(tokSa, `/api/sos/${b}/status`, { method: "PATCH", body: JSON.stringify({ status: "resolved" }) });
    cekSama("Super Admin BOLEH menyelesaikan SOS PT lain (monitoring)", selesai.status, 200);
    bersih(b);

    // Alarm yang dipulihkan saat aplikasi dibuka ulang (?penerima=1) harus
    // menemukan SOS PT lain yang memang dikirim ke Super Admin.
    const d = buat();
    db.prepare(`INSERT INTO sos_recipients (company_id, sos_id, user_id, user_name, user_role, reason, escalation_level, was_online) VALUES (?, ?, ?, 'SA', 'super_admin', 'super_admin', 1, 1)`)
      .run(lain.company_id, d, sa.id);
    const daftar = await api(tokSa, `/api/sos/alerts?status=active&page_size=5&penerima=1`);
    const isiDaftar = JSON.stringify(daftar.body ?? {});
    cek("alarm Super Admin (penerima=1) memuat SOS PT lain", daftar.status === 200 && isiDaftar.includes(`"id":${d},`), `status=${daftar.status}`);
    bersih(d);

    // Isolasi tetap: admin PT biasa tetap tidak boleh menyentuh SOS PT lain.
    const adm = db.prepare(`SELECT id FROM users WHERE company_id = ? AND role IN ('company_admin','supervisor') AND is_active = 1 LIMIT 1`).get(sa.company_id) as any;
    if (adm) {
      const c = buat();
      const tokAdm = sesiUntuk(adm.id);
      cekSama("admin/komandan PT lain TETAP ditolak menangani SOS PT lain", (await api(tokAdm, `/api/sos/${c}/respond`, { method: "POST", body: JSON.stringify({ action: "menuju" }) })).status, 404);
      bersih(c);
    }
  }
}

console.log(`\n${gagal === 0 ? "SEMUA UJI SOS LULUS" : `${gagal} UJI GAGAL`}`);
db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-sos'").run();
process.exit(gagal === 0 ? 0 : 1);
