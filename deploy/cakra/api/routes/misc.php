<?php
/** Chat, shift, kasbon, payroll legacy, admin & architecture routes. */
declare(strict_types=1);

route('GET', '/chat/rooms', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    if (in_array((string) $user['role'], ['guard', 'client'], true)) {
        $rows = all(
            "SELECT DISTINCT r.* FROM chat_rooms r
             WHERE r.company_id = ? AND (r.site_id IS NULL OR r.site_id = ?)
             ORDER BY r.id",
            [$companyId, (int) ($user['site_id'] ?? 0)]
        );
    } else {
        $rows = all('SELECT * FROM chat_rooms WHERE company_id = ? ORDER BY id', [$companyId]);
    }

    foreach ($rows as &$room) {
        $last = one(
            'SELECT body, attachment_url, created_at FROM chat_messages WHERE room_id = ? AND is_moderated = 0 ORDER BY id DESC LIMIT 1',
            [(int) $room['id']]
        );
        $room['last_message'] = $last['body'] ?? 'Belum ada pesan';
        $room['last_at'] = $last['created_at'] ?? null;
        $room['last_attachment_url'] = $last['attachment_url'] ?? null;
        $room['unread_count'] = 0;
        $room['id'] = (int) $room['id'];
    }
    unset($room);

    json_out(['rooms' => $rows]);
});

/**
 * Endpoint pesan per ruang. Dipakai juga oleh /chat/rooms/{id}/messages (compat.php).
 */
function chat_messages_response(array $user, int $roomId): void
{
    $companyId = resolve_company_scope($user);
    $room = one('SELECT * FROM chat_rooms WHERE id = ? AND company_id = ?', [$roomId, $companyId]);
    if ($room === null) {
        fail(404, 'Ruang chat tidak ditemukan.');
    }
    $after = (int) ($_GET['after'] ?? 0);
    $rows = all(
        'SELECT * FROM chat_messages WHERE room_id = ? AND is_moderated = 0 AND id > ? ORDER BY id ASC LIMIT 200',
        [$roomId, $after]
    );
    foreach ($rows as &$row) {
        $row['id'] = (int) $row['id'];
        $row['room_id'] = (int) $row['room_id'];
        $row['sender_id'] = (int) $row['sender_id'];
        $row['is_read'] = (int) $row['is_read'];
        $row['is_moderated'] = (int) $row['is_moderated'];
    }
    unset($row);
    json_out(['messages' => $rows]);
}

function chat_send_response(array $user, int $roomId): void
{
    $companyId = resolve_company_scope($user);
    $messageType = (string) (input('messageType') ?? input('message_type') ?? 'text');
    $body = trim((string) (input('body') ?? ''));
    $room = one('SELECT * FROM chat_rooms WHERE id = ? AND company_id = ?', [$roomId, $companyId]);
    if ($room === null) {
        fail(404, 'Ruang chat tidak ditemukan.');
    }
    if ($body === '' && $messageType === 'text') {
        fail(400, 'Pesan tidak boleh kosong.');
    }

    $location = request_location();
    $attachment = input('attachmentUrl');
    $id = insert_returning_id(
        "INSERT INTO chat_messages (room_id, sender_id, sender_name, sender_role, message_type, body, attachment_url, lat, lng, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)",
        [
            $roomId, (int) $user['id'], $user['full_name'], $user['role'],
            in_array($messageType, ['text', 'photo', 'location'], true) ? $messageType : 'text',
            $body, is_string($attachment) ? $attachment : null,
            $location['lat'] ?? input('lat'), $location['lng'] ?? input('lng'), now_text(),
        ]
    );
    json_out([
        'ok' => true,
        'id' => $id,
        'message' => [
            'id' => $id,
            'room_id' => $roomId,
            'sender_id' => (int) $user['id'],
            'sender_name' => $user['full_name'],
            'sender_role' => $user['role'],
            'message_type' => $messageType,
            'body' => $body,
            'attachment_url' => is_string($attachment) ? $attachment : null,
            'lat' => $location['lat'] ?? input('lat'),
            'lng' => $location['lng'] ?? input('lng'),
            'is_read' => 1,
            'is_moderated' => 0,
            'created_at' => now_text(),
        ],
    ], 201);
}

route('GET', '/chat/messages', function (): void {
    $user = require_auth();
    chat_messages_response($user, (int) ($_GET['roomId'] ?? $_GET['room_id'] ?? 0));
});

