# Aplikasi Patroli — Enterprise Security Operations & Guard Management Platform

Platform manajemen operasional satuan pengamanan terpadu berbasis multi-tenant (perusahaan & site) yang menggabungkan halaman publik, portal login dengan verifikasi perangkat, serta Command Center real-time untuk monitoring patroli QR/GPS, absensi biometrik, pelaporan insiden, alarm SOS, chat tim, roster shift, dan penggajian (BPJS & PPh 21 TER) beserta ekspor skema PostgreSQL/PostGIS.

> [!NOTE] Catatan terbaru: beranda publik telah didesain ulang dengan palet kertas hangat, tipografi Bricolage/Source Sans, denah vektor datar, dan tab dashboard terang. Bagian yang masih menyebut `InkOrbitFeatures`, folder 3D, atau palet emerald di bawah ini adalah catatan rencana lama dan bukan implementasi beranda saat ini.

---

## User Review & Critical Decisions

> [!IMPORTANT] Seluruh keputusan inti berikut telah dikonfirmasi pada tahap klarifikasi dan menjadi landasan desain sistem.

- **Lingkup Implementasi (Dikonfirmasi)**: Membangun **Web App React + Express live lengkap** yang berjalan penuh secara interaktif (Landing Page, Login, dan seluruh modul Command Center) dengan dukungan API real-time dan persistensi server.
- **Komponen `InkOrbitFeatures` (Dikonfirmasi)**: Dibangun ulang sepenuhnya sesuai spesifikasi teknis Lampiran A & B (dependensi React murni, SVG inline tanpa aset eksternal, container queries responsif `@container`, variabel CSS terisolasi `.ib-root`, animasi `IntersectionObserver` & `prefers-reduced-motion`, serta copy Bahasa Indonesia).
- **Arah Visual & Tema (Dikonfirmasi)**: **Dark Command Center** dengan kanvas slate gelap taktis, aksen **Emerald** (status normal/patuh) dan **Amber** (peringatan/eskalasi), serta dukungan sinkronisasi tema Light/Dark/Auto.
- **Backend & Skema Database (Dikonfirmasi)**: **Backend Express lokal** dengan penyimpanan persisten (SQLite) dan WebSocket terpadu pada port 3000, dilengkapi generator & pengekspor skema **PostgreSQL + PostGIS** siap produksi (DDL, index B-tree/GiST, partisi tracking, dan kontrak API Laravel/Flutter).

---

## 1. Overview & Core Concept

- **Apa yang Dibangun**: Sistem komando pengamanan *end-to-end* untuk perusahaan jasa pengamanan (BUJP) dan pengelola gedung/kawasan industri di Indonesia.
- **Target Pengguna & Peran (RBAC Multi-Tenant)**:
  - **Super Admin**: Pengelola platform lintas tenant/perusahaan.
  - **Admin Perusahaan (HRD & Operasional)**: Kelola petugas, site/geofence, jadwal shift, komponen payroll, PPh 21 TER, dan kasbon.
  - **Supervisor / Danru**: Pantau peta live, verifikasi absensi/patroli, tangani eskalasi SOS, setujui izin dan tukar shift.
  - **Petugas / Satpam**: Akses ringkasan jadwal, tugas patroli, pengajuan izin/kasbon, dan chat operasional (dengan *device binding* 1 akun = 1 perangkat).
  - **Klien (Read-Only)**: Akses laporan kepatuhan patroli dan insiden khusus pada site miliknya.
- **Nilai Utama**: Menggantikan buku mutasi dan laporan kertas dengan verifikasi QR + GPS geofence, deteksi anomali absensi, respons SOS terukur secara real-time, serta kalkulasi payroll & kasbon otomatis yang teraudit.

---

## 2. User Experience & Visual Design

