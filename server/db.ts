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
  // Laporan patroli: hingga 3 foto kondisi per scan (JSON array). photo_url = foto pertama.
  ensureColumn("patrol_logs", "photo_urls", "TEXT");
  /*
    Scan patroli yang DITOLAK server (QR salah, GPS, foto wajib, jeda, dsb.)
    dulu tidak tersimpan sama sekali, sehingga admin tidak tahu kenapa petugas
    "sudah patroli" tapi tidak ada di log. Sekarang dicatat di sini dan tampil
    di Log Aktivitas Patroli web sebagai "Ditolak".
  */
  db.exec(`
    CREATE TABLE IF NOT EXISTS patrol_scan_rejections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER,
      user_id INTEGER NOT NULL,
      checkpoint_id INTEGER,
      idempotency_key TEXT,
      reason TEXT NOT NULL,
      scanned_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      photo_urls TEXT,
      notes TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_patrol_rej_company_time ON patrol_scan_rejections(company_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_patrol_logs_company_time ON patrol_logs(company_id, scanned_at);
  `);
  // Absen yang dilakukan tanpa sinyal lalu dikirim belakangan.
  ensureColumn("attendance_logs", "is_offline", "INTEGER NOT NULL DEFAULT 0");
  // Tukar shift: salinan shift kedua pihak saat diajukan (siapa dengan siapa).
  ensureColumn("shift_swaps", "requester_shift", "TEXT");
  ensureColumn("shift_swaps", "target_shift", "TEXT");
  ensureColumn("shift_swaps", "decided_at", "TEXT");
  ensureColumn("attendance_logs", "check_out_offline", "INTEGER NOT NULL DEFAULT 0");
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
 * Modul 1 — sesi awet. Menambah kolom yang dibutuhkan untuk:
 * - rotasi refresh token (refresh_token_id, rotated_at, reuse_detected_at)
 * - "Paksa Logout" per perangkat/pengguna (revoked_at, revoked_by_name, revoke_reason)
 * - heartbeat & status "Tidak terhubung" (last_seen_at, last_heartbeat_at)
 * - daftar perangkat login per pengguna (device_model, os_version, app_version)
 * - token push notification per perangkat (push_token)
 *
 * Semua lewat ALTER TABLE ADD COLUMN sehingga tabel `sessions` dan
 * `user_devices` yang sudah ada tidak dibangun ulang dan data lama aman.
 */
