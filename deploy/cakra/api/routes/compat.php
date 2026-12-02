<?php
/**
 * Endpoint kompatibilitas tambahan yang dipakai dashboard/APK:
 * payroll v2, chat per ruang, unggah foto, dan pendaftaran wajah publik.
 */
declare(strict_types=1);

// ---------------------------------------------------------------------------
// Chat per ruang: /chat/rooms/{id}/messages
// ---------------------------------------------------------------------------
route('GET', '/chat/rooms/{id}/messages', function (array $p): void {
    $user = require_auth();
    chat_messages_response($user, (int) $p[0]);
});

route('POST', '/chat/rooms/{id}/messages', function (array $p): void {
    $user = require_auth();
    chat_send_response($user, (int) $p[0]);
});

// ---------------------------------------------------------------------------
// Unggah foto: /uploads -> { url, urls }
// ---------------------------------------------------------------------------
route('POST', '/uploads', function (): void {
    require_auth();
    upload_response(true);
});

// ---------------------------------------------------------------------------
// Pendaftaran wajah (publik, dipakai layar registrasi)
// ---------------------------------------------------------------------------
route('POST', '/public/face-enrollment', function (): void {
    rate_limit('face-enrollment', 20, 60);
    upload_response(false);
});

/**
 * Simpan satu/lebih berkas gambar dari request multipart lalu kembalikan URL.
 */
