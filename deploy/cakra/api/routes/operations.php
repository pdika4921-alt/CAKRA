<?php
/** Attendance, leave, patrol, checkpoint routes. */
declare(strict_types=1);

function ensure_site_access(array $user, ?int $siteId): void
{
    if ($siteId === null) {
        return;
    }
    $site = one('SELECT company_id FROM sites WHERE id = ?', [$siteId]);
    if ($site === null) {
        fail(404, 'Site tidak ditemukan.');
    }
    $companyId = resolve_company_scope($user);
    if ((int) $site['company_id'] !== $companyId && !is_super_admin($user)) {
        fail(403, 'Anda tidak memiliki akses ke site ini.');
    }
}

/** Ambil data lokasi baik dikirim flat (lat/lng/accuracyM) atau nested. */
function request_location(): ?array
{
    foreach (['location', 'coords'] as $key) {
        $nested = read_device_location(input($key));
        if ($nested !== null) {
            return $nested;
        }
    }
    return read_device_location([
        'lat' => input('lat'),
        'lng' => input('lng') ?? input('longitude'),
        'accuracyM' => input('accuracyM') ?? input('accuracy_m') ?? input('accuracy'),
    ]);
}

route('GET', '/attendance', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $siteId = resolve_site_scope($user);

    $sql = "SELECT a.*, u.full_name, u.nik, s.name AS site_name
            FROM attendance_logs a
            JOIN users u ON u.id = a.user_id
            JOIN sites s ON s.id = a.site_id
            WHERE a.company_id = ?";
    $params = [$companyId];
    if ($siteId !== null) {
        $sql .= ' AND a.site_id = ?';
        $params[] = $siteId;
    }
    if (($user['role'] ?? '') === 'guard') {
        $sql .= ' AND a.user_id = ?';
        $params[] = (int) $user['id'];
    }
    $sql .= ' ORDER BY a.id DESC LIMIT 200';

    $logs = all($sql, $params);
    foreach ($logs as &$r) {
        $r['id'] = (int) $r['id'];
        $r['user_id'] = (int) $r['user_id'];
        $r['site_id'] = (int) $r['site_id'];
        $r['company_id'] = (int) $r['company_id'];
        $r['distance_m'] = (int) ($r['distance_m'] ?? 0);
        $r['is_geofence_valid'] = (int) ($r['is_geofence_valid'] ?? 0);
        $r['is_mock_location'] = (int) ($r['is_mock_location'] ?? 0);
        $r['is_rooted_device'] = (int) ($r['is_rooted_device'] ?? 0);
        $r['nik'] = mask_nik((string) $r['nik']);
    }
    unset($r);

    $leaveSql = "SELECT l.*, u.full_name, s.name AS site_name
                 FROM leave_requests l
                 JOIN users u ON u.id = l.user_id
                 JOIN sites s ON s.id = l.site_id
                 WHERE l.company_id = ?";
    $leaveParams = [$companyId];
    if ($siteId !== null) {
        $leaveSql .= ' AND l.site_id = ?';
        $leaveParams[] = $siteId;
    }
    if (($user['role'] ?? '') === 'guard') {
        $leaveSql .= ' AND l.user_id = ?';
        $leaveParams[] = (int) $user['id'];
    }
    $leaveSql .= ' ORDER BY l.id DESC LIMIT 200';
    $leaves = all($leaveSql, $leaveParams);

    json_out(['logs' => $logs, 'records' => $logs, 'leaves' => $leaves]);
});

