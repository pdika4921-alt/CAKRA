import { jsPDF } from "jspdf";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Versi dibaca langsung dari kode aplikasi, bukan ditulis manual di sini,
 * supaya panduan tidak pernah lagi menyebut versi yang sudah kedaluwarsa.
 * Sumbernya sama dengan label versi di layar login & halaman Profil.
 */
function readAppVersion() {
  const file = path.join(ROOT, "src/lib/app-version.ts");
  const text = fs.readFileSync(file, "utf8");
  const version = text.match(/APP_VERSION\s*=\s*"([^"]+)"/)?.[1];
  if (!version) {
    throw new Error(`Tidak dapat membaca APP_VERSION dari ${file}`);
  }
  return version;
}

const APP_VERSION = readAppVersion();
const EDITION = APP_VERSION.split(".").slice(0, 2).join("."); // 1.1.3 -> 1.1

const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
const PAGE_W = 210;
const PAGE_H = 297;
const M = 18;
const CW = PAGE_W - M * 2;
const START_Y = M + 6;

const C = {
  navy: [122, 16, 16],
  navySoft: [251, 236, 236],
  ink: [42, 18, 18],
  muted: [122, 98, 98],
  gold: [201, 162, 39],
  green: [22, 101, 52],
  line: [232, 210, 210],
  white: [255, 255, 255],
  slateSoft: [252, 246, 245],
  greenSoft: [220, 252, 231],
  amberSoft: [254, 243, 199],
  red: [185, 28, 28],
  redSoft: [254, 226, 226],
};

let y = START_Y;

function setFont(size, style = "normal", color = C.ink) {
  doc.setFont("helvetica", style);
  doc.setFontSize(size);
  doc.setTextColor(color[0], color[1], color[2]);
}

function topBar() {
  doc.setFillColor(...C.navy);
  doc.rect(0, 0, PAGE_W, 3.2, "F");
  doc.setFillColor(...C.gold);
  doc.rect(0, 3.2, PAGE_W, 0.8, "F");
}

function ensure(h) {
  if (y + h > PAGE_H - 20) {
    doc.addPage();
    topBar();
    y = START_Y;
  }
}

function section(num, title) {
  ensure(26);
  y += 3;
  doc.setFillColor(...C.navy);
  doc.roundedRect(M, y, 9, 9, 2, 2, "F");
  setFont(9.5, "bold", C.white);
  doc.text(String(num), M + 4.5, y + 6.3, { align: "center" });
  setFont(14, "bold", C.navy);
  doc.text(title, M + 13, y + 6.8);
  y += 12;
  doc.setDrawColor(...C.line);
  doc.setLineWidth(0.3);
  doc.line(M, y - 2.5, PAGE_W - M, y - 2.5);
  y += 2;
}

function subheading(text) {
  ensure(12);
  y += 1;
  setFont(11, "bold", C.navy);
  doc.text(text, M, y + 4);
  y += 7.5;
}

function paragraph(text, color = C.ink) {
  setFont(9.8, "normal", color);
  const lines = doc.splitTextToSize(text, CW);
  ensure(lines.length * 4.8 + 2);
  doc.text(lines, M, y + 4);
  y += lines.length * 4.8 + 2.5;
}

function steps(arr) {
  arr.forEach((text, idx) => {
    setFont(9.8, "normal", C.ink);
    const lines = doc.splitTextToSize(text, CW - 12);
    const h = lines.length * 4.8;
    ensure(Math.max(h, 6) + 4);
    doc.setFillColor(...C.navySoft);
    doc.circle(M + 4, y + 3.2, 3.4, "F");
    setFont(8, "bold", C.navy);
    doc.text(String(idx + 1), M + 4, y + 4.3, { align: "center" });
    setFont(9.8, "normal", C.ink);
    doc.text(lines, M + 11, y + 4.2);
    y += Math.max(h, 6) + 2.2;
  });
  y += 1;
}

function bullets(arr) {
  arr.forEach((text) => {
    setFont(9.8, "normal", C.ink);
    const lines = doc.splitTextToSize(text, CW - 8);
    const h = lines.length * 4.8;
    ensure(h + 3);
    doc.setFillColor(...C.gold);
    doc.circle(M + 2, y + 2.6, 1.25, "F");
    doc.text(lines, M + 6, y + 4.2);
    y += h + 2;
  });
  y += 0.5;
}

function callout(title, text, tone = "info") {
  const bg =
    tone === "warn" ? C.amberSoft : tone === "safe" ? C.greenSoft : tone === "danger" ? C.redSoft : C.navySoft;
  const barColor =
    tone === "warn" ? C.gold : tone === "safe" ? C.green : tone === "danger" ? C.red : C.navy;
  setFont(9.2, "normal", C.ink);
  const lines = doc.splitTextToSize(text, CW - 14);
  const boxH = 9 + lines.length * 4.5 + 3;
  ensure(boxH + 4);
  y += 1;
  doc.setFillColor(...bg);
  doc.roundedRect(M, y, CW, boxH, 2, 2, "F");
  doc.setFillColor(...barColor);
  doc.roundedRect(M, y, 2.4, boxH, 1.2, 1.2, "F");
  setFont(9, "bold", barColor);
  doc.text(title, M + 6, y + 6);
  setFont(9.2, "normal", C.ink);
  doc.text(lines, M + 6, y + 11.5);
  y += boxH + 3;
}

function roleRows(rows) {
  rows.forEach(({ role, desc }) => {
    const descLines = doc.splitTextToSize(desc, CW - 46);
    const h = Math.max(descLines.length * 4.5, 8) + 5;
    ensure(h + 2);
    doc.setFillColor(...C.slateSoft);
    doc.roundedRect(M, y, CW, h, 1.5, 1.5, "F");
    doc.setFillColor(...C.navy);
    doc.roundedRect(M, y, 1.8, h, 0.9, 0.9, "F");
    setFont(9.3, "bold", C.navy);
    doc.text(role, M + 5, y + 5.8);
    setFont(8.9, "normal", C.ink);
    doc.text(descLines, M + 43, y + 5.5);
    y += h + 2;
  });
  y += 1;
}

