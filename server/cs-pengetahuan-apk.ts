/**
 * Modul 7 — BASIS PENGETAHUAN BAWAAN tentang aplikasi Cakra Guard.
 *
 * Mengapa berkas ini ada:
 *
 * Sebelumnya satu-satunya pengetahuan asisten CS adalah tabel `cs_knowledge`
 * yang diisi admin. Selama tabel itu kosong — dan di pemasangan baru ia SELALU
 * kosong — instruksi sistem berbunyi "(belum ada FAQ yang diisi admin)"
 * sedangkan aturannya memerintahkan AI menjawab HANYA dari basis pengetahuan.
 * Akibatnya asisten menolak setiap pertanyaan tentang aplikasinya sendiri,
 * lalu tiket diteruskan ke CS manusia yang juga belum terdaftar. Jalur CS
 * secara praktis mati.
 *
 * Berkas ini memberi asisten pengetahuan dasar tentang aplikasi SEJAK
 * PEMASANGAN PERTAMA, tanpa admin perlu mengisi apa pun.
 *
 * Tiga keputusan yang dipegang di sini:
 *
 * 1. **Isinya fakta aplikasi, bukan data orang.** Tidak ada satu pun nama,
 *    NIK, nominal, atau angka milik pengguna di berkas ini. Yang ditulis hanya
 *    cara kerja fitur. Data pribadi tetap hanya datang dari `FaktaPengguna`
 *    yang disiapkan server per pengguna yang bertanya.
 *
 * 2. **Nilai yang dapat diubah admin disebut sebagai "diatur oleh admin",
 *    bukan ditulis angkanya.** Radius GPS, toleransi terlambat, dan durasi
 *    tahan SOS semuanya pengaturan per PT/lokasi. Bila angka bawaan ditulis di
 *    sini, asisten akan menyebut angka yang percaya diri tetapi salah untuk PT
 *    yang sudah mengubahnya — lebih buruk daripada tidak menyebut angka.
 *
 * 3. **Dipakai dua kali, dengan dua ruang lingkup.** Pengguna yang sudah login
 *    mendapat seluruh pengetahuan; layar bantuan di halaman LOGIN hanya
 *    mendapat bagian publik (akun, login, pengenalan aplikasi). Orang yang
 *    belum login tidak perlu — dan tidak boleh — diberi penjelasan rinci soal
 *    alur payroll atau kasbon.
 */
import type { ItemPengetahuan } from "./cs-ai.ts";

/**
 * Dokumen fakta aplikasi untuk pengguna yang SUDAH login.
 *
 * Ditulis sebagai prosa pendek per fitur, bukan tanya-jawab, karena dipakai
 * sebagai konteks model: model perlu memahami cara kerja fitur agar dapat
 * menjawab pertanyaan yang kalimatnya tidak sama dengan FAQ mana pun.
 */