route('POST', '/attendance/check-in', function (): void {
    $user = require_role(['guard', 'supervisor']);
    $siteId = (int) (input('siteId') ?: ($user['site_id'] ?? 0));
    $selfieUrl = (string) (input('selfieUrl') ?? '');
    if ($siteId <= 0) {
        fail(400, 'Site wajib dipilih.');
    }
    if ($selfieUrl === '') {
        fail(400, 'Selfie wajib diunggah untuk check-in.');
    }

    $site = one('SELECT * FROM sites WHERE id = ? AND is_active = 1', [$siteId]);
    if ($site === null) {
        fail(404, 'Site tidak ditemukan.');
    }

    $today = today_text();
    $existing = one(
        'SELECT id FROM attendance_logs WHERE user_id = ? AND attendance_date = ? AND check_out_at IS NULL ORDER BY id DESC LIMIT 1',
        [(int) $user['id'], $today]
    );
    if ($existing !== null) {
        fail(409, 'Anda masih memiliki sesi check-in aktif.');
    }

    $location = request_location();
    $lat = $location['lat'] ?? null;
    $lng = $location['lng'] ?? null;
    $accuracy = $location['accuracyM'] ?? null;
    $distance = 0;
    $geofenceValid = 1;
    $siteLat = (float) ($site['lat'] ?? 0);
    $siteLng = (float) ($site['lng'] ?? 0);
    $radius = (int) ($site['geofence_radius_m'] ?? 150);
    if ($siteLat !== 0.0 && $siteLng !== 0.0 && $lat !== null && $lng !== null) {
        $distance = haversine_meters((float) $lat, (float) $lng, $siteLat, $siteLng);
        $geofenceValid = $distance <= $radius ? 1 : 0;
    }

    $now = new DateTimeImmutable('now', new DateTimeZone('Asia/Jakarta'));
    $checkInAt = $now->format('H:i:s');
    $status = 'hadir';
    if ((int) $now->format('H') > 8 || ((int) $now->format('H') === 8 && (int) $now->format('i') > 15)) {
        $status = 'terlambat';
    }

    $id = insert_returning_id(
        "INSERT INTO attendance_logs
         (company_id, site_id, user_id, attendance_date, status, check_in_at, lat, lng, accuracy_m, location_source, distance_m, is_geofence_valid, selfie_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (int) $user['company_id'], $siteId, (int) $user['id'], $today, $status, $checkInAt,
            $lat, $lng, $accuracy, $location ? 'gps' : null, $distance, $geofenceValid, $selfieUrl,
        ]
    );

    if ($lat !== null && $lng !== null) {
        q("INSERT INTO guard_positions (user_id, company_id, site_id, lat, lng, accuracy_m, location_source, is_online, last_activity, captured_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'gps', 1, 'Check-in', ?, ?)
           ON CONFLICT (user_id) DO UPDATE SET
             company_id = EXCLUDED.company_id, site_id = EXCLUDED.site_id, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
             accuracy_m = EXCLUDED.accuracy_m, location_source = EXCLUDED.location_source, is_online = 1,
             last_activity = 'Check-in', captured_at = EXCLUDED.captured_at, updated_at = EXCLUDED.updated_at",
          [(int) $user['id'], (int) $user['company_id'], $siteId, $lat, $lng, $accuracy, now_text(), now_text()]);
    }

    log_audit((int) $user['company_id'], $user, 'ATTENDANCE_CHECK_IN', 'attendance', $id, 'Check-in di site #' . $siteId);

    $warning = null;
    if ($geofenceValid === 0) {
        $warning = "Anda berada {$distance} m dari pusat site (batas {$radius} m). Absensi dicatat sebagai luar radius.";
    }
    json_out([
        'ok' => true,
        'id' => $id,
        'status' => $status,
        'distance_m' => $distance,
        'distanceM' => $distance,
        'is_geofence_valid' => $geofenceValid,
        'isGeofenceValid' => (bool) $geofenceValid,
        'warning' => $warning,
    ]);
});

route('POST', '/attendance/check-out', function (): void {
    $user = require_role(['guard', 'supervisor']);
    $today = today_text();
    $row = one(
        'SELECT * FROM attendance_logs WHERE user_id = ? AND attendance_date = ? AND check_out_at IS NULL ORDER BY id DESC LIMIT 1',
        [(int) $user['id'], $today]
    );
    if ($row === null) {
        fail(404, 'Tidak ada sesi check-in aktif hari ini.');
    }

    $checkOutAt = (new DateTimeImmutable('now', new DateTimeZone('Asia/Jakarta')))->format('H:i:s');
    $location = request_location();
    $lat = $location['lat'] ?? $row['lat'];
    $lng = $location['lng'] ?? $row['lng'];
    q(
        'UPDATE attendance_logs SET check_out_at = ?, lat = ?, lng = ? WHERE id = ?',
        [$checkOutAt, $lat, $lng, (int) $row['id']]
    );
    log_audit((int) $user['company_id'], $user, 'ATTENDANCE_CHECK_OUT', 'attendance', (int) $row['id'], 'Check-out');
    json_out(['ok' => true]);
});

