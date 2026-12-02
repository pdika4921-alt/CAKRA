# Cakra Guard — Hubungkan APK ke Backend Node.js di VPS

Panduan ini memasang backend **Node.js** (`server/index.ts`) sebagai layanan
produksi di VPS `38.9.47.125`, lalu meneruskan domain
`app.teamcakra.com` ke `http://127.0.0.1:3001` lewat Nginx/aaPanel.

---

## 0. Diagnosis kondisi saat ini

Pemeriksaan langsung ke `https://app.teamcakra.com` menunjukkan:

| Uji | Hasil | Arti |
|---|---|---|
| `GET /` | HTML berisi `/@vite/client` | Node **sudah** dijangkau Nginx, tetapi berjalan di **mode development** |
| `GET /api/auth/me` | `401 application/json` | Proses Node hidup dan route auth dikenali |
| `GET /api/incidents/1` | `200 text/html` | Route baru **belum ada** di proses yang hidup → jatuh ke fallback Vite |
| `GET /api/health` | `200 text/html` | Endpoint health belum ada (akan ditambahkan di panduan ini) |
| `http://38.9.47.125:3001` dari luar | timeout | Normal: port 3001 memang **tidak boleh** dibuka ke internet |

Kesimpulan:

1. Reverse proxy **tidak perlu dibuat dari nol** — Nginx sudah meneruskan ke Node.
2. Masalah utamanya: proses Node yang hidup adalah **kode lama** dan berjalan
   dengan `npm run dev` (Vite middleware). Akibatnya:
   - endpoint baru (`/api/incidents/:id`, validasi `qrPayload`, dll) tidak ada;
   - route yang tidak dikenal dibalas **HTML**, bukan JSON;
   - proses lebih berat dan tidak tahan restart.
3. Port 3001 **jangan dibuka ke publik**. Nginx cukup mengaksesnya lewat
   loopback `127.0.0.1:3001`.

Setelah panduan ini, `/api/health` akan mengembalikan JSON dengan header
`X-Cakra-Runtime: node`, sehingga bisa dipastikan request benar-benar sampai ke
Node (bukan PHP atau halaman frontend).

---

## 1. Arsitektur target

```
HP Android (APK)
   │  http(s)://app.teamcakra.com/api/*
   ▼
Nginx aaPanel (port 80/443)
   │  proxy_pass http://127.0.0.1:3001
   ▼
Node.js + Express + SQLite (PM2, NODE_ENV=production)
   ├── /api/*      → REST API
   ├── /ws         → WebSocket realtime
   └── /uploads/*  → foto patroli/insiden
```

Database Node adalah SQLite di `data/patroli.db` (dibuat otomatis). Folder
`data/` dan `uploads/` **wajib ikut di-backup** dan tidak boleh terhapus saat
deploy.

---

## 2. Prasyarat di VPS

```bash
node -v     # minimal v20
npm -v
git -v
```

Jika `better-sqlite3` gagal dikompilasi saat `npm install`:

```bash
apt update
apt install -y build-essential python3 make g++
```

---

## 3. Deploy kode terbaru

Masuk ke folder project di VPS (contoh aaPanel: `/www/wwwroot/app.teamcakra.com`).

```bash
cd /www/wwwroot/app.teamcakra.com

# Simpan data sebelum update
cp -a data /root/cakra-data-backup-$(date +%F) 2>/dev/null || true
cp -a uploads /root/cakra-uploads-backup-$(date +%F) 2>/dev/null || true

git pull
# atau unggah ulang source terbaru lewat File Manager aaPanel

npm install
npm run build          # menghasilkan dist/ untuk web (APK tidak butuh ini)
mkdir -p logs

# Jalankan production secara langsung (uji/manual)
NODE_ENV=production npm run start
```

> `npm run build` wajib bila domain juga menyajikan dashboard web dari Node.
> Kalau frontend tetap dilayani Nginx/PHP, build ini opsional untuk API.

---

## 4. Konfigurasi `.env` produksi

Buat/edit `.env` di root project:

```dotenv
PORT=3001

# Kunci sesi tetap. Ganti dengan string acak panjang, JANGAN dikosongkan.
SESSION_SECRET=ganti-dengan-string-acak-minimal-32-karakter

# Origin yang diizinkan (web + APK). WebView APK (http://localhost)
# selalu diizinkan otomatis oleh kode.
CORS_ORIGINS=https://app.teamcakra.com,http://app.teamcakra.com
PUBLIC_HOSTS=app.teamcakra.com

# Opsional: passcode klaim admin pertama.
ADMIN_BOOTSTRAP_PASSCODE=
```

Buat secret acak:

```bash
openssl rand -hex 32
```

---

## 5. Jalankan dengan PM2 (auto-restart)

### 5.1 Install PM2

```bash
npm install -g pm2
```

### 5.2 Start aplikasi

Dari root project (build wajib dilakukan sebelum start):

```bash
npm run build
mkdir -p logs
pm2 start deploy/node/ecosystem.config.cjs
pm2 save
pm2 startup
# Jalankan perintah `sudo env PATH=...` yang dicetak PM2, lalu:
pm2 save
```

