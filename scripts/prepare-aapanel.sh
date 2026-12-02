#!/bin/bash
# Cakra Guard - siapkan root website setelah clone GitHub.
# Jalankan dari folder hasil clone: bash scripts/prepare-aapanel.sh

set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ ! -d node_modules ]; then
  npm install
fi

npm run build

if [ ! -d dist ]; then
  echo "Build gagal: folder dist tidak ditemukan."
  exit 1
fi

cp -r dist/. ./
mkdir -p api uploads
cp -r deploy/cakra/api/. api/
cp -r deploy/cakra/uploads/. uploads/

if [ ! -f .htaccess ]; then
  cp deploy/cakra/.htaccess .htaccess
fi

if [ ! -f .env ]; then
  cp deploy/cakra/.env.example .env
  echo "File .env dibuat. Isi DB_PASSWORD dan SESSION_SECRET sebelum dipakai."
fi

echo "Siap. Tes: curl -i http://127.0.0.1/api/public/sites"