route('POST', '/chat/messages', function (): void {
    $user = require_auth();
    chat_send_response($user, (int) (input('roomId') ?? input('room_id') ?? 0));
});

$moderateChatMessage = function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    q('UPDATE chat_messages SET is_moderated = 1, body = ? WHERE id = ?', ['[pesan dihapus oleh moderator]', $id]);
    log_audit(resolve_company_scope($user), $user, 'CHAT_MODERATED', 'chat_message', $id, 'Moderasi pesan');
    json_out(['ok' => true]);
};
route('POST', '/chat/messages/{id}/moderate', $moderateChatMessage);
route('PATCH', '/chat/messages/{id}/moderate', $moderateChatMessage);

route('GET', '/shifts', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);

    $shifts = all('SELECT * FROM shifts WHERE company_id = ? ORDER BY id', [$companyId]);
    $rosters = all(
        "SELECT r.*, u.full_name, sh.code AS shift_code, sh.name AS shift_name, sh.start_time, sh.end_time, s.name AS site_name
         FROM shift_rosters r
         JOIN users u ON u.id = r.user_id
         JOIN shifts sh ON sh.id = r.shift_id
         JOIN sites s ON s.id = r.site_id
         WHERE r.company_id = ?
         ORDER BY r.roster_date DESC, r.id DESC
         LIMIT 300",
        [$companyId]
    );
    $swaps = all(
        "SELECT sw.*, u.full_name AS requester_name, t.full_name AS target_name, r.roster_date, sh.name AS shift_name
         FROM shift_swaps sw
         JOIN users u ON u.id = sw.requester_id
         JOIN users t ON t.id = sw.target_user_id
         JOIN shift_rosters r ON r.id = sw.roster_id
         JOIN shifts sh ON sh.id = r.shift_id
         WHERE sw.company_id = ?
         ORDER BY sw.id DESC",
        [$companyId]
    );
    $personnel = all(
        "SELECT id, full_name, role, site_id FROM users
         WHERE company_id = ? AND role IN ('guard','supervisor') AND is_active = 1
         ORDER BY full_name",
        [$companyId]
    );

    json_out(['shifts' => $shifts, 'rosters' => $rosters, 'swaps' => $swaps, 'personnel' => $personnel]);
});

route('GET', '/shifts/rosters', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $rows = all(
        "SELECT r.*, u.full_name, sh.code AS shift_code, sh.name AS shift_name, sh.start_time, sh.end_time, s.name AS site_name
         FROM shift_rosters r
         JOIN users u ON u.id = r.user_id
         JOIN shifts sh ON sh.id = r.shift_id
         JOIN sites s ON s.id = r.site_id
         WHERE r.company_id = ?
         ORDER BY r.roster_date DESC, r.id DESC
         LIMIT 300",
        [$companyId]
    );
    json_out(['rosters' => $rows]);
});

route('POST', '/shifts/rosters', function (): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $siteId = (int) (input('siteId') ?? 0);
    $userId = (int) (input('userId') ?? 0);
    $shiftId = (int) (input('shiftId') ?? 0);
    $rosterDate = (string) (input('rosterDate') ?? '');
    if ($siteId <= 0 || $userId <= 0 || $shiftId <= 0 || $rosterDate === '') {
        fail(400, 'Lengkapi site, personel, shift, dan tanggal.');
    }
    $conflict = one('SELECT id FROM shift_rosters WHERE user_id = ? AND roster_date = ?', [$userId, $rosterDate]);
    if ($conflict !== null) {
        fail(409, 'Personel sudah memiliki jadwal pada tanggal tersebut.');
    }
    $id = insert_returning_id(
        'INSERT INTO shift_rosters (company_id, site_id, user_id, shift_id, roster_date) VALUES (?, ?, ?, ?, ?)',
        [(int) $user['company_id'], $siteId, $userId, $shiftId, $rosterDate]
    );
    json_out(['ok' => true, 'id' => $id], 201);
});

route('GET', '/shifts/swaps', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);
    $rows = all(
        "SELECT sw.*, u.full_name AS requester_name, t.full_name AS target_name, r.roster_date, sh.name AS shift_name
         FROM shift_swaps sw
         JOIN users u ON u.id = sw.requester_id
         JOIN users t ON t.id = sw.target_user_id
         JOIN shift_rosters r ON r.id = sw.roster_id
         JOIN shifts sh ON sh.id = r.shift_id
         WHERE sw.company_id = ?
         ORDER BY sw.id DESC",
        [$companyId]
    );
    json_out(['swaps' => $rows]);
});

