/**
 * Uji F2: perilaku SESSION_SECRET.
 * 1. Produksi tanpa SESSION_SECRET -> server WAJIB menolak jalan.
 * 2. Pengembangan tanpa SESSION_SECRET -> kunci tetap tersimpan, token lama
 *    masih valid setelah "restart" (modul dimuat ulang).
 */
import fs from "fs";
import path from "path";

let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const secretFile = path.resolve(process.cwd(), "data", ".session-secret");
const adaSebelum = fs.existsSync(secretFile);
const isiSebelum = adaSebelum ? fs.readFileSync(secretFile, "utf8") : null;

// --- Uji 1: produksi tanpa SESSION_SECRET harus melempar error.
delete process.env.SESSION_SECRET;
process.env.NODE_ENV = "production";
let pesan = "";
try {
  await import(`../server/auth.ts?produksi=${Date.now()}`);
  pesan = "(tidak melempar)";
} catch (e) {
  pesan = e instanceof Error ? e.message : String(e);
}
cek(
  "produksi tanpa SESSION_SECRET: server menolak jalan",
  pesan.includes("SESSION_SECRET wajib diisi"),
  pesan.slice(0, 110),
);
cek(
  "pesan error memberi instruksi perbaikan",
  pesan.includes(".env") && pesan.includes("randomBytes"),
);

// --- Uji 2: pengembangan tanpa SESSION_SECRET -> kunci persisten.
process.env.NODE_ENV = "development";
delete process.env.SESSION_SECRET;
if (fs.existsSync(secretFile)) fs.rmSync(secretFile);

const mod1: any = await import(`../server/auth.ts?dev1=${Date.now()}`);
cek("pengembangan: kunci dibuat & disimpan ke berkas", fs.existsSync(secretFile));
const kunci1 = fs.readFileSync(secretFile, "utf8");
cek("kunci cukup panjang", kunci1.length >= 32, `${kunci1.length} karakter`);

const token = mod1.signSessionToken({ sessionId: "s-uji", userId: 1, companyId: 1, role: "guard" });
cek("token baru valid", Boolean(mod1.verifySessionToken(token)));

// "Restart server": muat ulang modul dari nol.
const mod2: any = await import(`../server/auth.ts?dev2=${Date.now()}`);
const kunci2 = fs.readFileSync(secretFile, "utf8");
cek("kunci TIDAK berubah setelah restart", kunci1 === kunci2);
cek(
  "Modul 1: token lama masih valid setelah server restart (tidak ter-logout)",
  Boolean(mod2.verifySessionToken(token)),
);

// Kembalikan keadaan berkas seperti sebelum uji.
if (adaSebelum && isiSebelum !== null) {
  fs.writeFileSync(secretFile, isiSebelum, { mode: 0o600 });
} else if (fs.existsSync(secretFile)) {
  fs.rmSync(secretFile);
}

console.log(gagal === 0 ? "\n== SEMUA LULUS ==" : `\n== ${gagal} GAGAL ==`);
