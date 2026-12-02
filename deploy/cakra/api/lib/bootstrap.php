<?php
/**
 * Cakra Guard - PHP API core (PostgreSQL)
 * Target: cPanel / LiteSpeed + PHP 8.1+ + pdo_pgsql, no Node.js required.
 *
 * This file loads configuration, opens the PostgreSQL connection, and provides
 * shared helpers used by every route. Credentials are read from .env only.
 */

declare(strict_types=1);

if (defined('CAKRA_BOOTSTRAPPED')) {
    return;
}
define('CAKRA_BOOTSTRAPPED', true);

define('API_DIR', dirname(__DIR__));
define('APP_ROOT', dirname(API_DIR));

date_default_timezone_set('Asia/Jakarta');

// ---------------------------------------------------------------------------
// .env loader (KEY=VALUE, # comments, optional quotes)
// ---------------------------------------------------------------------------
function env_read_file(string $file): array
{
    $out = [];
    if (!is_file($file) || !is_readable($file)) {
        return $out;
    }
    $lines = file($file, FILE_IGNORE_NEW_LINES) ?: [];
    foreach ($lines as $line) {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, '#')) {
            continue;
        }
        $pos = strpos($line, '=');
        if ($pos === false) {
            continue;
        }
        $key = trim(substr($line, 0, $pos));
        $value = trim(substr($line, $pos + 1));
        if ($value !== '' && ($value[0] === '"' || $value[0] === "'")) {
            $quote = $value[0];
            $value = trim($value, $quote);
        }
        if ($key !== '') {
            $out[$key] = $value;
        }
    }
    return $out;
}

$GLOBALS['CAKRA_ENV'] = array_merge(
    env_read_file(APP_ROOT . '/.env'),
    env_read_file(API_DIR . '/.env')
);

function env(string $key, ?string $default = null): ?string
{
    $local = $GLOBALS['CAKRA_ENV'][$key] ?? null;
    if ($local !== null && $local !== '') {
        return $local;
    }
    $sys = getenv($key);
    if ($sys !== false && $sys !== '') {
        return $sys;
    }
    return $default;
}

if (env('APP_DEBUG', '0') === '1') {
    ini_set('display_errors', '1');
    error_reporting(E_ALL);
} else {
    ini_set('display_errors', '0');
    error_reporting(E_ALL & ~E_DEPRECATED);
}

