-- ============================================================================
-- Cakra Guard - initial demo data (run once on an empty database)
-- Demo accounts intentionally have NO password. The Super Admin sets the first
-- password from the login screen ("Klaim Akun"), then can reset passwords for
-- other users from the Admin menu. Trial logins are available immediately.
-- ============================================================================
SET search_path TO cakra_guard;

INSERT INTO companies (id, code, name, npwp, address, sos_escalation_minutes, chat_retention_days) VALUES
  (1, 'GARDA-ID', 'PT Garda Nusantara Security', '01.842.519.3-012.000', 'Jl. Jend. Sudirman Kav. 52-53, Jakarta Selatan', 3, 90),
  (2, 'SENTOSA-KWS', 'PT Sentosa Kawasan Industri', '02.411.908.7-413.000', 'Kawasan Industri Jababeka II, Cikarang, Bekasi', 5, 180)
ON CONFLICT (id) DO NOTHING;

INSERT INTO sites (id, company_id, code, name, address, timezone, lat, lng, geofence_radius_m, location_source) VALUES
  (1, 1, 'JKT-SCBD', 'SCBD Sudirman Tower', 'Jl. Jend. Sudirman Kav. 52, Jakarta', 'WIB', 0, 0, 180, 'pending_gps'),
  (2, 1, 'BALI-BENOA', 'Pelabuhan Benoa Hub', 'Jl. Raya Pelabuhan Benoa, Denpasar', 'WITA', 0, 0, 220, 'pending_gps'),
  (3, 1, 'MKS-LOG', 'Terminal Logistik Makassar', 'Jl. Nusantara Baru, Makassar', 'WITA', 0, 0, 200, 'pending_gps'),
  (4, 2, 'CKG-JAB2', 'Jababeka Logistics Block C', 'Jl. Industri Utama Blok C, Cikarang', 'WIB', 0, 0, 250, 'pending_gps')
ON CONFLICT (id) DO NOTHING;

INSERT INTO users (id, company_id, site_id, nik, full_name, email, phone, password_hash, role, ptkp_status, base_salary, fixed_allowance, biometric_consent_at, approval_status, is_active) VALUES
  (1, 1, NULL, '3174010001000001', 'Hendra Wijaya', 'admin@aplikasipatroli.id', '08118001001', NULL, 'super_admin', 'K/1', 14500000, 2500000, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1),
  (2, 1, NULL, '3174010002000002', 'Siti Rahmawati', 'hrd@aplikasipatroli.id', '08118001002', NULL, 'company_admin', 'K/0', 9500000, 1500000, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1),
  (3, 1, 1, '3174010003000003', 'Budi Santoso', 'danru.scbd@aplikasipatroli.id', '08129002003', NULL, 'supervisor', 'K/2', 6800000, 1100000, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1),
  (4, 1, 1, '3275011405950004', 'Arif Pratama', 'arif.pratama@aplikasipatroli.id', '08138003004', NULL, 'guard', 'TK/0', 5250000, 750000, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1),
  (5, 1, 1, '3275022108930005', 'Dedi Kurniawan', 'dedi.kurniawan@aplikasipatroli.id', '08138003005', NULL, 'guard', 'K/1', 5250000, 750000, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1),
  (6, 1, 2, '5171030911960006', 'I Made Putra', 'made.putra@aplikasipatroli.id', '081339004006', NULL, 'guard', 'TK/1', 4950000, 650000, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1),
  (7, 1, 3, '7371041203940007', 'Rahmat Hidayat', 'rahmat.hidayat@aplikasipatroli.id', '081342005007', NULL, 'guard', 'K/2', 4850000, 650000, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1),
  (8, 1, 1, '3174099901010008', 'Dewi Lestari (Klien SCBD)', 'client.scbd@scbd-tower.co.id', '08111009008', NULL, 'client', 'TK/0', 0, 0, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1),
  (9, 1, 1, '3275081802980009', 'Fajar Nugroho', 'fajar.nugroho@aplikasipatroli.id', '085711223344', NULL, 'guard', 'TK/0', 5250000, 750000, NULL, 'pending', 1),
  (10, 2, 4, '3216051107920010', 'Agus Setiawan', 'agus.setiawan@sentosakawasan.id', '081288990010', NULL, 'guard', 'K/1', 5400000, 800000, to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), 'approved', 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO user_devices (id, user_id, device_fingerprint, device_model, os_version) VALUES
  (1, 3, 'ANDR-SM-A546E-98F1', 'Samsung Galaxy A54 5G', 'Android 14'),
  (2, 4, 'ANDR-RMX3630-44C2', 'Realme Narzo 50', 'Android 13'),
  (3, 5, 'IOS-IPH14-77A9', 'iPhone 14', 'iOS 17.5'),
  (4, 6, 'ANDR-V2203-31D8', 'Vivo Y35', 'Android 13')
