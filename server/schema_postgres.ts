export const POSTGRES_POSTGIS_SCHEMA_SQL = `-- ============================================================================
-- APLIKASI PATROLI - PRODUCTION POSTGRESQL 16 + POSTGIS 3.4 SCHEMA
-- Multi-Tenant Security Guard Operations, Patrol, Attendance, SOS & Payroll
-- ============================================================================

-- PostgreSQL 13 compatible schema without optional extensions.
-- Coordinates are stored as plain longitude/latitude doubles.

-- 1. MULTI-TENANT ORGANIZATIONS & SITES
CREATE TABLE companies (
  id BIGSERIAL PRIMARY KEY,
  code VARCHAR(32) UNIQUE NOT NULL,
  name VARCHAR(160) NOT NULL,
  npwp VARCHAR(32),
  address TEXT,
  sos_escalation_minutes INT NOT NULL DEFAULT 5,
  chat_retention_days INT NOT NULL DEFAULT 90,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE sites (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(160) NOT NULL,
  address TEXT NOT NULL,
  timezone VARCHAR(16) NOT NULL DEFAULT 'Asia/Jakarta', -- WIB/WITA/WIT
  center_lat DOUBLE PRECISION NOT NULL,
  center_lng DOUBLE PRECISION NOT NULL,
  geofence_radius_m INT NOT NULL DEFAULT 150,
  geofence_polygon JSONB,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  UNIQUE (company_id, code)
);
CREATE INDEX idx_sites_company ON sites(company_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_sites_center_lat_lng ON sites(center_lat, center_lng);

-- 2. USERS, RBAC & DEVICE BINDING (1 AKUN = 1 PERANGKAT)
CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  site_id BIGINT REFERENCES sites(id) ON DELETE SET NULL,
  nik_encrypted BYTEA NOT NULL, -- AES-256-GCM encrypted NIK (UU PDP)
  nik_hash CHAR(64) NOT NULL,   -- SHA-256 lookup hash
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(160) UNIQUE NOT NULL,
  phone VARCHAR(32),
  password_hash TEXT,
  role VARCHAR(32) NOT NULL CHECK (role IN ('super_admin', 'owner', 'company_admin', 'supervisor', 'guard', 'client', 'pemantau')),
  ptkp_status VARCHAR(10) NOT NULL DEFAULT 'TK/0',
  base_salary NUMERIC(14,2) NOT NULL DEFAULT 0,
  fixed_allowance NUMERIC(14,2) NOT NULL DEFAULT 0,
  biometric_consent_at TIMESTAMPTZ,
  face_embedding_encrypted BYTEA,
  -- Compatibility JSON text for the current face matching route during migration.
  face_embedding TEXT,
  absen_bebas INTEGER NOT NULL DEFAULT 0,
  pin_hash TEXT,
  approval_status VARCHAR(24) NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX idx_users_company_role ON users(company_id, role) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX idx_users_nik_hash ON users(company_id, nik_hash) WHERE deleted_at IS NULL;

-- RBAC per perusahaan: nama jabatan fleksibel + checklist izin.
-- company_id = 0 menyimpan template global (dipakai Super Admin).
CREATE TABLE role_settings (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL DEFAULT 0,
  role VARCHAR(32) NOT NULL,
  display_name VARCHAR(80),
  permissions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by_name VARCHAR(150),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(company_id, role)
);
CREATE INDEX idx_role_settings_company ON role_settings(company_id, role);

CREATE TABLE user_devices (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_fingerprint VARCHAR(128) NOT NULL,
  device_model VARCHAR(120),
  os_version VARCHAR(64),
  fcm_token TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX idx_user_active_device ON user_devices(user_id) WHERE is_active = TRUE;

-- Compatibility tables required by the current API while routes are migrated.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_fingerprint VARCHAR(128),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sessions_user_expires ON sessions(user_id, expires_at);

CREATE TABLE guard_positions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  site_id BIGINT REFERENCES sites(id) ON DELETE SET NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy_m DOUBLE PRECISION,
  location_source TEXT,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  battery_level_reported SMALLINT,
  UNIQUE(user_id)
);
CREATE INDEX idx_guard_positions_company_site ON guard_positions(company_id, site_id);

CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  actor_user_id BIGINT REFERENCES users(id),
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id BIGINT,
  before_data JSONB,
  after_data JSONB,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_company_time ON audit_logs(company_id, created_at DESC);

-- 3. ABSENSI & BIOMETRIK
CREATE TABLE attendance_logs (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT NOT NULL REFERENCES sites(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  shift_id BIGINT,
  attendance_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('hadir', 'terlambat', 'izin', 'sakit', 'alpa', 'lembur')),
  check_in_at TIMESTAMPTZ,
  check_in_lat DOUBLE PRECISION,
  check_in_lng DOUBLE PRECISION,
  check_in_selfie_key TEXT,
  check_out_at TIMESTAMPTZ,
  check_out_lat DOUBLE PRECISION,
  check_out_lng DOUBLE PRECISION,
  liveness_score NUMERIC(5,2),
  face_match_score NUMERIC(5,2),
  is_geofence_valid BOOLEAN NOT NULL DEFAULT TRUE,
  is_mock_location BOOLEAN NOT NULL DEFAULT FALSE,
  is_rooted_device BOOLEAN NOT NULL DEFAULT FALSE,
  corrected_by BIGINT REFERENCES users(id),
  correction_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_attendance_company_date ON attendance_logs(company_id, site_id, attendance_date DESC);

CREATE TABLE leave_requests (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT NOT NULL REFERENCES sites(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  leave_type VARCHAR(24) NOT NULL CHECK (leave_type IN ('izin', 'sakit', 'cuti')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reason TEXT NOT NULL,
  attachment_key TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by BIGINT REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. PATROLI, CHECKPOINT QR & TRACKING GPS TERPARTISI
CREATE TABLE checkpoints (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT NOT NULL REFERENCES sites(id),
  code VARCHAR(48) UNIQUE NOT NULL,
  name VARCHAR(160) NOT NULL,
  qr_secret CHAR(64) NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  radius_m INT NOT NULL DEFAULT 30,
  sequence_order INT NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_checkpoints_site ON checkpoints(site_id);
CREATE INDEX idx_checkpoints_lat_lng ON checkpoints(lat, lng);

CREATE TABLE patrol_routes (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT NOT NULL REFERENCES sites(id),
  name VARCHAR(160) NOT NULL,
  interval_minutes INT NOT NULL DEFAULT 60,
  tolerance_minutes INT NOT NULL DEFAULT 15,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE patrol_logs (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT NOT NULL REFERENCES sites(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  checkpoint_id BIGINT NOT NULL REFERENCES checkpoints(id),
  patrol_route_id BIGINT REFERENCES patrol_routes(id),
  idempotency_key VARCHAR(128) UNIQUE NOT NULL,
  scanned_at TIMESTAMPTZ NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  scan_lat DOUBLE PRECISION NOT NULL,
  scan_lng DOUBLE PRECISION NOT NULL,
  distance_from_cp_m NUMERIC(8,2) NOT NULL,
  photo_key TEXT,
  notes TEXT,
  status VARCHAR(24) NOT NULL CHECK (status IN ('on_time', 'late', 'out_of_radius'))
);
CREATE INDEX idx_patrol_logs_company_time ON patrol_logs(company_id, site_id, scanned_at DESC);

CREATE TABLE location_tracks (
  id BIGSERIAL,
  company_id BIGINT NOT NULL,
  site_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  battery_level SMALLINT,
  speed_mps NUMERIC(6,2),
  is_online BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (id, recorded_at)
) PARTITION BY RANGE (recorded_at);

CREATE TABLE location_tracks_2026_11 PARTITION OF location_tracks
  FOR VALUES FROM ('2026-11-01 00:00:00Z') TO ('2026-12-01 00:00:00Z');
CREATE TABLE location_tracks_2026_12 PARTITION OF location_tracks
  FOR VALUES FROM ('2026-12-01 00:00:00Z') TO ('2027-01-01 00:00:00Z');
CREATE INDEX idx_tracks_user_time ON location_tracks(user_id, recorded_at DESC);
CREATE INDEX idx_tracks_lat_lng ON location_tracks(lat, lng);

-- 5. INSIDEN & SOS REAL-TIME & CHAT
CREATE TABLE incidents (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT NOT NULL REFERENCES sites(id),
  reporter_id BIGINT NOT NULL REFERENCES users(id),
  assigned_to BIGINT REFERENCES users(id),
  title VARCHAR(200) NOT NULL,
  category VARCHAR(64) NOT NULL,
  severity VARCHAR(24) NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status VARCHAR(24) NOT NULL DEFAULT 'dilaporkan' CHECK (status IN ('dilaporkan', 'diproses', 'selesai', 'ditutup')),
  chronology TEXT NOT NULL,
  witnesses TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_incidents_company_status ON incidents(company_id, site_id, status);

CREATE TABLE incident_photos (
  id BIGSERIAL PRIMARY KEY,
  incident_id BIGINT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  thumb_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE sos_alerts (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT NOT NULL REFERENCES sites(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acknowledged', 'en_route', 'resolved')),
  escalation_level SMALLINT NOT NULL DEFAULT 1,
  escalated_at TIMESTAMPTZ,
  acknowledged_by BIGINT REFERENCES users(id),
  acknowledged_at TIMESTAMPTZ,
  resolved_by BIGINT REFERENCES users(id),
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sos_active ON sos_alerts(company_id, status, created_at DESC);

CREATE TABLE chat_rooms (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT REFERENCES sites(id),
  room_type VARCHAR(16) NOT NULL CHECK (room_type IN ('direct', 'site_group', 'shift_group')),
  name VARCHAR(160) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE chat_messages (
  id BIGSERIAL PRIMARY KEY,
  room_id BIGINT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  sender_id BIGINT NOT NULL REFERENCES users(id),
  message_type VARCHAR(16) NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'photo', 'location')),
  body TEXT NOT NULL,
  attachment_url TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  read_by JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_moderated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. SHIFT & ROSTER
CREATE TABLE shifts (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  code VARCHAR(24) NOT NULL,
  name VARCHAR(80) NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  max_hours NUMERIC(4,1) NOT NULL DEFAULT 8.0
);

CREATE TABLE shift_rosters (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  site_id BIGINT NOT NULL REFERENCES sites(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  shift_id BIGINT NOT NULL REFERENCES shifts(id),
  roster_date DATE NOT NULL,
  UNIQUE (user_id, roster_date)
);

CREATE TABLE shift_swaps (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  requester_id BIGINT NOT NULL REFERENCES users(id),
  target_user_id BIGINT NOT NULL REFERENCES users(id),
  roster_id BIGINT NOT NULL REFERENCES shift_rosters(id),
  reason TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  approved_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. PAYROLL, BPJS, PPH 21 TER & KASBON
CREATE TABLE bpjs_configs (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  program_code VARCHAR(24) NOT NULL, -- JKN, JHT, JP, JKK, JKM
  employee_rate NUMERIC(6,4) NOT NULL,
  company_rate NUMERIC(6,4) NOT NULL,
  wage_cap NUMERIC(14,2),
  effective_year INT NOT NULL DEFAULT 2026
);

CREATE TABLE tax_ter_configs (
  id BIGSERIAL PRIMARY KEY,
  ter_category CHAR(1) NOT NULL CHECK (ter_category IN ('A', 'B', 'C')),
  min_gross NUMERIC(14,2) NOT NULL,
  max_gross NUMERIC(14,2),
  rate_percent NUMERIC(5,2) NOT NULL,
  pmk_reference VARCHAR(64) NOT NULL DEFAULT 'PMK 168/2023'
);

CREATE TABLE cash_advances (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  user_id BIGINT NOT NULL REFERENCES users(id),
  amount NUMERIC(14,2) NOT NULL,
  installments INT NOT NULL DEFAULT 1,
  remaining_balance NUMERIC(14,2) NOT NULL,
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'supervisor_approved', 'approved', 'rejected', 'settled')),
  approved_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE payroll_periods (
  id BIGSERIAL PRIMARY KEY,
  company_id BIGINT NOT NULL REFERENCES companies(id),
  period_month VARCHAR(7) NOT NULL, -- YYYY-MM
  status VARCHAR(16) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'locked', 'paid')),
  locked_at TIMESTAMPTZ,
  locked_by BIGINT REFERENCES users(id),
  UNIQUE (company_id, period_month)
);

CREATE TABLE payroll_slips (
  id BIGSERIAL PRIMARY KEY,
  payroll_period_id BIGINT NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id),
  base_salary NUMERIC(14,2) NOT NULL,
  allowances NUMERIC(14,2) NOT NULL,
  overtime_pay NUMERIC(14,2) NOT NULL,
  late_deduction NUMERIC(14,2) NOT NULL,
  bpjs_employee NUMERIC(14,2) NOT NULL,
  bpjs_company NUMERIC(14,2) NOT NULL,
  pph21_ter NUMERIC(14,2) NOT NULL,
  kasbon_deduction NUMERIC(14,2) NOT NULL,
  net_salary NUMERIC(14,2) NOT NULL
);

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO fibercak_cakra_guard;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO fibercak_cakra_guard;
`;