Konfigurasi PM2 ada di [`deploy/node/ecosystem.config.cjs`](./ecosystem.config.cjs).
Isinya sudah menetapkan:

- `NODE_ENV=production` → mematikan Vite dev middleware;
- `PORT=3001`, `HOST=127.0.0.1` → hanya loopback, aman dari internet;
- `autorestart: true`, `max_memory_restart: 700M`;
- log di `logs/cakra-api.out.log` dan `logs/cakra-api.error.log`.

### 5.3 Perintah harian

```bash
pm2 status
pm2 logs cakra-api --lines 100
pm2 restart cakra-api
pm2 reload cakra-api
pm2 describe cakra-api
pm2 monit
```

Setelah mengubah kode server:

```bash
cd /www/wwwroot/app.teamcakra.com
git pull
npm install
npm run build
pm2 restart cakra-api
```

Atau jalankan satu perintah yang sudah merangkum semuanya (backup, pull,
install, build, restart, verifikasi):

```bash
cd /www/wwwroot/app.teamcakra.com
sudo bash deploy/node/update.sh
```

> **Jangan** menjalankan `npm run dev` di VPS. Itu mode development (Vite
> middleware, tanpa optimasi) dan menyebabkan route tak dikenal dibalas HTML.

---

## 6. Konfigurasi Nginx di aaPanel

### 6.1 Buka konfigurasi

aaPanel → **Website** → `app.teamcakra.com` → **Config** →
**Nginx Configuration** (atau buka
`/www/server/panel/vhost/nginx/app.teamcakra.com.conf`).

### 6.2 Hapus routing API lama ke PHP

Cari dan hapus/komentari blok seperti:

```nginx
location ^~ /api/ {
    rewrite ^/api(?:/.*)?$ /api/index.php last;
}
```

atau `try_files` yang mengarahkan `/api/` ke `index.php`. Jika dibiarkan,
konfigurasi baru bisa tidak terpakai.

### 6.3 Tempel konfigurasi Node

Salin isi [`deploy/node/nginx-cakra-node.conf`](./nginx-cakra-node.conf) ke
**dalam blok `server { ... }`** yang menangani `app.teamcakra.com`.

Lakukan pada **dua server block** bila ada:

- server block port **80** (agar APK versi HTTP tetap jalan), dan
- server block port **443** (akses HTTPS).

Ringkasan blok yang ditambahkan:

```nginx
location ^~ /api/ {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host  $host;
    proxy_set_header X-Forwarded-Port  $server_port;
    proxy_set_header Connection "";
    proxy_connect_timeout 15s;
    proxy_send_timeout    180s;
    proxy_read_timeout    180s;
    proxy_buffering       off;
    client_max_body_size  25m;
}

location = /ws {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Upgrade    $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}

location ^~ /uploads/ {
    proxy_pass http://127.0.0.1:3001;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    expires 7d;
    client_max_body_size 25m;
}
```

### 6.4 Terapkan

```bash
nginx -t
nginx -s reload
# atau lewat aaPanel: Save → Config Test → Reload
```

---

## 7. Firewall dan SSL

- **Jangan** membuka port `3001` di firewall/security group.
  Cukup `80` dan `443`. Node diakses Nginx lewat loopback.
- Cek firewall:

```bash
ufw status
# atau
firewall-cmd --list-all
iptables -L -n -p tcp | grep 3001
```

- Jika SSL aktif, **disarankan** build APK memakai HTTPS:
  `.env.android` → `VITE_API_BASE_URL=https://app.teamcakra.com`,
  lalu `npm run apk:debug`. APK versi HTTP saat ini tetap bisa jalan selama
  server block port 80 meneruskan `/api/` (bukan hanya redirect 301).

> Catatan: redirect 301 pada **POST** bisa mengubah method menjadi GET di
> sebagian WebView. Karena itu `/api/` di port 80 harus **proxy**, bukan
> redirect. Untuk produksi jangka panjang, pakai HTTPS di APK.

---

## 8. Verifikasi

Tersedia skrip:

- Linux/VPS: [`verify-api.sh`](./verify-api.sh)
- Windows/PowerShell: [`verify-api.ps1`](./verify-api.ps1)

Manual:

### 8.1 Cek proses dan port

```bash
pm2 status
ss -ltnp | grep 3001
# alternatif
netstat -tlnp | grep 3001
```

Yang benar: `127.0.0.1:3001` (atau `0.0.0.0:3001` bila `HOST` tidak diisi),
dan proses `node`/`tsx` milik PM2.

### 8.2 Cek langsung ke Node (loopback)

```bash
curl -i http://127.0.0.1:3001/api/health
```

Harus `200` JSON:

```json
{
  "ok": true,
  "service": "cakra-guard-node",
  "build": "2026-12-02",
  "pid": 12345,
  "uptimeSeconds": 42,
  "time": "..."
}
```

### 8.3 Cek lewat domain

```bash
curl -i https://app.teamcakra.com/api/health
```

Harus JSON yang sama **dan** ada header:

```text
X-Cakra-Runtime: node
```