route('POST', '/shifts/swaps', function (): void {
    $user = require_role(['guard', 'supervisor']);
    $targetUserId = (int) (input('targetUserId') ?? 0);
    $rosterId = (int) (input('rosterId') ?? 0);
    $reason = trim((string) (input('reason') ?? ''));
    if ($targetUserId <= 0 || $rosterId <= 0 || $reason === '') {
        fail(400, 'Lengkapi data pengajuan tukar shift.');
    }
    $id = insert_returning_id(
        "INSERT INTO shift_swaps (company_id, requester_id, target_user_id, roster_id, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)",
        [(int) $user['company_id'], (int) $user['id'], $targetUserId, $rosterId, $reason, now_text()]
    );
    json_out(['ok' => true, 'id' => $id], 201);
});

route('PATCH', '/shifts/swaps/{id}', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    $status = (string) (input('status') ?? '');
    if (!in_array($status, ['approved', 'rejected'], true)) {
        fail(400, 'Status tidak valid.');
    }
    $swap = one('SELECT * FROM shift_swaps WHERE id = ?', [$id]);
    if ($swap === null) {
        fail(404, 'Pengajuan tukar shift tidak ditemukan.');
    }
    tx(function () use ($id, $status, $swap, $user): void {
        q('UPDATE shift_swaps SET status = ?, approved_by_name = ? WHERE id = ?', [$status, $user['full_name'], $id]);
        if ($status === 'approved') {
            q('UPDATE shift_rosters SET user_id = ? WHERE id = ?', [(int) $swap['target_user_id'], (int) $swap['roster_id']]);
        }
    });
    json_out(['ok' => true]);
});

route('GET', '/kasbon', function (): void {
    $user = require_auth();
    $companyId = resolve_company_scope($user);

    $sql = "SELECT k.*, u.full_name, s.name AS site_name
            FROM cash_advances k
            JOIN users u ON u.id = k.user_id
            LEFT JOIN sites s ON s.id = u.site_id
            WHERE k.company_id = ?";
    $params = [$companyId];
    if (in_array((string) $user['role'], ['guard', 'supervisor'], true)) {
        $sql .= ' AND k.user_id = ?';
        $params[] = (int) $user['id'];
    }
    $sql .= ' ORDER BY k.id DESC';
    $kasbons = all($sql, $params);

    $baseSalary = (int) scalar('SELECT base_salary FROM users WHERE id = ?', [(int) $user['id']], 5200000);
    $monthPrefix = (new DateTimeImmutable('now', new DateTimeZone('Asia/Jakarta')))->format('Y-m');
    $usedThisMonth = (int) scalar(
        "SELECT COALESCE(SUM(amount), 0) FROM cash_advances WHERE user_id = ? AND created_at LIKE ?",
        [(int) $user['id'], $monthPrefix . '%']
    );

    json_out(['kasbons' => $kasbons, 'baseSalary' => $baseSalary, 'usedThisMonth' => $usedThisMonth]);
});

route('POST', '/kasbon', function (): void {
    $user = require_role(['guard', 'supervisor', 'company_admin']);
    $amount = (int) (input('amount') ?? 0);
    $installments = max(1, min(12, (int) (input('installments') ?? 1)));
    $reason = trim((string) (input('reason') ?? ''));
    if ($amount <= 0 || $reason === '') {
        fail(400, 'Nominal dan alasan kasbon wajib diisi.');
    }
    $id = insert_returning_id(
        "INSERT INTO cash_advances (company_id, user_id, amount, installments, remaining_balance, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)",
        [(int) $user['company_id'], (int) $user['id'], $amount, $installments, $amount, $reason, now_text()]
    );
    json_out(['ok' => true, 'id' => $id], 201);
});

route('PATCH', '/kasbon/{id}', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    $status = (string) (input('status') ?? '');
    if (!in_array($status, ['approved', 'rejected', 'settled', 'supervisor_approved'], true)) {
        fail(400, 'Status tidak valid.');
    }
    q('UPDATE cash_advances SET status = ?, approved_by_name = ? WHERE id = ?', [$status, $user['full_name'], $id]);
    log_audit(resolve_company_scope($user), $user, 'KASBON_UPDATED', 'cash_advance', $id, $status);
    json_out(['ok' => true]);
});

