<?php
/** Incidents, SOS, monitoring and location routes. */
declare(strict_types=1);

route('GET', '/incidents', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $siteId = resolve_site_scope($user);

    $sql = "SELECT i.*, u.full_name AS reporter_name, a.full_name AS assignee_name, s.name AS site_name
            FROM incidents i
            JOIN users u ON u.id = i.reporter_id
            LEFT JOIN users a ON a.id = i.assigned_to
            JOIN sites s ON s.id = i.site_id
            WHERE i.company_id = ?";
    $params = [$companyId];
    if ($siteId !== null) {
        $sql .= ' AND i.site_id = ?';
        $params[] = $siteId;
    }
    $sql .= ' ORDER BY i.id DESC LIMIT 200';

    $rows = all($sql, $params);
    foreach ($rows as &$r) {
        $r['id'] = (int) $r['id'];
        $r['lat'] = $r['lat'] !== null ? (float) $r['lat'] : 0.0;
        $r['lng'] = $r['lng'] !== null ? (float) $r['lng'] : 0.0;
        // Frontend mem-parse string JSON; jangan kirim array.
        $r['photos_json'] = (string) ($r['photos_json'] ?? '[]');
        $r['comments_json'] = (string) ($r['comments_json'] ?? '[]');
    }
    unset($r);

    json_out(['incidents' => $rows]);
});

route('POST', '/incidents', function (): void {
    $user = require_role(['guard', 'supervisor', 'company_admin']);
    $siteId = (int) (input('siteId') ?: ($user['site_id'] ?? 0));
    $title = trim((string) (input('title') ?? ''));
    $category = trim((string) (input('category') ?? 'Lainnya'));
    $severity = (string) (input('severity') ?? 'medium');
    $chronology = trim((string) (input('chronology') ?? ''));
    $witnesses = trim((string) (input('witnesses') ?? ''));
    if ($siteId <= 0 || $title === '' || $chronology === '') {
        fail(400, 'Judul, kronologi, dan site wajib diisi.');
    }
    if (!in_array($severity, ['low', 'medium', 'high', 'critical'], true)) {
        $severity = 'medium';
    }

    $photos = input('photos');
    if (!is_array($photos)) {
        $photos = [];
    }
    $loc = request_location();

    $id = insert_returning_id(
        "INSERT INTO incidents
         (company_id, site_id, reporter_id, title, category, severity, status, chronology, witnesses, lat, lng, accuracy_m, location_source, photos_json, occurred_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'dilaporkan', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (int) $user['company_id'], $siteId, (int) $user['id'], $title, $category, $severity, $chronology, $witnesses,
            $loc['lat'] ?? null, $loc['lng'] ?? null, $loc['accuracyM'] ?? null, $loc ? 'gps' : null,
            json_encode(array_values(array_map('strval', $photos))), now_text(), now_text(),
        ]
    );
    log_audit((int) $user['company_id'], $user, 'INCIDENT_REPORTED', 'incident', $id, $title);
    json_out(['ok' => true, 'id' => $id], 201);
});

route('PATCH', '/incidents/{id}', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    $row = one('SELECT * FROM incidents WHERE id = ?', [$id]);
    if ($row === null) {
        fail(404, 'Insiden tidak ditemukan.');
    }
    $status = (string) (input('status') ?? '');
    if (in_array($status, ['dilaporkan', 'diproses', 'selesai', 'ditutup'], true)) {
        q('UPDATE incidents SET status = ? WHERE id = ?', [$status, $id]);
    }
    $assignedTo = input('assignedTo');
    if (is_numeric($assignedTo)) {
        q('UPDATE incidents SET assigned_to = ? WHERE id = ?', [(int) $assignedTo, $id]);
    }
    log_audit((int) $user['company_id'], $user, 'INCIDENT_UPDATED', 'incident', $id, $status);
    json_out(['ok' => true]);
});

route('POST', '/incidents/{id}/comments', function (array $p): void {
    $user = require_auth();
    $id = (int) $p[0];
    $comment = trim((string) (input('text') ?? input('comment') ?? ''));
    if ($comment === '') {
        fail(400, 'Komentar wajib diisi.');
    }
    $row = one('SELECT * FROM incidents WHERE id = ?', [$id]);
    if ($row === null) {
        fail(404, 'Insiden tidak ditemukan.');
    }
    $comments = json_decode((string) ($row['comments_json'] ?? '[]'), true);
    if (!is_array($comments)) {
        $comments = [];
    }
    $comments[] = ['at' => now_text(), 'by' => $user['full_name'], 'text' => $comment];
    q('UPDATE incidents SET comments_json = ? WHERE id = ?', [json_encode($comments), $id]);
    json_out(['ok' => true]);
});