function ensureDurableSessionSchema() {
  // Sesi: rotasi refresh token + pembatalan paksa + jejak aktivitas.
  ensureColumn("sessions", "refresh_token_id", "TEXT");
  ensureColumn("sessions", "rotated_at", "TEXT");
  ensureColumn("sessions", "reuse_detected_at", "TEXT");
  ensureColumn("sessions", "revoked_at", "TEXT");
  ensureColumn("sessions", "revoked_by_name", "TEXT");
  ensureColumn("sessions", "revoke_reason", "TEXT");
  ensureColumn("sessions", "last_seen_at", "TEXT");
  ensureColumn("sessions", "last_heartbeat_at", "TEXT");
  ensureColumn("sessions", "device_model", "TEXT");
  ensureColumn("sessions", "os_version", "TEXT");
  ensureColumn("sessions", "app_version", "TEXT");
  ensureColumn("sessions", "login_method", "TEXT");
  ensureColumn("sessions", "company_id", "INTEGER");

  // Perangkat: token push dibarui tiap aplikasi dibuka/login/token berubah.
  ensureColumn("user_devices", "push_token", "TEXT");
  ensureColumn("user_devices", "push_platform", "TEXT");
  ensureColumn("user_devices", "push_updated_at", "TEXT");
  ensureColumn("user_devices", "app_version", "TEXT");
  ensureColumn("user_devices", "readiness_json", "TEXT");
  ensureColumn("user_devices", "readiness_updated_at", "TEXT");

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_user_active
      ON sessions (user_id, revoked_at, expires_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_refresh
      ON sessions (id, refresh_token_id);
    CREATE INDEX IF NOT EXISTS idx_user_devices_push
      ON user_devices (user_id, is_active);
  `);

  // Sesi lama belum punya company_id: isi dari pemiliknya agar notifikasi
  // dan filter per PT (Modul 6) dapat memakai kolom ini.
  db.exec(`
    UPDATE sessions
       SET company_id = (SELECT company_id FROM users WHERE users.id = sessions.user_id)
     WHERE company_id IS NULL;
  `);
}

/**
 * Modul 2 — Master Shift & Jam Kerja.
 *
 * Tabel `shifts` yang sudah ada DIPAKAI ULANG (tidak membuat tabel shift baru),
 * hanya ditambah kolom yang belum ada. Jam kerja yang dipakai perhitungan
 * (toleransi terlambat, istirahat, bobot lembur) diambil dari sini, bukan
 * ditulis di kode.
 *
 * Perubahan jam shift diberi tanggal "BERLAKU MULAI" lewat tabel riwayat
 * `shift_versions`: jadwal & absensi masa lalu TIDAK boleh berubah hanya karena
 * admin memperbaiki jam shift hari ini. Tanpa riwayat, mengubah jam shift akan
 * membuat laporan keterlambatan bulan lalu ikut berubah.
 */
function ensureShiftMasterSchema() {
  // --- Kolom tambahan pada tabel shifts yang sudah ada ---
  // Shift boleh khusus satu lokasi (site_id) atau berlaku untuk semua lokasi
  // di PT itu (site_id NULL).
  ensureColumn("shifts", "site_id", "INTEGER");
  // Shift melewati tengah malam (mis. 23:00 - 07:00). Dihitung dari jam, tapi
  // disimpan agar kueri tidak perlu menebak.
  ensureColumn("shifts", "crosses_midnight", "INTEGER NOT NULL DEFAULT 0");
  // Istirahat tidak dihitung sebagai jam kerja berbayar.
  ensureColumn("shifts", "break_minutes", "INTEGER NOT NULL DEFAULT 0");
  // Toleransi terlambat & jendela absen KHUSUS shift ini. NULL = ikut
  // Pengaturan Bertingkat (lokasi -> PT -> global).
  ensureColumn("shifts", "late_tolerance_minutes", "INTEGER");
  ensureColumn("shifts", "open_before_minutes", "INTEGER");
  ensureColumn("shifts", "close_after_minutes", "INTEGER");
  // Bobot upah shift (mis. malam 1.25). Dipakai Modul 9.
  ensureColumn("shifts", "wage_multiplier", "REAL NOT NULL DEFAULT 1.0");
  // Shift nonaktif tidak bisa dipilih saat absen/penjadwalan baru, tetapi
  // roster & absensi lama yang menunjuk ke shift ini tetap utuh.
  ensureColumn("shifts", "is_active", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn("shifts", "notes", "TEXT");
  ensureColumn("shifts", "created_at", "TEXT");
  ensureColumn("shifts", "updated_at", "TEXT");
  ensureColumn("shifts", "updated_by_name", "TEXT");

  db.exec(`
    -- Riwayat jam shift dengan tanggal "BERLAKU MULAI".
    -- Jam yang berlaku untuk suatu tanggal = baris dengan effective_from
    -- terbesar yang <= tanggal itu.
    CREATE TABLE IF NOT EXISTS shift_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      shift_id INTEGER NOT NULL,
      effective_from TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      max_hours REAL NOT NULL,
      break_minutes INTEGER NOT NULL DEFAULT 0,
      crosses_midnight INTEGER NOT NULL DEFAULT 0,
      wage_multiplier REAL NOT NULL DEFAULT 1.0,
      late_tolerance_minutes INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_by_name TEXT,
      UNIQUE(shift_id, effective_from)
    );
    CREATE INDEX IF NOT EXISTS idx_shift_versions_lookup
      ON shift_versions (shift_id, effective_from);
    CREATE INDEX IF NOT EXISTS idx_shifts_company_active
      ON shifts (company_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_shifts_site
      ON shifts (company_id, site_id);
  `);

  // Shift lama belum punya jejak waktu: diisi agar kolom tidak kosong.
  db.exec(`UPDATE shifts SET created_at = datetime('now') WHERE created_at IS NULL`);

  // Tandai shift yang melewati tengah malam berdasarkan jamnya sendiri.
  db.exec(`
    UPDATE shifts
       SET crosses_midnight = 1
     WHERE crosses_midnight = 0 AND end_time <= start_time;
  `);

  // Setiap shift wajib punya minimal satu versi jam, supaya pencarian "jam
  // yang berlaku pada tanggal X" selalu menemukan baris. Versi pertama diberi
  // tanggal sangat lampau agar mencakup seluruh absensi yang sudah ada.
  db.exec(`
    INSERT INTO shift_versions
      (company_id, shift_id, effective_from, start_time, end_time, max_hours,
       break_minutes, crosses_midnight, wage_multiplier, created_by_name)
    SELECT s.company_id, s.id, '1970-01-01', s.start_time, s.end_time, s.max_hours,
           COALESCE(s.break_minutes, 0), COALESCE(s.crosses_midnight, 0),
           COALESCE(s.wage_multiplier, 1.0), 'Migrasi sistem'
      FROM shifts s
     WHERE NOT EXISTS (SELECT 1 FROM shift_versions v WHERE v.shift_id = s.id);
  `);
}

/**
 * Modul 3 — Absen wajib memilih shift lebih dulu.
 *
 * Shift yang dipilih disimpan di `attendance_logs` BESERTA salinan jamnya
 * (snapshot). Snapshot penting: bila jam shift diubah admin nanti, status
 * "terlambat" pada absensi yang sudah tercatat tidak boleh berubah.
 */
function ensureAttendanceShiftSchema() {
  ensureColumn("attendance_logs", "shift_id", "INTEGER");
  // Salinan jam shift saat absen masuk — bukan duplikat data master, tetapi
  // bukti jam apa yang dipakai menilai keterlambatan saat itu.
  ensureColumn("attendance_logs", "shift_code", "TEXT");
  ensureColumn("attendance_logs", "shift_name", "TEXT");
  ensureColumn("attendance_logs", "shift_start_time", "TEXT");
  ensureColumn("attendance_logs", "shift_end_time", "TEXT");
  ensureColumn("attendance_logs", "shift_break_minutes", "INTEGER");
  ensureColumn("attendance_logs", "shift_crosses_midnight", "INTEGER");
  ensureColumn("attendance_logs", "shift_wage_multiplier", "REAL");
  // Toleransi & menit terlambat yang dihitung server saat absen masuk.
  ensureColumn("attendance_logs", "late_tolerance_minutes", "INTEGER");
  ensureColumn("attendance_logs", "minutes_late", "INTEGER");
  // Dari mana shift didapat: dipilih petugas, atau dari jadwal roster.
  ensureColumn("attendance_logs", "shift_source", "TEXT");

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_attendance_shift
      ON attendance_logs (company_id, shift_id, attendance_date);
  `);

  // Absensi lama belum menyimpan shift: diisi dari roster tanggal itu bila
  // ada, supaya laporan lampau tetap bisa dikelompokkan per shift. Jamnya
  // diambil dari versi shift yang BERLAKU pada tanggal absensi, bukan jam
  // shift hari ini.
  db.exec(`
    UPDATE attendance_logs AS a
       SET shift_id = (
             SELECT r.shift_id FROM shift_rosters r
              WHERE r.user_id = a.user_id AND r.roster_date = a.attendance_date
           ),
           shift_source = 'roster_migrasi'
     WHERE a.shift_id IS NULL
       AND EXISTS (
             SELECT 1 FROM shift_rosters r
              WHERE r.user_id = a.user_id AND r.roster_date = a.attendance_date
           );
  `);
  db.exec(`
    UPDATE attendance_logs AS a
       SET shift_code = (SELECT s.code FROM shifts s WHERE s.id = a.shift_id),
           shift_name = (SELECT s.name FROM shifts s WHERE s.id = a.shift_id),
           shift_start_time = (
             SELECT v.start_time FROM shift_versions v
              WHERE v.shift_id = a.shift_id AND v.effective_from <= a.attendance_date
              ORDER BY v.effective_from DESC LIMIT 1
           ),
           shift_end_time = (
             SELECT v.end_time FROM shift_versions v
              WHERE v.shift_id = a.shift_id AND v.effective_from <= a.attendance_date
              ORDER BY v.effective_from DESC LIMIT 1
           )
     WHERE a.shift_id IS NOT NULL AND a.shift_code IS NULL;
  `);
}