### Alur Pengguna Utama
1. **Landing Page Publik (`/`)**: Pengunjung melihat proposisi nilai utama dengan visual Command Center, berinteraksi dengan section Fitur `InkOrbitFeatures` (*Patroli Cerdas Tanpa Kertas*, *Monitoring Real-Time*, *Laporan Otomatis*, *Terhubung Penuh: QR/GPS/Chat/SOS*, dan *Prediksi Kepatuhan Patroli*), meninjau metrik dampak terukur, lalu menuju Login.
2. **Portal Autentikasi & Device Binding (`/login`)**: Layout dua kolom dengan form login (NIK/Email + Password, opsi registrasi mandiri yang menunggu persetujuan admin, serta klaim akun Admin awal) di satu sisi, dan panel visual `InkOrbitFeatures` bertema gelap di sisi lainnya. Sistem mencatat identitas perangkat pada sesi login.
3. **Command Center Workspace (`/dashboard/*`)**:
   - *Top Bar & Tenant Context*: Breadcrumb kontekstual, pemilih Perusahaan/Site, zona waktu operasional (**WIB / WITA / WIT**), toggle tema Light/Dark, serta indikator koneksi WebSocket aktif dan tombol darurat SOS cepat.
   - *Peta Monitoring & SOS Live*: Peta interaktif menampilkan posisi petugas (baterai, status online/offline, aktivitas terakhir), batas radius geofence site, pin checkpoint QR, pin insiden, playback rute historis, serta panel eskalasi SOS berhitung mundur.
   - *Operasional Harian*: Modul terdedikasi untuk Absensi (selfie/liveness/anti-fake-GPS audit), Patroli QR (generator QR cetak PDF, jadwal rute, antrean sinkronisasi offline/idempotency), Insiden (upload multi-foto, timeline status), Shift & Roster (deteksi bentrok jam kerja & tukar shift), serta Chat 1-1 & Grup.
   - *Payroll, BPJS, PPh 21 TER & Kasbon*: Perhitungan gaji otomatis per periode, konfigurasi tarif TER (PMK terbaru) & PTKP dalam tabel terpisah, potongan cicilan kasbon, penguncian periode (*lock*), cetak slip gaji PDF, serta catatan wajib validasi ahli pajak/BPJS sebelum produksi.
   - *Administrasi & Ekspor Arsitektur*: Manajemen peran RBAC, reset device binding, audit log aktivitas sensitif, serta penampil & pengunduh skema SQL PostgreSQL/PostGIS lengkap.

### Identitas Visual & Tata Letak
- **Arah Estetika (diperbarui)**: Perusahaan jasa keamanan yang tegas, hangat, dan tepercaya—tanpa neon, glow, grid dekoratif, maupun kartu 3D.
- **Palet Warna**:
  - *Kertas hangat*: `#F4EFE6` sebagai latar dan `#FBF8F2` sebagai permukaan kartu.
  - *Teks dan garis jelas*: `#1F2430` untuk teks utama dengan border 1px solid, tanpa hairline transparan.
  - *Warna fungsi*: biru laut tua `#1F3A5F` untuk merek, kuning rompi `#F2B632` untuk penanda petugas, `#D9532C` khusus SOS/peringatan, dan `#2F7D5B` khusus status selesai/aman.
- **Tipografi & Hierarki**:
  - *Judul*: `Bricolage Grotesque` bobot 600–700 dengan `line-height: 1.1` dan maksimal dua baris pada hero.
  - *Isi dan data*: `Source Sans 3` bobot 400–600, minimal 14px untuk teks fungsional, dengan `tabular-nums` pada angka.
- **Aturan Komponen & Responsivitas**:
  - Struktur standar komponen UI (`shadcn/ui`) menggunakan alias `@/*` dan CSS variables di stylesheet global dengan `@custom-variant dark` agar pergantian mode terang/gelap sinkron sempurna dengan `InkOrbitFeatures`.
  - Navigasi atas pada Landing Page mematuhi kontrak 3 zona (Wordmark tunggal — 4 link ringkas satu baris — 1 tombol CTA utama).
  - Seluruh daftar metadata menggunakan teks bersih dengan pemisah `·` tanpa *pill badge* dekoratif yang berlebihan.

---

## 3. Key Product Decisions & Trade-Offs

- **Pemisahan `InkOrbitFeatures` dengan Scope CSS Terisolasi**:
  - *Pilihan*: Memasang komponen dengan variabel `--ib-*` di bawah `.ib-root` dan `@container` query tanpa ketergantungan library luar selain React.
  - *Alasan*: Menjamin perilaku responsif identik baik saat diletakkan penuh pada section Fitur di Landing Page maupun di kolom visual yang lebih sempit pada halaman Login, tanpa berbenturan dengan utilitas Tailwind v4.
- **Real-Time WebSocket Terintegrasi pada Server HTTP Utama**:
  - *Pilihan*: Menggunakan WebSocket (`ws`) yang menempel langsung pada server HTTP Express di port 3000 untuk sinyal SOS, pembaruan posisi peta, dan chat.
  - *Alasan*: Memberikan pembaruan instan lintas tab/perangkat secara nyata (bukan simulasi timer), dengan mekanisme *auto-reconnect* dan sinkronisasi status awal saat terhubung.
- **Konfigurasi Tarif Pajak (PPh 21 TER) & BPJS Berbasis Tabel Data**:
  - *Pilihan*: Menyimpan matriks tarif TER kategori A/B/C, PTKP, dan plafon upah BPJS sebagai entitas konfigurasi yang dapat disunting di database, bukan konstanta *hardcoded*.
  - *Alasan*: Memudahkan penyesuaian apabila regulasi PMK atau batas upah BPJS berubah tanpa perlu mengubah kode aplikasi.
