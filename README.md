# Cakra Guard

Platform manajemen operasional satuan pengamanan: patroli QR/GPS, absensi
biometrik ber-geofence, monitoring SOS real-time, insiden, chat operasional,
shift/roster, dan payroll terpadu (BPJS + PPh 21 TER).

> **Pindah komputer?** Baca [PINDAH-KOMPUTER.md](PINDAH-KOMPUTER.md), lalu jalankan
> `setup-komputer-baru.ps1`. Jangan tinggalkan folder `_PENTING-JANGAN-HILANG\`
> (berisi keystore rilis dan `.env` yang tidak ada di GitHub).

## Teknologi

| Lapisan | Teknologi |
|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS v4, React Router 7, TanStack Query, Recharts, Leaflet |
| Backend | Express 4, WebSocket (`ws`), tsx (TypeScript langsung) |
| Database | SQLite via `better-sqlite3` (file `data/patroli.db`, mode WAL) |
| Autentikasi | Sesi HMAC-SHA256 (token di `sessionStorage`), hash password scrypt, rate limit |

## Menjalankan

Prasyarat: **Node.js 20+** (dikembangkan dengan Node 24).

```bash
npm install        # .npmrc sudah set legacy-peer-deps, tidak perlu flag tambahan
npm run dev        # server + Vite dev di http://localhost:3001
```

Perintah lain:

```bash
npm run lint       # type-check TypeScript (tsc --noEmit)
npm run build      # build produksi ke dist/
npm run start      # jalankan Express production (NODE_ENV=production)
npm run preview    # pratinjau hasil build via Vite
```

### Deploy web production di VPS

Jangan menjalankan `npm run dev` untuk domain production karena itu mengaktifkan
Vite HMR dan membutuhkan WebSocket Vite. Jalankan build terlebih dahulu, lalu
start server Express dalam mode production:

```bash
npm install
npm run build
NODE_ENV=production npm run start
```

Untuk PM2, gunakan konfigurasi production yang sudah menetapkan `NODE_ENV=production`:

```bash
npm run build
pm2 start deploy/node/ecosystem.config.cjs
pm2 save
```

Dalam mode production, Express melayani folder `dist/` dan mengembalikan
`dist/index.html` untuk route SPA seperti `/dashboard`. Vite middleware/HMR
hanya dipakai saat `NODE_ENV` bukan `production`.

> **Catatan port:** port default adalah **3001**, bukan 3000 — di mesin ini
> port 3000 sudah dipakai aplikasi lain yang menempel di IPv6 sehingga
> `http://localhost:3000` akan membuka aplikasi yang salah. Untuk mengganti,
> set `PORT` di `.env` (lihat `.env.example`).

## APK Android (Capacitor)

Aplikasi web yang sama dibungkus menjadi APK asli. Prasyarat tambahan:
**JDK 21**, **Android Studio** (Android SDK 36 + Gradle), dan HP Android yang
berada dalam jaringan yang sama dengan komputer server.

1. Edit `.env.android` (dibuat saat proyek Capacitor disiapkan):
   ```env
   VITE_API_BASE_URL=http://192.168.1.10:3001
   ```
   Ganti `192.168.1.10` dengan IP LAN komputer yang menjalankan backend.
   File ini hanya dipakai saat build APK; `.env` tetap dipakai web biasa.
2. Jalankan backend di komputer tersebut dengan `npm run dev` (server sudah
   mendengar di `0.0.0.0`). Izinkan port 3001 di firewall jika perlu.
3. Build web + salin ke proyek Android:
   ```bash
   npm install
   npm run build:apk       # vite build --mode android && cap sync android
   ```
4. Buka proyek native:
   ```bash
   npm run cap:open        # Android Studio
   ```
   Pilih **Run** untuk memasang APK debug ke HP yang terhubung, atau
   **Build → Generate Signed Bundle / APK** untuk APK rilis.
   APK debug ada di `android/app/build/outputs/apk/debug/app-debug.apk`.
   Salinan siap pakai disimpan di `apk/cakra-guard.apk` (selalu menunjuk rilis
   terbaru), berdampingan dengan salinan berversi seperti
   `apk/cakra-guard-v1.3.11-vc47.apk`. APK versi lama **tidak** dihapus
   otomatis dan menumpuk di `apk/`; hapus manual bila sudah tidak diperlukan
   (folder ini tidak ikut di-commit).

Build APK debug dari command line (set `JAVA_HOME`, `ANDROID_HOME`, dan
`ANDROID_SDK_ROOT` terlebih dahulu):

```bash
npm run apk:debug
```

### APK untuk dibagikan ke HP pengguna (WAJIB rilis bertanda tangan)

APK **debug tidak boleh dibagikan**. Samsung (Knox/Auto Blocker), Xiaomi, Oppo
dan Vivo menolaknya dengan pesan **"Aplikasi tidak terpasang"** karena APK
debug berkunci `CN=Android Debug` dan ber-flag `debuggable=true`.

Siapkan kunci rilis **satu kali**:

```bash
cd android
cp keystore.properties.example keystore.properties
keytool -genkeypair -v -keystore cakra-guard-release.jks \
  -alias cakra-guard -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Cakra Guard, O=Cakra, C=ID"
# lalu isi kata sandinya di android/keystore.properties
```

Setelah itu, setiap kali membuat APK untuk dibagikan:

```bash
npm run apk:release
# hasil: android/app/build/outputs/apk/release/app-release.apk
```

