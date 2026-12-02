<?php
/** Authentication, bootstrap and self-registration routes. */

declare(strict_types=1);

route('GET', '/auth/bootstrap-status', function (): void {
    $envPass = trim((string) env('ADMIN_BOOTSTRAP_PASSCODE', ''));
    $admin = one("SELECT id, email, password_hash FROM users WHERE email = 'admin@aplikasipatroli.id'");
    json_out([
        'needsAdminClaim' => $envPass === '' && $admin !== null && empty($admin['password_hash']),
        'hasEnvBootstrap' => $envPass !== '',
        'adminEmail' => $admin['email'] ?? 'admin@aplikasipatroli.id',
    ]);
});

route('POST', '/auth/claim-admin', function (): void {
    rate_limit('claim-admin', 10, 60);
    $envPass = trim((string) env('ADMIN_BOOTSTRAP_PASSCODE', ''));
    if ($envPass !== '') {
        fail(409, 'Passcode admin dikelola melalui konfigurasi lingkungan server.');
    }

    $password = input('password');
    $fingerprint = substr((string) (input('deviceFingerprint') ?: 'WEB-ADMIN-CONSOLE'), 0, 120);
    $deviceModel = substr((string) (input('deviceModel') ?: 'Web Command Center'), 0, 100);
    if (!is_string($password) || strlen($password) < 8) {
        fail(400, 'Kata sandi awal Admin minimal 8 karakter.');
    }

    $admin = one(
        "SELECT id, company_id, site_id, nik, full_name, email, role, password_hash
         FROM users WHERE email = 'admin@aplikasipatroli.id'"
    );
    if ($admin === null) {
        fail(404, 'Akun Super Admin tidak ditemukan.');
    }
    if (!empty($admin['password_hash'])) {
        fail(409, 'Akun Super Admin sudah diklaim. Silakan login seperti biasa.');
    }

    $userId = (int) $admin['id'];
    $sessionId = bin2hex(random_bytes(16));
    $expiresAt = now_ms() + 12 * 60 * 60 * 1000;

    try {
        tx(function () use ($password, $userId, $fingerprint, $deviceModel, $sessionId, $expiresAt, $admin): void {
            $stmt = q(
                'UPDATE users SET password_hash = ? WHERE id = ? AND password_hash IS NULL',
                [hash_password($password), $userId]
            );
            if ($stmt->rowCount() === 0) {
                throw new RuntimeException('ALREADY_CLAIMED');
            }
            q(
                "INSERT INTO user_devices (user_id, device_fingerprint, device_model, os_version)
                 VALUES (?, ?, ?, 'Browser')",
                [$userId, $fingerprint, $deviceModel]
            );
            q(
                'INSERT INTO sessions (id, user_id, device_fingerprint, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
                [$sessionId, $userId, $fingerprint, $expiresAt, now_text()]
            );
            log_audit((int) $admin['company_id'], $admin, 'ADMIN_CLAIMED', 'user', $userId, 'Klaim kata sandi awal Super Admin berhasil.');
        });
    } catch (Throwable $e) {
        if ($e->getMessage() === 'ALREADY_CLAIMED') {
            fail(409, 'Akun Super Admin sudah diklaim sebelumnya.');
        }
        throw $e;
    }

    $token = sign_token([
        'sessionId' => $sessionId,
        'userId' => $userId,
        'companyId' => (int) $admin['company_id'],
        'role' => $admin['role'],
    ]);

    json_out([
        'token' => $token,
        'user' => [
            'id' => $userId,
            'company_id' => (int) $admin['company_id'],
            'site_id' => $admin['site_id'] !== null ? (int) $admin['site_id'] : null,
            'nik' => mask_nik((string) $admin['nik']),
            'full_name' => $admin['full_name'],
            'email' => $admin['email'],
            'role' => $admin['role'],
        ],
    ]);
});