/** Hitung slip payroll legacy (PPh 21 TER & BPJS) untuk satu karyawan. */
function compute_payroll_slip(int $companyId, array $employee, int $monthNumber): array
{
    $baseSalary = (int) ($employee['base_salary'] ?? 5200000);
    $fixedAllowance = (int) ($employee['fixed_allowance'] ?? 750000);
    $ptkp = (string) ($employee['ptkp_status'] ?? 'TK/0');

    $bpjsConfigs = all('SELECT * FROM bpjs_configs WHERE company_id = ?', [$companyId]);
    $hourlyBase = ($baseSalary + $fixedAllowance) / 173;
    $overtimeHours = 0.0;
    $lateDays = 0;
    $absentDays = 0;

    $prefix = sprintf('%04d-%02d', (int) date('Y'), $monthNumber);
    $attend = all(
        'SELECT status, overtime_hours FROM attendance_logs WHERE user_id = ? AND attendance_date LIKE ?',
        [(int) $employee['id'], $prefix . '%']
    );
    foreach ($attend as $row) {
        $overtimeHours += (float) ($row['overtime_hours'] ?? 0);
        if ($row['status'] === 'terlambat') {
            $lateDays++;
        }
        if ($row['status'] === 'alpa') {
            $absentDays++;
        }
    }

    $overtimePay = (int) round($overtimeHours * $hourlyBase * 1.75);
    $lateDeduction = (int) round($lateDays * 35000 + $absentDays * ($baseSalary / 25));
    $fixedBaseForBpjs = $baseSalary + $fixedAllowance;

    $bpjsEmployee = 0;
    $bpjsCompany = 0;
    $breakdown = [];
    foreach ($bpjsConfigs as $cfg) {
        $cap = (int) ($cfg['wage_cap'] ?? 0);
        $capped = $cap > 0 ? min($fixedBaseForBpjs, $cap) : $fixedBaseForBpjs;
        $emp = (int) round($capped * (float) $cfg['employee_rate']);
        $comp = (int) round($capped * (float) $cfg['company_rate']);
        $bpjsEmployee += $emp;
        $bpjsCompany += $comp;
        $breakdown[(string) $cfg['program_code']] = ['employee' => $emp, 'company' => $comp];
    }

    $grossForTax = max(0, $baseSalary + $fixedAllowance + $overtimePay
        + ($breakdown['JKK']['company'] ?? 0)
        + ($breakdown['JKM']['company'] ?? 0)
        + ($breakdown['JKN']['company'] ?? 0)
        - $lateDeduction);

    $category = 'A';
    $cleanPtkp = strtoupper(trim($ptkp));
    if (in_array($cleanPtkp, ['TK/2', 'TK/3', 'K/1', 'K/2'], true)) {
        $category = 'B';
    } elseif ($cleanPtkp === 'K/3') {
        $category = 'C';
    }

    $terRow = one(
        'SELECT * FROM tax_ter_configs WHERE ter_category = ? AND min_gross <= ? AND (max_gross IS NULL OR max_gross >= ?) ORDER BY min_gross DESC LIMIT 1',
        [$category, $grossForTax, $grossForTax]
    );
    $terRate = $terRow ? (float) $terRow['rate_percent'] : 0.0;
    $pph21 = (int) round($grossForTax * ($terRate / 100));

    $kasbon = (int) scalar(
        "SELECT COALESCE(SUM(remaining_balance), 0) FROM cash_advances WHERE user_id = ? AND status IN ('approved','supervisor_approved')",
        [(int) $employee['id']]
    );
    $allowances = $fixedAllowance;
    $grossCash = $baseSalary + $allowances + $overtimePay;
    $net = max(0, $grossCash - $lateDeduction - $bpjsEmployee - $pph21 - $kasbon);

    return [
        'base_salary' => $baseSalary,
        'allowances' => $allowances,
        'overtime_pay' => $overtimePay,
        'late_deduction' => $lateDeduction,
        'bpjs_employee' => $bpjsEmployee,
        'bpjs_company' => $bpjsCompany,
        'pph21_ter' => $pph21,
        'ter_category' => $category,
        'ter_rate_percent' => $terRate,
        'kasbon_deduction' => $kasbon,
        'net_salary' => $net,
    ];
}