/* ============================ COVER ============================ */
doc.setFillColor(...C.navy);
doc.rect(0, 0, PAGE_W, PAGE_H, "F");
doc.setFillColor(142, 30, 30);
doc.circle(PAGE_W - 15, 55, 58, "F");
doc.setFillColor(98, 12, 12);
doc.circle(8, PAGE_H - 30, 72, "F");
doc.setFillColor(...C.gold);
doc.rect(0, 0, 4.5, PAGE_H, "F");

const logoData = "data:image/png;base64," + fs.readFileSync("public/gambar/logo111.png").toString("base64");
doc.setFillColor(255, 255, 255);
doc.roundedRect(PAGE_W / 2 - 37, 38, 74, 52, 5, 5, "F");
doc.addImage(logoData, "PNG", PAGE_W / 2 - 31, 43, 62, (62 * 523) / 779);

setFont(11, "bold", C.gold);
doc.text("PANDUAN PENGGUNAAN APLIKASI", PAGE_W / 2, 110, { align: "center" });
setFont(30, "bold", C.white);
doc.text("CAKRA GUARD", PAGE_W / 2, 125, { align: "center" });
setFont(11, "normal", [245, 222, 222]);
doc.text("Sistem Manajemen Operasional Pengamanan", PAGE_W / 2, 135, { align: "center" });

doc.setDrawColor(...C.gold);
doc.setLineWidth(1);
doc.line(PAGE_W / 2 - 26, 143, PAGE_W / 2 + 26, 143);

setFont(10.5, "normal", [250, 232, 232]);
doc.text("Tata cara penggunaan fitur, langkah demi langkah,", PAGE_W / 2, 154, { align: "center" });
doc.text("disusun berurutan agar mudah dipahami.", PAGE_W / 2, 161, { align: "center" });

doc.setFillColor(98, 12, 12);
doc.roundedRect(PAGE_W / 2 - 52, 180, 104, 34, 4, 4, "F");
setFont(9, "bold", C.gold);
doc.text("UNTUK SIAPA PANDUAN INI?", PAGE_W / 2, 190, { align: "center" });
setFont(8.8, "normal", [250, 232, 232]);
doc.text("Super Admin, Owner, Admin Perusahaan,", PAGE_W / 2, 198, { align: "center" });
doc.text("Kepala Regu (Danru), Petugas, dan Klien", PAGE_W / 2, 204, { align: "center" });

setFont(10, "bold", C.white);
doc.text(`Edisi ${EDITION}  -  sesuai APK v${APP_VERSION}`, PAGE_W / 2, 245, { align: "center" });
setFont(9, "normal", [236, 200, 200]);
doc.text("Desember 2026", PAGE_W / 2, 252, { align: "center" });
doc.text("Dokumen ini dapat dibagikan kepada seluruh pengguna aplikasi.", PAGE_W / 2, 265, {
  align: "center",
});

/* ============================ TOC ============================ */
doc.addPage();
topBar();
y = START_Y;

setFont(18, "bold", C.navy);
doc.text("Daftar Isi", M, y + 8);
y += 15;
doc.setDrawColor(...C.gold);
doc.setLineWidth(1);
doc.line(M, y, M + 30, y);
y += 8;

const toc = [
  "Mengenal Aplikasi Cakra Guard",
  "Peran Pengguna dan Hak Akses",
  "Memasang dan Membuka Aplikasi",
  "Masuk (Login) dan Pendaftaran",
  "Beranda dan Navigasi",
  "Absensi dengan Face ID",
  "Buat Laporan Patroli (Scan QR)",
  "Kendali Patroli (Ronde Terjadwal)",
  "Tombol Darurat SOS",
  "Laporan Insiden",
  "Chat Operasional dan Atensi",
  "Aktivitas Tim",
  "Laporan dan Statistik",
  "Jadwal Shift, Izin, dan Tukar Shift",
  "Kasbon (Pinjaman Karyawan)",
  "Payroll dan Slip Gaji",
  "Menu Persetujuan (Approval)",
  "Pengaturan dan Hak Akses (RBAC)",
  "Langganan",
  "Tips dan Penanganan Masalah",
  "Pertanyaan Umum (FAQ)",
];
toc.forEach((t, i) => {
  ensure(9);
  setFont(10, "bold", C.gold);
  doc.text(String(i + 1).padStart(2, "0"), M, y + 4);
  setFont(10, "normal", C.ink);
  doc.text(t, M + 11, y + 4);
  doc.setDrawColor(...C.line);
  doc.setLineWidth(0.2);
  const tw = doc.getTextWidth(t);
  if (M + 11 + tw + 3 < PAGE_W - M - 8) {
    doc.setLineDashPattern([0.5, 1.5], 0);
    doc.line(M + 11 + tw + 3, y + 2.4, PAGE_W - M, y + 2.4);
    doc.setLineDashPattern([], 0);
  }
  y += 8.5;
});

y += 4;
callout(
  "Cara memakai panduan ini",
  `Ikuti bab secara berurutan mulai dari bab 1. Setiap langkah diberi nomor agar mudah diikuti. Menu yang tampil di aplikasi berbeda sesuai peran dan izin. Panduan ini sesuai dengan APK versi ${APP_VERSION}. Nomor versi terlihat di bagian bawah layar login dan halaman Profil.`,
  "info",
);

/* ============================ 1 ============================ */
doc.addPage();
topBar();
y = START_Y;

