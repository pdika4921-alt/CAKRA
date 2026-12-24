/**
 * Pengaturan bertingkat: Default Global (Super Admin) -> Per PT -> Per Lokasi.
 *
 * Satu tabel `app_settings` menyimpan semua nilai yang sebelumnya ditulis
 * langsung di kode (jam shift, tarif, persentase, radius, durasi, batas waktu).
 * Nilai yang paling khusus yang berlaku: lokasi mengalahkan PT, PT mengalahkan
 * default global.
 *
 * Skema baris:
 *   scope = 'global' -> company_id = 0, site_id = 0
 *   scope = 'company' -> company_id = <id PT>, site_id = 0
 *   scope = 'site' -> company_id = <id PT>, site_id = <id lokasi>
 *
 * company_id/site_id memakai 0 (bukan NULL) supaya UNIQUE index bekerja:
 * di SQLite, NULL tidak pernah sama dengan NULL sehingga baris duplikat lolos.
 */
import type { Express } from "express";
import type Database from "better-sqlite3";
import type { AuthenticatedRequest, AuthUser } from "./auth.ts";

export type SettingScope = "global" | "company" | "site";

/** Tipe nilai yang didukung. Disimpan sebagai TEXT, divalidasi saat tulis. */
export type SettingType = "int" | "float" | "bool" | "string" | "time" | "json";

export interface SettingDef {
  key: string;
  label: string;
  group: string;
  type: SettingType;
  /** Nilai bawaan pabrik, dipakai bila baris global belum ada. */
  default: string;
  /** Satuan untuk ditampilkan di panel admin (menit, meter, %, dst). */
  unit?: string;
  /** Batas bawah/atas untuk int & float. */
  min?: number;
  max?: number;
  /**
   * Boleh di-override per lokasi? Harus diaktifkan eksplisit (opt-in).
   * Bila tidak diisi, pengaturan hanya dapat diatur di tingkat Global & PT.
   */
  perSite?: boolean;
  /** Keterangan singkat di panel admin. */
  help?: string;
  /**
   * Hanya Super Admin yang boleh mengubah (mis. modul aktif per PT, mode
   * absen). Admin PT tetap bisa MELIHAT nilainya.
   */
  superAdminOnly?: boolean;
}

/**
 * Katalog pengaturan. SATU-SATUNYA tempat nilai bawaan ditulis.
 * Kode lain WAJIB membaca lewat resolveSetting(), tidak boleh menulis angka
 * langsung di logika bisnis.
 */