function upload_response(bool $allowMultiple): void
{
    $files = [];
    foreach (($_FILES ?? []) as $entry) {
        if (!is_array($entry) || !isset($entry['tmp_name'])) {
            continue;
        }
        if (is_array($entry['tmp_name'])) {
            $count = count($entry['tmp_name']);
            for ($i = 0; $i < $count; $i++) {
                $files[] = [
                    'name' => $entry['name'][$i] ?? '',
                    'tmp_name' => $entry['tmp_name'][$i] ?? '',
                    'error' => $entry['error'][$i] ?? UPLOAD_ERR_NO_FILE,
                    'size' => $entry['size'][$i] ?? 0,
                ];
            }
        } else {
            $files[] = $entry;
        }
    }

    $files = array_values(array_filter($files, static fn(array $f): bool => (int) ($f['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_OK));
    if ($files === []) {
        fail(400, 'Berkas foto tidak ditemukan.');
    }
    if (!$allowMultiple && count($files) > 1) {
        $files = [$files[0]];
    }

    $dir = APP_ROOT . '/uploads';
    if (!is_dir($dir) && !@mkdir($dir, 0775, true) && !is_dir($dir)) {
        fail(500, 'Direktori unggahan tidak dapat dibuat.');
    }

    $urls = [];
    foreach ($files as $file) {
        if ((int) ($file['size'] ?? 0) > 8 * 1024 * 1024) {
            fail(400, 'Ukuran foto maksimal 8 MB.');
        }
        $info = @getimagesize((string) $file['tmp_name']);
        if ($info === false) {
            fail(400, 'Berkas harus berupa gambar JPEG/PNG/WebP.');
        }
        $typeMap = [IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_WEBP => 'webp'];
        $ext = $typeMap[(int) $info[2]] ?? '';
        if ($ext === '') {
            fail(400, 'Format gambar tidak didukung.');
        }
        $filename = date('YmdHis') . '-' . bin2hex(random_bytes(8)) . '.' . $ext;
        if (!@move_uploaded_file((string) $file['tmp_name'], $dir . '/' . $filename)) {
            fail(500, 'Gagal menyimpan foto.');
        }
        $urls[] = '/uploads/' . $filename;
    }

    json_out(['url' => $urls[0], 'urls' => $urls]);
}

// ---------------------------------------------------------------------------
// Payroll v2
// ---------------------------------------------------------------------------
function payroll_settings_row(): array
{
    $row = one('SELECT * FROM payroll_settings ORDER BY id LIMIT 1');
    if ($row === null) {
        insert_returning_id(
            'INSERT INTO payroll_settings (hari_kerja_standar, tarif_lembur_default, persen_bpjs_kesehatan, persen_bpjs_tk, progresif_tier_1, progresif_tier_2, progresif_tier_3, batas_maksimal_kasbon_persen, created_at)
             VALUES (26, 25000, 1.0, 3.0, 300000, 150000, 0, 40, ?)',
            [now_text()]
        );
        $row = one('SELECT * FROM payroll_settings ORDER BY id LIMIT 1');
    }
    return $row ?? [];
}

route('GET', '/payroll/v2/settings', function (): void {
    require_role(['super_admin', 'company_admin', 'supervisor']);
    json_out(payroll_settings_row());
});

route('PUT', '/payroll/v2/settings', function (): void {
    $user = require_role(['super_admin', 'company_admin']);
    $settings = payroll_settings_row();
    $fields = ['hari_kerja_standar', 'tarif_lembur_default', 'persen_bpjs_kesehatan', 'persen_bpjs_tk', 'progresif_tier_1', 'progresif_tier_2', 'progresif_tier_3', 'batas_maksimal_kasbon_persen'];
    $sets = [];
    $params = [];
    foreach ($fields as $field) {
        if (input($field) !== null) {
            $sets[] = $field . ' = ?';
            $params[] = input($field);
        }
    }
    if ($sets !== [] && isset($settings['id'])) {
        $params[] = (int) $settings['id'];
        q('UPDATE payroll_settings SET ' . implode(', ', $sets) . ' WHERE id = ?', $params);
    }
    log_audit(resolve_company_scope($user), $user, 'PAYROLL_SETTINGS_UPDATED', 'payroll_settings', (int) ($settings['id'] ?? 1), '');
    json_out(payroll_settings_row());
});

route('GET', '/payroll/v2/master-gaji', function (): void {
    $user = require_role(['super_admin', 'company_admin', 'supervisor']);
    $companyId = resolve_company_scope($user);
    $rows = all(
        "SELECT u.id AS user_id, u.full_name, u.site_id, u.role,
                COALESCE(m.jabatan, CASE WHEN u.role IN ('supervisor','company_admin') THEN 'Danru' ELSE 'Anggota' END) AS jabatan,
                COALESCE(m.gaji_pokok, u.base_salary, 5200000) AS gaji_pokok,
                COALESCE(m.tarif_lembur_per_jam, 25000) AS tarif_lembur_per_jam,
                COALESCE(m.ikut_bpjs, 1) AS ikut_bpjs,
                COALESCE(m.potongan_bpjs_tetap, 0) AS potongan_bpjs_tetap
         FROM users u
         LEFT JOIN master_gaji_karyawan m ON m.user_id = u.id
         WHERE u.company_id = ? AND u.role IN ('guard','supervisor') AND u.is_active = 1
         ORDER BY u.full_name",
        [$companyId]
    );
    json_out($rows);
});

route('PUT', '/payroll/v2/master-gaji/{userId}', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin']);
    $userId = (int) $p[0];
    $jabatan = (string) (input('jabatan') ?? 'Anggota');
    if (!in_array($jabatan, ['Anggota', 'Danru'], true)) {
        fail(400, 'Jabatan tidak valid.');
    }
    $gaji = (int) (input('gaji_pokok') ?? input('gajiPokok') ?? 0);
    if ($gaji <= 0) {
        fail(400, 'Gaji pokok wajib diisi.');
    }
    $ikutBpjsRaw = input('ikut_bpjs') ?? input('ikutBpjs') ?? true;
    $ikutBpjs = ($ikutBpjsRaw === false || $ikutBpjsRaw === 0 || $ikutBpjsRaw === '0' || $ikutBpjsRaw === 'false') ? 0 : 1;

    q(
        "INSERT INTO master_gaji_karyawan (user_id, jabatan, gaji_pokok, tarif_lembur_per_jam, ikut_bpjs, potongan_bpjs_tetap)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET
           jabatan = EXCLUDED.jabatan, gaji_pokok = EXCLUDED.gaji_pokok,
           tarif_lembur_per_jam = EXCLUDED.tarif_lembur_per_jam,
           ikut_bpjs = EXCLUDED.ikut_bpjs, potongan_bpjs_tetap = EXCLUDED.potongan_bpjs_tetap",
        [
            $userId, $jabatan, $gaji,
            (int) (input('tarif_lembur_per_jam') ?? input('tarifLemburPerJam') ?? 25000),
            $ikutBpjs,
            (int) (input('potongan_bpjs_tetap') ?? input('potonganBpjsTetap') ?? 0),
        ]
    );
    log_audit(resolve_company_scope($user), $user, 'MASTER_GAJI_UPDATED', 'user', $userId, $jabatan);
    json_out(['ok' => true]);
});

route('GET', '/payroll/v2/periods', function (): void {
    require_role(['super_admin', 'company_admin', 'supervisor']);
    json_out(all('SELECT * FROM payroll_periode ORDER BY tahun DESC, id DESC LIMIT 60'));
});

/**
 * Bangun ulang detail payroll untuk periode tertentu.
 */
function rebuild_payroll_details(int $periodId, string $bulan, int $tahun, ?string $siteLokasi, int $companyId): int
{
    $settings = payroll_settings_row();
    $monthNumber = (int) $bulan;
    if ($monthNumber < 1 || $monthNumber > 12) {
        $monthNumber = (int) (new DateTimeImmutable('now', new DateTimeZone('Asia/Jakarta')))->format('n');
    }
    $prefix = sprintf('%04d-%02d', $tahun, $monthNumber);

    $employees = all(
        "SELECT u.id, u.full_name, u.base_salary, u.role,
                COALESCE(m.jabatan, CASE WHEN u.role IN ('supervisor','company_admin') THEN 'Danru' ELSE 'Anggota' END) AS jabatan,
                COALESCE(m.gaji_pokok, u.base_salary, 5200000) AS gaji_pokok,
                COALESCE(m.tarif_lembur_per_jam, 25000) AS tarif_lembur_per_jam,
                COALESCE(m.ikut_bpjs, 1) AS ikut_bpjs,
                COALESCE(m.potongan_bpjs_tetap, 0) AS potongan_bpjs_tetap
         FROM users u
         LEFT JOIN master_gaji_karyawan m ON m.user_id = u.id
         WHERE u.company_id = ? AND u.role IN ('guard','supervisor') AND u.is_active = 1
         ORDER BY u.role DESC, u.full_name",
        [$companyId]
    );

    $count = 0;
    q('DELETE FROM payroll_detail WHERE payroll_id = ?', [$periodId]);
    foreach ($employees as $employee) {
        $userId = (int) $employee['id'];
        $hadir = (int) scalar(
            "SELECT COUNT(*) FROM attendance_logs WHERE user_id = ? AND attendance_date LIKE ? AND status IN ('hadir','terlambat','lembur')",
            [$userId, $prefix . '%']
        );
        $jamLembur = (float) scalar(
            'SELECT COALESCE(SUM(overtime_hours), 0) FROM attendance_logs WHERE user_id = ? AND attendance_date LIKE ?',
            [$userId, $prefix . '%']
        );
        $tarif = (int) $employee['tarif_lembur_per_jam'];
        $gajiPokok = (int) $employee['gaji_pokok'];
        $nominalLembur = (int) round($jamLembur * $tarif);
        $progresif = (int) ($employee['jabatan'] === 'Danru'
            ? ($settings['progresif_tier_2'] ?? 150000)
            : ($settings['progresif_tier_1'] ?? 300000));
        $potonganBpjs = ((int) $employee['ikut_bpjs'] === 1) ? (int) $employee['potongan_bpjs_tetap'] : 0;
        $kasbon = (int) scalar(
            "SELECT COALESCE(SUM(remaining_balance), 0) FROM cash_advances WHERE user_id = ? AND status IN ('approved','supervisor_approved')",
            [$userId]
        );
        $thp = max(0, $gajiPokok + $nominalLembur + $progresif - $potonganBpjs - $kasbon);

        q(
            'INSERT INTO payroll_detail (payroll_id, user_id, total_hadir, gaji_absen, total_jam_lembur, nominal_lembur, tunjangan_progresif, potongan_bpjs, potongan_kasbon, total_thp)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$periodId, $userId, $hadir, $gajiPokok, $jamLembur, $nominalLembur, $progresif, $potonganBpjs, $kasbon, $thp]
        );
        $count++;
    }
    return $count;
}

route('POST', '/payroll/v2/periods', function (): void {
    $user = require_role(['super_admin', 'company_admin']);
    $companyId = resolve_company_scope($user);
    $bulan = trim((string) (input('bulan') ?? ''));
    $tahun = (int) (input('tahun') ?? 0);
    $siteLokasi = trim((string) (input('site_lokasi') ?? input('siteLokasi') ?? ''));
    if ($bulan === '' || $tahun < 2020) {
        fail(400, 'Bulan dan tahun wajib diisi.');
    }

    $existing = one(
        'SELECT * FROM payroll_periode WHERE bulan = ? AND tahun = ? AND COALESCE(site_lokasi, \'\') = ? ORDER BY id DESC LIMIT 1',
        [$bulan, $tahun, $siteLokasi]
    );
    if ($existing !== null) {
        if ($existing['status'] === 'FINAL') {
            fail(409, 'Periode ini sudah FINAL.');
        }
        rebuild_payroll_details((int) $existing['id'], $bulan, $tahun, $siteLokasi !== '' ? $siteLokasi : null, $companyId);
        json_out($existing);
    }

    $period = tx(function () use ($bulan, $tahun, $siteLokasi, $companyId): array {
        $id = insert_returning_id(
            "INSERT INTO payroll_periode (bulan, tahun, site_lokasi, status, created_at) VALUES (?, ?, ?, 'DRAFT', ?)",
            [$bulan, $tahun, $siteLokasi !== '' ? $siteLokasi : null, now_text()]
        );
        rebuild_payroll_details($id, $bulan, $tahun, $siteLokasi !== '' ? $siteLokasi : null, $companyId);
        return one('SELECT * FROM payroll_periode WHERE id = ?', [$id]) ?? [];
    });

    log_audit($companyId, $user, 'PAYROLL_PERIOD_CREATED', 'payroll_periode', (int) ($period['id'] ?? 0), "{$bulan}/{$tahun}");
    json_out($period, 201);
});

route('GET', '/payroll/v2/periods/{id}/details', function (array $p): void {
    require_role(['super_admin', 'company_admin', 'supervisor']);
    $periodId = (int) $p[0];
    $period = one('SELECT * FROM payroll_periode WHERE id = ?', [$periodId]);
    if ($period === null) {
        fail(404, 'Periode payroll tidak ditemukan.');
    }
    $details = all(
        "SELECT d.*, u.full_name,
                COALESCE(m.jabatan, CASE WHEN u.role IN ('supervisor','company_admin') THEN 'Danru' ELSE 'Anggota' END) AS jabatan,
                COALESCE(m.gaji_pokok, u.base_salary, d.gaji_absen, 0) AS gaji_pokok,
                COALESCE(m.ikut_bpjs, 1) AS ikut_bpjs
         FROM payroll_detail d
         JOIN users u ON u.id = d.user_id
         LEFT JOIN master_gaji_karyawan m ON m.user_id = d.user_id
         WHERE d.payroll_id = ?
         ORDER BY u.full_name",
        [$periodId]
    );
    foreach ($details as &$row) {
        $row['id'] = (int) $row['id'];
        $row['payroll_id'] = (int) $row['payroll_id'];
        $row['user_id'] = (int) $row['user_id'];
        $row['total_hadir'] = (int) $row['total_hadir'];
        $row['total_jam_lembur'] = (float) $row['total_jam_lembur'];
        foreach (['gaji_absen', 'nominal_lembur', 'tunjangan_progresif', 'potongan_bpjs', 'potongan_kasbon', 'total_thp', 'gaji_pokok', 'ikut_bpjs'] as $field) {
            $row[$field] = (int) ($row[$field] ?? 0);
        }
    }
    unset($row);
    json_out(['period' => $period, 'details' => $details]);
});

route('PUT', '/payroll/v2/details/{id}', function (array $p): void {
    require_role(['super_admin', 'company_admin']);
    $id = (int) $p[0];
    $row = one('SELECT * FROM payroll_detail WHERE id = ?', [$id]);
    if ($row === null) {
        fail(404, 'Detail payroll tidak ditemukan.');
    }
    $tunjangan = (int) (input('tunjangan_progresif') ?? $row['tunjangan_progresif']);
    $kasbon = (int) (input('potongan_kasbon') ?? $row['potongan_kasbon']);
    $thp = max(0, (int) $row['gaji_absen'] + (int) $row['nominal_lembur'] + $tunjangan - (int) $row['potongan_bpjs'] - $kasbon);
    q(
        'UPDATE payroll_detail SET tunjangan_progresif = ?, potongan_kasbon = ?, total_thp = ? WHERE id = ?',
        [$tunjangan, $kasbon, $thp, $id]
    );
    json_out(['ok' => true, 'total_thp' => $thp]);
});

route('POST', '/payroll/v2/periods/{id}/finalize', function (array $p): void {
    $user = require_role(['super_admin', 'company_admin']);
    $id = (int) $p[0];
    $row = one('SELECT * FROM payroll_periode WHERE id = ?', [$id]);
    if ($row === null) {
        fail(404, 'Periode payroll tidak ditemukan.');
    }
    q("UPDATE payroll_periode SET status = 'FINAL' WHERE id = ?", [$id]);
    log_audit(resolve_company_scope($user), $user, 'PAYROLL_FINALIZED', 'payroll_periode', $id, '');
    json_out(['ok' => true, 'status' => 'FINAL']);
});