section(1, "Mengenal Aplikasi Cakra Guard");
paragraph(
  "Cakra Guard adalah aplikasi operasional pengamanan untuk mencatat kehadiran, menjalankan dan mengawasi patroli, mengirim sinyal darurat, melaporkan insiden, berkoordinasi lewat chat, mengelola jadwal shift, kasbon, penggajian, dan laporan. Aplikasi tersedia sebagai APK Android dan dapat dibuka lewat peramban web di app.teamcakra.com.",
);
subheading("Fitur utama");
bullets([
  "Absensi masuk dan keluar dengan verifikasi wajah (Face ID) dan validasi lokasi GPS.",
  "Buat Laporan Patroli: scan QR checkpoint, foto lapang wajib, dan mode offline.",
  "Kendali Patroli: ronde terjadwal otomatis, pengingat, eskalasi, dan Perintah Patroli Sekarang.",
  "Peta personel dan tombol darurat SOS dengan alarm yang wajib direspons.",
  "Laporan insiden dengan foto bukti dan tindak lanjut.",
  "Chat per perusahaan (PT) dan per site, serta Atensi resmi dari Danru/Admin.",
  "Aktivitas Tim: status petugas langsung, peringatan otomatis, timeline harian, dan heatmap patroli.",
  "Laporan harian, mingguan, bulanan dengan bukti foto, bisa dipratinjau lalu diunduh PDF/Excel.",
  "Jadwal shift, izin/cuti, tukar shift, kasbon, payroll, dan slip gaji.",
  "Langganan per perusahaan dengan masa trial dan pembayaran transfer.",
]);
subheading("Yang perlu disiapkan");
bullets([
  "HP Android dengan kamera depan dan belakang, serta ruang penyimpanan yang cukup.",
  "Koneksi internet. Khusus patroli tersedia mode offline sementara.",
  "GPS/Lokasi aktif dengan akurasi tinggi.",
  "Izin kamera, lokasi, dan notifikasi untuk aplikasi.",
  "Akun dari Admin Perusahaan, atau daftar sendiri lewat menu Daftar Baru / Daftar Perusahaan.",
]);

/* ============================ 2 ============================ */
section(2, "Peran Pengguna dan Hak Akses");
paragraph(
  "Setiap pengguna memiliki peran. Menu dan tombol yang terlihat mengikuti izin peran tersebut. Nama jabatan dapat diganti per perusahaan, misalnya Kepala Regu disebut Danru, tetapi hak aksesnya tetap mengikuti centang izin di Pengaturan.",
);
roleRows([
  {
    role: "Super Admin",
    desc: "Mengelola seluruh sistem: semua perusahaan, peran dan hak akses, nada alarm SOS, verifikasi pembayaran langganan. Secara bawaan tidak menyetujui kasbon.",
  },
  {
    role: "Owner",
    desc: "Pemilik perusahaan. Akses operasional penuh untuk PT miliknya, memberi persetujuan akhir kasbon, mengirim Atensi, dan mengurus Langganan.",
  },
  {
    role: "Admin Perusahaan",
    desc: "Mengelola operasional satu PT: pengguna, site, checkpoint, pola patroli, payroll, laporan, Atensi, dan Langganan.",
  },
  {
    role: "Kepala Regu (Danru)",
    desc: "Memimpin regu: memantau Aktivitas Tim, Kendali Patroli, mengirim Atensi, approval tahap pertama (kasbon, izin, tukar shift), serta patroli dan absensi.",
  },
  {
    role: "Petugas",
    desc: "Absensi Face ID, patroli scan QR, lapor insiden, SOS, chat, konfirmasi Atensi, ajukan izin/kasbon/tukar shift, dan melihat slip gaji sendiri.",
  },
  {
    role: "Klien (Read-Only)",
    desc: "Hanya melihat data dan laporan yang diizinkan. Tidak dapat mengubah data dan tidak memakai chat.",
  },
]);
callout(
  "Isolasi data perusahaan",
  "Setiap perusahaan (PT) hanya melihat datanya sendiri: personel, patroli, laporan, chat, dan Atensi. Pengguna PT lain tidak bisa melihat atau membuka data perusahaan Anda.",
  "safe",
);

/* ============================ 3 ============================ */
section(3, "Memasang dan Membuka Aplikasi");
subheading("3.1 Memasang APK di Android");
steps([
  `Minta berkas APK resmi kepada Admin Perusahaan atau Super Admin. Nama berkasnya cakra-guard.apk (selalu versi terbaru) atau memuat nomor versi, misalnya cakra-guard-v${APP_VERSION}-release.apk.`,
  "Jika HP sudah pernah memasang Cakra Guard sebelum versi 1.1.3, hapus dulu aplikasi lamanya: tekan lama ikon Cakra Guard > Hapus instalasi. Langkah ini hanya perlu sekali.",
  "Buka berkas APK. Jika muncul peringatan, pilih Izinkan dari sumber ini.",
  "Tekan Instal, lalu tunggu sampai selesai.",
  "Tekan Buka. Pastikan nomor versi di bawah layar login sesuai dengan berkas yang dipasang.",
]);
callout(
  "Muncul \"Aplikasi tidak terpasang\"?",
  "Biasanya karena di HP masih ada Cakra Guard versi lama (sebelum 1.1.3) yang dibuat dengan tanda tangan berbeda. Hapus aplikasi lama lebih dahulu, lalu pasang kembali berkas APK. Setelah sekali ini, pembaruan berikutnya cukup pilih Perbarui tanpa menghapus aplikasi dan data login tetap tersimpan.",
  "warn",
);
subheading("3.2 Memberikan izin");
steps([
  "Lokasi: pilih Izinkan dengan lokasi presisi.",
  "Kamera: pilih Izinkan untuk Face ID, scan QR, dan foto lapang.",
  "Notifikasi: pilih Izinkan agar alarm SOS, pengingat ronde, dan Atensi masuk.",
  "Jika pernah ditolak, buka Pengaturan Android > Aplikasi > Cakra Guard > Izin, lalu aktifkan kembali.",
]);
callout(
  "Penting",
  "Nyalakan GPS sebelum absensi atau patroli. Sejak versi 1.1.3 tidak ada lagi pesan GPS saat aplikasi dibuka; pemberitahuan baru muncul ketika Anda menekan Absen atau memindai pos patroli.",
  "warn",
);
callout(
  "Tampilan masih versi lama?",
  "Lihat nomor versi di bawah layar login atau di halaman Profil. Jika berbeda dari APK terbaru, berarti HP masih memakai pemasangan lama. Pasang ulang berkas APK yang benar, atau hapus aplikasi lalu pasang lagi.",
  "info",
);