export const RINGKASAN_APK = `
APLIKASI: Cakra Guard — aplikasi patroli dan manajemen personel keamanan
(satpam). Tersedia sebagai aplikasi Android (APK) untuk petugas di lapangan dan
sebagai dashboard web untuk pengawas dan admin. Keduanya memakai data yang sama.

PERAN PENGGUNA (nama jabatan dapat diganti admin per perusahaan):
- Super Admin: mengelola seluruh perusahaan di sistem.
- Owner dan Admin Perusahaan: mengelola satu perusahaan (PT), personelnya,
  lokasi tugas, jadwal, payroll, dan pengaturan.
- Kepala Regu (supervisor): mengawasi personel di lokasinya, menyetujui
  koreksi absen dan cuti, menindaklanjuti insiden.
- Petugas (guard): absen, patroli, lapor insiden, SOS, lihat jadwal dan slip.
- Klien: hanya melihat laporan, tidak dapat mengubah apa pun.
Hak akses setiap peran dapat disesuaikan admin lewat pengaturan RBAC, jadi dua
perusahaan bisa punya aturan berbeda untuk peran yang sama.

MENU UTAMA: Dashboard, Peta & SOS, Absensi, Patroli, Approval, Insiden, Chat,
Bantuan/CS, Jadwal shift, Payroll, Kasbon, Pengaturan, Langganan. Menu yang
muncul mengikuti hak akses; menu yang tidak diizinkan tidak ditampilkan.

ABSENSI (absen masuk dan pulang):
- Dilakukan dari aplikasi di HP, pada lokasi tugas yang ditetapkan.
- Posisi diperiksa dengan GPS: absen hanya diterima bila petugas berada di
  dalam radius lokasi. Besar radius adalah pengaturan admin.
- Selfie dapat diwajibkan oleh admin sebagai bukti kehadiran.
- Absen hanya terbuka dalam rentang waktu sekitar jadwal shift: terbuka
  beberapa menit sebelum shift dan tertutup beberapa menit setelahnya. Keduanya
  pengaturan admin.
- Keterlambatan dihitung dari jam mulai shift dengan toleransi yang diatur
  admin; lewat toleransi dicatat terlambat beserta jumlah menitnya.
- Penyebab absen gagal yang paling sering: berada di luar radius, GPS mati atau
  izin lokasi belum diberikan, sinyal lemah sehingga titik GPS belum akurat,
  belum ada jadwal shift hari itu, atau waktunya di luar jendela absen.
- Absen yang salah atau terlewat TIDAK dihapus sendiri oleh petugas: ajukan
  koreksi, lalu Kepala Regu atau admin menyetujuinya lewat menu Approval.

PATROLI DAN CHECKPOINT:
- Checkpoint adalah titik yang harus dikunjungi petugas. Setiap titik punya
  barcode/QR yang dipasang di lokasi.
- Petugas memindai QR titik itu dengan kamera HP saat berkeliling. Posisi GPS
  juga diperiksa terhadap radius titik, agar QR tidak bisa dipindai dari jauh
  (misalnya dari foto).
- Admin dapat mewajibkan foto area, selfie, atau catatan pada setiap scan.
- Scan dapat diizinkan bekerja offline: hasilnya disimpan di HP lalu dikirim
  otomatis ketika sinyal kembali. Apakah ini aktif adalah pengaturan admin.
- Ada jeda minimum sebelum satu titik yang sama boleh dipindai ulang.
- Penyebab scan gagal yang sering: berada di luar radius titik, izin kamera
  belum diberikan, QR rusak/kotor/kurang cahaya, atau titik tersebut bukan
  bagian dari rute lokasi petugas itu.

JADWAL SHIFT:
- Jadwal (roster) disusun admin atau Kepala Regu per lokasi.
- Petugas melihat jadwalnya di menu Jadwal shift.
- Tukar shift diajukan lewat aplikasi dan baru berlaku setelah disetujui;
  petugas tidak dapat mengubah jadwalnya sendiri.
- Bila petugas belum punya jadwal, absen biasanya belum bisa dilakukan —
  jadwal perlu dibuat admin lebih dulu.

INSIDEN:
- Petugas melaporkan kejadian beserta foto dan keterangan.
- Kepala Regu atau admin menindaklanjuti sampai insiden ditutup.

SOS (tombol darurat):
- Tombol SOS ditekan dan DITAHAN beberapa detik agar tidak aktif karena
  tersenggol. Lama tahan adalah pengaturan admin.
- Saat aktif, aplikasi mengirim lokasi petugas dan memberi tahu pihak yang
  dipilih admin: Kepala Regu, admin perusahaan, sampai Super Admin, dan dapat
  juga personel di lokasi lain.
- Admin dapat mengaktifkan perekaman audio, foto otomatis, dan mode diam
  (layar tidak menampakkan bahwa SOS sedang aktif).
- Lokasi dikirim berulang selama SOS aktif.

PAYROLL DAN SLIP GAJI:
- Slip gaji per periode dibuka petugas di menu Payroll.
- Perhitungan memakai data absensi pada periode itu; lembur dihitung dengan
  pembagi yang diatur admin.
- Asisten CS TIDAK PERNAH menyebut nominal gaji, potongan, atau nomor
  rekening. Untuk angka, pengguna diarahkan membuka slipnya sendiri di menu
  Payroll. Keluhan nominal yang dianggap salah diteruskan ke CS manusia.

KASBON:
- Pengajuan kasbon dibuat dari aplikasi, lalu disetujui atau ditolak admin.
- Potongan cicilan muncul pada slip gaji periode berikutnya.
- Asisten dapat menjelaskan ALURNYA, tetapi tidak dapat menyetujui,
  mencairkan, atau membatalkan kasbon.

CHAT: percakapan internal antar personel satu perusahaan. Berbeda dari
Bantuan/CS: Chat untuk rekan kerja, Bantuan/CS untuk pertanyaan ke asisten dan
petugas Customer Service.

BANTUAN / CUSTOMER SERVICE:
- Pertanyaan dijawab asisten AI lebih dulu. Bila asisten tidak punya datanya,
  pengguna meminta manusia, atau topiknya termasuk yang wajib ditangani
  manusia, percakapan diteruskan ke petugas CS beserta nomor tiket.
- Pengguna dapat langsung meminta manusia dengan menekan tombol "Hubungkan ke
  petugas CS" atau menulis "bicara dengan CS".
- CS punya jam operasional. Di luar jam itu pesan tetap tercatat dan dibalas
  pada jam kerja berikutnya.
- Ada batas waktu respon (SLA) yang diatur admin, dan pengguna dapat diminta
  memberi penilaian bintang setelah tiket selesai.

SESI DAN KEAMANAN:
- Login memakai NIK atau email terdaftar beserta kata sandi. Tersedia juga
  masuk dengan sidik jari/biometrik pada perangkat yang mendukung, dan OTP.
- Secara bawaan satu akun terikat pada SATU perangkat aktif. Bila petugas
  ganti HP, admin perlu melakukan reset perangkat. Admin dapat mengizinkan
  multi-perangkat lewat pengaturan.
- Aplikasi dapat meminta PIN kembali setelah diam beberapa menit, bila kunci
  PIN diaktifkan admin.
- Aplikasi mengirim lokasi secara berkala selama bertugas; intervalnya
  pengaturan admin.
- Reset kata sandi, pembukaan akun terkunci, verifikasi akun baru, dan reset
  perangkat SELALU dikerjakan Admin Perusahaan atau Super Admin. Asisten tidak
  dapat melakukannya.

LANGGANAN: tiap perusahaan punya masa trial lalu perlu memperpanjang
langganan dari menu Langganan. Bila langganan habis, akses fitur dibatasi
sampai diperpanjang.

KENDALA TEKNIS UMUM:
- GPS tidak terdeteksi: aktifkan Lokasi, beri izin lokasi untuk aplikasi,
  pilih akurasi tinggi, dan tunggu beberapa detik di tempat terbuka.
- Kamera tidak bisa dipakai: beri izin kamera di pengaturan HP.
- Notifikasi tidak muncul: izinkan notifikasi dan matikan penghemat baterai
  untuk aplikasi ini.
- Data tidak tersinkron: periksa koneksi; sebagian data tersimpan dulu di HP
  dan terkirim saat sinyal kembali.
- Aplikasi lambat atau keluar sendiri: tutup lalu buka kembali; bila berulang,
  laporkan ke CS dengan keterangan langkah yang dilakukan sebelum terjadi.
`.trim();

