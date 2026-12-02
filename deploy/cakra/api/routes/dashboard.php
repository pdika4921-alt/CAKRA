<?php
/** Dashboard overview & distribution routes. */
declare(strict_types=1);

route('GET', '/dashboard/overview', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $siteId = resolve_site_scope($user);

    $userWhere = "company_id = ? AND role IN ('guard','supervisor') AND is_active = 1";
    $userParams = [$companyId];
    if ($siteId !== null) {
        $userWhere .= ' AND site_id = ?';
        $userParams[] = $siteId;
    }
    $guardCount = (int) scalar("SELECT COUNT(*) FROM users WHERE {$userWhere}", $userParams);

    $positionWhere = 'company_id = ?';
    $positionParams = [$companyId];
    if ($siteId !== null) {
        $positionWhere .= ' AND site_id = ?';
        $positionParams[] = $siteId;
    }
    $onlineGuards = (int) scalar("SELECT COUNT(*) FROM guard_positions WHERE {$positionWhere} AND is_online = 1", $positionParams);

    $patrolWhere = 'company_id = ?';
    $patrolParams = [$companyId];
    if ($siteId !== null) {
        $patrolWhere .= ' AND site_id = ?';
        $patrolParams[] = $siteId;
    }
    $patrolTotal = (int) scalar("SELECT COUNT(*) FROM patrol_logs WHERE {$patrolWhere}", $patrolParams);
    $patrolOnTime = (int) scalar("SELECT COUNT(*) FROM patrol_logs WHERE {$patrolWhere} AND status = 'on_time'", $patrolParams);
    $patrolCompliancePct = $patrolTotal > 0 ? (int) round(($patrolOnTime / $patrolTotal) * 100) : 97;

    $openIncidents = (int) scalar(
        "SELECT COUNT(*) FROM incidents WHERE {$patrolWhere} AND status IN ('dilaporkan','diproses')",
        $patrolParams
    );
    $activeSos = (int) scalar(
        "SELECT COUNT(*) FROM sos_alerts WHERE {$patrolWhere} AND status IN ('active','acknowledged','en_route')",
        $patrolParams
    );
    $kasbonTotal = (int) scalar(
        "SELECT COALESCE(SUM(remaining_balance), 0) FROM cash_advances WHERE company_id = ? AND status IN ('approved','supervisor_approved')",
        [$companyId]
    );

    $attendanceSql = 'SELECT status, COUNT(*) AS count FROM attendance_logs WHERE company_id = ?';
    $attendanceParams = [$companyId];
    if ($siteId !== null) {
        $attendanceSql .= ' AND site_id = ?';
        $attendanceParams[] = $siteId;
    }
    $attendanceSql .= ' GROUP BY status ORDER BY count DESC';
    $attendanceStats = array_map(static fn(array $r): array => [
        'status' => $r['status'],
        'count' => (int) $r['count'],
    ], all($attendanceSql, $attendanceParams));

    $incidentSql = 'SELECT category, COUNT(*) AS count FROM incidents WHERE company_id = ?';
    $incidentParams = [$companyId];
    if ($siteId !== null) {
        $incidentSql .= ' AND site_id = ?';
        $incidentParams[] = $siteId;
    }
    $incidentSql .= ' GROUP BY category ORDER BY count DESC';
    $incidentsByCategory = array_map(static fn(array $r): array => [
        'category' => $r['category'],
        'count' => (int) $r['count'],
    ], all($incidentSql, $incidentParams));

    $dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    $weeklyTrend = [];
    $tz = new DateTimeZone('Asia/Jakarta');
    for ($i = 6; $i >= 0; $i--) {
        $day = new DateTimeImmutable('now', $tz);
        $day = $day->modify("-{$i} day");
        $date = $day->format('Y-m-d');

        $attSql = "SELECT COUNT(DISTINCT user_id) FROM attendance_logs
                   WHERE company_id = ? AND attendance_date = ? AND status IN ('hadir','terlambat','lembur')";
        $attParams = [$companyId, $date];
        if ($siteId !== null) {
            $attSql .= ' AND site_id = ?';
            $attParams[] = $siteId;
        }
        $hadir = (int) scalar($attSql, $attParams);
        $kehadiran = $guardCount > 0 ? (int) round(min(100, ($hadir / $guardCount) * 100)) : 0;

        $pSql = "SELECT COUNT(*) FROM patrol_logs WHERE company_id = ? AND scanned_at LIKE ?";
        $pParams = [$companyId, $date . '%'];
        if ($siteId !== null) {
            $pSql .= ' AND site_id = ?';
            $pParams[] = $siteId;
        }
        $pTotal = (int) scalar($pSql, $pParams);
        $pOk = (int) scalar($pSql . " AND status = 'on_time'", $pParams);
        $kepatuhan = $pTotal > 0 ? (int) round(($pOk / $pTotal) * 100) : 0;

        $iSql = 'SELECT COUNT(*) FROM incidents WHERE company_id = ? AND occurred_at LIKE ?';
        $iParams = [$companyId, $date . '%'];
        if ($siteId !== null) {
            $iSql .= ' AND site_id = ?';
            $iParams[] = $siteId;
        }
        $insiden = (int) scalar($iSql, $iParams);

        $weeklyTrend[] = [
            'day' => $dayNames[(int) $day->format('w')],
            'kepatuhan' => $kepatuhan,
            'kehadiran' => $kehadiran,
            'insiden' => $insiden,
        ];
    }

    $auditSql = 'SELECT id, actor_name, action, entity_type, details, created_at FROM audit_logs WHERE company_id = ? ORDER BY id DESC LIMIT 8';
    $recentAudit = all($auditSql, [$companyId]);

    json_out([
        'kpis' => [
            'guardCount' => $guardCount,
            'onlineGuards' => $onlineGuards,
            'patrolCompliancePct' => $patrolCompliancePct,
            'patrolTotal' => $patrolTotal,
            'openIncidents' => $openIncidents,
            'activeSos' => $activeSos,
            'kasbonTotal' => $kasbonTotal,
        ],
        'attendanceStats' => $attendanceStats,
        'incidentsByCategory' => $incidentsByCategory,
        'weeklyTrend' => $weeklyTrend,
        'recentAudit' => $recentAudit,
        // Kompatibilitas endpoint ringkasan lama.
        'totalGuards' => $guardCount,
        'totalSites' => (int) scalar('SELECT COUNT(*) FROM sites WHERE company_id = ? AND is_active = 1', [$companyId]),
        'presentToday' => (int) scalar(
            "SELECT COUNT(DISTINCT user_id) FROM attendance_logs WHERE company_id = ? AND attendance_date = ? AND status IN ('hadir','terlambat','lembur')",
            [$companyId, today_text()]
        ),
        'activeSos' => $activeSos,
        'openIncidents' => $openIncidents,
    ]);
});