route('GET', '/payroll', function (): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $companyId = resolve_company_scope($user);

    $periods = all('SELECT * FROM payroll_periods WHERE company_id = ? ORDER BY id DESC LIMIT 24', [$companyId]);
    $slips = all(
        "SELECT p.*, u.full_name, u.nik, u.ptkp_status, u.role
         FROM payroll_slips p
         JOIN payroll_periods pp ON pp.id = p.payroll_period_id
         JOIN users u ON u.id = p.user_id
         WHERE pp.company_id = ?
         ORDER BY p.id DESC LIMIT 300",
        [$companyId]
    );
    foreach ($slips as &$s) {
        $s['nik'] = mask_nik((string) $s['nik']);
    }
    unset($s);

    json_out([
        'periods' => $periods,
        'slips' => $slips,
        'bpjsConfigs' => all('SELECT * FROM bpjs_configs WHERE company_id = ? ORDER BY id', [$companyId]),
        'terConfigs' => all('SELECT * FROM tax_ter_configs ORDER BY ter_category, min_gross'),
        'kasbons' => all(
            "SELECT k.*, u.full_name FROM cash_advances k JOIN users u ON u.id = k.user_id WHERE k.company_id = ? ORDER BY k.id DESC",
            [$companyId]
        ),
    ]);
});

route('POST', '/payroll/process', function (): void {
    $user = require_role(['super_admin', 'company_admin']);
    $companyId = resolve_company_scope($user);
    $periodMonth = (string) (input('periodMonth') ?? '');
    if (!preg_match('/^\d{4}-\d{2}$/', $periodMonth)) {
        fail(400, 'periodMonth harus berformat YYYY-MM.');
    }
    $monthNumber = (int) substr($periodMonth, 5, 2);

    $period = one('SELECT * FROM payroll_periods WHERE company_id = ? AND period_month = ?', [$companyId, $periodMonth]);
    if ($period === null) {
        $periodId = insert_returning_id(
            "INSERT INTO payroll_periods (company_id, period_month, status) VALUES (?, ?, 'draft')",
            [$companyId, $periodMonth]
        );
    } else {
        if ($period['status'] !== 'draft') {
            fail(409, 'Periode payroll sudah dikunci.');
        }
        $periodId = (int) $period['id'];
    }

    $employees = all(
        "SELECT id, full_name, base_salary, fixed_allowance, ptkp_status FROM users
         WHERE company_id = ? AND role IN ('guard','supervisor') AND is_active = 1 ORDER BY id",
        [$companyId]
    );

    $count = 0;
    tx(function () use ($employees, $companyId, $periodId, $monthNumber, &$count): void {
        q('DELETE FROM payroll_slips WHERE payroll_period_id = ?', [$periodId]);
        foreach ($employees as $employee) {
            $slip = compute_payroll_slip($companyId, $employee, $monthNumber);
            q(
                "INSERT INTO payroll_slips
                 (payroll_period_id, user_id, base_salary, allowances, overtime_pay, late_deduction, bpjs_employee, bpjs_company, pph21_ter, ter_category, ter_rate_percent, kasbon_deduction, net_salary)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    $periodId, (int) $employee['id'], $slip['base_salary'], $slip['allowances'], $slip['overtime_pay'],
                    $slip['late_deduction'], $slip['bpjs_employee'], $slip['bpjs_company'], $slip['pph21_ter'],
                    $slip['ter_category'], $slip['ter_rate_percent'], $slip['kasbon_deduction'], $slip['net_salary'],
                ]
            );
            $count++;
        }
    });

    log_audit($companyId, $user, 'PAYROLL_PROCESSED', 'payroll_period', $periodId, "Proses {$count} slip untuk {$periodMonth}");
    json_out(['ok' => true, 'periodId' => $periodId, 'processed' => $count]);
});

route('POST', '/payroll/periods/{id}/lock', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin']);
    $id = (int) $p[0];
    q("UPDATE payroll_periods SET status = 'locked', locked_at = ?, locked_by_name = ? WHERE id = ? AND status = 'draft'", [now_text(), $user['full_name'], $id]);
    log_audit(resolve_company_scope($user), $user, 'PAYROLL_LOCKED', 'payroll_period', $id, 'Periode dikunci');
    json_out(['ok' => true]);
});