export const SETTING_CATALOG: SettingDef[] = [
  // ---------------------------------------------------------------- Sesi login
  {
    key: "sesi.refresh_token_hari",
    label: "Umur refresh token",
    group: "Sesi Login",
    type: "int",
    default: "30",
    unit: "hari",
    min: 1,
    max: 365,
    help: "Selama refresh token masih berlaku, pengguna tidak perlu login penuh.",
  },
  {
    key: "sesi.access_token_jam",
    label: "Umur access token",
    group: "Sesi Login",
    type: "int",
    default: "12",
    unit: "jam",
    min: 1,
    max: 72,
  },
  {
    key: "sesi.idle_sebelum_pin_menit",
    label: "Waktu idle sebelum minta PIN",
    group: "Sesi Login",
    type: "int",
    default: "30",
    unit: "menit",
    min: 1,
    max: 1440,
    help: "Setelah idle selama ini, aplikasi minta PIN 6 digit / biometrik (bukan login ulang).",
  },
  {
    key: "sesi.kunci_pin_aktif",
    label: "Aktifkan kunci PIN / biometrik",
    group: "Sesi Login",
    type: "bool",
    default: "true",
  },
  {
    key: "sesi.izinkan_multi_perangkat",
    label: "Izinkan login di beberapa perangkat",
    group: "Sesi Login",
    type: "bool",
    default: "true",
    help: "Bila dimatikan, login baru akan memaksa logout perangkat sebelumnya.",
  },
  {
    key: "sesi.heartbeat_detik",
    label: "Jeda heartbeat saat bertugas",
    group: "Sesi Login",
    type: "int",
    default: "120",
    unit: "detik",
    min: 30,
    max: 1800,
  },
  {
    key: "sesi.batas_tidak_terhubung_menit",
    label: "Batas hilang kontak sebelum ditandai",
    group: "Sesi Login",
    type: "int",
    default: "10",
    unit: "menit",
    min: 2,
    max: 120,
    help: 'Heartbeat hilang lebih lama dari ini -> dashboard menandai "Tidak terhubung".',
  },
  {
    key: "sesi.interval_lokasi_detik",
    label: "Jeda kirim lokasi saat bertugas",
    group: "Sesi Login",
    type: "int",
    default: "60",
    unit: "detik",
    min: 15,
    max: 1800,
    perSite: true,
  },

  // --------------------------------------------------------------- Aturan absen
  {
    key: "absen.mode_pilih_shift",
    label: "Mode pilih shift",
    group: "Aturan Absen",
    type: "string",
    default: "BEBAS",
    perSite: true,
    superAdminOnly: true,
    help: "BEBAS = manual, karyawan memilih shift sendiri saat absen. TERJADWAL = hanya shift sesuai jadwal (hasil import/jadwal shift) hari itu.",
  },
  {
    key: "shift.tukar_min_hari",
    label: "Batas pengajuan tukar shift",
    group: "Aturan Absen",
    type: "int",
    default: "1",
    unit: "hari sebelum",
    min: 0,
    max: 14,
    help: "Tukar shift wajib diajukan paling lambat sekian hari sebelum tanggal jadwal (1 = H-1). 0 = boleh di hari yang sama.",
  },
  {
    key: "absen.izinkan_offline",
    label: "Izinkan absen offline (tanpa sinyal)",
    group: "Aturan Absen",
    type: "bool",
    default: "true",
    perSite: true,
    help: "Absen yang dilakukan tanpa sinyal disimpan di HP lalu dikirim otomatis saat online. Waktu yang dicatat adalah waktu absen di HP, ditandai OFFLINE.",
  },
  {
    key: "absen.offline_maks_jam",
    label: "Batas umur absen offline",
    group: "Aturan Absen",
    type: "int",
    default: "24",
    unit: "jam",
    min: 1,
    max: 72,
    perSite: true,
    help: "Absen offline yang baru terkirim lebih lama dari ini ditolak.",
  },
  {
    key: "absen.buka_sebelum_menit",
    label: "Batas info absen lebih awal",
    group: "Aturan Absen",
    help: "Hanya keterangan jam di layar pilih shift; absen tidak dikunci.",
    type: "int",
    default: "60",
    unit: "menit",
    min: 0,
    max: 720,
    perSite: true,
  },
  {
    key: "absen.tutup_setelah_menit",
    label: "Batas info absen lewat jam",
    group: "Aturan Absen",
    help: "Hanya keterangan jam di layar pilih shift; absen tidak dikunci.",
    type: "int",
    default: "120",
    unit: "menit",
    min: 0,
    max: 720,
    perSite: true,
  },
  {
    key: "absen.toleransi_terlambat_menit",
    label: "Toleransi terlambat",
    group: "Aturan Absen",
    type: "int",
    default: "10",
    unit: "menit",
    min: 0,
    max: 240,
    perSite: true,
  },
  {
    key: "absen.batas_pulang_setelah_menit",
    label: "Batas absen pulang setelah shift selesai",
    group: "Aturan Absen",
    type: "int",
    default: "180",
    unit: "menit",
    min: 0,
    max: 1440,
    perSite: true,
    help: 'Lewat batas ini tanpa absen pulang -> status "Lupa Absen".',
  },
  {
    key: "absen.radius_gps_meter",
    label: "Radius GPS absen",
    group: "Aturan Absen",
    type: "int",
    default: "150",
    unit: "meter",
    min: 10,
    max: 5000,
    perSite: true,
  },
  {
    key: "absen.wajib_selfie",
    label: "Wajib selfie saat absen",
    group: "Aturan Absen",
    type: "bool",
    default: "true",
    perSite: true,
  },
  {
    key: "absen.tolak_fake_gps",
    label: "Tolak Fake GPS / lokasi palsu",
    group: "Aturan Absen",
    type: "bool",
    default: "true",
    perSite: true,
    help: "APK memeriksa apakah lokasi berasal dari aplikasi lokasi palsu (mock location). Bila YA, absen & scan patroli ditolak; bila TIDAK, tetap diterima tetapi ditandai di rekap.",
  },
  {
    key: "absen.tolak_hp_root",
    label: "Tolak HP root",
    group: "Aturan Absen",
    type: "bool",
    default: "false",
    perSite: true,
    help: "HP yang di-root bisa memalsukan lokasi tanpa terdeteksi. Bawaan TIDAK (hanya ditandai) supaya petugas dengan ROM modifikasi tidak terkunci tiba-tiba.",
  },
  {
    key: "absen.periode_mode",
    label: "Periode jadwal & gaji",
    group: "Aturan Absen",
    type: "string",
    default: "BULAN_KALENDER",
    help: "BULAN_KALENDER = tgl 1 s/d akhir bulan. CUT_OFF = memakai tanggal cut-off.",
  },
  {
    key: "absen.cutoff_tanggal_mulai",
    label: "Tanggal mulai cut-off",
    group: "Aturan Absen",
    type: "int",
    default: "21",
    min: 1,
    max: 28,
    help: "Dipakai bila periode = CUT_OFF. Contoh 21 berarti periode 21 s/d 20 bulan berikutnya.",
  },
  {
    key: "absen.izinkan_admin_pt_ubah_shift",
    label: "Izinkan Admin PT mengubah jam shift",
    group: "Aturan Absen",
    type: "bool",
    default: "false",
    help: "Bila TIDAK, Admin PT hanya dapat melihat master shift.",
  },

  // ----------------------------------------------------------------------- SOS
  {
    key: "sos.durasi_tahan_detik",
    label: "Durasi tekan & tahan tombol SOS",
    group: "SOS",
    type: "int",
    default: "3",
    unit: "detik",
    min: 1,
    max: 10,
    perSite: true,
  },
  {
    key: "sos.jeda_eskalasi_detik",
    label: "Jeda sebelum eskalasi tingkat berikutnya",
    group: "SOS",
    type: "int",
    default: "60",
    unit: "detik",
    min: 10,
    max: 900,
    perSite: true,
  },
  {
    key: "sos.lingkup_per_site",
    label: "SOS hanya untuk site pengirim",
    group: "SOS",
    type: "bool",
    default: "true",
    perSite: true,
    help: "YA = SOS hanya ke petugas bertugas di site yang sama + supervisor site itu + admin PT + Super Admin. Site lain dalam PT tidak menerima, termasuk saat eskalasi.",
  },
  {
    key: "sos.sertakan_lokasi_lain_langsung",
    label: "Langsung kirim ke lokasi lain dalam PT",
    group: "SOS",
    type: "bool",
    default: "false",
    help: "Bila TIDAK, lokasi lain baru dihubungi setelah jeda eskalasi terlewati.",
    perSite: true,
  },
  {
    key: "sos.sertakan_komandan",
    label: "Komandan regu selalu menerima SOS",
    group: "SOS",
    type: "bool",
    default: "true",
    perSite: true,
  },
  {
    key: "sos.sertakan_admin_pt",
    label: "Admin PT selalu menerima SOS",
    group: "SOS",
    type: "bool",
    default: "true",
    perSite: true,
  },
  {
    key: "sos.sertakan_super_admin",
    label: "Super Admin ikut menerima notifikasi SOS",
    group: "SOS",
    type: "bool",
    default: "true",
    help: "Bila TIDAK, Super Admin tetap melihat SOS di dashboard tanpa notifikasi.",
  },
  {
    key: "sos.rekam_audio",
    label: "Rekam audio otomatis saat SOS",
    group: "SOS",
    type: "bool",
    default: "false",
    perSite: true,
  },
  {
    key: "sos.foto_otomatis",
    label: "Foto otomatis kamera belakang saat SOS",
    group: "SOS",
    type: "bool",
    default: "false",
    perSite: true,
  },
  {
    key: "sos.mode_diam",
    label: "Izinkan mode diam (situasi ancaman)",
    group: "SOS",
    type: "bool",
    default: "true",
    perSite: true,
  },
  {
    key: "sos.interval_gps_detik",
    label: "Jeda kirim ulang GPS selama SOS aktif",
    group: "SOS",
    type: "int",
    default: "15",
    unit: "detik",
    min: 5,
    max: 120,
    perSite: true,
  },

  // ---------------------------------------------------------------- Checkpoint
  {
    key: "checkpoint.kamera_default",
    label: "Kamera default layar scan",
    group: "Checkpoint",
    type: "string",
    default: "belakang",
    perSite: true,
    help: "belakang / depan. Kamera terakhir yang dipakai petugas tetap diingat.",
  },
  {
    key: "checkpoint.izinkan_ganti_kamera",
    label: "Izinkan ganti kamera saat scan",
    group: "Checkpoint",
    type: "bool",
    default: "true",
    perSite: true,
  },
  {
    key: "checkpoint.format_barcode",
    label: "Format barcode yang aktif",
    group: "Checkpoint",
    type: "json",
    default: '["qr_code","code_128","code_39","ean_13"]',
    perSite: true,
  },
  {
    key: "checkpoint.radius_meter",
    label: "Radius GPS checkpoint",
    group: "Checkpoint",
    type: "int",
    default: "35",
    unit: "meter",
    min: 5,
    max: 1000,
    perSite: true,
  },
  {
    key: "checkpoint.jeda_scan_ulang_detik",
    label: "Jeda sebelum checkpoint sama boleh discan lagi",
    group: "Checkpoint",
    type: "int",
    default: "300",
    unit: "detik",
    min: 0,
    max: 7200,
    perSite: true,
  },
  {
    key: "checkpoint.wajib_selfie",
    label: "Wajib selfie setelah scan",
    group: "Checkpoint",
    type: "bool",
    default: "false",
    perSite: true,
  },
  {
    key: "checkpoint.wajib_foto_area",
    label: "Wajib foto area (kamera belakang)",
    group: "Checkpoint",
    type: "bool",
    default: "false",
    perSite: true,
  },
  {
    key: "checkpoint.wajib_catatan",
    label: "Wajib catatan Aman / Ada Temuan",
    group: "Checkpoint",
    type: "bool",
    default: "false",
    perSite: true,
  },
  {
    key: "checkpoint.izinkan_offline",
    label: "Izinkan scan offline (disimpan di antrean)",
    group: "Checkpoint",
    type: "bool",
    default: "true",
    perSite: true,
  },
  {
    key: "checkpoint.ambang_insentif_persen",
    label: "Ambang % checkpoint untuk insentif patroli",
    group: "Checkpoint",
    type: "int",
    default: "90",
    unit: "%",
    min: 0,
    max: 100,
  },

  // ------------------------------------------------------------------- Payroll
  // ------------------------------------------------------------ Modul per PT
  {
    key: "modul.kasbon_aktif",
    label: "Fitur Kasbon aktif",
    group: "Modul PT",
    type: "bool",
    default: "true",
    superAdminOnly: true,
    help: "Matikan untuk menyembunyikan menu Kasbon dan menolak semua pengajuan kasbon di PT ini.",
  },
  {
    key: "payroll.hari_kerja_per_bulan",
    label: "Hari kerja per bulan",
    group: "Payroll",
    type: "int",
    default: "26",
    unit: "hari",
    min: 1,
    max: 31,
  },
  {
    key: "payroll.pembagi_lembur",
    label: "Pembagi upah lembur per jam",
    group: "Payroll",
    type: "int",
    default: "173",
    min: 1,
    max: 400,
    help: "Upah per jam = gaji pokok / pembagi. Default 173 sesuai ketentuan umum.",
  },
  {
    key: "payroll.pembulatan_rupiah",
    label: "Pembulatan tiap komponen",
    group: "Payroll",
    type: "int",
    default: "1",
    unit: "rupiah",
    min: 1,
    max: 1000,
  },

  // ---------------------------------------------------- Customer Service (CS)
  {
    key: "cs.saluran",
    label: "Saluran petugas CS",
    group: "Customer Service",
    type: "string",
    default: "whatsapp",
    help:
      "whatsapp = tiket dilanjutkan lewat tautan WhatsApp ke nomor CS. " +
      "telegram = tiket dikirim ke bot Telegram seperti sebelumnya. " +
      "Nilai lain dianggap whatsapp.",
  },
  {
    key: "cs.wa_nomor",
    label: "Nomor WhatsApp CS",
    group: "Customer Service",
    type: "string",
    default: "081319875065",
    help:
      "Boleh ditulis 0813..., 62813..., atau +62 813-... — server menormalkan " +
      "sendiri. Dipakai hanya bila Saluran petugas CS = whatsapp.",
  },
  {
    key: "cs.ai_aktif",
    label: "Aktifkan asisten AI",
    group: "Customer Service",
    type: "bool",
    default: "true",
  },
  {
    key: "cs.ai_nama",
    label: "Nama asisten AI",
    group: "Customer Service",
    type: "string",
    default: "Asisten Cakra",
  },
  {
    key: "cs.sla_respon_menit",
    label: "Batas waktu respon CS (SLA)",
    group: "Customer Service",
    type: "int",
    default: "15",
    unit: "menit",
    min: 1,
    max: 1440,
  },
  {
    key: "cs.jam_operasional_mulai",
    label: "Jam operasional mulai",
    group: "Customer Service",
    type: "time",
    default: "08:00",
  },
  {
    key: "cs.jam_operasional_selesai",
    label: "Jam operasional selesai",
    group: "Customer Service",
    type: "time",
    default: "17:00",
  },
  {
    key: "cs.ai_gaya_bahasa",
    label: "Gaya bahasa asisten AI",
    group: "Customer Service",
    type: "string",
    default: "ramah-formal",
    help: "ramah-formal / santai / singkat. Mempengaruhi cara AI menjawab.",
  },
  {
    key: "cs.ai_sapaan",
    label: "Sapaan pembuka AI",
    group: "Customer Service",
    type: "string",
    default: "Selamat datang di bantuan Cakra Guard. Ada yang bisa saya bantu?",
  },
  {
    key: "cs.ai_topik_wajib_manusia",
    label: "Topik yang wajib langsung ke CS manusia",
    group: "Customer Service",
    type: "string",
    default: "gaji salah,pemutusan kerja,kecelakaan kerja,ancaman,pelecehan,data rekening",
    help:
      "Dipisah koma. Bila pesan pengguna memuat salah satu kata ini, tiket " +
      "langsung diteruskan ke CS tanpa dijawab AI.",
  },
  {
    key: "cs.ai_maks_gagal",
    label: "Berapa kali AI boleh gagal sebelum diteruskan ke CS",
    group: "Customer Service",
    type: "int",
    default: "2",
    min: 1,
    max: 5,
  },
  {
    key: "cs.ai_model",
    label: "Model AI yang dipakai",
    group: "Customer Service",
    type: "string",
    default: "claude-haiku-5-5",
    help: "API key disimpan terenkripsi di server, tidak pernah dikirim ke aplikasi HP.",
  },
  {
    key: "cs.pesan_luar_jam",
    label: "Pesan otomatis di luar jam operasional",
    group: "Customer Service",
    type: "string",
    default:
      "Saat ini di luar jam operasional CS. Pesan Anda sudah tercatat dan akan dibalas pada jam kerja berikutnya.",
  },
  {
    key: "cs.sla_kirim_ulang_maks",
    label: "Maksimal kirim ulang notifikasi SLA",
    group: "Customer Service",
    type: "int",
    default: "3",
    min: 0,
    max: 10,
    help: "Bila tidak ada CS yang mengambil tiket, notifikasi dikirim ulang sebanyak ini.",
  },
  {
    key: "cs.maks_pesan_per_jam",
    label: "Batas pesan pengguna per jam",
    group: "Customer Service",
    type: "int",
    default: "40",
    min: 5,
    max: 500,
    help: "Mencegah satu akun membanjiri CS dan menghabiskan kuota AI.",
  },
  {
    key: "cs.wajib_rating",
    label: "Minta rating 1-5 setelah tiket selesai",
    group: "Customer Service",
    type: "bool",
    default: "true",
  },
];