// ---------------------------------------------------------------------------
// Error handling: always answer API clients with JSON, never an HTML error page
// ---------------------------------------------------------------------------
set_exception_handler(function (Throwable $e): void {
    error_log('[cakra-api] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    $debug = env('APP_DEBUG', '0') === '1';
    echo json_encode([
        'error' => $debug
            ? $e->getMessage()
            : 'Terjadi kesalahan pada server. Silakan coba lagi atau hubungi administrator.',
        'detail' => $debug ? basename($e->getFile()) . ':' . $e->getLine() : null,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
});

register_shutdown_function(function (): void {
    $err = error_get_last();
    if ($err === null) {
        return;
    }
    if (!in_array($err['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        return;
    }
    if (headers_sent()) {
        return;
    }
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'Fatal error pada API.'], JSON_UNESCAPED_UNICODE);
});

// ---------------------------------------------------------------------------
// CORS (WebView APK sends Origin: http://localhost or capacitor://localhost)
// ---------------------------------------------------------------------------
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$allowedOrigin = false;
if ($origin !== '') {
    $extra = array_filter(array_map('trim', explode(',', (string) env('CORS_ORIGINS', ''))));
    if (in_array($origin, $extra, true)) {
        $allowedOrigin = true;
    } else {
        $parts = parse_url($origin);
        $host = strtolower((string) ($parts['host'] ?? ''));
        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        if (in_array($host, ['localhost', '127.0.0.1'], true) && in_array($scheme, ['http', 'https', 'capacitor'], true)) {
            $allowedOrigin = true;
        }
        if ($host !== '' && isset($_SERVER['HTTP_HOST'])) {
            $serverHost = strtolower(explode(':', (string) $_SERVER['HTTP_HOST'])[0]);
            if ($host === $serverHost) {
                $allowedOrigin = true;
            }
        }
    }
}

if ($allowedOrigin) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    header('Access-Control-Allow-Credentials: true');
}
header('Access-Control-Allow-Headers: Authorization, Content-Type');
header('Access-Control-Allow-Methods: GET, POST, PATCH, PUT, DELETE, OPTIONS');
if (strtolower($_SERVER['HTTP_ACCESS_CONTROL_REQUEST_PRIVATE_NETWORK'] ?? '') === 'true') {
    header('Access-Control-Allow-Private-Network: true');
}
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// ---------------------------------------------------------------------------
// Request body helpers
// ---------------------------------------------------------------------------
function request_body(): array
{
    static $body = null;
    if ($body !== null) {
        return $body;
    }
    $raw = file_get_contents('php://input');
    $decoded = $raw === false || trim($raw) === '' ? [] : json_decode($raw, true);
    $body = is_array($decoded) ? $decoded : [];
    return $body;
}

function input(string $key, mixed $default = null): mixed
{
    $body = request_body();
    return array_key_exists($key, $body) ? $body[$key] : $default;
}

function json_out(mixed $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(int $status, string $message): never
{
    json_out(['error' => $message], $status);
}

function now_text(): string
{
    return gmdate('Y-m-d H:i:s');
}

function now_ms(): int
{
    return (int) round(microtime(true) * 1000);
}

function today_text(): string
{
    return (new DateTimeImmutable('now', new DateTimeZone('Asia/Jakarta')))->format('Y-m-d');
}

// ---------------------------------------------------------------------------
// PostgreSQL connection (PDO). Schema is isolated in "cakra_guard" so it can
// live in the same database as other applications without table conflicts.
// ---------------------------------------------------------------------------
function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $host = (string) env('DB_HOST', 'localhost');
    $port = (string) env('DB_PORT', '5432');
    $name = (string) env('DB_NAME', 'fibercak_cakra');
    $user = (string) env('DB_USER', 'fibercak_cakra_guard');
    $pass = (string) env('DB_PASSWORD', '');
    $sslMode = (string) env('DB_SSLMODE', '');
    $schema = (string) env('DB_SCHEMA', 'cakra_guard');

    $dsn = "pgsql:host={$host};port={$port};dbname={$name}";
    if ($sslMode !== '' && $sslMode !== 'disable') {
        $dsn .= ";sslmode={$sslMode}";
    }

    try {
        $pdo = new PDO($dsn, $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
            PDO::ATTR_TIMEOUT => 10,
        ]);
    } catch (PDOException $e) {
        error_log('[cakra-api] DB connect failed: ' . $e->getMessage());
        fail(503, 'Database PostgreSQL tidak dapat dihubungi. Periksa DB_HOST/DB_USER/DB_PASSWORD di .env.');
    }

    $pdo->exec('SET search_path TO ' . quote_ident($schema) . ', public');
    $pdo->exec("SET NAMES 'UTF8'");
    return $pdo;
}

function quote_ident(string $name): string
{
    return '"' . str_replace('"', '""', $name) . '"';
}

function q(string $sql, array $params = []): PDOStatement
{
    $stmt = db()->prepare($sql);
    $stmt->execute($params);
    return $stmt;
}

function all(string $sql, array $params = []): array
{
    return q($sql, $params)->fetchAll();
}

function one(string $sql, array $params = []): ?array
{
    $row = q($sql, $params)->fetch();
    return $row === false ? null : $row;
}

function scalar(string $sql, array $params = [], mixed $default = 0): mixed
{
    $row = one($sql, $params);
    if ($row === null) {
        return $default;
    }
    $value = array_values($row)[0] ?? $default;
    return $value === null ? $default : $value;
}

function insert_returning_id(string $sql, array $params): int
{
    $row = one($sql . ' RETURNING id', $params);
    return (int) ($row['id'] ?? 0);
}

function tx(callable $work): mixed
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $result = $work();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

// ---------------------------------------------------------------------------
// Auth helpers. Token format is identical to the Node backend
// (base64url(payload).base64url(HMAC-SHA256)).
// ---------------------------------------------------------------------------
function session_secret(): string
{
    static $secret = null;
    if ($secret !== null) {
        return $secret;
    }
    $configured = (string) env('SESSION_SECRET', '');
    if (strlen($configured) < 16) {
        $configured = hash('sha256', 'cakra-guard|' . (string) env('DB_PASSWORD', '') . '|' . (string) env('DB_NAME', 'fibercak_cakra'));
    }
    $secret = $configured;
    return $secret;
}

function b64url_encode(string $data): string
{
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function b64url_decode(string $data): string
{
    $pad = strlen($data) % 4;
    if ($pad > 0) {
        $data .= str_repeat('=', 4 - $pad);
    }
    return base64_decode(strtr($data, '-_', '+/'), true) ?: '';
}

function sign_token(array $payload): string
{
    $payload['iat'] = now_ms();
    $payload['exp'] = now_ms() + 12 * 60 * 60 * 1000;
    $data = b64url_encode((string) json_encode($payload));
    $sig = b64url_encode(hash_hmac('sha256', $data, session_secret(), true));
    return $data . '.' . $sig;
}

function verify_token(string $token): ?array
{
    $parts = explode('.', $token);
    if (count($parts) !== 2) {
        return null;
    }
    [$data, $sig] = $parts;
    $expected = b64url_encode(hash_hmac('sha256', $data, session_secret(), true));
    if (!hash_equals($expected, $sig)) {
        return null;
    }
    $json = b64url_decode($data);
    $parsed = json_decode($json, true);
    if (!is_array($parsed) || !isset($parsed['exp']) || now_ms() > (int) $parsed['exp']) {
        return null;
    }
    return $parsed;
}

function hash_password(string $password): string
{
    return password_hash($password, PASSWORD_DEFAULT);
}

function verify_password(string $password, string $stored): bool
{
    if ($stored === '') {
        return false;
    }
    // password_hash()/password_verify() output starts with "$".
    if ($stored[0] === '$') {
        return password_verify($password, $stored);
    }
    // Legacy Node scrypt hashes (salt:hex) cannot be verified by PHP. The
    // affected account must set a new password (Claim Admin / reset by admin).
    return false;
}

function mask_nik(string $nik): string
{
    if ($nik === '' || strlen($nik) < 6) {
        return '******';
    }
    return substr($nik, 0, 4) . '********' . substr($nik, -4);
}

/** @return array{0:array,1:string} authenticated user + session id */
function auth_context(): array
{
    static $cached = false;
    static $user = null;
    static $sessionId = '';

    if ($cached) {
        if ($user === null) {
            fail(401, 'Autentikasi diperlukan.');
        }
        return [$user, $sessionId];
    }
    $cached = true;

    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if (!is_string($header) || !preg_match('/^Bearer\s+(.+)$/i', trim($header), $m)) {
        fail(401, 'Autentikasi diperlukan.');
    }
    $payload = verify_token(trim($m[1]));
    if ($payload === null) {
        fail(401, 'Sesi tidak valid atau kedaluwarsa.');
    }

    $session = one('SELECT id, expires_at FROM sessions WHERE id = ? AND user_id = ?', [
        (string) ($payload['sessionId'] ?? ''),
        (int) ($payload['userId'] ?? 0),
    ]);
    if ($session === null || now_ms() > (int) $session['expires_at']) {
        fail(401, 'Sesi telah berakhir.');
    }

    $row = one(
        'SELECT id, company_id, site_id, nik, full_name, email, role, is_active, approval_status FROM users WHERE id = ?',
        [(int) $payload['userId']]
    );
    if ($row === null || (int) $row['is_active'] !== 1 || $row['approval_status'] !== 'approved') {
        fail(403, 'Akun tidak aktif atau belum disetujui.');
    }

    $user = $row;
    $sessionId = (string) $session['id'];
    return [$row, $sessionId];
}

function auth_user(): array
{
    return auth_context()[0];
}

function require_auth(): array
{
    return auth_user();
}

function require_role(array $roles): array
{
    $user = auth_user();
    if (!in_array((string) $user['role'], $roles, true)) {
        fail(403, 'Hak akses tidak mencukupi untuk tindakan ini.');
    }
    return $user;
}

function is_super_admin(array $user): bool
{
    return $user['role'] === 'super_admin';
}

function resolve_company_scope(array $user): int
{
    if ($user['role'] === 'super_admin') {
        $raw = $_GET['companyId'] ?? input('companyId');
        $q = (int) $raw;
        if ($q > 0) {
            return $q;
        }
    }
    return (int) $user['company_id'];
}

function resolve_site_scope(array $user): ?int
{
    if (
        !empty($user['site_id']) &&
        in_array((string) $user['role'], ['guard', 'supervisor', 'client'], true)
    ) {
        return (int) $user['site_id'];
    }
    $raw = $_GET['site_id'] ?? ($_GET['siteId'] ?? null);
    $q = (int) $raw;
    return $q > 0 ? $q : null;
}

function read_device_location(mixed $source): ?array
{
    if (!is_array($source)) {
        return null;
    }
    $lat = isset($source['lat']) ? (float) $source['lat'] : NAN;
    $lng = isset($source['lng']) ? (float) $source['lng'] : NAN;
    if (!is_finite($lat) || !is_finite($lng) || abs($lat) > 90 || abs($lng) > 180 || ($lat == 0.0 && $lng == 0.0)) {
        return null;
    }
    $accuracy = isset($source['accuracyM']) ? (float) $source['accuracyM'] : NAN;
    return [
        'lat' => $lat,
        'lng' => $lng,
        'accuracyM' => is_finite($accuracy) && $accuracy >= 0 ? (int) round($accuracy) : null,
    ];
}

function haversine_meters(float $lat1, float $lng1, float $lat2, float $lng2): int
{
    $r = 6371000;
    $dLat = deg2rad($lat2 - $lat1);
    $dLng = deg2rad($lng2 - $lng1);
    $a = sin($dLat / 2) ** 2
        + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLng / 2) ** 2;
    return (int) round($r * 2 * atan2(sqrt($a), sqrt(max(0.0, 1 - $a))));
}

function log_audit(int $companyId, ?array $actor, string $action, string $entityType, ?int $entityId, string $details): void
{
    q(
        'INSERT INTO audit_logs (company_id, actor_user_id, actor_name, action, entity_type, entity_id, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
            $companyId,
            $actor['id'] ?? null,
            $actor['full_name'] ?? 'Sistem',
            $action,
            $entityType,
            $entityId,
            $details,
            now_text(),
        ]
    );
}

