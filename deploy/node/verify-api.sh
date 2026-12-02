#!/usr/bin/env bash
# Cakra Guard - verifikasi koneksi backend Node.js.
# Pemakaian:
#   bash deploy/node/verify-api.sh
#   bash deploy/node/verify-api.sh http://127.0.0.1:3001 https://app.teamcakra.com
set -u

LOCAL="${1:-http://127.0.0.1:3001}"
PUBLIC="${2:-https://app.teamcakra.com}"
FAIL=0

line() { printf '%s\n' "------------------------------------------------------------"; }

check_health() {
  local base="$1" label="$2" headers body code type runtime
  headers="$(curl -sS -D - -o /tmp/cakra-health.$$.json --max-time 15 "${base}/api/health" 2>/dev/null || true)"
  code="$(printf '%s' "$headers" | awk 'NR==1{print $2}')"
  type="$(printf '%s' "$headers" | tr -d '\r' | awk 'tolower($1)=="content-type:"{print $2; exit}')"
  runtime="$(printf '%s' "$headers" | tr -d '\r' | awk 'tolower($1)=="x-cakra-runtime:"{print $2; exit}')"
  body="$(head -c 300 /tmp/cakra-health.$$.json 2>/dev/null || true)"
  rm -f "/tmp/cakra-health.$$.json"

  line
  echo "[$label] ${base}/api/health"
  echo "  status       : ${code:-?}"
  echo "  content-type : ${type:-?}"
  echo "  runtime      : ${runtime:-<tidak ada>}"
  echo "  body         : ${body:-<kosong>}"

  if [ "$code" != "200" ] || ! printf '%s' "$type" | grep -qi "application/json"; then
    echo "  HASIL        : GAGAL (harus 200 application/json)"
    FAIL=1
  elif ! printf '%s' "$body" | grep -q '"cakra-guard-node"'; then
    echo "  HASIL        : GAGAL (bukan proses Node yang benar)"
    FAIL=1
  else
    echo "  HASIL        : OK"
  fi
}

check_incident_route() {
  local base="$1" code type
  code="$(curl -sS -o /tmp/cakra-inc.$$.json -w '%{http_code}' --max-time 15 "${base}/api/incidents/1" 2>/dev/null || true)"
  type="$(curl -sS -o /dev/null -w '%{content_type}' --max-time 15 "${base}/api/incidents/1" 2>/dev/null || true)"
  rm -f "/tmp/cakra-inc.$$.json"

  line
  echo "[public] ${base}/api/incidents/1"
  echo "  status       : ${code:-?}"
  echo "  content-type : ${type:-?}"

  if [ "$code" = "401" ] && printf '%s' "$type" | grep -qi "application/json"; then
    echo "  HASIL        : OK (route baru tersedia, butuh login)"
  elif [ "$code" = "200" ] && printf '%s' "$type" | grep -qi "text/html"; then
    echo "  HASIL        : GAGAL (route belum ada / masih kode lama)"
    FAIL=1
  else
    echo "  HASIL        : PERIKSA (harapan: 401 application/json)"
    FAIL=1
  fi
}

check_ws() {
  local host code
  host="${PUBLIC#https://}"; host="${host#http://}"; host="${host%%/*}"
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 \
    -H "Connection: Upgrade" \
    -H "Upgrade: websocket" \
    -H "Sec-WebSocket-Version: 13" \
    -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
    "${PUBLIC}/ws?token=tes" 2>/dev/null || true)"

  line
  echo "[public] ${PUBLIC}/ws?token=tes"
  echo "  status       : ${code:-?}"

  if [ "$code" = "101" ] || [ "$code" = "400" ] || [ "$code" = "200" ]; then
    echo "  HASIL        : OK (handshake diteruskan)"
  else
    echo "  HASIL        : PERIKSA (harapan 101; 502/504 berarti gagal proxy)"
    FAIL=1
  fi
}

line
echo "Cakra Guard API verification"
echo "  local  : ${LOCAL}"
echo "  public : ${PUBLIC}"

check_health "$LOCAL" "local"
check_health "$PUBLIC" "public"
check_incident_route "$PUBLIC"
check_ws

line
if [ "$FAIL" -eq 0 ]; then
  echo "SEMUA PEMERIKSAAN LULUS"
else
  echo "ADA PEMERIKSAAN YANG GAGAL - lihat detail di atas"
fi
exit "$FAIL"