const CATALOG_BY_KEY = new Map(SETTING_CATALOG.map((item) => [item.key, item]));

export function getSettingDef(key: string): SettingDef | undefined {
  return CATALOG_BY_KEY.get(key);
}

export function initSettingsSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL CHECK(scope IN ('global','company','site')),
      company_id INTEGER NOT NULL DEFAULT 0,
      site_id INTEGER NOT NULL DEFAULT 0,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_by_name TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(scope, company_id, site_id, key)
    );
    CREATE INDEX IF NOT EXISTS idx_app_settings_lookup
      ON app_settings (key, scope, company_id, site_id);
  `);
}

/** Konversi nilai TEXT dari database ke tipe yang sesuai. */
function castValue(raw: string, type: SettingType): unknown {
  switch (type) {
    case "int": {
      const n = Number.parseInt(raw, 10);
      return Number.isFinite(n) ? n : 0;
    }
    case "float": {
      const n = Number.parseFloat(raw);
      return Number.isFinite(n) ? n : 0;
    }
    case "bool":
      return raw === "true" || raw === "1";
    case "json":
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    default:
      return raw;
  }
}

/**
 * Validasi nilai sebelum disimpan. Mengembalikan string yang akan ditulis,
 * atau melempar Error berbahasa Indonesia bila tidak valid.
 */
export function validateSettingValue(def: SettingDef, input: unknown): string {
  if (input === null || input === undefined || input === "") {
    throw new Error(`${def.label} tidak boleh kosong.`);
  }
  switch (def.type) {
    case "int":
    case "float": {
      const n = def.type === "int" ? Number.parseInt(String(input), 10) : Number.parseFloat(String(input));
      if (!Number.isFinite(n)) throw new Error(`${def.label} harus berupa angka.`);
      if (n < 0) throw new Error(`${def.label} tidak boleh negatif.`);
      if (def.min !== undefined && n < def.min) {
        throw new Error(`${def.label} minimal ${def.min}${def.unit ? " " + def.unit : ""}.`);
      }
      if (def.max !== undefined && n > def.max) {
        throw new Error(`${def.label} maksimal ${def.max}${def.unit ? " " + def.unit : ""}.`);
      }
      return String(n);
    }
    case "bool": {
      const truthy = input === true || input === "true" || input === 1 || input === "1";
      const falsy = input === false || input === "false" || input === 0 || input === "0";
      if (!truthy && !falsy) throw new Error(`${def.label} harus ya atau tidak.`);
      return truthy ? "true" : "false";
    }
    case "time": {
      const s = String(input);
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) {
        throw new Error(`${def.label} harus format jam HH:MM (contoh 07:00).`);
      }
      return s;
    }
    case "json": {
      if (typeof input === "string") {
        try {
          JSON.parse(input);
          return input;
        } catch {
          throw new Error(`${def.label} bukan JSON yang valid.`);
        }
      }
      return JSON.stringify(input);
    }
    default: {
      const s = String(input).trim();
      if (!s) throw new Error(`${def.label} tidak boleh kosong.`);
      if (s.length > 500) throw new Error(`${def.label} maksimal 500 karakter.`);
      return s;
    }
  }
}

export type SettingOrigin = "global_default" | "global" | "company" | "site";

export interface ResolvedSetting<T = unknown> {
  key: string;
  value: T;
  /** Dari tingkat mana nilai ini berasal. */
  origin: SettingOrigin;
  /** Label siap tampil sesuai A2. */
  originLabel: string;
}

export const ORIGIN_LABELS: Record<SettingOrigin, string> = {
  global_default: "Mengikuti Default Global",
  global: "Mengikuti Default Global",
  company: "Diatur Khusus PT",
  site: "Diatur Khusus Lokasi",
};

/**
 * Membangun resolver pengaturan untuk satu instance database.
 *
 * Nilai di-cache di memori supaya pembacaan di jalur panas (absen, SOS, scan)
 * tidak memukul database tiap kali. Cache dibatalkan setiap kali ada tulisan.
 */
export function createSettingsResolver(db: Database.Database) {
  initSettingsSchema(db);

  let cache = new Map<string, { value: string; origin: SettingOrigin } | null>();

  const invalidate = () => {
    cache = new Map();
  };

  const selectRow = db.prepare(
    `SELECT value FROM app_settings
      WHERE key = ? AND scope = ? AND company_id = ? AND site_id = ?`,
  );

  function readRaw(
    key: string,
    companyId: number,
    siteId: number,
  ): { value: string; origin: SettingOrigin } | null {
    const cacheKey = `${key}|${companyId}|${siteId}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) return cached;

    const def = CATALOG_BY_KEY.get(key);
    let found: { value: string; origin: SettingOrigin } | null = null;

    // Paling khusus dulu: lokasi -> PT -> global -> default pabrik.
    if (siteId > 0 && companyId > 0 && def?.perSite === true) {
      const row = selectRow.get(key, "site", companyId, siteId) as { value: string } | undefined;
      if (row) found = { value: row.value, origin: "site" };
    }
    if (!found && companyId > 0) {
      const row = selectRow.get(key, "company", companyId, 0) as { value: string } | undefined;
      if (row) found = { value: row.value, origin: "company" };
    }
    if (!found) {
      const row = selectRow.get(key, "global", 0, 0) as { value: string } | undefined;
      if (row) found = { value: row.value, origin: "global" };
    }
    if (!found && def) {
      found = { value: def.default, origin: "global_default" };
    }

    cache.set(cacheKey, found);
    return found;
  }

  /**
   * Membaca satu pengaturan sesuai tingkat yang paling khusus.
   * Lempar Error bila key tidak ada di katalog (salah tulis terdeteksi dini).
   */
  function resolveSetting<T = unknown>(
    key: string,
    companyId = 0,
    siteId = 0,
  ): ResolvedSetting<T> {
    const def = CATALOG_BY_KEY.get(key);
    if (!def) throw new Error(`Pengaturan "${key}" tidak terdaftar di katalog.`);
    const row = readRaw(key, companyId, siteId);
    const raw = row?.value ?? def.default;
    return {
      key,
      value: castValue(raw, def.type) as T,
      origin: row?.origin ?? "global_default",
      originLabel: ORIGIN_LABELS[row?.origin ?? "global_default"],
    };
  }

  /** Pintasan: ambil nilainya saja. */
  const settingValue = <T = unknown>(key: string, companyId = 0, siteId = 0): T =>
    resolveSetting<T>(key, companyId, siteId).value;

  const num = (key: string, companyId = 0, siteId = 0): number =>
    Number(settingValue(key, companyId, siteId)) || 0;
  const bool = (key: string, companyId = 0, siteId = 0): boolean =>
    settingValue<boolean>(key, companyId, siteId) === true;
  const str = (key: string, companyId = 0, siteId = 0): string =>
    String(settingValue(key, companyId, siteId) ?? "");

  const upsert = db.prepare(
    `INSERT INTO app_settings (scope, company_id, site_id, key, value, updated_by_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(scope, company_id, site_id, key) DO UPDATE SET
       value = excluded.value,
       updated_by_name = excluded.updated_by_name,
       updated_at = datetime('now')`,
  );
  const removeRow = db.prepare(
    `DELETE FROM app_settings WHERE scope = ? AND company_id = ? AND site_id = ? AND key = ?`,
  );

  /** Menulis nilai pada satu tingkat. Mengembalikan nilai lama untuk audit. */
  function writeSetting(params: {
    key: string;
    scope: SettingScope;
    companyId: number;
    siteId: number;
    value: unknown;
    actorName?: string;
  }): { oldValue: string | null; newValue: string } {
    const def = CATALOG_BY_KEY.get(params.key);
    if (!def) throw new Error(`Pengaturan "${params.key}" tidak terdaftar di katalog.`);
    if (params.scope === "site" && def.perSite !== true) {
      throw new Error(`${def.label} tidak dapat diatur per lokasi, hanya per PT atau global.`);
    }
    const newValue = validateSettingValue(def, params.value);
    const cid = params.scope === "global" ? 0 : params.companyId;
    const sid = params.scope === "site" ? params.siteId : 0;
    if (params.scope !== "global" && !(cid > 0)) {
      throw new Error("PT wajib dipilih untuk pengaturan khusus PT atau lokasi.");
    }
    if (params.scope === "site" && !(sid > 0)) {
      throw new Error("Lokasi wajib dipilih untuk pengaturan khusus lokasi.");
    }
    const existing = selectRow.get(params.key, params.scope, cid, sid) as
      | { value: string }
      | undefined;
    upsert.run(params.scope, cid, sid, params.key, newValue, params.actorName ?? null);
    invalidate();
    return { oldValue: existing?.value ?? null, newValue };
  }

  /** "Kembalikan ke default": hapus override pada tingkat tersebut. */
  function resetSetting(params: {
    key: string;
    scope: SettingScope;
    companyId: number;
    siteId: number;
  }): { oldValue: string | null } {
    const def = CATALOG_BY_KEY.get(params.key);
    if (!def) throw new Error(`Pengaturan "${params.key}" tidak terdaftar di katalog.`);
    const cid = params.scope === "global" ? 0 : params.companyId;
    const sid = params.scope === "site" ? params.siteId : 0;
    const existing = selectRow.get(params.key, params.scope, cid, sid) as
      | { value: string }
      | undefined;
    removeRow.run(params.scope, cid, sid, params.key);
    invalidate();
    return { oldValue: existing?.value ?? null };
  }

  /**
   * Daftar lengkap pengaturan beserta nilai efektif + asal nilainya, untuk
   * panel admin. Menyertakan nilai mentah per tingkat agar UI bisa menandai
   * tingkat mana yang punya override.
   */
  function listSettings(companyId = 0, siteId = 0) {
    return SETTING_CATALOG.map((def) => {
      const resolved = resolveSetting(def.key, companyId, siteId);
      const globalRow = selectRow.get(def.key, "global", 0, 0) as { value: string } | undefined;
      const companyRow =
        companyId > 0
          ? (selectRow.get(def.key, "company", companyId, 0) as { value: string } | undefined)
          : undefined;
      const siteRow =
        companyId > 0 && siteId > 0
          ? (selectRow.get(def.key, "site", companyId, siteId) as { value: string } | undefined)
          : undefined;
      return {
        key: def.key,
        label: def.label,
        group: def.group,
        type: def.type,
        unit: def.unit ?? null,
        min: def.min ?? null,
        max: def.max ?? null,
        help: def.help ?? null,
        perSite: def.perSite === true,
        superAdminOnly: def.superAdminOnly === true,
        factoryDefault: castValue(def.default, def.type),
        value: resolved.value,
        origin: resolved.origin,
        originLabel: resolved.originLabel,
        hasGlobalOverride: Boolean(globalRow),
        hasCompanyOverride: Boolean(companyRow),
        hasSiteOverride: Boolean(siteRow),
      };
    });
  }

  return {
    resolveSetting,
    settingValue,
    num,
    bool,
    str,
    writeSetting,
    resetSetting,
    listSettings,
    invalidate,
  };
}