/* ============================ 4 ============================ */
section(4, "Masuk (Login) dan Pendaftaran");
subheading("4.1 Masuk ke aplikasi");
steps([
  "Buka aplikasi Cakra Guard.",
  "Pilih metode masuk di tab atas: Password, Fingerprint, atau Email OTP.",
  "Password: isi Email atau NIK dan kata sandi.",
  "Tekan Masuk ke sistem, lalu tunggu hingga Beranda tampil.",
]);
bullets([
  "Fingerprint: tekan Verifikasi Fingerprint dan tempelkan jari. Aktifkan dulu login biometrik di menu Profil setelah pernah masuk dengan kata sandi.",
  "Email OTP: masukkan email terdaftar, lalu ketik kode 6 digit yang dikirim ke email.",
  "Satu akun terikat pada satu perangkat (ikatan perangkat). Jika ganti HP, minta Admin menekan Reset Device pada akun Anda di Pengaturan.",
]);
subheading("4.2 Lupa kata sandi");
paragraph(
  "Ketuk Lupa kata sandi? di layar login. Aplikasi akan menampilkan petunjuk untuk menghubungi Admin Perusahaan atau Super Admin agar dibuatkan kata sandi baru.",
);
subheading("4.3 Daftar Baru (petugas)");
steps([
  "Di layar login, ketuk Daftar Baru.",
  "Isi data diri sesuai formulir, lalu kirim.",
  "Akun baru menunggu persetujuan Admin/Danru sebelum bisa dipakai masuk.",
]);
subheading("4.4 Daftar Perusahaan (masa trial)");
steps([
  "Di layar login, ketuk Daftar Perusahaan.",
  "Isi nama perusahaan, nama site pertama, alamat, nama pemilik, email, nomor HP, dan kata sandi.",
  "Centang persetujuan, lalu kirim. Perusahaan langsung aktif dalam masa trial dan akun Anda menjadi Owner.",
  "Masuk memakai email dan kata sandi tadi, lalu lengkapi site, checkpoint, dan pengguna di Pengaturan.",
]);

/* ============================ 5 ============================ */
section(5, "Beranda dan Navigasi");
subheading("5.1 Menu bawah");
paragraph(
  "Di bagian bawah layar APK terdapat empat tab: Peta, Beranda, Chat, dan Profil. Saat kamera, layar SOS, atau aplikasi terkunci karena langganan, menu bawah disembunyikan.",
);
subheading("5.2 Isi Beranda");
bullets([
  "Pengumuman singkat (misalnya jadwal apel).",
  "Tombol SOS dan pintasan Peta.",
  "Kartu Absensi: tombol Absen Masuk dan Absen Keluar.",
  "Tombol Buat Laporan Patroli.",
  "Menu Aplikasi: Approval, Laporan Insiden, Jadwal Shift, Payroll, Kasbon, Laporan, Statistik, Aktivitas Tim, Kendali Patroli, Buat Barcode, Langganan, dan Pengaturan.",
]);
callout(
  "Menu mengikuti peran",
  "Contoh: Kendali Patroli hanya untuk Danru, Admin, Owner, dan Super Admin. Buat Barcode dan Langganan hanya untuk Admin, Owner, dan Super Admin. Menu yang tidak sesuai peran tidak ditampilkan.",
  "info",
);

/* ============================ 6 ============================ */
section(6, "Absensi dengan Face ID");
paragraph(
  "Absensi mencatat jam masuk dan keluar, foto wajah, serta posisi Anda terhadap lokasi site. Bagian atas halaman menampilkan shift hari ini, status GPS (GPS Terkunci), dan jarak dari pos.",
);
subheading("6.1 Absen masuk");
steps([
  "Dari Beranda ketuk Absen Masuk, atau buka menu Absensi.",
  "Pastikan kotak persetujuan pengambilan foto dan lokasi (UU PDP) sudah dicentang.",
  "Ketuk Buka Kamera Face ID. Kamera depan terbuka penuh.",
  "Posisikan wajah di dalam bingkai oval. Tombol absen aktif otomatis setelah wajah terdeteksi.",
  "Ketuk Absen Masuk dan tunggu pesan berhasil. Status berubah menjadi Sudah Absen Masuk.",
]);
subheading("6.2 Absen keluar");
steps([
  "Di akhir shift buka kembali Absensi.",
  "Ketuk Absen Keluar, lalu ulangi verifikasi wajah.",
  "Setelah berhasil, pelacakan lokasi berhenti dan Anda tidak lagi tampil sebagai Bertugas.",
]);
subheading("6.3 Jadwal sepekan dan pengajuan");
bullets([
  "Bagian Jadwal Shift Sepekan menampilkan shift Anda tujuh hari ke depan (atau Libur).",
  "Tombol Ajukan Izin / Tukar Shift dipakai untuk mengajukan izin, sakit, cuti, atau tukar shift.",
]);
callout(
  "Catatan",
  "Absen di luar radius site tetap tercatat tetapi diberi tanda di luar radius dan terlihat oleh atasan. Lakukan absensi di lokasi tugas.",
  "warn",
);

