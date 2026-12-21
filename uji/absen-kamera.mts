import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bolehBukaKameraOtomatis, type KeadaanKameraAbsen } from "../src/lib/absen-kamera.ts";

/**
 * Uji "kamera Face ID langsung terbuka" di layar absensi (14 Des 2026).
 *
 * Permintaan pengguna: membuka kamera Face ID untuk absen tidak boleh
 * menuntut menggulir dulu — sesi kamera penuh langsung muncul.
 *
 * Yang dijaga:
 *  - kamera TIDAK menyala kalau tidak ada yang perlu diabsen (petugas boleh
 *    membuka layar absensi hanya untuk melihat riwayat);
 *  - absen masuk tanpa shift terpilih tidak membuka kamera, karena Modul 3
 *    mewajibkan shift dan server pasti menolak — foto petugas akan terbuang;
 *  - kamera hanya terbuka sendiri SEKALI, supaya menutupnya tidak langsung
 *    membukanya lagi;
 *  - masih ada tombol yang menempel di bawah layar untuk membuka ulang tanpa
 *    menggulir.
 */
let gagal = 0;
const cek = (nama: string, ok: boolean, detail = "") => {
  if (!ok) gagal++;
  console.log(`${ok ? "LULUS" : "GAGAL"} | ${nama}${detail ? " | " + detail : ""}`);
};

const dasar: KeadaanKameraAbsen = {
  apk: true,
  sudahOtomatis: false,
  kameraTerbuka: false,
  adaPreview: false,
  terkunci: false,
  mode: "in",
  adaShift: true,
};
const dengan = (ubah: Partial<KeadaanKameraAbsen>) => ({ ...dasar, ...ubah });

console.log("--- Modul 1: kapan kamera boleh terbuka sendiri ---");
cek("absen masuk, shift sudah dipilih -> terbuka", bolehBukaKameraOtomatis(dasar) === true);
cek("absen keluar -> terbuka tanpa perlu shift",
  bolehBukaKameraOtomatis(dengan({ mode: "out", adaShift: false })) === true);
cek("absen masuk tanpa shift -> TIDAK terbuka (Modul 3)",
  bolehBukaKameraOtomatis(dengan({ adaShift: false })) === false);
cek("sudah absen hari ini -> TIDAK terbuka",
  bolehBukaKameraOtomatis(dengan({ terkunci: true })) === false);
cek("sudah pernah terbuka sendiri -> TIDAK dibuka lagi",
  bolehBukaKameraOtomatis(dengan({ sudahOtomatis: true })) === false);
cek("kamera sedang menyala -> tidak dibuka dua kali",
  bolehBukaKameraOtomatis(dengan({ kameraTerbuka: true })) === false);
cek("foto sudah dibekukan -> tidak menimpa hasil",
  bolehBukaKameraOtomatis(dengan({ adaPreview: true })) === false);
cek("di web (bukan APK) -> tetap lewat tombol",
  bolehBukaKameraOtomatis(dengan({ apk: false })) === false);

console.log("--- Modul 2: tidak ada jalan buntu ---");
/* Setelah ditutup, aturan harus menolak membuka lagi; penutupnya adalah
   sudahOtomatis. Tanpa ini petugas terkurung di layar kamera. */
const sesudahDitutup = dengan({ sudahOtomatis: true, kameraTerbuka: false });
cek("menutup kamera tidak membukanya lagi", bolehBukaKameraOtomatis(sesudahDitutup) === false);

console.log("--- Modul 3: layar absensi ---");
const halaman = readFileSync(join("src", "pages", "dashboard", "attendance.tsx"), "utf8");
/* Teks layar absensi sudah dwibahasa: komponen memanggil t("kunci") dan
   kalimat Indonesianya tinggal di kamus. Uji teks di bawah memeriksa KEDUANYA:
   kunci dipakai di komponen DAN kamus berisi kalimat aslinya. */
const kamusId = readFileSync(join("src", "lib", "bahasa", "id.ts"), "utf8");
const kunciBerisi = (kunci: string, pola: RegExp) =>
  new RegExp(`"${kunci.replace(/\./g, "\\.")}":\\s*"[^"]*${pola.source}`).test(kamusId);
