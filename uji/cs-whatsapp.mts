// Wajib paling awal: memuat .env agar SESSION_SECRET sama dengan milik server.
import "../server/env.ts";
import Database from "better-sqlite3";
import crypto from "crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signSessionToken } from "../server/auth.ts";
import { SETTING_CATALOG } from "../server/settings.ts";

/**
 * Uji pengalihan Customer Service dari Telegram ke WhatsApp (13 Des 2026).
 *
 * Permintaan pengguna: "CS-nya dialihkan ke WA, bukan Telegram — 081319875065",
 * dengan pilihan cara "tautan wa.me" dan jalur Telegram dimatikan tetapi
 * kodenya disimpan.
 *
 * Yang dijaga di sini:
 *  - bawaan pabrik: cs.saluran = whatsapp, cs.wa_nomor = 081319875065;
 *  - nomor dinormalkan (0813…, +62…, 813…) dan nomor ngawur TIDAK menghasilkan
 *    tautan rusak;
 *  - data sensitif (NIK, rekening, nominal) tidak pernah ikut ke WhatsApp;
 *  - jalur Telegram masih bisa dinyalakan kembali per PT;
 *  - server tidak mencoba mengirim apa pun sendiri di saluran WhatsApp.
 */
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
    .run(sid, u.id, "uji-cs-wa", Date.now() + 3600_000);
  return signSessionToken({ sessionId: sid, userId: u.id, companyId: u.company_id, role: u.role });
}