/* ============================ 7 ============================ */
section(7, "Buat Laporan Patroli (Scan QR)");
paragraph(
  "Halaman Buat Laporan Patroli dipakai untuk memindai QR di setiap checkpoint, mengisi kondisi, mengambil foto lapang, dan mengirim laporan. Lencana di kanan atas menunjukkan progres, misalnya 2/3 Pos Selesai.",
);
subheading("7.1 Melakukan patroli");
steps([
  "Dari Beranda ketuk Buat Laporan Patroli.",
  "Arahkan kamera ke plakat QR checkpoint di area pemindai sampai muncul tulisan Pos ... Terdeteksi.",
  "Pilih Status Kondisi: Aman, Perhatian, atau Insiden.",
  "Isi Catatan Lapangan bila perlu.",
  "Ketuk Ambil Foto Lapang (Wajib). Foto harus diambil langsung dari kamera, bukan dari galeri.",
  "Ketuk Kirim Laporan Patroli. Akan muncul pesan bahwa laporan sudah tersimpan, dan progres pos bertambah.",
  "Ulangi untuk setiap checkpoint sampai semua pos selesai.",
]);
callout(
  "Aturan checkpoint",
  "Checkpoint hanya terhitung dari scan QR yang cocok dengan site. Foto lapang tidak menggantikan scan QR. Tombol kirim baru aktif setelah QR terpindai dan foto diambil.",
  "info",
);
subheading("7.2 Mode offline");
steps([
  "Jika sinyal hilang, aplikasi otomatis beralih ke mode offline. Mode ini juga bisa diaktifkan manual.",
  "Scan dan kirim laporan seperti biasa; data disimpan di Antrean offline pada HP.",
  "Antrean tetap tersimpan walau aplikasi ditutup atau HP dinyalakan ulang.",
  "Saat online kembali, antrean terkirim otomatis. Pastikan antrean kosong sebelum selesai shift.",
]);
callout(
  "Penting",
  "Laporan yang masih di antrean offline belum masuk ke server. Jangan hapus data aplikasi sebelum antrean terkirim.",
  "danger",
);
subheading("7.3 Membuat QR checkpoint (Admin, Owner, Super Admin)");
steps([
  "Dari Beranda ketuk Buat Barcode.",
  "Isi kode, nama checkpoint, dan radius, lalu simpan lokasi dari GPS di titik pos.",
  "Cetak plakat QR dan pasang di titik patroli yang benar. Setiap checkpoint memiliki QR unik.",
]);

/* ============================ 8 ============================ */
section(8, "Kendali Patroli (Ronde Terjadwal)");
paragraph(
  "Kendali Patroli untuk Danru, Admin, Owner, dan Super Admin. Di sini diatur pola ronde per site, dipantau kepatuhan harian, dan dikirim Perintah Patroli Sekarang.",
);
subheading("8.1 Mengatur pola patroli");
steps([
  "Buka Beranda > Kendali Patroli, lalu pilih site.",
  "Ketuk Atur Pola.",
  "Pilih pola: A · Jam Tetap (ronde 1 jam setelah shift mulai lalu tiap interval), B · Jam Acak (jam mulai diacak, untuk site rawan), atau D · Malam Rapat (seperti A, tetapi pukul 23.00–05.00 tiap 1 jam).",
  "Pilih interval: 1, 1,5, 2, 3, atau 4 jam.",
  "Pilih urutan checkpoint: Bergantian maju/mundur, Selalu sama, atau Acak.",
  "Pilih pembagian petugas: Bergilir (satu petugas per ronde) atau Semua ikut.",
  "Ketuk Simpan Pola. Jadwal ronde berikutnya langsung diperbarui.",
]);
subheading("8.2 Cara kerja ronde");
bullets([
  "Ronde dibuat otomatis dari jadwal shift site. Petugas yang sudah absen masuk dibagi bergilir.",
  "Petugas mendapat notifikasi dan alarm saat ronde dimulai. Batas pengerjaan bawaan 45 menit.",
  "Jika belum dikerjakan, aplikasi mengirim pengingat. Ronde terlewat atau tidak lengkap dieskalasi ke Danru, Owner, dan Super Admin.",
  "Kepatuhan harian dan Kepatuhan 7 Hari menunjukkan persentase ronde selesai tepat waktu.",
]);
subheading("8.3 Perintah Patroli Sekarang");
steps([
  "Ketuk Perintah Patroli Sekarang dan isi catatan bila perlu.",
  "Semua petugas yang sedang bertugas di site menerima notifikasi untuk memeriksa seluruh checkpoint dalam 30 menit.",
  "Pantau progresnya di Kendali Patroli atau Aktivitas Tim.",
]);
callout(
  "Pesan \"belum aktif di server\"",
  "Jika halaman menampilkan pesan Fitur Kendali Patroli belum aktif di server, server perusahaan perlu diperbarui oleh admin teknis. Ketuk Coba lagi setelah server diperbarui.",
  "warn",
);

/* ============================ 9 ============================ */
section(9, "Tombol Darurat SOS");
paragraph(
  "SOS mengirim sinyal darurat beserta lokasi GPS Anda ke Danru, Admin, dan Owner. Gunakan hanya untuk keadaan darurat.",
);
subheading("9.1 Mengirim SOS");
steps([
  "Ketuk tombol SOS di Beranda atau di tab Peta.",
  "Pada jendela Kirim SOS?, ketuk Kirim SOS. Ketuk Batal bila tidak jadi.",
  "Tunggu tanda SOS terkirim beserta nomor tiketnya.",
]);
subheading("9.2 Merespons SOS (Danru, Admin, Owner)");
steps([
  "Saat SOS masuk, muncul jendela ALARM DARURAT dan alarm berbunyi.",
  "Jendela tidak bisa ditutup; alarm terus berbunyi sampai Anda menekan tombol Respon.",
  "Setelah merespons, tindak lanjuti di tab Peta: lihat lokasi pengirim dan selesaikan penanganan.",
  "Jika tidak direspons dalam batas waktu, eskalasi otomatis berjalan ke tingkat berikutnya.",
]);
callout(
  "Peringatan",
  "Jangan memakai SOS untuk keperluan non-darurat. Penyalahgunaan mengganggu penanganan keadaan darurat yang sebenarnya.",
  "danger",
);