$correctAttendance = function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    $row = one('SELECT * FROM attendance_logs WHERE id = ?', [$id]);
    if ($row === null) {
        fail(404, 'Data absensi tidak ditemukan.');
    }
    $companyId = resolve_company_scope($user);
    if ((int) $row['company_id'] !== $companyId && !is_super_admin($user)) {
        fail(403, 'Akses ditolak.');
    }

    $status = input('status');
    $note = substr((string) (input('note') ?? ''), 0, 500);
    $allowed = ['hadir', 'terlambat', 'izin', 'sakit', 'alpa', 'lembur'];
    if (!is_string($status) || !in_array($status, $allowed, true)) {
        fail(400, 'Status tidak valid.');
    }

    q(
        'UPDATE attendance_logs SET status = ?, corrected_by_name = ?, correction_note = ? WHERE id = ?',
        [$status, $user['full_name'], $note, $id]
    );
    log_audit($companyId, $user, 'ATTENDANCE_CORRECTED', 'attendance', $id, "Koreksi status menjadi {$status}.");
    json_out(['ok' => true]);
};
route('PATCH', '/attendance/{id}/correct', $correctAttendance);
route('POST', '/attendance/{id}/correct', $correctAttendance);

route('GET', '/leaves', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $sql = "SELECT l.*, u.full_name, s.name AS site_name
            FROM leave_requests l
            JOIN users u ON u.id = l.user_id
            JOIN sites s ON s.id = l.site_id
            WHERE l.company_id = ?";
    $params = [$companyId];
    $siteId = resolve_site_scope($user);
    if ($siteId !== null) {
        $sql .= ' AND l.site_id = ?';
        $params[] = $siteId;
    }
    if ($user['role'] === 'guard') {
        $sql .= ' AND l.user_id = ?';
        $params[] = (int) $user['id'];
    }
    $sql .= ' ORDER BY l.id DESC LIMIT 200';
    json_out(['leaves' => all($sql, $params)]);
});

route('POST', '/leaves', function (): void {
    $user = require_role(['guard', 'supervisor', 'company_admin']);
    $leaveType = (string) (input('leaveType') ?? input('leave_type') ?? '');
    $startDate = (string) (input('startDate') ?? input('start_date') ?? '');
    $endDate = (string) (input('endDate') ?? input('end_date') ?? '');
    $reason = trim((string) (input('reason') ?? ''));
    if (!in_array($leaveType, ['izin', 'sakit', 'cuti'], true)) {
        fail(400, 'Jenis izin tidak valid.');
    }
    if ($startDate === '' || $endDate === '' || $reason === '') {
        fail(400, 'Tanggal dan alasan wajib diisi.');
    }

    $id = insert_returning_id(
        "INSERT INTO leave_requests (company_id, site_id, user_id, leave_type, start_date, end_date, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
        [(int) $user['company_id'], (int) ($user['site_id'] ?? 1), (int) $user['id'], $leaveType, $startDate, $endDate, $reason, now_text()]
    );
    log_audit((int) $user['company_id'], $user, 'LEAVE_REQUESTED', 'leave_request', $id, $leaveType);
    json_out(['ok' => true, 'id' => $id], 201);
});

route('PATCH', '/leaves/{id}', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    $status = (string) (input('status') ?? '');
    if (!in_array($status, ['approved', 'rejected'], true)) {
        fail(400, 'Status tidak valid.');
    }
    $row = one('SELECT * FROM leave_requests WHERE id = ?', [$id]);
    if ($row === null) {
        fail(404, 'Pengajuan izin tidak ditemukan.');
    }
    q('UPDATE leave_requests SET status = ?, reviewed_by_name = ? WHERE id = ?', [$status, $user['full_name'], $id]);
    log_audit((int) $user['company_id'], $user, 'LEAVE_REVIEWED', 'leave_request', $id, $status);
    json_out(['ok' => true]);
});