/**
 * Dokumen fakta untuk layar bantuan di halaman LOGIN (pengguna BELUM login).
 *
 * Sengaja dipersempit ke akun dan pengenalan aplikasi. Orang yang belum
 * terbukti punya akun tidak diberi penjelasan rinci alur payroll, kasbon, atau
 * cara kerja SOS, dan tidak diberi petunjuk yang memudahkan menebak cara
 * melewati pemeriksaan absen.
 */
export const RINGKASAN_APK_PUBLIK = `
APLIKASI: Cakra Guard — aplikasi patroli dan manajemen personel keamanan
(satpam), berupa aplikasi Android untuk petugas dan dashboard web untuk
pengawas dan admin.

ANDA SEDANG MELAYANI ORANG YANG BELUM BERHASIL MASUK (belum login), jadi
identitasnya belum diketahui. Lingkup bantuan di sini HANYA: cara masuk,
kendala akun, dan pengenalan umum aplikasi.

CARA MASUK:
- Login memakai NIK atau email yang sudah terdaftar, beserta kata sandi.
- Tersedia juga masuk dengan sidik jari/biometrik pada perangkat yang
  mendukung, dan masuk dengan OTP.
- Akun dibuat oleh Admin Perusahaan. Petugas yang mendaftar sendiri perlu
  diverifikasi dan disetujui Admin Perusahaan sebelum akunnya aktif.
- Perusahaan baru dapat mendaftar sendiri untuk mencoba masa trial.

YANG HANYA DAPAT DIKERJAKAN ADMIN PERUSAHAAN ATAU SUPER ADMIN — dan tidak
dapat Anda kerjakan maupun janjikan:
- reset atau penggantian kata sandi,
- membuka akun yang terkunci,
- memverifikasi dan mengaktifkan akun baru,
- reset perangkat ketika petugas berganti HP,
- mengubah NIK atau email terdaftar.
Untuk semua ini, arahkan pengguna menghubungi Admin Perusahaannya atau Super
Admin, dan menyiapkan NIK atau email terdaftar untuk verifikasi.

IKATAN PERANGKAT: secara bawaan satu akun hanya aktif di satu perangkat. Bila
pengguna berganti HP dan tidak dapat masuk, admin perlu melakukan reset
perangkat.

KENDALA MASUK YANG SERING TERJADI:
- Kata sandi salah: periksa huruf besar/kecil dan pastikan NIK atau email
  sudah benar.
- OTP tidak masuk: pastikan nomor atau email benar, periksa koneksi internet,
  tunggu sebentar, lalu minta kode ulang.
- Akun terkunci setelah beberapa kali gagal: minta admin membukanya.
- Baru mendaftar tetapi belum bisa masuk: akun kemungkinan belum disetujui
  Admin Perusahaan.
- Tidak dapat terhubung ke server: periksa koneksi internet HP.
`.trim();

