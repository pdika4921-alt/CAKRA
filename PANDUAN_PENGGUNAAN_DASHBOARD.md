# Panduan Penggunaan Dashboard Aplikasi Patroli

Panduan ini menjelaskan alur lengkap mulai dari menyiapkan aplikasi, membuat/klaim akun, masuk ke dashboard, sampai penggunaan seluruh modul operasional.

> Berlaku untuk aplikasi yang dijalankan di `http://localhost:3001`, alamat LAN `http://192.168.0.110:3001`,
> atau alamat produksi yang sudah disiapkan. Panduan ini mengikuti kondisi kode dan data per 28 November 2026.
> Seluruh titik peta, absensi, SOS, insiden, checkpoint, dan chat memakai GPS asli perangkat; tidak ada koordinat contoh.

---

## Daftar isi

1. [Persiapan awal](#1-persiapan-awal)
2. [Membuat dan mengklaim akun](#2-membuat-dan-mengklaim-akun)
3. [Login dan navigasi dashboard](#3-login-dan-navigasi-dashboard)
4. [Ringkasan & Statistik](#4-ringkasan--statistik)
5. [Peta Live & SOS](#5-peta-live--sos)
6. [Absensi & Biometrik](#6-absensi--biometrik)
7. [Patroli & QR Checkpoint](#7-patroli--qr-checkpoint)
8. [Pelaporan Insiden](#8-pelaporan-insiden)
9. [Chat Operasional](#9-chat-operasional)
10. [Jadwal Shift & Roster](#10-jadwal-shift--roster)
11. [Payroll, PPh 21 & Kasbon](#11-payroll-pph-21--kasbon)
12. [Admin, Audit & Skema SQL](#12-admin-audit--skema-sql)
13. [Alur kerja harian per peran](#13-alur-kerja-harian-per-peran)
14. [Ekspor, cetak, dan filter](#14-ekspor-cetak-dan-filter)
15. [Pemecahan masalah](#15-pemecahan-masalah)
16. [Batasan yang perlu diketahui](#16-batasan-yang-perlu-diketahui)
17. [Lampiran: endpoint yang dipakai](#17-lampiran-endpoint-yang-dipakai)

---

## 1. Persiapan awal

### 1.1 Menjalankan aplikasi

```bash
npm install
npm run dev
```

Buka `http://localhost:3001`.

Jangan memakai port `3000` di mesin ini karena sudah dipakai aplikasi lain. Port dapat diubah lewat `PORT` di `.env`.

### 1.2 Isi konfigurasi penting

Salin `.env.example` menjadi `.env`, lalu isi:

| Variabel | Fungsi | Anjuran |
|---|---|---|
| `PORT` | Port HTTP aplikasi | `3001` |
| `SESSION_SECRET` | Kunci penandatanganan token sesi | **Wajib diisi**, minimal 16 karakter. Jika kosong, sesi hangus setiap server restart. |
| `ADMIN_BOOTSTRAP_PASSCODE` | Passcode pembuka akun Super Admin | Kosongkan jika ingin memakai form klaim password di halaman login. Jika diisi, form klaim dinonaktifkan dan passcode dipakai sebagai kata sandi login admin. |

### 1.3 Data awal yang tersedia

Saat database `data/patroli.db` pertama kali dibuat, aplikasi mengisi:

- 1 akun **Super Admin**: `admin@aplikasipatroli.id` (NIK `3174010001000001`, nama `Hendra Wijaya`).
- 1 perusahaan dan site Struktural tanpa koordinat (status **pending GPS**).
- Akun supervisor/guard/client contoh.
- Shift dan data non-lokasi contoh.

Semua akun seed **tidak memiliki password** sampai akun Super Admin diklaim atau akun dibuat ulang melalui registrasi/Admin.
Tidak ada seed attendance, posisi petugas, SOS, insiden, patroli, atau checkpoint berkoordinat.

### 1.4 Mencoba langsung di HP (APK Android)

1. Pastikan HP dan komputer/server berada di Wi-Fi yang sama (misalnya SSID `Jaklin`).
2. Pastikan server JSON berjalan dan IP LAN masih `192.168.0.110` (nilai `.env.android`).
   Cek dari HP: buka `http://192.168.0.110:3001/api/auth/bootstrap-status`.
3. Nyalakan layanan **Lokasi/GPS** di HP (mode akurasi tinggi).
4. Install `apk/app-debug.apk`, lalu buka aplikasi. Layar pertama adalah **login**.
5. Saat muncul permintaan izin lokasi Android, pilih **Izinkan selagi menggunakan aplikasi** (atau **Izinkan**). Izin ini dipakai WebView Capacitor untuk `navigator.geolocation`.
6. Masuk sebagai Super Admin/Admin, buka **Admin → Site & Geofence**, tekan **Tandai Titik GPS** pada site yang ingin dipakai. Berdiri di titik pusat area yang diinginkan.
7. Setelah titik site bertanda `device_gps`, petugas bisa check-in, memicu SOS, membagikan lokasi di chat, melaporkan insiden, dan memindai checkpoint dari lokasi nyata.

> Jika GPS gagal dibaca, coba di area terbuka, tunggu sampai sinyal satelit stabil, lalu tekan tombol **Ambil Ulang**.
> Alarm SOS berbunyi berulang sampai SOS direspon/ditutup, bukan saat banner ditutup.

---

## 2. Membuat dan mengklaim akun

### 2.1 Klaim Super Admin (hanya dilakukan sekali)

Lakukan ini hanya pada instalasi baru atau database yang belum memiliki password admin.

1. Buka `http://localhost:3001/login`.
2. Aplikasi memeriksa `GET /api/auth/bootstrap-status`.
3. Jika Super Admin belum diklaim, tab **Klaim Admin** otomatis aktif.
4. Isi:
   - **Email admin**: sudah terisi `admin@aplikasipatroli.id` dan tidak bisa diubah.
   - **Buat Kata Sandi Baru**: minimal 8 karakter.
   - **Ulangi Kata Sandi**: harus sama.
5. Klik **Klaim & Masuk**.
6. Aplikasi langsung menyimpan sesi dan membuka `/dashboard`.

Jika tab **Klaim Admin** tidak muncul, berarti password admin sudah dibuat. Lanjut ke [login](#3-login-dan-navigasi-dashboard).

**Jika `ADMIN_BOOTSTRAP_PASSCODE` diisi di `.env`:** lewatkan klaim. Login memakai email `admin@aplikasipatroli.id` dan passcode tersebut pada kolom kata sandi.

### 2.2 Registrasi mandiri petugas

Dipakai calon petugas/guard yang ingin bergabung.

1. Di `/login`, pilih tab **Daftar Petugas**.
2. Isi field berikut:

   | Field | Keterangan |
   |---|---|
   | Perusahaan | Wajib. Daftar diambil dari `GET /api/public/sites`. |
   | Site Penugasan | Wajib. Opsi mengikuti perusahaan yang dipilih. |
   | NIK | 16 digit (format UI). |
   | No. HP/WhatsApp | Opsional. |
   | Nama Lengkap | Wajib. |
   | Email | Wajib dan unik. |
   | Kata Sandi | Minimal 8 karakter. |
   | Persetujuan biometrik | **Wajib dicentang** (GPS + wajah, sesuai UU PDP). |

3. Klik **Daftar**.
4. Akun dibuat dengan role `guard` dan status **Menunggu Persetujuan**. Belum bisa login sebelum disetujui Admin.
5. Admin menyetujui akun di menu **Admin, Audit & Skema SQL → Pengguna & Device**.

### 2.3 Membuat akun dari dashboard (Admin)

1. Masuk sebagai `super_admin` atau `company_admin`.
2. Buka **Admin, Audit & Skema SQL → Pengguna & Device**.
3. Klik **Tambah Akun**.
4. Isi Nama, NIK, Email, Role, Site, dan Kata Sandi awal (minimal 8 karakter).
5. Role yang bisa dipilih: `guard`, `supervisor`, `company_admin`, `client`.
   - Role `super_admin` **tidak** bisa dibuat dari menu ini.
6. Klik **Simpan Akun**. Akun langsung berstatus disetujui.

### 2.4 Menyetujui atau menolak pendaftar

1. Buka **Admin, Audit & Skema SQL → Pengguna & Device**.
2. Cari baris dengan status **Menunggu Persetujuan**.
3. Klik **Setujui** atau ikon **X** untuk menolak.
4. Setelah disetujui, petugas bisa login dengan email/NIK dan kata sandinya.

### 2.5 Mengubah atau menghapus akun (Admin)

Tombol **Edit** dan **Hapus** tersedia di kolom **Aksi** pada tab **Pengguna & Device**, hanya untuk `super_admin` dan `company_admin`.

1. Klik **Edit** pada baris akun yang ingin diubah.
2. Dialog **Edit Pengguna** menampilkan data asli (NIK tidak dimasker di form), role, site, status persetujuan, PTKP, gaji pokok, dan status aktif.
3. Ubah field yang perlu diperbarui. Kolom **Kata Sandi Baru** opsional: kosongkan jika sandi tidak diubah; jika diisi, minimal 8 karakter.
4. Klik **Simpan Perubahan**. Perubahan role memengaruhi token pada login berikutnya, sehingga pengguna harus logout dan login ulang.

Aturan pengaman:

- Role `super_admin` **tidak bisa diubah atau dihapus** lewat menu ini (tombolnya tidak muncul dan server menolak).
- Akun sendiri **tidak bisa dihapus**; role dan status aktif akun sendiri juga tidak bisa diubah dari dialog.
- Role yang bisa dipilih di form hanya `guard`, `supervisor`, `company_admin`, dan `client`.
- Akun `company_admin` otomatis tidak memiliki site penugasan.
- **Hapus** meminta konfirmasi dan menghapus sesi, perangkat, absensi, cuti, patroli, posisi, roster/swap shift, insiden, SOS, chat, kasbon, dan slip gaji yang terkait. Aksi ini tercatat di Audit Log dan tidak bisa dibatalkan.

### 2.6 Device binding (1 akun : 1 perangkat)

- Saat login pertama kali, browser/HP petugas didaftarkan sebagai perangkat aktif. Fingerprint dibuat otomatis dari browser, sistem operasi, resolusi, CPU, timezone, dan bahasa.
- Untuk role `guard` dan `supervisor`, login dari perangkat lain **ditolak** sampai binding di-reset.
- Admin/Super Admin/Client tidak dikenakan pembatasan perangkat yang sama.
- Cara reset: **Admin, Audit & Skema SQL → Pengguna & Device → Reset Device** pada baris petugas bersangkutan. Setelah itu petugas login ulang agar perangkat baru terikat.

### 2.7 Matriks peran

| Peran | Yang bisa dilakukan |
|---|---|
| `super_admin` | Semua perusahaan/site, semua menu, administrasi penuh. |
| `company_admin` | Satu perusahaan: kelola pengguna, site, payroll, laporan, approval. |
| `supervisor` / Danru | Operasional: tangani SOS, koreksi absensi, approval izin/roster/kasbon tahap Danru, verifikasi chat, reset device. |
| `guard` | Check-in, patroli QR, lapor insiden, SOS, chat, lihat slip gaji sendiri. |
| `client` | Baca data. Tidak bisa check-in, SOS, patroli sync, lapor insiden, kasbon, atau payroll. |

---

## 3. Login dan navigasi dashboard

### 3.1 Login

1. Buka `http://localhost:3001/login`.
2. Pilih tab **Masuk**.
3. Isi **Email atau NIK** dan **Kata Sandi**.
   - Kolom email sudah terisi `admin@aplikasipatroli.id` sebagai contoh.
   - Tombol mata di kolom password menampilkan/menyembunyikan kata sandi.
4. Klik **Masuk**.
5. Jika berhasil, aplikasi membuka `/dashboard`.

Sesi berlaku **12 jam** dan disimpan di `sessionStorage`. Sesi hilang saat tab ditutup atau setelah 12 jam.

### 3.2 Kenali header dashboard

Elemen di header (atas kanan kiri):

| Elemen | Fungsi |
|---|---|
| Tombol menu (HP) / sidebar (desktop) | Berpindah ke modul sesuai peran yang login. Di HP, label disingkat (`Ringkasan`, `Peta & SOS`, `Absensi`, `Patroli`, `Insiden`, `Chat`, `Shift`, `Payroll`, `Pengaturan`) agar lebih mudah dibaca. |
| Pilih Perusahaan | Muncul jika akun memiliki lebih dari satu perusahaan. Hanya Super Admin yang bisa mengganti. Mengganti company mereset filter site ke “Semua Site”. |
| Filter Site | Memfilter data modul. Zona waktu otomatis mengikuti site yang dipilih. |
| Zona Waktu | `WIB`, `WITA`, atau `WIT`; dipakai pada timestamp dan slip. Disembunyikan di layar HP dan otomatis mengikuti site yang dipilih. |
| Tombol bulan/matahari | Mengganti tema gelap/terang. |
| indikator **Live WS** / **Reconnecting** | Status koneksi real-time. |
| **Picu SOS** | Memicu sinyal darurat dan langsung membuka Peta Live. Tersembunyi untuk `client`. |
| **Keluar Sesi** | Logout dan kembali ke `/login`. |

Jika ada SOS aktif, banner merah muncul di bawah header berisi level eskalasi, nama petugas, site, dan catatan. Klik **Tangani di Peta Live** untuk memproses.

### 3.3 Memilih company dan site

1. Pilih perusahaan di dropdown **Pilih Perusahaan** (khusus Super Admin).
2. Pilih site di dropdown **Filter Site**, atau biarkan **Semua Site** untuk melihat seluruh data dalam company.
3. Tunggu data dimuat ulang. KPI, peta, tabel, dan grafik mengikuti filter ini.

---

## 4. Ringkasan & Statistik

**Menu:** `Ringkasan & Statistik` · `/dashboard`

### Untuk apa

Menampilkan KPI operasional: personel online, kepatuhan patroli QR, insiden/SOS terbuka, saldo kasbon, tren 7 hari, distribusi status absensi dan insiden, serta aktivitas audit terbaru.

### Langkah penggunaan

1. Pilih company/site di header.
2. Lihat 4 kartu KPI di bagian atas.
3. Pada bagian **Distribusi Status Absensi & Insiden**:
   - Pilih toggle **Per Status** atau **Per Keparahan** untuk insiden.
   - Klik irisan donut atau legend untuk membuka detail terkait.
4. Lihat grafik tren kepatuhan dan kehadiran 7 hari terakhir.
5. Lihat snapshot **Aktivitas Audit Terbaru** di bawah.
6. Klik **Ekspor Excel/CSV** untuk mengunduh rekap tren.
7. Klik **Cetak PDF** untuk membuka dialog cetak browser.

### Catatan

- Periode default distribusi donut adalah 30 hari terakhir.
- Filter lanjutan dapat diberikan lewat URL, misalnya:
  `/dashboard?from=2026-11-01&to=2026-11-26&site_id=2&user_id=7`.
- Saat ini filter URL pada donut belum diterapkan halaman tujuan, dan penggantian company di header belum memengaruhi data donut. Lihat [batasan](#16-batasan-yang-perlu-diketahui).

---

## 5. Peta Live & SOS

**Menu:** `Peta Live & SOS` · `/dashboard/monitoring`

### Untuk apa

Memantau posisi petugas, geofence, checkpoint, jejak patroli, dan antrean SOS secara real-time.

### Langkah penggunaan

1. (Opsional) Pilih site di header. Peta fokus ke titik site hanya jika site sudah ditandai dari GPS; jika belum, gunakan tombol **Lokasi Saya**.
2. Klik **Lokasi Saya** untuk mengambil GPS perangkat. Peta langsung fokus ke posisi Anda, marker biru dan lingkaran akurasi ditampilkan, lalu posisi tersebut dikirim ke server.
3. Pilih basis peta:
   - **Jalan** — OpenStreetMap.
   - **Satelit** — Esri World Imagery.
4. Aktifkan layer yang dibutuhkan:
   - **Layer Geofence** — batas area site yang sudah bertitik GPS.
   - **Layer Checkpoint QR** — checkpoint yang dibuat dari GPS perangkat.
   - **Jejak Rute Patroli** — riwayat scan petugas dari GPS perangkat.
5. Geser slider playback untuk melihat jejak patroli dari titik awal sampai terakhir.
6. Klik marker petugas/insiden untuk melihat popup detail. Baterai yang tidak dikirim perangkat tampil sebagai `—`.
7. Untuk menguji alarm dari lokasi nyata, klik **Picu SOS di Lokasi Saya** (tidak tersedia untuk `client`). Aplikasi mengambil GPS lebih dulu, lalu mengirim SOS dengan koordinat tersebut.

### Menangani SOS

Status SOS berjalan berurutan:

1. **Terima SOS** → status `acknowledged`.
2. **Menuju Lokasi** → status `en_route`.
3. Isi kolom **Catatan penyelesaian...**. Jika kosong, sistem memakai catatan default “Situasi aman terkendali”.
4. Klik **Selesai** → status `resolved`.

Saat SOS muncul, banner merah disertai bunyi pendek berulang. Bunyi berhenti setelah SOS direspon lewat tombol **Respon SOS** di banner maupun tombol **Terima SOS / Menuju Lokasi / Selesai** di halaman ini. Menutup banner dengan `X` tidak menghentikan bunyi selama SOS masih `active`.

SOS yang sudah `resolved` tetap tampil di antrean sebagai riwayat, tetapi tidak lagi ditampilkan sebagai marker merah.

### Eskalasi otomatis

Watchdog server berjalan setiap 15 detik. Jika SOS masih `active` melewati batas `sos_escalation_minutes × level`, level otomatis naik 1 → 2 → 3 dan semua klien menerima pembaruan lewat WebSocket.

### Catatan

- Tombol status SOS hanya tersedia untuk `super_admin`, `company_admin`, dan `supervisor`.
- `guard` bisa memicu SOS tetapi tidak bisa mengubah statusnya.
- Data posisi, SOS, dan playback dibatasi server (maksimal 20 SOS dan 50 titik rute).
- SOS tanpa koordinat GPS perangkat ditolak server. Posisi petugas tidak memakai baterai palsu; baterai hanya diisi jika perangkat mengirimkannya.

---

## 6. Absensi GPS & Foto Wajah

**Menu:** `Absensi GPS & Foto Wajah` · `/dashboard/attendance`

### Untuk apa

Mencatat kehadiran dengan koordinat GPS dan foto wajah dari kamera perangkat, validasi radius site, mengoreksi log, dan mengelola pengajuan izin/sakit/cuti.

### Check-in dengan GPS dan foto wajah

1. Klik **Check-In GPS + Foto**.
2. Pilih site penugasan.
3. Dialog otomatis mengambil GPS perangkat. Tunggu sampai koordinat dan akurasi muncul; tombol **Ambil Ulang** tersedia jika sinyal kurang baik.
4. Klik **Ambil Foto**, lalu ambil foto wajah memakai kamera HP. Pratinjau foto muncul; tombol **Ambil Ulang** tersedia jika ingin mengganti.
5. Centang persetujuan pemrosesan koordinat GPS **dan** foto wajah sesuai UU PDP.
6. Klik **Kirim Check-In**. Tombol hanya aktif setelah GPS dan foto wajah tersedia.
7. Jika berhasil, baris baru muncul di tabel dengan sumber **GPS perangkat**, akurasi ± meter, dan tautan **Lihat** foto wajah. Jika gagal, pesan error merah muncul di dalam dialog.

Perilaku server yang perlu diketahui:

- Check-in tanpa `lat`/`lng` perangkat ditolak. Tidak ada fallback ke titik site atau koordinat contoh.
- Check-in tanpa foto wajah yang diunggah dari perangkat ditolak.
- Foto wajah dipakai sebagai bukti kehadiran; **tidak ada pencocokan biometrik atau skor liveness**.
- Check-in antara pukul 09.00–12.59 otomatis berstatus **Terlambat**.
- Jika lokasi berada di luar radius, check-in tetap dicatat dengan status `is_geofence_valid = 0` disertai peringatan jarak.
- Jika site belum ditandai dari GPS oleh admin, check-in tetap dicatat dengan peringatan agar titik site dilengkapi.
- NIK ditampilkan dalam bentuk termask.

### Mengoreksi log

1. (Role `super_admin`/`company_admin`/`supervisor`) Klik tombol **Koreksi** pada baris log.
2. Pilih status baru: `hadir`, `terlambat`, `izin`, `sakit`, `alpa`, atau `lembur`.
3. Isi alasan minimal 5 karakter.
4. Klik **Simpan Koreksi**. Nama korektor dan alasan tampil di baris tersebut.

### Mengajukan izin/cuti

1. Klik **Ajukan Izin / Cuti**.
2. Pilih jenis: `izin`, `sakit`, atau `cuti`.
3. Isi tanggal mulai dan tanggal selesai.
4. Isi alasan.
5. Klik **Kirim Pengajuan**.
6. Supervisor/Danru melihat antrean dan memilih **Setujui** atau **Tolak**.

Status yang tampil: **Menunggu Persetujuan**, **Disetujui (nama penyetuju)**, atau **Ditolak**.

### Catatan

- Tombol check-in dan pengajuan izin disembunyikan untuk `client`.
- Dialog memakai tanggal contoh; ubah manual ke tanggal yang sebenarnya.
- Tabel menampilkan maksimal 100 log terbaru dari server.

---

## 7. Patroli & QR Checkpoint

**Menu:** `Patroli & QR Checkpoint` · `/dashboard/patrols`

### Untuk apa

Mengelola checkpoint QR, mencetak plakat QR, mencatat pemindaian dari GPS perangkat, dan menyinkronkan antrean offline.

### Menambah checkpoint

1. Pastikan site di header sudah benar.
2. Klik **Tambah Checkpoint**.
3. Isi Site, Kode Checkpoint, Radius (meter), dan Nama Lokasi.
4. Dialog otomatis mengambil koordinat GPS perangkat sebagai titik checkpoint.
5. Klik **Generate QR & Simpan**.
6. Server otomatis membuat `qr_secret` dengan format `QRSEC-<KODE>-<hex>`.

### Mencetak QR

1. Klik **Cetak QR PDF**.
2. Periksa pratinjau lembar cetak yang berisi QR, kode, lokasi, dan secret.
3. Klik **Cetak / Simpan PDF**, lalu pilih “Simpan sebagai PDF” di dialog browser.

### Sinkronisasi scan offline

1. Klik **+ Tambah Scan Lokasi**. Aplikasi mengambil GPS perangkat, lalu menyimpan antrean lokal berisi koordinat tersebut.
2. Ulangi untuk beberapa checkpoint sesuai kebutuhan.
3. Klik **Sinkronkan Sekarang**.
4. Server memproses setiap antrean memakai `idempotency_key`, sehingga scan yang sama tidak tercatat dua kali.
5. Status yang mungkin: **Tepat Waktu**, **Terlambat**, **Luar Radius**, atau **GPS Tidak Valid**.

### Catatan

- Tambah Checkpoint hanya tersedia untuk `super_admin`, `company_admin`, dan `supervisor`.
- Blok antrean offline disembunyikan untuk `client`. Checkpoint tanpa titik GPS ditolak saat sinkronisasi.
- Tabel log menampilkan maksimal 100 scan terbaru.
- QR tetap ber-background putih agar terbaca dalam tema gelap.

---

## 8. Pelaporan Insiden

**Menu:** `Pelaporan Insiden` · `/dashboard/incidents`

### Untuk apa

Membuat laporan insiden lapangan dengan kronologi, foto bukti, komentar tindak lanjut, dan perubahan status.

### Membuat laporan

1. Klik **Laporkan Insiden** (tidak tersedia untuk `client`).
2. Isi:
   - **Judul** (wajib).
   - **Site**.
   - **Kategori**: pencurian, kerusakan, gangguan, atau lainnya — mengikuti opsi di form.
   - **Keparahan**: `low`, `medium`, `high`, `critical`.
   - **Kronologi** (wajib).
   - **Saksi** (opsional).
3. Dialog otomatis mengambil GPS perangkat sebagai **Titik Kejadian**; tombol **Ambil Lokasi** tersedia untuk mengulang.
4. Klik **Pilih Foto (maks. 4 berkas)** untuk mengunggah bukti (JPG/PNG/WEBP, maksimal 5 MB per file). Foto diunggah lebih dulu ke `/api/uploads`.
5. Klik **Kirim Laporan**. Status awal adalah `dilaporkan`. Tombol dinonaktifkan sampai koordinat tersedia.

### Menindaklanjuti

1. Gunakan tab filter: **Semua**, `dilaporkan`, `diproses`, `selesai`, atau `ditutup`.
2. Buka kartu insiden untuk melihat kronologi, foto, komentar, dan saksi.
3. Role `super_admin`/`company_admin`/`supervisor` dapat mengubah status lewat dropdown status.
4. Semua role non-`client` dapat menambah komentar tindak lanjut lewat kolom **Tulis komentar...** dan tombol **Kirim**.

### Ekspor

Klik **Ekspor CSV** untuk mengunduh `laporan-insiden.csv`. Kolom yang diekspor mengikuti filter status aktif: ID, Judul, Kategori, Keparahan, Status, Site, Pelapor, dan Waktu.

---

## 9. Chat Operasional

**Menu:** `Chat Operasional` · `/dashboard/chat`

### Untuk apa

Koordinasi tim lewat ruang chat per site/shift, berbagi titik lokasi, dan moderasi pesan.

### Langkah penggunaan

1. Pilih ruang/chat di panel kiri. Pesan ruang tersebut dimuat otomatis.
2. Ketik pesan pada kolom bawah lalu klik **Kirim** atau tekan Enter.
3. Klik tombol **pin/Maps** (`Bagikan lokasi GPS perangkat`) untuk mengirim pesan lokasi siaga memakai koordinat GPS perangkat.
4. Saat ada pesan baru lewat WebSocket, chat ruang aktif dimuat ulang otomatis dan daftar ruang diperbarui.
5. Role `super_admin`/`company_admin`/`supervisor`: klik ikon perisai pada pesan untuk memoderasi. Isi pesan akan diganti menjadi `[Pesan dimoderasi oleh Supervisor sesuai kebijakan]`.

### Catatan

- Ikon centang ganda pada bubble pesan hanya dekoratif; belum ada status “dibaca”.
- Pesan tidak dibatasi halaman; semua pesan dalam ruang diambil sekaligus.

---

## 10. Jadwal Shift & Roster

**Menu:** `Jadwal Shift & Roster` · `/dashboard/shifts`

### Untuk apa

Menyusun jadwal shift, mendeteksi konflik, dan mengelola persetujuan tukar shift.

### Menambah roster

1. Klik **Tambah Roster** (role `super_admin`/`company_admin`/`supervisor`).
2. Pilih Site, Personel, Shift, dan Tanggal.
3. Klik **Simpan Jadwal**.
4. Jika personel sudah punya jadwal di tanggal yang sama, server menolak dengan error 409.
5. Jika personel sudah mencapai 6 shift dalam seminggu (batas 48 jam), server menolak dengan error 422.

### Mengajukan dan menyetujui tukar shift

1. Petugas klik **Ajukan Tukar Shift**.
2. Pilih jadwal yang ditukar, personel pengganti, dan alasan.
3. Klik **Ajukan**.
4. Supervisor/Danru melihat antrean dan memilih **Setujui** atau **Tolak**.
5. Jika disetujui, roster otomatis dipindahkan ke personel pengganti dan dicatat di audit log.

### Catatan

- Personel yang bisa dipilih hanya `guard`/`supervisor` yang sudah disetujui.
- Shift malam ditampilkan dengan aksen amber.
- Tanggal default di dialog masih nilai contoh; selalu ubah manual.

---

## 11. Payroll, PPh 21 & Kasbon

**Menu:** `Payroll, PPh 21 & Kasbon` · `/dashboard/payroll`

### Untuk apa

Menghitung gaji dengan BPJS dan PPh 21 TER (PMK 168/2023), mengelola periode, mencetak slip, dan mengelola kasbon.

### Alur payroll bulanan (Admin HR / Super Admin)

1. Pilih bulan pada kolom periode bertipe `month`.
2. Klik **Hitung Payroll**.
   - Server membuat periode `draft` jika belum ada.
   - Slip lama dihapus dan dihitung ulang untuk semua pegawai yang disetujui.
   - Periode yang sudah `locked` tidak bisa dihitung ulang.
3. Periksa tabel rekap gaji.
4. Klik **Ekspor Rekap Bank (CSV)** untuk mengunduh rekap 11 kolom (termasuk BPJS, PPh TER, cicilan kasbon, dan take home pay).
5. Klik **Slip PDF** pada baris pegawai, lalu **Cetak Slip PDF** untuk menyimpan/mencetak.
6. Setelah data divalidasi, klik **Kunci Periode**.
   - Saldo kasbon berkurang permanen.
   - Kasbon yang lunas berstatus `settled`.

### Alur kasbon

1. Petugas klik **Ajukan Kasbon**.
2. Isi nominal (maksimal Rp 10.000.000), tenor (1/2/3/6 bulan), dan keperluan.
3. Supervisor/Danru klik **Verifikasi Danru**.
4. Admin HR klik **Setujui Final** atau **Tolak**. Supervisor tidak bisa menyetujui final.

### Tarif TER & BPJS

1. Admin HR klik **Tabel Tarif TER & BPJS**.
2. Tabel BPJS bersifat read-only.
3. Ubah nilai tarif TER pada kolom angka. Perubahan tersimpan otomatis saat kolom kehilangan fokus.

### Catatan penting

- Role: hanya `super_admin`/`company_admin` yang bisa menghitung, mengunci, mengatur tarif, dan menyetujui kasbon final. `supervisor` hanya verifikasi Danru.
- `client` tidak bisa mengakses payroll. `guard` hanya melihat slip dan kasbon miliknya sendiri.
- Angka BPJS/PPh perlu divalidasi HR/ahli pajak sebelum dipakai produksi (ada banner disclaimer di halaman).
- Periode yang dipilih di kolom `month` belum sinkron dengan tabel rekap; tabel selalu memakai periode terbaru dari response.

---

## 12. Admin, Audit & Skema SQL

**Menu:** `Admin, Audit & Skema SQL` · `/dashboard/settings`

### Tab yang tersedia

| Tab | Isi |
|---|---|
| **Pengguna & Device** | Daftar akun, status persetujuan, device binding, tombol Tambah Akun, Edit, Hapus, Setujui/Tolak, dan Reset Device. |
| **Site & Geofence** | Daftar site, alamat, zona waktu, radius geofence, status titik GPS, tombol Tambah Site dan Tandai/Perbarui Titik GPS. |
| **Audit Log** | Jejak aksi sensitif dengan timestamp sesuai zona waktu header. |
| **Skema PostgreSQL/PostGIS** | Spesifikasi DDL dan daftar endpoint REST, plus tombol unduh `.sql`. |

### Menambah site

1. Buka tab **Site & Geofence**.
2. Klik **Tambah Site**.
3. Isi Kode, Nama, Alamat, Zona Waktu (`WIB`/`WITA`/`WIT`), dan Radius Geofence.
4. Berdiri di titik pusat site, lalu tunggu dialog mengambil GPS perangkat (**Ambil Ulang** bila perlu).
5. Klik **Simpan Site**. Daftar site di header otomatis diperbarui dan langsung berstatus `device_gps`.

Untuk site lama yang masih bertanda **Titik belum ditandai dari GPS**, klik **Tandai Titik GPS** pada kartu site tersebut. Tombol akan berubah menjadi **Perbarui Titik GPS** setelah titik tersimpan. Titik site yang belum di-GPS tidak ditampilkan sebagai layer geofence di peta, dan check-in tetap dicatat dengan peringatan.

### Mengunduh skema SQL

1. Buka tab **Skema PostgreSQL/PostGIS**.
2. Periksa daftar tabel dan endpoint.
3. Klik **Unduh File .SQL** untuk menyimpan `aplikasi_patroli_postgres_postgis.sql`.

### Catatan hak akses

- Buat akun, setujui akun, dan tambah site hanya tersedia untuk `super_admin`/`company_admin` di server.
- Supervisor masih melihat tombol-tombol tersebut di UI, tetapi permintaan akan ditolak dengan error 403.
- Audit log dibatasi 50 entri terbaru dari server.

---

## 13. Alur kerja harian per peran

### Guard / Petugas

1. Login di perangkat yang sudah terikat.
2. Pastikan GPS HP aktif dan izin lokasi diberikan, lalu buka **Absensi & Biometrik** → **Check-In GPS**.
3. Buka **Patroli & QR Checkpoint** → pindai/scan checkpoint sesuai jadwal; jika offline, tambah **Scan Lokasi** lalu sinkronkan.
4. Jika melihat kondisi tidak aman, tekan **Picu SOS** di header.
5. Jika ada kejadian, buka **Pelaporan Insiden** → **Laporkan Insiden**.
6. Buka **Chat Operasional** untuk koordinasi dengan Danru.
7. Buka **Payroll** untuk melihat slip dan mengajukan kasbon bila perlu.

### Supervisor / Danru

1. Cek banner SOS dan status **Live WS**.
2. Buka **Peta Live & SOS** → Terima SOS → Menuju Lokasi → catatan → Selesai.
3. Buka **Absensi** → koreksi log dan setujui/tolak izin.
4. Buka **Insiden** → ubah status dan beri komentar tindak lanjut.
5. Buka **Shift** → tambah roster dan setujui/tolak tukar shift.
6. Buka **Payroll** → verifikasi Danru kasbon.
7. Buka **Chat** → moderasi pesan bila perlu.
8. Buka **Settings → Pengguna & Device** → reset device petugas bila ada penggantian HP.

### Admin HR / Company Admin

1. Cek **Ringkasan** untuk KPI harian.
2. Buka **Settings** → setujui pendaftar, tambah akun/site, reset device.
3. Buka **Payroll** pada akhir bulan → Hitung Payroll → cek rekap → ekspor bank → cetak slip → Kunci Periode.
4. Setujui kasbon final.
5. Ekspor CSV dan arsipkan sesuai kebutuhan.

### Super Admin

1. Semua alur Company Admin, ditambah kemampuan berpindah company lewat header.
2. Pastikan `.env` memiliki `SESSION_SECRET` agar sesi tidak hangus saat restart.
3. Kelola seluruh tenant, audit log, dan skema migrasi.

### Client

1. Login dan melihat data melalui Ringkasan, Peta, Absensi, Patroli, Insiden, Chat, dan Shift.
2. Tidak dapat melakukan aksi tulis. Jika tombol aksi tidak muncul, itu sesuai hak akses.

---

## 14. Ekspor, cetak, dan filter

| Kebutuhan | Cara |
|---|---|
| Rekap tren operasional | **Ringkasan → Ekspor Excel/CSV** (`rekap-operasional-YYYY-MM-DD.csv`). |
| Arsip insiden | **Pelaporan Insiden → Ekspor CSV** (`laporan-insiden.csv`), mengikuti tab filter aktif. |
| Rekap bank payroll | **Payroll → Ekspor Rekap Bank (CSV)**. |
| Plakat QR | **Patroli → Cetak QR PDF → Cetak / Simpan PDF**. |
| Slip gaji | **Payroll → Slip PDF → Cetak Slip PDF**. |
| Rekap Ringkasan sebagai PDF | **Ringkasan → Cetak PDF** lalu pilih “Simpan sebagai PDF”. |
| Skema migrasi | **Settings → Skema PostgreSQL/PostGIS → Unduh File .SQL**. |

Catatan cetak: sidebar, header, dan banner SOS bertanda `no-print`, sehingga tidak ikut tercetak. Tidak ada library PDF/Excel khusus; semua PDF berasal dari dialog cetak browser.

Tidak tersedia pagination di UI. Server membatasi data, antara lain: SOS 20, playback rute 50, log absensi 100, log patroli 100, audit Ringkasan 6, dan audit Admin 50.

---

## 15. Pemecahan masalah

| Gejala | Penyebab & solusi |
|---|---|
| Tab **Klaim Admin** tidak muncul | Admin sudah diklaim, atau `ADMIN_BOOTSTRAP_PASSCODE` diset. Lanjut login biasa. |
| Login ditolak dengan pesan perangkat ditolak | Akun `guard`/`supervisor` terikat perangkat lain. Minta Admin melakukan **Reset Device**, lalu login ulang di perangkat baru. |
| Sesi tiba-tiba logout saat server restart | `SESSION_SECRET` kosong di `.env`, sehingga kunci dibuat acak setiap start. Isi dengan nilai tetap minimal 16 karakter. |
| Lupa kata sandi | Belum ada tombol “Lupa Password” di UI. Jika masih bisa login, gunakan endpoint `POST /api/auth/change-password`. Jika tidak, minta pengelola mengatur ulang lewat backend/database. |
| Data kosong setelah ganti site | Pastikan site yang dipilih memiliki data. Beberapa modul tidak mengirim filter site ke server. |
| Klik irisan donut filter tidak terpasang di halaman tujuan | Batasan implementasi saat ini; gunakan filter manual di halaman Absensi/Insiden. |
| Tabel payroll tidak berubah setelah pilih bulan lain | Tabel memakai periode terbaru dari server. Perbaikan perlu di backend/UI. |
| Tombol admin muncul tetapi aksi gagal 403 | Supervisor melihat tombol admin-only di Settings. Hubungi Super Admin/Company Admin untuk melakukan aksi tersebut. |
| Peta tidak menampilkan satelit | Koneksi ke layer Esri terhambat. Coba basis peta **Jalan**. |
| Notifikasi insiden/chat tidak muncul sebagai toast | Aplikasi memakai banner SOS global disertai bunyi alarm berulang; insiden dan chat hanya memicu pembaruan data. Tetap buka modul terkait. |

---

## 16. Batasan yang perlu diketahui

Bagian ini penting agar hasil yang dilihat tidak disalahartikan sebagai data produksi.

1. **Alur lokasi sudah memakai GPS perangkat, bukan simulasi.**
   - Check-in, SOS, chat, insiden, checkpoint, dan scan offline mengirim `lat`/`lng` perangkat; server menolak jika kosong.
   - Titik site lama harus ditandai dari GPS lewat menu **Admin → Site & Geofence** sebelum dipakai sebagai geofence.
   - Akurasi GPS ikut disimpan saat tersedia; baterai petugas hanya ditampilkan bila perangkat benar-benar mengirim.
2. **Default tanggal/site masih hard-coded** pada beberapa dialog non-lokasi (misalnya `2026-11-26`, `2026-11-27`, site `"1"`). Selalu ubah manual.
3. **Filter donut belum sepenuhnya tersambung**: `companyId` tidak ikut dikirim ke endpoint distribusi, dan URL filter dari donut belum dibaca halaman Absensi/Insiden.
4. **Menu sudah mengikuti peran yang login**, baik di sidebar desktop maupun drawer/header APK:
   - **Petugas / Satpam:** Ringkasan, Peta & SOS, Absensi, Patroli, Insiden, Chat, Payroll.
   - **Supervisor / Danru:** menu Petugas ditambah Shift dan Pengaturan (Pengguna & Device, reset device).
   - **Admin Perusahaan / Super Admin:** semua menu, termasuk Pengaturan, audit, dan skema SQL.
   - **Klien:** Ringkasan, Peta & SOS, Absensi, Patroli, Insiden, Chat, Shift; tanpa Payroll dan Pengaturan.
   - Tombol aksi yang tidak diizinkan tetap ditolak server dengan `403`.
5. **UI Settings masih menampilkan tombol Reset Device untuk semua peran**, padahal server hanya mengizinkan `super_admin`, `company_admin`, dan `supervisor`. Tombol Tambah/Edit/Hapus/Setujui hanya muncul untuk Admin.
6. **Payroll periode belum sinkron** antara input bulan dan tabel rekap.
7. **Tidak ada pagination, toast, atau notifikasi browser**; banner SOS global disertai bunyi alarm yang berhenti setelah SOS direspon (`acknowledged`, `en_route`, atau `resolved`).
8. **Validasi NIK longgar di server** meskipun UI meminta 16 digit.
9. **Moderasi chat belum difilter berdasarkan company** di server.
10. Angka BPJS/PPh 21 pada payroll wajib divalidasi HR/ahli pajak sebelum dipakai produksi.

---

## 17. Lampiran: endpoint yang dipakai

Endpoint diawali base URL aplikasi. Semua endpoint kecuali yang bertanda *publik* memerlukan header `Authorization: Bearer <token>`.

| Modul | Method & endpoint |
|---|---|
| Bootstrap login | `GET /api/auth/bootstrap-status` *(publik)* |
| Klaim admin | `POST /api/auth/claim-admin` |
| Login | `POST /api/auth/login` |
| Registrasi petugas | `POST /api/auth/register` *(publik)* |
| Profil & scope | `GET /api/auth/me` |
| Logout | `POST /api/auth/logout` |
| Ringkasan | `GET /api/dashboard/overview`, `GET /api/dashboard/attendance-distribution`, `GET /api/dashboard/incident-distribution` |
| Monitoring & SOS | `GET /api/monitoring/live`, `POST /api/monitoring/position`, `POST /api/sos/trigger`, `PATCH /api/sos/:id/status`, `WS /ws?token=...` |
| Absensi | `GET /api/attendance`, `POST /api/attendance/check-in`, `POST /api/attendance/:id/correct`, `POST /api/leaves`, `PATCH /api/leaves/:id` |
| Patroli | `GET /api/patrols`, `POST /api/checkpoints`, `POST /api/patrols/sync` |
| Insiden | `GET /api/incidents`, `POST /api/uploads`, `POST /api/incidents`, `PATCH /api/incidents/:id`, `POST /api/incidents/:id/comments` |
| Chat | `GET /api/chat/rooms`, `GET /api/chat/rooms/:id/messages`, `POST /api/chat/rooms/:id/messages`, `PATCH /api/chat/messages/:id/moderate` |
| Shift | `GET /api/shifts`, `POST /api/shifts/rosters`, `POST /api/shifts/swaps`, `PATCH /api/shifts/swaps/:id` |
| Payroll | `GET /api/payroll`, `POST /api/payroll/process`, `POST /api/payroll/periods/:id/lock`, `POST /api/kasbon`, `PATCH /api/kasbon/:id`, `PUT /api/payroll/ter/:id` |
| Admin | `GET /api/admin/overview`, `POST /api/admin/users`, `PATCH /api/admin/users/:id`, `DELETE /api/admin/users/:id`, `PATCH /api/admin/users/:id/approve`, `POST /api/admin/users/:id/reset-device`, `POST /api/admin/sites`, `PATCH /api/admin/sites/:id/location` |
| Skema migrasi | `GET /api/architecture/postgres-schema` |

---

**Tips terakhir:** mulai dari akun Super Admin, buat site dari GPS perangkat di menu **Admin → Site & Geofence** (atau tandai titik site lama), lalu buat akun operasional. Setelah itu petugas bisa login di APK dan menjalankan alur harian memakai GPS asli. Nyalakan GPS dan izinkan lokasi Android sebelum mencoba absen, SOS, atau fitur peta.
