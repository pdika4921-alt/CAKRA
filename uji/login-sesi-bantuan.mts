import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Uji "jalan keluar di halaman masuk" (14 Des 2026).
 *
 * Dua keluhan nyata saat pengecekan:
 *
 *  1. Panel "Coba akses berdasarkan peran" (Trial) menyembunyikan form masuk
 *     SEKALIGUS baris tab mode — termasuk tombol Trial yang tadi membukanya.
 *     Akibatnya panel itu jadi jalan buntu: satu-satunya jalan keluar adalah
 *     memuat ulang halaman. Harus ada tombol kembali di dalam panelnya.
 *  2. "Bantuan CS" membuka panel chat yang menempel di bawah tombolnya,
 *     sehingga kolom ketik jatuh di bawah form masuk dan pengguna harus
 *     menggulir halaman login dulu baru bisa mengetik. Bantuan CS harus
 *     menjadi sesi layar penuh sendiri, dengan tombol kembali.
 *
 * Yang dijaga berkas ini:
 *  - tombol kembali pada kedua layar itu benar-benar ada dan mengembalikan
 *    keadaan (bukan sekadar hiasan);
 *  - layar bantuan memakai posisi tetap satu layar penuh, dengan kepala dan
 *    kolom ketik yang TIDAK ikut menggulir — hanya daftar pesan yang
 *    menggulir, supaya keluhan "harus scrol" tidak kembali;
 *  - gulir latar dikunci selama layar bantuan terbuka DAN dikembalikan saat
 *    ditutup (kalau lupa dikembalikan, halaman masuk jadi macet total);
 *  - sasaran sentuh 44px dan label aria tetap terpasang.
 */
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const tsx = readFileSync(join("src", "pages", "login.tsx"), "utf8");
const css = readFileSync(join("src", "pages-apk.css"), "utf8");
const indexCss = readFileSync(join("src", "index.css"), "utf8");
// Teks label aria kini berada di kamus bahasa (login.tsx memanggil t("akun.…")).
// Kamus Indonesia tetap harus memuat teks aslinya supaya pembaca layar
// mengucapkan nama yang sama seperti sebelumnya.
const kamusAkun = readFileSync(join("src", "lib", "bahasa", "modul", "akun.ts"), "utf8");

