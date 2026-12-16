/**
 * Uji Modul 7 — Customer Service (AI lalu 3 CS di Telegram).
 *
 * Yang diuji di sini adalah ATURAN yang paling mudah salah dan paling mahal
 * bila salah:
 *  - maksimal 3 CS, ditegakkan server (bukan hanya tombol disembunyikan),
 *  - klaim tiket ATOMIK: dua CS bersamaan -> hanya satu berhasil,
 *  - webhook menolak permintaan tanpa secret token yang benar,
 *  - chat_id asing tidak bisa membalas tiket,
 *  - isolasi multi-PT: PT lain tidak bisa melihat/menyentuh CS & tiket,
 *  - data sensitif (NIK, rekening, nominal) tidak pernah masuk ke Telegram,
 *  - rahasia (token bot, API key) tidak pernah terkirim utuh ke klien.
 */
import "../server/env.ts";
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import crypto from "crypto";
import { signSessionToken } from "../server/auth.ts";
import { bukaRahasia, kunciRahasia, terenkripsi, topengRahasia } from "../server/rahasia.ts";
import {
  cariPengetahuan,
  mintaManusia,
  ringkas,
  saringDataSensitif,
  susunInstruksi,
  terdeteksiFrustrasi,
  topikWajibManusia,
} from "../server/cs-ai.ts";
import { klasifikasiTiket, labelKategori, KATEGORI_CS } from "../server/cs-ai.ts";
import { lampiranSah } from "../server/cs-berkas.ts";
import { dalamJamOperasional, bolehKirim, MAKS_CS } from "../server/cs-service.ts";
import path from "node:path";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";

const BASE = `http://127.0.0.1:${process.env.PORT_UJI || 3991}`;
const db = new Database("data/patroli.db");
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};
const cekSama = (nama: string, dapat: unknown, harap: unknown) =>
  cek(nama, String(dapat) === String(harap), `dapat=${dapat} harap=${harap}`);