route('PUT', '/payroll/ter/{id}', function (array $p): void {
    require_role(['super_admin', 'company_admin']);
    $id = (int) $p[0];
    $rate = (float) (input('rate_percent') ?? input('ratePercent') ?? 0);
    if ($rate < 0 || $rate > 100) {
        fail(400, 'Tarif TER tidak valid.');
    }
    q('UPDATE tax_ter_configs SET rate_percent = ? WHERE id = ?', [$rate, $id]);
    json_out(['ok' => true]);
});

route('GET', '/admin/overview', function (): void {
    $user = require_role(['super_admin', 'company_admin']);
    $companyId = resolve_company_scope($user);

    $users = all(
        "SELECT u.id, u.company_id, u.site_id, u.nik, u.full_name, u.email, u.phone, u.role, u.ptkp_status,
                u.base_salary, u.fixed_allowance, u.approval_status, u.is_active, u.created_at, s.name AS site_name,
                d.device_model, d.device_fingerprint
         FROM users u
         LEFT JOIN sites s ON s.id = u.site_id
         LEFT JOIN user_devices d ON d.user_id = u.id AND d.is_active = 1
         WHERE u.company_id = ?
         ORDER BY u.id",
        [$companyId]
    );
    foreach ($users as &$row) {
        $row['raw_nik'] = (string) $row['nik'];
        $row['nik'] = mask_nik((string) $row['nik']);
        $row['id'] = (int) $row['id'];
        $row['is_active'] = (int) $row['is_active'];
    }
    unset($row);

    $sites = all('SELECT * FROM sites WHERE company_id = ? ORDER BY id', [$companyId]);
    $auditLogs = all('SELECT * FROM audit_logs WHERE company_id = ? ORDER BY id DESC LIMIT 100', [$companyId]);

    json_out(['users' => $users, 'sites' => $sites, 'auditLogs' => $auditLogs]);
});

route('GET', '/admin/users', function (): void {
    $overviewCompany = resolve_company_scope(require_role(['super_admin', 'company_admin', 'supervisor']));
    $rows = all(
        "SELECT u.id, u.company_id, u.site_id, u.nik, u.full_name, u.email, u.phone, u.role, u.ptkp_status,
                u.base_salary, u.approval_status, u.is_active, u.created_at, s.name AS site_name,
                (SELECT COUNT(*) FROM user_devices d WHERE d.user_id = u.id AND d.is_active = 1) AS device_count
         FROM users u
         LEFT JOIN sites s ON s.id = u.site_id
         WHERE u.company_id = ?
         ORDER BY u.id",
        [$overviewCompany]
    );
    foreach ($rows as &$r) {
        $r['raw_nik'] = (string) $r['nik'];
        $r['nik'] = mask_nik((string) $r['nik']);
        $r['id'] = (int) $r['id'];
    }
    unset($r);
    json_out(['users' => $rows]);
});

route('POST', '/admin/users', function (): void {
    $user = require_role(['super_admin', 'company_admin']);
    $companyId = resolve_company_scope($user);
    $role = (string) (input('role') ?? 'guard');
    if (!in_array($role, ['super_admin', 'company_admin', 'supervisor', 'guard', 'client'], true)) {
        fail(400, 'Role tidak valid.');
    }
    $email = strtolower(trim((string) (input('email') ?? '')));
    $password = (string) (input('password') ?? '');
    $fullName = trim((string) (input('fullName') ?? ''));
    $nik = trim((string) (input('nik') ?? ''));
    if ($email === '' || $fullName === '' || strlen($password) < 8) {
        fail(400, 'Nama, email, dan kata sandi minimal 8 karakter wajib diisi.');
    }
    if (one('SELECT id FROM users WHERE LOWER(email) = ?', [$email]) !== null) {
        fail(409, 'Email sudah terdaftar.');
    }
    $siteId = input('siteId');
    $id = insert_returning_id(
        "INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, approval_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?)",
        [
            $companyId,
            $siteId !== null && $siteId !== '' ? (int) $siteId : null,
            $nik !== '' ? $nik : ('NIK-' . bin2hex(random_bytes(4))),
            $fullName, $email, (string) (input('phone') ?? ''),
            hash_password($password), $role, now_text(),
        ]
    );
    log_audit($companyId, $user, 'USER_CREATED', 'user', $id, "Membuat akun {$fullName} ({$role})");
    json_out(['ok' => true, 'id' => $id], 201);
});