/**
 * Modul 6 — penerima SOS.
 *
 * Dulu SOS disiarkan ke SEMUA perangkat yang login di satu PT
 * (`broadcastToCompany`), termasuk satpam yang sudah absen pulang dan sedang
 * tidur. Dua tabel di bawah mencatat, untuk setiap SOS:
 *
 *  - `sos_recipients` : siapa saja yang DIPILIH server sebagai penerima,
 *    beserta ALASAN-nya (sedang bertugas / komandan / admin PT / eskalasi).
 *    Tanpa catatan ini tidak ada cara membuktikan "kenapa saya tidak dapat
 *    notifikasi" setelah kejadian.
 *  - `sos_responders` : siapa yang benar-benar MELIHAT dan MERESPONS, dengan
 *    waktu server. Dipakai menghitung waktu tanggap.
 *
 * Keduanya memakai company_id agar tetap terisolasi per PT.
 */
function ensureSosRecipientSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sos_recipients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      sos_id INTEGER NOT NULL REFERENCES sos_alerts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      site_id INTEGER,
      /* bertugas | komandan | admin_pt | super_admin | lokasi_lain | pelapor */
      reason TEXT NOT NULL,
      /* Tingkat eskalasi saat orang ini ditambahkan (1..3). */
      escalation_level INTEGER NOT NULL DEFAULT 1,
      /* Apakah perangkatnya terhubung WebSocket saat SOS dikirim. */
      was_online INTEGER NOT NULL DEFAULT 0,
      notified_at TEXT NOT NULL DEFAULT (datetime('now')),
      seen_at TEXT,
      UNIQUE(sos_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_sos_recipients_sos
      ON sos_recipients (sos_id);
    CREATE INDEX IF NOT EXISTS idx_sos_recipients_user
      ON sos_recipients (company_id, user_id, notified_at);

    CREATE TABLE IF NOT EXISTS sos_responders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      sos_id INTEGER NOT NULL REFERENCES sos_alerts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      /* melihat | menuju | selesai */
      action TEXT NOT NULL,
      note TEXT,
      lat REAL,
      lng REAL,
      /* Detik dari SOS dibuat sampai aksi ini, dihitung server. */
      response_seconds INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_sos_responders_sos
      ON sos_responders (sos_id, created_at);

    CREATE TABLE IF NOT EXISTS sos_location_trail (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      sos_id INTEGER NOT NULL REFERENCES sos_alerts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      accuracy_m REAL,
      battery_level INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sos_location_trail_sos
      ON sos_location_trail (sos_id, id);
  `);

  // Mode pengiriman SOS disimpan di tiketnya sendiri, supaya laporan lama
  // tidak berubah arti bila pengaturan PT diubah kemudian.
  ensureColumn("sos_alerts", "dispatch_mode", "TEXT");
  ensureColumn("sos_alerts", "recipient_count", "INTEGER");
  ensureColumn("sos_alerts", "silent_mode", "INTEGER NOT NULL DEFAULT 0");
  // Modul 6 fields
  ensureColumn("sos_alerts", "emergency_type", "TEXT");
  ensureColumn("sos_alerts", "battery_level", "INTEGER");
  ensureColumn("sos_alerts", "sender_photo_url", "TEXT");
  ensureColumn("sos_alerts", "evidence_photo_url", "TEXT");
  ensureColumn("sos_alerts", "evidence_audio_url", "TEXT");
  ensureColumn("sos_alerts", "cancel_reason", "TEXT");
  ensureColumn("sos_alerts", "closure_status", "TEXT");
  ensureColumn("sos_alerts", "closed_by_name", "TEXT");
  ensureColumn("sos_alerts", "closed_at", "TEXT");
  ensureColumn("sos_alerts", "first_response_at", "TEXT");
  ensureColumn("sos_alerts", "last_location_at", "TEXT");
}

/**
 * Modul 7 — Customer Service (AI dulu, lalu 3 CS di Telegram).
 *
 * Tabel-tabel di bawah SENGAJA terpisah dari `chat_rooms`/`chat_messages` yang
 * sudah ada: chat itu untuk komunikasi antar petugas di dalam satu PT, dengan
 * aturan retensi dan moderasi sendiri. Tiket CS punya daur hidup berbeda
 * (antrean -> diambil satu CS -> selesai -> dinilai), penerusan ke Telegram,
 * dan WAJIB bisa diaudit. Menggabungkannya akan membuat kedua fitur saling
 * merusak aturan.
 *
 * Catatan isolasi multi-PT: setiap tabel memakai company_id. Pengaturan CS
 * (token bot, daftar CS, FAQ) juga per-PT, sehingga satu PT tidak bisa melihat
 * atau memakai bot PT lain.
 */
function ensureCustomerServiceSchema() {
  db.exec(`
    /* ---------------- Petugas CS (maksimal 3, ditegakkan di server) -------- */
    CREATE TABLE IF NOT EXISTS cs_agents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      /* Username Telegram atau nomor HP. HANYA untuk ditampilkan ke admin:
         bot Telegram TIDAK bisa mengirim pesan hanya dengan nomor HP. */
      telegram_username TEXT,
      phone TEXT,
      /* chat_id didapat setelah CS menekan link unik t.me/bot?start=KODE.
         Selama NULL, CS berstatus "Belum terhubung". */
      telegram_chat_id TEXT,
      /* Kode sekali pakai untuk menghubungkan akun. */
      link_code TEXT,
      link_code_expires_at TEXT,
      linked_at TEXT,
      priority INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by_name TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cs_agent_link_code
      ON cs_agents (link_code) WHERE link_code IS NOT NULL;
    /* Satu akun Telegram tidak boleh menjadi dua CS di PT yang sama. */
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cs_agent_chat
      ON cs_agents (company_id, telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;

    /* ---------------- Basis pengetahuan (FAQ/SOP) -------------------------- */
    CREATE TABLE IF NOT EXISTS cs_knowledge (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      tags TEXT,
      /* Dari tiket mana FAQ ini dibuat (tombol "Jadikan FAQ"). */
      source_ticket_id INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      use_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by_name TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_cs_knowledge_company
      ON cs_knowledge (company_id, is_active);

    /* ---------------- Tiket ------------------------------------------------- */
    CREATE TABLE IF NOT EXISTS cs_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      ticket_no TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      site_id INTEGER,
      site_name TEXT,
      category TEXT NOT NULL DEFAULT 'umum',
      priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('rendah','normal','tinggi')),
      /* ai      = masih dijawab AI
         antrean = sudah diteruskan, belum ada CS yang ambil
         ditangani = sudah diklaim satu CS
         selesai / ditutup */
      status TEXT NOT NULL DEFAULT 'ai'
        CHECK(status IN ('ai','antrean','ditangani','selesai','ditutup')),
      /* Mengapa diteruskan ke manusia: diminta | ai_gagal | topik_wajib | frustrasi */
      escalation_reason TEXT,
      /* Ringkasan buatan AI, dipakai di notifikasi Telegram. Ringkasan ini
         SENGAJA tidak memuat NIK/rekening/detail gaji. */
      ai_summary TEXT,
      ai_attempts INTEGER NOT NULL DEFAULT 0,
      claimed_by_agent_id INTEGER REFERENCES cs_agents(id) ON DELETE SET NULL,
      claimed_by_name TEXT,
      claimed_at TEXT,
      escalated_at TEXT,
      first_response_at TEXT,
      resolved_at TEXT,
      resolved_by_name TEXT,
      /* Apakah diselesaikan tanpa manusia (untuk statistik % selesai oleh AI). */
      resolved_by_ai INTEGER NOT NULL DEFAULT 0,
      rating INTEGER CHECK(rating IS NULL OR (rating >= 1 AND rating <= 5)),
      rating_note TEXT,
      /* Kapan notifikasi SLA terakhir dikirim ulang, agar tidak membanjiri. */
      sla_notified_at TEXT,
      sla_resend_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_cs_ticket_no
      ON cs_tickets (ticket_no);
    CREATE INDEX IF NOT EXISTS idx_cs_ticket_status
      ON cs_tickets (company_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_cs_ticket_user
      ON cs_tickets (company_id, user_id, created_at);

    /* ---------------- Pesan dalam tiket ------------------------------------ */
    CREATE TABLE IF NOT EXISTS cs_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      ticket_id INTEGER NOT NULL REFERENCES cs_tickets(id) ON DELETE CASCADE,
      /* pengguna | ai | cs | sistem */
      sender_type TEXT NOT NULL CHECK(sender_type IN ('pengguna','ai','cs','sistem')),
      sender_name TEXT NOT NULL,
      /* Diisi bila pengirimnya CS, untuk membuktikan siapa yang membalas. */
      agent_id INTEGER REFERENCES cs_agents(id) ON DELETE SET NULL,
      body TEXT NOT NULL,
      attachment_url TEXT,
      /* id pesan di Telegram, dipakai MENGEDIT notifikasi CS lain saat tiket
         sudah diambil (7.4). */
      telegram_message_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_cs_messages_ticket
      ON cs_messages (ticket_id, id);

    /* ---------------- Jejak notifikasi Telegram ---------------------------- */
    /* Dibutuhkan agar tombol pada notifikasi CS lain bisa dihapus setelah
       tiket diklaim: kita harus tahu message_id tiap CS. */
    CREATE TABLE IF NOT EXISTS cs_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      ticket_id INTEGER NOT NULL REFERENCES cs_tickets(id) ON DELETE CASCADE,
      agent_id INTEGER NOT NULL REFERENCES cs_agents(id) ON DELETE CASCADE,
      chat_id TEXT NOT NULL,
      message_id TEXT,
      /* Gagal kirim pun dicatat, supaya admin tahu CS mana yang tidak terjangkau. */
      send_error TEXT,
      is_superseded INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_cs_notif_ticket
      ON cs_notifications (ticket_id);

    /* ---------------- Pembatas laju per pengguna (7.6) --------------------- */
    /* Disimpan di database, bukan memori, supaya pembatas tetap berlaku
       setelah server di-restart dan tidak bisa dilewati dengan menunggu
       deploy. */
    CREATE TABLE IF NOT EXISTS cs_rate_limits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      /* "user:123" atau "tg:456789" */
      subject TEXT NOT NULL UNIQUE,
      window_started_at TEXT NOT NULL,
      hit_count INTEGER NOT NULL DEFAULT 0,
      blocked_until TEXT
    );
  `);

  /* Rahasia per-PT yang TIDAK boleh masuk app_settings biasa, karena nilai di
     app_settings dikirim apa adanya ke panel admin. Token bot disimpan
     terenkripsi di tabel terpisah dan hanya dibaca di sisi server. */
  db.exec(`
    CREATE TABLE IF NOT EXISTS cs_secrets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      /* telegram_bot_token | telegram_webhook_secret | ai_api_key */
      name TEXT NOT NULL,
      value_encrypted TEXT NOT NULL,
      /* Bentuk tersamar untuk ditampilkan ke admin. */
      masked_hint TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by_name TEXT,
      UNIQUE(company_id, name)
    );
  `);
}

/**
 * Menambahkan role `owner` ke constraint tabel users pada database lama.
 * SQLite tidak mendukung perubahan CHECK, jadi tabel dibangun ulang dengan
 * menyalin seluruh kolom yang ada. Referensi foreign key dari tabel lain tetap
 * menunjuk ke `users` karena `legacy_alter_table` diaktifkan saat rename.
 */
/**
 * Mengizinkan status 'PUBLISHED' pada payroll_periode.
 *
 * Tabel lama dibuat dengan CHECK(status IN ('DRAFT','FINAL')) sementara
 * endpoint "terbitkan slip" menulis 'PUBLISHED'. Akibatnya SQLite menolak
 * dengan "CHECK constraint failed" dan penerbitan slip TIDAK PERNAH berhasil
 * di database mana pun — bukan hanya database lama, karena definisi tabelnya
 * memang begitu sejak awal.
 *
 * SQLite tidak bisa mengubah CHECK lewat ALTER TABLE, jadi tabelnya dibangun
 * ulang. Skema baru disalin dari skema yang SEDANG berlaku lalu klausa
 * CHECK-nya saja yang diganti — bukan ditulis ulang dari nol — supaya kolom
 * yang ditambahkan ensureColumn di versi-versi sebelumnya (cutoff_mulai,
 * pembagi_lembur, published_at, dan seterusnya) ikut terbawa persis apa
 * adanya. Menulis ulang skema dari nol di sini berarti setiap kolom baru di
 * masa depan harus diingat dua kali, dan yang terlupa akan hilang diam-diam
 * beserta datanya.
 */
function ensurePayrollPublishedStatus() {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payroll_periode'")
    .get() as { sql?: string } | undefined;
  if (!row?.sql) return;
  // Sudah benar (termasuk database baru): tidak ada yang perlu dikerjakan.
  if (row.sql.includes("'PUBLISHED'")) return;

  const skemaBaru = row.sql.replace(
    /CHECK\s*\(\s*status\s+IN\s*\([^)]*\)\s*\)/i,
    "CHECK(status IN ('DRAFT','FINAL','PUBLISHED'))",
  );
  // Bila polanya tidak cocok, lebih baik berhenti daripada membangun ulang
  // tabel memakai skema yang tidak berubah (hanya memindahkan data tanpa guna).
  if (skemaBaru === row.sql) {
    console.warn(
      "[db] Lewati migrasi status payroll: klausa CHECK tidak dikenali. " +
        "Penerbitan slip akan tetap gagal sampai skemanya diperiksa manual.",
    );
    return;
  }

  const kolom = (
    db.prepare("PRAGMA table_info(payroll_periode)").all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (!kolom.length) return;
  const daftarKolom = kolom.join(", ");
  const foreignKeys = db.pragma("foreign_keys", { simple: true }) as number;

  db.pragma("foreign_keys = OFF");
  db.pragma("legacy_alter_table = ON");
  db.exec("BEGIN");
  try {
    db.exec("ALTER TABLE payroll_periode RENAME TO payroll_periode_legacy_status");
    db.exec(skemaBaru);
    db.exec(
      `INSERT INTO payroll_periode (${daftarKolom}) SELECT ${daftarKolom} FROM payroll_periode_legacy_status`,
    );
    db.exec("DROP TABLE payroll_periode_legacy_status");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    db.pragma("legacy_alter_table = OFF");
    db.pragma(`foreign_keys = ${foreignKeys ? "ON" : "OFF"}`);
  }
}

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
        role TEXT NOT NULL CHECK(role IN ('super_admin','owner','company_admin','supervisor','guard','client','pemantau')),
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

/**
 * Peran `pemantau` (memantau semua PT, hanya melihat) ditambahkan ke CHECK
 * kolom role. SQLite tidak bisa mengubah CHECK, jadi tabel users dibangun
 * ulang dari definisinya SENDIRI (semua kolom yang ada tetap dipakai), lalu
 * indeks/trigger dibuat lagi. Berjalan sekali; berikutnya langsung keluar.
 */
/**
 * Barcode checkpoint yang dibuat Super Admin untuk site PT lain SEBELUM
 * perbaikan "pilih PT -> site" tercatat di PT Super Admin, bukan PT pemilik
 * site. Petugas site itu tidak pernah menerima barcode tersebut di HP-nya,
 * sehingga setiap scan dijawab "Barcode tidak dikenali". Perbaikan ini
 * memindahkan barcode ke PT pemilik site-nya. Idempoten.
 */
function perbaikiPtCheckpoint() {
  const hasil = db
    .prepare(
      `UPDATE checkpoints
          SET company_id = (SELECT s.company_id FROM sites s WHERE s.id = checkpoints.site_id)
        WHERE EXISTS (
          SELECT 1 FROM sites s WHERE s.id = checkpoints.site_id AND s.company_id <> checkpoints.company_id
        )`,
    )
    .run();
  if (hasil.changes > 0) {
    console.log(`[db] ${hasil.changes} barcode checkpoint dipindah ke PT pemilik site-nya.`);
  }
}

function ensurePemantauRoleSupport() {
  const schema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { sql?: string } | undefined;
  if (!schema?.sql || schema.sql.includes("'pemantau'")) return;
  const sqlBaru = schema.sql.replace(/'client'\s*\)\s*\)/, "'client','pemantau'))");
  if (sqlBaru === schema.sql) {
    console.warn("[db] Definisi kolom role users tidak dikenali; peran pemantau belum ditambahkan.");
    return;
  }
  const columns = (db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>).map((c) => c.name);
  const columnList = columns.join(", ");
  const pelengkap = (
    db
      .prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'users' AND type IN ('index','trigger') AND sql IS NOT NULL")
      .all() as Array<{ sql: string }>
  ).map((r) => r.sql);
  const foreignKeys = db.pragma("foreign_keys", { simple: true }) as number;

  db.pragma("foreign_keys = OFF");
  db.pragma("legacy_alter_table = ON");
  db.exec("BEGIN");
  try {
    db.exec("ALTER TABLE users RENAME TO users_legacy_pemantau_migration");
    db.exec(sqlBaru);
    db.exec(`INSERT INTO users (${columnList}) SELECT ${columnList} FROM users_legacy_pemantau_migration`);
    db.exec("DROP TABLE users_legacy_pemantau_migration");
    for (const sql of pelengkap) db.exec(sql);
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
      role TEXT NOT NULL CHECK(role IN ('super_admin','owner','company_admin','supervisor','guard','client','pemantau')),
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

    /*
     * Anggota grup chat buatan Super Admin / Owner.
     *
     * Ruang bawaan (ruang PT dan grup per site) SENGAJA tidak punya baris di
     * sini: ruang tanpa anggota berarti terbuka untuk seluruh PT, persis
     * seperti perilaku lama. Begitu sebuah ruang punya minimal satu baris,
     * ruang itu hanya tampil dan bisa dibuka oleh anggotanya.
     */
    CREATE TABLE IF NOT EXISTS chat_room_members (
      room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (room_id, user_id)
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
  ensurePemantauRoleSupport();
  // Akun "absen bebas": absen di lokasi mana saja & kapan saja (diatur Super Admin).
  ensureColumn("users", "absen_bebas", "INTEGER NOT NULL DEFAULT 0");
  perbaikiPtCheckpoint();
  ensureDurableSessionSchema();
  ensureShiftMasterSchema();
  // Harus SETELAH ensureShiftMasterSchema: backfill-nya membaca shift_versions.
  ensureAttendanceShiftSchema();
  // Modul 6: memakai sos_alerts yang sudah ada, jadi harus setelah tabel itu
  // dibuat di blok CREATE TABLE utama di atas.
  ensureSosRecipientSchema();
  // Modul 7: tabel CS & tiket. Tidak bergantung tabel lain selain users/sites.
  ensureCustomerServiceSchema();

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
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','FINAL','PUBLISHED')),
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

  // Periode payroll v2 perlu pemilik perusahaan agar tidak bocor antar-PT.
  ensureColumn("payroll_periode", "company_id", "INTEGER");
  ensurePayrollPublishedStatus();
  /* Modul 9 — pengaturan payroll wajib milik satu PT. Tanpa ini satu baris
     pengaturan dipakai semua PT dan nilai PT lain ikut berubah. */
  ensureColumn("payroll_settings", "company_id", "INTEGER");
  ensureColumn("payroll_settings", "cutoff_mulai_hari", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn("payroll_settings", "cutoff_selesai_hari", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("payroll_settings", "pembagi_lembur", "INTEGER NOT NULL DEFAULT 173");
  ensureColumn("payroll_settings", "pembulatan_rupiah", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn("payroll_settings", "pph21_mode", "TEXT NOT NULL DEFAULT 'NONAKTIF'");
  ensureColumn("payroll_settings", "updated_at", "TEXT");
  ensureColumn("payroll_settings", "updated_by_name", "TEXT");
  /* Profil PT untuk kepala slip. Dipakai ulang dari `companies`, hanya kolom
     yang belum ada yang ditambah. */
  ensureColumn("companies", "logo_url", "TEXT");
  ensureColumn("companies", "city", "TEXT");
  ensureColumn("companies", "hrd_name", "TEXT");
  ensureColumn("companies", "hrd_signature_url", "TEXT");
  /* Tanggal mulai bekerja tampil di kepala slip. */
  ensureColumn("users", "join_date", "TEXT");
  /* Foto profil pilihan pengguna sendiri (Profil -> Ganti foto). */
  ensureColumn("users", "profile_photo_url", "TEXT");
  /* Sandi awal dari admin (mis. "1234" lewat Tambah Banyak): wajib diganti
     pemilik akun setelah scan wajah pertama kali masuk. */
  ensureColumn("users", "must_change_password", "INTEGER NOT NULL DEFAULT 0");
  /* Snapshot periode: nilai ikut terkunci saat finalisasi. */
  ensureColumn("payroll_periode", "cutoff_mulai", "TEXT");
  ensureColumn("payroll_periode", "cutoff_selesai", "TEXT");
  ensureColumn("payroll_periode", "pembagi_lembur", "INTEGER");
  ensureColumn("payroll_periode", "pembulatan_rupiah", "INTEGER");
  ensureColumn("payroll_periode", "hari_kerja_standar", "INTEGER");
  ensureColumn("payroll_periode", "finalized_at", "TEXT");
  ensureColumn("payroll_periode", "finalized_by_name", "TEXT");
  ensureColumn("payroll_periode", "published_at", "TEXT");
  ensureColumn("payroll_periode", "published_by_name", "TEXT");
  /* Rangkuman kehadiran + lokasi tugas pada slip (Modul 9.1). */
  for (const kolom of [
    "hari_tidak_hadir", "hari_cuti", "hari_izin", "hari_sakit",
    "kali_terlambat", "kali_pulang_cepat", "kali_lupa_absen",
    "kali_izin_setengah_hari", "kali_izin_tengah_jam", "kali_shift_malam",
  ]) {
    ensureColumn("payroll_detail", kolom, "INTEGER NOT NULL DEFAULT 0");
  }
  ensureColumn("payroll_detail", "jam_lembur_terbobot", "REAL NOT NULL DEFAULT 0");
  ensureColumn("payroll_detail", "persen_checkpoint", "REAL NOT NULL DEFAULT 0");
  ensureColumn("payroll_detail", "lokasi_tugas", "TEXT");
  ensureColumn("payroll_detail", "total_pendapatan", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("payroll_detail", "total_potongan", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("payroll_detail", "catatan_koreksi", "TEXT");
  /* Nilai dasar per karyawan: kolom lama hanya punya gaji pokok. */
  ensureColumn("master_gaji_karyawan", "company_id", "INTEGER");
  ensureColumn("master_gaji_karyawan", "tunjangan_jabatan", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("master_gaji_karyawan", "tunjangan_parkir", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("master_gaji_karyawan", "uang_makan_per_hari", "INTEGER NOT NULL DEFAULT 0");

  /* ---------------------------------------------------------------- Modul 9
     Master komponen gaji per PT. Satu baris = satu baris di slip.
     `metode` menentukan cara hitung; `nilai` artinya bergantung metode:
       TETAP            nilai rupiah per bulan
       PER_HARI_HADIR   nilai rupiah dikali hari hadir
       PER_KEJADIAN     nilai rupiah dikali jumlah kejadian (`pemicu`)
       PER_SHIFT        nilai rupiah dikali jumlah shift (`pemicu`)
       PERSENTASE       persen dari `dasar` (opsional `batas_upah`)
       LEMBUR           nilai = pengali upah lembur
       INSENTIF_PATROLI nilai rupiah bila persen checkpoint >= `ambang`
       MANUAL           diisi HRD saat review, tidak dihitung otomatis
     Berlaku untuk semua / jabatan / lokasi tertentu; `override` per karyawan
     disimpan di payroll_komponen_karyawan. */
  db.exec(`
    CREATE TABLE IF NOT EXISTS payroll_komponen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      kode TEXT NOT NULL,
      nama TEXT NOT NULL,
      tipe TEXT NOT NULL CHECK(tipe IN ('PENDAPATAN','POTONGAN')),
      metode TEXT NOT NULL CHECK(metode IN (
        'TETAP','PER_HARI_HADIR','PER_KEJADIAN','PER_SHIFT',
        'PERSENTASE','LEMBUR','INSENTIF_PATROLI','MANUAL'
      )),
      nilai REAL NOT NULL DEFAULT 0,
      dasar TEXT,
      batas_upah INTEGER,
      pemicu TEXT,
      ambang REAL,
      urutan INTEGER NOT NULL DEFAULT 0,
      aktif INTEGER NOT NULL DEFAULT 1,
      berlaku_untuk TEXT NOT NULL DEFAULT 'SEMUA'
        CHECK(berlaku_untuk IN ('SEMUA','JABATAN','LOKASI')),
      berlaku_jabatan TEXT,
      berlaku_site_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT,
      updated_by_name TEXT,
      UNIQUE(company_id, kode)
    );

    /* Override nilai komponen untuk satu karyawan. NULL nilai = pakai master. */
    CREATE TABLE IF NOT EXISTS payroll_komponen_karyawan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      komponen_id INTEGER NOT NULL REFERENCES payroll_komponen(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      nilai REAL,
      aktif INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT,
      updated_by_name TEXT,
      UNIQUE(komponen_id, user_id)
    );

    /* Rincian slip hasil hitung. Setelah FINAL baris ini jadi snapshot:
       perubahan tarif di master tidak lagi mengubah slip lama. */
    CREATE TABLE IF NOT EXISTS payroll_slip_komponen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payroll_detail_id INTEGER NOT NULL
        REFERENCES payroll_detail(id) ON DELETE CASCADE,
      komponen_id INTEGER,
      kode TEXT NOT NULL,
      nama TEXT NOT NULL,
      tipe TEXT NOT NULL CHECK(tipe IN ('PENDAPATAN','POTONGAN')),
      metode TEXT NOT NULL,
      urutan INTEGER NOT NULL DEFAULT 0,
      dasar_hitung TEXT,
      jumlah INTEGER NOT NULL DEFAULT 0,
      diisi_manual INTEGER NOT NULL DEFAULT 0,
      UNIQUE(payroll_detail_id, kode)
    );

    CREATE INDEX IF NOT EXISTS idx_payroll_komponen_pt
      ON payroll_komponen (company_id, aktif, urutan);
    CREATE INDEX IF NOT EXISTS idx_payroll_slip_komponen_detail
      ON payroll_slip_komponen (payroll_detail_id, urutan);
  `);

  /* Modul 9 — pengaturan payroll jadi satu baris per PT.
     Baris lama tanpa company_id dihibahkan ke PT pertama agar nilai yang
     sudah dipakai HRD tidak hilang; PT lain dapat baris default sendiri. */
  const ptPertama = db
    .prepare("SELECT id FROM companies ORDER BY id ASC LIMIT 1")
    .get() as { id: number } | undefined;
  if (ptPertama) {
    db.prepare("UPDATE payroll_settings SET company_id = ? WHERE company_id IS NULL")
      .run(ptPertama.id);
  } else {
    db.prepare("DELETE FROM payroll_settings WHERE company_id IS NULL").run();
  }
  /* Satu baris per PT; sisa duplikat (jika ada) dibuang agar `LIMIT 1` tidak
     memilih baris acak. */
  db.exec(
    `DELETE FROM payroll_settings
      WHERE id NOT IN (SELECT MIN(id) FROM payroll_settings GROUP BY company_id)`,
  );
  for (const pt of db.prepare("SELECT id FROM companies").all() as Array<{ id: number }>) {
    seedPayrollPt(pt.id);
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

/**
 * Modul 9 — menyiapkan pengaturan payroll + komponen gaji default untuk satu PT.
 * Aman dipanggil berulang: hanya mengisi yang belum ada, tidak menimpa nilai
 * yang sudah diubah HRD.
 */
export function seedPayrollPt(companyId: number) {
  const ada = db
    .prepare("SELECT 1 FROM payroll_settings WHERE company_id = ?")
    .get(companyId);
  if (!ada) {
    db.prepare(
      `INSERT INTO payroll_settings
         (company_id, hari_kerja_standar, tarif_lembur_default,
          persen_bpjs_kesehatan, persen_bpjs_tk,
          progresif_tier_1, progresif_tier_2, progresif_tier_3,
          batas_maksimal_kasbon_persen,
          cutoff_mulai_hari, cutoff_selesai_hari, pembagi_lembur,
          pembulatan_rupiah, pph21_mode)
       VALUES (?, 26, 25000, 1.0, 3.0, 300000, 150000, 0, 40, 1, 0, 173, 1, 'NONAKTIF')`,
    ).run(companyId);
  }

  /* Komponen default Modul 9.2. Semuanya bisa diubah/dinonaktifkan HRD.
     `nilai` 0 pada komponen TETAP berarti "ambil dari master gaji karyawan"
     lewat `dasar`; lihat hitungKomponen() di server/payroll-slip.ts. */
  const bawaan: Array<{
    kode: string; nama: string; tipe: "PENDAPATAN" | "POTONGAN"; metode: string;
    nilai?: number; dasar?: string; batas_upah?: number | null;
    pemicu?: string; ambang?: number; urutan: number;
  }> = [
    { kode: "GAJI_POKOK", nama: "Gaji Pokok", tipe: "PENDAPATAN", metode: "TETAP", dasar: "gaji_pokok", urutan: 10 },
    { kode: "TUNJ_JABATAN", nama: "Tunjangan Jabatan", tipe: "PENDAPATAN", metode: "TETAP", dasar: "tunjangan_jabatan", urutan: 20 },
    { kode: "TUNJ_PARKIR", nama: "Tunjangan Parkir", tipe: "PENDAPATAN", metode: "TETAP", dasar: "tunjangan_parkir", urutan: 30 },
    { kode: "UANG_MAKAN", nama: "Uang Makan", tipe: "PENDAPATAN", metode: "PER_HARI_HADIR", dasar: "uang_makan_per_hari", urutan: 40 },
    { kode: "LEMBUR", nama: "Lembur", tipe: "PENDAPATAN", metode: "LEMBUR", nilai: 1, urutan: 50 },
    { kode: "TUNJ_SHIFT_MALAM", nama: "Tunjangan Shift Malam", tipe: "PENDAPATAN", metode: "PER_SHIFT", nilai: 0, pemicu: "shift_malam", urutan: 60 },
    { kode: "INSENTIF_PATROLI", nama: "Insentif Patroli", tipe: "PENDAPATAN", metode: "INSENTIF_PATROLI", nilai: 0, ambang: 90, urutan: 70 },
    { kode: "POT_ABSEN", nama: "Potongan Absen", tipe: "POTONGAN", metode: "PER_KEJADIAN", nilai: 0, pemicu: "tidak_hadir", urutan: 110 },
    { kode: "POT_TERLAMBAT", nama: "Potongan Terlambat", tipe: "POTONGAN", metode: "PER_KEJADIAN", nilai: 0, pemicu: "terlambat", urutan: 120 },
    { kode: "BPJS_KESEHATAN", nama: "BPJS Kesehatan", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 1, dasar: "gaji_pokok", urutan: 130 },
    { kode: "BPJS_JHT", nama: "BPJS TK - JHT", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 2, dasar: "gaji_pokok", urutan: 140 },
    { kode: "BPJS_JP", nama: "BPJS TK - JP", tipe: "POTONGAN", metode: "PERSENTASE", nilai: 1, dasar: "gaji_pokok", urutan: 150 },
    { kode: "PPH21", nama: "PPh 21", tipe: "POTONGAN", metode: "MANUAL", nilai: 0, urutan: 160 },
  ];

  const sisip = db.prepare(
    `INSERT OR IGNORE INTO payroll_komponen
       (company_id, kode, nama, tipe, metode, nilai, dasar, batas_upah,
        pemicu, ambang, urutan, aktif, berlaku_untuk)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'SEMUA')`,
  );
  for (const k of bawaan) {
    sisip.run(
      companyId, k.kode, k.nama, k.tipe, k.metode,
      k.nilai ?? 0, k.dasar ?? null, k.batas_upah ?? null,
      k.pemicu ?? null, k.ambang ?? null, k.urutan,
    );
  }

  /* master_gaji_karyawan lama tidak punya company_id. */
  db.prepare(
    `UPDATE master_gaji_karyawan
        SET company_id = ?
      WHERE company_id IS NULL
        AND user_id IN (SELECT id FROM users WHERE company_id = ?)`,
  ).run(companyId, companyId);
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

  const uAdmin = insertUser.run(c1, null, "3174010001000001", "Cakra IT", "admin@aplikasipatroli.id", "08118001001", "super_admin", "K/1", 14500000, 2500000).lastInsertRowid as number;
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
  insertAudit.run(c1, uAdmin, "Cakra IT", "SITE_GEOFENCE_UPDATED", "site", s1, "Radius geofence SCBD Sudirman Tower disetel ke 180 meter.");
  insertAudit.run(c1, uHr, "Siti Rahmawati", "KASBON_APPROVED", "cash_advance", 1, "Menyetujui kasbon Rp 1.500.000 (3x cicilan) untuk Dedi Kurniawan.");
  insertAudit.run(c1, uDanru, "Budi Santoso", "SOS_RESOLVED", "sos_alert", 1, "Menutup insiden SOS ruang pompa B1 dengan status aman.");

  void uClient;
}
