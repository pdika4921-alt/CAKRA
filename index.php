<?php
/**
 * Cakra Guard - root fallback index.php
 * Dipakai bila website diarahkan ke root repositori dan build dist belum disalin.
 */
declare(strict_types=1);

$uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');

if ($uri === '/' || $uri === '') {
    if (is_file(__DIR__ . '/cakra/index.html')) {
        header('Location: /cakra/', true, 302);
        exit;
    }

    http_response_code(503);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html><head><meta charset="utf-8"><title>Cakra Guard - Deploy Belum Selesai</title></head>'
        . '<body style="font-family:system-ui,sans-serif;max-width:720px;margin:60px auto;padding:24px">'
        . '<h1>Cakra Guard belum siap dibuka</h1>'
        . '<p>Frontend hasil build dan backend PHP belum disalin ke root website.</p>'
        . '<p>Ikuti <code>DEPLOY_AAPANEL.md</code> lalu jalankan:</p>'
        . '<pre style="background:#f1f1f1;padding:16px;overflow:auto">npm install
npm run build
cp -r dist/* ./
mkdir -p api uploads
cp -r deploy/cakra/api/* api/
cp deploy/cakra/.env.example .env</pre>'
        . '</body></html>';
    exit;
}

http_response_code(404);
