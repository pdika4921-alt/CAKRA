import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

const DATA_DIR = path.resolve(process.cwd(), "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, "patroli.db");
export const db = new Database(DB_PATH);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

function ensureColumn(table: string, column: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Menandai setiap entri lokasi sebagai data GPS perangkat. Baris lama yang
 * tidak punya sumber (seed contoh) dihapus supaya peta tidak menampilkan
 * koordinat palsu.
 */
function ensureRealLocationSchema() {
  ensureColumn("attendance_logs", "accuracy_m", "REAL");
  ensureColumn("attendance_logs", "location_source", "TEXT");
  // Jenis absensi eksplisit: check_in / check_out. Baris lama dianggap check-in.
  ensureColumn("attendance_logs", "type", "TEXT");
  // Data absen keluar (opsional) agar masuk dan keluar sama-sama menyimpan
  // lokasi/foto bila perangkat mengirimkannya.
  ensureColumn("attendance_logs", "check_out_lat", "REAL");
  ensureColumn("attendance_logs", "check_out_lng", "REAL");
  ensureColumn("attendance_logs", "check_out_accuracy_m", "REAL");
  ensureColumn("attendance_logs", "check_out_distance_m", "REAL");
  ensureColumn("attendance_logs", "check_out_selfie_url", "TEXT");
  ensureColumn("guard_positions", "accuracy_m", "REAL");
  ensureColumn("guard_positions", "location_source", "TEXT");
  ensureColumn("guard_positions", "captured_at", "TEXT");
  ensureColumn("guard_positions", "battery_level_reported", "INTEGER");
  ensureColumn("sos_alerts", "accuracy_m", "REAL");
  ensureColumn("sos_alerts", "location_source", "TEXT");
  // Ticket number format: SOS-YYYYMMDD-NNNN (daily reset, WIB timezone)
  ensureColumn("sos_alerts", "ticket_no", "TEXT");
  ensureColumn("incidents", "accuracy_m", "REAL");
  ensureColumn("incidents", "location_source", "TEXT");
  ensureColumn("patrol_logs", "accuracy_m", "REAL");
  ensureColumn("patrol_logs", "location_source", "TEXT");
  ensureColumn("checkpoints", "accuracy_m", "REAL");
  ensureColumn("checkpoints", "location_source", "TEXT");
  ensureColumn("sites", "accuracy_m", "REAL");
  ensureColumn("sites", "location_source", "TEXT");

  // Titik site/checkpoint lama berasal dari seed contoh. Kosongkan koordinatnya
  // dan tandai agar layer peta tidak menggambar lokasi palsu.
  db.exec(`
    UPDATE sites SET lat = 0, lng = 0, location_source = 'pending_gps'
      WHERE location_source IS NULL;
    UPDATE checkpoints SET lat = 0, lng = 0, location_source = 'pending_gps'
      WHERE location_source IS NULL;
    DELETE FROM attendance_logs WHERE location_source IS NULL;
    DELETE FROM guard_positions WHERE location_source IS NULL;
    DELETE FROM sos_alerts WHERE location_source IS NULL;
    DELETE FROM incidents WHERE location_source IS NULL;
    DELETE FROM patrol_logs WHERE location_source IS NULL;
  `);
}

/**
 * Menambahkan role `owner` ke constraint tabel users pada database lama.
 * SQLite tidak mendukung perubahan CHECK, jadi tabel dibangun ulang dengan
 * menyalin seluruh kolom yang ada. Referensi foreign key dari tabel lain tetap
 * menunjuk ke `users` karena `legacy_alter_table` diaktifkan saat rename.
 */
function ensureOwnerRoleSupport() {
  const schema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { sql?: string } | undefined;
  if (!schema?.sql || schema.sql.includes("'owner'")) return;

  const columns = (db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>).map(
    (col) => col.name,
  );
  if (!columns.length) return;
  const columnList = columns.join(", ");
  const foreignKeys = db.pragma("foreign_keys", { simple: true }) as number;

  db.pragma("foreign_keys = OFF");
  db.pragma("legacy_alter_table = ON");
  db.exec("BEGIN");
  try {
    db.exec("ALTER TABLE users RENAME TO users_legacy_role_migration");
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        site_id INTEGER REFERENCES sites(id) ON DELETE SET NULL,
        nik TEXT NOT NULL,
        full_name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        phone TEXT,
        password_hash TEXT,
        role TEXT NOT NULL CHECK(role IN ('super_admin','owner','company_admin','supervisor','guard','client')),
        ptkp_status TEXT NOT NULL DEFAULT 'TK/0',
        base_salary INTEGER NOT NULL DEFAULT 5200000,
        fixed_allowance INTEGER NOT NULL DEFAULT 750000,
        biometric_consent_at TEXT,
        approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('pending','approved','rejected')),
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        face_enrollment_url TEXT,
        face_embedding TEXT,
        pin_hash TEXT
      )
    `);
    db.exec(
      `INSERT INTO users (${columnList}) SELECT ${columnList} FROM users_legacy_role_migration`,
    );
    db.exec("DROP TABLE users_legacy_role_migration");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    db.pragma("legacy_alter_table = OFF");
    db.pragma(`foreign_keys = ${foreignKeys ? "ON" : "OFF"}`);
  }
}

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      npwp TEXT,
      address TEXT,
      sos_escalation_minutes INTEGER NOT NULL DEFAULT 5,
      chat_retention_days INTEGER NOT NULL DEFAULT 90,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'WIB',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      geofence_radius_m INTEGER NOT NULL DEFAULT 150,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      site_id INTEGER REFERENCES sites(id) ON DELETE SET NULL,
      nik TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT,
      password_hash TEXT,
      role TEXT NOT NULL CHECK(role IN ('super_admin','owner','company_admin','supervisor','guard','client')),
      ptkp_status TEXT NOT NULL DEFAULT 'TK/0',
      base_salary INTEGER NOT NULL DEFAULT 5200000,
      fixed_allowance INTEGER NOT NULL DEFAULT 750000,
      biometric_consent_at TEXT,
      approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('pending','approved','rejected')),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_fingerprint TEXT NOT NULL,
      device_model TEXT NOT NULL,
      os_version TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      bound_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_fingerprint TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      actor_user_id INTEGER,
      actor_name TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attendance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      attendance_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('hadir','terlambat','izin','sakit','alpa','lembur')),
      check_in_at TEXT,
      check_out_at TEXT,
      lat REAL,
      lng REAL,
      distance_m INTEGER DEFAULT 0,
      liveness_score REAL DEFAULT 98.5,
      face_match_score REAL DEFAULT 97.2,
      is_geofence_valid INTEGER NOT NULL DEFAULT 1,
      is_mock_location INTEGER NOT NULL DEFAULT 0,
      is_rooted_device INTEGER NOT NULL DEFAULT 0,
      selfie_url TEXT,
      corrected_by_name TEXT,
      correction_note TEXT
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      leave_type TEXT NOT NULL CHECK(leave_type IN ('izin','sakit','cuti')),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      reviewed_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS checkpoints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      qr_secret TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      radius_m INTEGER NOT NULL DEFAULT 35,
      sequence_order INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS patrol_routes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      interval_minutes INTEGER NOT NULL DEFAULT 60,
      tolerance_minutes INTEGER NOT NULL DEFAULT 15,
      checkpoint_ids TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patrol_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      checkpoint_id INTEGER NOT NULL,
      patrol_route_id INTEGER,
      idempotency_key TEXT UNIQUE NOT NULL,
      scanned_at TEXT NOT NULL,
      synced_at TEXT NOT NULL DEFAULT (datetime('now')),
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      distance_m INTEGER NOT NULL,
      photo_url TEXT,
      notes TEXT,
      status TEXT NOT NULL CHECK(status IN ('on_time','late','out_of_radius'))
    );

    CREATE TABLE IF NOT EXISTS guard_positions (
      user_id INTEGER PRIMARY KEY,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      battery_level INTEGER NOT NULL DEFAULT 88,
      is_online INTEGER NOT NULL DEFAULT 1,
      last_activity TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      reporter_id INTEGER NOT NULL,
      assigned_to INTEGER,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('low','medium','high','critical')),
      status TEXT NOT NULL DEFAULT 'dilaporkan' CHECK(status IN ('dilaporkan','diproses','selesai','ditutup')),
      chronology TEXT NOT NULL,
      witnesses TEXT,
      lat REAL,
      lng REAL,
      photos_json TEXT NOT NULL DEFAULT '[]',
      comments_json TEXT NOT NULL DEFAULT '[]',
      occurred_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sos_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','acknowledged','en_route','resolved')),
      escalation_level INTEGER NOT NULL DEFAULT 1,
      note TEXT,
      acknowledged_by_name TEXT,
      acknowledged_at TEXT,
      resolved_by_name TEXT,
      resolved_at TEXT,
      resolution_note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER,
      room_type TEXT NOT NULL CHECK(room_type IN ('direct','site_group','shift_group')),
      name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      message_type TEXT NOT NULL DEFAULT 'text' CHECK(message_type IN ('text','photo','location')),
      body TEXT NOT NULL,
      attachment_url TEXT,
      lat REAL,
      lng REAL,
      is_read INTEGER NOT NULL DEFAULT 1,
      is_moderated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      max_hours REAL NOT NULL DEFAULT 8.0
    );

    CREATE TABLE IF NOT EXISTS shift_rosters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      shift_id INTEGER NOT NULL,
      roster_date TEXT NOT NULL,
      UNIQUE(user_id, roster_date)
    );

    CREATE TABLE IF NOT EXISTS shift_swaps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      requester_id INTEGER NOT NULL,
      target_user_id INTEGER NOT NULL,
      roster_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      approved_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bpjs_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      program_code TEXT NOT NULL,
      program_name TEXT NOT NULL,
      employee_rate REAL NOT NULL,
      company_rate REAL NOT NULL,
      wage_cap INTEGER
    );

    CREATE TABLE IF NOT EXISTS tax_ter_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ter_category TEXT NOT NULL CHECK(ter_category IN ('A','B','C')),
      min_gross INTEGER NOT NULL,
      max_gross INTEGER,
      rate_percent REAL NOT NULL,
      pmk_reference TEXT NOT NULL DEFAULT 'PMK 168/2023'
    );

    CREATE TABLE IF NOT EXISTS cash_advances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      installments INTEGER NOT NULL DEFAULT 1,
      remaining_balance INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','supervisor_approved','approved','rejected','settled')),
      approved_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payroll_periods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      period_month TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','locked','paid')),
      locked_at TEXT,
      locked_by_name TEXT,
      UNIQUE(company_id, period_month)
    );

    CREATE TABLE IF NOT EXISTS payroll_slips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      ter_rate_percent REAL NOT NULL,
      kasbon_deduction INTEGER NOT NULL,
      net_salary INTEGER NOT NULL
    );

    -- Index untuk endpoint distribusi (GROUP BY agregat dashboard)
    CREATE INDEX IF NOT EXISTS idx_attendance_dist
      ON attendance_logs (company_id, site_id, attendance_date, status);
    CREATE INDEX IF NOT EXISTS idx_attendance_user_dist
      ON attendance_logs (company_id, user_id, attendance_date, status);
    CREATE INDEX IF NOT EXISTS idx_incidents_dist
      ON incidents (company_id, site_id, occurred_at);
  `);

  // Migrasi harus berjalan untuk database lama maupun baru, tidak hanya saat seed.
  ensureRealLocationSchema();
  ensureColumn("users", "face_enrollment_url", "TEXT");
  ensureColumn("users", "face_embedding", "TEXT");
  ensureColumn("users", "pin_hash", "TEXT");
  ensureOwnerRoleSupport();

  // Pengaturan peran per perusahaan: nama jabatan fleksibel + checklist izin.
  // company_id = 0 menyimpan template global (dipakai Super Admin).
  db.exec(`
    CREATE TABLE IF NOT EXISTS role_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL DEFAULT 0,
      role TEXT NOT NULL,
      display_name TEXT,
      permissions_json TEXT NOT NULL DEFAULT '{}',
      updated_by_name TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, role)
    );
    CREATE INDEX IF NOT EXISTS idx_role_settings_company
      ON role_settings (company_id, role);
  `);

  // OTP email untuk login aplikasi mobile. Kode disimpan sebagai hash,
  // sekali pakai (dihapus setelah verifikasi), dan kedaluwarsa 5 menit.
  db.exec(`
    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_otp_codes_email
      ON otp_codes (email, id DESC);

    CREATE TABLE IF NOT EXISTS otp_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_otp_requests_email
      ON otp_requests (email, created_at);
  `);
  // Bersihkan sisa OTP kedaluwarsa agar tabel tidak tumbuh tanpa batas.
  db.prepare(`DELETE FROM otp_codes WHERE expires_at < ?`).run(Date.now() - 1000 * 60 * 60 * 24);
  db.prepare(`DELETE FROM otp_requests WHERE created_at < ?`).run(Date.now() - 1000 * 60 * 60 * 48);

  // Persetujuan kasbon: nilai final ditentukan approver, bukan nilai pengajuan.
  ensureColumn("cash_advances", "approved_amount", "INTEGER");

  // Add ticket_no column with unique index and backfill existing SOS records
  // Format: SOS-YYYYMMDD-NNNN (daily reset, WIB timezone)
  // Nomor lama yang formatnya tidak sesuai (mis. hasil build sebelumnya) dikosongkan
  // agar ikut dibackfill dengan format yang benar.
  db.prepare(
    `UPDATE sos_alerts
        SET ticket_no = NULL
      WHERE ticket_no IS NOT NULL
        AND ticket_no NOT GLOB 'SOS-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]'`,
  ).run();

  // Buang duplikat lama (mis. nomor dihitung per perusahaan) agar unique index
  // pasti bisa dibuat; nomor pengganti diberikan pada backfill di bawah.
  db.prepare(
    `UPDATE sos_alerts
        SET ticket_no = NULL
      WHERE ticket_no IS NOT NULL
        AND id NOT IN (
          SELECT MIN(id) FROM sos_alerts
           WHERE ticket_no IS NOT NULL
           GROUP BY ticket_no
        )`,
  ).run();

  const wibDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const dayKey = (value: string) => {
    const normalized = value.includes("T") ? value : value.replace(" ", "T") + "Z";
    const parts = wibDay.formatToParts(new Date(normalized));
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${pick("year")}${pick("month")}${pick("day")}`;
  };

  // Backfill urut created_at ASC per hari agar urutan tiket historis konsisten.
  const tickets = db
    .prepare(
      `SELECT id, created_at FROM sos_alerts
        WHERE ticket_no IS NULL
        ORDER BY created_at ASC, id ASC`,
    )
    .all() as Array<{ id: number; created_at: string }>;
  for (const t of tickets) {
    const dayStr = dayKey(t.created_at);
    const prefix = `SOS-${dayStr}`;
    // Find the next sequence number for this day
    const last = db.prepare(`SELECT COALESCE(MAX(CAST(SUBSTR(ticket_no, 14) AS INTEGER)), 0) as max_n FROM sos_alerts WHERE ticket_no LIKE ?`).get(`SOS-${dayStr}%`) as { max_n: number };
    const nextNum = last.max_n + 1;
    const ticketNo = `${prefix}-${String(nextNum).padStart(4, "0")}`;
    db.prepare(`UPDATE sos_alerts SET ticket_no = ? WHERE id = ?`).run(ticketNo, t.id);
  }
  // Create unique index for ticket_no (only if not already exists)
  try {
    db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_sos_ticket_no
         ON sos_alerts(ticket_no) WHERE ticket_no IS NOT NULL`,
    );
  } catch (error) {
    console.warn("Peringatan: indeks unik ticket_no SOS gagal dibuat.", error);
  }
  ensureColumn("cash_advances", "approved_installments", "INTEGER");
  ensureColumn("cash_advances", "approval_note", "TEXT");
  ensureColumn("cash_advances", "approved_at", "TEXT");
  // Periode payroll v2 perlu pemilik perusahaan agar tidak bocor antar-PT.
  ensureColumn("payroll_periode", "company_id", "INTEGER");
  // Data lama yang sudah disetujui memakai nominal/cicilan pengajuan.
  db.exec(
    `UPDATE cash_advances
        SET approved_amount = amount,
            approved_installments = installments
      WHERE status IN ('supervisor_approved', 'approved', 'settled')
        AND approved_amount IS NULL`,
  );
  db.exec(
    `UPDATE cash_advances SET approved_installments = installments WHERE approved_installments IS NULL`,
  );

  db.exec(`
    CREATE TABLE IF NOT EXISTS payroll_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hari_kerja_standar INTEGER NOT NULL DEFAULT 26,
      tarif_lembur_default INTEGER NOT NULL DEFAULT 25000,
      persen_bpjs_kesehatan REAL NOT NULL DEFAULT 1.0,
      persen_bpjs_tk REAL NOT NULL DEFAULT 3.0,
      progresif_tier_1 INTEGER NOT NULL DEFAULT 300000,
      progresif_tier_2 INTEGER NOT NULL DEFAULT 150000,
      progresif_tier_3 INTEGER NOT NULL DEFAULT 0,
      batas_maksimal_kasbon_persen INTEGER NOT NULL DEFAULT 40,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS master_gaji_karyawan (
      user_id INTEGER PRIMARY KEY,
      jabatan TEXT NOT NULL CHECK(jabatan IN ('Anggota','Danru')),
      gaji_pokok INTEGER NOT NULL,
      tarif_lembur_per_jam INTEGER NOT NULL DEFAULT 25000,
      ikut_bpjs INTEGER NOT NULL DEFAULT 1,
      potongan_bpjs_tetap INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS payroll_periode (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bulan TEXT NOT NULL,
      tahun INTEGER NOT NULL,
      site_lokasi TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','FINAL')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS payroll_detail (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payroll_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      total_hadir INTEGER NOT NULL DEFAULT 0,
      gaji_absen INTEGER NOT NULL DEFAULT 0,
      total_jam_lembur REAL NOT NULL DEFAULT 0,
      nominal_lembur INTEGER NOT NULL DEFAULT 0,
      tunjangan_progresif INTEGER NOT NULL DEFAULT 0,
      potongan_bpjs INTEGER NOT NULL DEFAULT 0,
      potongan_kasbon INTEGER NOT NULL DEFAULT 0,
      total_thp INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (payroll_id) REFERENCES payroll_periode(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  const settingsCount = db.prepare("SELECT COUNT(*) as c FROM payroll_settings").get() as { c: number };
  if (settingsCount.c === 0) {
    db.prepare(
      `INSERT INTO payroll_settings (hari_kerja_standar, tarif_lembur_default, persen_bpjs_kesehatan, persen_bpjs_tk, progresif_tier_1, progresif_tier_2, progresif_tier_3, batas_maksimal_kasbon_persen)
       VALUES (26, 25000, 1.0, 3.0, 300000, 150000, 0, 40)`,
    ).run();
  }

  // Nada dering alarm SOS yang dapat diatur super admin. Satu baris (id = 1)
  // dipakai bersama semua perangkat; guard hanya membaca konfigurasi ini.
  db.exec(`
    CREATE TABLE IF NOT EXISTS sos_alarm_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      tone TEXT NOT NULL DEFAULT 'sirine',
      frequency_hz INTEGER NOT NULL DEFAULT 1600,
      sweep_hz INTEGER NOT NULL DEFAULT 1100,
      duration_ms INTEGER NOT NULL DEFAULT 380,
      gap_ms INTEGER NOT NULL DEFAULT 70,
      volume REAL NOT NULL DEFAULT 0.98,
      vibration INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT,
      updated_by TEXT
    );
  `);
  db.prepare(`INSERT OR IGNORE INTO sos_alarm_settings (id) VALUES (1)`).run();

  const users = db.prepare("SELECT id, role FROM users WHERE role IN ('guard','supervisor','company_admin')").all() as Array<{ id: number; role: string }>;
  for (const u of users) {
    const exists = db.prepare("SELECT 1 FROM master_gaji_karyawan WHERE user_id = ?").get(u.id);
    if (!exists) {
      const jabatan = u.role === "supervisor" ? "Danru" : "Anggota";
      const gajiPokok = jabatan === "Danru" ? 5300000 : 4800000;
      db.prepare(
        `INSERT INTO master_gaji_karyawan (user_id, jabatan, gaji_pokok, tarif_lembur_per_jam, ikut_bpjs, potongan_bpjs_tetap)
         VALUES (?, ?, ?, 25000, 1, ?)`,
      ).run(u.id, jabatan, gajiPokok, Math.round(gajiPokok * 0.04));
    }
  }

  const companyCount = db.prepare("SELECT COUNT(*) as c FROM companies").get() as { c: number };
  if (companyCount.c > 0) return;
  // Setelah data demo dibersihkan (scripts/bersihkan-data-demo.mjs), jangan
  // isi ulang data simulasi walaupun tabel perusahaan kosong.
  if (process.env.DISABLE_DEMO_SEED === "1") return;
  const seedDisabled = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='app_meta'")
    .get()
    ? db.prepare("SELECT value FROM app_meta WHERE key='demo_seed_disabled'").get()
    : undefined;
  if (seedDisabled) return;

  seedInitialData();
  ensureRealLocationSchema();
}

function seedInitialData() {
  const insertCompany = db.prepare(
    `INSERT INTO companies (code, name, npwp, address, sos_escalation_minutes, chat_retention_days)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const c1 = insertCompany.run(
    "GARDA-ID",
    "PT Garda Nusantara Security",
    "01.842.519.3-012.000",
    "Jl. Jend. Sudirman Kav. 52-53, Jakarta Selatan",
    3,
    90,
  ).lastInsertRowid as number;

  const c2 = insertCompany.run(
    "SENTOSA-KWS",
    "PT Sentosa Kawasan Industri",
    "02.411.908.7-413.000",
    "Kawasan Industri Jababeka II, Cikarang, Bekasi",
    5,
    180,
  ).lastInsertRowid as number;

  const insertSite = db.prepare(
    `INSERT INTO sites (company_id, code, name, address, timezone, lat, lng, geofence_radius_m, location_source)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, 'pending_gps')`,
  );
  const s1 = insertSite.run(
    c1,
    "JKT-SCBD",
    "SCBD Sudirman Tower",
    "Jl. Jend. Sudirman Kav. 52, Jakarta",
    "WIB",
    180,
  ).lastInsertRowid as number;
  const s2 = insertSite.run(
    c1,
    "BALI-BENOA",
    "Pelabuhan Benoa Hub",
    "Jl. Raya Pelabuhan Benoa, Denpasar",
    "WITA",
    220,
  ).lastInsertRowid as number;
  const s3 = insertSite.run(
    c1,
    "MKS-LOG",
    "Terminal Logistik Makassar",
    "Jl. Nusantara Baru, Makassar",
    "WITA",
    200,
  ).lastInsertRowid as number;
  const s4 = insertSite.run(
    c2,
    "CKG-JAB2",
    "Jababeka Logistics Block C",
    "Jl. Industri Utama Blok C, Cikarang",
    "WIB",
    250,
  ).lastInsertRowid as number;

  // Seed users WITHOUT hardcoded plaintext passwords! Super Admin password is claimed on first run or via env.
  const insertUser = db.prepare(
    `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, ptkp_status, base_salary, fixed_allowance, biometric_consent_at, approval_status)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, datetime('now'), 'approved')`,
  );

  const uAdmin = insertUser.run(c1, null, "3174010001000001", "Hendra Wijaya", "admin@aplikasipatroli.id", "08118001001", "super_admin", "K/1", 14500000, 2500000).lastInsertRowid as number;
  const uHr = insertUser.run(c1, null, "3174010002000002", "Siti Rahmawati", "hrd@aplikasipatroli.id", "08118001002", "company_admin", "K/0", 9500000, 1500000).lastInsertRowid as number;
  const uDanru = insertUser.run(c1, s1, "3174010003000003", "Budi Santoso", "danru.scbd@aplikasipatroli.id", "08129002003", "supervisor", "K/2", 6800000, 1100000).lastInsertRowid as number;
  const uGuard1 = insertUser.run(c1, s1, "3275011405950004", "Arif Pratama", "arif.pratama@aplikasipatroli.id", "08138003004", "guard", "TK/0", 5250000, 750000).lastInsertRowid as number;
  const uGuard2 = insertUser.run(c1, s1, "3275022108930005", "Dedi Kurniawan", "dedi.kurniawan@aplikasipatroli.id", "08138003005", "guard", "K/1", 5250000, 750000).lastInsertRowid as number;
  const uGuard3 = insertUser.run(c1, s2, "5171030911960006", "I Made Putra", "made.putra@aplikasipatroli.id", "081339004006", "guard", "TK/1", 4950000, 650000).lastInsertRowid as number;
  const uGuard4 = insertUser.run(c1, s3, "7371041203940007", "Rahmat Hidayat", "rahmat.hidayat@aplikasipatroli.id", "081342005007", "guard", "K/2", 4850000, 650000).lastInsertRowid as number;
  const uClient = insertUser.run(c1, s1, "3174099901010008", "Dewi Lestari (Klien SCBD)", "client.scbd@scbd-tower.co.id", "08111009008", "client", "TK/0", 0, 0).lastInsertRowid as number;
  // Pending self-registered guard awaiting admin approval
  db.prepare(
    `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, ptkp_status, base_salary, fixed_allowance, approval_status)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 'guard', 'TK/0', 5250000, 750000, 'pending')`,
  ).run(c1, s1, "3275081802980009", "Fajar Nugroho", "fajar.nugroho@aplikasipatroli.id", "085711223344");

  // Company 2 guard for multi-tenant isolation test
  insertUser.run(c2, s4, "3216051107920010", "Agus Setiawan", "agus.setiawan@sentosakawasan.id", "081288990010", "guard", "K/1", 5400000, 800000);

  // Device Bindings (1 account = 1 active device)
  const insertDevice = db.prepare(
    `INSERT INTO user_devices (user_id, device_fingerprint, device_model, os_version) VALUES (?, ?, ?, ?)`,
  );
  insertDevice.run(uDanru, "ANDR-SM-A546E-98F1", "Samsung Galaxy A54 5G", "Android 14");
  insertDevice.run(uGuard1, "ANDR-RMX3630-44C2", "Realme Narzo 50", "Android 13");
  insertDevice.run(uGuard2, "IOS-IPH14-77A9", "iPhone 14", "iOS 17.5");
  insertDevice.run(uGuard3, "ANDR-V2203-31D8", "Vivo Y35", "Android 13");

  // Posisi petugas tidak di-seed: hanya data GPS perangkat yang disimpan.

  // Checkpoints
  const insertCp = db.prepare(
    `INSERT INTO checkpoints (company_id, site_id, code, name, qr_secret, lat, lng, radius_m, sequence_order, location_source)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, 'pending_gps')`,
  );
  const cp1 = insertCp.run(c1, s1, "CP-SCBD-01", "Pos Utama Lobby Utara", "QRSEC-SCBD-01-99A1", 35, 1).lastInsertRowid as number;
  const cp2 = insertCp.run(c1, s1, "CP-SCBD-02", "Akses Basement B1 & Genset", "QRSEC-SCBD-02-77B2", 40, 2).lastInsertRowid as number;
  const cp3 = insertCp.run(c1, s1, "CP-SCBD-03", "Gerbang Loading Dock Timur", "QRSEC-SCBD-03-55C3", 35, 3).lastInsertRowid as number;
  const cp4 = insertCp.run(c1, s1, "CP-SCBD-04", "Helipad & Ruang Panel Atap", "QRSEC-SCBD-04-33D4", 45, 4).lastInsertRowid as number;
  const cp5 = insertCp.run(c1, s2, "CP-BNA-01", "Dermaga Kontainer A", "QRSEC-BNA-01-21E5", 50, 1).lastInsertRowid as number;

  const route1 = db
    .prepare(
      `INSERT INTO patrol_routes (company_id, site_id, name, interval_minutes, tolerance_minutes, checkpoint_ids)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(c1, s1, "Rute Perimeter & Utilitas Malam", 60, 15, JSON.stringify([cp1, cp2, cp3, cp4])).lastInsertRowid as number;

  // Log patroli tidak di-seed: setiap scan harus berasal dari GPS perangkat.

  // Log absensi tidak di-seed: check-in harus memakai GPS perangkat.

  db.prepare(
    `INSERT INTO leave_requests (company_id, site_id, user_id, leave_type, start_date, end_date, reason, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(c1, s1, uGuard2, "izin", "2026-11-28", "2026-11-28", "Keperluan keluarga mendadak (pengurusan dokumen KTP)", "pending");

  // Insiden tidak di-seed: titik kejadian harus berasal dari GPS perangkat.

  // Riwayat SOS tidak di-seed: SOS harus dipicu dengan GPS perangkat.

  // Chat Rooms & Messages
  const roomSite = db
    .prepare(`INSERT INTO chat_rooms (company_id, site_id, room_type, name) VALUES (?, ?, 'site_group', ?)`)
    .run(c1, s1, "Grup Operasional SCBD Tower").lastInsertRowid as number;
  const roomShift = db
    .prepare(`INSERT INTO chat_rooms (company_id, site_id, room_type, name) VALUES (?, ?, 'shift_group', ?)`)
    .run(c1, s1, "Koordinasi Danru & Shift Malam").lastInsertRowid as number;
  const roomDirect = db
    .prepare(`INSERT INTO chat_rooms (company_id, site_id, room_type, name) VALUES (?, ?, 'direct', ?)`)
    .run(c1, s1, "Direct: Danru Budi ↔ Arif Pratama").lastInsertRowid as number;

  const insertMsg = db.prepare(
    `INSERT INTO chat_messages (room_id, sender_id, sender_name, sender_role, message_type, body) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  insertMsg.run(roomSite, uDanru, "Budi Santoso", "supervisor", "text", "Seluruh regu pagi harap cek kelengkapan HT dan baterai ponsel minimal 80% sebelum apel.");
  insertMsg.run(roomSite, uGuard1, "Arif Pratama", "guard", "text", "Siap Danru, posisi Pos Lobby Utara aman terkendali, baterai 84%.");
  insertMsg.run(roomShift, uGuard2, "Dedi Kurniawan", "guard", "text", "Laporan loading dock timur sudah dilengkapi foto kronologi di modul Insiden.");
  insertMsg.run(roomDirect, uDanru, "Budi Santoso", "supervisor", "text", "Rif, tolong pastikan CP-02 dicek ulang interval 02:00 WIB.");

  // Shifts & Rosters
  const insertShift = db.prepare(
    `INSERT INTO shifts (company_id, code, name, start_time, end_time, max_hours) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const shPagi = insertShift.run(c1, "PAGI", "Shift Pagi", "07:00", "15:00", 8).lastInsertRowid as number;
  const shSiang = insertShift.run(c1, "SIANG", "Shift Siang / Sore", "15:00", "23:00", 8).lastInsertRowid as number;
  const shMalam = insertShift.run(c1, "MALAM", "Shift Malam", "23:00", "07:00", 8).lastInsertRowid as number;

  const insertRoster = db.prepare(
    `INSERT INTO shift_rosters (company_id, site_id, user_id, shift_id, roster_date) VALUES (?, ?, ?, ?, ?)`,
  );
  const r1 = insertRoster.run(c1, s1, uDanru, shPagi, "2026-11-25").lastInsertRowid as number;
  const r2 = insertRoster.run(c1, s1, uGuard1, shPagi, "2026-11-25").lastInsertRowid as number;
  insertRoster.run(c1, s1, uGuard2, shSiang, "2026-11-25");
  insertRoster.run(c1, s2, uGuard3, shPagi, "2026-11-25");
  insertRoster.run(c1, s3, uGuard4, shMalam, "2026-11-25");
  insertRoster.run(c1, s1, uGuard1, shSiang, "2026-11-26");
  insertRoster.run(c1, s1, uGuard2, shPagi, "2026-11-26");
  void r1;

  db.prepare(
    `INSERT INTO shift_swaps (company_id, requester_id, target_user_id, roster_id, reason, status)
     VALUES (?, ?, ?, ?, ?, 'pending')`,
  ).run(c1, uGuard1, uGuard2, r2, "Ada jadwal perpanjangan SIM di Satpas pagi hari");

  // BPJS Config (Company 1 & Company 2)
  const insertBpjs = db.prepare(
    `INSERT INTO bpjs_configs (company_id, program_code, program_name, employee_rate, company_rate, wage_cap)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const cid of [c1, c2]) {
    insertBpjs.run(cid, "JKN", "BPJS Kesehatan", 0.01, 0.04, 12000000);
    insertBpjs.run(cid, "JHT", "Jaminan Hari Tua (JHT)", 0.02, 0.037, null);
    insertBpjs.run(cid, "JP", "Jaminan Pensiun (JP)", 0.01, 0.02, 10042300);
    insertBpjs.run(cid, "JKK", "Jaminan Kecelakaan Kerja (JKK)", 0.0, 0.0089, null);
    insertBpjs.run(cid, "JKM", "Jaminan Kematian (JKM)", 0.0, 0.003, null);
  }

  // PPh 21 TER Configs (PMK 168/2023 Representative Brackets for A, B, C)
  const insertTer = db.prepare(
    `INSERT INTO tax_ter_configs (ter_category, min_gross, max_gross, rate_percent, pmk_reference) VALUES (?, ?, ?, ?, 'PMK 168/2023')`,
  );
  const terA: Array<[number, number | null, number]> = [
    [0, 5400000, 0],
    [5400001, 5650000, 0.25],
    [5650001, 5950000, 0.5],
    [5950001, 6300000, 0.75],
    [6300001, 6750000, 1.0],
    [6750001, 7500000, 1.25],
    [7500001, 8550000, 1.5],
    [8550001, 9650000, 1.75],
    [9650001, 10050000, 2.0],
    [10050001, 12000000, 3.0],
    [12000001, 16000000, 5.0],
    [16000001, null, 9.0],
  ];
  const terB: Array<[number, number | null, number]> = [
    [0, 6200000, 0],
    [6200001, 6500000, 0.25],
    [6500001, 6850000, 0.5],
    [6850001, 7300000, 0.75],
    [7300001, 9200000, 1.0],
    [9200001, 10750000, 1.5],
    [10750001, 12550000, 2.5],
    [12550001, 16500000, 4.0],
    [16500001, null, 8.0],
  ];
  const terC: Array<[number, number | null, number]> = [
    [0, 6600000, 0],
    [6600001, 6950000, 0.25],
    [6950001, 7350000, 0.5],
    [7350001, 7800000, 0.75],
    [7800001, 8850000, 1.0],
    [8850001, 10950000, 1.5],
    [10950001, 14500000, 3.0],
    [14500001, null, 7.0],
  ];
  for (const [min, max, rate] of terA) insertTer.run("A", min, max, rate);
  for (const [min, max, rate] of terB) insertTer.run("B", min, max, rate);
  for (const [min, max, rate] of terC) insertTer.run("C", min, max, rate);

  // Kasbon (Cash Advances)
  const insertKasbon = db.prepare(
    `INSERT INTO cash_advances (company_id, user_id, amount, installments, remaining_balance, reason, status, approved_by_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insertKasbon.run(c1, uGuard2, 1500000, 3, 1000000, "Biaya masuk sekolah anak semester baru", "approved", "Siti Rahmawati");
  insertKasbon.run(c1, uGuard1, 800000, 2, 800000, "Perbaikan kendaraan operasional pribadi", "supervisor_approved", null);
  insertKasbon.run(c1, uGuard3, 1200000, 3, 1200000, "Keperluan pengobatan orang tua", "pending", null);

  // Audit Log seed
  const insertAudit = db.prepare(
    `INSERT INTO audit_logs (company_id, actor_user_id, actor_name, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  insertAudit.run(c1, uAdmin, "Hendra Wijaya", "SITE_GEOFENCE_UPDATED", "site", s1, "Radius geofence SCBD Sudirman Tower disetel ke 180 meter.");
  insertAudit.run(c1, uHr, "Siti Rahmawati", "KASBON_APPROVED", "cash_advance", 1, "Menyetujui kasbon Rp 1.500.000 (3x cicilan) untuk Dedi Kurniawan.");
  insertAudit.run(c1, uDanru, "Budi Santoso", "SOS_RESOLVED", "sos_alert", 1, "Menutup insiden SOS ruang pompa B1 dengan status aman.");

  void uClient;
}