export type SettingsResolver = ReturnType<typeof createSettingsResolver>;

/**
 * Endpoint pengaturan bertingkat.
 *
 * - Super Admin: boleh menulis tingkat global, PT, dan lokasi mana pun.
 * - Admin PT: hanya tingkat PT-nya sendiri & lokasi di dalam PT-nya, dan hanya
 *   bila punya izin settings.manage. Khusus grup jam shift, masih dibatasi
 *   saklar `absen.izinkan_admin_pt_ubah_shift` (dicek di modul shift).
 */
export function registerSettingsRoutes(deps: {
  app: Express;
  db: Database.Database;
  settings: SettingsResolver;
  requireAuth: (req: AuthenticatedRequest, res: any, next: any) => void;
  requirePermission: (...permissions: string[]) => any;
  logAudit: (
    companyId: number,
    actor: AuthUser | undefined,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string,
  ) => void;
}) {
  const { app, db, settings, requireAuth, requirePermission, logAudit } = deps;

  /** PT mana yang boleh disentuh pengguna ini. */
  function assertCompanyAccess(req: AuthenticatedRequest, companyId: number) {
    if (req.user!.role === "super_admin") return;
    if (companyId !== req.user!.company_id) {
      throw new Error("Anda hanya dapat mengubah pengaturan PT Anda sendiri.");
    }
  }

  function assertSiteInCompany(companyId: number, siteId: number) {
    if (!siteId) return;
    const row = db
      .prepare(`SELECT id FROM sites WHERE id = ? AND company_id = ?`)
      .get(siteId, companyId);
    if (!row) throw new Error("Lokasi tidak ditemukan pada PT tersebut.");
  }

  app.get(
    "/api/settings/values",
    requireAuth,
    requirePermission("settings.view", "settings.manage"),
    (req: AuthenticatedRequest, res) => {
      const isSuper = req.user!.role === "super_admin";
      const companyId = isSuper
        ? Number(req.query.companyId) || 0
        : req.user!.company_id;
      const siteId = Number(req.query.siteId) || 0;
      try {
        if (companyId) assertSiteInCompany(companyId, siteId);
      } catch (error) {
        return res.status(400).json({ error: (error as Error).message });
      }
      res.json({
        companyId,
        siteId,
        canEditGlobal: isSuper,
        items: settings.listSettings(companyId, siteId),
      });
    },
  );

  app.put(
    "/api/settings/values",
    requireAuth,
    requirePermission("settings.manage"),
    (req: AuthenticatedRequest, res) => {
      const { key, scope, value } = req.body || {};
      const scopeStr = String(scope || "global") as SettingScope;
      if (!["global", "company", "site"].includes(scopeStr)) {
        return res.status(400).json({ error: "Tingkat pengaturan tidak valid." });
      }
      if (scopeStr === "global" && req.user!.role !== "super_admin") {
        return res
          .status(403)
          .json({ error: "Hanya Super Admin dapat mengubah Default Global." });
      }
      const companyId =
        scopeStr === "global"
          ? 0
          : Number(req.body?.companyId) || req.user!.company_id;
      const siteId = scopeStr === "site" ? Number(req.body?.siteId) || 0 : 0;
      try {
        if (scopeStr !== "global") {
          assertCompanyAccess(req, companyId);
          assertSiteInCompany(companyId, siteId);
        }
        const def = getSettingDef(String(key));
        if (!def) return res.status(400).json({ error: "Pengaturan tidak dikenal." });
        if (def.superAdminOnly && req.user!.role !== "super_admin") {
          return res.status(403).json({ error: `${def.label} hanya dapat diubah Super Admin.` });
        }
        const { oldValue, newValue } = settings.writeSetting({
          key: String(key),
          scope: scopeStr,
          companyId,
          siteId,
          value,
          actorName: req.user!.full_name,
        });
        logAudit(
          companyId || req.user!.company_id,
          req.user,
          "SETTING_UPDATED",
          "app_setting",
          null,
          `${def.label} (${key}) tingkat ${scopeStr}${siteId ? ` lokasi ${siteId}` : ""}: ${
            oldValue ?? "mengikuti default"
          } -> ${newValue}`,
        );
        res.json({
          ok: true,
          ...settings.resolveSetting(String(key), companyId, siteId),
        });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    },
  );

  app.delete(
    "/api/settings/values",
    requireAuth,
    requirePermission("settings.manage"),
    (req: AuthenticatedRequest, res) => {
      const { key, scope } = req.body || {};
      const scopeStr = String(scope || "company") as SettingScope;
      if (!["global", "company", "site"].includes(scopeStr)) {
        return res.status(400).json({ error: "Tingkat pengaturan tidak valid." });
      }
      if (scopeStr === "global" && req.user!.role !== "super_admin") {
        return res
          .status(403)
          .json({ error: "Hanya Super Admin dapat mengubah Default Global." });
      }
      const companyId =
        scopeStr === "global" ? 0 : Number(req.body?.companyId) || req.user!.company_id;
      const siteId = scopeStr === "site" ? Number(req.body?.siteId) || 0 : 0;
      try {
        if (scopeStr !== "global") {
          assertCompanyAccess(req, companyId);
          assertSiteInCompany(companyId, siteId);
        }
        const def = getSettingDef(String(key));
        if (!def) return res.status(400).json({ error: "Pengaturan tidak dikenal." });
        if (def.superAdminOnly && req.user!.role !== "super_admin") {
          return res.status(403).json({ error: `${def.label} hanya dapat diubah Super Admin.` });
        }
        const { oldValue } = settings.resetSetting({
          key: String(key),
          scope: scopeStr,
          companyId,
          siteId,
        });
        logAudit(
          companyId || req.user!.company_id,
          req.user,
          "SETTING_RESET",
          "app_setting",
          null,
          `${def.label} (${key}) tingkat ${scopeStr} dikembalikan ke default: ${
            oldValue ?? "sudah default"
          } -> mengikuti tingkat di atasnya`,
        );
        res.json({
          ok: true,
          ...settings.resolveSetting(String(key), companyId, siteId),
        });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    },
  );
}