export const REST_ENDPOINTS_SPEC = [
  { module: "Autentikasi & Device", method: "POST", path: "/api/v1/auth/login", desc: "Login NIK/Email + password + device_fingerprint binding" },
  { module: "Autentikasi & Device", method: "POST", path: "/api/v1/auth/register", desc: "Registrasi mandiri petugas menunggu persetujuan Admin" },
  { module: "Autentikasi & Device", method: "POST", path: "/api/v1/users/:id/reset-device", desc: "Reset ikatan perangkat 1:1 oleh Supervisor/Admin" },
  { module: "Absensi", method: "POST", path: "/api/v1/attendance/check-in", desc: "Check-in GPS + selfie + liveness score + validasi geofence" },
  { module: "Absensi", method: "POST", path: "/api/v1/attendance/:id/correct", desc: "Koreksi absensi oleh Supervisor dengan pencatatan audit_logs" },
  { module: "Patroli QR", method: "GET", path: "/api/v1/checkpoints/:id/qr-pdf", desc: "Cetak master QR checkpoint siap pasang" },
  { module: "Patroli QR", method: "POST", path: "/api/v1/patrols/sync", desc: "Sinkronisasi offline-first batch dengan idempotency_key" },
  { module: "Insiden", method: "POST", path: "/api/v1/incidents", desc: "Lapor insiden dengan multi-foto & koordinat otomatis" },
  { module: "SOS & Peta Live", method: "POST", path: "/api/v1/sos/trigger", desc: "Picu alarm SOS + WebSocket broadcast + timer eskalasi" },
  { module: "SOS & Peta Live", method: "PATCH", path: "/api/v1/sos/:id/status", desc: "Update penanganan (acknowledged, en_route, resolved)" },
  { module: "Chat Operasional", method: "POST", path: "/api/v1/chat/rooms/:id/messages", desc: "Kirim pesan teks/foto/lokasi via WebSocket & FCM fallback" },
  { module: "Shift & Roster", method: "POST", path: "/api/v1/shifts/swaps/:id/approve", desc: "Persetujuan tukar shift dengan deteksi bentrok jam kerja" },
  { module: "Payroll & Kasbon", method: "POST", path: "/api/v1/payroll/periods/:id/process", desc: "Kalkulasi BPJS, PPh 21 TER (PMK 168/2023), dan cicilan kasbon" },
  { module: "Payroll & Kasbon", method: "POST", path: "/api/v1/payroll/periods/:id/lock", desc: "Kunci periode penggajian & finalisasi slip PDF" },
];
