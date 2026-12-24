#!/usr/bin/env bash
# Cakra Guard — tarik kode terbaru, build, lalu restart backend Node di VPS.
#
# Pemakaian (di VPS):
#   cd /www/wwwroot/cakra/CAKRA        # sesuaikan dengan folder repo di VPS
#   sudo bash deploy/node/update.sh
#
# Script ini:
#   1. membackup data/ dan uploads/
#   2. git pull
#   3. npm install + npm run build
#   4. pm2 startOrReload dengan NODE_ENV=production
#   5. mengecek /api/health lewat loopback dan domain
set -euo pipefail

APP_DIR="${1:-$(pwd)}"
cd "$APP_DIR"

echo "==> Folder aplikasi: $APP_DIR"

if [ ! -d .git ]; then
  echo "ERROR: $APP_DIR bukan folder git." >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Temukan node/npm. Dijalankan lewat `sudo`, PATH direset oleh aturan
# secure_path di sudoers sehingga node yang dipasang nvm atau aaPanel tidak
# terlihat lagi ("npm: command not found") walau tersedia bagi root biasa.
# ---------------------------------------------------------------------------
if ! command -v npm >/dev/null 2>&1; then
  echo "==> npm tidak ada di PATH, mencari lokasi pemasangan"
  for dir in \
    /www/server/nodejs/*/bin \
    "${HOME:-/root}"/.nvm/versions/node/*/bin \
    /root/.nvm/versions/node/*/bin \
    /usr/local/node/bin \
    /opt/node*/bin \
    /usr/local/bin
  do
    if [ -x "$dir/npm" ]; then
      export PATH="$dir:$PATH"
      echo "    ditemukan di $dir"
      break
    fi
  done
fi

if ! command -v npm >/dev/null 2>&1; then
  cat >&2 <<'MSG'
ERROR: npm tidak ditemukan.

Cari lokasi node lalu jalankan ulang dengan PATH yang benar, misalnya:
  ls -d /www/server/nodejs/*/bin
  PATH=/www/server/nodejs/v20.x.x/bin:$PATH bash deploy/node/update.sh

Jika login sebagai root, `sudo` tidak diperlukan — jalankan tanpa sudo
agar PATH milik root tetap dipakai.
MSG
  exit 1
fi

echo "==> node $(node -v 2>/dev/null || echo '?') / npm $(npm -v 2>/dev/null || echo '?')"

STAMP="$(date +%F-%H%M%S)"
BACKUP_DIR="/root/cakra-backup"
mkdir -p "$BACKUP_DIR"
echo "==> Backup data/ dan uploads/ ke $BACKUP_DIR"
[ -d data ] && cp -a data "$BACKUP_DIR/data-$STAMP" || true
[ -d uploads ] && cp -a uploads "$BACKUP_DIR/uploads-$STAMP" || true

echo "==> Ambil kode terbaru"
git pull --ff-only

echo "==> Install dependency"
npm install

echo "==> Build frontend (dist/)"
npm run build

# Bundel tampilan APK. HP yang sudah memasang APK 1.4.0+ mengambilnya sendiri
# saat aplikasi dibuka — perubahan tampilan/logika tidak perlu APK baru.
echo "==> Build bundel tampilan APK (dist-apk/) untuk pembaruan otomatis"
npm run build:ota

echo "==> Jalankan / restart PM2"
mkdir -p logs
if command -v pm2 >/dev/null 2>&1; then
  pm2 startOrReload deploy/node/ecosystem.config.cjs --update-env
  pm2 save
elif [ -x "$(dirname "$(command -v npm)")/pm2" ]; then
  # pm2 ada di folder bin node yang sama, hanya belum masuk PATH.
  "$(dirname "$(command -v npm)")/pm2" startOrReload deploy/node/ecosystem.config.cjs --update-env
  "$(dirname "$(command -v npm)")/pm2" save
else
  echo "ERROR: pm2 belum terpasang. Jalankan: npm install -g pm2" >&2
  exit 1
fi

echo "==> Verifikasi backend (loopback)"
sleep 2
LOOPBACK="$(curl -fsS http://127.0.0.1:3001/api/health || true)"
echo "$LOOPBACK"
if ! printf '%s' "$LOOPBACK" | grep -q '"service":"cakra-guard-node"'; then
  echo "GAGAL: /api/health loopback bukan JSON cakra-guard-node." >&2
  echo "Cek log: pm2 logs cakra-api --lines 100" >&2
  exit 1
fi

echo "==> Verifikasi lewat domain"
curl -fsS https://app.teamcakra.com/api/health || true
echo
echo "Selesai. Uji juga: curl -i https://app.teamcakra.com/api/incidents/1 (harus 401 JSON)."