/* ============================ 10 ============================ */
section(10, "Laporan Insiden");
subheading("10.1 Membuat laporan insiden");
steps([
  "Buka Beranda > Laporan Insiden.",
  "Ketuk tombol untuk membuat laporan baru.",
  "Isi judul, kategori, tingkat keparahan, dan kronologi kejadian dengan jelas.",
  "Lampirkan foto bukti dari kamera.",
  "Kirim laporan. Lokasi GPS ikut tercatat.",
]);
subheading("10.2 Menindaklanjuti (Danru dan Admin)");
steps([
  "Pilih laporan, lalu ketuk Lihat Kronologi untuk membaca detail dan foto.",
  "Ubah status sesuai penanganan hingga selesai.",
  "Insiden juga muncul di menu Approval dan ikut terekap di Laporan.",
]);

/* ============================ 11 ============================ */
section(11, "Chat Operasional dan Atensi");
subheading("11.1 Ruang chat per perusahaan");
bullets([
  "Setiap PT otomatis memiliki Ruang <nama PT> untuk seluruh anggota PT, dan Grup <nama site> untuk tiap site.",
  "Percakapan PT lain tidak pernah terlihat.",
  "Filter di atas daftar: Semua, Grup Regu, dan Danru / Posko.",
]);
subheading("11.2 Mengirim pesan");
steps([
  "Ketuk tab Chat di menu bawah.",
  "Pilih ruang chat.",
  "Ketik pesan lalu ketuk kirim. Ketuk ikon lokasi untuk membagikan posisi GPS.",
  "Pesan yang melanggar aturan dapat dimoderasi oleh Danru/Admin.",
]);
subheading("11.3 Atensi resmi (Danru, Admin, Owner, Super Admin)");
steps([
  "Di halaman Chat ketuk tombol + (atau Atensi baru).",
  "Tulis isi atensi (maksimal 500 karakter).",
  "Pilih Sasaran: semua site PT atau satu site. Danru yang terikat ke satu site hanya mengirim ke site-nya.",
  "Pilih masa berlaku: 1 shift (12 jam), 24 jam, atau Sampai dicabut.",
  "Centang Tandai PENTING bila mendesak (kartu tampil merah dan paling atas).",
  "Ketuk Kirim & sematkan. Petugas sasaran menerima notifikasi.",
]);
subheading("11.4 Menerima Atensi (Petugas)");
bullets([
  "Atensi tampil tersemat di atas daftar chat dan tidak tergeser pesan biasa.",
  "Ketuk Siap, dimengerti untuk konfirmasi bahwa Anda sudah membaca.",
  "Pengirim melihat Dibaca x/y petugas dan daftar siapa yang belum konfirmasi.",
  "Atensi hilang otomatis setelah masa berlaku habis atau dicabut pengirim/Admin/Owner.",
]);
callout(
  "Catatan",
  "Petugas tidak dapat membuat Atensi. Gunakan chat biasa untuk laporan atau koordinasi harian.",
  "info",
);

/* ============================ 12 ============================ */
section(12, "Aktivitas Tim");
paragraph(
  "Aktivitas Tim menampilkan kondisi petugas secara langsung dan diperbarui tiap 30 detik.",
);
bullets([
  "Ringkasan atas: Bertugas, Online, dan Patroli berjalan, beserta progres ronde aktif (misalnya 2/3 pos).",
  "Petugas Teladan Minggu Ini: kepatuhan ronde tertinggi dalam 7 hari (minimal 3 ronde).",
  "Filter: Semua, Bertugas, Offline, Perlu perhatian, Di luar area.",
  "Peringatan otomatis: baterai di bawah 20%, di luar radius site, tidak aktif lebih dari 30 menit saat bertugas, dan belum scan pos di ronde aktif.",
  "Setiap kartu menampilkan jarak dari Anda, baterai, progres ronde, dan skor kepatuhan 7 hari.",
  "Aksi cepat: Chat, Telepon, WhatsApp (bila nomor HP terisi), dan Perintah patroli (untuk Danru/Admin/Owner).",
  "Ketuk kartu petugas untuk melihat timeline hari ini: absen, scan pos, insiden, dan SOS lengkap dengan foto bukti.",
  "Tab Heatmap Patroli: peta pos berwarna merah (jarang dilewati) sampai hijau (sering), untuk 7 atau 30 hari.",
]);

/* ============================ 13 ============================ */
section(13, "Laporan dan Statistik");
subheading("13.1 Laporan Operasional");
steps([
  "Buka Beranda > Laporan.",
  "Pilih jenis: Operasional atau Payroll & Kasbon.",
  "Pilih periode: Harian, Mingguan (Senin–Minggu), atau Bulanan, lalu pilih tanggal/bulan.",
  "Periksa kartu rekap (Absensi, Patroli, Ronde, Insiden, SOS) dan grafik aktivitas.",
  "Ketuk Pratinjau untuk melihat tampilan PDF dan Excel sebelum diunduh.",
  "Ketuk Unduh PDF atau Unduh Excel.",
]);
bullets([
  "PDF memuat kop dengan logo Cakra, ringkasan, rekap harian dan per petugas, tabel absensi, patroli, ronde, insiden, SOS, serta lampiran bukti foto.",
  "Excel berisi sheet Ringkasan, satu sheet per bagian, dan sheet Bukti Foto dengan tautan foto.",
]);
subheading("13.2 Statistik Operasional");
paragraph(
  "Menu Statistik menampilkan kepatuhan patroli, petugas online, insiden dan SOS, kasbon berjalan, serta grafik tren kepatuhan dan kehadiran 7 hari.",
);