cek("efek memakai aturan yang diuji di atas", /bolehBukaKameraOtomatis\(\{/.test(halaman));
cek("penanda sekali-per-kunjungan dipakai", /kameraOtomatisRef\.current = true/.test(halaman));
cek("ada tombol menempel untuk membuka ulang",
  /lp-attendance-faceid-sticky/.test(halaman));
cek("tombol menempel hilang saat kamera menyala",
  /\{!cameraActive && !frozenPreview && !faceBlocked \? \(/.test(halaman));
cek("rana dimatikan bila shift belum dipilih",
  /const shiftBelumDipilih = faceMode === "in" && !shiftTerpilih;/.test(halaman) &&
    /!faceBlocked && !shiftBelumDipilih/.test(halaman));
cek("alasannya dikatakan, bukan tombol mati tanpa penjelasan",
  /!frozenPreview && shiftBelumDipilih && !faceBlocked \? \([\s\S]{0,120}t\("absen\.pilihShiftKamera"\)/.test(halaman) &&
    kunciBerisi("absen.pilihShiftKamera", /Pilih shift dulu di layar absensi/));
cek("shift yang akan tercatat terlihat di dalam kamera",
  /lp-face-chip is-shift/.test(halaman));

console.log("--- Modul 4: pilih shift otomatis hanya bila satu-satunya ---");
const pilih = readFileSync(join("src", "components", "absensi", "pilih-shift.tsx"), "utf8");
cek("hanya dipilih sendiri bila tepat satu yang boleh",
  /const boleh = items\.filter\(\(i\) => i\.bolehDipilih\);/.test(pilih) &&
    /if \(boleh\.length === 1\) onPilih\(boleh\[0\]\);/.test(pilih));
cek("tidak menimpa pilihan petugas", /if \(terpilih !== null\) return;/.test(pilih));

console.log("--- Modul 5: gaya tombol menempel ---");
const gaya = readFileSync(join("src", "index.css"), "utf8");
cek("tombol menempel memakai posisi fixed", /lp-attendance-faceid-sticky \{[\s\S]{0,200}position: fixed/.test(gaya));
/* Dulu diperiksa harus memakai var(--tabbar-atas). Syarat itu DICABUT dan
   dibalik di Modul 6: justru variabel itulah yang terukur ngawur dan membuat
   bilahnya melayang di tengah daftar shift. Yang dijaga sekarang adalah
   jaraknya diambil dari angka statis --lp-android-tabbar-space. */
cek("diletakkan di atas menu bawah",
  /lp-attendance-faceid-sticky \{[\s\S]{0,500}--lp-android-tabbar-space/.test(gaya));

/*
 * Modul 6 — dua keluhan 14 Des 2026, dicatat supaya tidak terulang.
 *
 * Keluhan 1: ada DUA tombol pembuka kamera. "Buka Kamera Absen Masuk"
 * (mengambang) dan "Buka Kamera Face ID" (di dalam kartu) sama-sama memanggil
 * startCamera() yang persis sama.
 *
 * Keluhan 2: yang mengambang menimpa kartu "Pilih Shift", sedangkan yang di
 * dalam kartu baru terjangkau setelah menggulir.
 */
console.log("--- Modul 6: satu tombol, penempatan tidak menimpa ---");
cek("kartu Face ID tidak lagi punya tombol sendiri",
  !/<span>Buka Kamera Face ID<\/span>/.test(halaman));
cek("tombol pembuka kamera tinggal SATU",
  (halaman.match(/lp-attendance-faceid-btn/g) || []).length === 1,
  `ditemukan ${(halaman.match(/lp-attendance-faceid-btn/g) || []).length}`);
cek("kartu Face ID menunjuk ke bilah bawah",
  /lp-attendance-faceid-note[\s\S]{0,80}t\("absen\.faceCatatan"\)/.test(halaman) &&
    kunciBerisi("absen.faceCatatan", /Tombol pembukanya ada di bilah/));
cek("label tombol mengikuti mode absen",
  /faceMode === "out" \? t\("absen\.bukaKameraKeluar"\) : t\("absen\.bukaKameraMasuk"\)/.test(halaman) &&
    kunciBerisi("absen.bukaKameraKeluar", /Buka Kamera Absen Keluar/) &&
    kunciBerisi("absen.bukaKameraMasuk", /Buka Kamera Absen Masuk/));

/*
 * Bilah harus MENEMPEL di dasar layar.
 *
 * Dua bentuk lama sama-sama salah dan sebabnya sama:
 *  - bottom: calc(var(--tabbar-atas) + 10px)  -> kotak mengambang;
 *  - bottom: var(--tabbar-atas)               -> masih ikut nilai yang salah.
 * Tangkapan layar 14 Des 2026 (576x1280) mengukur tombol merah di y=332..401
 * sedangkan menu bawah di y=1102..1159 — bilahnya ~690px terlalu tinggi karena
 * --tabbar-atas terbaca ~617px. Karena itu bilah ini TIDAK BOLEH memakai
 * --tabbar-atas sama sekali.
 */
cek("bilah menempel di dasar layar",
  /lp-attendance-faceid-sticky \{[\s\S]{0,400}bottom: 0;/.test(gaya));
cek("bilah tidak bergantung pada --tabbar-atas yang bisa salah ukur",
  !/lp-attendance-faceid-sticky \{[\s\S]{0,500}bottom:[^;]*--tabbar-atas/.test(gaya));
cek("jarak ke menu bawah memakai angka CSS statis",
  /lp-attendance-faceid-sticky \{[\s\S]{0,500}padding: 14px 14px calc\(var\(--lp-android-tabbar-space/.test(gaya));
cek("bilah selebar layar, bukan kotak melayang",
  /lp-attendance-faceid-sticky \{[\s\S]{0,400}left: 0;[\s\S]{0,40}right: 0;/.test(gaya));
cek("hanya tombolnya yang menangkap sentuhan",
  /lp-attendance-faceid-sticky \{[\s\S]{0,700}pointer-events: none;/.test(gaya) &&
    /faceid-sticky \.lp-attendance-faceid-btn \{[\s\S]{0,300}pointer-events: auto;/.test(gaya));
cek("halaman absensi menyediakan ruang bawah untuk bilah",
  /lp-attendance-shell \{[\s\S]{0,160}padding-bottom: 86px;/.test(gaya));

/*
 * Modul 7 — menu bawah APK kini satu tombol melayang (gaya AssistiveTouch),
 * bukan bilah. --tabbar-atas tidak lagi diukur saat berjalan (pengukuran itu
 * dulu bisa ngawur ~617px); nilainya ditetapkan statis di CSS sehingga
 * padding bawah halaman, lembar peta, dan bilah kamera tidak bisa melenceng.
 */
console.log("--- Modul 7: menu melayang menggantikan bilah bawah ---");
const tataLetak = readFileSync(join("src", "pages", "dashboard", "layout.tsx"), "utf8");
const menuMelayang = readFileSync(join("src", "components", "android", "menu-melayang.tsx"), "utf8");
const gayaAndroid = readFileSync(join("src", "android-dashboard.css"), "utf8");
cek("layout memakai MenuMelayang, bukan bilah lp-android-tabbar",
  /<MenuMelayang/.test(tataLetak) && !/className=\{`lp-android-tabbar/.test(tataLetak));
cek("--tabbar-atas tidak lagi diukur/ditulis saat berjalan",
  !/setProperty\("--tabbar-atas"/.test(tataLetak));
cek("--tabbar-atas & ruang bawah ditetapkan statis di CSS",
  /--tabbar-atas: calc\(12px \+ env\(safe-area-inset-bottom/.test(gayaAndroid) &&
    /--lp-android-tabbar-space: calc\(16px \+ env\(safe-area-inset-bottom/.test(gayaAndroid));
cek("tombol bisa digeser & posisi diingat",
  /onPointerMove=\{gerak\}/.test(menuMelayang) && /localStorage\.setItem\(KUNCI_POSISI/.test(menuMelayang));
cek("tombol menempel ke tepi kiri/kanan saat dilepas",
  /"kiri" : "kanan"/.test(menuMelayang) && /sisiKeX\(sisi\)/.test(menuMelayang));
cek("menu melayang ikut disembunyikan saat kamera Face ID / SOS terbuka",
  /body\[data-face-camera="open"\] \.lp-menu-melayang/.test(gayaAndroid) &&
    /body\[data-sos-sheet="open"\] \.lp-menu-melayang/.test(gayaAndroid));
cek("menu berbentuk lingkaran: ikon disusun pada busur (cos/sin), bukan panel kotak",
  /Math\.cos\(sudut\)/.test(menuMelayang) && /Math\.sin\(sudut\)/.test(menuMelayang) &&
    !/lp-menu-melayang-panel \{/.test(gayaAndroid));
cek("ikon menu melayang tanpa latar hitam (piringan dihapus)",
  !/lp-menu-melayang-piringan/.test(menuMelayang) && !/lp-menu-melayang-piringan/.test(gayaAndroid));
cek("tombol memakai gambar tombol merah",
  /tombol_menu_melayang\.png/.test(menuMelayang) &&
    existsSync(join("public", "gambar", "ICONMENU", "tombol_menu_melayang.png")));
cek("busur diperlebar dekat tepi layar agar ikon tidak bertumpuk",
  /JARAK_MIN/.test(menuMelayang) && /jari < JARI_MAKS/.test(menuMelayang));
cek("menu melayang disembunyikan saat dialog terbuka",
  /body\[data-open-overlays\] \.lp-menu-melayang \{[\s\S]{0,80}pointer-events: none;/.test(gayaAndroid));
// Regresi "Peta tidak merespons": denyut klik global (`a:active` → animasi
// transform scale) menimpa translate posisi ikon sehingga ketukan meleset.
cek("ikon menu melayang tidak tergeser animasi tekan global (:active)",
  /\.lp-menu-melayang \.lp-menu-melayang-item:active \{\s*animation: lp-menu-melayang-letup/.test(gayaAndroid));

console.log("--- Login APK, dialog, & validasi wajah ---");
const kaca = readFileSync(join("src", "apk-kaca.css"), "utf8");
const halLogin = readFileSync(join("src", "pages", "login.tsx"), "utf8");
const aplikasi = readFileSync(join("src", "App.tsx"), "utf8");
// Latar login kini kain putih: teks putih menyaru. Label/tautan harus gelap.
const aturanLabel = kaca.match(/html\.is-apk body \.lp-login-label[^{]*\{([^}]*)\}/)?.[1] || "";
cek("teks login APK tidak putih di atas latar putih",
  /color:\s*#2b1d1d/.test(aturanLabel) && !/color:\s*#fff(fff)?\s*!important/.test(aturanLabel));
cek("layar masuk APK dipaskan satu layar (penanda hanya pada mode masuk)",
  /body\[data-login-pas\] \.lp-login\.lp-login-compact \{[\s\S]{0,160}height: 100dvh/.test(kaca) &&
    /IS_ANDROID_BUILD && mode === "login" && !trialOpen/.test(halLogin) &&
    /dataset\.loginPas = "1"/.test(halLogin));
cek("panel dialog APK pekat (tidak ikut efek kaca)",
  /\.lp-dialog-overlay \.lp-dialog-panel\.lp-dialog-panel\.lp-dialog-panel \{\s*background-color: #ffffff !important/.test(kaca));
cek("dasbor dibungkus PenjagaWajah lalu PenjagaGantiSandi (scan wajah dulu, baru ganti sandi)",
  /<PenjagaWajah>[\s\S]*?<PenjagaGantiSandi>\s*<DashboardLayout \/>\s*<\/PenjagaGantiSandi>\s*<\/PenjagaWajah>/.test(aplikasi));

console.log(gagal === 0 ? "\nSEMUA UJI KAMERA ABSEN LULUS" : `\n${gagal} UJI GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