route('POST', '/auth/trial-login', function (): void {
    rate_limit('trial-login', 12, 60);
    $trialAccounts = [
        'owner@cakra.id' => ['role' => 'super_admin', 'name' => 'Owner Trial Cakra'],
        'admin@cakra.id' => ['role' => 'company_admin', 'name' => 'Admin Trial Cakra'],
        'komandan@cakra.id' => ['role' => 'supervisor', 'name' => 'Komandan Trial Cakra'],
        'petugas@cakra.id' => ['role' => 'guard', 'name' => 'Petugas Trial Cakra'],
    ];
    $email = strtolower(trim((string) input('email', '')));
    $trial = $trialAccounts[$email] ?? null;
    if ($trial === null) {
        fail(400, 'Akun trial tidak tersedia.');
    }

    $company = one('SELECT id FROM companies ORDER BY id LIMIT 1');
    $site = $company ? one('SELECT id FROM sites WHERE company_id = ? AND is_active = 1 ORDER BY id LIMIT 1', [(int) $company['id']]) : null;
    if ($company === null || $site === null) {
        fail(503, 'Data perusahaan/site trial belum tersedia.');
    }

    $user = one(
        'SELECT id, company_id, site_id, nik, full_name, email, role, approval_status, is_active FROM users WHERE email = ?',
        [$email]
    );
    if ($user === null) {
        $userId = insert_returning_id(
            "INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, approval_status, created_at)
             VALUES (?, ?, ?, ?, ?, '', ?, ?, 'approved', ?)",
            [
                (int) $company['id'],
                (int) $site['id'],
                'TRIAL-' . $trial['role'],
                $trial['name'],
                $email,
                hash_password(bin2hex(random_bytes(16))),
                $trial['role'],
                now_text(),
            ]
        );
        $user = one(
            'SELECT id, company_id, site_id, nik, full_name, email, role, approval_status, is_active FROM users WHERE id = ?',
            [$userId]
        );
    }
    if ($user === null) {
        fail(500, 'Gagal menyiapkan akun trial.');
    }

    $fingerprint = substr((string) (input('deviceFingerprint') ?: 'TRIAL-WEB'), 0, 120);
    $sessionId = bin2hex(random_bytes(16));
    $expiresAt = now_ms() + 2 * 60 * 60 * 1000;
    q(
        'INSERT INTO sessions (id, user_id, device_fingerprint, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
        [$sessionId, (int) $user['id'], $fingerprint, $expiresAt, now_text()]
    );

    json_out([
        'token' => sign_token([
            'sessionId' => $sessionId,
            'userId' => (int) $user['id'],
            'companyId' => (int) $user['company_id'],
            'role' => $user['role'],
        ]),
        'trial' => true,
        'role' => $user['role'],
        'message' => 'Mode trial aktif. Data dan akses bersifat simulasi.',
    ]);
});

route('POST', '/auth/login', function (): void {
    rate_limit('login', 20, 60);
    $identifier = input('identifier') ?? input('savedIdentifier');
    $password = input('password') ?? input('savedPassword');
    if (!is_string($identifier) || $identifier === '' || !is_string($password) || $password === '') {
        fail(400, 'Email/NIK dan kata sandi wajib diisi.');
    }

    $cleanId = strtolower(trim($identifier));
    $user = one(
        'SELECT id, company_id, site_id, nik, full_name, email, role, password_hash, approval_status, is_active
         FROM users WHERE LOWER(email) = ? OR nik = ?',
        [$cleanId, trim($identifier)]
    );

    if ($user === null) {
        fail(401, 'Kredensial tidak valid.');
    }
    if ($user['approval_status'] === 'pending') {
        fail(403, 'Akun Anda masih menunggu persetujuan Admin Perusahaan.');
    }
    if ((int) $user['is_active'] !== 1 || $user['approval_status'] === 'rejected') {
        fail(403, 'Akun dinonaktifkan.');
    }

    $envPass = trim((string) env('ADMIN_BOOTSTRAP_PASSCODE', ''));
    $validPass = false;
    if ($envPass !== '' && strtolower((string) $user['email']) === 'admin@aplikasipatroli.id') {
        $validPass = hash_equals($envPass, $password);
    } else {
        $validPass = verify_password($password, (string) ($user['password_hash'] ?? ''));
    }

    if (!$validPass) {
        fail(401, 'Email/NIK atau kata sandi salah.');
    }

    $fingerprint = substr((string) (input('deviceFingerprint') ?: 'WEB-BROWSER'), 0, 120);
    $deviceModel = substr((string) (input('deviceModel') ?: 'Web Browser'), 0, 100);

    $activeDevice = one(
        'SELECT id, device_fingerprint, device_model FROM user_devices WHERE user_id = ? AND is_active = 1',
        [(int) $user['id']]
    );
    if ($activeDevice !== null && $activeDevice['device_fingerprint'] !== $fingerprint) {
        if (in_array((string) $user['role'], ['guard', 'supervisor'], true)) {
            fail(403, 'Perangkat ditolak: akun terikat pada perangkat ' . $activeDevice['device_model'] . '. Hubungi Admin untuk reset device binding.');
        }
    } elseif ($activeDevice === null) {
        q(
            "INSERT INTO user_devices (user_id, device_fingerprint, device_model, os_version, bound_at, last_seen_at)
             VALUES (?, ?, ?, 'Web/Mobile', ?, ?)",
            [(int) $user['id'], $fingerprint, $deviceModel, now_text(), now_text()]
        );
    } else {
        q('UPDATE user_devices SET last_seen_at = ? WHERE id = ?', [now_text(), (int) $activeDevice['id']]);
    }

    $sessionId = bin2hex(random_bytes(16));
    $expiresAt = now_ms() + 12 * 60 * 60 * 1000;
    q(
        'INSERT INTO sessions (id, user_id, device_fingerprint, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
        [$sessionId, (int) $user['id'], $fingerprint, $expiresAt, now_text()]
    );

    log_audit((int) $user['company_id'], $user, 'LOGIN_SUCCESS', 'user', (int) $user['id'], 'Login dari perangkat ' . $fingerprint);

    json_out([
        'token' => sign_token([
            'sessionId' => $sessionId,
            'userId' => (int) $user['id'],
            'companyId' => (int) $user['company_id'],
            'role' => $user['role'],
        ]),
        'user' => [
            'id' => (int) $user['id'],
            'company_id' => (int) $user['company_id'],
            'site_id' => $user['site_id'] !== null ? (int) $user['site_id'] : null,
            'nik' => mask_nik((string) $user['nik']),
            'full_name' => $user['full_name'],
            'email' => $user['email'],
            'role' => $user['role'],
        ],
    ]);
});