route('POST', '/checkpoints', function (): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $siteId = (int) (input('siteId') ?? input('site_id') ?? 0);
    $code = trim((string) (input('code') ?? ''));
    $name = trim((string) (input('name') ?? ''));
    $radius = (int) (input('radiusM') ?? input('radius_m') ?? 35);
    if ($siteId <= 0 || $code === '' || $name === '') {
        fail(400, 'Site, kode, dan nama checkpoint wajib diisi.');
    }

    $site = one('SELECT id, company_id FROM sites WHERE id = ?', [$siteId]);
    if ($site === null) {
        fail(404, 'Site tidak ditemukan.');
    }
    $companyId = resolve_company_scope($user);
    if ((int) $site['company_id'] !== $companyId && !is_super_admin($user)) {
        fail(403, 'Anda tidak memiliki akses ke site ini.');
    }
    if (one('SELECT id FROM checkpoints WHERE code = ?', [$code]) !== null) {
        fail(409, 'Kode checkpoint sudah digunakan.');
    }

    $loc = request_location();
    $sequence = (int) scalar(
        'SELECT COALESCE(MAX(sequence_order), 0) + 1 FROM checkpoints WHERE site_id = ?',
        [$siteId],
        1
    );

    $id = insert_returning_id(
        'INSERT INTO checkpoints
         (company_id, site_id, code, name, qr_secret, lat, lng, radius_m, sequence_order, is_active, accuracy_m, location_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
        [
            (int) $site['company_id'], $siteId, $code, $name,
            'QRSEC-' . strtoupper(bin2hex(random_bytes(8))),
            $loc['lat'] ?? 0, $loc['lng'] ?? 0,
            $radius > 0 ? $radius : 35, $sequence,
            $loc['accuracyM'] ?? null, $loc ? 'gps' : null,
        ]
    );
    log_audit($companyId, $user, 'CHECKPOINT_CREATED', 'checkpoint', $id, $name);

    $row = one('SELECT * FROM checkpoints WHERE id = ?', [$id]);
    json_out(['ok' => true, 'id' => $id, 'checkpoint' => $row], 201);
});

route('GET', '/checkpoints', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $rows = all(
        'SELECT c.*, s.name AS site_name
         FROM checkpoints c
         JOIN sites s ON s.id = c.site_id
         WHERE c.company_id = ?
         ORDER BY c.site_id, c.sequence_order, c.id',
        [$companyId]
    );
    json_out(['checkpoints' => $rows]);
});

route('GET', '/patrols', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);

    $checkpoints = all(
        'SELECT c.*, s.name AS site_name
         FROM checkpoints c
         JOIN sites s ON s.id = c.site_id
         WHERE c.company_id = ?
         ORDER BY c.site_id, c.sequence_order, c.id',
        [$companyId]
    );
    $routes = all(
        'SELECT r.*, s.name AS site_name
         FROM patrol_routes r
         JOIN sites s ON s.id = r.site_id
         WHERE r.company_id = ?
         ORDER BY r.id',
        [$companyId]
    );
    $logs = all(
        "SELECT p.*, c.name AS checkpoint_name, c.code AS checkpoint_code, u.full_name AS guard_name, s.name AS site_name
         FROM patrol_logs p
         JOIN checkpoints c ON c.id = p.checkpoint_id
         JOIN users u ON u.id = p.user_id
         JOIN sites s ON s.id = p.site_id
         WHERE p.company_id = ?
         ORDER BY p.id DESC LIMIT 200",
        [$companyId]
    );
    foreach ($logs as &$r) {
        $r['id'] = (int) $r['id'];
        $r['distance_m'] = (int) ($r['distance_m'] ?? 0);
    }
    unset($r);

    json_out(['checkpoints' => $checkpoints, 'routes' => $routes, 'logs' => $logs, 'patrols' => $logs]);
});

/**
 * Simpan satu log patroli dari payload flat (dipakai POST /patrols dan /patrols/sync).
 */