console.log("--- Modul 1: jalan kembali dari panel Trial ---");
cek("panel trial memang menutupi form masuk (dasar keluhan)",
  /\{mode === "login" && !trialOpen \? \(/.test(tsx));
cek("baris tab mode memang ikut disembunyikan (dasar keluhan)",
  /\{!trialOpen && !\(IS_ANDROID_BUILD && mode === "login"\) \? \(/.test(tsx));
cek("ada tombol kembali di dalam panel trial", /className="lp-trial-back"/.test(tsx));
cek("tombol kembali menutup panel trial",
  /lp-trial-back"[\s\S]{0,160}setTrialOpen\(false\)/.test(tsx));
cek("tombol kembali juga membersihkan pesan galat lama",
  /lp-trial-back"[\s\S]{0,200}setError\(null\)/.test(tsx));
cek("tombol kembali memakai ikon panah kiri",
  /lp-trial-back"[\s\S]{0,260}<ArrowLeft/.test(tsx));
cek("ArrowLeft diimpor", /\bArrowLeft,/.test(tsx));

console.log("--- Modul 2: Bantuan CS jadi sesi layar penuh ---");
cek("pil Bantuan CS membuka layar (bukan buka-tutup di tempat)",
  /onClick=\{\(\) => setCsOpen\(true\)\}/.test(tsx));
cek("pil Bantuan CS tidak lagi memakai toggle",
  !/setCsOpen\(\(value\) => !value\)/.test(tsx));
cek("pil menandai dirinya pembuka dialog", /aria-haspopup="dialog"/.test(tsx));
cek("panel chat memakai kelas layar penuh", /lp-login-cs-chat is-layar/.test(tsx));
cek("panel chat berperan dialog modal",
  /is-layar"[\s\S]{0,200}role="dialog"[\s\S]{0,120}aria-modal="true"/.test(tsx));
cek("dialog punya nama yang dibacakan",
  /is-layar"[\s\S]{0,300}aria-label=\{t\("akun\.csDialog"\)\}/.test(tsx) &&
  kamusAkun.includes('"akun.csDialog": "Bantuan CS Cakra Guard"'));
cek("ada tombol kembali di kepala layar bantuan",
  /className="lp-login-cs-kembali"/.test(tsx));
cek("tombol kembali menutup layar bantuan",
  /lp-login-cs-kembali"[\s\S]{0,160}setCsOpen\(false\)/.test(tsx));
cek("tombol kembali punya label aria (ikon saja tidak cukup)",
  /lp-login-cs-kembali"[\s\S]{0,220}aria-label=\{t\("akun\.csKembali"\)\}/.test(tsx) &&
  kamusAkun.includes('"akun.csKembali": "Kembali ke layar masuk"'));

console.log("--- Modul 3: perilaku layar bantuan ---");
cek("Escape menutup layar bantuan",
  /event\.key === "Escape"[\s\S]{0,40}setCsOpen\(false\)/.test(tsx));
cek("gulir latar dikunci saat terbuka",
  /document\.body\.style\.overflow = "hidden";/.test(tsx));
cek("gulir latar dikembalikan saat ditutup",
  /document\.body\.style\.overflow = gulirSebelumnya;/.test(tsx));
cek("pendengar Escape dilepas saat ditutup",
  /removeEventListener\("keydown", tutupDenganEsc\)/.test(tsx));
cek("kolom ketik langsung difokuskan", /csInputRef\.current\?\.focus\(\)/.test(tsx));
cek("ref kolom ketik terpasang", /ref=\{csInputRef\}/.test(tsx));
cek("pesan terbaru digulir otomatis",
  /el\.scrollTop = el\.scrollHeight;/.test(tsx));
cek("ref badan chat terpasang", /ref=\{csBodyRef\}/.test(tsx));
cek("badan chat jadi daerah hidup (role log)",
  /lp-login-cs-chat-body"[\s\S]{0,200}role="log"/.test(tsx));
cek("indikator mengetik tidak lagi dibacakan ganda",
  !/lp-login-cs-msg is-ai" aria-live="polite"/.test(tsx));

console.log("--- Modul 4: gaya layar penuh (tidak perlu digulir) ---");
const blokLayar = /\.lp-login-cs-chat\.is-layar\{([^}]*)\}/.exec(css)?.[1] ?? "";
cek("layar bantuan memakai posisi tetap", /position:fixed/.test(blokLayar), blokLayar.slice(0, 60));
cek("layar bantuan menutup seluruh viewport", /inset:0/.test(blokLayar));
cek("layar bantuan di atas isi halaman masuk", /z-index:9\d/.test(blokLayar));
cek("layar bantuan disusun kolom", /flex-direction:column/.test(blokLayar));
cek("hanya daftar pesan yang menggulir",
  /is-layar \.lp-login-cs-chat-body\{[^}]*flex:1 1 auto/.test(css) &&
    /is-layar \.lp-login-cs-chat-body\{[^}]*max-height:none/.test(css));
cek("kepala tidak ikut menggulir",
  /is-layar \.lp-login-cs-chat-head\{[^}]*flex:0 0 auto/.test(css));
cek("kolom ketik tidak ikut menggulir",
  /is-layar \.lp-login-cs-chat-input\{[^}]*flex:0 0 auto/.test(css));
cek("gulir tidak merembet ke halaman di belakang",
  /is-layar \.lp-login-cs-chat-body\{[^}]*overscroll-behavior:contain/.test(css));
cek("kepala menghormati poni layar",
  /is-layar \.lp-login-cs-chat-head\{[^}]*env\(safe-area-inset-top/.test(css));
cek("catatan bawah menghormati bilah navigasi",
  /is-layar \.lp-login-cs-chat-note\{[^}]*env\(safe-area-inset-bottom/.test(css));

console.log("--- Modul 5: sasaran sentuh 44px ---");
cek("tombol kembali bantuan 44px",
  /\.lp-login-cs-kembali\{[^}]*width:44px[^}]*height:44px/.test(css));
cek("kolom ketik layar penuh 44px",
  /is-layar \.lp-login-cs-chat-input input\{[^}]*min-height:44px/.test(css));
cek("tombol kirim layar penuh 44px",
  /is-layar \.lp-login-cs-chat-input button\{[^}]*width:44px[^}]*height:44px/.test(css));
cek("tombol kembali trial 44px",
  /\.lp-trial-panel button\.lp-trial-back\{[^}]*min-height:44px/.test(css));
cek("tombol akun trial ikut dinaikkan ke 44px",
  /\.lp-trial-panel button\{[^}]*min-height:44px/.test(css));
cek("fokus papan ketik tetap terlihat",
  /\.lp-login-cs-kembali:focus-visible\{[^}]*outline:2px/.test(css) &&
    /\.lp-trial-panel button\.lp-trial-back:focus-visible\{[^}]*outline:2px/.test(css));

console.log("--- Modul 6: urutan berkas gaya ---");
const urutPagesApk = indexCss.indexOf('@import "./pages-apk.css"');
const urutAndroid = indexCss.indexOf('@import "./android-dashboard.css"');
const urutLogin = indexCss.indexOf('@import "./login.css"');
cek("pages-apk.css dimuat setelah android-dashboard.css",
  urutPagesApk > urutAndroid && urutAndroid > 0, `${urutAndroid} -> ${urutPagesApk}`);
cek("pages-apk.css dimuat setelah login.css",
  urutPagesApk > urutLogin && urutLogin > 0, `${urutLogin} -> ${urutPagesApk}`);

console.log(gagal === 0 ? "\nSEMUA UJI SESI BANTUAN LOGIN LULUS" : `\n${gagal} UJI GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