route('POST', '/auth/register', function (): void {
    rate_limit('register', 10, 60);
    $nik = (string) (input('nik', '') ?? '');
    $fullName = (string) (input('fullName', '') ?? '');
    $email = strtolower(trim((string) (input('email', '') ?? '')));
    $password = (string) (input('password', '') ?? '');
    $phone = trim((string) (input('phone', '') ?? ''));
    $biometricConsent = input('biometricConsent');
    $faceEnrollmentUrl = input('faceEnrollmentUrl');
    $faceEmbedding = input('faceEmbedding');

    if ($nik === '' || $fullName === '' || $email === '' || strlen($password) < 8) {
        fail(400, 'Lengkapi NIK, nama, email, dan kata sandi minimal 8 karakter.');
    }
    if (!$biometricConsent) {
        fail(400, 'Persetujuan pemrosesan data biometrik & lokasi (UU PDP) wajib dicentang.');
    }
    if (!is_string($faceEnrollmentUrl) || !preg_match('#^/uploads/[A-Za-z0-9._-]+$#', $faceEnrollmentUrl)) {
        fail(400, 'Pendaftaran wajib menyertakan hasil scan wajah dari kamera.');
    }
    if (!is_array($faceEmbedding) || count($faceEmbedding) !== 128) {
        fail(400, 'Data biometrik wajah tidak valid. Silakan ulangi scan wajah.');
    }
    foreach ($faceEmbedding as $value) {
        if (!is_numeric($value) || !is_finite((float) $value)) {
            fail(400, 'Data biometrik wajah tidak valid. Silakan ulangi scan wajah.');
        }
    }
    if (one('SELECT id FROM users WHERE LOWER(email) = ?', [$email]) !== null) {
        fail(409, 'Email sudah terdaftar.');
    }

    $companyId = (int) (input('companyId') ?: 1);
    $siteId = input('siteId') ? (int) input('siteId') : 1;

    $userId = insert_returning_id(
        "INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, biometric_consent_at, face_enrollment_url, face_embedding, approval_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'guard', ?, ?, ?, 'pending', ?)",
        [
            $companyId,
            $siteId,
            trim($nik),
            trim($fullName),
            $email,
            $phone,
            hash_password($password),
            now_text(),
            $faceEnrollmentUrl,
            json_encode(array_map('floatval', $faceEmbedding)),
            now_text(),
        ]
    );

    log_audit($companyId, null, 'SELF_REGISTER_PENDING', 'user', $userId, "Pendaftaran mandiri oleh {$fullName} menunggu persetujuan Admin.");

    json_out(['message' => 'Registrasi berhasil dikirim. Menunggu persetujuan Admin Perusahaan sebelum dapat masuk.'], 201);
});