route('GET', '/sos/active', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $siteId = resolve_site_scope($user);
    $sql = "SELECT s.*, u.full_name AS guard_name, u.phone AS guard_phone, st.name AS site_name
            FROM sos_alerts s
            JOIN users u ON u.id = s.user_id
            JOIN sites st ON st.id = s.site_id
            WHERE s.company_id = ? AND s.status IN ('active','acknowledged','en_route')";
    $params = [$companyId];
    if ($siteId !== null) {
        $sql .= ' AND s.site_id = ?';
        $params[] = $siteId;
    }
    $sql .= ' ORDER BY s.id DESC LIMIT 50';
    json_out(['alerts' => all($sql, $params)]);
});

route('GET', '/sos/history', function (): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $companyId = resolve_company_scope($user);
    $rows = all(
        "SELECT s.*, u.full_name AS guard_name, u.phone AS guard_phone, st.name AS site_name
         FROM sos_alerts s
         JOIN users u ON u.id = s.user_id
         JOIN sites st ON st.id = s.site_id
         WHERE s.company_id = ? AND s.status = 'resolved'
         ORDER BY s.id DESC LIMIT 100",
        [$companyId]
    );
    json_out(['alerts' => $rows]);
});

route('POST', '/sos/trigger', function (): void {
    $user = require_auth();
    if ((string) $user['role'] === 'client') {
        fail(403, 'Akun klien tidak dapat memicu SOS.');
    }
    $siteId = (int) (input('siteId') ?: ($user['site_id'] ?? 0));
    if ($siteId <= 0) {
        fail(400, 'Site wajib dipilih.');
    }
    $loc = request_location();
    if ($loc === null) {
        fail(400, 'Lokasi perangkat tidak tersedia.');
    }
    $note = substr((string) (input('note') ?? ''), 0, 500);

    $id = insert_returning_id(
        "INSERT INTO sos_alerts (company_id, site_id, user_id, lat, lng, accuracy_m, location_source, status, escalation_level, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'gps', 'active', 1, ?, ?)",
        [(int) $user['company_id'], $siteId, (int) $user['id'], $loc['lat'], $loc['lng'], $loc['accuracyM'], $note !== '' ? $note : null, now_text()]
    );
    log_audit((int) $user['company_id'], $user, 'SOS_TRIGGERED', 'sos_alert', $id, $note);
    json_out(['ok' => true, 'id' => $id], 201);
});

route('PATCH', '/sos/{id}/status', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    $status = (string) (input('status') ?? '');
    $allowed = ['acknowledged', 'en_route', 'resolved'];
    if (!in_array($status, $allowed, true)) {
        fail(400, 'Status tidak valid.');
    }
    $row = one('SELECT * FROM sos_alerts WHERE id = ?', [$id]);
    if ($row === null) {
        fail(404, 'SOS tidak ditemukan.');
    }
    $fields = ['status = ?'];
    $params = [$status];
    if ($status === 'acknowledged') {
        $fields[] = 'acknowledged_by_name = ?';
        $params[] = $user['full_name'];
        $fields[] = 'acknowledged_at = ?';
        $params[] = now_text();
    }
    if ($status === 'resolved') {
        $fields[] = 'resolved_by_name = ?';
        $params[] = $user['full_name'];
        $fields[] = 'resolved_at = ?';
        $params[] = now_text();
        $fields[] = 'resolution_note = ?';
        $params[] = substr((string) (input('resolutionNote') ?? ''), 0, 500);
    }
    $params[] = $id;
    q('UPDATE sos_alerts SET ' . implode(', ', $fields) . ' WHERE id = ?', $params);
    log_audit((int) $user['company_id'], $user, 'SOS_STATUS_UPDATED', 'sos_alert', $id, $status);
    json_out(['ok' => true]);
});