route('PATCH', '/admin/users/{id}', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin']);
    $id = (int) $p[0];
    $target = one('SELECT * FROM users WHERE id = ?', [$id]);
    if ($target === null) {
        fail(404, 'Pengguna tidak ditemukan.');
    }
    $map = [
        'fullName' => 'full_name',
        'nik' => 'nik',
        'email' => 'email',
        'phone' => 'phone',
        'role' => 'role',
        'ptkpStatus' => 'ptkp_status',
        'approvalStatus' => 'approval_status',
    ];
    $sets = [];
    $params = [];
    foreach ($map as $inputKey => $column) {
        if (input($inputKey) !== null) {
            $sets[] = $column . ' = ?';
            $params[] = input($inputKey);
        }
    }
    if (input('siteId') !== null) {
        $sets[] = 'site_id = ?';
        $raw = input('siteId');
        $params[] = $raw === '' || $raw === null ? null : (int) $raw;
    }
    if (input('baseSalary') !== null) {
        $sets[] = 'base_salary = ?';
        $params[] = (int) input('baseSalary');
    }
    if (input('isActive') !== null) {
        $sets[] = 'is_active = ?';
        $params[] = input('isActive') ? 1 : 0;
    }
    if (input('password') !== null && strlen((string) input('password')) >= 8) {
        $sets[] = 'password_hash = ?';
        $params[] = hash_password((string) input('password'));
    }
    if ($sets === []) {
        fail(400, 'Tidak ada data untuk disimpan.');
    }
    $params[] = $id;
    q('UPDATE users SET ' . implode(', ', $sets) . ' WHERE id = ?', $params);
    log_audit(resolve_company_scope($user), $user, 'USER_UPDATED', 'user', $id, 'Data pengguna diperbarui');
    json_out(['ok' => true]);
});

route('DELETE', '/admin/users/{id}', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin']);
    $id = (int) $p[0];
    if ($id === (int) $user['id']) {
        fail(400, 'Tidak dapat menghapus akun sendiri.');
    }
    q('UPDATE users SET is_active = 0 WHERE id = ?', [$id]);
    log_audit(resolve_company_scope($user), $user, 'USER_DEACTIVATED', 'user', $id, 'Pengguna dinonaktifkan');
    json_out(['ok' => true]);
});

route('PATCH', '/admin/users/{id}/approve', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    $status = (string) (input('approvalStatus') ?? '');
    if (!in_array($status, ['approved', 'pending', 'rejected'], true)) {
        fail(400, 'Status persetujuan tidak valid.');
    }
    q('UPDATE users SET approval_status = ? WHERE id = ?', [$status, $id]);
    log_audit(resolve_company_scope($user), $user, 'USER_APPROVAL_UPDATED', 'user', $id, $status);
    json_out(['ok' => true]);
});

route('POST', '/admin/users/{id}/reset-device', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $id = (int) $p[0];
    q('UPDATE user_devices SET is_active = 0 WHERE user_id = ?', [$id]);
    log_audit(resolve_company_scope($user), $user, 'DEVICE_RESET', 'user', $id, 'Device binding direset.');
    json_out(['ok' => true]);
});

route('POST', '/admin/users/{id}/reset-password', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin']);
    $id = (int) $p[0];
    $newPassword = (string) (input('newPassword') ?? input('password') ?? '');
    if (strlen($newPassword) < 8) {
        fail(400, 'Kata sandi baru minimal 8 karakter.');
    }
    q('UPDATE users SET password_hash = ? WHERE id = ?', [hash_password($newPassword), $id]);
    log_audit(resolve_company_scope($user), $user, 'PASSWORD_RESET', 'user', $id, 'Kata sandi direset oleh admin.');
    json_out(['ok' => true]);
});

route('GET', '/admin/sites', function (): void {
    $user = require_role(['super_admin', 'company_admin']);
    $companyId = resolve_company_scope($user);
    json_out(['sites' => all('SELECT * FROM sites WHERE company_id = ? ORDER BY id', [$companyId])]);
});

