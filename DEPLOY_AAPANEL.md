# Cakra Guard - deploy GitHub ke aaPanel/cPanel

Panduan paling sederhana agar website dan APK langsung berjalan setelah deploy
dari GitHub.

> **APK Cakra Guard memakai backend Node.js, bukan PHP.**
> Untuk menghubungkan APK ke VPS (reverse proxy `/api`, WebSocket, PM2,
> health-check, dan log), ikuti
> **[`deploy/node/DEPLOY_NODE_VPS.md`](deploy/node/DEPLOY_NODE_VPS.md)**.
> Panduan di bawah ini hanya untuk varian deploy PHP/PostgreSQL.

## Struktur yang benar

Root website harus berisi hasil build frontend dan backend PHP secara bersamaan:

```text
/www/wwwroot/DOMAIN-ANDA/
├── .htaccess
├── index.php
├── index.html
├── assets/
├── .env
├── api/
│   ├── index.php
│   ├── schema.sql
│   ├── seed.sql
│   ├── lib/
│   └── routes/
└── uploads/
```

URL aplikasi:

```text
https://DOMAIN-ANDA/
```

URL API:

```text
https://DOMAIN-ANDA/api/public/sites
```

Jangan menaruh aplikasi di `public_html/cakra/` jika root website aaPanel sudah
langsung menunjuk ke folder tempat GitHub di-clone.

## Cara deploy dari GitHub

### Opsi 1 — GitHub Webhook / aaPanel Git

Di aaPanel:

```text
Website → domain → Site Repo / Git
```

Isi:

```text
Repository: https://github.com/pdika4921-alt/CAKRA.git
Branch: main
Deploy path: /www/wwwroot/DOMAIN-ANDA
```

Setelah pull, jalankan perintah build di terminal:

```bash
cd /www/wwwroot/DOMAIN-ANDA
npm install --omit=dev
npm install
npm run build
cp -r dist/* ./
mkdir -p api uploads
cp -r deploy/cakra/api/* api/
cp deploy/cakra/.env.example .env
cp deploy/cakra/.htaccess .htaccess
cp deploy/cakra/uploads/.htaccess uploads/.htaccess
```

### Opsi 2 — Manual SSH

```bash
cd /www/wwwroot
git clone https://github.com/pdika4921-alt/CAKRA.git DOMAIN-ANDA
cd DOMAIN-ANDA
npm install
npm run build
cp -r dist/* ./
mkdir -p api uploads
cp -r deploy/cakra/api/* api/
cp deploy/cakra/.env.example .env
cp deploy/cakra/.htaccess .htaccess
cp deploy/cakra/uploads/.htaccess uploads/.htaccess
```

## Konfigurasi Nginx aaPanel

Jika aaPanel memakai Nginx, `.htaccess` tidak diproses. Buka:

```text
Website → domain → Config → Nginx Configuration
```

Tambahkan di dalam blok `server { ... }`:

```nginx
location ^~ /api/ {
    rewrite ^/api(?:/.*)?$ /api/index.php last;
}

location ~ \.php$ {
    include enable-php-83.conf;
}

location ~* ^/(?:\.env|.*\.(?:sql|log))$ {
    deny all;
    return 404;
}

location ~* ^/uploads/.*\.(?:php|phtml|phar|cgi|pl|py|sh)$ {
    deny all;
    return 404;
}

location / {
    try_files $uri $uri/ /index.html;
}
```

Ganti `enable-php-83.conf` sesuai versi PHP yang aktif.

Lalu:

```text
Save → Config Test → Reload
```

## Buat file `.env`

File:

```text
/www/wwwroot/DOMAIN-ANDA/.env
```

Isi:

```dotenv
APP_ENV=production
APP_DEBUG=0
AUTO_INSTALL=1

DB_HOST=localhost
DB_PORT=5432
DB_NAME=fibercak_cakra
DB_USER=fibercak_cakra_guard
DB_PASSWORD=PASSWORD_DATABASE
DB_SCHEMA=cakra_guard
DB_SSLMODE=

SESSION_SECRET=STRING_ACAK_MINIMAL_32_KARAKTER
ADMIN_BOOTSTRAP_PASSCODE=
```

## Aktifkan ekstensi PHP

Di aaPanel:

```text
App Store → PHP → Extensions
```

Aktifkan:

```text
pdo_pgsql
pgsql
mbstring
openssl
fileinfo
```

## Tes

Buka:

```text
https://DOMAIN-ANDA/api/public/sites
```

Harus keluar JSON:

```json
{"sites":[],"companies":[]}
```

Lalu buka:

```text
https://DOMAIN-ANDA/
```

Harus tampil antarmuka Cakra Guard.

## Klaim admin

Buka halaman login di browser, pilih **Aktivasi Admin**, buat password minimal
8 karakter. Setelah itu login di APK dengan:

```text
admin@aplikasipatroli.id
password yang dibuat
```