- **Persistensi Express Lokal + Ekspor Skema PostgreSQL/PostGIS**:
  - *Pilihan*: Menggunakan database SQLite lokal pada server Express untuk menjalankan aplikasi live secara instan di workspace, disertai skrip DDL PostgreSQL/PostGIS (beserta index GiST spasial dan partisi tabel lokasi) yang dapat dilihat dan diunduh langsung dari menu Administrasi.
  - *Alasan*: Aplikasi langsung dapat diuji penuh tanpa bergantung pada server PostgreSQL eksternal, namun seluruh struktur tabel, relasi, dan tipe geografis produksi tetap tersedia presisi.

---

## 4. Technical Architecture & Data Strategy

### Diagram Arsitektur & Alur Sistem

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        KLIEN WEB (React + Vite + Tailwind)                  │
│  ┌──────────────┐  ┌────────────────┐  ┌─────────────────────────────────┐  │
│  │ Landing (/)  │  │ Login (/login) │  │ Command Center (/dashboard/*)   │  │
│  │ InkOrbitFeat │  │ Device Binding │  │ Peta Leaflet · Patroli · SOS    │  │
│  │              │  │                │  │ Absensi · Shift · Chat · Payroll│  │
│  └──────┬───────┘  └───────┬────────┘  └────────────────┬────────────────┘  │
└─────────┼──────────────────┼────────────────────────────┼───────────────────┘
          │ HTTP REST (/api/*) & WebSocket (/ws)          │
┌─────────▼──────────────────▼────────────────────────────▼───────────────────┐
│                 EXPRESS API & REAL-TIME SERVER (Port 3000)                  │
│  ┌──────────────────────┐  ┌─────────────────────┐  ┌────────────────────┐  │
│  │ Auth, RBAC & Tenant  │  │ Business Modules    │  │ WebSocket Hub      │  │
│  │ Middleware (Bearer,  │  │ Patroli, Absensi,   │  │ Broadcast SOS,     │  │
│  │ scrypt, Device Bind) │  │ Insiden, Payroll TER│  │ Live GPS & Chat    │  │
│  └──────────┬───────────┘  └──────────┬──────────┘  └─────────┬──────────┘  │
│             └─────────────────────────┼───────────────────────┘             │
│                                       ▼                                     │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │ Persistensi Lokal (SQLite) + Upload Gambar Aman + Generator SQL PostGIS│  │
│  └───────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Entitas Data Utama (Multi-Tenant Terisolasi `company_id` & `site_id`)
- **Organisasi & Akses**: `companies`, `sites` (koordinat, radius geofence meter, zona waktu), `users` (NIK terproteksi, role, status approval), `user_devices` (device binding 1:1), `audit_logs`.
- **Operasional Lapangan**: `attendance_logs` (GPS, skor liveness, flag mock-location/root, koreksi supervisor), `leave_requests`, `checkpoints` (kode QR unik & koordinat), `patrol_routes` & `patrol_logs` (idempotency key untuk sinkronisasi offline), `location_tracks` (jejak GPS historis).
- **Kejadian & Komunikasi**: `incidents` & `incident_photos` & `incident_comments`, `sos_alerts` (timer eskalasi & status penanganan), `chat_rooms` & `chat_messages`.
- **SDM & Penggajian**: `shifts`, `shift_rosters`, `shift_swaps`, `tax_ter_configs` & `bpjs_configs`, `cash_advances` (kasbon & cicilan), `payroll_periods` & `payroll_slips`.

### Pengamanan Sistem & Tata Kelola Data
- Autentikasi menggunakan password yang di-hash dengan `scrypt` di server serta token sesi `Bearer` yang disimpan aman di memori klien (tidak di `localStorage`), dengan klaim Admin pertama secara interaktif atau variabel lingkungan server.
- Seluruh query database menggunakan *prepared statements* terparameterisasi, validasi input ketat, isolasi tenant pada setiap endpoint terproteksi, serta validasi path & tipe berkas untuk unggahan foto bukti agar terlindung dari manipulasi path.
- Data sensitif (NIK, biometrik wajah, nominal gaji) dilindungi dengan pembatasan akses berbasis peran (RBAC) dan tercatat dalam `audit_logs` untuk setiap perubahan krusial.

### Pemetaan Interaksi & Handler Utama
- **InkOrbitFeatures**: State lokal untuk animasi masuk viewport (`IntersectionObserver`), counter laporan, hover simpul integrasi (`QR`, `GPS`, `Chat`, `SOS`), hover grafik tren kepatuhan, dan sinkronisasi tema `light`/`dark`/`auto`.
- **Peta Monitoring & SOS**: Tombol picu SOS mengirim payload ke server dan memancarkan event WebSocket ke seluruh klien di tenant/site terkait; supervisor menekan tombol *Terima* / *Menuju Lokasi* / *Selesai* untuk memperbarui state server secara idempoten.
- **Generator QR & Payroll**: Klik *Generate QR* membuat kode unik terverifikasi di server dan membuka tampilan cetak PDF; klik *Hitung & Kunci Periode* memproses rumus BPJS + PPh 21 TER + potongan kasbon secara transaksional di server.