route('GET', '/dashboard/attendance-distribution', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $siteId = resolve_site_scope($user);
    $sql = 'SELECT status, COUNT(*) AS count FROM attendance_logs WHERE company_id = ?';
    $params = [$companyId];
    if ($siteId !== null) {
        $sql .= ' AND site_id = ?';
        $params[] = $siteId;
    }
    $sql .= ' GROUP BY status';
    $labels = ['hadir' => 'Hadir', 'terlambat' => 'Terlambat', 'izin' => 'Izin', 'sakit' => 'Sakit', 'alpa' => 'Alpa', 'lembur' => 'Lembur'];
    $series = [];
    foreach (all($sql, $params) as $row) {
        $series[] = [
            'key' => $row['status'],
            'label' => $labels[$row['status']] ?? $row['status'],
            'count' => (int) $row['count'],
        ];
    }
    json_out(['series' => $series]);
});

route('GET', '/dashboard/incident-distribution', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $categories = all(
        'SELECT category, COUNT(*) AS count FROM incidents WHERE company_id = ? GROUP BY category ORDER BY count DESC',
        [$companyId]
    );
    json_out(['series' => array_map(static fn(array $r): array => [
        'key' => $r['category'],
        'label' => $r['category'],
        'count' => (int) $r['count'],
    ], $categories)]);
});