function store_patrol_item(array $user, array $item): array
{
    $checkpointId = (int) ($item['checkpointId'] ?? $item['checkpoint_id'] ?? 0);
    $key = (string) ($item['idempotencyKey'] ?? $item['idempotency_key'] ?? bin2hex(random_bytes(16)));
    if ($checkpointId <= 0) {
        return ['idempotencyKey' => $key, 'ok' => false, 'error' => 'Checkpoint tidak valid'];
    }
    $cp = one('SELECT * FROM checkpoints WHERE id = ?', [$checkpointId]);
    if ($cp === null) {
        return ['idempotencyKey' => $key, 'ok' => false, 'error' => 'Checkpoint tidak ditemukan'];
    }
    $existing = one('SELECT id FROM patrol_logs WHERE idempotency_key = ?', [$key]);
    if ($existing !== null) {
        return ['idempotencyKey' => $key, 'ok' => true, 'id' => (int) $existing['id'], 'deduped' => true];
    }

    $loc = read_device_location($item['location'] ?? $item)
        ?? read_device_location([
            'lat' => $item['lat'] ?? null,
            'lng' => $item['lng'] ?? null,
            'accuracyM' => $item['accuracyM'] ?? $item['accuracy_m'] ?? null,
        ]);

    $lat = $loc['lat'] ?? 0.0;
    $lng = $loc['lng'] ?? 0.0;
    $accuracy = $loc['accuracyM'] ?? null;
    $cpLat = (float) ($cp['lat'] ?? 0);
    $cpLng = (float) ($cp['lng'] ?? 0);
    $distance = ($cpLat !== 0.0 && $cpLng !== 0.0 && $loc !== null)
        ? haversine_meters((float) $lat, (float) $lng, $cpLat, $cpLng)
        : 0;
    $status = ($cpLat !== 0.0 && $distance > (int) ($cp['radius_m'] ?? 35)) ? 'out_of_radius' : 'on_time';
    $scannedAt = is_string($item['scannedAt'] ?? null) ? (string) $item['scannedAt'] : now_text();
    $notes = substr((string) ($item['notes'] ?? ''), 0, 1000);
    $photo = trim((string) ($item['photoUrl'] ?? $item['photo_url'] ?? ''));

    $id = insert_returning_id(
        "INSERT INTO patrol_logs
         (company_id, site_id, user_id, checkpoint_id, patrol_route_id, idempotency_key, scanned_at, synced_at, lat, lng, accuracy_m, location_source, distance_m, photo_url, notes, status)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (int) $user['company_id'], (int) $cp['site_id'], (int) $user['id'], $checkpointId, $key,
            $scannedAt, now_text(), $lat, $lng, $accuracy, $loc ? 'gps' : null, $distance,
            $photo !== '' ? $photo : null, $notes !== '' ? $notes : null, $status,
        ]
    );
    log_audit((int) $user['company_id'], $user, 'PATROL_SCANNED', 'patrol_log', $id, (string) ($cp['name'] ?? ('CP#' . $checkpointId)));

    return ['idempotencyKey' => $key, 'ok' => true, 'id' => $id, 'status' => $status, 'distance_m' => $distance, 'distanceM' => $distance];
}

route('POST', '/patrols', function (): void {
    $user = require_role(['guard', 'supervisor']);
    $body = request_body();
    $result = store_patrol_item($user, $body);
    if (($result['ok'] ?? false) !== true) {
        fail(400, (string) ($result['error'] ?? 'Gagal menyimpan patroli.'));
    }
    json_out($result, 201);
});

route('POST', '/patrols/sync', function (): void {
    $user = require_role(['guard', 'supervisor']);
    $raw = input('logs') ?? input('items');
    // Dukungan kiriman tunggal (bukan array) untuk kompatibilitas.
    $items = is_array($raw) ? $raw : [request_body()];
    $results = [];
    foreach ($items as $item) {
        if (is_array($item)) {
            $results[] = store_patrol_item($user, $item);
        }
    }
    json_out(['ok' => true, 'results' => $results, 'synced' => count($results)]);
});