Jika yang keluar HTML → request belum sampai ke proses Node yang benar
(lihat bagian Troubleshooting).

### 8.4 Pastikan kode baru sudah aktif

```bash
curl -i https://app.teamcakra.com/api/incidents/1
```

Yang benar: `401 Unauthorized` dengan `Content-Type: application/json`
(karena belum login). Yang salah: `200 text/html`.

### 8.5 Cek WebSocket

```bash
curl -i -N \
  -H "Connection: Upgrade" \
  -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" \
  -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  "https://app.teamcakra.com/ws?token=tes"
```

Harus `101 Switching Protocols`. Token salah akan ditutup dengan kode `4001`
(setelah handshake), itu normal.

### 8.6 Uji di APK

1. Buka aplikasi → halaman login. Alamat server sudah **ditanam permanen**
   (`https://app.teamcakra.com`); tidak ada lagi menu ubah alamat server.
2. Login sebagai admin.
3. Buka **Dashboard** → data harus muncul (bukan error jaringan).
4. Uji cepat fitur baru:
   - **Insiden → Lihat Kronologi** (butuh `GET /api/incidents/:id`);
   - **Patroli** → scan QR valid/invalid dan tombol **+ Tambah Foto Lapang**
     harus membuka **kamera**, bukan galeri;
   - **Payroll** → unduh slip **PDF** (logo tampil di kop);
   - **Laporan** → unduh **PDF** (tombol Excel sudah dihapus).
5. Buka **Kasbon** → hanya ada satu tombol *Ajukan Kasbon*; riwayat dapat
   dibuka/ditutup agar halaman tetap ringkas.
6. Cek juga dari browser HP: buka
   `https://app.teamcakra.com/api/health` — harus JSON, bukan halaman aplikasi.

---

## 9. Log dan cara membacanya

### Node.js (PM2)

```bash
pm2 logs cakra-api --lines 200
pm2 logs cakra-api --err --lines 200
tail -f logs/cakra-api.error.log
tail -f logs/cakra-api.out.log
```

Cari:

- `Aplikasi Patroli Server listening on http://127.0.0.1:3001`
- `Mode: production`
- `EADDRINUSE` → port dipakai proses lain (biasanya proses `npm run dev` lama).
- `Failed to start server` / stack trace → error saat init DB/import.

### Nginx (aaPanel)

```bash
tail -f /www/wwwlogs/app.teamcakra.com.log
tail -f /www/wwwlogs/app.teamcakra.com.error.log
```

Cari:

- `502 Bad Gateway` → Node mati / port salah.
- `504 Gateway Time-out` → proses menggantung.
- `413 Request Entity Too Large` → naikkan `client_max_body_size`.
- `499` → klien memutus koneksi (sering karena timeout).

---

## 10. Troubleshooting

| Gejala | Penyebab umum | Perbaikan |
|---|---|---|
| `/api/health` balas HTML | Nginx belum proxy ke Node, atau Node lama/dev | Terapkan blok Nginx, `pm2 restart`, pastikan `NODE_ENV=production` |
| `502 Bad Gateway` | Node tidak jalan / port beda | `pm2 status`, `pm2 logs`, `ss -ltnp \| grep 3001` |
| `EADDRINUSE` | Proses `npm run dev` lama masih hidup | `pm2 delete all` / `pkill -f "tsx server/index.ts"`, lalu start PM2 |
| `403 Origin tidak diizinkan` | `CORS_ORIGINS` salah | Isi `CORS_ORIGINS=https://app.teamcakra.com,http://app.teamcakra.com` |
| Login POST gagal di APK HTTP | Port 80 redirect 301 ke HTTPS | Pastikan `/api/` di port 80 memakai `proxy_pass`, bukan redirect; atau build APK HTTPS |
| WebSocket gagal | Header `Upgrade` tidak diteruskan | Tambahkan blok `location = /ws` |
| Upload foto 413 | Body limit Nginx | `client_max_body_size 25m` |
| Foto 404 | `/uploads/` dilayani folder lain | Proxy `/uploads/` ke Node atau pindahkan file lama. Aplikasi juga memakai jalur cadangan `/api/uploads/` yang otomatis ikut ter-proxy oleh aturan `/api/` |
| Data hilang setelah deploy | `data/patroli.db` tertimpa | Restore dari backup `data/` |

---

## 11. Checklist akhir

- [ ] `pm2 status` → `cakra-api` status **online**, restart count stabil.
- [ ] `ss -ltnp | grep 3001` → listen di `127.0.0.1:3001`.
- [ ] `curl http://127.0.0.1:3001/api/health` → JSON `cakra-guard-node`.
- [ ] `curl https://app.teamcakra.com/api/health` → JSON + `X-Cakra-Runtime: node`.
- [ ] `curl https://app.teamcakra.com/api/incidents/1` → `401 JSON` (bukan HTML).
- [ ] Port `3001` **tidak** terbuka dari internet.
- [ ] APK bisa login dan membuka Dashboard.
- [ ] Fitur kronologi, QR patroli, slip gaji, laporan, kasbon berjalan.