/* ============================ 14 ============================ */
section(14, "Jadwal Shift, Izin, dan Tukar Shift");
subheading("14.1 Membuat jadwal (Danru dan Admin)");
steps([
  "Buka Beranda > Jadwal Shift.",
  "Ketuk Buat Jadwal Berpola untuk menyusun jadwal mingguan/bulanan (8 jam, 12 jam, 2-2-1, atau reguler).",
  "Gunakan Roster Satuan untuk menambah satu jadwal, atau + Tambah Roster Tanggal Ini.",
  "Geser tanggal di bagian atas untuk melihat roster aktif per hari.",
]);
subheading("14.2 Izin dan tukar shift (Petugas)");
steps([
  "Buka Absensi, lalu ketuk Ajukan Izin / Tukar Shift.",
  "Pilih jenis pengajuan, isi tanggal dan alasan, lalu kirim.",
  "Tunggu persetujuan di menu Approval atasan.",
]);
callout(
  "Catatan",
  "Pastikan pertukaran shift tidak meninggalkan pos kosong. Pengajuan tukar shift tampil di bagian Pengajuan Tukar Shift · Persetujuan Danru.",
  "info",
);

/* ============================ 15 ============================ */
section(15, "Kasbon (Pinjaman Karyawan)");
paragraph(
  "Plafon kasbon maksimal 40% dari gaji pokok. Kasbon yang disetujui dipotong otomatis pada payroll sesuai jumlah cicilan.",
);
subheading("15.1 Mengajukan kasbon");
steps([
  "Buka Beranda > Kasbon dan periksa Sisa Plafon Kasbon.",
  "Ketuk Ajukan Kasbon.",
  "Isi nominal dan jumlah cicilan, lalu kirim.",
  "Status pengajuan: Menunggu Persetujuan.",
]);
subheading("15.2 Alur persetujuan");
steps([
  "Danru menyetujui tahap pertama (ACC Atasan).",
  "Owner atau approver final memberi persetujuan akhir; nominal dan cicilan yang disetujui dapat disesuaikan.",
  "Jika ditolak, pengajuan berhenti.",
  "Setelah payroll difinalisasi, kasbon terpotong dan sisa saldo berkurang.",
]);

/* ============================ 16 ============================ */
section(16, "Payroll dan Slip Gaji");
subheading("16.1 Melihat slip gaji (Petugas)");
steps([
  "Buka Beranda > Payroll.",
  "Pilih periode.",
  "Periksa rincian gaji pokok, tunjangan, lembur, BPJS, potongan kasbon, dan Take Home Pay (THP).",
  "Unduh slip dalam format PDF atau CSV.",
]);
subheading("16.2 Mengelola payroll di APK (Admin)");
steps([
  "Buka Payroll. Kartu atas menampilkan Total Pengeluaran THP, Total Lembur, Total Kasbon, dan jumlah Personel.",
  "Pilih Periode dan Site, atau ketuk + Periode Baru.",
  "Ketuk Acuan Nilai untuk mengatur nilai acuan (gaji, tunjangan, tarif lembur).",
  "Ketuk Tarik Absensi untuk menghitung payroll dari data absensi.",
  "Periksa rincian tiap karyawan, lalu ketuk Finalisasi & Kunci. Periode berstatus FINAL dan potongan kasbon diproses.",
]);
subheading("16.3 Impor dari Excel (versi web)");
steps([
  "Buka app.teamcakra.com di komputer, lalu menu Payroll.",
  "Ketuk Unduh Template Excel, isi data karyawan (email, nama, jabatan, gaji pokok, tarif lembur, BPJS, tunjangan, kasbon).",
  "Ketuk Impor dari Excel dan pilih berkasnya. Baris dengan email tidak terdaftar dilewati beserta alasannya.",
]);

/* ============================ 17 ============================ */
section(17, "Menu Persetujuan (Approval)");
paragraph(
  "Approval mengumpulkan semua pengajuan tim dalam satu menu. Kategori: Kasbon, Cuti / Izin, Tukar Shift, Laporan Insiden, dan SOS. Menu ini untuk Danru, Admin, Owner, dan Super Admin.",
);
steps([
  "Buka Beranda > Approval.",
  "Pilih kategori atau lihat semua.",
  "Periksa detail pengajuan.",
  "Ketuk Setujui (atau ACC Atasan untuk kasbon tahap pertama) atau Tolak.",
]);

/* ============================ 18 ============================ */
section(18, "Pengaturan dan Hak Akses (RBAC)");
subheading("18.1 Pengguna dan site (Admin)");
steps([
  "Buka Beranda > Pengaturan.",
  "Tambah atau ubah pengguna: peran, site, nomor HP, dan status aktif.",
  "Setujui akun yang mendaftar lewat Daftar Baru.",
  "Kelola site beserta titik lokasi dan radius geofence.",
]);
subheading("18.2 Nama jabatan dan hak akses (Super Admin)");
steps([
  "Pilih perusahaan yang ingin diatur.",
  "Ubah nama jabatan setiap peran (misalnya Kepala Regu menjadi Danru).",
  "Centang izin yang diberikan pada setiap peran, lalu simpan.",
]);
callout(
  "Perlindungan akses",
  "Super Admin selalu memegang izin RBAC agar tidak terjadi penguncian akses. Owner secara bawaan tidak mengubah RBAC dan nada alarm SOS.",
  "safe",
);

/* ============================ 19 ============================ */
section(19, "Langganan");
paragraph(
  "Setiap perusahaan memakai sistem langganan. Biaya dihitung per petugas aktif per bulan. Menu Langganan tersedia untuk Owner, Admin Perusahaan, dan Super Admin.",
);
subheading("19.1 Status langganan");
bullets([
  "Masa trial: perusahaan baru mendapat masa percobaan gratis.",
  "Aktif: langganan berjalan sampai tanggal berakhir.",
  "Masa tenggang: 3 hari setelah berakhir, aplikasi masih bisa dipakai dan tampil banner peringatan.",
  "Berakhir (terkunci): setelah masa tenggang, aplikasi terkunci untuk semua akun PT sampai pembayaran disetujui.",
]);
subheading("19.2 Memperpanjang langganan (Owner/Admin)");
steps([
  "Buka Beranda > Langganan.",
  "Pilih lama langganan: 1, 3, 6, atau 12 bulan. Total = jumlah petugas aktif x harga per petugas x bulan.",
  "Transfer sesuai total ke rekening yang tertera.",
  "Unggah foto bukti transfer, lalu kirim tagihan.",
  "Tunggu verifikasi Super Admin. Setelah disetujui, masa aktif bertambah dan kunci terbuka otomatis.",
]);
callout(
  "Saat aplikasi terkunci",
  "Petugas melihat layar terkunci dan diminta menghubungi admin perusahaan. Owner/Admin tetap bisa membuka halaman Langganan untuk membayar.",
  "warn",
);
subheading("19.3 Verifikasi pembayaran (Super Admin)");
steps([
  "Buka Langganan, periksa daftar tagihan menunggu beserta bukti transfer.",
  "Ketuk Setujui atau Tolak (dengan alasan).",
  "Atur tanggal berakhir manual, paket Tanpa batas, harga per petugas, dan rekening tujuan bila perlu.",
]);

