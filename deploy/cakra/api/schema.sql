-- ============================================================================
-- Cakra Guard - PostgreSQL 13 schema (no extensions, no PostGIS)
-- Schema is isolated as "cakra_guard" inside database fibercak_cakra.
-- Safe to run repeatedly: every object uses IF NOT EXISTS.
--
-- Import options:
--   phpPgAdmin  -> database fibercak_cakra -> SQL -> paste this file
--   psql        -> psql -h HOST -U fibercak_cakra_guard -d fibercak_cakra -f schema.sql
-- The API also auto-installs this schema on first request when AUTO_INSTALL=1.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS cakra_guard;
SET search_path TO cakra_guard;

-- ---------------------------------------------------------------------------
-- 1. ORGANISASI & SITE
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS companies (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  npwp TEXT,
  address TEXT,
  sos_escalation_minutes INTEGER NOT NULL DEFAULT 5,
  chat_retention_days INTEGER NOT NULL DEFAULT 90,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS sites (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'WIB',
  lat DOUBLE PRECISION NOT NULL DEFAULT 0,
  lng DOUBLE PRECISION NOT NULL DEFAULT 0,
  geofence_radius_m INTEGER NOT NULL DEFAULT 150,
  is_active INTEGER NOT NULL DEFAULT 1,
  accuracy_m DOUBLE PRECISION,
  location_source TEXT,
  UNIQUE (company_id, code)
);

-- ---------------------------------------------------------------------------
-- 2. PENGGUNA, PERANGKAT & SESI
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  site_id INTEGER REFERENCES sites(id) ON DELETE SET NULL,
  nik TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT,
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('super_admin','company_admin','supervisor','guard','client')),
  ptkp_status TEXT NOT NULL DEFAULT 'TK/0',
  base_salary INTEGER NOT NULL DEFAULT 5200000,
  fixed_allowance INTEGER NOT NULL DEFAULT 750000,
  biometric_consent_at TEXT,
  approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('pending','approved','rejected')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')),
  face_enrollment_url TEXT,
  face_embedding TEXT,
  pin_hash TEXT
);