function sesiUntuk(userId: number) {
  const u = db.prepare("SELECT id, company_id, role FROM users WHERE id = ?").get(userId) as any;
  if (!u) throw new Error(`user ${userId} tidak ada di database uji`);
  const sid = crypto.randomUUID();
  db.prepare("INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?,?,?,?)")
    .run(sid, u.id, "uji-cs", Date.now() + 3600_000);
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
console.log("--- 1. Enkripsi rahasia (A2: rahasia tidak pernah ke HP) ---");
// ---------------------------------------------------------------------------
const TOKEN_PALSU = "123456789:AAHdemoTokenUjiCakraGuard1234567890ab";
const terkunci = kunciRahasia(TOKEN_PALSU);
cek("hasil enkripsi tidak memuat token asli", !terkunci.includes("AAHdemoToken"));
cek("ditandai sebagai terenkripsi", terenkripsi(terkunci));
cekSama("dapat dibuka kembali", bukaRahasia(terkunci), TOKEN_PALSU);
cek("dua enkripsi nilai sama menghasilkan teks berbeda (IV acak)", kunciRahasia(TOKEN_PALSU) !== terkunci);
cekSama("nilai rusak -> null, bukan melempar", bukaRahasia("enc.v1:a:b:c"), "null");
cekSama("nilai kosong -> null", bukaRahasia(null), "null");
const topeng = topengRahasia(TOKEN_PALSU);
cek("topeng menyembunyikan badan token", !topeng.includes("AAHdemoToken"), topeng);
cek("topeng tetap menampilkan id bot untuk verifikasi admin", topeng.startsWith("123456789:"));

// ---------------------------------------------------------------------------
console.log("\n--- 2. Penyaringan data sensitif sebelum ke Telegram (7.6) ---");
// ---------------------------------------------------------------------------
const pesanSensitif =
  "NIK saya 3201234567890123, rekening 1234567890, gaji saya Rp 8.149.884 kok dipotong?";
const disaring = saringDataSensitif(pesanSensitif);
cek("NIK 16 digit disembunyikan", !disaring.includes("3201234567890123"), disaring);
cek("nomor rekening disembunyikan", !disaring.includes("1234567890"));
cek("nominal rupiah disembunyikan", !disaring.includes("8.149.884"));
cek("inti keluhan tetap terbaca", disaring.includes("dipotong"));
const ringkasan = ringkas(pesanSensitif, 400);
cek("ringkasan juga tersaring", !ringkasan.includes("3201234567890123"));
cek("ringkasan panjang dipotong", ringkas("a".repeat(900), 100).length <= 100);

// ---------------------------------------------------------------------------
console.log("\n--- 3. Aturan penerusan ke manusia (7.2) ---");
// ---------------------------------------------------------------------------
cek("minta manusia: 'mau bicara dengan cs'", mintaManusia("saya mau bicara dengan cs dong"));
cek("minta manusia: 'bukan bot'", mintaManusia("Saya mau tanya ke orang, bukan bot"));
cek("pertanyaan biasa bukan minta manusia", !mintaManusia("jam berapa shift saya besok?"));
cek("frustrasi: kata kesal", terdeteksiFrustrasi("ini percuma, tidak membantu sama sekali"));
cek("frustrasi: huruf kapital semua", terdeteksiFrustrasi("TOLONG SEGERA DIPROSES SEKARANG"));
cek("frustrasi: tanda seru berulang", terdeteksiFrustrasi("tolong dong!!!"));
cek("pertanyaan tenang bukan frustrasi", !terdeteksiFrustrasi("Selamat pagi, mau tanya jadwal."));
const DAFTAR_TOPIK = "gaji salah,pemutusan kerja,kecelakaan kerja,ancaman,pelecehan,data rekening";
cekSama("topik wajib terdeteksi", topikWajibManusia("gaji salah bulan ini", DAFTAR_TOPIK), "gaji salah");
cekSama("topik lain tidak terdeteksi", topikWajibManusia("cara ganti foto profil", DAFTAR_TOPIK), "null");
cek("daftar topik kosong tidak error", topikWajibManusia("apa saja", "") === null);

// ---------------------------------------------------------------------------
console.log("\n--- 4. Pencarian FAQ: lebih baik diam daripada salah ---");
// ---------------------------------------------------------------------------
const FAQ = [
  { id: 1, question: "Bagaimana cara absen masuk?", answer: "Buka menu Absensi, pilih shift, lalu tekan Absen Masuk." },
  { id: 2, question: "Kenapa slip gaji belum muncul?", answer: "Slip gaji muncul setelah periode payroll dikunci HRD." },
];
const temu = cariPengetahuan("cara absen masuk bagaimana", FAQ);
cekSama("FAQ absen ditemukan", temu?.item.id, 1);
const temu2 = cariPengetahuan("slip gaji belum muncul kenapa", FAQ);
cekSama("FAQ slip ditemukan", temu2?.item.id, 2);
cekSama(
  "pertanyaan tak terkait TIDAK dijawab FAQ (ambang 0,5)",
  cariPengetahuan("bagaimana cuaca di jakarta hari minggu", FAQ),
  "null",
);
cekSama("pesan kosong tidak error", cariPengetahuan("", FAQ), "null");

// ---------------------------------------------------------------------------
console.log("\n--- 5. Instruksi AI melarang mengarang & melihat data lain ---");
// ---------------------------------------------------------------------------
const instruksi = susunInstruksi({
  namaAsisten: "Asisten Cakra",
  gaya: "ramah-formal",
  fakta: {
    nama: "Budi",
    peran: "guard",
    namaPt: "PT Uji",
    namaLokasi: "Pos A",
    jadwalBerikut: "2026-12-11, Pagi (07:00-15:00)",
    statusAbsenHariIni: "status hadir",
    statusSlipTerakhir: "periode 2026-11, status locked",
  },
  pengetahuan: FAQ,
});
cek("melarang menduga", /jangan menduga/i.test(instruksi));
cek("melarang data pengguna lain", /pengguna lain/i.test(instruksi));
cek("melarang NIK/rekening/nominal", /NIK, nomor rekening/i.test(instruksi));
cek("menyertakan fakta pengguna itu saja", instruksi.includes("Budi") && instruksi.includes("Pos A"));
cek("menyertakan FAQ", instruksi.includes("cara absen masuk") || instruksi.includes("Bagaimana cara absen masuk?"));
cek("ada penanda [TERUSKAN] untuk diperiksa server", instruksi.includes("[TERUSKAN]"));

// ---------------------------------------------------------------------------
console.log("\n--- 6. Jam operasional memakai waktu server + lintas tengah malam ---");
// ---------------------------------------------------------------------------
// 09:00 WIB = 02:00 UTC.
const pagiWib = new Date("2026-12-10T02:00:00Z");
const malamWib = new Date("2026-12-10T16:00:00Z"); // 23:00 WIB
cek("08:00-17:00, jam 09:00 WIB -> buka", dalamJamOperasional("08:00", "17:00", "Asia/Jakarta", pagiWib));
cek("08:00-17:00, jam 23:00 WIB -> tutup", !dalamJamOperasional("08:00", "17:00", "Asia/Jakarta", malamWib));
cek("shift malam 20:00-06:00, jam 23:00 -> buka", dalamJamOperasional("20:00", "06:00", "Asia/Jakarta", malamWib));
cek("shift malam 20:00-06:00, jam 09:00 -> tutup", !dalamJamOperasional("20:00", "06:00", "Asia/Jakarta", pagiWib));
cek("00:00-00:00 dianggap 24 jam", dalamJamOperasional("00:00", "00:00", "Asia/Jakarta", malamWib));
// Zona WIT (Asia/Jayapura, +9): 02:00 UTC = 11:00 WIT.
cek("zona lokasi dihormati (WIT)", dalamJamOperasional("10:00", "12:00", "Asia/Jayapura", pagiWib));
cek("zona WIB untuk jam sama -> tutup", !dalamJamOperasional("10:00", "12:00", "Asia/Jakarta", pagiWib));

// ---------------------------------------------------------------------------
console.log("\n--- 7. Pembatas laju per AKUN, bukan per IP ---");
// ---------------------------------------------------------------------------
db.prepare("DELETE FROM cs_rate_limits WHERE subject LIKE 'uji:%'").run();
db.prepare("DELETE FROM cs_tickets WHERE ticket_no LIKE 'CS-UJI-%'").run();
let terakhir = { boleh: true, sisa: 0, tungguDetik: 0 };
for (let i = 0; i < 4; i++) terakhir = bolehKirim(db, "uji:a", 3);
cek("pesan ke-4 dari batas 3 ditolak", !terakhir.boleh);
cek("diberi tahu berapa lama harus menunggu", terakhir.tungguDetik > 0, `${terakhir.tungguDetik}s`);
const lain = bolehKirim(db, "uji:b", 3);
cek("AKUN LAIN tidak terkena blokir (bukan per IP)", lain.boleh);
db.prepare("DELETE FROM cs_rate_limits WHERE subject LIKE 'uji:%'").run();

// ---------------------------------------------------------------------------
console.log("\n--- 8. API: batas MAKSIMAL 3 CS ditegakkan backend ---");
// ---------------------------------------------------------------------------
cekSama("konstanta batas CS", MAKS_CS, 3);
const superTok = sesiUntuk(1);

// PT uji sendiri supaya tidak merusak data demo.
const PT_UJI = 902;
const PT_LAIN = 903;
db.prepare("DELETE FROM cs_agents WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_tickets WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_secrets WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_knowledge WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
for (const [id, nama] of [[PT_UJI, "PT Uji CS"], [PT_LAIN, "PT Lain CS"]] as Array<[number, string]>) {
  db.prepare("INSERT OR IGNORE INTO companies (id, code, name) VALUES (?, ?, ?)").run(
    id,
    `UJICS${id}`,
    nama,
  );
}

const buatAgen = (nama: string, pt = PT_UJI) =>
  api(superTok, `/api/cs/agents?companyId=${pt}`, {
    method: "POST",
    body: JSON.stringify({ nama, usernameTelegram: nama.toLowerCase().replace(/\s/g, "") }),
  });

const a1 = await buatAgen("CS Satu");
const a2 = await buatAgen("CS Dua");
const a3 = await buatAgen("CS Tiga");
cekSama("CS ke-1 dibuat", a1.status, 201);
cekSama("CS ke-2 dibuat", a2.status, 201);
cekSama("CS ke-3 dibuat", a3.status, 201);
const a4 = await buatAgen("CS Empat");
cekSama("CS ke-4 DITOLAK server", a4.status, 409);
cekSama("  kode galat jelas", a4.body?.code, "MAKS_CS");
cek("  pesan galat memberi jalan keluar", /nonaktifkan|hapus/i.test(a4.body?.error || ""), a4.body?.error);

const jumlahDb = db
  .prepare("SELECT COUNT(*) AS n FROM cs_agents WHERE company_id = ?")
  .get(PT_UJI) as { n: number };
cekSama("database benar-benar hanya punya 3 CS", jumlahDb.n, 3);

cek("nama CS kosong ditolak", (await buatAgen("")).status === 400);
const tanpaKontak = await api(superTok, `/api/cs/agents?companyId=${PT_UJI}`, {
  method: "POST",
  body: JSON.stringify({ nama: "Tanpa Kontak" }),
});
cekSama("CS tanpa username & telepon ditolak", tanpaKontak.status, 400);

// ---------------------------------------------------------------------------
console.log("\n--- 9. Token bot: hanya Super Admin, tidak pernah utuh ke klien ---");
// ---------------------------------------------------------------------------
const daftar = await api(superTok, `/api/cs/agents?companyId=${PT_UJI}`);
cekSama("daftar CS terbaca", daftar.status, 200);
const teksDaftar = JSON.stringify(daftar.body);
cek("respons TIDAK memuat token bot utuh", !teksDaftar.includes("AAHdemoToken"));
cek("respons menjelaskan batasan Telegram ke admin", /nomor HP/i.test(daftar.body?.catatanTelegram || ""));
cekSama("maksCs diberitahukan ke panel", daftar.body?.maksCs, 3);
cek("semua CS berstatus belum terhubung", (daftar.body?.agents || []).every((a: any) => !a.terhubung));

// Admin PT (bukan super admin) tidak boleh mengisi token.
const adminRow = db
  .prepare("SELECT id FROM users WHERE role IN ('company_admin','owner') LIMIT 1")
  .get() as { id: number } | undefined;
if (adminRow) {
  const adminTok = sesiUntuk(adminRow.id);
  const coba = await api(adminTok, "/api/cs/telegram/token", {
    method: "PUT",
    body: JSON.stringify({ token: TOKEN_PALSU }),
  });
  cekSama("Admin PT DITOLAK mengisi token bot", coba.status, 403);
  cekSama("  kodenya jelas", coba.body?.code, "HANYA_SUPER_ADMIN");
} else {
  cek("Admin PT ditolak mengisi token bot", false, "tidak ada user admin di database uji");
}

const tokenNgawur = await api(superTok, `/api/cs/telegram/token?companyId=${PT_UJI}`, {
  method: "PUT",
  body: JSON.stringify({ token: "bukan-token" }),
});
cekSama("format token salah ditolak sebelum menyentuh Telegram", tokenNgawur.status, 400);

// ---------------------------------------------------------------------------
console.log("\n--- 10. Isolasi multi-PT ---");
// ---------------------------------------------------------------------------
const agenPtLain = await buatAgen("CS PT Lain", PT_LAIN);
cekSama("CS dibuat di PT lain", agenPtLain.status, 201);
const idPtLain = Number(agenPtLain.body?.id);

// Mengubah CS milik PT lain dengan scope PT uji harus 404 (seolah tidak ada).
const silang = await api(superTok, `/api/cs/agents/${idPtLain}?companyId=${PT_UJI}`, {
  method: "PUT",
  body: JSON.stringify({ nama: "Dibajak" }),
});
cekSama("ubah CS PT lain -> 404", silang.status, 404);
const namaMasih = db.prepare("SELECT name FROM cs_agents WHERE id = ?").get(idPtLain) as {
  name: string;
};
cekSama("  nama CS PT lain tidak berubah", namaMasih.name, "CS PT Lain");

const hapusSilang = await api(superTok, `/api/cs/agents/${idPtLain}?companyId=${PT_UJI}`, {
  method: "DELETE",
});
cekSama("hapus CS PT lain -> 404", hapusSilang.status, 404);

const daftarPtUji = await api(superTok, `/api/cs/agents?companyId=${PT_UJI}`);
cek(
  "CS PT lain tidak muncul di daftar PT uji",
  !(daftarPtUji.body?.agents || []).some((a: any) => a.nama === "CS PT Lain"),
);

// ---------------------------------------------------------------------------
console.log("\n--- 11. Webhook Telegram: secret token WAJIB cocok ---");
// ---------------------------------------------------------------------------
// Pasang token bot & secret langsung ke database (tanpa menyentuh Telegram).
db.prepare(
  `INSERT INTO cs_secrets (company_id, name, value_encrypted, masked_hint)
   VALUES (?, 'telegram_bot_token', ?, ?)
   ON CONFLICT(company_id, name) DO UPDATE SET value_encrypted = excluded.value_encrypted`,
).run(PT_UJI, kunciRahasia(TOKEN_PALSU), topengRahasia(TOKEN_PALSU));
const SECRET_UJI = "rahasia-webhook-uji-0123456789abcdef";
db.prepare(
  `INSERT INTO cs_secrets (company_id, name, value_encrypted, masked_hint)
   VALUES (?, 'telegram_webhook_secret', ?, '')
   ON CONFLICT(company_id, name) DO UPDATE SET value_encrypted = excluded.value_encrypted`,
).run(PT_UJI, kunciRahasia(SECRET_UJI));

const kirimWebhook = async (secret: string | null, muatan: unknown) => {
  const r = await fetch(`${BASE}/api/cs/telegram/webhook/${PT_UJI}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(secret ? { "X-Telegram-Bot-Api-Secret-Token": secret } : {}),
    },
    body: JSON.stringify(muatan),
  });
  return r.status;
};

// Ambil kode hubung CS pertama untuk uji /start.
const agenSatu = db
  .prepare("SELECT id, link_code FROM cs_agents WHERE company_id = ? ORDER BY id ASC LIMIT 1")
  .get(PT_UJI) as { id: number; link_code: string };

const CHAT_PALSU = "99000001";
const startPalsu = {
  message: { message_id: 1, chat: { id: CHAT_PALSU }, text: `/start ${agenSatu.link_code}` },
};

// Tanpa secret: tidak boleh ada efek apa pun.
cekSama("tanpa header secret -> 200 (tidak memancing kirim ulang)", await kirimWebhook(null, startPalsu), 200);
let sesudah = db.prepare("SELECT telegram_chat_id FROM cs_agents WHERE id = ?").get(agenSatu.id) as {
  telegram_chat_id: string | null;
};
cekSama("  CS TIDAK terhubung tanpa secret", sesudah.telegram_chat_id, "null");

cekSama("secret salah -> 200", await kirimWebhook("salah-sekali", startPalsu), 200);
sesudah = db.prepare("SELECT telegram_chat_id FROM cs_agents WHERE id = ?").get(agenSatu.id) as any;
cekSama("  CS TIDAK terhubung dengan secret salah", sesudah.telegram_chat_id, "null");

// Secret dengan panjang sama tapi isi beda (menguji timingSafeEqual aman).
const secretSamaPanjang = "x".repeat(SECRET_UJI.length);
cekSama("secret beda isi, sama panjang -> ditolak", await kirimWebhook(secretSamaPanjang, startPalsu), 200);
sesudah = db.prepare("SELECT telegram_chat_id FROM cs_agents WHERE id = ?").get(agenSatu.id) as any;
cekSama("  tetap tidak terhubung", sesudah.telegram_chat_id, "null");

// PT yang tidak punya token bot: webhook diabaikan.
cekSama(
  "webhook PT tanpa token bot diabaikan",
  await (async () => {
    const r = await fetch(`${BASE}/api/cs/telegram/webhook/${PT_LAIN}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": SECRET_UJI },
      body: JSON.stringify(startPalsu),
    });
    return r.status;
  })(),
  200,
);

