# Panduan Deploy Cakra Guard (PHP + PostgreSQL) di cPanel

Tujuan: APK Cakra Guard bisa login ke
`https://fibercakrawalaintegrasi.jagoankode.my.id/cakra`.

Folder `/cakra` di hosting saat ini hanya berisi tampilan web (HTML/JS statis).
APK gagal login karena semua request `/cakra/api/...` dijawab **404** — belum ada
backend. Solusinya: pasang backend PHP + database PostgreSQL yang sudah disiapkan
di folder `deploy/cakra` ini.

---

## 1. Siapkan database di cPanel

1. Masuk **cPanel → PostgreSQL Databases**.
2. Buat database: `fibercak_cakra`.
3. Buat user: `fibercak_cakra_guard` dengan password kuat (catat passwordnya).
4. Tambahkan user tersebut ke database `fibercak_cakra` dengan **All Privileges**.
5. Pastikan versi PostgreSQL **13.x** (cPanel → PostgreSQL Databases / Server Version).

Tidak perlu PostGIS, `uuid-ossp`, atau `pgcrypto`.

---

## 2. Pastikan PHP mendukung PostgreSQL

1. cPanel → **MultiPHP Manager** → pilih domain → PHP **8.1 / 8.2 / 8.3**.
2. cPanel → **Select PHP Version → Extensions** → centang:
   - `pdo_pgsql`
   - `pgsql`
   - `mbstring`
   - `openssl`
   - `fileinfo`
3. Simpan.

Jika `pdo_pgsql` tidak tersedia, hubungi support hosting untuk mengaktifkannya
(backend tidak bisa jalan tanpa ekstensi ini).

---

## 3. Unggah file backend

### Jika menggunakan aaPanel + Nginx

**Jangan mengandalkan `.htaccess`**. `.htaccess` hanya dipakai Apache, sedangkan
instalasi aaPanel umumnya memakai Nginx. Setelah mengunggah file, buka:

`Website → domain → Config → Nginx Configuration`

Salin blok dari `AAPANEL_NGINX.conf.example` ke dalam `server { ... }` yang
sudah ada. Ganti `/cakra` sesuai lokasi aplikasi. Setelah menyimpan, klik
**Save** lalu **Config Test** dan **Reload**.

Pastikan konfigurasi PHP website menggunakan PHP 8.1/8.2/8.3 dan ekstensi
`pdo_pgsql` serta `pgsql` aktif. Jika `enable-php-83.conf` tidak sesuai dengan
versi PHP website, gunakan blok PHP-FPM yang sudah dibuat aaPanel secara
otomatis; jangan membuat socket PHP-FPM dengan nama tebakan.

Tes dari browser setelah reload:

```text
https://DOMAIN-ANDA/cakra/api/public/sites
```

Jika hasilnya berupa source code PHP atau file ter-download, PHP-FPM belum
terpasang pada lokasi `/cakra/api/index.php`. Jika 404, konfigurasi rewrite
belum ditempel di server block website yang benar.

### Unggah file aplikasi

Unggah **isi** folder `deploy/cakra` ke dalam root website aaPanel, misalnya
`/www/wwwroot/DOMAIN-ANDA/cakra` jika URL aplikasi adalah `/cakra`.
(File Manager → Upload → Extract, atau FTP):

```
public_html/cakra/
├── .htaccess        <- file baru (jangan hapus index.html/assets yang sudah ada)
├── .env             <- dibuat dari .env.example, lihat langkah 4
├── api/
│   ├── index.php
│   ├── schema.sql
│   ├── seed.sql
│   ├── lib/bootstrap.php
│   └── routes/*.php
└── uploads/
    └── .htaccess
```

Penting:
- **Jangan menghapus** `index.html`, folder `assets/`, dan file web lain yang
  sudah ada. Backend ini hanya menambah folder `api/`, `uploads/`, `.htaccess`,
  dan `.env`.
- Pastikan file `.htaccess` ikut terunggah (File Manager kadang menyembunyikan
  file titik — aktifkan "Show Hidden Files").
- Jangan menaruh `.env` di `public_html` root; letaknya harus di
  `public_html/cakra/.env`.

---

## 4. Buat file `.env`

1. Salin `public_html/cakra/.env.example` menjadi `public_html/cakra/.env`.
2. Isi nilainya (contoh):

