import { readFileSync } from "node:fs";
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
  /Pilih shift dulu di layar absensi/.test(halaman));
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
cek("diletakkan di atas menu bawah",
  /lp-attendance-faceid-sticky \{[\s\S]{0,400}var\(--tabbar-atas/.test(gaya));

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
  /Tombol pembukanya ada di bilah/.test(halaman));
cek("label tombol mengikuti mode absen",
  /faceMode === "out" \? "Buka Kamera Absen Keluar" : "Buka Kamera Absen Masuk"/.test(halaman));

/* Bilah harus MENEMPEL di atas menu bawah. Bentuk lama memakai
   calc(var(--tabbar-atas) + 10px) dengan left/right 14px, sehingga menjadi
   kotak mengambang di tengah layar yang menutupi kartu Pilih Shift. */
cek("bilah menempel tanpa jarak ke menu bawah",
  /lp-attendance-faceid-sticky \{[\s\S]{0,400}bottom: var\(--tabbar-atas, 150px\);/.test(gaya));
cek("bilah tidak lagi mengambang di tengah layar",
  !/lp-attendance-faceid-sticky \{[\s\S]{0,400}bottom: calc\(var\(--tabbar-atas/.test(gaya));
cek("bilah selebar layar, bukan kotak melayang",
  /lp-attendance-faceid-sticky \{[\s\S]{0,400}left: 0;[\s\S]{0,40}right: 0;/.test(gaya));
cek("hanya tombolnya yang menangkap sentuhan",
  /lp-attendance-faceid-sticky \{[\s\S]{0,700}pointer-events: none;/.test(gaya) &&
    /faceid-sticky \.lp-attendance-faceid-btn \{[\s\S]{0,300}pointer-events: auto;/.test(gaya));
cek("halaman absensi menyediakan ruang bawah untuk bilah",
  /lp-attendance-shell \{[\s\S]{0,160}padding-bottom: 86px;/.test(gaya));

console.log(gagal === 0 ? "\nSEMUA UJI KAMERA ABSEN LULUS" : `\n${gagal} UJI GAGAL`);
process.exit(gagal === 0 ? 0 : 1);