/**
 * FAQ bawaan untuk pencocokan lokal.
 *
 * id bernilai NEGATIF dengan sengaja. `cs_knowledge` memakai id positif, dan
 * pemanggil menaikkan `use_count` untuk FAQ yang terpakai; id negatif menjadi
 * penanda "ini bukan baris database" sehingga pemanggil melewati UPDATE itu
 * alih-alih menulis ke baris yang tidak ada.
 *
 * Gunanya: ketika API key AI belum diisi atau panggilan AI gagal, pertanyaan
 * yang paling sering ditanyakan tetap terjawab secara lokal, bukan menumpuk di
 * antrean CS.
 */
export const PENGETAHUAN_APK: ItemPengetahuan[] = [
  {
    id: -1,
    question: "Kenapa absen saya gagal atau tidak bisa absen masuk?",
    answer:
      "Absen gagal biasanya karena salah satu dari ini: (1) posisi Anda di luar radius lokasi tugas, " +
      "(2) GPS mati atau izin lokasi belum diberikan ke aplikasi, (3) sinyal lemah sehingga titik GPS " +
      "belum akurat, (4) belum ada jadwal shift untuk Anda hari ini, atau (5) waktunya di luar jendela " +
      "absen shift. Coba berdiri di area terbuka di dalam lokasi, aktifkan Lokasi dengan akurasi tinggi, " +
      "tunggu beberapa detik, lalu ulangi. Bila tetap gagal, ketik \"bicara dengan CS\".",
  },
  {
    id: -2,
    question: "Saya lupa absen atau absennya salah, bagaimana memperbaikinya?",
    answer:
      "Absen yang terlewat atau salah tidak dapat dihapus sendiri. Ajukan koreksi absen dari aplikasi, " +
      "lalu Kepala Regu atau Admin Perusahaan akan memeriksanya di menu Approval. Sebutkan tanggal, " +
      "shift, dan alasannya supaya cepat disetujui.",
  },
  {
    id: -3,
    question: "Kenapa saya dicatat terlambat padahal sudah datang?",
    answer:
      "Keterlambatan dihitung dari jam mulai shift dengan toleransi yang diatur admin, dan yang dipakai " +
      "adalah waktu absen Anda tercatat di sistem — bukan waktu tiba di lokasi. Bila Anda datang tepat " +
      "waktu tetapi absennya baru berhasil belakangan (misalnya karena GPS), ajukan koreksi absen agar " +
      "diperiksa Kepala Regu.",
  },
  {
    id: -4,
    question: "Kenapa QR checkpoint tidak bisa discan saat patroli?",
    answer:
      "Scan checkpoint memeriksa dua hal: QR-nya terbaca dan posisi GPS Anda berada di dalam radius titik " +
      "itu. Jadi QR tidak dapat dipindai dari jauh atau dari foto. Periksa: izin kamera sudah diberikan, " +
      "cahaya cukup dan QR tidak kotor/rusak, Anda benar-benar berada di titik itu, dan titik tersebut " +
      "termasuk rute lokasi Anda. Ada juga jeda minimum sebelum satu titik boleh dipindai ulang.",
  },
  {
    id: -5,
    question: "Bagaimana cara melihat jadwal shift dan menukar shift?",
    answer:
      "Jadwal Anda ada di menu Jadwal shift. Untuk menukar shift, ajukan tukar shift dari aplikasi; " +
      "pertukaran baru berlaku setelah disetujui Kepala Regu atau Admin Perusahaan. Jadwal tidak dapat " +
      "diubah sendiri oleh petugas.",
  },
  {
    id: -6,
    question: "Di mana melihat slip gaji saya?",
    answer:
      "Slip gaji per periode dibuka di menu Payroll. Di sana tercantum rincian perhitungan periode " +
      "tersebut. Saya tidak dapat menyebutkan nominal gaji lewat percakapan ini. Bila Anda merasa " +
      "perhitungannya tidak sesuai, keluhan itu saya teruskan ke petugas CS agar diperiksa.",
  },
  {
    id: -7,
    question: "Bagaimana cara mengajukan kasbon?",
    answer:
      "Pengajuan kasbon dibuat dari menu Kasbon, lalu menunggu persetujuan admin. Setelah disetujui, " +
      "potongan cicilannya muncul di slip gaji periode berikutnya. Saya hanya dapat menjelaskan alurnya; " +
      "menyetujui atau mencairkan kasbon bukan kewenangan saya.",
  },
  {
    id: -8,
    question: "Bagaimana cara memakai tombol SOS darurat?",
    answer:
      "Tombol SOS ditekan dan DITAHAN beberapa detik supaya tidak aktif karena tersenggol. Begitu aktif, " +
      "lokasi Anda dikirim dan atasan Anda langsung diberi tahu sesuai pengaturan perusahaan. Dalam " +
      "keadaan betul-betul darurat, hubungi juga polisi atau layanan darurat setempat — jangan hanya " +
      "mengandalkan aplikasi.",
  },
  {
    id: -9,
    question: "GPS atau lokasi saya tidak terdeteksi, apa yang harus dilakukan?",
    answer:
      "Aktifkan Lokasi di HP, pastikan izin lokasi untuk aplikasi ini sudah diberikan (pilih \"saat " +
      "aplikasi digunakan\" atau lebih), pilih mode akurasi tinggi, lalu tunggu beberapa detik di tempat " +
      "terbuka agar titik GPS mengunci. Di dalam gedung atau basement, GPS sering tidak akurat.",
  },
  {
    id: -10,
    question: "Kenapa notifikasi dari aplikasi tidak muncul?",
    answer:
      "Izinkan notifikasi untuk aplikasi ini di pengaturan HP, lalu matikan penghemat baterai atau " +
      "pembatasan latar belakang untuk aplikasi ini. Penghemat baterai adalah penyebab paling sering " +
      "notifikasi tertahan.",
  },
  {
    id: -11,
    question: "Saya ganti HP dan sekarang tidak bisa masuk, kenapa?",
    answer:
      "Secara bawaan satu akun hanya aktif di satu perangkat. Setelah ganti HP, Admin Perusahaan atau " +
      "Super Admin perlu melakukan reset perangkat untuk akun Anda. Hubungi admin Anda dan siapkan NIK " +
      "atau email terdaftar untuk verifikasi.",
  },
  {
    id: -12,
    question: "Saya lupa kata sandi atau akun terkunci, bagaimana?",
    answer:
      "Reset kata sandi dan pembukaan akun terkunci hanya dapat dilakukan Admin Perusahaan atau Super " +
      "Admin, demi keamanan. Hubungi admin perusahaan Anda dan siapkan NIK atau email terdaftar untuk " +
      "verifikasi. Saya tidak dapat mereset akses akun dari percakapan ini.",
  },
  {
    id: -13,
    question: "Kenapa aplikasi meminta PIN lagi padahal belum logout?",
    answer:
      "Bila kunci PIN diaktifkan admin, aplikasi meminta PIN kembali setelah diam beberapa menit. Ini " +
      "pengamanan supaya HP yang ditinggal di pos tidak bisa dipakai orang lain. Masukkan PIN Anda untuk " +
      "melanjutkan; bila PIN lupa, hubungi admin perusahaan.",
  },
  {
    id: -14,
    question: "Apa bedanya menu Chat dengan menu Bantuan / CS?",
    answer:
      "Chat dipakai untuk berkomunikasi dengan rekan kerja dan atasan di perusahaan Anda. Bantuan/CS " +
      "adalah tempat Anda bertanya kepada saya (asisten) dan, bila perlu, diteruskan ke petugas Customer " +
      "Service beserta nomor tiket.",
  },
  {
    id: -15,
    question: "Bagaimana cara berbicara dengan petugas CS manusia?",
    answer:
      "Tekan tombol \"Hubungkan ke petugas CS\" di layar Bantuan, atau cukup tulis \"bicara dengan CS\". " +
      "Percakapan Anda beserta nomor tiket akan diteruskan ke petugas. CS memiliki jam operasional; di " +
      "luar jam itu pesan Anda tetap tercatat dan dibalas pada jam kerja berikutnya.",
  },
];