// companyId ngawur tidak boleh membuat server error.
cekSama(
  "companyId bukan angka -> 200, bukan 500",
  await (async () => {
    const r = await fetch(`${BASE}/api/cs/telegram/webhook/abc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    return r.status;
  })(),
  200,
);

// ---------------------------------------------------------------------------
console.log("\n--- 12. Klaim tiket ATOMIK (7.4) ---");
// ---------------------------------------------------------------------------
/**
 * Klaim diuji langsung di tingkat database dengan UPDATE bersyarat yang sama
 * dengan yang dipakai server. Inilah jaminannya: dua CS menekan AMBIL
 * bersamaan, hanya satu yang melihat changes === 1.
 */
const agenSemua = db
  .prepare("SELECT id, name FROM cs_agents WHERE company_id = ? ORDER BY id ASC")
  .all(PT_UJI) as Array<{ id: number; name: string }>;

const nomorUji = `CS-UJI-${Date.now()}`;
const tiketUji = db
  .prepare(
    `INSERT INTO cs_tickets
       (company_id, ticket_no, user_id, user_name, user_role, status, escalated_at, ai_summary)
     VALUES (?, ?, 1, 'Penguji', 'guard', 'antrean', datetime('now'), 'ringkasan uji')`,
  )
  .run(PT_UJI, nomorUji);
const tiketId = Number(tiketUji.lastInsertRowid);

const klaimSql = db.prepare(
  `UPDATE cs_tickets
      SET status = 'ditangani', claimed_by_agent_id = ?, claimed_by_name = ?,
          claimed_at = datetime('now')
    WHERE id = ? AND company_id = ? AND status = 'antrean'`,
);
const hasil1 = klaimSql.run(agenSemua[0].id, agenSemua[0].name, tiketId, PT_UJI);
const hasil2 = klaimSql.run(agenSemua[1].id, agenSemua[1].name, tiketId, PT_UJI);
const hasil3 = klaimSql.run(agenSemua[2].id, agenSemua[2].name, tiketId, PT_UJI);
cekSama("CS pertama berhasil klaim", hasil1.changes, 1);
cekSama("CS kedua GAGAL klaim (0 baris)", hasil2.changes, 0);
cekSama("CS ketiga GAGAL klaim (0 baris)", hasil3.changes, 0);
const pemilik = db
  .prepare("SELECT claimed_by_name, status FROM cs_tickets WHERE id = ?")
  .get(tiketId) as { claimed_by_name: string; status: string };
cekSama("tiket dipegang CS pertama saja", pemilik.claimed_by_name, agenSemua[0].name);
cekSama("status berubah menjadi ditangani", pemilik.status, "ditangani");

// Klaim dari PT lain tidak boleh berhasil walau id tiketnya benar.
const silangKlaim = klaimSql.run(idPtLain, "CS PT Lain", tiketId, PT_LAIN);
cekSama("klaim lintas PT gagal", silangKlaim.changes, 0);

// Tiket yang sudah selesai tidak bisa diklaim lagi.
db.prepare("UPDATE cs_tickets SET status = 'selesai' WHERE id = ?").run(tiketId);
cekSama(
  "tiket selesai tidak bisa diklaim",
  klaimSql.run(agenSemua[1].id, agenSemua[1].name, tiketId, PT_UJI).changes,
  0,
);

// ---------------------------------------------------------------------------
console.log("\n--- 13. CS yang masih memegang tiket tidak bisa dihapus ---");
// ---------------------------------------------------------------------------
const nomorAktif = `CS-UJI2-${Date.now()}`;
db.prepare(
  `INSERT INTO cs_tickets
     (company_id, ticket_no, user_id, user_name, user_role, status, claimed_by_agent_id, claimed_by_name)
   VALUES (?, ?, 1, 'Penguji', 'guard', 'ditangani', ?, ?)`,
).run(PT_UJI, nomorAktif, agenSemua[0].id, agenSemua[0].name);
const hapusSibuk = await api(superTok, `/api/cs/agents/${agenSemua[0].id}?companyId=${PT_UJI}`, {
  method: "DELETE",
});
cekSama("hapus CS yang masih memegang tiket -> 409", hapusSibuk.status, 409);
cekSama("  kode galat", hapusSibuk.body?.code, "MASIH_ADA_TIKET");
cek("  pesan mengarahkan menonaktifkan", /nonaktifkan/i.test(hapusSibuk.body?.error || ""));

// Nonaktifkan: boleh, dan tidak merusak riwayat.
const nonaktif = await api(superTok, `/api/cs/agents/${agenSemua[0].id}?companyId=${PT_UJI}`, {
  method: "PUT",
  body: JSON.stringify({ aktif: false }),
});
cekSama("nonaktifkan CS berhasil", nonaktif.status, 200);
cekSama("  statusnya tidak aktif", nonaktif.body?.aktif, false);
const riwayatUtuh = db
  .prepare("SELECT claimed_by_name FROM cs_tickets WHERE ticket_no = ?")
  .get(nomorAktif) as { claimed_by_name: string };
cekSama("  riwayat tiket tetap menyebut CS-nya", riwayatUtuh.claimed_by_name, agenSemua[0].name);

// ---------------------------------------------------------------------------
console.log("\n--- 14. FAQ & hak akses pengguna biasa ---");
// ---------------------------------------------------------------------------
const faqBaru = await api(superTok, `/api/cs/pengetahuan?companyId=${PT_UJI}`, {
  method: "POST",
  body: JSON.stringify({
    pertanyaan: "Bagaimana cara mengajukan kasbon?",
    jawaban: "Buka menu Kasbon, isi nominal dan alasan, lalu tunggu persetujuan Kepala Regu.",
  }),
});
cekSama("FAQ dibuat", faqBaru.status, 201);
cekSama(
  "FAQ terlalu pendek ditolak",
  (
    await api(superTok, `/api/cs/pengetahuan?companyId=${PT_UJI}`, {
      method: "POST",
      body: JSON.stringify({ pertanyaan: "ya", jawaban: "ok" }),
    })
  ).status,
  400,
);

const guardRow = db.prepare("SELECT id FROM users WHERE role = 'guard' LIMIT 1").get() as
  | { id: number }
  | undefined;
if (guardRow) {
  const guardTok = sesiUntuk(guardRow.id);
  const guardKelola = await api(guardTok, "/api/cs/agents");
  cekSama("Petugas DITOLAK membuka pengelolaan CS", guardKelola.status, 403);
  const guardFaq = await api(guardTok, "/api/cs/pengetahuan", { method: "GET" });
  cekSama("Petugas DITOLAK mengelola FAQ", guardFaq.status, 403);
  const guardPercakapan = await api(guardTok, "/api/cs/percakapan");
  cekSama("Petugas BOLEH membuka bantuan", guardPercakapan.status, 200);
  cek("  jam server dikirim (bukan jam HP)", Boolean(guardPercakapan.body?.jamServer));
  cek("  sapaan AI tersedia", typeof guardPercakapan.body?.sapaan === "string");
  const guardTiket = await api(guardTok, "/api/cs/tiket");
  cekSama("Petugas boleh melihat daftar tiketnya", guardTiket.status, 200);
  cek(
    "  hanya tiket miliknya sendiri",
    (guardTiket.body?.tickets || []).every((t: any) => t.user_name !== "Penguji"),
  );
} else {
  cek("hak akses petugas", false, "tidak ada user guard di database uji");
}

// ---------------------------------------------------------------------------
console.log("\n--- 15. UI tersambung & rahasia tidak bocor ke berkas klien ---");
// ---------------------------------------------------------------------------
const bacaBerkas = (jalur: string) => readFileSync(jalur, "utf8");

const nav = bacaBerkas("src/lib/dashboard-nav.ts");
cek("menu Bantuan terdaftar", nav.includes('to: "/dashboard/cs"'));
cek("  dibuka izin cs.use", nav.includes("permissions: [\"cs.use\""));

const app = bacaBerkas("src/App.tsx");
cek("rute /dashboard/cs ada", app.includes('path="cs"'));
const barisRuteCs =
  app.split(/\r?\n/).find((l) => l.includes("path=\"cs\"")) ?? "";
cek("  dilindungi RequirePermission", barisRuteCs.includes("RequirePermission"));
cek("  memakai izin cs.use", barisRuteCs.includes("cs.use"));

const halaman = bacaBerkas("src/pages/dashboard/settings.tsx");
cek("tab CS hanya muncul dengan izin cs.manage", halaman.includes('can("cs.manage")'));
cek("  panel CS dirender", halaman.includes("<PanelCustomerService />"));

/**
 * Pemeriksaan paling penting di blok ini: tidak ada satu pun berkas sisi KLIEN
 * yang memanggil Telegram atau Anthropic secara langsung. Bila ada, berarti
 * token/API key harus dikirim ke HP — tepat yang dilarang aturan A2.
 */
const berkasKlien = [
  "src/components/settings/panel-customer-service.tsx",
  "src/components/bantuan/layar-bantuan.tsx",
  "src/pages/dashboard/bantuan.tsx",
];
for (const jalur of berkasKlien) {
  const isi = bacaBerkas(jalur);
  cek(`${jalur}: tidak memanggil api.telegram.org`, !isi.includes("api.telegram.org"));
  cek(`${jalur}: tidak memanggil api.anthropic.com`, !isi.includes("api.anthropic.com"));
  cek(`${jalur}: tidak memuat kata x-api-key`, !isi.includes("x-api-key"));
}

// Token hanya dikirim ke server lewat PUT, tidak pernah dibaca balik utuh.
const panel = bacaBerkas("src/components/settings/panel-customer-service.tsx");
cek("input token bertipe password", /type="password"/.test(panel));
cek("panel menampilkan tokenTopeng, bukan token", panel.includes("tokenTopeng"));
cek("panel tidak pernah membaca field token dari respons", !panel.includes("body?.token"));

// Layar bantuan tidak boleh menghitung jam operasional sendiri.
const layar = bacaBerkas("src/components/bantuan/layar-bantuan.tsx");
cek("layar bantuan memakai sedangBuka dari server", layar.includes("jamOperasional.sedangBuka"));
cek(
  "  tidak menghitung jam buka dari jam HP",
  !layar.includes("getHours()") && !layar.includes("getMinutes()"),
);

// CSS: tidak memotong isi pesan (aturan Modul 5).
const css = bacaBerkas("src/bantuan.css");
// Komentar di CSS menyebut 'ellipsis' sebagai larangan; yang diuji adalah
// PROPERTI-nya, jadi komentar dibuang lebih dulu.
const cssTanpaKomentar = css.replace(/\/\*[\s\S]*?\*\//g, "");
cek(
  "gelembung pesan tidak memakai ellipsis",
  !cssTanpaKomentar.includes("text-overflow"),
);
cek("target sentuh minimal 48px", css.includes("min-height: 48px"));

// ---------------------------------------------------------------------------
// 16. Klasifikasi kategori & prioritas (sisa Modul 7)
//
// Kategori dipakai untuk statistik "topik terbanyak" dan untuk memutuskan
// prioritas antrean, jadi harus deterministik. Daftar kata kunci diuji dengan
// kalimat apa adanya seperti yang ditulis satpam, bukan kalimat ideal.
// ---------------------------------------------------------------------------
console.log("\n== 16. Kategori & prioritas ==");

const contohKategori: Array<[string, string]> = [
  ["Gaji saya bulan ini kurang dari biasanya", "gaji"],
  ["slip gaji belum bisa diunduh", "gaji"],
  ["mau ajukan kasbon buat anak sekolah", "kasbon"],
  ["absen masuk saya gagal, wajah tidak terdeteksi", "absensi"],
  ["jadwal shift minggu depan belum keluar", "jadwal"],
  ["scan qr titik patroli tidak mau jalan", "patroli"],
  ["lupa password tidak bisa login", "akun"],
  ["aplikasi keluar sendiri terus", "aplikasi"],
  ["ada kebakaran di pos 2 tolong", "darurat"],
];
for (const [kalimat, harap] of contohKategori) {
  const hasil = klasifikasiTiket(kalimat);
  cekSama("kategori: " + kalimat.slice(0, 34), hasil.kategori, harap);
}

const tanpaKunci = klasifikasiTiket("permisi pak saya mau tanya sebentar");
cek(
  "kalimat tanpa kata kunci jatuh ke kategori umum, bukan dikarang",
  tanpaKunci.kategori === "umum",
  "dapat=" + tanpaKunci.kategori,
);
cek("  labelnya tetap bisa dibaca manusia", labelKategori("umum").length > 3, labelKategori("umum"));

cekSama("kategori darurat berprioritas tinggi", klasifikasiTiket("ada kebakaran").prioritas, "tinggi");
cekSama(
  "kategori aplikasi berprioritas normal",
  klasifikasiTiket("aplikasi error").prioritas,
  "normal",
);
cekSama(
  "pengguna frustrasi dinaikkan ke prioritas tinggi",
  klasifikasiTiket("aplikasi error", { frustrasi: true }).prioritas,
  "tinggi",
);
cekSama(
  "topik wajib manusia dinaikkan ke prioritas tinggi",
  klasifikasiTiket("tanya jadwal", { topikWajib: true }).prioritas,
  "tinggi",
);

// Setiap kategori harus punya label yang bisa dibaca, kalau tidak dashboard
// "topik terbanyak" akan menampilkan id mentah seperti "kasbon".
for (const k of KATEGORI_CS) {
  cek("label kategori " + k.id + " tidak kosong", labelKategori(k.id).length > 3, labelKategori(k.id));
}
cek(
  "id kategori tidak ada yang kembar",
  new Set(KATEGORI_CS.map((k) => k.id)).size === KATEGORI_CS.length,
);
cek(
  "kategori tak dikenal tidak membuat label kosong",
  labelKategori("entah-apa").length > 0,
  labelKategori("entah-apa"),
);

// Server HARUS menentukan kategori & prioritas, bukan menerimanya dari HP:
// kalau klien yang menentukan, siapa pun bisa menaikkan prioritas tiketnya.
const sumberCs = bacaBerkas("server/cs-service.ts");
cek(
  "kategori dihitung server (klasifikasiTiket dipanggil di /api/cs/pesan)",
  sumberCs.includes("klasifikasiTiket(isi"),
);
/*
  Yang diuji: prioritas TIKET tidak boleh datang dari HP. (req.body?.prioritas
  memang dipakai, tetapi di rute pengelolaan PETUGAS CS untuk urutan panggil -
  itu milik Super Admin, bukan milik pengirim tiket.)
*/
const rutePesan = sumberCs.slice(
  sumberCs.indexOf('"/api/cs/pesan",'),
  sumberCs.indexOf('"/api/cs/teruskan",'),
);
cek("rute /api/cs/pesan ditemukan untuk diperiksa", rutePesan.length > 500, "panjang=" + rutePesan.length);
cek(
  "prioritas tiket tidak diambil dari body permintaan",
  !rutePesan.includes("body?.prioritas") && !rutePesan.includes("body.prioritas"),
);
cek(
  "kategori tiket tidak diambil dari body permintaan",
  !rutePesan.includes("body?.kategori") && !rutePesan.includes("body.kategori"),
);
cek("  prioritas tiket berasal dari kelas hasil klasifikasi", rutePesan.includes("kelas.prioritas"));
cek(
  "notifikasi Telegram memakai label kategori, bukan id mentah",
  sumberCs.includes("teksAman(labelKategori(tiket.category))"),
);

// ---------------------------------------------------------------------------
// 17. Lampiran foto - hanya berkas yang benar-benar ada di folder unggahan
//
// Celah yang ditutup di sini nyata: sebelumnya lampiranUrl dari HP disimpan
// apa adanya, sehingga bisa diisi alamat pelacak milik luar atau path yang
// keluar dari folder unggahan.
// ---------------------------------------------------------------------------
console.log("\n== 17. Keamanan lampiran foto ==");

const dirUnggah = path.resolve(process.cwd(), "uploads");
mkdirSync(dirUnggah, { recursive: true });
const namaUji = "uji-lampiran-cs.jpg";
writeFileSync(path.join(dirUnggah, namaUji), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

cek("lampiran kosong dianggap sah (pesan tanpa foto)", lampiranSah(null, dirUnggah).ok);
cek("  hasilnya tanpa url", lampiranSah(null, dirUnggah).url === undefined);
// Teks kosong juga berarti "tanpa lampiran" - pesan teks biasa harus tetap
// bisa dikirim, bukan ditolak.
cek("teks kosong juga berarti tanpa lampiran", lampiranSah("", dirUnggah).ok);
cek("  spasi saja ditolak, bukan dianggap nama berkas", !lampiranSah("   ", dirUnggah).ok);

const sah = lampiranSah("/uploads/" + namaUji, dirUnggah);
cek("berkas yang ada di folder unggahan diterima", sah.ok, sah.galat || "");
cekSama("  url dinormalkan", sah.url, "/uploads/" + namaUji);

const tolak: Array<[string, unknown]> = [
  ["alamat luar (pelacak)", "https://pelacak.contoh/a.jpg"],
  ["alamat luar tanpa skema", "//pelacak.contoh/a.jpg"],
  ["keluar folder dengan dua titik", "/uploads/../server/env.ts"],
  ["path absolut sistem", "/etc/passwd"],
  ["folder lain di server", "/data/patroli.db"],
  ["berkas tidak ada", "/uploads/tidak-pernah-ada-123.jpg"],
  ["angka, bukan teks", 12345],
  ["objek", { url: "/uploads/x.jpg" }],
];
for (const [nama, nilai] of tolak) {
  const h = lampiranSah(nilai, dirUnggah);
  cek("lampiran ditolak: " + nama, !h.ok, "url=" + (h.url ?? "-"));
}
rmSync(path.join(dirUnggah, namaUji), { force: true });

// Foto dari Telegram wajib DISALIN: URL Telegram memuat token bot di
// alamatnya dan kedaluwarsa, jadi menyimpannya = membocorkan token.
cek("foto dari CS disalin lewat simpanBerkasTelegram", sumberCs.includes("simpanBerkasTelegram({"));
cek(
  "  URL Telegram tidak lagi disimpan apa adanya",
  !sumberCs.includes("if (berkas.ok && berkas.url) lampiran = berkas.url"),
);
const sumberBerkas = bacaBerkas("server/cs-berkas.ts");
cek(
  "penyalinan berkas memverifikasi path hasil tetap di folder unggahan",
  sumberBerkas.includes("startsWith"),
);
cek("  ada batas ukuran 5 MB", sumberBerkas.includes("5 * 1024 * 1024"));
cek(
  "  hanya jpg/png/webp",
  sumberBerkas.includes("image/webp") && !sumberBerkas.includes("image/gif"),
);
cek(
  "  kegagalan unduh tidak menggagalkan pesan (tidak melempar galat)",
  sumberBerkas.includes("galat:") && !sumberBerkas.includes("throw new Error"),
);

// ---------------------------------------------------------------------------
// 18. "Lihat Riwayat" - tautan Telegram hanya terbuka setelah login
// ---------------------------------------------------------------------------
console.log("\n== 18. Lihat Riwayat (?tiket=) ==");

const sumberLayar = bacaBerkas("src/components/bantuan/layar-bantuan.tsx");
cek("layar bantuan membaca parameter ?tiket=", sumberLayar.includes('params.get("tiket")'));
cek("  id tiket divalidasi sebagai bilangan bulat", sumberLayar.includes("Number.isInteger"));
cek("  riwayat diambil dari API, bukan dari parameter URL", sumberLayar.includes("/api/cs/tiket/"));
cek(
  "  riwayat tiket orang lain tidak punya kotak kirim pesan",
  sumberLayar.includes("RiwayatSatuTiket"),
);
cek("tombol Telegram mengarah ke dashboard yang butuh login", sumberCs.includes("/dashboard/cs?tiket="));
cek("  endpoint riwayat memeriksa izin cs.view_all", sumberCs.includes('punyaIzin(req, "cs.view_all")'));

// Unggahan foto dari pengguna: tombolnya ada, dan batasnya sama dengan server.
// Label aria kini lewat kamus bahasa; kamus Indonesia tetap memuat teks aslinya.
const kamusBantuan = bacaBerkas("src/lib/bahasa/modul/bantuan.ts");
cek(
  "pengguna bisa melampirkan foto",
  sumberLayar.includes('aria-label={t("bantuan.lampirkanFoto")}') &&
    kamusBantuan.includes('"bantuan.lampirkanFoto": "Lampirkan foto"'),
);
cek(
  "  hanya jpg/png/webp yang bisa dipilih",
  sumberLayar.includes("image/jpeg,image/png,image/webp"),
);
cek("  batas 5 MB sama dengan batas server", sumberLayar.includes("5 * 1024 * 1024"));
cek(
  "  foto diunggah lewat /api/uploads, bukan dikirim mentah ke Telegram",
  sumberLayar.includes('"/api/uploads"'),
);
cek("  pratinjau objectURL dibebaskan kembali", sumberLayar.includes("revokeObjectURL"));

/*
  Uji nyata lewat HTTP, bukan hanya membaca kode: satpam tidak boleh membuka
  riwayat tiket orang lain walau tahu id-nya. Ini skenario yang mungkin terjadi
  karena tautan "Lihat Riwayat" dari Telegram bisa diteruskan ke siapa saja.
*/
if (guardRow) {
  const tokPetugas = sesiUntuk(guardRow.id);
  const tiketOrangLain = db
    .prepare(
      `INSERT INTO cs_tickets (company_id, ticket_no, user_id, user_name, user_role, category,
                               priority, status, created_at, updated_at)
       VALUES (?, ?, ?, 'Satpam Lain', 'guard', 'gaji', 'normal', 'ai',
               datetime('now'), datetime('now'))`,
    )
    .run(PT_UJI, `CS-UJI-${Date.now()}`, 999999);
  const rRiwayat = await api(tokPetugas, `/api/cs/tiket/${tiketOrangLain.lastInsertRowid}`);
  cek(
    "satpam DITOLAK membuka riwayat tiket orang lain (403/404)",
    rRiwayat.status === 403 || rRiwayat.status === 404,
    `status=${rRiwayat.status}`,
  );
} else {
  cek("riwayat tiket orang lain", false, "tidak ada user guard di database uji");
}

// ---------------------------------------------------------------------------
// Bersih-bersih: data uji tidak boleh tertinggal mengotori dashboard.
// ---------------------------------------------------------------------------
db.prepare("DELETE FROM cs_notifications WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_messages WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_tickets WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_knowledge WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_agents WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_secrets WHERE company_id IN (?,?)").run(PT_UJI, PT_LAIN);
db.prepare("DELETE FROM cs_rate_limits WHERE subject LIKE 'uji:%'").run();
db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-cs'").run();

console.log(`\n${gagal === 0 ? "SEMUA UJI CS LULUS" : `${gagal} UJI GAGAL`}`);
process.exit(gagal === 0 ? 0 : 1);