ON CONFLICT (id) DO NOTHING;

INSERT INTO checkpoints (id, company_id, site_id, code, name, qr_secret, lat, lng, radius_m, sequence_order, location_source) VALUES
  (1, 1, 1, 'CP-SCBD-01', 'Pos Utama Lobby Utara', 'QRSEC-SCBD-01-99A1', 0, 0, 35, 1, 'pending_gps'),
  (2, 1, 1, 'CP-SCBD-02', 'Akses Basement B1 & Genset', 'QRSEC-SCBD-02-77B2', 0, 0, 40, 2, 'pending_gps'),
  (3, 1, 1, 'CP-SCBD-03', 'Gerbang Loading Dock Timur', 'QRSEC-SCBD-03-55C3', 0, 0, 35, 3, 'pending_gps'),
  (4, 1, 1, 'CP-SCBD-04', 'Helipad & Ruang Panel Atap', 'QRSEC-SCBD-04-33D4', 0, 0, 45, 4, 'pending_gps'),
  (5, 1, 2, 'CP-BNA-01', 'Dermaga Kontainer A', 'QRSEC-BNA-01-21E5', 0, 0, 50, 1, 'pending_gps')
ON CONFLICT (id) DO NOTHING;

INSERT INTO patrol_routes (id, company_id, site_id, name, interval_minutes, tolerance_minutes, checkpoint_ids) VALUES
  (1, 1, 1, 'Rute Perimeter & Utilitas Malam', 60, 15, '[1,2,3,4]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO leave_requests (id, company_id, site_id, user_id, leave_type, start_date, end_date, reason, status) VALUES
  (1, 1, 1, 5, 'izin', '2026-11-28', '2026-11-28', 'Keperluan keluarga mendadak (pengurusan dokumen KTP)', 'pending')
ON CONFLICT (id) DO NOTHING;

INSERT INTO chat_rooms (id, company_id, site_id, room_type, name) VALUES
  (1, 1, 1, 'site_group', 'Grup Operasional SCBD Tower'),
  (2, 1, 1, 'shift_group', 'Koordinasi Danru & Shift Malam'),
  (3, 1, 1, 'direct', 'Direct: Danru Budi <-> Arif Pratama')
ON CONFLICT (id) DO NOTHING;

INSERT INTO chat_messages (id, room_id, sender_id, sender_name, sender_role, message_type, body) VALUES
  (1, 1, 3, 'Budi Santoso', 'supervisor', 'text', 'Seluruh regu pagi harap cek kelengkapan HT dan baterai ponsel minimal 80% sebelum apel.'),
  (2, 1, 4, 'Arif Pratama', 'guard', 'text', 'Siap Danru, posisi Pos Lobby Utara aman terkendali, baterai 84%.'),
  (3, 2, 5, 'Dedi Kurniawan', 'guard', 'text', 'Laporan loading dock timur sudah dilengkapi foto kronologi di modul Insiden.'),
  (4, 3, 3, 'Budi Santoso', 'supervisor', 'text', 'Rif, tolong pastikan CP-02 dicek ulang interval 02:00 WIB.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO shifts (id, company_id, code, name, start_time, end_time, max_hours) VALUES
  (1, 1, 'PAGI', 'Shift Pagi', '07:00', '15:00', 8),
  (2, 1, 'SIANG', 'Shift Siang / Sore', '15:00', '23:00', 8),
  (3, 1, 'MALAM', 'Shift Malam', '23:00', '07:00', 8)
ON CONFLICT (id) DO NOTHING;

INSERT INTO shift_rosters (id, company_id, site_id, user_id, shift_id, roster_date) VALUES
  (1, 1, 1, 3, 1, '2026-11-25'),
  (2, 1, 1, 4, 1, '2026-11-25'),
  (3, 1, 1, 5, 2, '2026-11-25'),
  (4, 1, 2, 6, 1, '2026-11-25'),
  (5, 1, 3, 7, 3, '2026-11-25'),
  (6, 1, 1, 4, 2, '2026-11-26'),
  (7, 1, 1, 5, 1, '2026-11-26')
ON CONFLICT (id) DO NOTHING;

INSERT INTO shift_swaps (id, company_id, requester_id, target_user_id, roster_id, reason, status) VALUES
  (1, 1, 4, 5, 2, 'Ada jadwal perpanjangan SIM di Satpas pagi hari', 'pending')
ON CONFLICT (id) DO NOTHING;

INSERT INTO bpjs_configs (id, company_id, program_code, program_name, employee_rate, company_rate, wage_cap) VALUES
  (1, 1, 'JKN', 'BPJS Kesehatan', 0.01, 0.04, 12000000),
  (2, 1, 'JHT', 'Jaminan Hari Tua (JHT)', 0.02, 0.037, NULL),
  (3, 1, 'JP', 'Jaminan Pensiun (JP)', 0.01, 0.02, 10042300),
  (4, 1, 'JKK', 'Jaminan Kecelakaan Kerja (JKK)', 0, 0.0089, NULL),
  (5, 1, 'JKM', 'Jaminan Kematian (JKM)', 0, 0.003, NULL),
  (6, 2, 'JKN', 'BPJS Kesehatan', 0.01, 0.04, 12000000),
  (7, 2, 'JHT', 'Jaminan Hari Tua (JHT)', 0.02, 0.037, NULL),
  (8, 2, 'JP', 'Jaminan Pensiun (JP)', 0.01, 0.02, 10042300),
  (9, 2, 'JKK', 'Jaminan Kecelakaan Kerja (JKK)', 0, 0.0089, NULL),
  (10, 2, 'JKM', 'Jaminan Kematian (JKM)', 0, 0.003, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO tax_ter_configs (id, ter_category, min_gross, max_gross, rate_percent) VALUES
  (1, 'A', 0, 5400000, 0),
  (2, 'A', 5400001, 5650000, 0.25),
  (3, 'A', 5650001, 5950000, 0.5),
  (4, 'A', 5950001, 6300000, 0.75),
  (5, 'A', 6300001, 6750000, 1.0),
  (6, 'A', 6750001, 7500000, 1.25),
  (7, 'A', 7500001, 8550000, 1.5),
  (8, 'A', 8550001, 9650000, 1.75),
  (9, 'A', 9650001, 10050000, 2.0),
  (10, 'A', 10050001, 12000000, 3.0),
  (11, 'A', 12000001, 16000000, 5.0),
  (12, 'A', 16000001, NULL, 9.0),
  (13, 'B', 0, 6200000, 0),
  (14, 'B', 6200001, 6500000, 0.25),
  (15, 'B', 6500001, 6850000, 0.5),
  (16, 'B', 6850001, 7300000, 0.75),
  (17, 'B', 7300001, 9200000, 1.0),
  (18, 'B', 9200001, 10750000, 1.5),
  (19, 'B', 10750001, 12550000, 2.5),
  (20, 'B', 12550001, 16500000, 4.0),
  (21, 'B', 16500001, NULL, 8.0),
  (22, 'C', 0, 6600000, 0),
  (23, 'C', 6600001, 6950000, 0.25),
  (24, 'C', 6950001, 7350000, 0.5),
  (25, 'C', 7350001, 7800000, 0.75),
  (26, 'C', 7800001, 8850000, 1.0),
  (27, 'C', 8850001, 10950000, 1.5),
  (28, 'C', 10950001, 14500000, 3.0),
  (29, 'C', 14500001, NULL, 7.0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO cash_advances (id, company_id, user_id, amount, installments, remaining_balance, reason, status, approved_by_name) VALUES
  (1, 1, 5, 1500000, 3, 1000000, 'Biaya masuk sekolah anak semester baru', 'approved', 'Siti Rahmawati'),
  (2, 1, 4, 800000, 2, 800000, 'Perbaikan kendaraan operasional pribadi', 'supervisor_approved', NULL),
  (3, 1, 6, 1200000, 3, 1200000, 'Keperluan pengobatan orang tua', 'pending', NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO payroll_settings (id, hari_kerja_standar, tarif_lembur_default, persen_bpjs_kesehatan, persen_bpjs_tk, progresif_tier_1, progresif_tier_2, progresif_tier_3, batas_maksimal_kasbon_persen) VALUES
  (1, 26, 25000, 1.0, 3.0, 300000, 150000, 0, 40)
ON CONFLICT (id) DO NOTHING;

INSERT INTO master_gaji_karyawan (user_id, jabatan, gaji_pokok, tarif_lembur_per_jam, ikut_bpjs, potongan_bpjs_tetap) VALUES
  (2, 'Anggota', 4800000, 25000, 1, 192000),
  (3, 'Danru', 5300000, 25000, 1, 212000),
  (4, 'Anggota', 4800000, 25000, 1, 192000),
  (5, 'Anggota', 4800000, 25000, 1, 192000),
  (6, 'Anggota', 4800000, 25000, 1, 192000),
  (7, 'Anggota', 4800000, 25000, 1, 192000),
  (9, 'Anggota', 4800000, 25000, 1, 192000),
  (10, 'Anggota', 4800000, 25000, 1, 192000)
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO audit_logs (id, company_id, actor_user_id, actor_name, action, entity_type, entity_id, details) VALUES
  (1, 1, 1, 'Hendra Wijaya', 'SITE_GEOFENCE_UPDATED', 'site', 1, 'Radius geofence SCBD Sudirman Tower disetel ke 180 meter.'),
  (2, 1, 2, 'Siti Rahmawati', 'KASBON_APPROVED', 'cash_advance', 1, 'Menyetujui kasbon Rp 1.500.000 (3x cicilan) untuk Dedi Kurniawan.'),
  (3, 1, 3, 'Budi Santoso', 'SOS_RESOLVED', 'sos_alert', 1, 'Menutup insiden SOS ruang pompa B1 dengan status aman.')
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Sync SERIAL sequences after explicit IDs
-- ---------------------------------------------------------------------------
SELECT setval(pg_get_serial_sequence('companies', 'id'), COALESCE((SELECT MAX(id) FROM companies), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('sites', 'id'), COALESCE((SELECT MAX(id) FROM sites), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('user_devices', 'id'), COALESCE((SELECT MAX(id) FROM user_devices), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('audit_logs', 'id'), COALESCE((SELECT MAX(id) FROM audit_logs), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('attendance_logs', 'id'), COALESCE((SELECT MAX(id) FROM attendance_logs), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('leave_requests', 'id'), COALESCE((SELECT MAX(id) FROM leave_requests), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('checkpoints', 'id'), COALESCE((SELECT MAX(id) FROM checkpoints), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('patrol_routes', 'id'), COALESCE((SELECT MAX(id) FROM patrol_routes), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('patrol_logs', 'id'), COALESCE((SELECT MAX(id) FROM patrol_logs), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('incidents', 'id'), COALESCE((SELECT MAX(id) FROM incidents), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('sos_alerts', 'id'), COALESCE((SELECT MAX(id) FROM sos_alerts), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('chat_rooms', 'id'), COALESCE((SELECT MAX(id) FROM chat_rooms), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('chat_messages', 'id'), COALESCE((SELECT MAX(id) FROM chat_messages), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('shifts', 'id'), COALESCE((SELECT MAX(id) FROM shifts), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('shift_rosters', 'id'), COALESCE((SELECT MAX(id) FROM shift_rosters), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('shift_swaps', 'id'), COALESCE((SELECT MAX(id) FROM shift_swaps), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('bpjs_configs', 'id'), COALESCE((SELECT MAX(id) FROM bpjs_configs), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('tax_ter_configs', 'id'), COALESCE((SELECT MAX(id) FROM tax_ter_configs), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('cash_advances', 'id'), COALESCE((SELECT MAX(id) FROM cash_advances), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('payroll_periods', 'id'), COALESCE((SELECT MAX(id) FROM payroll_periods), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('payroll_slips', 'id'), COALESCE((SELECT MAX(id) FROM payroll_slips), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('payroll_settings', 'id'), COALESCE((SELECT MAX(id) FROM payroll_settings), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('payroll_periode', 'id'), COALESCE((SELECT MAX(id) FROM payroll_periode), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('payroll_detail', 'id'), COALESCE((SELECT MAX(id) FROM payroll_detail), 0) + 1, false);
