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

echo "==> Jalankan / restart PM2"
mkdir -p logs
if command -v pm2 >/dev/null 2>&1; then
  pm2 startOrReload deploy/node/ecosystem.config.cjs --update-env
  pm2 save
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