/**
 * FAQ bawaan untuk layar bantuan di halaman LOGIN.
 *
 * Hanya pertanyaan seputar akun dan cara masuk. Diambil dari daftar di atas
 * agar jawabannya tidak bercabang menjadi dua versi yang bisa saling berbeda
 * ketika salah satu diperbarui.
 */
export const PENGETAHUAN_APK_PUBLIK: ItemPengetahuan[] = [
  ...PENGETAHUAN_APK.filter((k) => [-11, -12].includes(k.id)),
  {
    id: -101,
    question: "OTP atau kode verifikasi tidak masuk, bagaimana?",
    answer:
      "Pastikan nomor HP atau email yang dipakai sudah benar dan terdaftar, periksa koneksi internet, " +
      "tunggu sebentar, lalu minta kode ulang. Periksa juga folder spam bila kode dikirim lewat email. " +
      "Bila tetap tidak masuk, hubungi Admin Perusahaan Anda.",
  },
  {
    id: -102,
    question: "Saya sudah mendaftar tetapi belum bisa masuk, kenapa?",
    answer:
      "Akun petugas baru perlu diverifikasi dan disetujui Admin Perusahaan sebelum aktif. Bila Anda sudah " +
      "mendaftar, konfirmasikan ke Admin Perusahaan Anda agar akunnya diaktifkan.",
  },
  {
    id: -103,
    question: "Apa yang dipakai untuk login, NIK atau email?",
    answer:
      "Keduanya bisa: masukkan NIK atau email yang terdaftar, beserta kata sandi Anda. Pada perangkat " +
      "yang mendukung, tersedia juga masuk dengan sidik jari, dan masuk dengan OTP.",
  },
  {
    id: -104,
    question: "Aplikasi tidak bisa terhubung ke server saat login.",
    answer:
      "Periksa koneksi internet HP Anda, lalu coba lagi. Bila jaringan Anda baik tetapi tetap gagal, " +
      "kemungkinan server sedang tidak dapat dijangkau — laporkan ke Admin Perusahaan Anda.",
  },
  {
    id: -105,
    question: "Apa itu aplikasi Cakra Guard?",
    answer:
      "Cakra Guard adalah aplikasi patroli dan manajemen personel keamanan. Petugas memakainya untuk " +
      "absen, patroli dengan scan checkpoint, lapor insiden, dan tombol darurat SOS; pengawas dan admin " +
      "memakai dashboard untuk memantau lokasi, jadwal shift, payroll, dan laporan.",
  },
];