const api = async (tok: string, path: string, opt: any = {}) => {
  const r = await fetch(BASE + path, {
    ...opt,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}`, ...(opt.headers || {}) },
  });
  let b: any = null;
  try { b = await r.json(); } catch { /* bukan json */ }
  return { status: r.status, body: b };
};

const PT = 1;
const PENGGUNA = 20; // Petugas Lapangan (guard) PT 1
const PREFIKS = "WA-UJI-";

/** Mengembalikan pengaturan ke bawaan supaya uji kedua kali hasilnya sama. */
const resetPengaturan = async (tok: string) => {
  for (const key of ["cs.saluran", "cs.wa_nomor"]) {
    await api(tok, "/api/settings/values", {
      method: "DELETE",
      body: JSON.stringify({ key, scope: "company", companyId: PT }),
    });
    await api(tok, "/api/settings/values", {
      method: "DELETE",
      body: JSON.stringify({ key, scope: "global" }),
    });
  }
};

const bersihkanTiket = () => {
  const ids = db
    .prepare(`SELECT id FROM cs_tickets WHERE ticket_no LIKE '${PREFIKS}%'`)
    .all()
    .map((r: any) => r.id);
  for (const id of ids) {
    db.prepare("DELETE FROM cs_messages WHERE ticket_id = ?").run(id);
    db.prepare("DELETE FROM cs_tickets WHERE id = ?").run(id);
  }
};

/**
 * Membuat satu tiket berstatus 'ai' milik PENGGUNA, berisi pesan yang memuat
 * NIK & nomor rekening — dipakai memastikan penyaringan benar-benar jalan.
 */
const buatTiket = () => {
  const nomor = `${PREFIKS}${Date.now()}`;
  const t = db
    .prepare(
      `INSERT INTO cs_tickets
         (company_id, ticket_no, user_id, user_name, user_role, status, category, priority, ai_summary)
       VALUES (?, ?, ?, 'Petugas Lapangan', 'guard', 'ai', 'gaji', 'tinggi', ?)`,
    )
    .run(PT, nomor, PENGGUNA, "Gaji kurang, NIK 3276011234567890 rekening 0987654321");
  const id = Number(t.lastInsertRowid);
  db.prepare(
    `INSERT INTO cs_messages (company_id, ticket_id, sender_type, sender_name, body)
     VALUES (?, ?, 'pengguna', 'Petugas Lapangan', ?)`,
  ).run(
    PT,
    id,
    "Gaji saya kurang, NIK 3276011234567890 rekening 0987654321 nominal Rp1.250.000",
  );
  return { id, nomor };
};

const superTok = sesiUntuk(1);
const penggunaTok = sesiUntuk(PENGGUNA);
await resetPengaturan(superTok);
bersihkanTiket();

console.log("--- Modul 1: bawaan pabrik sudah WhatsApp ---");
const defSaluran = SETTING_CATALOG.find((d) => d.key === "cs.saluran");
const defNomor = SETTING_CATALOG.find((d) => d.key === "cs.wa_nomor");
cek("pengaturan cs.saluran ada", !!defSaluran, defSaluran?.label);
cek("bawaannya whatsapp", defSaluran?.default === "whatsapp", defSaluran?.default);
cek("pengaturan cs.wa_nomor ada", !!defNomor, defNomor?.label);
cek("nomor bawaan 081319875065", defNomor?.default === "081319875065", defNomor?.default);
cek("keduanya di grup Customer Service",
  defSaluran?.group === "Customer Service" && defNomor?.group === "Customer Service");

console.log("--- Modul 2: tiket diteruskan menghasilkan tautan WhatsApp ---");
const t1 = buatTiket();
let r = await api(penggunaTok, "/api/cs/teruskan", { method: "POST", body: JSON.stringify({}) });
cek("teruskan berhasil", r.status === 200 && r.body?.ok === true, `status=${r.status}`);
cek("saluran dilaporkan whatsapp", r.body?.saluran === "whatsapp", r.body?.saluran);
const tautan = String(r.body?.waLink || "");
cek("tautan memakai wa.me nomor CS",
  tautan.startsWith("https://wa.me/6281319875065?text="), tautan.slice(0, 50));
const teks = decodeURIComponent(tautan.split("?text=")[1] || "");
cek("pesan memuat nomor tiket", teks.includes(t1.nomor), t1.nomor);
cek("pesan memuat ringkasan masalah", teks.includes("Ringkasan masalah:"));
cek("pesan memuat pesan terakhir pengguna", teks.includes("Pesan terakhir:"));
cek("NIK 16 digit disaring",
  !teks.includes("3276011234567890") && teks.includes("[NIK disembunyikan]"));
cek("nomor rekening disaring",
  !teks.includes("0987654321") && teks.includes("[nomor disembunyikan]"));
cek("nominal rupiah disaring",
  !teks.includes("Rp1.250.000") && teks.includes("[nominal disembunyikan]"));
cek("tiket pindah ke antrean",
  (db.prepare("SELECT status FROM cs_tickets WHERE id = ?").get(t1.id) as any)?.status === "antrean");
const pesanSistem = db
  .prepare(
    `SELECT body FROM cs_messages WHERE ticket_id = ? AND sender_type = 'sistem' ORDER BY id DESC LIMIT 1`,
  )
  .get(t1.id) as any;
cek("pesan sistem menyuruh menekan tombol WhatsApp",
  /WhatsApp/i.test(String(pesanSistem?.body || "")), pesanSistem?.body);
cek("tidak ada notifikasi Telegram yang dicatat",
  !db.prepare("SELECT id FROM cs_notifications WHERE ticket_id = ?").get(t1.id));

console.log("--- Modul 3: tautan tetap ada saat layar dibuka ulang ---");
r = await api(penggunaTok, "/api/cs/percakapan");
cek("percakapan menyebut saluran whatsapp", r.body?.saluran === "whatsapp", r.body?.saluran);
cek("waLink dikirim ulang untuk tiket di antrean",
  String(r.body?.waLink || "").startsWith("https://wa.me/6281319875065?text="),
  String(r.body?.waLink || "").slice(0, 40));

console.log("--- Modul 4: nomor CS boleh diganti per PT & dinormalkan ---");
r = await api(superTok, "/api/settings/values", {
  method: "PUT",
  body: JSON.stringify({ key: "cs.wa_nomor", scope: "company", companyId: PT, value: "+62 812-3456-7890" }),
});
cek("nomor baru tersimpan", r.status === 200, `status=${r.status} ${r.body?.error || ""}`);
r = await api(penggunaTok, "/api/cs/percakapan");
cek("+62 812-3456-7890 menjadi 6281234567890",
  String(r.body?.waLink || "").startsWith("https://wa.me/6281234567890?text="),
  String(r.body?.waLink || "").slice(0, 40));
r = await api(superTok, "/api/settings/values", {
  method: "PUT",
  body: JSON.stringify({ key: "cs.wa_nomor", scope: "company", companyId: PT, value: "81299990000" }),
});
r = await api(penggunaTok, "/api/cs/percakapan");
cek("nomor tanpa 0 di depan tetap dinormalkan",
  String(r.body?.waLink || "").startsWith("https://wa.me/6281299990000?text="),
  String(r.body?.waLink || "").slice(0, 40));

console.log("--- Modul 5: nomor ngawur tidak menghasilkan tautan rusak ---");
r = await api(superTok, "/api/settings/values", {
  method: "PUT",
  body: JSON.stringify({ key: "cs.wa_nomor", scope: "company", companyId: PT, value: "123" }),
});
cek("nomor pendek tersimpan (validasi ada di pemakaian)", r.status === 200, `status=${r.status}`);
r = await api(penggunaTok, "/api/cs/percakapan");
cek("waLink null, bukan tautan rusak", r.body?.waLink === null, String(r.body?.waLink));

console.log("--- Modul 6: jalur Telegram masih bisa dinyalakan kembali ---");
r = await api(superTok, "/api/settings/values", {
  method: "PUT",
  body: JSON.stringify({ key: "cs.saluran", scope: "company", companyId: PT, value: "telegram" }),
});
cek("cs.saluran bisa diubah ke telegram", r.status === 200, `status=${r.status}`);
r = await api(penggunaTok, "/api/cs/percakapan");
cek("percakapan melaporkan saluran telegram", r.body?.saluran === "telegram", r.body?.saluran);
cek("waLink tidak dikirim di saluran telegram", r.body?.waLink === null, String(r.body?.waLink));
r = await api(superTok, "/api/cs/agents");
cek("panel CS melaporkan saluran aktif", r.body?.saluran === "telegram", r.body?.saluran);
await resetPengaturan(superTok);
r = await api(superTok, "/api/cs/agents");
cek("panel CS kembali ke whatsapp setelah direset", r.body?.saluran === "whatsapp", r.body?.saluran);
cek("panel CS mengirim nomor yang dipakai", r.body?.waNomor === "6281319875065", r.body?.waNomor);
cek("panel CS mengirim tautan uji", String(r.body?.waLinkUji || "") === "https://wa.me/6281319875065");

console.log("--- Modul 7: server tidak mengirim apa pun sendiri di saluran WA ---");
const sumber = readFileSync(join("server", "cs-service.ts"), "utf8");
const potongSebar = sumber.slice(
  sumber.indexOf("async function sebarkanTiket"),
  sumber.indexOf("async function sebarkanTiket") + 900,
);
cek("sebarkanTiket berhenti lebih dulu bila saluran whatsapp",
  /saluranCs\(tiket\.company_id\) === "whatsapp"/.test(potongSebar) &&
    /tanpaCs: true/.test(potongSebar));
cek("pemeriksa SLA melewati tiket tanpaCs", /if \(hasil\.tanpaCs\) continue;/.test(sumber));
cek("nomor dinormalkan di server, bukan di aplikasi", /function nomorWaCs/.test(sumber));

console.log("--- Modul 8: tampilan aplikasi & panel ---");
const layar = readFileSync(join("src", "components", "bantuan", "layar-bantuan.tsx"), "utf8");
cek("ada tombol lanjut ke WhatsApp", /lp-bantuan-wa/.test(layar));
cek("tombol dibuka sebagai tautan aman",
  /target="_blank"[\s\S]{0,40}rel="noreferrer"/.test(layar));
cek("tombol hanya muncul bila ada tautan", /\{tautanWa \? \(/.test(layar));
const panel = readFileSync(join("src", "components", "settings", "panel-customer-service.tsx"), "utf8");
cek("panel menyembunyikan bagian Telegram saat WA", (panel.match(/\{lewatWa \? null : \(/g) || []).length === 2,
  `${(panel.match(/\{lewatWa \? null : \(/g) || []).length} bagian`);
// Penjelasannya kini di kamus bahasa (panel memanggil t("bantuan.panelCatatanWa")).
const kamusBantuan = readFileSync(join("src", "lib", "bahasa", "modul", "bantuan.ts"), "utf8");
cek("panel menjelaskan batas jalur WhatsApp",
  panel.includes('t("bantuan.panelCatatanWa")') &&
    /"bantuan\.panelCatatanWa": "[^"]*tidak masuk kembali/i.test(kamusBantuan));
const gaya = readFileSync(join("src", "bantuan.css"), "utf8");
cek("tombol WhatsApp punya gaya sendiri", /\.lp-bantuan-wa \{/.test(gaya));

console.log("--- Modul 9: catatan modul diperbarui ---");
const catatan = readFileSync(join("catatan", "MODUL-7-CS-WHATSAPP.md"), "utf8");
cek("catatan menyebut nomor CS", catatan.includes("081319875065"));
cek("catatan menyebut batas balasan di WhatsApp", /tidak\*\* masuk kembali|tidak masuk kembali/.test(catatan));
cek("catatan menjelaskan cara kembali ke Telegram", /Kembali ke Telegram/.test(catatan));

bersihkanTiket();
await resetPengaturan(superTok);
cek("jejak uji dibersihkan",
  !db.prepare(`SELECT id FROM cs_tickets WHERE ticket_no LIKE '${PREFIKS}%'`).get());
// Sesi uji dihapus paling akhir — kalau dihapus di awal, tokennya mati dan
// seluruh permintaan dijawab 401.
db.prepare("DELETE FROM sessions WHERE device_fingerprint = 'uji-cs-wa'").run();

console.log(gagal === 0 ? "\nSEMUA UJI CS WHATSAPP LULUS" : `\n${gagal} UJI GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