route('POST', '/auth/logout', function (): void {
    [, $sessionId] = auth_context();
    q('DELETE FROM sessions WHERE id = ?', [$sessionId]);
    json_out(['ok' => true]);
});

route('GET', '/auth/me', function (): void {
    $user = require_auth();
    $companyId = (int) $user['company_id'];
    $isSuper = is_super_admin($user);

    $companies = $isSuper
        ? all('SELECT id, code, name, sos_escalation_minutes FROM companies ORDER BY id')
        : all('SELECT id, code, name, sos_escalation_minutes FROM companies WHERE id = ?', [$companyId]);

    if ($isSuper) {
        $sites = all('SELECT * FROM sites WHERE is_active = 1 ORDER BY id');
    } elseif (!empty($user['site_id']) && in_array((string) $user['role'], ['client', 'guard'], true)) {
        $sites = all('SELECT * FROM sites WHERE company_id = ? AND id = ? AND is_active = 1', [$companyId, (int) $user['site_id']]);
    } else {
        $sites = all('SELECT * FROM sites WHERE company_id = ? AND is_active = 1 ORDER BY id', [$companyId]);
    }

    foreach ($companies as &$company) {
        $company['id'] = (int) $company['id'];
        $company['sos_escalation_minutes'] = (int) $company['sos_escalation_minutes'];
    }
    unset($company);

    foreach ($sites as &$site) {
        $site['id'] = (int) $site['id'];
        $site['company_id'] = (int) $site['company_id'];
        $site['lat'] = (float) $site['lat'];
        $site['lng'] = (float) $site['lng'];
        $site['geofence_radius_m'] = (int) $site['geofence_radius_m'];
        if (array_key_exists('accuracy_m', $site)) {
            $site['accuracy_m'] = $site['accuracy_m'] !== null ? (float) $site['accuracy_m'] : null;
        }
        if (array_key_exists('is_active', $site)) {
            $site['is_active'] = (int) $site['is_active'];
        }
    }
    unset($site);

    $publicUser = [
        'id' => (int) $user['id'],
        'company_id' => $companyId,
        'site_id' => $user['site_id'] !== null ? (int) $user['site_id'] : null,
        'nik' => mask_nik((string) $user['nik']),
        'full_name' => $user['full_name'],
        'email' => $user['email'],
        'role' => $user['role'],
    ];

    json_out(['user' => $publicUser, 'companies' => $companies, 'sites' => $sites]);
});

route('POST', '/auth/change-pin', function (): void {
    $user = require_auth();
    $pin = (string) (input('pin', '') ?? '');
    if (!preg_match('/^\d{6}$/', $pin)) {
        fail(400, 'PIN harus terdiri dari 6 digit.');
    }
    q('UPDATE users SET pin_hash = ? WHERE id = ?', [hash_password($pin), (int) $user['id']]);
    json_out(['ok' => true, 'message' => 'PIN berhasil disimpan.']);
});

route('POST', '/auth/change-password', function (): void {
    $user = require_auth();
    $currentPassword = (string) (input('currentPassword') ?? '');
    $newPassword = (string) (input('newPassword') ?? '');
    if (strlen($newPassword) < 8) {
        fail(400, 'Kata sandi baru minimal 8 karakter.');
    }
    $row = one('SELECT password_hash FROM users WHERE id = ?', [(int) $user['id']]);
    // Profil APK hanya mengirim kata sandi baru. Verifikasi kata sandi lama
    // hanya dilakukan bila klien memang mengirimkannya.
    if ($currentPassword !== '' && $row !== null && !empty($row['password_hash']) && !verify_password($currentPassword, (string) $row['password_hash'])) {
        fail(401, 'Kata sandi saat ini tidak sesuai.');
    }
    q('UPDATE users SET password_hash = ? WHERE id = ?', [hash_password($newPassword), (int) $user['id']]);
    log_audit((int) $user['company_id'], $user, 'PASSWORD_CHANGED', 'user', (int) $user['id'], 'Pengguna memperbarui kata sandi.');
    json_out(['ok' => true]);
});