CREATE TABLE IF NOT EXISTS user_devices (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL,
  device_model TEXT NOT NULL,
  os_version TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  bound_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')),
  last_seen_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  actor_user_id INTEGER,
  actor_name TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

-- ---------------------------------------------------------------------------
-- 3. ABSENSI & CUTI
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance_logs (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  attendance_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('hadir','terlambat','izin','sakit','alpa','lembur')),
  check_in_at TEXT,
  check_out_at TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  accuracy_m DOUBLE PRECISION,
  location_source TEXT,
  distance_m INTEGER DEFAULT 0,
  liveness_score DOUBLE PRECISION DEFAULT 98.5,
  face_match_score DOUBLE PRECISION DEFAULT 97.2,
  overtime_hours DOUBLE PRECISION NOT NULL DEFAULT 0,
  is_geofence_valid INTEGER NOT NULL DEFAULT 1,
  is_mock_location INTEGER NOT NULL DEFAULT 0,
  is_rooted_device INTEGER NOT NULL DEFAULT 0,
  selfie_url TEXT,
  corrected_by_name TEXT,
  correction_note TEXT
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  leave_type TEXT NOT NULL CHECK (leave_type IN ('izin','sakit','cuti')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by_name TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

-- ---------------------------------------------------------------------------
-- 4. PATROLI & CHECKPOINT
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS checkpoints (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  qr_secret TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL DEFAULT 0,
  lng DOUBLE PRECISION NOT NULL DEFAULT 0,
  radius_m INTEGER NOT NULL DEFAULT 35,
  sequence_order INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  accuracy_m DOUBLE PRECISION,
  location_source TEXT
);

CREATE TABLE IF NOT EXISTS patrol_routes (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  tolerance_minutes INTEGER NOT NULL DEFAULT 15,
  checkpoint_ids TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patrol_logs (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  checkpoint_id INTEGER NOT NULL,
  patrol_route_id INTEGER,
  idempotency_key TEXT UNIQUE NOT NULL,
  scanned_at TEXT NOT NULL,
  synced_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy_m DOUBLE PRECISION,
  location_source TEXT,
  distance_m INTEGER NOT NULL,
  photo_url TEXT,
  notes TEXT,
  status TEXT NOT NULL CHECK (status IN ('on_time','late','out_of_radius'))
);

CREATE TABLE IF NOT EXISTS guard_positions (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  battery_level INTEGER NOT NULL DEFAULT 88,
  battery_level_reported INTEGER,
  accuracy_m DOUBLE PRECISION,
  location_source TEXT,
  is_online INTEGER NOT NULL DEFAULT 1,
  last_activity TEXT NOT NULL,
  captured_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

-- Track history (partitioned by month). Kept for reporting/GIS exports.
CREATE TABLE IF NOT EXISTS location_tracks (
  id BIGSERIAL,
  company_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy_m DOUBLE PRECISION,
  battery_level SMALLINT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, recorded_at)
) PARTITION BY RANGE (recorded_at);

CREATE TABLE IF NOT EXISTS location_tracks_2026_11 PARTITION OF location_tracks
  FOR VALUES FROM ('2026-11-01 00:00:00+00') TO ('2026-12-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS location_tracks_2026_12 PARTITION OF location_tracks
  FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');

-- ---------------------------------------------------------------------------
-- 5. INSIDEN, SOS & CHAT
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS incidents (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  reporter_id INTEGER NOT NULL,
  assigned_to INTEGER,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  status TEXT NOT NULL DEFAULT 'dilaporkan' CHECK (status IN ('dilaporkan','diproses','selesai','ditutup')),
  chronology TEXT NOT NULL,
  witnesses TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  accuracy_m DOUBLE PRECISION,
  location_source TEXT,
  photos_json TEXT NOT NULL DEFAULT '[]',
  comments_json TEXT NOT NULL DEFAULT '[]',
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS sos_alerts (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy_m DOUBLE PRECISION,
  location_source TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','acknowledged','en_route','resolved')),
  escalation_level INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  acknowledged_by_name TEXT,
  acknowledged_at TEXT,
  resolved_by_name TEXT,
  resolved_at TEXT,
  resolution_note TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS chat_rooms (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER,
  room_type TEXT NOT NULL CHECK (room_type IN ('direct','site_group','shift_group')),
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text','photo','location')),
  body TEXT NOT NULL,
  attachment_url TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  is_read INTEGER NOT NULL DEFAULT 1,
  is_moderated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

-- ---------------------------------------------------------------------------
-- 6. SHIFT & ROSTER
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shifts (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  max_hours DOUBLE PRECISION NOT NULL DEFAULT 8.0
);

CREATE TABLE IF NOT EXISTS shift_rosters (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  shift_id INTEGER NOT NULL,
  roster_date TEXT NOT NULL,
  UNIQUE (user_id, roster_date)
);

CREATE TABLE IF NOT EXISTS shift_swaps (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  requester_id INTEGER NOT NULL,
  target_user_id INTEGER NOT NULL,
  roster_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  approved_by_name TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

-- ---------------------------------------------------------------------------
-- 7. PAYROLL, BPJS, PPh 21 TER & KASBON
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bpjs_configs (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  program_code TEXT NOT NULL,
  program_name TEXT NOT NULL,
  employee_rate DOUBLE PRECISION NOT NULL,
  company_rate DOUBLE PRECISION NOT NULL,
  wage_cap INTEGER
);

CREATE TABLE IF NOT EXISTS tax_ter_configs (
  id SERIAL PRIMARY KEY,
  ter_category TEXT NOT NULL CHECK (ter_category IN ('A','B','C')),
  min_gross INTEGER NOT NULL,
  max_gross INTEGER,
  rate_percent DOUBLE PRECISION NOT NULL,
  pmk_reference TEXT NOT NULL DEFAULT 'PMK 168/2023'
);

CREATE TABLE IF NOT EXISTS cash_advances (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  installments INTEGER NOT NULL DEFAULT 1,
  remaining_balance INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','supervisor_approved','approved','rejected','settled')),
  approved_by_name TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS payroll_periods (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL,
  period_month TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','locked','paid')),
  locked_at TEXT,
  locked_by_name TEXT,
  UNIQUE (company_id, period_month)
);

CREATE TABLE IF NOT EXISTS payroll_slips (
  id SERIAL PRIMARY KEY,
  payroll_period_id INTEGER NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  base_salary INTEGER NOT NULL,
  allowances INTEGER NOT NULL,
  overtime_pay INTEGER NOT NULL,
  late_deduction INTEGER NOT NULL,
  bpjs_employee INTEGER NOT NULL,
  bpjs_company INTEGER NOT NULL,
  pph21_ter INTEGER NOT NULL,
  ter_category TEXT NOT NULL,
  ter_rate_percent DOUBLE PRECISION NOT NULL,
  kasbon_deduction INTEGER NOT NULL,
  net_salary INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payroll_settings (
  id SERIAL PRIMARY KEY,
  hari_kerja_standar INTEGER NOT NULL DEFAULT 26,
  tarif_lembur_default INTEGER NOT NULL DEFAULT 25000,
  persen_bpjs_kesehatan DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  persen_bpjs_tk DOUBLE PRECISION NOT NULL DEFAULT 3.0,
  progresif_tier_1 INTEGER NOT NULL DEFAULT 300000,
  progresif_tier_2 INTEGER NOT NULL DEFAULT 150000,
  progresif_tier_3 INTEGER NOT NULL DEFAULT 0,
  batas_maksimal_kasbon_persen INTEGER NOT NULL DEFAULT 40,
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS master_gaji_karyawan (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  jabatan TEXT NOT NULL CHECK (jabatan IN ('Anggota','Danru')),
  gaji_pokok INTEGER NOT NULL,
  tarif_lembur_per_jam INTEGER NOT NULL DEFAULT 25000,
  ikut_bpjs INTEGER NOT NULL DEFAULT 1,
  potongan_bpjs_tetap INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payroll_periode (
  id SERIAL PRIMARY KEY,
  bulan TEXT NOT NULL,
  tahun INTEGER NOT NULL,
  site_lokasi TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','FINAL')),
  created_at TEXT NOT NULL DEFAULT (to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE IF NOT EXISTS payroll_detail (
  id SERIAL PRIMARY KEY,
  payroll_id INTEGER NOT NULL REFERENCES payroll_periode(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  total_hadir INTEGER NOT NULL DEFAULT 0,
  gaji_absen INTEGER NOT NULL DEFAULT 0,
  total_jam_lembur DOUBLE PRECISION NOT NULL DEFAULT 0,
  nominal_lembur INTEGER NOT NULL DEFAULT 0,
  tunjangan_progresif INTEGER NOT NULL DEFAULT 0,
  potongan_bpjs INTEGER NOT NULL DEFAULT 0,
  potongan_kasbon INTEGER NOT NULL DEFAULT 0,
  total_thp INTEGER NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------------------
-- 8. INDEX
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_sites_company ON sites(company_id);
CREATE INDEX IF NOT EXISTS idx_users_company_role ON users(company_id, role);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_attendance_company_date ON attendance_logs(company_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance_logs(user_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_patrols_company_time ON patrol_logs(company_id, scanned_at);
CREATE INDEX IF NOT EXISTS idx_incidents_company_time ON incidents(company_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_sos_company_status ON sos_alerts(company_id, status);
CREATE INDEX IF NOT EXISTS idx_chat_messages_room ON chat_messages(room_id, id);
CREATE INDEX IF NOT EXISTS idx_guard_positions_company ON guard_positions(company_id, site_id);
CREATE INDEX IF NOT EXISTS idx_tracks_user_time ON location_tracks(user_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_lat_lng ON location_tracks(lat, lng);

-- ---------------------------------------------------------------------------
-- 9. GRANTS (safe when the role does not exist on other environments)
-- ---------------------------------------------------------------------------
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fibercak_cakra_guard') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA cakra_guard TO fibercak_cakra_guard';
    EXECUTE 'GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cakra_guard TO fibercak_cakra_guard';
    EXECUTE 'GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA cakra_guard TO fibercak_cakra_guard';
    EXECUTE 'GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO fibercak_cakra_guard';
    EXECUTE 'GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO fibercak_cakra_guard';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA cakra_guard GRANT ALL ON TABLES TO fibercak_cakra_guard';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA cakra_guard GRANT ALL ON SEQUENCES TO fibercak_cakra_guard';
  END IF;
END
$grants$;