// ---------------------------------------------------------------------------
// Minimal file-based rate limiter (shared hosting friendly)
// ---------------------------------------------------------------------------
function rate_limit(string $bucket, int $maxRequests, int $windowSeconds): void
{
    $dir = API_DIR . '/storage';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    if (!is_dir($dir) || !is_writable($dir)) {
        return;
    }
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'local';
    $key = hash('sha256', $bucket . '|' . $ip);
    $file = $dir . '/rl_' . $key . '.json';
    $now = time();
    $data = ['count' => 0, 'reset' => $now + $windowSeconds];
    if (is_file($file)) {
        $raw = @file_get_contents($file);
        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        if (is_array($decoded) && isset($decoded['reset'], $decoded['count'])) {
            $data = ['count' => (int) $decoded['count'], 'reset' => (int) $decoded['reset']];
        }
    }
    if ($now > $data['reset']) {
        $data = ['count' => 0, 'reset' => $now + $windowSeconds];
    }
    $data['count']++;
    @file_put_contents($file, json_encode($data), LOCK_EX);
    if ($data['count'] > $maxRequests) {
        fail(429, 'Terlalu banyak permintaan. Coba beberapa saat lagi.');
    }
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
$GLOBALS['CAKRA_ROUTES'] = [];

function route(string $method, string $pattern, callable $handler): void
{
    $GLOBALS['CAKRA_ROUTES'][] = [strtoupper($method), $pattern, $handler];
}

function dispatch(): void
{
    $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
    $uri = parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/';

    $scriptDir = rtrim(str_replace('\\', '/', dirname((string) ($_SERVER['SCRIPT_NAME'] ?? ''))), '/');
    $path = $uri;
    if ($scriptDir !== '' && $scriptDir !== '/' && str_starts_with($path, $scriptDir)) {
        $path = substr($path, strlen($scriptDir));
    }
    $path = '/' . ltrim($path, '/');
    if ($path === '/index.php') {
        $path = '/';
    }

    foreach ($GLOBALS['CAKRA_ROUTES'] as [$routeMethod, $pattern, $handler]) {
        if ($routeMethod !== $method) {
            continue;
        }
        $regex = '#^' . preg_replace('#\{[a-zA-Z_]+\}#', '([^/]+)', $pattern) . '$#';
        if (preg_match($regex, $path, $matches)) {
            array_shift($matches);
            $params = array_map('urldecode', $matches);
            $handler($params);
            return;
        }
    }

    fail(404, 'Endpoint API tidak ditemukan: ' . $method . ' ' . $path);
}

// ---------------------------------------------------------------------------
// Schema bootstrap
// ---------------------------------------------------------------------------
function ensure_installed(): void
{
    if (env('AUTO_INSTALL', '1') !== '1') {
        return;
    }
    try {
        db()->query('SELECT 1 FROM users LIMIT 1');
        return;
    } catch (PDOException $e) {
        // SQLSTATE 42P01 = undefined_table. Anything else (auth/connection)
        // must surface instead of silently re-running the installer.
        if (($e->getCode() !== '42P01') && !str_contains($e->getMessage(), 'does not exist')) {
            throw $e;
        }
    }

    $schema = @file_get_contents(API_DIR . '/schema.sql');
    if ($schema === false || trim($schema) === '') {
        return;
    }
    db()->exec($schema);

    $countCompanies = (int) scalar('SELECT COUNT(*) FROM companies');
    if ($countCompanies === 0) {
        $seed = @file_get_contents(API_DIR . '/seed.sql');
        if ($seed !== false && trim($seed) !== '') {
            db()->exec($seed);
        }
    }
}