```dotenv
APP_ENV=production
APP_DEBUG=0
AUTO_INSTALL=1

DB_HOST=localhost
DB_PORT=5432
DB_NAME=fibercak_cakra
DB_USER=fibercak_cakra_guard
DB_PASSWORD=password_database_yang_anda_buat
DB_SCHEMA=cakra_guard
DB_SSLMODE=

SESSION_SECRET=isi-dengan-string-acak-panjang-minimal-32-karakter
ADMIN_BOOTSTRAP_PASSCODE=
CORS_ORIGINS=
```

- `DB_HOST` biasanya `localhost` di cPanel.
- `DB_SSLMODE` boleh kosong untuk koneksi lokal.
- `SESSION_SECRET` wajib diisi; gunakan string acak panjang.

---

## 5. Instal tabel otomatis

Buka di browser:

```
https://fibercakrawalaintegrasi.jagoankode.my.id/cakra/api/public/sites
```

Request pertama akan otomatis membuat schema `cakra_guard`, seluruh tabel, dan
data demo (karena `AUTO_INSTALL=1`). Hasil yang benar berupa JSON, misalnya:

```json
{"sites":[{"id":1,"company_id":1,"code":"SCBD","name":"..."}]}
```

Jika muncul error 500:
- sementara ubah `APP_DEBUG=1` di `.env`, buka ulang URL, lalu kirim pesan
  errornya;
- pastikan ekstensi `pdo_pgsql` aktif dan password database benar;
- setelah beres, kembalikan `APP_DEBUG=0`.

Setelah instalasi berhasil, `AUTO_INSTALL` boleh diubah menjadi `0`.

> Alternatif manual: import `api/schema.sql` lalu `api/seed.sql` lewat
> phpPgAdmin ke database `fibercak_cakra` (pilih schema `cakra_guard`).

---

## 6. Klaim akun Super Admin (sekali saja)

Database awal sengaja **tidak** menyimpan password admin. Lakukan sekali dari
**browser web** (bukan APK, karena tampilan APK menyembunyikan menu ini):

1. Buka `https://fibercakrawalaintegrasi.jagoankode.my.id/cakra/`.
2. Buka halaman **Masuk**.
3. Klik tab **Aktivasi Admin**.
4. Masukkan kata sandi baru (minimal 8 karakter) dua kali.
5. Setelah berhasil, akun `admin@aplikasipatroli.id` bisa dipakai login.

Email admin: `admin@aplikasipatroli.id`
Password: sesuai yang Anda isi pada langkah ini.

Jika `ADMIN_BOOTSTRAP_PASSCODE` diisi di `.env`, tombol klaim akan ditolak;
kosongkan nilai itu untuk memakai form klaim.

---

## 7. Login dari APK

1. Buka APK Cakra Guard.
2. Isi **Email atau NIK**: `admin@aplikasipatroli.id`
3. Isi **Password**: password yang dibuat pada langkah 6.
4. Masuk.

Akun demo lain (`hrd@aplikasipatroli.id`, `danru.scbd@aplikasipatroli.id`, dll.)
belum punya password. Admin dapat mengatur password mereka dari menu
**Admin → Pengguna**, atau mengajukan reset.

---

## 8. Checklist jika masih gagal

| Gejala | Penyebab | Solusi |
|---|---|---|
| APK: "Tidak dapat terhubung ke server" | `/cakra/api` masih 404 | Pastikan folder `api/` dan `.htaccess` sudah terunggah |
| Browser: 500 saat buka `api/public/sites` | `.env` salah / `pdo_pgsql` mati | Cek `DB_PASSWORD`, ekstensi PHP, sementara `APP_DEBUG=1` |
| 503 "Database PostgreSQL tidak dapat dihubungi" | DB host/user/password salah | Perbaiki `.env`; host biasanya `localhost` |
| "Akun atau kata sandi salah" | Admin belum diklaim | Lakukan langkah 6 dari browser |
| Halaman putih / 500 di seluruh `/cakra` | `.htaccess` tidak didukung | Hapus baris `Options -Indexes`, atau hubungi hosting |
| Upload foto gagal | folder `uploads` tidak writable | Set permission folder `uploads` ke `755` (atau `775`) |

---

## 9. Keamanan

- `.env` diblokir dari akses web oleh `.htaccess`, begitu juga `.sql` dan `.log`.
- Folder `uploads/` hanya menyajikan gambar; eksekusi skrip diblokir.
- Password database hanya ada di server, tidak pernah dikirim ke APK.
- Ganti `SESSION_SECRET` bila mencurigai kebocoran; semua sesi lama otomatis
  tidak berlaku.