> **Simpan cadangan `cakra-guard-release.jks` beserta kata sandinya.** Jika
> hilang, pembaruan berikutnya akan ditolak Android (kunci berbeda) dan semua
> pengguna harus menghapus aplikasi lalu memasang ulang dari nol.
>
> `keystore.properties` dan berkas `.jks` sudah masuk `.gitignore` dan tidak
> boleh di-commit. Di CI, isi lewat variabel lingkungan `CAKRA_STORE_FILE`,
> `CAKRA_STORE_PASSWORD`, `CAKRA_KEY_ALIAS`, `CAKRA_KEY_PASSWORD`.

Tanda tangan dipasang dengan skema v1 + v2 + v3 sekaligus, sehingga APK dapat
dipasang mulai Android 7 (API 24) sampai Android 16.

> APK yang disertakan di folder `apk/` dibangun dengan
> `VITE_API_BASE_URL` dari `.env.android` (saat ini
> `https://app.teamcakra.com`, domain produksi). Alamat IP LAN seperti
> `http://10.103.71.92:3001` hanya dipakai saat menguji di jaringan lokal dan
> tidak boleh ikut ke APK yang dibagikan.
> Jika alamat backend berubah, ubah `.env.android` lalu jalankan ulang
> `npm run apk:debug`.

Catatan:

- APK membuka langsung halaman **login**; beranda tidak dipakai di rute APK.
- Halaman dashboard dimuat dari berkas lokal; hanya data/login yang diambil
  dari `VITE_API_BASE_URL`.
- Menu drawer dan header HP otomatis mengikuti peran yang login, dengan label
  pendek agar mudah dibaca di layar HP.
- Rute di APK memakai hash (`#/login`, `#/dashboard`) karena tidak ada
  rewrite URL di WebView. Di browser, rute tetap seperti sebelumnya.
- Setiap kali mengubah kode web, jalankan ulang `npm run apk:debug`.
- `npm run cap:add` hanya perlu dijalankan sekali jika folder `android/`
  belum ada.

## Login pertama kali

Semua akun seed **tidak memiliki password** (disengaja — tidak ada kredensial
plaintext di kode). Urutan pertama kali menjalankan:

1. Buka `http://localhost:3001/login`
2. Karena Super Admin belum diklaim, aplikasi otomatis menampilkan form
   **klaim kata sandi** untuk `admin@aplikasipatroli.id` (min. 8 karakter)
3. Setelah diklaim, gunakan email tersebut untuk masuk, lalu buat/mengelola
   akun lain dari menu **Settings** (HRD/Admin perusahaan)

Alternatif: set `ADMIN_BOOTSTRAP_PASSCODE` di `.env` untuk mengelola pembukaan
akun admin lewat konfigurasi server.

> Panduan langkah demi langkah untuk seluruh modul dashboard ada di
> [PANDUAN_PENGGUNAAN_DASHBOARD.md](./PANDUAN_PENGGUNAAN_DASHBOARD.md).

## Peran (RBAC)

| Role | Akses utama |
|---|---|
| `super_admin` | Semua perusahaan, lintas tenant |
| `company_admin` | Satu perusahaan: pengguna, site, payroll, laporan |
| `supervisor` / Danru | Operasional: approve insiden/SOS/izin/kasbon, roster shift |
| `guard` | Patroli, absensi, SOS, chat, laporan insiden |
| `client` | Hanya baca (klien/kustomer situs) |

## Struktur proyek

```
server/
  index.ts             # Express + WebSocket + seluruh endpoint REST (entry)
  db.ts                # Skema SQLite + seed data awal
  auth.ts              # Hash password, token sesi, rate limit, masking NIK
  payroll_calc.ts      # Kalkulasi gaji, BPJS, PPh 21 TER, kasbon
  schema_postgres.ts   # Spesifikasi skema Postgres/PostGIS (untuk migrasi)
src/
  App.tsx              # Rute (semua halaman lazy-loaded)
  lib/                 # api client, auth-context, ws-context, device fingerprint
  hooks/               # hook turunan data dashboard
  pages/               # landing.tsx, login.tsx, dashboard/* (9 modul), demo/*
  components/
    ui/                # komponen UI dasar (shadcn)
    landing/           # map dokumen interaktif & fitur landing
    login/             # animasi portal masuk
    demo/              # komponen chart demo
  assets/images/       # gambar statis yang dipakai halaman
data/patroli.db        # dibuat otomatis saat pertama start (+ seed)
uploads/               # bukti foto insiden/patroli (diunggah)
```

## Fitur utama

- **Monitoring live** — peta posisi petugas, insiden, pemutaran rute patroli, WebSocket
- **SOS** — tombol darurat + eskalasi level otomatis (interval perusahaan, watchdog 15 detik)
- **Absensi GPS + foto wajah** — geofence (haversine), akurasi GPS, foto wajah dari kamera sebagai bukti, penolakan fake GPS & device root
- **Patroli QR** — checkpoint berurutan, validasi radius, sinkronisasi offline idempoten
- **Insiden** — kronologi, foto bukti, komentar, status berjenjang
- **Shift & roster** — deteksi konflik jadwal, batas 72 jam/minggu (40 jam normal + lembur, atur lewat `MAX_WEEKLY_SHIFT_HOURS`), tukar shift
- **Payroll** — BPJS (JKN/JHT/JP/JKK/JKM), PPh 21 TER (PMK 168/2023), kasbon, kunci periode
- **Keamanan** — audit log lengkap, ikatan 1 akun : 1 perangkat, NIK di-mask, sesi 12 jam