route('POST', '/admin/sites', function (): void {
    $user = require_role(['super_admin', 'company_admin']);
    $companyId = resolve_company_scope($user);
    $code = trim((string) (input('code') ?? ''));
    $name = trim((string) (input('name') ?? ''));
    $address = trim((string) (input('address') ?? ''));
    if ($code === '' || $name === '') {
        fail(400, 'Kode dan nama site wajib diisi.');
    }
    $id = insert_returning_id(
        'INSERT INTO sites (company_id, code, name, address, timezone, lat, lng, geofence_radius_m, accuracy_m, location_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
            $companyId, $code, $name, $address !== '' ? $address : $name,
            (string) (input('timezone') ?? 'WIB'),
            (float) (input('lat') ?? 0), (float) (input('lng') ?? 0),
            (int) (input('geofenceRadiusM') ?? 150),
            input('accuracyM') !== null ? (float) input('accuracyM') : null,
            'admin_gps',
        ]
    );
    log_audit($companyId, $user, 'SITE_CREATED', 'site', $id, $name);
    json_out(['ok' => true, 'id' => $id], 201);
});

// Compat: /admin/sites/{id}/location
route('PATCH', '/admin/sites/{id}/location', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $siteId = (int) $p[0];
    $lat = (float) (input('lat') ?? 0);
    $lng = (float) (input('lng') ?? 0);
    $radius = (int) (input('radiusM') ?? input('geofence_radius_m') ?? 150);
    if ($siteId <= 0 || abs($lat) > 90 || abs($lng) > 180 || $radius < 10) {
        fail(400, 'Data lokasi/geofence tidak valid.');
    }
    q(
        'UPDATE sites SET lat = ?, lng = ?, geofence_radius_m = ?, accuracy_m = ?, location_source = ? WHERE id = ?',
        [$lat, $lng, $radius, input('accuracyM') !== null ? (float) input('accuracyM') : null, 'admin_gps', $siteId]
    );
    log_audit(resolve_company_scope($user), $user, 'SITE_GEOFENCE_UPDATED', 'site', $siteId, 'Titik pusat diperbarui via GPS.');
    json_out(['ok' => true]);
});

route('PATCH', '/admin/sites/location', function (): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $siteId = (int) (input('siteId') ?? 0);
    $lat = (float) (input('lat') ?? 0);
    $lng = (float) (input('lng') ?? 0);
    $radius = (int) (input('radiusM') ?? input('geofence_radius_m') ?? 150);
    if ($siteId <= 0 || abs($lat) > 90 || abs($lng) > 180 || $radius < 10) {
        fail(400, 'Data lokasi/geofence tidak valid.');
    }
    q(
        'UPDATE sites SET lat = ?, lng = ?, geofence_radius_m = ?, accuracy_m = ?, location_source = ? WHERE id = ?',
        [$lat, $lng, $radius, input('accuracyM') !== null ? (float) input('accuracyM') : null, 'admin_gps', $siteId]
    );
    log_audit(resolve_company_scope($user), $user, 'SITE_GEOFENCE_UPDATED', 'site', $siteId, 'Titik pusat diperbarui via GPS.');
    json_out(['ok' => true]);
});

route('GET', '/admin/audit', function (): void {
    $user = require_role(['super_admin', 'company_admin']);
    $companyId = resolve_company_scope($user);
    json_out(['logs' => all('SELECT * FROM audit_logs WHERE company_id = ? ORDER BY id DESC LIMIT 200', [$companyId])]);
});

route('GET', '/architecture/postgres-schema', function (): void {
    require_role(['super_admin', 'company_admin']);
    $schema = @file_get_contents(API_DIR . '/schema.sql');
    json_out([
        'sql' => $schema === false ? '' : $schema,
        'endpoints' => [
            ['module' => 'Auth', 'method' => 'POST', 'path' => '/api/auth/login', 'desc' => 'Login email/NIK + kata sandi'],
            ['module' => 'Auth', 'method' => 'GET', 'path' => '/api/auth/me', 'desc' => 'Profil & daftar site'],
            ['module' => 'Absensi', 'method' => 'POST', 'path' => '/api/attendance/check-in', 'desc' => 'Check-in dengan selfie & geofence'],
            ['module' => 'Patroli', 'method' => 'POST', 'path' => '/api/patrols/sync', 'desc' => 'Sinkronisasi scan QR checkpoint'],
            ['module' => 'Insiden', 'method' => 'POST', 'path' => '/api/incidents', 'desc' => 'Lapor insiden'],
            ['module' => 'SOS', 'method' => 'POST', 'path' => '/api/sos/trigger', 'desc' => 'Kirim sinyal darurat'],
            ['module' => 'Payroll', 'method' => 'POST', 'path' => '/api/payroll/process', 'desc' => 'Hitung slip PPh 21 TER & BPJS'],
        ],
    ]);
});