route('GET', '/monitoring/live', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $siteId = resolve_site_scope($user);

    $guardSql = "SELECT u.id AS user_id, u.full_name, u.role, u.phone, s.name AS site_name,
                        COALESCE(gp.lat, s.lat) AS lat, COALESCE(gp.lng, s.lng) AS lng,
                        gp.battery_level, COALESCE(gp.is_online, 0) AS is_online,
                        COALESCE(gp.last_activity, 'Belum ada aktivitas') AS last_activity,
                        COALESCE(gp.updated_at, u.created_at) AS updated_at
                 FROM users u
                 LEFT JOIN guard_positions gp ON gp.user_id = u.id
                 LEFT JOIN sites s ON s.id = COALESCE(gp.site_id, u.site_id)
                 WHERE u.company_id = ? AND u.is_active = 1
                   AND u.role IN ('guard','supervisor')";
    $guardParams = [$companyId];
    if ($siteId !== null) {
        $guardSql .= ' AND COALESCE(gp.site_id, u.site_id) = ?';
        $guardParams[] = $siteId;
    }
    $guardSql .= ' ORDER BY u.full_name';

    $cpSql = 'SELECT c.id, c.code, c.name, c.lat, c.lng, c.radius_m FROM checkpoints c WHERE c.company_id = ?';
    $cpParams = [$companyId];
    if ($siteId !== null) {
        $cpSql .= ' AND c.site_id = ?';
        $cpParams[] = $siteId;
    }

    $siteSql = 'SELECT id, name, lat, lng, geofence_radius_m FROM sites WHERE company_id = ? AND is_active = 1';
    $siteParams = [$companyId];
    if ($siteId !== null) {
        $siteSql .= ' AND id = ?';
        $siteParams[] = $siteId;
    }

    $incidentSql = "SELECT id, title, severity, status, lat, lng FROM incidents
                    WHERE company_id = ? AND status IN ('dilaporkan','diproses')";
    $incidentParams = [$companyId];
    if ($siteId !== null) {
        $incidentSql .= ' AND site_id = ?';
        $incidentParams[] = $siteId;
    }

    $sosSql = "SELECT s.id, u.full_name AS guard_name, u.phone AS guard_phone, st.name AS site_name,
                      s.lat, s.lng, s.status, s.escalation_level, s.accuracy_m, s.note, s.created_at,
                      s.acknowledged_by_name, s.resolved_by_name, s.resolution_note
               FROM sos_alerts s
               JOIN users u ON u.id = s.user_id
               JOIN sites st ON st.id = s.site_id
               WHERE s.company_id = ?";
    $sosParams = [$companyId];
    if ($siteId !== null) {
        $sosSql .= ' AND s.site_id = ?';
        $sosParams[] = $siteId;
    }
    $sosSql .= ' ORDER BY s.id DESC LIMIT 100';

    $playbackSql = "SELECT p.id, p.lat, p.lng, p.scanned_at, p.status, c.name AS checkpoint_name, u.full_name AS guard_name
                    FROM patrol_logs p
                    JOIN checkpoints c ON c.id = p.checkpoint_id
                    JOIN users u ON u.id = p.user_id
                    WHERE p.company_id = ?";
    $playbackParams = [$companyId];
    if ($siteId !== null) {
        $playbackSql .= ' AND p.site_id = ?';
        $playbackParams[] = $siteId;
    }
    $playbackSql .= ' ORDER BY p.id DESC LIMIT 100';

    json_out([
        'guards' => all($guardSql, $guardParams),
        'checkpoints' => all($cpSql, $cpParams),
        'sites' => all($siteSql, $siteParams),
        'incidents' => all($incidentSql, $incidentParams),
        'sosAlerts' => all($sosSql, $sosParams),
        'patrolPlayback' => all($playbackSql, $playbackParams),
        'positions' => all($guardSql, $guardParams),
    ]);
});

route('POST', '/monitoring/position', function (): void {
    $user = require_role(['guard', 'supervisor']);
    $siteId = (int) (input('siteId') ?: ($user['site_id'] ?? 0));
    $loc = request_location();
    if ($siteId <= 0) {
        fail(400, 'Site wajib dipilih.');
    }
    if ($loc === null) {
        fail(400, 'Lokasi tidak valid.');
    }

    $now = now_text();
    $lastActivity = substr((string) (input('lastActivity') ?? 'Shift patrol'), 0, 200);
    q("INSERT INTO guard_positions (user_id, company_id, site_id, lat, lng, battery_level, accuracy_m, location_source, is_online, last_activity, captured_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'gps', 1, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         company_id = EXCLUDED.company_id, site_id = EXCLUDED.site_id, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
         battery_level = EXCLUDED.battery_level, accuracy_m = EXCLUDED.accuracy_m, location_source = EXCLUDED.location_source,
         is_online = 1, last_activity = EXCLUDED.last_activity, captured_at = EXCLUDED.captured_at, updated_at = EXCLUDED.updated_at",
       [(int) $user['id'], (int) $user['company_id'], $siteId, $loc['lat'], $loc['lng'], (int) (input('batteryLevel') ?? 80), $loc['accuracyM'], $lastActivity, $now, $now]);
    json_out(['ok' => true]);
});

route('GET', '/locations/recent', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $rows = all(
        "SELECT gp.user_id, gp.company_id, gp.site_id, gp.lat, gp.lng, gp.accuracy_m, gp.location_source, gp.updated_at AS recorded_at, u.full_name AS user_name
         FROM guard_positions gp
         JOIN users u ON u.id = gp.user_id
         WHERE gp.company_id = ?
         ORDER BY gp.updated_at DESC
         LIMIT 300",
        [$companyId]
    );
    json_out(['rows' => $rows]);
});