/* ============================ 20 ============================ */
section(20, "Tips dan Penanganan Masalah");
subheading("20.1 Lokasi GPS tidak akurat");
bullets([
  "Aktifkan GPS dengan mode akurasi tinggi.",
  "Lakukan absensi atau scan di area terbuka.",
  "Tunggu beberapa detik sampai status GPS Terkunci.",
]);
subheading("20.2 Wajah tidak terdeteksi saat Face ID");
bullets([
  "Cari tempat dengan cahaya cukup dan hadapkan wajah lurus ke kamera.",
  "Lepas masker atau kacamata gelap.",
  "Bersihkan lensa kamera depan.",
]);
subheading("20.3 QR checkpoint tidak terbaca");
bullets([
  "Bersihkan lensa dan pastikan pencahayaan cukup.",
  "Dekatkan kamera sampai QR memenuhi bingkai.",
  "Pastikan QR adalah QR resmi untuk site tersebut.",
]);
subheading("20.4 Data patroli belum masuk");
bullets([
  "Periksa Antrean offline di halaman patroli.",
  "Pastikan HP online kembali; antrean terkirim otomatis.",
]);
subheading("20.5 Alarm SOS atau notifikasi ronde tidak berbunyi");
bullets([
  "Pastikan izin notifikasi aktif dan HP tidak dalam mode senyap.",
  "Matikan penghemat baterai untuk Cakra Guard.",
]);
subheading("20.6 Fitur baru belum muncul");
bullets([
  "Periksa nomor versi di layar login/Profil dan pasang APK terbaru.",
  "Jika muncul pesan fitur belum aktif di server, hubungi admin teknis untuk memperbarui server.",
]);

/* ============================ 21 ============================ */
section(21, "Pertanyaan Umum (FAQ)");
subheading("Apakah aplikasi bisa dipakai tanpa internet?");
paragraph(
  "Patroli dapat berjalan dalam mode offline; data dikirim saat online. Absensi, chat, SOS, dan fitur lain memerlukan internet.",
);
subheading("Mengapa beberapa menu tidak terlihat?");
paragraph(
  "Menu mengikuti peran dan izin. Hubungi Admin Perusahaan atau Super Admin bila menu yang dibutuhkan tidak tampil.",
);
subheading("Siapa yang bisa mengirim Atensi?");
paragraph("Hanya Danru (Kepala Regu), Admin Perusahaan, Owner, dan Super Admin. Petugas cukup mengonfirmasi Siap, dimengerti.");
subheading("Bisakah satu perusahaan melihat data perusahaan lain?");
paragraph("Tidak. Setiap perusahaan terisolasi, termasuk ruang chat dan Atensi.");
subheading("Bagaimana jika saya lupa kata sandi?");
paragraph("Ketuk Lupa kata sandi? lalu hubungi Admin Perusahaan atau Super Admin untuk dibuatkan kata sandi baru.");
subheading("Bagaimana jika ganti HP?");
paragraph("Akun terikat pada satu perangkat. Minta Admin menekan Reset Device pada akun Anda di Pengaturan, lalu masuk di HP baru.");
subheading("Apakah slip gaji dan laporan bisa diunduh?");
paragraph("Bisa. Slip gaji dalam PDF/CSV dari menu Payroll; laporan operasional dalam PDF/Excel dari menu Laporan.");

/* ============================ PENUTUP ============================ */
y += 4;
ensure(40);
doc.setFillColor(...C.navy);
doc.roundedRect(M, y, CW, 34, 3, 3, "F");
setFont(12, "bold", C.white);
doc.text("Butuh bantuan lebih lanjut?", M + 8, y + 12);
setFont(9.3, "normal", [245, 222, 222]);
doc.text(
  doc.splitTextToSize(
    "Hubungi Admin Perusahaan atau Super Admin. Sertakan nama, peran, site, dan tangkapan layar bila mengalami kendala agar penanganan lebih cepat.",
    CW - 16,
  ),
  M + 8,
  y + 19,
);
setFont(8.5, "bold", C.gold);
doc.text("Cakra Guard  -  Sistem Manajemen Operasional Pengamanan", M + 8, y + 29);
y += 40;

/* ============================ FOOTER ============================ */
const total = doc.getNumberOfPages();
for (let p = 2; p <= total; p += 1) {
  doc.setPage(p);
  doc.setDrawColor(...C.line);
  doc.setLineWidth(0.3);
  doc.line(M, PAGE_H - 14, PAGE_W - M, PAGE_H - 14);
  setFont(7.5, "normal", C.muted);
  doc.text(`Cakra Guard  |  Panduan Penggunaan Aplikasi  |  Edisi ${EDITION} (APK v${APP_VERSION})`, M, PAGE_H - 9);
  doc.text(`Halaman ${p} dari ${total}`, PAGE_W - M, PAGE_H - 9, { align: "right" });
}

/* ============================ SAVE ============================ */
const outPath = "Panduan-Penggunaan-Cakra-Guard-v1.1.pdf";
doc.save(outPath);
console.log(`OK pages=${total} file=${outPath}`);
