// Wajib paling awal: memuat .env sebelum modul lain membaca process.env.
import "./env.ts";
import { registerPatrolRounds } from "./patrol-rounds";
import { registerTeamInsights } from "./team-insights";
import { ensureCompanyChatRooms, registerChatAttention } from "./chat-attention";
import { blockIfSubscriptionLocked, getSubscriptionState, registerSubscriptions } from "./subscriptions.ts";
import crypto from "crypto";
import express from "express";
import fs from "fs";
import http from "http";
import multer from "multer";
import * as XLSX from "xlsx";
import path from "path";
import { createServer as createViteServer } from "vite";
import { WebSocket, WebSocketServer } from "ws";
import {
  type AuthenticatedRequest,
  type AuthUser,
  type UserRole,
  hashPassword,
  hashPasswordAsync,
  maskNik,
  rateLimit,
  signSessionToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken,
  verifySessionToken,
} from "./auth.ts";
import { db, initDatabase } from "./db.ts";
import { createSettingsResolver, registerSettingsRoutes } from "./settings.ts";
import { buatPenerbitSesi, registerDurableSessions } from "./sessions-durable.ts";
import {
  buatPembacaShift,
  melewatiTengahMalam,
  registerShiftMaster,
} from "./shifts-master.ts";
import { HARI_SINGKAT } from "../src/lib/tanggal-id.ts";
import { KODE_PILIH_BERPOLA, akunAbsenBebas, registerAttendanceShift, tanggalDiZona, zonaLokasi } from "./attendance-shift.ts";
import { registerCustomerService } from "./cs-service.ts";
import { registerPersonel } from "./personel.ts";
import { registerPerbaikan } from "./perbaikan.ts";
import { registerPembaruan } from "./pembaruan.ts";
import { bukaRahasia } from "./rahasia.ts";
import { kirimPesan, teksAman } from "./telegram.ts";
import { isOtpDevModeEnabled, sendOtpEmail } from "./mailer.ts";
import { calculateEmployeePayroll } from "./payroll_calc.ts";
import { hitungSlip, type Komponen, type DasarGaji, type RekapKehadiran, type AturanPeriode } from "./payroll-komponen.ts";
import {
  POSTGRES_POSTGIS_SCHEMA_SQL,
  REST_ENDPOINTS_SPEC,
} from "./schema_postgres.ts";
import {
  DEFAULT_ROLE_LABELS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  ROLE_KEYS,
  isRoleKey,
  lintasPt,
  normalizePermissionMap,
  type PermissionMap,
  type RoleKey,
} from "../src/lib/rbac.ts";

initDatabase();

/**
 * Pengaturan bertingkat: Default Global (Super Admin) -> Per PT -> Per Lokasi.
 * SEMUA nilai yang dulu ditulis langsung di kode (jam shift, tarif, radius,
 * durasi, batas waktu) dibaca lewat resolver ini.
 */
const settings = createSettingsResolver(db);

/**
 * Penerbit sesi terpusat (Modul 1): semua jalur login memakai ini agar
 * refresh token, umur sesi, dan aturan multi-perangkat konsisten.
 */
const terbitkanSesi = buatPenerbitSesi({ db, settings });

/**
 * Pembaca jam shift yang BERLAKU pada suatu tanggal (Modul 2).
 * Absensi (Modul 3), jadwal (Modul 4), dan slip gaji (Modul 9) wajib memakai
 * pembaca yang sama agar laporan tidak saling bertentangan.
 */
const pembacaShift = buatPembacaShift(db);

// Port default 3001: port 3000 sudah dipakai aplikasi lain di mesin ini
// (terikat di IPv6, sehingga "localhost:3000" mengarah ke aplikasi lama).
// Bisa dioverride lewat env PORT, mis. PORT=4000 npm run dev
const PORT = Number(process.env.PORT) || 3001;
// Di VPS, biarkan default 0.0.0.0 agar Nginx di mesin yang sama bisa mengakses.
// Set HOST=127.0.0.1 untuk mengunci port hanya ke loopback.
const HOST = process.env.HOST || "0.0.0.0";
const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function parseList(value: string | undefined): string[] {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

// Origin tambahan yang diizinkan memanggil API (dipisah koma di CORS_ORIGINS).
const EXTRA_CORS_ORIGINS = new Set(
  parseList(process.env.CORS_ORIGINS).map(normalizeOrigin),
);

// Host publik aplikasi (opsional). Berguna bila reverse proxy tidak
// meneruskan header Host/X-Forwarded-Host dengan benar.
const PUBLIC_HOSTS = new Set(
  parseList(process.env.PUBLIC_HOSTS).map((value) => value.toLowerCase()),
);

function normalizeOrigin(origin: string): string {
  return String(origin || "")
    .trim()
    .replace(/\/+$/, "")
    .toLowerCase();
}

function firstHeaderValue(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw || "").split(",")[0].trim();
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname.endsWith(".localhost")
  );
}

/**
 * Same-origin dihitung dari header request (bukan dari domain yang
 * di-hardcode). Dengan `trust proxy`, req.protocol mengikuti
 * X-Forwarded-Proto dari Nginx, dan X-Forwarded-Host dipakai bila ada.
 */
function isSameOrigin(origin: string, req: express.Request): boolean {
  try {
    const url = new URL(origin);
    const host = (
      firstHeaderValue(req.headers["x-forwarded-host"]) ||
      req.headers.host ||
      ""
    ).toLowerCase();
    if (!host) return false;
    const protocol = `${req.protocol.toLowerCase()}:`;
    return url.host.toLowerCase() === host && url.protocol.toLowerCase() === protocol;
  } catch {
    return false;
  }
}

function isAllowedCorsOrigin(origin: string, req: express.Request): boolean {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  if (EXTRA_CORS_ORIGINS.has(normalized)) return true;
  if (isSameOrigin(normalized, req)) return true;
  try {
    const url = new URL(normalized);
    // WebView Capacitor (Android "http://localhost", iOS "capacitor://localhost")
    // dan dev server lokal tetap diizinkan seperti sebelumnya.
    if (isLoopbackHostname(url.hostname)) return true;
    // Daftar host publik opsional (mis. app.teamcakra.com).
    if (PUBLIC_HOSTS.has(url.hostname.toLowerCase())) return true;
  } catch {
    return false;
  }
  return false;
}

/**
 * Daftar host yang boleh dilayani middleware Vite di mode development.
 * Tanpa ini Vite 6 membalas 403 "Blocked request" untuk domain publik,
 * walaupun request sudah sampai ke Express.
 */
function viteAllowedHosts(): string[] | true {
  const explicit = parseList(process.env.VITE_ALLOWED_HOSTS);
  if (explicit.includes("*")) return true;

  const hosts = new Set<string>();
  for (const host of explicit) hosts.add(host.split(":")[0].trim().toLowerCase());
  for (const host of PUBLIC_HOSTS) hosts.add(host.split(":")[0].trim().toLowerCase());
  for (const origin of EXTRA_CORS_ORIGINS) {
    try {
      hosts.add(new URL(origin).hostname.toLowerCase());
    } catch {
      // abaikan entri yang bukan URL valid
    }
  }
  hosts.delete("");
  return [...hosts];
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    // .gif: GIF bergerak dari galeri untuk chat (disimpan apa adanya).
    const safeExt = [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext)
      ? ext
      : ".jpg";
    cb(null, `evidence_${Date.now()}_${crypto.randomBytes(6).toString("hex")}${safeExt}`);
  },
});

/**
 * Galat yang memang ditujukan untuk dibaca PENGGUNA.
 *
 * Penangan galat global hanya meneruskan pesan yang ditandai begini; galat
 * lain dibalas pesan umum supaya rincian internal server tidak bocor.
 */
export function galatUnggahan(pesan: string): Error {
  return Object.assign(new Error(pesan), { galatPengguna: true });
}

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowed.includes(file.mimetype)) {
      return cb(galatUnggahan("Format file tidak didukung. Gunakan JPG, PNG, WEBP, atau GIF."));
    }
    // Ekstensi harus sesuai jenis: GIF tidak boleh disimpan sebagai .jpg dan sebaliknya.
    const ext = path.extname(file.originalname).toLowerCase();
    if ((file.mimetype === "image/gif") !== (ext === ".gif")) {
      return cb(galatUnggahan("Nama/format file tidak cocok. Kirim ulang GIF dengan ekstensi .gif."));
    }
    cb(null, true);
  },
});

// Multi-sheet tidak dipakai; hanya .xlsx payroll yang didukung.
const uploadExcel = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, _file, cb) =>
      cb(null, `payroll_${Date.now()}_${crypto.randomBytes(6).toString("hex")}.xlsx`),
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
      "text/csv",
    ];
    if (!allowed.includes(file.mimetype)) {
      return cb(galatUnggahan("Format file tidak didukung. Gunakan berformat .xlsx."));
    }
    cb(null, true);
  },
});

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

interface DeviceLocationInput {
  lat: number;
  lng: number;
  accuracyM: number | null;
}

/** Menerima hanya koordinat GPS perangkat yang benar-benar dikirim klien. */
function readDeviceLocation(body: unknown): DeviceLocationInput | null {
  const source = body as { lat?: unknown; lng?: unknown; accuracyM?: unknown } | null;
  const lat = Number(source?.lat);
  const lng = Number(source?.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    (lat === 0 && lng === 0)
  ) {
    return null;
  }
  const accuracy = Number(source?.accuracyM);
  return {
    lat,
    lng,
    accuracyM: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : null,
  };
}

function logAudit(
  companyId: number,
  actor: AuthUser | undefined,
  action: string,
  entityType: string,
  entityId: number | null,
  details: string,
) {
  db.prepare(
    `INSERT INTO audit_logs (company_id, actor_user_id, actor_name, action, entity_type, entity_id, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    companyId,
    actor?.id ?? null,
    actor?.full_name ?? "Sistem",
    action,
    entityType,
    entityId,
    details,
  );
}

/**
 * Device binding (1 akun = 1 perangkat untuk guard/supervisor).
 *
 * Klien lama mengirim sidik jari yang memuat versi Chrome/WebView, sehingga
 * berubah setiap kali browser memperbarui diri dan petugas ditolak. Klien baru
 * mengirim ID stabil ("DEV-...") plus sidik jari lama (`legacyFingerprint`).
 * Bila ID stabil belum cocok tetapi sidik jari lama cocok dengan ikatan yang
 * tersimpan, ikatan dipindahkan ke ID stabil — tanpa perlu reset admin.
 */
/**
 * Hasil pemeriksaan integritas lokasi dari APK (Fake GPS / root).
 *
 * APK memeriksa lewat plugin native "Integritas" (Location.isMock() dan jejak
 * root) setiap kali membaca GPS, lalu mengirimnya di header
 * `X-Integritas: mock=0;root=0;t=<epoch ms>` pada setiap request. Klien lama
 * dan browser tidak mengirim header ini -> dianggap "tidak diketahui", tidak
 * ditolak. Isian body lama `isMockLocation` / `isRootedDevice` tetap dihormati.
 */
function bacaIntegritas(req: express.Request): { mock: boolean; root: boolean; diketahui: boolean } {
  const h = String(req.header("x-integritas") || "");
  const ambil = (k: string) => new RegExp(`(?:^|;)\\s*${k}=1(?:;|$)`).test(h);
  const b = (req.body || {}) as { isMockLocation?: unknown; isRootedDevice?: unknown };
  return {
    mock: ambil("mock") || b.isMockLocation === true,
    root: ambil("root") || b.isRootedDevice === true,
    diketahui: /(?:^|;)\s*mock=[01]/.test(h),
  };
}

/**
 * Terapkan kebijakan PT/site terhadap hasil integritas. Mengembalikan pesan
 * penolakan atau null. Deteksi SELALU dicatat di audit log, ditolak ataupun
 * tidak, supaya admin bisa melihat siapa yang memakai lokasi palsu.
 */
/**
 * Mencatat scan patroli yang ditolak server ke patrol_scan_rejections supaya
 * admin bisa melihat di web KENAPA laporan petugas tidak masuk log. Kegagalan
 * mencatat tidak boleh menggagalkan respons ke petugas.
 */
/** Stiker chat bawaan yang sah (sama dengan src/lib/stiker.ts & public/stiker/). */
const STIKER_SAH = new Set([
  "siap", "aman", "86", "otw", "mantap", "makasih", "semangat", "hati-hati",
  "standby", "patroli", "cek", "ngopi", "pagi", "malam", "wkwk", "siaga",
]);

function catatTolakPatroli(
  req: AuthenticatedRequest,
  companyId: number,
  siteId: number | null,
  checkpointId: number | null,
  item: { idempotencyKey?: unknown; scannedAt?: unknown; photoUrls?: unknown; photoUrl?: unknown; notes?: unknown },
  reason: string,
) {
  try {
    const foto = [...(Array.isArray(item.photoUrls) ? item.photoUrls : []), item.photoUrl]
      .filter((u): u is string => typeof u === "string" && (u.startsWith("/uploads/") || u.startsWith("/api/uploads/")))
      .slice(0, 3);
    const kunci = item.idempotencyKey ? String(item.idempotencyKey) : null;
    // Pengiriman ulang dengan kunci yang sama (antrean offline) tidak dicatat dua kali.
    if (kunci) {
      const ada = db
        .prepare(`SELECT id FROM patrol_scan_rejections WHERE idempotency_key = ? AND reason = ?`)
        .get(kunci, reason);
      if (ada) return;
    }
    db.prepare(
      `INSERT INTO patrol_scan_rejections
         (company_id, site_id, user_id, checkpoint_id, idempotency_key, reason, scanned_at, photo_urls, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      companyId,
      siteId ?? req.user!.site_id ?? null,
      req.user!.id,
      checkpointId,
      kunci,
      reason,
      typeof item.scannedAt === "string" ? item.scannedAt.slice(0, 19) : null,
      foto.length ? JSON.stringify(foto) : null,
      typeof item.notes === "string" ? item.notes.slice(0, 500) : null,
    );
  } catch (error) {
    console.error("[patroli] gagal mencatat scan ditolak:", error);
  }
}

function tolakBilaLokasiPalsu(
  req: AuthenticatedRequest,
  companyId: number,
  siteId: number,
  konteks: string,
): string | null {
  const it = bacaIntegritas(req);
  if (!it.mock && !it.root) return null;
  const tolakMock = it.mock && settings.bool("absen.tolak_fake_gps", companyId, siteId);
  const tolakRoot = it.root && settings.bool("absen.tolak_hp_root", companyId, siteId);
  const ditolak = tolakMock || tolakRoot;
  logAudit(
    companyId,
    req.user,
    ditolak ? "INTEGRITAS_DITOLAK" : "INTEGRITAS_TERDETEKSI",
    "user",
    req.user?.id ?? null,
    `${konteks}: ${[it.mock ? "Fake GPS/mock location" : "", it.root ? "HP root" : ""].filter(Boolean).join(" + ")} terdeteksi${ditolak ? " — DITOLAK" : " — diterima (kebijakan PT), ditandai"}.`,
  );
  if (tolakMock) {
    return "Ditolak: lokasi terdeteksi berasal dari aplikasi lokasi palsu (Fake GPS / Mock Location). Matikan aplikasi tersebut dan opsi \"Aplikasi lokasi palsu\" di Opsi Pengembang, lalu coba lagi.";
  }
  if (tolakRoot) {
    return "Ditolak: HP terdeteksi di-root. Absen dan patroli tidak dapat dilakukan dari HP root di PT ini; hubungi admin.";
  }
  return null;
}

function cekIkatanPerangkat(opts: {
  user: AuthUser;
  fp: string;
  legacyFp?: unknown;
  deviceModel: string;
  osVersion: string;
}): { ok: true } | { ok: false; error: string } {
  const { user, fp, deviceModel, osVersion } = opts;
  const legacyFp =
    typeof opts.legacyFp === "string" && opts.legacyFp ? opts.legacyFp.slice(0, 120) : null;
  const activeDevice = db
    .prepare(
      `SELECT id, device_fingerprint, device_model FROM user_devices WHERE user_id = ? AND is_active = 1`,
    )
    .get(user.id) as
    | { id: number; device_fingerprint: string; device_model: string }
    | undefined;

  if (!activeDevice) {
    db.prepare(
      `INSERT INTO user_devices (user_id, device_fingerprint, device_model, os_version)
       VALUES (?, ?, ?, ?)`,
    ).run(user.id, fp, deviceModel, osVersion);
    return { ok: true };
  }

  if (activeDevice.device_fingerprint === fp) {
    db.prepare(`UPDATE user_devices SET last_seen_at = datetime('now') WHERE id = ?`).run(
      activeDevice.id,
    );
    return { ok: true };
  }

  if (legacyFp && activeDevice.device_fingerprint === legacyFp) {
    // Perangkat yang sama, baru pertama kali login dengan klien ber-ID stabil.
    db.prepare(
      `UPDATE user_devices SET device_fingerprint = ?, device_model = ?, last_seen_at = datetime('now') WHERE id = ?`,
    ).run(fp, deviceModel, activeDevice.id);
    return { ok: true };
  }

  if (user.role === "guard" || user.role === "supervisor") {
    return {
      ok: false,
      error: `Perangkat ditolak: akun terikat pada perangkat ${activeDevice.device_model}. Hubungi Admin untuk reset device binding.`,
    };
  }
  return { ok: true };
}

/**
 * Cakupan PT untuk MEMBACA data. Akun lintas PT (Super Admin, Pemantau) boleh
 * mengirim companyId=semua untuk melihat seluruh PT sekaligus; hasilnya null
 * dan kueri memakai "company_id = COALESCE(?, company_id)". Peran lain dan
 * semua perubahan data tetap memakai resolveCompanyScope (terkunci per PT).
 */
function cakupanBaca(req: AuthenticatedRequest): number | null {
  if (lintasPt(req.user!.role) && req.query.companyId === "semua") return null;
  return resolveCompanyScope(req);
}

function resolveCompanyScope(req: AuthenticatedRequest): number {
  const user = req.user!;
  // Pemantau boleh memilih PT lain untuk membaca (GET) dan untuk chat/atensi
  // (/api/chat/*, dibatasi izin chat.use di tiap rute). Perubahan data lain
  // selalu terkunci ke PT akunnya sendiri.
  const pemantauBolehPilihPt =
    user.role === "pemantau" &&
    (req.method === "GET" || String(req.originalUrl || req.path || "").startsWith("/api/chat/"));
  if (user.role === "super_admin" || pemantauBolehPilihPt) {
    const q = Number(req.query.companyId || req.body?.companyId);
    if (Number.isInteger(q) && q > 0) return q;
  }
  return user.company_id;
}

function requireAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction,
) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Autentikasi diperlukan." });
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({ error: "Sesi tidak valid atau kedaluwarsa." });
  }
  const session = db
    .prepare(
      `SELECT id, expires_at, revoked_at, revoke_reason
         FROM sessions WHERE id = ? AND user_id = ?`,
    )
    .get(payload.sessionId, payload.userId) as
    | {
        id: string;
        expires_at: number;
        revoked_at: string | null;
        revoke_reason: string | null;
      }
    | undefined;
  if (!session) {
    return res.status(401).json({ error: "Sesi telah berakhir." });
  }
  // Modul 1.7: perangkat yang di-"Paksa Logout" admin langsung kehilangan akses.
  if (session.revoked_at) {
    return res.status(401).json({
      error: session.revoke_reason || "Sesi dihentikan oleh admin. Silakan login ulang.",
      code: "SESSION_REVOKED",
    });
  }
  if (Date.now() > session.expires_at) {
    return res.status(401).json({ error: "Sesi telah berakhir." });
  }
  const user = db
    .prepare(
      `SELECT id, company_id, site_id, nik, full_name, email, role, is_active, approval_status
       FROM users WHERE id = ?`,
    )
    .get(payload.userId) as
    | (AuthUser & { is_active: number; approval_status: string })
    | undefined;
  if (!user || !user.is_active || user.approval_status !== "approved") {
    return res.status(403).json({ error: "Akun tidak aktif atau belum disetujui." });
  }
  req.user = {
    id: user.id,
    company_id: user.company_id,
    site_id: user.site_id,
    nik: user.nik,
    full_name: user.full_name,
    email: user.email,
    role: user.role,
  };
  req.sessionId = session.id;
  // Langganan perusahaan habis (lewat masa tenggang): kunci semua API kecuali
  // login/profil, halaman langganan, dan unggah bukti transfer.
  if (blockIfSubscriptionLocked(req, res)) return;
  next();
}

function requireRole(...allowed: UserRole[]) {
  return (
    req: AuthenticatedRequest,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (!req.user || !allowed.includes(req.user.role)) {
      return res
        .status(403)
        .json({ error: "Hak akses tidak mencukupi untuk tindakan ini." });
    }
    next();
  };
}

// ==================== RBAC: PERAN, NAMA JABATAN & IZIN ====================

interface RoleSettingRow {
  company_id: number;
  role: string;
  display_name: string | null;
  permissions_json: string | null;
}

export interface EffectiveRoleSetting {
  role: RoleKey;
  displayName: string;
  permissions: PermissionMap;
  customized: boolean;
}

/**
 * Ambil pengaturan efektif seluruh peran untuk satu perusahaan.
 * Urutan prioritas: override perusahaan -> template global (company_id = 0)
 * -> default kode. Super Admin selalu memakai default (tidak dapat diedit)
 * agar tidak bisa terkunci dari halaman konfigurasi.
 */
function getEffectiveRoleSettings(companyId: number): EffectiveRoleSetting[] {
  const rows = db
    .prepare(
      `SELECT company_id, role, display_name, permissions_json
         FROM role_settings
        WHERE company_id IN (0, ?)`,
    )
    .all(companyId) as RoleSettingRow[];

  return ROLE_KEYS.map((role) => {
    const companyRow = rows.find(
      (row) => row.company_id === companyId && row.role === role,
    );
    const globalRow = rows.find((row) => row.company_id === 0 && row.role === role);
    const row = companyRow ?? globalRow;

    let override: Record<string, unknown> | null = null;
    if (row?.permissions_json) {
      try {
        const parsed = JSON.parse(row.permissions_json);
        if (parsed && typeof parsed === "object") {
          override = parsed as Record<string, unknown>;
        }
      } catch {
        override = null;
      }
    }

    return {
      role,
      displayName:
        (row?.display_name && String(row.display_name).trim()) ||
        DEFAULT_ROLE_LABELS[role],
      permissions:
        role === "super_admin"
          ? { ...DEFAULT_ROLE_PERMISSIONS.super_admin }
          : normalizePermissionMap(role, override),
      customized: Boolean(companyRow),
    };
  });
}

function getEffectivePermissions(companyId: number, role: string): PermissionMap {
  if (!isRoleKey(role)) return {};
  if (role === "super_admin") return { ...DEFAULT_ROLE_PERMISSIONS.super_admin };
  // Pemantau lintas PT: izinnya dari template global, bukan per PT.
  if (role === "pemantau") companyId = 0;
  const setting = getEffectiveRoleSettings(companyId).find((item) => item.role === role);
  const izin = { ...(setting?.permissions ?? DEFAULT_ROLE_PERMISSIONS[role]) };
  // Modul yang dimatikan Super Admin untuk PT ini: semua izinnya dicabut,
  // sehingga menu tersembunyi DAN endpoint-nya menolak (403).
  if (companyId > 0 && !settings.bool("modul.kasbon_aktif", companyId, 0)) {
    for (const k of Object.keys(izin)) if (k.startsWith("kasbon.")) izin[k] = false;
  }
  return izin;
}

function getRoleDisplayName(companyId: number, role: string): string {
  if (!isRoleKey(role)) return role;
  const setting = getEffectiveRoleSettings(companyId).find((item) => item.role === role);
  return setting?.displayName || DEFAULT_ROLE_LABELS[role];
}

/** Perusahaan yang dipakai untuk mencari izin: Super Admin memakai template global. */
function permissionCompanyId(req: AuthenticatedRequest): number {
  if (lintasPt(req.user!.role)) return 0;
  return req.user!.company_id;
}

function requirePermission(...permissions: string[]) {
  return (
    req: AuthenticatedRequest,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (!req.user) {
      return res.status(401).json({ error: "Autentikasi diperlukan." });
    }
    const effective = getEffectivePermissions(permissionCompanyId(req), req.user.role);
    const allowed = permissions.some((permission) => effective[permission] === true);
    if (!allowed) {
      return res.status(403).json({
        error: "Hak akses tidak mencukupi untuk tindakan ini. Hubungi Super Admin.",
      });
    }
    next();
  };
}

async function startServer() {
  const app = express();

  // Aplikasi berada di belakang Nginx (aaPanel). Tanpa ini req.protocol selalu
  // "http", req.ip menjadi IP proxy, dan cookie secure tidak pernah terpasang.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  // Penanda runtime: memudahkan membedakan respons Node dari PHP/frontend saat
  // memeriksa lewat `curl -I`. Tidak memengaruhi isi API.
  app.use((_req, res, next) => {
    res.setHeader("X-Cakra-Runtime", "node");
    next();
  });

  // Health-check publik. Diletakkan sebelum middleware CORS agar dapat dipanggil
  // dari monitoring/curl tanpa header Origin. Jika endpoint ini membalas HTML,
  // berarti request tidak sampai ke proses Node yang benar.
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "cakra-guard-node",
      build: "2026-12-02",
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    });
  });

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    // Request tanpa Origin (curl, health-check, server-to-server, navigasi
    // browser biasa) bukan request CORS, jadi jangan pernah ditolak.
    if (!origin) {
      next();
      return;
    }

    // Cegah cache berbagi respons CORS antar-origin.
    res.setHeader("Vary", "Origin");

    if (!isAllowedCorsOrigin(origin, req)) {
      res.status(403).json({ error: "Origin tidak diizinkan oleh kebijakan CORS." });
      return;
    }

    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, Accept, Origin, X-Requested-With, X-Device-Fingerprint, X-Integritas",
    );
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PATCH, PUT, DELETE, OPTIONS",
    );
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Content-Length, Content-Type",
    );
    // Android System WebView terbaru menerapkan Private Network Access:
    // request dari origin http://localhost ke IP LAN butuh header ini.
    if (req.headers["access-control-request-private-network"] === "true") {
      res.setHeader("Access-Control-Allow-Private-Network", "true");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: "2mb" }));

  /**
   * Foto bukti dibaca dua cara: <img> (tanpa header Origin) dan fetch() saat
   * membuat PDF (dengan header Origin). Tanpa "Vary: Origin" di SEMUA respons,
   * entri cache dari <img> — yang tidak membawa Access-Control-Allow-Origin —
   * ikut dipakai ulang oleh fetch(), sehingga browser memblokirnya dan foto
   * hilang dari PDF. Header ini wajib dipasang walau request bukan CORS.
   *
   * Cross-Origin-Resource-Policy: cross-origin agar WebView APK
   * (origin http://localhost) tetap boleh membaca piksel foto.
   */
  const serveUploads = (maxAge: string | number) => [
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      res.setHeader("Vary", "Origin");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      next();
    },
    express.static(UPLOAD_DIR, { maxAge }),
  ];

  // Serve uploaded evidence safely.
  app.use("/uploads", serveUploads(0));
  // Jalur alternatif lewat /api/ agar foto tetap tampil walau Nginx hanya
  // mem-proxy prefix /api/ dan tidak mem-proxy /uploads/.
  app.use("/api/uploads", serveUploads("7d"));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws" });

  interface WsClient {
    ws: WebSocket;
    userId: number;
    companyId: number;
    role: UserRole;
  }
  const wsClients = new Set<WsClient>();

  function broadcastToCompany(
    companyId: number,
    event: string,
    payload: unknown,
  ) {
    const message = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
    for (const client of wsClients) {
      if (
        client.ws.readyState === WebSocket.OPEN &&
        (client.companyId === companyId || lintasPt(client.role))
      ) {
        client.ws.send(message);
      }
    }
  }

  wss.on("connection", (ws, req) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const token = url.searchParams.get("token") || "";
      const verified = verifySessionToken(token);
      if (!verified) {
        ws.close(4001, "Unauthorized");
        return;
      }
      const client: WsClient = {
        ws,
        userId: verified.userId,
        companyId: verified.companyId,
        role: verified.role,
      };
      wsClients.add(client);
      ws.send(
        JSON.stringify({
          event: "ws:connected",
          payload: { userId: verified.userId, companyId: verified.companyId },
        }),
      );
      ws.on("close", () => wsClients.delete(client));
    } catch {
      ws.close(4000, "Bad Request");
    }
  });

  // Server-side SOS escalation watchdog (runs every 15s).
  // Hanya SOS yang BELUM ditanggapi (status 'active') yang dieskalasi. Begitu
  // ada yang menekan Diterima/Menuju, penerima Level 2 tidak perlu lagi
  // dibangunkan alarm untuk kejadian yang sudah ditangani.
  setInterval(() => {
    const activeSos = db
      .prepare(
        `SELECT s.id, s.company_id, s.site_id, s.user_id, s.escalation_level, s.created_at, s.ticket_no, s.status
           FROM sos_alerts s
          WHERE s.status = 'active'`,
      )
      .all() as Array<any>;

    const nowMs = Date.now();
    for (const sos of activeSos) {
      const createdMs = Date.parse(String(sos.created_at).replace(" ", "T") + "Z");
      if (Number.isNaN(createdMs)) continue;
      const elapsedSec = (nowMs - createdMs) / 1000;
      const cfg = sosSetting(Number(sos.company_id), Number(sos.site_id));
      const targetLevel = elapsedSec >= cfg.escalationSeconds ? 2 : 1;
      if (targetLevel <= Number(sos.escalation_level || 1)) continue;

      db.prepare(`UPDATE sos_alerts SET escalation_level = ? WHERE id = ?`).run(targetLevel, sos.id);
      const fresh = getSosAlert(Number(sos.company_id), Number(sos.id));
      const dispatch = dispatchSosAlert(fresh || { ...sos, escalation_level: targetLevel }, 2);
      void notifySosEscalationTelegram(fresh || sos, targetLevel, (dispatch.payload?.recipient_count ?? 0));
      logAudit(Number(sos.company_id), undefined, "SOS_ESCALATED", "sos_alert", Number(sos.id), `Eskalasi otomatis ke level ${targetLevel}; penerima total ${dispatch.payload?.recipient_count ?? 0}`);
      broadcastToCompany(Number(sos.company_id), "sos:updated", {
        id: sos.id,
        ticket_no: sos.ticket_no,
        escalation_level: targetLevel,
        autoEscalated: true,
        recipient_count: dispatch.payload?.recipient_count ?? 0,
      });
    }
  }, 15000);

  // ==================== AUTH & BOOTSTRAP ROUTES ====================

  app.get("/api/auth/bootstrap-status", (_req, res) => {
    const envPass = (process.env.ADMIN_BOOTSTRAP_PASSCODE || "").trim();
    const adminRow = db
      .prepare(`SELECT id, email, password_hash FROM users WHERE email = 'admin@aplikasipatroli.id'`)
      .get() as { id: number; email: string; password_hash: string | null } | undefined;

    res.json({
      needsAdminClaim: !envPass && Boolean(adminRow && !adminRow.password_hash),
      hasEnvBootstrap: Boolean(envPass),
      adminEmail: adminRow?.email || "admin@aplikasipatroli.id",
    });
  });

  app.post("/api/auth/claim-admin", rateLimit(10, 60_000), (req, res) => {
    const envPass = (process.env.ADMIN_BOOTSTRAP_PASSCODE || "").trim();
    if (envPass) {
      return res
        .status(409)
        .json({ error: "Passcode admin dikelola melalui konfigurasi lingkungan server." });
    }
    const { password, deviceFingerprint, deviceModel } = req.body || {};
    if (typeof password !== "string" || password.length < 8) {
      return res
        .status(400)
        .json({ error: "Kata sandi awal Admin minimal 8 karakter." });
    }

    const adminRow = db
      .prepare(
        `SELECT id, company_id, site_id, nik, full_name, email, role, password_hash
         FROM users WHERE email = 'admin@aplikasipatroli.id'`,
      )
      .get() as (AuthUser & { password_hash: string | null }) | undefined;

    if (!adminRow) {
      return res.status(404).json({ error: "Akun Super Admin tidak ditemukan." });
    }
    if (adminRow.password_hash) {
      return res
        .status(409)
        .json({ error: "Akun Super Admin sudah diklaim. Silakan login seperti biasa." });
    }

    const hashed = hashPassword(password);
    const updateTx = db.transaction(() => {
      const result = db
        .prepare(
          `UPDATE users SET password_hash = ? WHERE id = ? AND password_hash IS NULL`,
        )
        .run(hashed, adminRow.id);
      if (result.changes === 0) {
        throw new Error("ALREADY_CLAIMED");
      }

      const fp = String(deviceFingerprint || "WEB-ADMIN-CONSOLE").slice(0, 120);
      const model = String(deviceModel || "Web Command Center").slice(0, 100);
      db.prepare(
        `INSERT INTO user_devices (user_id, device_fingerprint, device_model, os_version)
         VALUES (?, ?, ?, 'Browser')`,
      ).run(adminRow.id, fp, model);

      const sessionId = crypto.randomUUID();
      const expiresAt = Date.now() + 1000 * 60 * 60 * 12;
      db.prepare(
        `INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?, ?, ?, ?)`,
      ).run(sessionId, adminRow.id, fp, expiresAt);

      logAudit(
        adminRow.company_id,
        adminRow,
        "ADMIN_CLAIMED",
        "user",
        adminRow.id,
        "Klaim kata sandi awal Super Admin berhasil.",
      );
      return sessionId;
    });

    try {
      const sessionId = updateTx();
      const token = signSessionToken({
        sessionId,
        userId: adminRow.id,
        companyId: adminRow.company_id,
        role: adminRow.role,
      });
      res.json({
        token,
        user: {
          id: adminRow.id,
          company_id: adminRow.company_id,
          site_id: adminRow.site_id,
          nik: maskNik(adminRow.nik),
          full_name: adminRow.full_name,
          email: adminRow.email,
          role: adminRow.role,
        },
      });
    } catch {
      res.status(409).json({ error: "Akun Super Admin sudah diklaim sebelumnya." });
    }
  });

  app.post("/api/auth/trial-login", rateLimit(12, 60_000), (req, res) => {
    // Login trial membuat sesi TANPA sandi sebagai Owner/Admin perusahaan
    // pertama. Begitu aplikasi berisi data asli, itu membuka data pribadi
    // petugas ke siapa pun — jadi mati secara bawaan; nyalakan hanya untuk
    // server demo dengan TRIAL_LOGIN_ENABLED=1.
    if (process.env.TRIAL_LOGIN_ENABLED !== "1") {
      return res.status(404).json({ error: "Mode trial tidak tersedia." });
    }
    const trialAccounts: Record<string, { role: "super_admin" | "owner" | "company_admin" | "supervisor" | "guard"; name: string }> = {
      "owner@cakra.id": { role: "owner", name: "Owner Trial Cakra" },
      "admin@cakra.id": { role: "company_admin", name: "Admin Trial Cakra" },
      "komandan@cakra.id": { role: "supervisor", name: "Komandan Trial Cakra" },
      "petugas@cakra.id": { role: "guard", name: "Petugas Trial Cakra" },
    };
    const email = String(req.body?.email || "").trim().toLowerCase();
    const trial = trialAccounts[email];
    if (!trial) return res.status(400).json({ error: "Akun trial tidak tersedia." });
    const company = db.prepare(`SELECT id FROM companies ORDER BY id LIMIT 1`).get() as { id: number } | undefined;
    const site = db.prepare(`SELECT id FROM sites WHERE company_id = ? AND is_active = 1 ORDER BY id LIMIT 1`).get(company?.id || 1) as { id: number } | undefined;
    if (!company || !site) return res.status(503).json({ error: "Data perusahaan/site trial belum tersedia." });
    let user = db.prepare(`SELECT id, company_id, site_id, nik, full_name, email, role, approval_status, is_active FROM users WHERE email = ?`).get(email) as (AuthUser & { approval_status: string; is_active: number }) | undefined;
    if (!user) {
      const created = db.prepare(`INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, approval_status) VALUES (?, ?, ?, ?, ?, '', ?, ?, 'approved')`).run(company.id, site.id, `TRIAL-${trial.role}`, trial.name, email, hashPassword(crypto.randomUUID()), trial.role);
      user = db.prepare(`SELECT id, company_id, site_id, nik, full_name, email, role, approval_status, is_active FROM users WHERE id = ?`).get(created.lastInsertRowid) as AuthUser & { approval_status: string; is_active: number };
    } else if (
      email === "owner@cakra.id" &&
      user.role !== "owner" &&
      (user.nik.startsWith("TRIAL-") || user.nik === "owner")
    ) {
      // Akun demo Owner lama dibuat sebelum peran Owner ada: naikkan ke Owner.
      // Akun Super Admin sebenarnya memakai email admin@aplikasipatroli.id.
      db.prepare(`UPDATE users SET role = 'owner' WHERE id = ?`).run(user.id);
      user.role = "owner";
    }
    const fp = String(req.body?.deviceFingerprint || "TRIAL-WEB").slice(0, 120);
    const sessionId = crypto.randomUUID();
    const expiresAt = Date.now() + 1000 * 60 * 60 * 2;
    db.prepare(`INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?, ?, ?, ?)`).run(sessionId, user.id, fp, expiresAt);
    const token = signSessionToken({ sessionId, userId: user.id, companyId: user.company_id, role: user.role });
    res.json({ token, trial: true, role: user.role, message: "Mode trial aktif. Data dan akses bersifat simulasi." });
  });

  app.post("/api/auth/login", rateLimit(20, 60_000), (req, res) => {
    const { identifier, password, deviceFingerprint, deviceModel } = req.body || {};
    if (!identifier || !password) {
      return res
        .status(400)
        .json({ error: "Email/NIK dan kata sandi wajib diisi." });
    }

    const cleanId = String(identifier).trim().toLowerCase();
    const user = db
      .prepare(
        `SELECT id, company_id, site_id, nik, full_name, email, role, password_hash, approval_status, is_active
         FROM users WHERE LOWER(email) = ? OR nik = ?`,
      )
      .get(cleanId, String(identifier).trim()) as
      | (AuthUser & {
          password_hash: string | null;
          approval_status: string;
          is_active: number;
        })
      | undefined;

    if (!user) {
      return res.status(401).json({ error: "Kredensial tidak valid." });
    }
    if (user.approval_status === "pending") {
      return res.status(403).json({
        error: "Akun Anda masih menunggu persetujuan Admin Perusahaan.",
      });
    }
    if (!user.is_active || user.approval_status === "rejected") {
      return res.status(403).json({ error: "Akun dinonaktifkan." });
    }

    const envPass = (process.env.ADMIN_BOOTSTRAP_PASSCODE || "").trim();
    let validPass = false;
    if (
      envPass &&
      user.email === "admin@aplikasipatroli.id" &&
      String(password).length === envPass.length &&
      crypto.timingSafeEqual(Buffer.from(String(password)), Buffer.from(envPass))
    ) {
      validPass = true;
    } else if (user.password_hash) {
      validPass = verifyPassword(String(password), user.password_hash);
    }

    if (!validPass) {
      return res.status(401).json({ error: "Email/NIK atau kata sandi salah." });
    }

    // Device binding enforcement (1 akun = 1 perangkat untuk role lapangan; admin konsol bisa akses browser)
    const fp = String(deviceFingerprint || "WEB-BROWSER").slice(0, 120);
    const binding = cekIkatanPerangkat({
      user,
      fp,
      legacyFp: req.body?.legacyFingerprint,
      deviceModel: String(deviceModel || "Web Browser").slice(0, 100),
      osVersion: "Web/Mobile",
    });
    if (!binding.ok) return res.status(403).json({ error: binding.error });

    // Modul 1.2: login password sebelumnya hanya menerbitkan access token 12
    // jam tanpa refresh token, sehingga pengguna web/APK yang login dengan
    // kata sandi dipaksa login ulang setiap 12 jam. Sekarang memakai penerbit
    // sesi terpusat agar ikut mendapat refresh token berumur panjang.
    const sesi = terbitkanSesi({
      user,
      deviceFingerprint: fp,
      deviceModel: String(deviceModel || "Web Browser").slice(0, 100),
      osVersion: req.body?.osVersion ? String(req.body.osVersion).slice(0, 60) : null,
      appVersion: req.body?.appVersion ? String(req.body.appVersion).slice(0, 40) : null,
      loginMethod: "password",
    });

    logAudit(
      user.company_id,
      user,
      "LOGIN_SUCCESS",
      "user",
      user.id,
      `Login dari perangkat ${fp}`,
    );

    res.json({
      token: sesi.token,
      accessToken: sesi.accessToken,
      refreshToken: sesi.refreshToken,
      expiresInSeconds: sesi.accessTokenJam * 3600,
      user: {
        id: user.id,
        company_id: user.company_id,
        site_id: user.site_id,
        nik: maskNik(user.nik),
        full_name: user.full_name,
        email: user.email,
        role: user.role,
      },
    });
  });

  // ============================================================
  // LOGIN OTP EMAIL (aplikasi mobile)
  // ============================================================
  const OTP_TTL_MS = 5 * 60 * 1000;
  const OTP_RESEND_MS = 60 * 1000;
  const OTP_MAX_PER_HOUR = 5;
  const OTP_MAX_ATTEMPTS = 5;
  const OTP_LOCK_MS = 15 * 60 * 1000;
  const OTP_SECRET =
    process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
      ? process.env.SESSION_SECRET
      : "cakra-guard-otp-local-secret";

  const normalizeEmail = (value: unknown) => String(value || "").trim().toLowerCase();
  const hashOtp = (email: string, code: string) =>
    crypto.createHmac("sha256", OTP_SECRET).update(`${email}:${code}`).digest("hex");
  const findLoginUser = (email: string) =>
    db
      .prepare(
        `SELECT id, company_id, site_id, nik, full_name, email, role, approval_status, is_active
           FROM users WHERE LOWER(email) = ?`,
      )
      .get(email) as
      | (AuthUser & { approval_status: string; is_active: number })
      | undefined;

  app.post("/api/auth/request-otp", rateLimit(15, 60_000), async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Masukkan alamat email yang valid." });
    }

    const user = findLoginUser(email);
    if (!user) {
      return res.status(404).json({ error: "Email belum terdaftar" });
    }
    if (user.approval_status === "pending") {
      return res.status(403).json({
        error: "Akun Anda masih menunggu persetujuan Admin Perusahaan.",
      });
    }
    if (!user.is_active || user.approval_status === "rejected") {
      return res.status(403).json({ error: "Akun dinonaktifkan." });
    }

    const now = Date.now();
    // Kunci 15 menit setelah 5 percobaan salah juga berlaku untuk permintaan
    // kode baru, agar tidak bisa dilewati dengan meminta OTP ulang.
    const locked = db
      .prepare(
        `SELECT locked_until FROM otp_codes
          WHERE email = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(email) as { locked_until: number | null } | undefined;
    if (locked?.locked_until && locked.locked_until > now) {
      const retryAfter = Math.ceil((locked.locked_until - now) / 1000);
      return res.status(423).json({
        error: `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(retryAfter / 60)} menit.`,
        retryAfter,
      });
    }

    const lastRequest = db
      .prepare(
        `SELECT created_at FROM otp_requests
          WHERE email = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(email) as { created_at: number } | undefined;
    if (lastRequest && now - lastRequest.created_at < OTP_RESEND_MS) {
      const retryAfter = Math.ceil((OTP_RESEND_MS - (now - lastRequest.created_at)) / 1000);
      return res.status(429).json({
        error: `Tunggu ${retryAfter} detik sebelum meminta kode baru.`,
        retryAfter,
      });
    }

    const hourly = db
      .prepare(
        `SELECT COUNT(*) as c FROM otp_requests
          WHERE email = ? AND created_at > ?`,
      )
      .get(email, now - 60 * 60 * 1000) as { c: number };
    if (hourly.c >= OTP_MAX_PER_HOUR) {
      return res.status(429).json({
        error: "Batas 5 permintaan OTP per jam telah tercapai. Coba lagi nanti.",
        retryAfter: 3600,
      });
    }

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    db.prepare(`DELETE FROM otp_codes WHERE email = ?`).run(email);
    db.prepare(
      `INSERT INTO otp_codes (email, code_hash, expires_at, attempts, locked_until, created_at)
       VALUES (?, ?, ?, 0, NULL, ?)`,
    ).run(email, hashOtp(email, code), now + OTP_TTL_MS, now);
    db.prepare(`INSERT INTO otp_requests (email, created_at) VALUES (?, ?)`).run(email, now);

    try {
      const result = await sendOtpEmail(email, code);
      const exposeDevCode = result.devMode && isOtpDevModeEnabled();
      return res.json({
        ok: true,
        email,
        expiresIn: Math.round(OTP_TTL_MS / 1000),
        resendAfter: Math.round(OTP_RESEND_MS / 1000),
        message: result.delivered
          ? "Kode OTP telah dikirim ke email Anda."
          : "Kode OTP dibuat. Transport email belum dikonfigurasi di server.",
        ...(exposeDevCode ? { devCode: code } : {}),
      });
    } catch (error) {
      // Jangan biarkan OTP yang gagal terkirim menghabiskan kuota kirim.
      db.prepare(`DELETE FROM otp_codes WHERE email = ?`).run(email);
      db.prepare(
        `DELETE FROM otp_requests WHERE email = ? AND created_at = ?`,
      ).run(email, now);
      return res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : "Gagal mengirim kode OTP. Coba lagi beberapa saat.",
      });
    }
  });

  app.post("/api/auth/verify-otp", rateLimit(20, 60_000), (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const code = String(req.body?.code || "").replace(/\D/g, "");
    if (!email || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: "Email dan kode OTP 6 digit wajib diisi." });
    }

    const user = findLoginUser(email);
    if (!user) {
      return res.status(404).json({ error: "Email belum terdaftar" });
    }
    if (user.approval_status === "pending") {
      return res.status(403).json({
        error: "Akun Anda masih menunggu persetujuan Admin Perusahaan.",
      });
    }
    if (!user.is_active || user.approval_status === "rejected") {
      return res.status(403).json({ error: "Akun dinonaktifkan." });
    }

    const row = db
      .prepare(
        `SELECT id, code_hash, expires_at, attempts, locked_until
           FROM otp_codes WHERE email = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(email) as
      | {
          id: number;
          code_hash: string;
          expires_at: number;
          attempts: number;
          locked_until: number | null;
        }
      | undefined;

    if (!row) {
      return res.status(400).json({
        error: "Kode OTP tidak ditemukan atau sudah dipakai. Minta kode baru.",
      });
    }

    const now = Date.now();
    if (row.locked_until && row.locked_until > now) {
      const retryAfter = Math.ceil((row.locked_until - now) / 1000);
      return res.status(423).json({
        error: `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(retryAfter / 60)} menit.`,
        retryAfter,
      });
    }
    if (row.expires_at < now) {
      db.prepare(`DELETE FROM otp_codes WHERE email = ?`).run(email);
      return res.status(410).json({ error: "Kode OTP sudah kedaluwarsa. Minta kode baru." });
    }

    const expected = Buffer.from(row.code_hash, "hex");
    const actual = Buffer.from(hashOtp(email, code), "hex");
    const matches =
      expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

    if (!matches) {
      const attempts = row.attempts + 1;
      if (attempts >= OTP_MAX_ATTEMPTS) {
        db.prepare(
          `UPDATE otp_codes SET attempts = ?, locked_until = ? WHERE id = ?`,
        ).run(attempts, now + OTP_LOCK_MS, row.id);
        return res.status(423).json({
          error: "Terlalu banyak percobaan salah. Akun dikunci sementara 15 menit.",
          retryAfter: Math.round(OTP_LOCK_MS / 1000),
        });
      }
      db.prepare(`UPDATE otp_codes SET attempts = ? WHERE id = ?`).run(attempts, row.id);
      return res.status(401).json({
        error: `Kode OTP salah. Sisa percobaan: ${OTP_MAX_ATTEMPTS - attempts}.`,
        remainingAttempts: OTP_MAX_ATTEMPTS - attempts,
      });
    }

    // Sekali pakai: hapus semua OTP untuk email ini setelah berhasil.
    db.prepare(`DELETE FROM otp_codes WHERE email = ?`).run(email);

    // Device binding mengikuti aturan login password.
    const fp = String(req.body?.deviceFingerprint || "MOBILE-APP").slice(0, 120);
    const deviceModel = String(req.body?.deviceModel || "Aplikasi Mobile").slice(0, 100);
    const binding = cekIkatanPerangkat({
      user,
      fp,
      legacyFp: req.body?.legacyFingerprint,
      deviceModel,
      osVersion: "Android",
    });
    if (!binding.ok) return res.status(403).json({ error: binding.error });

    // Umur sesi & refresh token diambil dari Pengaturan (per PT), bukan angka
    // tetap di kode. Refresh token generasi pertama ikut diterbitkan di sini.
    const sesi = terbitkanSesi({
      user,
      deviceFingerprint: fp,
      deviceModel,
      osVersion: req.body?.osVersion ? String(req.body.osVersion).slice(0, 60) : null,
      appVersion: req.body?.appVersion ? String(req.body.appVersion).slice(0, 40) : null,
      loginMethod: "otp",
    });

    logAudit(
      user.company_id,
      user,
      "LOGIN_OTP_SUCCESS",
      "user",
      user.id,
      `Login OTP dari perangkat ${fp}`,
    );

    res.json({
      token: sesi.token,
      accessToken: sesi.accessToken,
      refreshToken: sesi.refreshToken,
      expiresInSeconds: sesi.accessTokenJam * 3600,
      user: {
        id: user.id,
        company_id: user.company_id,
        site_id: user.site_id,
        nik: maskNik(user.nik),
        full_name: user.full_name,
        email: user.email,
        role: user.role,
      },
    });
  });

  // Modul 1 — sesi awet: /api/auth/refresh dengan ROTASI refresh token,
  // kunci PIN idle, heartbeat, token push, kesiapan HP, daftar perangkat,
  // dan "Paksa Logout" per perangkat/pengguna.
  registerDurableSessions({
    app,
    db,
    settings,
    terbitkanSesi,
    requireAuth,
    requirePermission,
    rateLimit,
    logAudit,
    resolveCompanyScope,
  });

  // Modul 2 — master shift & jam kerja: CRUD shift, riwayat versi jam dengan
  // tanggal "Berlaku mulai", dan aturan absen khusus per shift.
  registerShiftMaster({
    app,
    db,
    settings,
    pembacaShift,
    requireAuth,
    requirePermission,
    logAudit,
    resolveCompanyScope,
  });

  // Modul 3 — daftar shift yang boleh dipilih saat absen masuk + validasinya.
  // Hasilnya dipakai /api/attendance/check-in: aturan di daftar pilihan dan
  // aturan saat menyimpan HARUS berasal dari satu tempat yang sama.
  const absensiShift = registerAttendanceShift({
    app,
    db,
    settings,
    pembacaShift,
    requireAuth,
    requirePermission,
    resolveCompanyScope,
    // Mode jadwal berpola: kode S/M/12P/12M PT dipasang otomatis bila belum ada.
    pastikanKodeBerpola: (companyId) => {
      pastikanShiftPt(
        companyId,
        new Map([...SHIFT_STANDAR_CAKRA].filter(([kode]) => KODE_PILIH_BERPOLA.has(kode))),
        "Sistem",
      );
    },
  });

  // Langganan per perusahaan + registrasi perusahaan baru (trial).
  registerSubscriptions({ app, requireAuth, logAudit });

  // Pengaturan bertingkat Global -> PT -> Lokasi (katalog di server/settings.ts).
  registerSettingsRoutes({
    app,
    db,
    settings,
    requireAuth,
    requirePermission,
    logAudit,
  });

  // Modul 7: Customer Service (asisten AI lalu 3 CS di Telegram).
  // punyaIzin memakai getEffectivePermissions agar perubahan izin per PT oleh
  // Super Admin juga berlaku di modul CS, bukan daftar peran terpisah.
  registerCustomerService({
    app,
    db,
    settings,
    requireAuth,
    requirePermission,
    resolveCompanyScope,
    logAudit,
    broadcastToCompany,
    punyaIzin: (req, izin) =>
      getEffectivePermissions(permissionCompanyId(req), req.user!.role)[izin] === true,
    zonaLokasi,
    direktoriUnggah: UPLOAD_DIR,
  });

  app.post("/api/auth/register", rateLimit(10, 60_000), (req, res) => {
    const { companyId, siteId, nik, fullName, email, phone, password, biometricConsent, faceEnrollmentUrl, faceEmbedding } =
      req.body || {};
    if (!nik || !fullName || !email || !password || String(password).length < 8) {
      return res.status(400).json({
        error: "Lengkapi NIK, nama, email, dan kata sandi minimal 8 karakter.",
      });
    }
    if (!biometricConsent) {
      return res.status(400).json({
        error: "Persetujuan pemrosesan data biometrik & lokasi (UU PDP) wajib dicentang.",
      });
    }
    if (typeof faceEnrollmentUrl !== "string" || !/^\/uploads\/[A-Za-z0-9._-]+$/.test(faceEnrollmentUrl)) {
      return res.status(400).json({ error: "Pendaftaran wajib menyertakan hasil scan wajah dari kamera." });
    }
    if (!Array.isArray(faceEmbedding) || faceEmbedding.length !== 128 || faceEmbedding.some((value) => !Number.isFinite(Number(value)))) {
      return res.status(400).json({ error: "Data biometrik wajah tidak valid. Silakan ulangi scan wajah." });
    }
    const existing = db
      .prepare(`SELECT id FROM users WHERE LOWER(email) = ?`)
      .get(String(email).trim().toLowerCase());
    if (existing) {
      return res.status(409).json({ error: "Email sudah terdaftar." });
    }

    /*
     * PT dan site WAJIB benar-benar ada, dan site harus milik PT itu.
     *
     * Dulu baris ini berbunyi `Number(companyId) || 1` dan `siteId ? ... : 1`,
     * yaitu diam-diam jatuh ke id 1. Saat basis data dibersihkan (7 Des 2026)
     * site id=1 tidak ada lagi — hanya tersisa id=5 — sehingga INSERT
     * melanggar FOREIGN KEY dan pengguna hanya melihat "Terjadi kesalahan di
     * server" tanpa petunjuk apa pun (log 14 Des 2026: SQLITE_CONSTRAINT_
     * FOREIGNKEY di baris INSERT INTO users).
     *
     * Dua hal yang diperbaiki sekaligus: galatnya dikatakan dengan jelas, dan
     * pendaftar tidak bisa lagi menitipkan akun ke PT nomor 1 hanya dengan
     * mengosongkan companyId — endpoint ini terbuka tanpa login.
     */
    const cid = Number(companyId);
    const sid = Number(siteId);
    if (!Number.isInteger(cid) || cid <= 0 || !Number.isInteger(sid) || sid <= 0) {
      return res.status(400).json({
        error: "Pilih perusahaan dan site penugasan terlebih dahulu.",
      });
    }
    const perusahaan = db.prepare(`SELECT id FROM companies WHERE id = ?`).get(cid);
    if (!perusahaan) {
      return res.status(400).json({ error: "Perusahaan yang dipilih tidak ditemukan." });
    }
    const lokasi = db
      .prepare(`SELECT id FROM sites WHERE id = ? AND company_id = ? AND is_active = 1`)
      .get(sid, cid);
    if (!lokasi) {
      return res.status(400).json({
        error: "Site penugasan tidak ditemukan atau bukan milik perusahaan yang dipilih.",
      });
    }

    // Satu orang = satu akun: tolak bila wajahnya sudah dipakai akun lain
    // (termasuk pendaftaran mandiri lain yang masih menunggu persetujuan).
    const ganda = cariWajahGanda(faceEmbedding.map(Number));
    if (ganda) {
      logAudit(
        cid,
        undefined,
        "SELF_REGISTER_FACE_DUPLICATE",
        "user",
        ganda.id,
        `Pendaftaran mandiri ${String(fullName).trim()} ditolak: wajah mirip akun #${ganda.id}, jarak ${ganda.jarak.toFixed(3)}.`,
      );
      return res.status(409).json({
        error: "Wajah ini sudah terdaftar pada akun lain. Satu orang hanya boleh memiliki satu akun — hubungi admin.",
      });
    }

    const hashed = hashPassword(String(password));
    const result = db
      .prepare(
        `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, biometric_consent_at, face_enrollment_url, face_embedding, approval_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'guard', datetime('now'), ?, ?, 'pending')`,
      )
      .run(
        cid,
        sid,
        String(nik).trim(),
        String(fullName).trim(),
        String(email).trim().toLowerCase(),
        String(phone || "").trim(),
        hashed,
        faceEnrollmentUrl,
        JSON.stringify(faceEmbedding.map(Number)),
      );

    logAudit(
      cid,
      undefined,
      "SELF_REGISTER_PENDING",
      "user",
      Number(result.lastInsertRowid),
      `Pendaftaran mandiri oleh ${fullName} menunggu persetujuan Admin.`,
    );

    res.status(201).json({
      message: "Registrasi berhasil dikirim. Menunggu persetujuan Admin Perusahaan sebelum dapat masuk.",
    });
  });

  app.post("/api/auth/logout", requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.sessionId) {
      db.prepare(`DELETE FROM sessions WHERE id = ?`).run(req.sessionId);
    }
    res.json({ ok: true });
  });

  app.get("/api/auth/me", requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const companies =
      lintasPt(user.role)
        ? db.prepare(`SELECT id, code, name, sos_escalation_minutes FROM companies`).all()
        : db
            .prepare(`SELECT id, code, name, sos_escalation_minutes FROM companies WHERE id = ?`)
            .all(user.company_id);

    const sites =
      lintasPt(user.role)
        ? db.prepare(`SELECT * FROM sites WHERE is_active = 1`).all()
        : user.site_id && (user.role === "client" || user.role === "guard")
          ? db
              .prepare(`SELECT * FROM sites WHERE company_id = ? AND id = ? AND is_active = 1`)
              .all(user.company_id, user.site_id)
          : db
              .prepare(`SELECT * FROM sites WHERE company_id = ? AND is_active = 1`)
              .all(user.company_id);

    const ekstra = db
      .prepare(`SELECT profile_photo_url, face_embedding, must_change_password FROM users WHERE id = ?`)
      .get(user.id) as
      | { profile_photo_url?: string | null; face_embedding?: string | null; must_change_password?: number | null }
      | undefined;
    res.json({
      user: {
        ...user,
        nik: maskNik(user.nik),
        profile_photo_url: ekstra?.profile_photo_url || null,
        face_enrolled: punyaWajahTerdaftar(ekstra?.face_embedding),
        must_change_password: Boolean(ekstra?.must_change_password),
        permissions: getEffectivePermissions(
          lintasPt(user.role) ? 0 : user.company_id,
          user.role,
        ),
        role_label: getRoleDisplayName(
          lintasPt(user.role) ? 0 : user.company_id,
          user.role,
        ),
        role_display_name: getRoleDisplayName(
          lintasPt(user.role) ? 0 : user.company_id,
          user.role,
        ),
      },
      companies,
      sites,
      subscription: lintasPt(user.role) ? null : getSubscriptionState(user.company_id),
    });
  });

  // ==================== PROFIL SENDIRI: FOTO & WAJAH ====================

  /** Ganti foto profil dengan foto pilihan sendiri (galeri/kamera). */
  app.post("/api/me/photo", requireAuth, upload.single("photo"), (req: AuthenticatedRequest, res) => {
    const file = req.file as Express.Multer.File | undefined;
    if (!file) return res.status(400).json({ error: "Pilih foto terlebih dahulu." });
    const url = `/uploads/${file.filename}`;
    // Berkas foto lama TIDAK dihapus: riwayat SOS menyimpan alamatnya
    // (sender_photo_url) dan harus tetap bisa menampilkannya.
    db.prepare(`UPDATE users SET profile_photo_url = ? WHERE id = ?`).run(url, req.user!.id);
    logAudit(req.user!.company_id, req.user!, "PROFILE_PHOTO_UPDATED", "user", req.user!.id, "Foto profil diganti.");
    res.json({ profile_photo_url: url });
  });

  /** Hapus foto profil (kembali ke inisial nama). */
  app.delete("/api/me/photo", requireAuth, (req: AuthenticatedRequest, res) => {
    // Berkas foto lama TIDAK dihapus: riwayat SOS menyimpan alamatnya
    // (sender_photo_url) dan harus tetap bisa menampilkannya.
    db.prepare(`UPDATE users SET profile_photo_url = NULL WHERE id = ?`).run(req.user!.id);
    logAudit(req.user!.company_id, req.user!, "PROFILE_PHOTO_REMOVED", "user", req.user!.id, "Foto profil dihapus.");
    res.json({ profile_photo_url: null });
  });

  /**
   * Validasi wajah saat akun pertama kali masuk.
   *
   * Akun yang dibuat admin (satu per satu atau lewat Tambah Banyak) belum
   * punya data wajah. Sebelum boleh memakai aplikasi, pemilik akun memindai
   * wajahnya sendiri; hasilnya menjadi acuan verifikasi absensi.
   * - Hanya boleh SEKALI: wajah yang sudah terdaftar tidak bisa ditimpa dari
   *   sini (mencegah orang lain mengganti acuan wajah lewat HP yang dipinjam).
   * - Wajah yang sudah dipakai akun lain ditolak (satu orang = satu akun).
   */
  app.post(
    "/api/me/face-enrollment",
    requireAuth,
    rateLimit(10, 60_000),
    upload.single("photo"),
    (req: AuthenticatedRequest, res) => {
      const file = req.file as Express.Multer.File | undefined;
      if (!file) return res.status(400).json({ error: "Foto scan wajah wajib diambil dari kamera." });
      const persetujuan = String(req.body?.biometricConsent || "") === "1";
      if (!persetujuan) {
        return res.status(400).json({
          error: "Persetujuan pemrosesan data biometrik wajah (UU PDP) wajib dicentang.",
        });
      }
      let embedding: unknown = null;
      try {
        embedding = JSON.parse(String(req.body?.faceEmbedding || "null"));
      } catch {
        embedding = null;
      }
      if (
        !Array.isArray(embedding) ||
        embedding.length !== 128 ||
        embedding.some((v) => !Number.isFinite(Number(v)))
      ) {
        return res.status(400).json({ error: "Data wajah tidak valid. Silakan ulangi scan wajah." });
      }
      const probe = embedding.map(Number);
      const saya = db
        .prepare(`SELECT face_embedding FROM users WHERE id = ?`)
        .get(req.user!.id) as { face_embedding?: string | null } | undefined;
      if (punyaWajahTerdaftar(saya?.face_embedding)) {
        return res.status(409).json({
          error: "Wajah akun ini sudah terdaftar. Hubungi admin bila perlu mendaftar ulang.",
        });
      }
      const ganda = cariWajahGanda(probe, req.user!.id);
      if (ganda) {
        logAudit(
          req.user!.company_id,
          req.user!,
          "FACE_ENROLL_DUPLICATE",
          "user",
          req.user!.id,
          `Scan wajah ditolak: mirip dengan wajah akun lain (#${ganda.id}), jarak ${ganda.jarak.toFixed(3)}.`,
        );
        return res.status(409).json({
          error: "Wajah ini sudah terdaftar pada akun lain. Satu orang hanya boleh memiliki satu akun — hubungi admin.",
        });
      }
      db.prepare(
        `UPDATE users
            SET face_embedding = ?, face_enrollment_url = ?,
                biometric_consent_at = COALESCE(biometric_consent_at, datetime('now'))
          WHERE id = ?`,
      ).run(JSON.stringify(probe), `/uploads/${file.filename}`, req.user!.id);
      logAudit(
        req.user!.company_id,
        req.user!,
        "FACE_ENROLLED",
        "user",
        req.user!.id,
        "Wajah didaftarkan saat pertama kali masuk.",
      );
      res.json({ ok: true, face_enrolled: true });
    },
  );

  // ==================== RBAC SETTINGS (Super Admin) ====================

  app.get(
    "/api/rbac/settings",
    requireAuth,
    requirePermission("rbac.manage"),
    (req: AuthenticatedRequest, res) => {
      const requested = Number(req.query.companyId);
      let companyId = req.user!.company_id;
      if (req.user!.role === "super_admin") {
        const firstCompany = db
          .prepare(`SELECT id FROM companies ORDER BY id ASC LIMIT 1`)
          .get() as { id: number } | undefined;
        companyId =
          Number.isInteger(requested) && requested > 0
            ? requested
            : firstCompany?.id ?? 0;
      }
      const company = db
        .prepare(`SELECT id, code, name FROM companies WHERE id = ?`)
        .get(companyId) as { id: number; code: string; name: string } | undefined;
      if (!company) {
        return res.status(404).json({ error: "Perusahaan tidak ditemukan." });
      }
      res.json({
        companyId,
        company,
        editableRoles: ROLE_KEYS.filter((role) => role !== "super_admin"),
        roles: getEffectiveRoleSettings(companyId),
        catalog: PERMISSION_CATALOG,
      });
    },
  );

  app.put(
    "/api/rbac/settings",
    requireAuth,
    requirePermission("rbac.manage"),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const requested = Number(body.companyId);
      const companyId =
        req.user!.role === "super_admin" ? requested : req.user!.company_id;
      if (!Number.isInteger(companyId) || companyId <= 0) {
        return res.status(400).json({ error: "Perusahaan wajib dipilih." });
      }
      const company = db
        .prepare(`SELECT id FROM companies WHERE id = ?`)
        .get(companyId) as { id: number } | undefined;
      if (!company) {
        return res.status(404).json({ error: "Perusahaan tidak ditemukan." });
      }
      if (!Array.isArray(body.roles)) {
        return res.status(400).json({ error: "Data peran tidak valid." });
      }

      const upsert = db.prepare(
        `INSERT INTO role_settings
           (company_id, role, display_name, permissions_json, updated_by_name, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(company_id, role) DO UPDATE SET
           display_name = excluded.display_name,
           permissions_json = excluded.permissions_json,
           updated_by_name = excluded.updated_by_name,
           updated_at = datetime('now')`,
      );

      const save = db.transaction(() => {
        for (const item of body.roles as Array<Record<string, unknown>>) {
          const role = String(item?.role || "");
          // Super Admin tidak dapat diubah agar tidak terkunci dari konfigurasi.
          if (!isRoleKey(role) || role === "super_admin") continue;
          const displayName =
            String(item?.displayName || DEFAULT_ROLE_LABELS[role]).trim().slice(0, 80) ||
            DEFAULT_ROLE_LABELS[role];
          const permissions = normalizePermissionMap(
            role,
            (item?.permissions as Record<string, unknown>) || null,
          );
          upsert.run(
            companyId,
            role,
            displayName,
            JSON.stringify(permissions),
            req.user!.full_name,
          );
        }
      });
      save();

      logAudit(
        companyId,
        req.user,
        "RBAC_SETTINGS_UPDATED",
        "role_settings",
        null,
        "Memperbarui nama jabatan dan checklist hak akses peran.",
      );

      res.json({
        ok: true,
        companyId,
        roles: getEffectiveRoleSettings(companyId),
      });
    },
  );

  app.post("/api/auth/change-pin", requireAuth, (req: AuthenticatedRequest, res) => {
    const pin = String(req.body?.pin || "");
    if (!/^\d{6}$/.test(pin)) return res.status(400).json({ error: "PIN harus terdiri dari 6 digit." });
    db.prepare(`UPDATE users SET pin_hash = ? WHERE id = ?`).run(hashPassword(pin), req.user!.id);
    res.json({ ok: true, message: "PIN berhasil disimpan." });
  });

  app.post("/api/auth/change-password", requireAuth, (req: AuthenticatedRequest, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: "Kata sandi baru minimal 8 karakter." });
    }
    const row = db
      .prepare(`SELECT password_hash, must_change_password FROM users WHERE id = ?`)
      .get(req.user!.id) as { password_hash: string | null; must_change_password?: number | null } | undefined;
    // Akun bersandi awal (wajib ganti) baru saja login dengan sandi itu, jadi
    // sandi lama tidak ditanyakan lagi — cukup pastikan sandi baru berbeda.
    const wajibGanti = Boolean(row?.must_change_password);
    if (
      !wajibGanti &&
      row?.password_hash &&
      !verifyPassword(String(currentPassword || ""), row.password_hash)
    ) {
      return res.status(401).json({ error: "Kata sandi saat ini tidak sesuai." });
    }
    if (row?.password_hash && verifyPassword(String(newPassword), row.password_hash)) {
      return res.status(400).json({ error: "Kata sandi baru harus berbeda dari kata sandi awal." });
    }
    db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).run(
      hashPassword(String(newPassword)),
      req.user!.id,
    );
    logAudit(
      req.user!.company_id,
      req.user,
      "PASSWORD_CHANGED",
      "user",
      req.user!.id,
      "Pengguna memperbarui kata sandi.",
    );
    res.json({ ok: true });
  });

  // Public site list for self-registration form
  app.get("/api/public/sites", (_req, res) => {
    const companies = db.prepare(`SELECT id, name FROM companies`).all();
    const sites = db.prepare(`SELECT id, company_id, name, timezone FROM sites WHERE is_active = 1`).all();
    res.json({ companies, sites });
  });

  // Scan wajah saat pendaftaran: hanya menerima gambar kamera, tanpa sesi login.
  app.post("/api/public/face-enrollment", upload.single("photos"), (req, res) => {
    const file = req.file as Express.Multer.File | undefined;
    if (!file) return res.status(400).json({ error: "Foto scan wajah wajib diisi." });
    res.status(201).json({ url: `/uploads/${file.filename}` });
  });

  // ==================== FILE UPLOAD (SAFE CONFINED) ====================
  app.post(
    "/api/uploads",
    requireAuth,
    (req: AuthenticatedRequest, res, next) => {
      if (req.user!.role === "client") {
        return res.status(403).json({ error: "Klien hanya memiliki akses baca." });
      }
      next();
    },
    upload.array("photos", 4),
    (req, res) => {
      const files = (req.files as Express.Multer.File[]) || [];
      const urls = files.map((f) => {
        const resolved = path.resolve(UPLOAD_DIR, f.filename);
        if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
          throw new Error("Invalid file path");
        }
        return `/uploads/${f.filename}`;
      });
      res.status(201).json({ urls });
    },
  );

  // ==================== DASHBOARD OVERVIEW ====================
  app.get("/api/dashboard/overview", requireAuth, requirePermission("dashboard.view"), (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const siteFilter = siteId ? "AND site_id = ?" : "";
    const args = siteId ? [companyId, siteId] : [companyId];

    const guardCount = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM users WHERE company_id = COALESCE(?, company_id) ${siteId ? "AND site_id = ?" : ""} AND role IN ('guard','supervisor') AND approval_status = 'approved'`,
        )
        .get(...args) as { c: number }
    ).c;

    const onlineGuards = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM guard_positions WHERE company_id = COALESCE(?, company_id) ${siteFilter} AND is_online = 1`,
        )
        .get(...args) as { c: number }
    ).c;

    const attendanceStats = db
      .prepare(
        `SELECT status, COUNT(*) as count FROM attendance_logs WHERE company_id = COALESCE(?, company_id) ${siteFilter} ${req.query.scope === "today" ? "AND attendance_date = ?" : ""} GROUP BY status`,
      )
      .all(
        ...(req.query.scope === "today"
          ? [...args, tanggalDiZona("Asia/Jakarta")]
          : args),
      ) as Array<{ status: string; count: number }>;

    const patrolTotal = (
      db
        .prepare(`SELECT COUNT(*) as c FROM patrol_logs WHERE company_id = COALESCE(?, company_id) ${siteFilter}`)
        .get(...args) as { c: number }
    ).c;
    const patrolOnTime = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM patrol_logs WHERE company_id = COALESCE(?, company_id) ${siteFilter} AND status = 'on_time'`,
        )
        .get(...args) as { c: number }
    ).c;

    const openIncidents = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM incidents WHERE company_id = COALESCE(?, company_id) ${siteFilter} AND status IN ('dilaporkan','diproses')`,
        )
        .get(...args) as { c: number }
    ).c;

    const activeSos = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM sos_alerts WHERE company_id = COALESCE(?, company_id) ${siteFilter} AND status != 'resolved'`,
        )
        .get(...args) as { c: number }
    ).c;

    const kasbonPending = (
      db
        .prepare(
          `SELECT COALESCE(SUM(remaining_balance), 0) as total FROM cash_advances WHERE company_id = COALESCE(?, company_id) AND status IN ('pending','supervisor_approved','approved')`,
        )
        .get(companyId) as { total: number }
    ).total;

    const incidentsByCategory = db
      .prepare(
        `SELECT category, COUNT(*) as count FROM incidents WHERE company_id = COALESCE(?, company_id) ${siteFilter} GROUP BY category`,
      )
      .all(...args) as Array<{ category: string; count: number }>;

    const recentAudit = db
      .prepare(
        `SELECT id, actor_name, action, entity_type, details, created_at
         FROM audit_logs WHERE company_id = COALESCE(?, company_id) ORDER BY id DESC LIMIT 6`,
      )
      .all(companyId);

    // Tren 7 hari terakhir dari data asli (tanggal menurut WIB). Kolom
    // scanned_at/occurred_at disimpan UTC, jadi digeser +7 jam sebelum date().
    const stmtHadir = db.prepare(
      `SELECT COUNT(DISTINCT user_id) as c FROM attendance_logs
        WHERE company_id = COALESCE(?, company_id) ${siteFilter}
          AND attendance_date = ? AND status IN ('hadir','terlambat','lembur')`,
    );
    const stmtJadwal = db.prepare(
      `SELECT COUNT(DISTINCT sr.user_id) as c FROM shift_rosters sr
         JOIN users u ON u.id = sr.user_id
        WHERE sr.company_id = COALESCE(?, sr.company_id) ${siteId ? "AND sr.site_id = ?" : ""}
          AND sr.roster_date = ? AND u.role IN ('guard','supervisor') AND u.approval_status = 'approved'`,
    );
    const stmtPatroli = db.prepare(
      `SELECT COUNT(*) as total, COALESCE(SUM(CASE WHEN status = 'on_time' THEN 1 ELSE 0 END), 0) as tepat
         FROM patrol_logs
        WHERE company_id = COALESCE(?, company_id) ${siteFilter}
          AND date(scanned_at, '+7 hours') = ?`,
    );
    const stmtInsiden = db.prepare(
      `SELECT COUNT(*) as c FROM incidents
        WHERE company_id = COALESCE(?, company_id) ${siteFilter}
          AND date(occurred_at, '+7 hours') = ?`,
    );
    const weeklyTrend = Array.from({ length: 7 }, (_, idx) => {
      const tanggal = tanggalDiZona("Asia/Jakarta", idx - 6);
      const hadir = (stmtHadir.get(...args, tanggal) as { c: number }).c;
      const dijadwalkan = (stmtJadwal.get(...args, tanggal) as { c: number }).c;
      const penyebut = dijadwalkan > 0 ? dijadwalkan : guardCount;
      const patroli = stmtPatroli.get(...args, tanggal) as { total: number; tepat: number };
      const insiden = (stmtInsiden.get(...args, tanggal) as { c: number }).c;
      return {
        day: HARI_SINGKAT[new Date(`${tanggal}T12:00:00Z`).getUTCDay()],
        date: tanggal,
        kepatuhan: patroli.total > 0 ? Math.round((patroli.tepat / patroli.total) * 100) : 0,
        kehadiran: penyebut > 0 ? Math.round(Math.min(100, (hadir / penyebut) * 100)) : 0,
        insiden,
        patroli: patroli.total,
        hadir,
      };
    });

    res.json({
      kpis: {
        guardCount,
        onlineGuards,
        patrolCompliancePct:
          patrolTotal > 0 ? Math.round((patrolOnTime / patrolTotal) * 100) : 100,
        patrolTotal,
        openIncidents,
        activeSos,
        kasbonTotal: kasbonPending,
      },
      attendanceStats,
      incidentsByCategory,
      weeklyTrend,
      recentAudit,
    });
  });

  // ==================== DISTRIBUTION (DONUT CHART) ====================
  // Cache in-memory 60 detik per kombinasi filter (setara Redis 60 detik pada
  // spesifikasi Laravel — project ini tidak memakai Redis).
  const distributionCache = new Map<string, { at: number; body: unknown }>();
  function cachedDistribution(key: string, compute: () => unknown): unknown {
    const hit = distributionCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.body;
    const body = compute();
    if (distributionCache.size >= 500) distributionCache.clear();
    distributionCache.set(key, { at: Date.now(), body });
    return body;
  }

  function isoDaysAgo(days: number): string {
    const date = new Date();
    date.setDate(date.getDate() - days);
    return date.toISOString().slice(0, 10);
  }

  function readDateFilter(value: unknown, fallback: string): string {
    const raw = String(value ?? "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : fallback;
  }

  // Batasi site sesuai hak akses role: guard, supervisor, dan klien hanya
  // boleh melihat site miliknya sendiri; admin/super_admin bebas memilih.
  function resolveSiteScope(req: AuthenticatedRequest, companyId: number): number | null {
    const user = req.user!;
    if (
      user.site_id &&
      (user.role === "guard" || user.role === "supervisor" || user.role === "client")
    ) {
      return user.site_id;
    }
    const q = Number(req.query.site_id || req.query.siteId);
    return Number.isInteger(q) && q > 0 ? q : null;
  }

  const ATTENDANCE_STATUS_ORDER = ["hadir", "terlambat", "izin", "sakit", "alpa", "lembur"];
  const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
    hadir: "Hadir",
    terlambat: "Terlambat",
    izin: "Izin",
    sakit: "Sakit",
    alpa: "Alpa",
    lembur: "Lembur",
  };

  // "selesai" dan "ditutup" digabung menjadi "selesai_ditutup" (Selesai/Ditutup)
  const INCIDENT_STATUS_ORDER = ["dilaporkan", "diproses", "selesai_ditutup"];
  const INCIDENT_STATUS_LABELS: Record<string, string> = {
    dilaporkan: "Dilaporkan",
    diproses: "Diproses",
    selesai_ditutup: "Selesai/Ditutup",
  };

  const INCIDENT_SEVERITY_ORDER = ["low", "medium", "high", "critical"];
  const INCIDENT_SEVERITY_LABELS: Record<string, string> = {
    low: "Rendah",
    medium: "Sedang",
    high: "Tinggi",
    critical: "Kritis",
  };

  // GET /api/dashboard/attendance-distribution?from=&to=&site_id=&user_id=
  app.get("/api/dashboard/attendance-distribution", requireAuth, requirePermission("dashboard.view", "reports.view"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = resolveSiteScope(req, companyId);
    const from = readDateFilter(req.query.from, isoDaysAgo(29));
    const to = readDateFilter(req.query.to, isoDaysAgo(0));
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAllAttendance =
      permissions["attendance.view_all"] === true || permissions["attendance.approve"] === true;
    const userId = canViewAllAttendance ? Number(req.query.user_id) || null : req.user!.id;

    if (from > to) {
      return res.status(400).json({ error: "Rentang periode tidak valid (from > to)." });
    }

    const cacheKey = `att:${companyId}:${siteId ?? "all"}:${from}:${to}:${userId ?? "all"}`;
    const body = cachedDistribution(cacheKey, () => {
      const args: Array<number | string> = [companyId, from, to];
      let where = "company_id = ? AND attendance_date >= ? AND attendance_date <= ?";
      if (siteId) {
        where += " AND site_id = ?";
        args.push(siteId);
      }
      if (userId) {
        where += " AND user_id = ?";
        args.push(userId);
      }

      const rows = db
        .prepare(
          `SELECT status, COUNT(*) as value FROM attendance_logs
           WHERE ${where} GROUP BY status`,
        )
        .all(...args) as Array<{ status: string; value: number }>;

      const valueByKey = new Map(rows.map((row) => [row.status, row.value]));
      const items = ATTENDANCE_STATUS_ORDER.map((key) => ({
        key,
        label: ATTENDANCE_STATUS_LABELS[key],
        value: valueByKey.get(key) ?? 0,
      }));

      return {
        data: {
          total: items.reduce((sum, item) => sum + item.value, 0),
          items,
        },
      };
    });

    res.json(body);
  });

  // GET /api/dashboard/incident-distribution?from=&to=&site_id=&group_by=status|severity
  app.get("/api/dashboard/incident-distribution", requireAuth, requirePermission("dashboard.view", "reports.view"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = resolveSiteScope(req, companyId);
    const from = readDateFilter(req.query.from, isoDaysAgo(29));
    const to = readDateFilter(req.query.to, isoDaysAgo(0));
    const groupBy = req.query.group_by === "severity" ? "severity" : "status";
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAllIncidents =
      permissions["incidents.view_all"] === true || permissions["incidents.manage"] === true;

    if (from > to) {
      return res.status(400).json({ error: "Rentang periode tidak valid (from > to)." });
    }

    const cacheKey = `inc:${companyId}:${siteId ?? "all"}:${from}:${to}:${groupBy}:${
      canViewAllIncidents ? "all" : req.user!.id
    }`;
    const body = cachedDistribution(cacheKey, () => {
      const args: Array<number | string> = [companyId, from, to];
      let where = "company_id = ? AND date(occurred_at) >= ? AND date(occurred_at) <= ?";
      if (siteId) {
        where += " AND site_id = ?";
        args.push(siteId);
      }
      if (!canViewAllIncidents) {
        where += " AND reporter_id = ?";
        args.push(req.user!.id);
      }

      const selectKey =
        groupBy === "severity"
          ? "severity as key"
          : `CASE WHEN status IN ('selesai','ditutup') THEN 'selesai_ditutup' ELSE status END as key`;

      const rows = db
        .prepare(`SELECT ${selectKey}, COUNT(*) as value FROM incidents WHERE ${where} GROUP BY key`)
        .all(...args) as Array<{ key: string; value: number }>;

      const valueByKey = new Map(rows.map((row) => [row.key, row.value]));
      const order = groupBy === "severity" ? INCIDENT_SEVERITY_ORDER : INCIDENT_STATUS_ORDER;
      const labels =
        groupBy === "severity" ? INCIDENT_SEVERITY_LABELS : INCIDENT_STATUS_LABELS;
      const items = order.map((key) => ({
        key,
        label: labels[key],
        value: valueByKey.get(key) ?? 0,
      }));

      return {
        data: {
          total: items.reduce((sum, item) => sum + item.value, 0),
          items,
        },
      };
    });

    res.json(body);
  });

  // ==================== LIVE MONITORING & SOS ====================
  app.get("/api/monitoring/live", requireAuth, requirePermission("monitoring.view", "sos.respond"), (req: AuthenticatedRequest, res) => {
    // Super admin boleh melihat peta SEMUA PT sekaligus (companyId=semua).
    // Peran lain tetap terkunci ke PT-nya sendiri lewat resolveCompanyScope.
    const semuaPt = lintasPt(req.user!.role) && req.query.companyId === "semua";
    const companyId = semuaPt ? null : resolveCompanyScope(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const siteFilter = siteId ? "AND gp.site_id = ?" : "";
    // Tiap kueri memakai pola "(? IS NULL OR x.company_id = ?)", jadi id PT dikirim dua kali.
    const args = siteId ? [companyId, companyId, siteId] : [companyId, companyId];

    const guards = db
      .prepare(
        `SELECT gp.*, gp.battery_level_reported as battery_level,
          u.full_name, u.role, u.phone, s.name as site_name, s.timezone
         FROM guard_positions gp
         JOIN users u ON u.id = gp.user_id
         JOIN sites s ON s.id = gp.site_id
         WHERE (? IS NULL OR gp.company_id = ?) ${siteFilter}`,
      )
      .all(...args);

    const checkpoints = db
      .prepare(
        `SELECT * FROM checkpoints WHERE (? IS NULL OR company_id = ?) ${siteId ? "AND site_id = ?" : ""} AND location_source = 'device_gps' AND is_active = 1 ORDER BY sequence_order ASC`,
      )
      .all(...args);

    const sites = db
      .prepare(
        `SELECT * FROM sites WHERE (? IS NULL OR company_id = ?) ${siteId ? "AND id = ?" : ""} AND is_active = 1 AND location_source = 'device_gps'`,
      )
      .all(...args);

    const incidents = db
      .prepare(
        `SELECT i.id, i.title, i.severity, i.status, i.lat, i.lng, i.occurred_at, u.full_name as reporter_name
         FROM incidents i JOIN users u ON u.id = i.reporter_id
         WHERE (? IS NULL OR i.company_id = ?) ${siteId ? "AND i.site_id = ?" : ""} AND i.lat IS NOT NULL`,
      )
      .all(...args);

    const sosAlerts = db
      .prepare(
        `SELECT sa.*, u.full_name as guard_name, u.phone as guard_phone, s.name as site_name
         FROM sos_alerts sa
         JOIN users u ON u.id = sa.user_id
         JOIN sites s ON s.id = sa.site_id
         WHERE (? IS NULL OR sa.company_id = ?) ${siteId ? "AND sa.site_id = ?" : ""}
         ORDER BY sa.id DESC LIMIT 20`,
      )
      .all(...args);

    const patrolPlayback = db
      .prepare(
        `SELECT pl.id, pl.lat, pl.lng, pl.scanned_at, pl.status, c.name as checkpoint_name, u.full_name as guard_name
         FROM patrol_logs pl
         JOIN checkpoints c ON c.id = pl.checkpoint_id
         JOIN users u ON u.id = pl.user_id
         WHERE (? IS NULL OR pl.company_id = ?) ${siteId ? "AND pl.site_id = ?" : ""}
         ORDER BY pl.scanned_at ASC LIMIT 50`,
      )
      .all(...args);

    res.json({ guards, checkpoints, sites, incidents, sosAlerts, patrolPlayback });
  });

  /**
   * Aktivitas Tim: semua petugas & kepala regu aktif di perusahaan, posisi GPS
   * terakhir, status absensi hari ini, dan jarak dari posisi peminta (bila
   * klien mengirim ?lat=&lng=).
   */
  app.get("/api/team/active", requireAuth, requirePermission("monitoring.view"), (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const viewerLat = Number(req.query.lat);
    const viewerLng = Number(req.query.lng);
    const hasViewer =
      req.query.lat !== undefined &&
      req.query.lng !== undefined &&
      Number.isFinite(viewerLat) &&
      Number.isFinite(viewerLng) &&
      Math.abs(viewerLat) <= 90 &&
      Math.abs(viewerLng) <= 180;

    const today = jakartaDateIso();
    const yesterday = jakartaDateIso(-1);
    const rows = db
      .prepare(
        `SELECT u.id, u.full_name, u.role, u.site_id AS home_site_id,
                COALESCE(ps.name, hs.name) AS site_name,
                gp.lat, gp.lng, gp.accuracy_m, gp.is_online, gp.last_activity,
                gp.battery_level_reported AS battery_level,
                COALESCE(gp.captured_at, gp.updated_at) AS last_seen,
                (SELECT al.check_in_at FROM attendance_logs al
                  WHERE al.user_id = u.id AND al.company_id = u.company_id
                    AND al.attendance_date IN (?, ?)
                    AND al.check_in_at IS NOT NULL AND al.check_out_at IS NULL
                  ORDER BY al.id DESC LIMIT 1) AS active_check_in
           FROM users u
           LEFT JOIN guard_positions gp ON gp.user_id = u.id AND gp.company_id = u.company_id
           LEFT JOIN sites ps ON ps.id = gp.site_id
           LEFT JOIN sites hs ON hs.id = u.site_id
          WHERE u.company_id = COALESCE(?, u.company_id)
            AND u.role IN ('guard', 'supervisor')
            AND u.is_active = 1
            AND u.approval_status = 'approved'
            ${siteId ? "AND COALESCE(gp.site_id, u.site_id) = ?" : ""}
          ORDER BY u.full_name ASC`,
      )
      .all(...(siteId ? [today, yesterday, companyId, siteId] : [today, yesterday, companyId])) as Array<{
        id: number;
        full_name: string;
        role: string;
        site_name: string | null;
        lat: number | null;
        lng: number | null;
        accuracy_m: number | null;
        is_online: number | null;
        last_activity: string | null;
        battery_level: number | null;
        last_seen: string | null;
        active_check_in: string | null;
      }>;

    // Waktu server tersimpan sebagai "YYYY-MM-DD HH:MM:SS" (UTC) atau ISO.
    const toMs = (value: string | null): number | null => {
      if (!value) return null;
      const text = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
      const ms = new Date(text).getTime();
      return Number.isFinite(ms) ? ms : null;
    };
    const now = Date.now();

    const members = rows.map((row) => {
      const seenMs = toMs(row.last_seen);
      const ageMin = seenMs != null ? (now - seenMs) / 60000 : null;
      const onDuty = Boolean(row.active_check_in);
      // Online: sedang bertugas dan lokasi terkirim ≤5 menit terakhir.
      // Away: bertugas tetapi lokasi terakhir 5–30 menit lalu.
      const status: "online" | "away" | "offline" =
        onDuty && row.is_online && ageMin != null && ageMin <= 5
          ? "online"
          : onDuty && ageMin != null && ageMin <= 30
            ? "away"
            : "offline";
      const hasPosition = row.lat != null && row.lng != null;
      return {
        id: row.id,
        name: row.full_name,
        role: getRoleDisplayName(companyId ?? req.user!.company_id, row.role),
        site: row.site_name || "-",
        status,
        on_duty: onDuty,
        last_seen: seenMs != null ? new Date(seenMs).toISOString() : null,
        last_activity: row.last_activity,
        latitude: hasPosition ? row.lat : null,
        longitude: hasPosition ? row.lng : null,
        accuracy_m: row.accuracy_m,
        battery_level: row.battery_level,
        distance_m:
          hasViewer && hasPosition
            ? haversineMeters(viewerLat, viewerLng, Number(row.lat), Number(row.lng))
            : null,
      };
    });

    const rank = { online: 0, away: 1, offline: 2 } as const;
    members.sort(
      (a, b) =>
        rank[a.status] - rank[b.status] ||
        (a.distance_m ?? Number.MAX_SAFE_INTEGER) - (b.distance_m ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name, "id"),
    );

    res.json({ members, viewerLocated: hasViewer });
  });

  app.get("/api/sos/alerts", requireAuth, requirePermission("monitoring.view", "sos.respond", "sos.trigger"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const { q, status, from, to, page = "1", page_size = "10", site_id } = req.query;
    
    const pageNum = Math.max(1, Number(page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(page_size) || 10));
    const offset = (pageNum - 1) * pageSize;

    const modePenerima = String(req.query.penerima || "") === "1";
    // Mode penerima: penyaringan utama adalah sos_recipients milik pengguna ini,
    // jadi site bawaan akun tidak dipakai (SOS site lain yang memang dikirim
    // ke pengguna ini tetap harus berbunyi).
    let siteIdNum = site_id ? Number(site_id) : modePenerima ? null : (req.user!.site_id || null);
    if (req.user!.role === "client" && req.user!.site_id) {
      siteIdNum = req.user!.site_id;
    }

    // Super Admin menerima SOS dari semua PT: di mode penerima tanpa PT
    // pilihan, jangan kunci ke PT akunnya sendiri.
    const lintasPt = modePenerima && req.user!.role === "super_admin" && !req.query.companyId;
    const conditions: string[] = lintasPt ? ["1 = 1"] : ["sa.company_id = ?"];
    const params: any[] = lintasPt ? [] : [companyId];

    if (siteIdNum) {
      conditions.push("sa.site_id = ?");
      params.push(siteIdNum);
    }

    // ?penerima=1: hanya SOS yang memang dikirim ke pengguna ini (alarm di HP
    // saat aplikasi dibuka tidak boleh berbunyi untuk SOS site lain).
    if (modePenerima) {
      conditions.push("EXISTS (SELECT 1 FROM sos_recipients rr WHERE rr.sos_id = sa.id AND rr.user_id = ?)");
      params.push(req.user!.id);
    }

    if (status && status !== "all" && status !== "") {
      if (status === "escalated") {
        conditions.push("sa.status = 'active' AND sa.escalation_level > 1");
      } else {
        conditions.push("sa.status = ?");
        params.push(status);
      }
    }

    // Tanggal dari UI adalah tanggal WIB (YYYY-MM-DD); created_at tersimpan UTC.
    const toUtcSql = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
    if (from) {
      const start = new Date(`${String(from)}T00:00:00+07:00`);
      if (!Number.isNaN(start.getTime())) {
        conditions.push("sa.created_at >= ?");
        params.push(toUtcSql(start));
      }
    }

    if (to) {
      const end = new Date(`${String(to)}T23:59:59+07:00`);
      if (!Number.isNaN(end.getTime())) {
        conditions.push("sa.created_at <= ?");
        params.push(toUtcSql(end));
      }
    }

    if (q) {
      const searchTerm = `%${String(q).trim()}%`;
      conditions.push("(sa.ticket_no LIKE ? OR u.full_name LIKE ? OR s.name LIKE ? OR sa.resolution_note LIKE ? OR sa.note LIKE ?)");
      params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
    }

    const whereClause = conditions.join(" AND ");

    const countSql = `
      SELECT COUNT(*) as total
      FROM sos_alerts sa
      JOIN users u ON u.id = sa.user_id
      JOIN sites s ON s.id = sa.site_id
      WHERE ${whereClause}
    `;
    const countResult = db.prepare(countSql).get(...params) as { total: number };
    const total = countResult?.total || 0;

    const dataSql = `
      SELECT sa.*, u.full_name as guard_name, u.phone as guard_phone, s.name as site_name,
        (SELECT COUNT(*) FROM sos_recipients r WHERE r.sos_id = sa.id) as recipient_count,
        (SELECT COUNT(*) FROM sos_responders r WHERE r.sos_id = sa.id AND r.action IN ('menuju','selesai')) as responder_count,
        (SELECT MIN(response_seconds) FROM sos_responders r WHERE r.sos_id = sa.id AND r.action IN ('menuju','melihat','selesai')) as first_response_seconds,
        CASE WHEN sa.resolved_at IS NOT NULL THEN CAST((julianday(sa.resolved_at) - julianday(sa.created_at)) * 86400 AS INTEGER) ELSE NULL END as resolution_seconds
      FROM sos_alerts sa
      JOIN users u ON u.id = sa.user_id
      JOIN sites s ON s.id = sa.site_id
      WHERE ${whereClause}
      ORDER BY CASE WHEN sa.status != 'resolved' THEN 0 ELSE 1 END ASC, sa.id DESC
      LIMIT ? OFFSET ?
    `;
    const items = db.prepare(dataSql).all(...params, pageSize, offset);

    res.json({
      items,
      total,
      page: pageNum,
      page_size: pageSize,
      total_pages: Math.ceil(total / pageSize) || 1,
    });
  });

  app.get("/api/sos/metrics", requireAuth, requirePermission("monitoring.view", "sos.respond"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    let siteIdNum = req.query.site_id ? Number(req.query.site_id) : (req.user!.site_id || null);
    if (req.user!.role === "client" && req.user!.site_id) siteIdNum = req.user!.site_id;
    const conditions = ["company_id = ?"];
    const params: any[] = [companyId];
    if (siteIdNum) { conditions.push("site_id = ?"); params.push(siteIdNum); }
    const where = conditions.join(" AND ");
    const summary = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status != 'resolved' THEN 1 ELSE 0 END) as active_count,
        SUM(CASE WHEN closure_status = 'false_alarm' THEN 1 ELSE 0 END) as false_alarm_count,
        AVG(CASE WHEN first_response_at IS NOT NULL THEN (julianday(first_response_at) - julianday(created_at)) * 86400 END) as avg_first_response_seconds,
        AVG(CASE WHEN resolved_at IS NOT NULL THEN (julianday(resolved_at) - julianday(created_at)) * 86400 END) as avg_resolution_seconds
      FROM sos_alerts WHERE ${where}`).get(...params) as any;
    const falseAlarmsByGuard = db.prepare(`
      SELECT sa.user_id, u.full_name as guard_name, COUNT(*) as false_alarm_count
      FROM sos_alerts sa JOIN users u ON u.id = sa.user_id
      WHERE ${where.replace(/company_id/g, 'sa.company_id').replace(/site_id/g, 'sa.site_id')} AND sa.closure_status = 'false_alarm'
      GROUP BY sa.user_id, u.full_name ORDER BY false_alarm_count DESC LIMIT 10`).all(...params) as any[];
    res.json({ ...summary, false_alarms_by_guard: falseAlarmsByGuard });
  });

  app.post("/api/monitoring/position", requireAuth, requirePermission("attendance.self"), (req: AuthenticatedRequest, res) => {
    const location = readDeviceLocation(req.body);
    if (!location) {
      return res.status(400).json({ error: "Koordinat GPS perangkat wajib dikirim." });
    }
    const { siteId, batteryLevel, lastActivity } = req.body || {};
    const targetUserId = req.user!.id;
    const companyId = resolveCompanyScope(req);
    // Tracking hanya boleh berjalan selama sesi absensi aktif. Ini mencegah
    // posisi lama tetap dikirim setelah pengguna absen pulang.
    const activeSession = db
      .prepare(
        `SELECT 1 FROM attendance_logs
          WHERE company_id = ? AND user_id = ? AND attendance_date IN (?, ?)
            AND check_in_at IS NOT NULL AND check_out_at IS NULL
          ORDER BY id DESC LIMIT 1`,
      )
      .get(companyId, targetUserId, jakartaDateIso(), jakartaDateIso(-1));
    if (!activeSession) {
      return res.status(409).json({
        error: "Tracking lokasi hanya aktif setelah absen masuk dan berhenti saat absen pulang.",
      });
    }
    const reportedBattery =
      batteryLevel === null || batteryLevel === undefined || batteryLevel === ""
        ? null
        : Number(batteryLevel);
    const battery = Number.isFinite(reportedBattery as number)
      ? Math.max(0, Math.min(100, Math.round(reportedBattery as number)))
      : null;

    db.prepare(
      `INSERT INTO guard_positions
        (user_id, company_id, site_id, lat, lng, battery_level, battery_level_reported, accuracy_m, location_source, captured_at, is_online, last_activity, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, 'device_gps', ?, 1, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         site_id = excluded.site_id,
         lat = excluded.lat,
         lng = excluded.lng,
         battery_level_reported = excluded.battery_level_reported,
         accuracy_m = excluded.accuracy_m,
         location_source = 'device_gps',
         captured_at = excluded.captured_at,
         is_online = 1,
         last_activity = excluded.last_activity,
         updated_at = datetime('now')`,
    ).run(
      targetUserId,
      companyId,
      Number(siteId) || req.user!.site_id || 1,
      location.lat,
      location.lng,
      battery,
      location.accuracyM,
      new Date().toISOString(),
      String(lastActivity || "Lokasi perangkat diperbarui"),
    );

    broadcastToCompany(companyId, "location:updated", {
      userId: targetUserId,
      lat: location.lat,
      lng: location.lng,
      accuracyM: location.accuracyM,
      batteryLevel: battery,
    });
    res.json({ ok: true, location });
  });

  app.delete("/api/monitoring/position", requireAuth, requirePermission("attendance.self"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    db.prepare(
      `DELETE FROM guard_positions WHERE user_id = ? AND company_id = ?`,
    ).run(req.user!.id, companyId);
    broadcastToCompany(companyId, "location:removed", { userId: req.user!.id });
    res.json({ ok: true });
  });

  // ==================== CHECKPOINT (Modul 8) ====================

  /** Format barcode yang didukung pemindai. Dipakai juga untuk validasi. */
  const FORMAT_BARCODE = ["qr_code", "code_128", "code_39", "ean_13", "ean_8", "itf", "codabar"] as const;
  const KAMERA_SAH = ["belakang", "depan"] as const;

  /**
   * Pengaturan checkpoint yang berlaku untuk satu lokasi.
   *
   * Semua nilai dibaca dari katalog pengaturan (lokasi -> PT -> global ->
   * default pabrik), tidak ada yang ditulis langsung di kode. Itu syarat A2:
   * Super Admin harus bisa mengubah radius, jeda, dan kewajiban foto tanpa
   * menyentuh kode atau me-restart server.
   */
  function checkpointSetting(companyId: number, siteId: number | null) {
    const sid = siteId && siteId > 0 ? siteId : 0;
    /*
      Pembaca angka. Mengembalikan fallback HANYA bila nilainya benar-benar
      tidak ada atau bukan angka — BUKAN bila nilainya 0.

      Ini penting: untuk "jeda scan ulang", 0 berarti "dimatikan admin" dan itu
      nilai yang sah. Memakai `Number(x) || fallback` membuat 0 berubah
      menjadi 300 detik, sehingga mematikan fitur justru menyalakannya.
    */
    const n = (key: string, fallback: number) => {
      try {
        const nilai = Number(settings.num(key, companyId, sid));
        return Number.isFinite(nilai) ? nilai : fallback;
      } catch {
        return fallback;
      }
    };
    const b = (key: string, fallback: boolean) => {
      try { return Boolean(settings.bool(key, companyId, sid)); } catch { return fallback; }
    };
    const t = (key: string, fallback: string) => {
      try { return String(settings.str(key, companyId, sid) || fallback); } catch { return fallback; }
    };

    /*
      Kamera default: nilai di luar daftar (mis. salah ketik "blkg") diperlakukan
      sebagai "belakang", bukan membuat layar scan gagal terbuka. Kamera
      belakang adalah pilihan yang benar untuk memindai QR di dinding.
    */
    const kameraMentah = t("checkpoint.kamera_default", "belakang").toLowerCase().trim();
    const kameraDefault = (KAMERA_SAH as readonly string[]).includes(kameraMentah)
      ? kameraMentah
      : "belakang";

    /*
      Format barcode disimpan sebagai JSON. Bila isinya rusak atau kosong,
      kembali ke QR saja — lebih baik memindai sedikit format yang pasti
      daripada layar scan yang tidak mengenali apa pun.
    */
    let format: string[] = ["qr_code"];
    try {
      const mentah = settings.str("checkpoint.format_barcode", companyId, sid);
      const urai = JSON.parse(String(mentah || "[]"));
      if (Array.isArray(urai)) {
        const bersih = urai
          .map((x) => String(x).toLowerCase().trim())
          .filter((x) => (FORMAT_BARCODE as readonly string[]).includes(x));
        if (bersih.length) format = Array.from(new Set(bersih));
      }
    } catch {
      /* biarkan default qr_code */
    }

    return {
      kameraDefault,
      izinkanGantiKamera: b("checkpoint.izinkan_ganti_kamera", true),
      formatBarcode: format,
      radiusMeter: Math.max(5, Math.min(1000, Math.round(n("checkpoint.radius_meter", 35)))),
      // 0 = dimatikan admin; sengaja TIDAK dipaksa ke nilai default.
      jedaScanUlangDetik: Math.max(0, Math.min(7200, Math.round(n("checkpoint.jeda_scan_ulang_detik", 300)))),
      wajibSelfie: b("checkpoint.wajib_selfie", false),
      wajibFotoArea: b("checkpoint.wajib_foto_area", false),
      wajibCatatan: b("checkpoint.wajib_catatan", false),
      izinkanOffline: b("checkpoint.izinkan_offline", true),
    };
  }

  /**
   * Radius yang dipakai untuk satu checkpoint.
   *
   * Urutannya penting dan disengaja: radius per checkpoint (kolom radius_m)
   * MENANG atas pengaturan lokasi. Alasannya nyata — satu pos bisa berada di
   * basement parkir dengan GPS buruk sehingga butuh radius lebih longgar
   * daripada pos lain di lokasi yang sama. Radius dari pengaturan dipakai bila
   * checkpoint belum punya nilai sendiri.
   */
  function radiusCheckpoint(cp: { radius_m?: number | null }, companyId: number, siteId: number | null): number {
    const milikSendiri = Number(cp.radius_m);
    if (Number.isFinite(milikSendiri) && milikSendiri > 0) return milikSendiri;
    return checkpointSetting(companyId, siteId).radiusMeter;
  }

  /**
   * Pengaturan checkpoint untuk aplikasi HP.
   *
   * Dibuat terpisah dari /api/settings/values (yang butuh izin settings.view
   * dan hanya untuk panel admin) karena petugas WAJIB bisa membacanya tanpa
   * izin admin — tanpa ini layar scan tidak tahu kamera mana yang dipakai.
   */
  app.get("/api/checkpoints/config", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : (req.user!.site_id || null);
    res.json({
      ...checkpointSetting(companyId, siteId),
      siteId: siteId ?? null,
      formatTersedia: FORMAT_BARCODE,
      kameraTersedia: KAMERA_SAH,
      /* Waktu server dikirim agar aplikasi tidak memakai jam HP. */
      jamServer: new Date().toISOString(),
      catatanPlatform: {
        android:
          "APK memakai kamera lewat WebView. Daftar kamera bisa berbeda tiap HP; bila kamera depan tidak ada, aplikasi tetap memakai kamera belakang.",
        web:
          "Browser hanya mengizinkan kamera pada HTTPS atau localhost. Beberapa browser desktop tidak punya kamera belakang.",
      },
    });
  });

  // ==================== SOS (Modul 6) ====================
  const SOS_EMERGENCY_TYPES = [
    "Darurat Umum",
    "Pencurian / Penyusupan",
    "Kebakaran",
    "Kecelakaan / Medis",
    "Perkelahian / Ancaman",
    "Lainnya",
  ] as const;

  function sosSetting(companyId: number, siteId: number | null) {
    const sid = siteId && siteId > 0 ? siteId : 0;
    const n = (key: string, fallback: number) => {
      try { return Number(settings.num(key, companyId, sid)); } catch { return fallback; }
    };
    const b = (key: string, fallback: boolean) => {
      try { return Boolean(settings.bool(key, companyId, sid)); } catch { return fallback; }
    };
    return {
      holdSeconds: Math.max(1, Math.min(10, Math.round(n("sos.durasi_tahan_detik", 3) || 3))),
      escalationSeconds: Math.max(10, Math.min(900, Math.round(n("sos.jeda_eskalasi_detik", 60) || 60))),
      includeOtherLocationsNow: b("sos.sertakan_lokasi_lain_langsung", false),
      includeCommander: b("sos.sertakan_komandan", true),
      includeAdmin: b("sos.sertakan_admin_pt", true),
      includeSuperAdmin: b("sos.sertakan_super_admin", true),
      perSite: b("sos.lingkup_per_site", true),
      allowSilent: b("sos.mode_diam", true),
      allowAudio: b("sos.rekam_audio", false),
      allowPhoto: b("sos.foto_otomatis", false),
      gpsIntervalSeconds: Math.max(5, Math.min(120, Math.round(n("sos.interval_gps_detik", 15) || 15))),
    };
  }

  function sosResponseSeconds(createdAt: string | null | undefined): number | null {
    if (!createdAt) return null;
    const ms = Date.parse(String(createdAt).replace(" ", "T") + "Z");
    if (Number.isNaN(ms)) return null;
    return Math.max(0, Math.round((Date.now() - ms) / 1000));
  }

  function broadcastToUsers(userIds: number[], event: string, payload: unknown) {
    const uniq = Array.from(new Set(userIds.filter((id) => Number.isFinite(id) && id > 0)));
    if (uniq.length === 0) return;
    const set = new Set(uniq);
    const message = JSON.stringify({ event, payload, timestamp: new Date().toISOString() });
    for (const client of wsClients) {
      if (client.ws.readyState === WebSocket.OPEN && set.has(client.userId)) client.ws.send(message);
    }
  }

  /*
    PT pemilik tiket SOS untuk rute /api/sos/:id/*. Super Admin menerima SOS
    dari SEMUA PT, jadi tiket harus dicari di PT tiket itu sendiri — memakai PT
    akun Super Admin membuat SOS PT lain dijawab 404 saat ditekan "Tangani".
    Peran lain tetap terkunci di PT-nya sendiri (isolasi multi-PT).
  */
  function ptTiketSos(req: AuthenticatedRequest, sosId: number): number {
    if (req.user!.role === "super_admin" || (req.user!.role === "pemantau" && req.method === "GET")) {
      const row = db.prepare(`SELECT company_id FROM sos_alerts WHERE id = ?`).get(sosId) as { company_id: number } | undefined;
      if (row) return Number(row.company_id);
    }
    return resolveCompanyScope(req);
  }

  function getSosAlert(companyId: number, sosId: number) {
    return db.prepare(`SELECT sa.*, u.full_name as guard_name, u.phone as guard_phone, s.name as site_name
      FROM sos_alerts sa JOIN users u ON u.id = sa.user_id JOIN sites s ON s.id = sa.site_id WHERE sa.id = ? AND sa.company_id = ?`).get(sosId, companyId) as any;
  }

  function isUserOnDuty(companyId: number, userId: number): boolean {
    const row = db.prepare(`SELECT 1 FROM attendance_logs WHERE company_id = ? AND user_id = ? AND attendance_date IN (?, ?) AND check_in_at IS NOT NULL AND check_out_at IS NULL ORDER BY id DESC LIMIT 1`).get(companyId, userId, jakartaDateIso(), jakartaDateIso(-1));
    return Boolean(row);
  }

  type SosRecipientRow = { user_id: number; user_name: string; user_role: string; site_id: number | null; reason: string; escalation_level: number; };

  function resolveSosRecipients(params: { companyId: number; senderUserId: number; senderSiteId: number; level: 1 | 2; settings: ReturnType<typeof sosSetting>; }): SosRecipientRow[] {
    const { companyId, senderUserId, senderSiteId, level, settings: s } = params;
    const recipients = new Map<number, SosRecipientRow>();
    const add = (row: SosRecipientRow) => { if (row.user_id === senderUserId) return; if (!recipients.has(row.user_id)) recipients.set(row.user_id, row); };
    const activeGuards = db.prepare(`SELECT u.id as user_id, u.full_name as user_name, u.role as user_role, COALESCE(a.site_id, u.site_id) as site_id
      FROM users u
      JOIN (SELECT user_id, MAX(id) as id FROM attendance_logs WHERE company_id = ? AND attendance_date IN (?, ?) AND check_in_at IS NOT NULL AND check_out_at IS NULL GROUP BY user_id) last_a ON last_a.user_id = u.id
      JOIN attendance_logs a ON a.id = last_a.id
      WHERE u.company_id = ? AND u.is_active = 1 AND u.approval_status = 'approved' AND u.role IN ('guard','supervisor')`).all(companyId, jakartaDateIso(), jakartaDateIso(-1), companyId) as Array<{user_id:number;user_name:string;user_role:string;site_id:number|null}>;
    for (const g of activeGuards) {
      const sameSite = Number(g.site_id || 0) === Number(senderSiteId);
      if (sameSite) add({ ...g, site_id: g.site_id ?? null, reason: "bertugas", escalation_level: 1 });
      // Lingkup per site: petugas di site lain TIDAK pernah menerima, juga saat eskalasi.
      else if (level === 2 && !s.perSite) add({ ...g, site_id: g.site_id ?? null, reason: "lokasi_lain", escalation_level: 2 });
    }
    if (s.includeCommander) {
      /*
        Supervisor/komandan: per site = supervisor yang ditugaskan di site
        pengirim, atau yang sedang absen di site itu. Tanpa lingkup per site =
        supervisor PT yang sedang bertugas (perilaku lama).
      */
      const commanders = db.prepare(`SELECT id as user_id, full_name as user_name, role as user_role, site_id FROM users WHERE company_id = ? AND is_active = 1 AND approval_status = 'approved' AND role = 'supervisor'`).all(companyId) as any[];
      const supervisorBertugasDiSite = new Set(activeGuards.filter((g) => g.user_role === "supervisor" && Number(g.site_id || 0) === Number(senderSiteId)).map((g) => g.user_id));
      for (const c of commanders) {
        const ikut = s.perSite
          ? Number(c.site_id || 0) === Number(senderSiteId) || supervisorBertugasDiSite.has(c.user_id)
          : isUserOnDuty(companyId, c.user_id);
        if (ikut) add({ ...c, reason: "komandan", escalation_level: level });
      }
    }
    if (s.includeAdmin) {
      // Admin PT tanpa site (mengurus seluruh PT) selalu ikut; admin yang
      // ditugaskan ke site tertentu hanya menerima SOS dari site-nya.
      const admins = db.prepare(`SELECT id as user_id, full_name as user_name, role as user_role, site_id FROM users WHERE company_id = ? AND is_active = 1 AND approval_status = 'approved' AND role IN ('company_admin','owner')`).all(companyId) as any[];
      for (const a of admins) {
        if (s.perSite && a.site_id && Number(a.site_id) !== Number(senderSiteId)) continue;
        add({ ...a, reason: "admin_pt", escalation_level: level });
      }
    }
    if (s.includeSuperAdmin) {
      const supers = db.prepare(`SELECT id as user_id, full_name as user_name, role as user_role, site_id FROM users WHERE role = 'super_admin' AND is_active = 1`).all() as any[];
      for (const a of supers) add({ ...a, reason: "super_admin", escalation_level: level });
    }
    return Array.from(recipients.values());
  }

  function persistSosRecipients(sosId: number, companyId: number, recipients: SosRecipientRow[]) {
    const insert = db.prepare(`INSERT OR IGNORE INTO sos_recipients (company_id, sos_id, user_id, user_name, user_role, site_id, reason, escalation_level, was_online) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const existing = new Set((db.prepare(`SELECT user_id FROM sos_recipients WHERE sos_id = ?`).all(sosId) as Array<{user_id:number}>).map((r) => r.user_id));
    const onlineUserIds = new Set(Array.from(wsClients).filter((c) => c.ws.readyState === WebSocket.OPEN).map((c) => c.userId));
    for (const r of recipients) { if (existing.has(r.user_id)) continue; insert.run(companyId, sosId, r.user_id, r.user_name, r.user_role, r.site_id ?? null, r.reason, r.escalation_level, onlineUserIds.has(r.user_id) ? 1 : 0); }
    db.prepare(`UPDATE sos_alerts SET recipient_count = (SELECT COUNT(*) FROM sos_recipients WHERE sos_id = ?) WHERE id = ?`).run(sosId, sosId);
  }

  function listSosRecipients(sosId: number) {
    return db.prepare(`SELECT r.user_id as id, r.user_name as name, r.user_role as role, r.site_id, s.name as site_name, r.reason, r.escalation_level, r.was_online, r.notified_at, r.seen_at,
      gp.lat, gp.lng, COALESCE(gp.captured_at, gp.updated_at) as last_seen,
      u.phone,
      (SELECT action FROM sos_responders sr WHERE sr.sos_id = r.sos_id AND sr.user_id = r.user_id ORDER BY sr.id DESC LIMIT 1) as last_action
      FROM sos_recipients r
      LEFT JOIN sites s ON s.id = r.site_id
      LEFT JOIN guard_positions gp ON gp.user_id = r.user_id
      LEFT JOIN users u ON u.id = r.user_id
      WHERE r.sos_id = ? ORDER BY CASE r.reason WHEN 'bertugas' THEN 0 WHEN 'komandan' THEN 1 WHEN 'admin_pt' THEN 2 WHEN 'lokasi_lain' THEN 3 ELSE 4 END, r.user_name ASC`).all(sosId);
  }
  function listSosResponders(sosId: number) {
    return db.prepare(`SELECT sr.*, (SELECT phone FROM users u WHERE u.id = sr.user_id) as phone FROM sos_responders sr WHERE sr.sos_id = ? ORDER BY sr.id ASC`).all(sosId);
  }
  function sosDetailPayload(companyId: number, sosId: number) {
    const sos = getSosAlert(companyId, sosId); if (!sos) return null;
    const recipients = listSosRecipients(sosId);
    const responders = listSosResponders(sosId);
    const trail = db.prepare(`SELECT id, lat, lng, accuracy_m, battery_level, created_at FROM sos_location_trail WHERE sos_id = ? ORDER BY id DESC LIMIT 200`).all(sosId);
    return { ...sos, recipients, responders, trail, recipient_count: recipients.length };
  }
  /**
   * Notifikasi eskalasi SOS lewat Telegram.
   *
   * Dulu memakai satu TELEGRAM_BOT_TOKEN + SOS_TELEGRAM_CHAT_IDS global dari
   * .env untuk SEMUA PT. Itu melanggar aturan A2 "multi-PT terisolasi": SOS
   * milik PT A akan terkirim ke grup Telegram PT B, lengkap dengan nama
   * petugas dan koordinat lokasinya. Selain itu nomor chat harus diubah lewat
   * berkas .env dan restart server, bukan dari halaman Pengaturan.
   *
   * Sekarang memakai ulang infrastruktur Modul 7: token bot milik PT itu
   * sendiri (terenkripsi di cs_secrets) dan hanya dikirim ke petugas CS PT itu
   * yang sudah menghubungkan akun Telegram-nya.
   *
   * Isi pesan sengaja ringkas: nama petugas, jenis, dan koordinat saja. Tidak
   * ada NIK, nomor rekening, atau rincian gaji (aturan 7.6) - detail dibuka di
   * dashboard yang butuh login.
   */
  async function notifySosEscalationTelegram(sos: any, level: number, recipientCount: number) {
    try {
      const companyId = Number(sos?.company_id);
      if (!(companyId > 0)) return;

      const rahasia = db
        .prepare(
          `SELECT value_encrypted FROM cs_secrets WHERE company_id = ? AND name = 'telegram_bot_token'`,
        )
        .get(companyId) as { value_encrypted: string } | undefined;
      const token = rahasia ? bukaRahasia(rahasia.value_encrypted) : null;
      if (!token) return;

      const penerima = db
        .prepare(
          `SELECT telegram_chat_id FROM cs_agents
            WHERE company_id = ? AND is_active = 1 AND telegram_chat_id IS NOT NULL`,
        )
        .all(companyId) as Array<{ telegram_chat_id: string }>;
      if (penerima.length === 0) return;

      const teks = [
        "🚨 *ESKALASI SOS*",
        "Tiket: " + teksAman(sos.ticket_no || sos.id),
        "Petugas: " + teksAman(sos.guard_name || sos.user_id),
        "Lokasi: " + teksAman(sos.site_name || sos.site_id),
        "Jenis: " + teksAman(sos.emergency_type || "Darurat Umum"),
        "Level eskalasi: " + teksAman(String(level)),
        "Penerima di aplikasi: " + teksAman(String(recipientCount)),
        "Peta: " + teksAman("https://maps.google.com/?q=" + String(sos.lat) + "," + String(sos.lng)),
      ].join("\n");

      // Kegagalan satu CS tidak boleh menghentikan pengiriman ke CS lain.
      await Promise.all(
        penerima.map(async (a) => {
          const hasil = await kirimPesan(token, a.telegram_chat_id, teks);
          if (!hasil.ok) console.warn(`[sos] Telegram gagal ke ${a.telegram_chat_id}: ${hasil.galat}`);
        }),
      );
    } catch (e) {
      // Notifikasi tambahan tidak boleh menggagalkan eskalasi SOS itu sendiri.
      console.warn("[sos] notifikasi Telegram gagal:", e instanceof Error ? e.message : e);
    }
  }

  /**
   * Apakah pengguna ini punya izin tertentu?
   *
   * WAJIB memakai ini, jangan membaca (req.user as any).permissions: field itu
   * tidak pernah diisi requireAuth, sehingga selalu undefined dan pemeriksaan
   * izin apa pun yang memakainya akan selalu menolak. Bug itu sempat membuat
   * komandan regu tidak bisa menutup SOS anggotanya.
   */
  function izinPengguna(req: AuthenticatedRequest, izin: string): boolean {
    if (!req.user) return false;
    return getEffectivePermissions(permissionCompanyId(req), req.user.role)[izin] === true;
  }

  function dispatchSosAlert(sos: any, level: 1 | 2) {
    const companyId = Number(sos.company_id); const s = sosSetting(companyId, Number(sos.site_id));
    const effectiveLevel: 1 | 2 = (level === 2 || s.includeOtherLocationsNow) ? 2 : 1;
    let recipients = resolveSosRecipients({ companyId, senderUserId: Number(sos.user_id), senderSiteId: Number(sos.site_id), level: effectiveLevel, settings: s });
    const hasOnDutyGuard = recipients.some((r) => r.reason === 'bertugas' || r.reason === 'lokasi_lain');
    if (!hasOnDutyGuard) {
      recipients = resolveSosRecipients({ companyId, senderUserId: Number(sos.user_id), senderSiteId: Number(sos.site_id), level: 2, settings: { ...s, includeCommander: true, includeAdmin: true } });
    }
    persistSosRecipients(Number(sos.id), companyId, recipients);
    const payload = { ...sosDetailPayload(companyId, Number(sos.id)), dispatchLevel: effectiveLevel, dispatchSettings: { escalationSeconds: s.escalationSeconds, gpsIntervalSeconds: s.gpsIntervalSeconds, allowSilent: s.allowSilent } };
    broadcastToUsers(recipients.map((r) => r.user_id), 'sos:triggered', payload);
    broadcastToCompany(companyId, 'sos:updated', { id: sos.id, ticket_no: sos.ticket_no, status: sos.status, escalation_level: sos.escalation_level, recipient_count: payload?.recipient_count ?? recipients.length, event: 'dispatch' });
    return { recipients, payload };
  }

  function generateTicketNo(createdAtIso: string): string {
    // Tanggal WIB (YYYYMMDD) menentukan prefix dan reset harian tiket.
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(createdAtIso));
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const dayStr = `${pick("year")}${pick("month")}${pick("day")}`;
    const prefix = `SOS-${dayStr}`;
    // Urutan global per hari karena ticket_no unik lintas perusahaan.
    // Penghitungan dan INSERT berjalan sinkron dalam satu proses; unique index
    // ticket_no menjadi pengaman terakhir jika ada penulisan bersamaan.
    const last = db
      .prepare(
        `SELECT COALESCE(MAX(CAST(SUBSTR(ticket_no, 14) AS INTEGER)), 0) as max_n
           FROM sos_alerts WHERE ticket_no LIKE ?`,
      )
      .get(`${prefix}-%`) as { max_n: number };
    return `${prefix}-${String((last?.max_n ?? 0) + 1).padStart(4, "0")}`;
  }

  app.post(
    "/api/sos/trigger",
    requireAuth,
    requirePermission("sos.trigger"),
    rateLimit(15, 60_000),
    (req: AuthenticatedRequest, res) => {
    if (req.user!.role === "client") return res.status(403).json({ error: "Klien tidak dapat memicu SOS petugas." });
    const location = readDeviceLocation(req.body);
    if (!location) return res.status(400).json({ error: "SOS hanya dapat dipicu dengan koordinat GPS perangkat yang asli." });
    const companyId = resolveCompanyScope(req);
    const { siteId, note, emergencyType, silentMode, batteryLevel, evidencePhotoUrl, evidenceAudioUrl } = req.body || {};
    const sid = Number(siteId) || req.user!.site_id || 1;
    const site = db.prepare(`SELECT name FROM sites WHERE id = ? AND company_id = ?`).get(sid, companyId) as { name: string } | undefined;
    const settingsSos = sosSetting(companyId, sid);
    const chosenType = SOS_EMERGENCY_TYPES.includes(String(emergencyType) as any) ? String(emergencyType) : "Darurat Umum";
    const silent = settingsSos.allowSilent && Boolean(silentMode);
    const battery = typeof batteryLevel === "number" && Number.isFinite(batteryLevel) ? Math.max(0, Math.min(100, Math.round(batteryLevel))) : null;
    const senderPhotoUrl =
      (db.prepare(`SELECT profile_photo_url FROM users WHERE id = ?`).get(req.user!.id) as
        | { profile_photo_url?: string | null }
        | undefined)?.profile_photo_url ?? null;
    let ticketNo = generateTicketNo(new Date().toISOString());
    const insertSos = db.prepare(`INSERT INTO sos_alerts
      (company_id, site_id, user_id, lat, lng, accuracy_m, location_source, status, escalation_level, note, ticket_no,
       emergency_type, silent_mode, battery_level, sender_photo_url, evidence_photo_url, evidence_audio_url, dispatch_mode, last_location_at)
      VALUES (?, ?, ?, ?, ?, ?, 'device_gps', 'active', 1, ?, ?, ?, ?, ?, ?, ?, ?, 'targeted', datetime('now'))`);
    let result: { lastInsertRowid: number | bigint } | undefined;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        result = insertSos.run(companyId, sid, req.user!.id, location.lat, location.lng, location.accuracyM,
          String(note || "Sinyal darurat ditekan dari perangkat petugas"), ticketNo, chosenType, silent ? 1 : 0, battery,
          senderPhotoUrl, typeof evidencePhotoUrl === "string" ? evidencePhotoUrl : null, typeof evidenceAudioUrl === "string" ? evidenceAudioUrl : null);
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (attempt < 4 && message.includes("UNIQUE constraint failed: sos_alerts.ticket_no")) { ticketNo = generateTicketNo(new Date().toISOString()); continue; }
        throw error;
      }
    }
    if (!result) throw new Error("Gagal membuat tiket SOS.");
    const sosId = Number(result.lastInsertRowid);
    db.prepare(`INSERT INTO sos_location_trail (company_id, sos_id, user_id, lat, lng, accuracy_m, battery_level) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(companyId, sosId, req.user!.id, location.lat, location.lng, location.accuracyM, battery);
    const sos = getSosAlert(companyId, sosId);
    const dispatch = dispatchSosAlert(sos, 1);
    logAudit(companyId, req.user, "SOS_TRIGGERED", "sos_alert", sosId, `SOS ${chosenType} dipicu di ${site?.name || sid}, tiket ${ticketNo}, penerima ${dispatch.payload?.recipient_count ?? 0}`);
    res.status(201).json({ ...dispatch.payload, message: `SOS terkirim ke ${dispatch.payload?.recipient_count ?? 0} petugas`, settings: { holdSeconds: settingsSos.holdSeconds, gpsIntervalSeconds: settingsSos.gpsIntervalSeconds, allowSilent: settingsSos.allowSilent, allowAudio: settingsSos.allowAudio, allowPhoto: settingsSos.allowPhoto } });
  });

  app.post("/api/sos/upload-evidence", requireAuth, requirePermission("sos.trigger","sos.respond"), upload.single("file"), (req: AuthenticatedRequest, res) => {
    const file = (req as any).file as { filename?: string; mimetype?: string } | undefined;
    if (!file?.filename) return res.status(400).json({ error: "File bukti wajib diunggah." });
    const kind = String((req.body as any)?.kind || "evidence");
    const safeKind = ["photo","audio","other"].includes(kind) ? kind : "evidence";
    res.status(201).json({ ok: true, kind: safeKind, url: `/uploads/${file.filename}`, mime: file.mimetype || null });
  });

  app.get("/api/sos/config", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : (req.user!.site_id || null);
    const cfg = sosSetting(companyId, siteId);
    res.json({
      ...cfg,
      emergencyTypes: SOS_EMERGENCY_TYPES,
      quickCallNumbers: [
        { label: "Polisi", number: "110" },
        { label: "Ambulans", number: "118/119" },
        { label: "Pemadam", number: "113" },
      ],
      platformNotes: {
        web: "Browser/PWA tidak bisa menjamin alarm berbunyi saat HP silent atau aplikasi di background. Izinkan notifikasi dan suara.",
        android: "Android memakai notification channel prioritas tinggi. Untuk bunyi saat mode senyap butuh izin/fitur sistem; full-screen intent disiapkan di APK.",
        ios: "iOS Critical Alerts butuh entitlement Apple khusus. Tanpa itu, notifikasi pakai mode time-sensitive/biasa.",
      },
    });
  });

  /* ":id(\\d+)" — hanya angka. Tanpa batasan ini rute ini (didaftarkan lebih
     dulu) menelan GET /api/sos/alarm-settings dan membalas 404 "SOS tidak
     ditemukan", sehingga nada alarm pilihan Super Admin tidak pernah dipakai. */
  app.get("/api/sos/:id(\\d+)", requireAuth, requirePermission("monitoring.view", "sos.respond", "sos.trigger"), (req: AuthenticatedRequest, res) => {
    const sosId = Number(req.params.id);
    const companyId = ptTiketSos(req, sosId);
    const detail = sosDetailPayload(companyId, sosId);
    if (!detail) return res.status(404).json({ error: "SOS tidak ditemukan." });
    const user = req.user!;
    const isRecipient = (detail.recipients || []).some((r: any) => Number(r.id) === Number(user.id));
    const canManage = izinPengguna(req, "sos.respond") || izinPengguna(req, "monitoring.view");
    if (!isRecipient && !canManage && Number(detail.user_id) !== Number(user.id)) return res.status(403).json({ error: "Anda tidak termasuk penerima SOS ini." });
    res.json(detail);
  });

  app.post("/api/sos/:id/location", requireAuth, requirePermission("sos.trigger", "sos.respond"), rateLimit(120, 60_000), (req: AuthenticatedRequest, res) => {
    const sosId = Number(req.params.id); const companyId = ptTiketSos(req, sosId);
    const sos = getSosAlert(companyId, sosId); if (!sos) return res.status(404).json({ error: "SOS tidak ditemukan." });
    if (String(sos.status) === "resolved") return res.status(409).json({ error: "SOS sudah ditutup." });
    const isSender = Number(sos.user_id) === Number(req.user!.id);
    const isRecipient = Boolean(db.prepare(`SELECT 1 FROM sos_recipients WHERE sos_id = ? AND user_id = ?`).get(sosId, req.user!.id));
    const canManage = izinPengguna(req, "sos.respond");
    if (!isSender && !isRecipient && !canManage) return res.status(403).json({ error: "Tidak berhak memperbarui lokasi SOS ini." });
    const location = readDeviceLocation(req.body); if (!location) return res.status(400).json({ error: "Koordinat GPS perangkat wajib dikirim." });
    const battery = typeof req.body?.batteryLevel === "number" && Number.isFinite(req.body.batteryLevel) ? Math.max(0, Math.min(100, Math.round(req.body.batteryLevel))) : null;
    db.prepare(`INSERT INTO sos_location_trail (company_id, sos_id, user_id, lat, lng, accuracy_m, battery_level) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(companyId, sosId, req.user!.id, location.lat, location.lng, location.accuracyM, battery);
    if (isSender) db.prepare(`UPDATE sos_alerts SET lat = ?, lng = ?, accuracy_m = ?, battery_level = COALESCE(?, battery_level), last_location_at = datetime('now') WHERE id = ? AND company_id = ?`).run(location.lat, location.lng, location.accuracyM, battery, sosId, companyId);
    const payload = { id: sosId, lat: location.lat, lng: location.lng, accuracy_m: location.accuracyM, battery_level: battery, user_id: req.user!.id, role: isSender ? "sender" : "responder", at: new Date().toISOString() };
    const recipientIds = (db.prepare(`SELECT user_id FROM sos_recipients WHERE sos_id = ?`).all(sosId) as Array<{user_id:number}>).map((r) => r.user_id);
    broadcastToUsers([...recipientIds, Number(sos.user_id)], "sos:location", payload);
    res.json({ ok: true });
  });

  app.post("/api/sos/:id/respond", requireAuth, requirePermission("sos.respond"), (req: AuthenticatedRequest, res) => {
    const sosId = Number(req.params.id); const companyId = ptTiketSos(req, sosId);
    const sos = getSosAlert(companyId, sosId); if (!sos) return res.status(404).json({ error: "SOS tidak ditemukan." });
    if (String(sos.status) === "resolved") return res.status(409).json({ error: "SOS sudah ditutup." });
    const action = String(req.body?.action || "melihat"); if (!["melihat", "menuju", "selesai"].includes(action)) return res.status(400).json({ error: "Aksi respons tidak valid." });
    const recipient = db.prepare(`SELECT 1 FROM sos_recipients WHERE sos_id = ? AND user_id = ?`).get(sosId, req.user!.id);
    if (!recipient && Number(sos.user_id) !== Number(req.user!.id)) {
      db.prepare(`INSERT OR IGNORE INTO sos_recipients (company_id, sos_id, user_id, user_name, user_role, site_id, reason, escalation_level, was_online) VALUES (?, ?, ?, ?, ?, ?, 'admin_pt', ?, 1)`)
        .run(companyId, sosId, req.user!.id, req.user!.full_name, req.user!.role, req.user!.site_id ?? null, Number(sos.escalation_level || 1));
    }
    const responseSeconds = sosResponseSeconds(sos.created_at);
    db.prepare(`INSERT INTO sos_responders (company_id, sos_id, user_id, user_name, user_role, action, note, lat, lng, response_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(companyId, sosId, req.user!.id, req.user!.full_name, req.user!.role, action, req.body?.note ? String(req.body.note).slice(0, 500) : null, typeof req.body?.lat === "number" ? req.body.lat : null, typeof req.body?.lng === "number" ? req.body.lng : null, responseSeconds);
    if (!sos.first_response_at && action !== "melihat") db.prepare(`UPDATE sos_alerts SET first_response_at = datetime('now') WHERE id = ? AND company_id = ?`).run(sosId, companyId);
    if (action === "menuju" && String(sos.status) === "active") db.prepare(`UPDATE sos_alerts SET status = 'en_route', acknowledged_by_name = COALESCE(acknowledged_by_name, ?), acknowledged_at = COALESCE(acknowledged_at, datetime('now')) WHERE id = ? AND company_id = ?`).run(req.user!.full_name, sosId, companyId);
    else if (action === "melihat" && String(sos.status) === "active") db.prepare(`UPDATE sos_alerts SET status = 'acknowledged', acknowledged_by_name = COALESCE(acknowledged_by_name, ?), acknowledged_at = COALESCE(acknowledged_at, datetime('now')) WHERE id = ? AND company_id = ?`).run(req.user!.full_name, sosId, companyId);
    const detail = sosDetailPayload(companyId, sosId);
    const recipientIds = (detail?.recipients || []).map((r: any) => Number(r.id));
    broadcastToUsers([...recipientIds, Number(sos.user_id)], "sos:updated", { ...detail, responder_action: action, responder_name: req.user!.full_name });
    broadcastToCompany(companyId, "sos:updated", { id: sosId, ticket_no: sos.ticket_no, status: detail?.status, escalation_level: detail?.escalation_level, responder_action: action, responder_name: req.user!.full_name });
    logAudit(companyId, req.user, "SOS_RESPONDED", "sos_alert", sosId, `Respons SOS: ${action}`);
    res.json(detail);
  });

  app.post("/api/sos/:id/cancel", requireAuth, requirePermission("sos.trigger", "sos.respond"), (req: AuthenticatedRequest, res) => {
    const sosId = Number(req.params.id); const companyId = ptTiketSos(req, sosId);
    const sos = getSosAlert(companyId, sosId); if (!sos) return res.status(404).json({ error: "SOS tidak ditemukan." });
    const canManage = izinPengguna(req, "sos.respond");
    if (Number(sos.user_id) !== Number(req.user!.id) && !canManage) return res.status(403).json({ error: "Hanya pengirim atau admin yang dapat membatalkan SOS." });
    const reason = String(req.body?.reason || "").trim(); if (reason.length < 3) return res.status(400).json({ error: "Alasan pembatalan wajib diisi." });
    db.prepare(`UPDATE sos_alerts SET status='resolved', closure_status='false_alarm', cancel_reason=?, resolution_note=?, resolved_by_name=?, resolved_at=datetime('now'), closed_by_name=?, closed_at=datetime('now') WHERE id=? AND company_id=?`).run(reason, reason, req.user!.full_name, req.user!.full_name, sosId, companyId);
    const detail = sosDetailPayload(companyId, sosId);
    const recipientIds = (detail?.recipients || []).map((r: any) => Number(r.id));
    broadcastToUsers([...recipientIds, Number(sos.user_id)], "sos:updated", { ...detail, cancelled: true });
    broadcastToCompany(companyId, "sos:updated", { id: sosId, status: "resolved", closure_status: "false_alarm", ticket_no: sos.ticket_no });
    logAudit(companyId, req.user, "SOS_CANCELLED", "sos_alert", sosId, `SOS dibatalkan: ${reason}`);
    res.json(detail);
  });

  app.post("/api/sos/:id/evidence", requireAuth, requirePermission("sos.trigger","sos.respond"), (req: AuthenticatedRequest, res) => {
    const sosId = Number(req.params.id); const companyId = ptTiketSos(req, sosId);
    const sos = getSosAlert(companyId, sosId); if (!sos) return res.status(404).json({ error: "SOS tidak ditemukan." });
    const isSender = Number(sos.user_id) === Number(req.user!.id);
    const canManage = izinPengguna(req, "sos.respond");
    if (!isSender && !canManage) return res.status(403).json({ error: "Tidak berhak mengunggah bukti SOS ini." });
    const { evidencePhotoUrl, evidenceAudioUrl, note } = req.body ?? {};
    const nextPhoto = typeof evidencePhotoUrl === "string" && evidencePhotoUrl.startsWith("/uploads/") ? evidencePhotoUrl : (sos.evidence_photo_url || null);
    const nextAudio = typeof evidenceAudioUrl === "string" && evidenceAudioUrl.startsWith("/uploads/") ? evidenceAudioUrl : (sos.evidence_audio_url || null);
    const nextNote = typeof note === "string" && note.trim() ? String(note).slice(0, 1000) : (sos.note || "");
    db.prepare("UPDATE sos_alerts SET evidence_photo_url=?, evidence_audio_url=?, note=? WHERE id=?").run(nextPhoto, nextAudio, nextNote, sosId);
    const detail = sosDetailPayload(companyId, sosId);
    if (detail) {
      // listSosRecipients memberi alias kolomnya menjadi "id"; memakai
      // r.user_id di sini menghasilkan NaN dan broadcastToUsers membuang
      // seluruh penerima, sehingga bukti baru tidak pernah sampai.
      const targetUserIds = listSosRecipients(sosId).map((r: any) => Number(r.id));
      broadcastToUsers(targetUserIds, "sos:updated", detail);
      broadcastToCompany(companyId, "sos:updated", { id: sosId, status: sos.status, event: "evidence", detail });
    }
    res.json({ ok: true, evidence_photo_url: nextPhoto, evidence_audio_url: nextAudio, detail });
  });

  app.post("/api/sos/:id/close", requireAuth, requirePermission("sos.respond", "sos.trigger"), (req: AuthenticatedRequest, res) => {
    const sosId = Number(req.params.id); const companyId = ptTiketSos(req, sosId);
    const sos = getSosAlert(companyId, sosId); if (!sos) return res.status(404).json({ error: "SOS tidak ditemukan." });
    const canManage = izinPengguna(req, "sos.respond");
    const isSender = Number(sos.user_id) === Number(req.user!.id);
    if (!isSender && !canManage) return res.status(403).json({ error: "Hanya pengirim, responder, atau admin yang dapat menutup SOS." });
    const closureStatus = String(req.body?.closureStatus || "handled");
    const allowed = ["handled", "false_alarm", "forwarded_police", "forwarded_fire", "forwarded_medical"];
    if (!allowed.includes(closureStatus)) return res.status(400).json({ error: "Status akhir SOS tidak valid." });
    const note = String(req.body?.note || req.body?.resolutionNote || "").trim();
    const evidencePhotoUrl = typeof req.body?.evidencePhotoUrl === "string" ? req.body.evidencePhotoUrl : null;
    db.prepare(`UPDATE sos_alerts SET status='resolved', closure_status=?, resolution_note=?, resolved_by_name=?, resolved_at=datetime('now'), closed_by_name=?, closed_at=datetime('now'), evidence_photo_url=COALESCE(?, evidence_photo_url) WHERE id=? AND company_id=?`).run(closureStatus, note || null, req.user!.full_name, req.user!.full_name, evidencePhotoUrl, sosId, companyId);
    db.prepare(`INSERT INTO sos_responders (company_id, sos_id, user_id, user_name, user_role, action, note, response_seconds) VALUES (?, ?, ?, ?, ?, 'selesai', ?, ?)`).run(companyId, sosId, req.user!.id, req.user!.full_name, req.user!.role, note || closureStatus, sosResponseSeconds(sos.created_at));
    const detail = sosDetailPayload(companyId, sosId);
    const recipientIds = (detail?.recipients || []).map((r: any) => Number(r.id));
    broadcastToUsers([...recipientIds, Number(sos.user_id)], "sos:updated", detail);
    broadcastToCompany(companyId, "sos:updated", { id: sosId, status: "resolved", closure_status: closureStatus, ticket_no: sos.ticket_no });
    logAudit(companyId, req.user, "SOS_CLOSED", "sos_alert", sosId, `SOS ditutup: ${closureStatus}. ${note}`);
    res.json(detail);
  });

  app.patch(
    "/api/sos/:id/status",
    requireAuth,
    requirePermission("sos.respond"),
    (req: AuthenticatedRequest, res) => {
      const sosId = Number(req.params.id); const companyId = ptTiketSos(req, sosId);
      const { status, resolutionNote } = req.body || {};
      if (!["acknowledged", "en_route", "resolved"].includes(status)) return res.status(400).json({ error: "Status SOS tidak valid." });
      if (status === "resolved") {
        const sos = getSosAlert(companyId, sosId); if (!sos) return res.status(404).json({ error: "SOS tidak ditemukan." });
        db.prepare(`UPDATE sos_alerts SET status='resolved', closure_status=COALESCE(closure_status,'handled'), resolution_note=?, resolved_by_name=?, resolved_at=datetime('now'), closed_by_name=?, closed_at=datetime('now') WHERE id=? AND company_id=?`).run(String(resolutionNote || "Situasi aman terkendali"), req.user!.full_name, req.user!.full_name, sosId, companyId);
        db.prepare(`INSERT INTO sos_responders (company_id, sos_id, user_id, user_name, user_role, action, note, response_seconds) VALUES (?, ?, ?, ?, ?, 'selesai', ?, ?)`).run(companyId, sosId, req.user!.id, req.user!.full_name, req.user!.role, String(resolutionNote || "Situasi aman terkendali"), sosResponseSeconds(sos.created_at));
        const detail = sosDetailPayload(companyId, sosId);
        const recipientIds = (detail?.recipients || []).map((r: any) => Number(r.id));
        broadcastToUsers([...recipientIds, Number(sos.user_id)], "sos:updated", detail);
        broadcastToCompany(companyId, "sos:updated", { id: sosId, ticket_no: sos.ticket_no, status: 'resolved' });
        logAudit(companyId, req.user, "SOS_RESOLVED", "sos_alert", sosId, `Status SOS diperbarui menjadi resolved`);
        return res.json(detail);
      }
      const sos = getSosAlert(companyId, sosId); if (!sos) return res.status(404).json({ error: "SOS tidak ditemukan." });
      const action = status === "en_route" ? "menuju" : "melihat";
      const recipient = db.prepare(`SELECT 1 FROM sos_recipients WHERE sos_id = ? AND user_id = ?`).get(sosId, req.user!.id);
      if (!recipient && Number(sos.user_id) !== Number(req.user!.id)) db.prepare(`INSERT OR IGNORE INTO sos_recipients (company_id, sos_id, user_id, user_name, user_role, site_id, reason, escalation_level, was_online) VALUES (?, ?, ?, ?, ?, ?, 'admin_pt', ?, 1)`).run(companyId, sosId, req.user!.id, req.user!.full_name, req.user!.role, req.user!.site_id ?? null, Number(sos.escalation_level || 1));
      db.prepare(`INSERT INTO sos_responders (company_id, sos_id, user_id, user_name, user_role, action, note, response_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, sosId, req.user!.id, req.user!.full_name, req.user!.role, action, null, sosResponseSeconds(sos.created_at));
      if (!sos.first_response_at) db.prepare(`UPDATE sos_alerts SET first_response_at = datetime('now') WHERE id = ? AND company_id = ?`).run(sosId, companyId);
      db.prepare(`UPDATE sos_alerts SET status = ?, acknowledged_by_name = COALESCE(acknowledged_by_name, ?), acknowledged_at = COALESCE(acknowledged_at, datetime('now')) WHERE id = ? AND company_id = ?`).run(status, req.user!.full_name, sosId, companyId);
      const detail = sosDetailPayload(companyId, sosId);
      const recipientIds = (detail?.recipients || []).map((r: any) => Number(r.id));
      broadcastToUsers([...recipientIds, Number(sos.user_id)], "sos:updated", { ...detail, responder_action: action, responder_name: req.user!.full_name });
      broadcastToCompany(companyId, "sos:updated", { id: sosId, ticket_no: sos.ticket_no, status, responder_action: action, responder_name: req.user!.full_name });
      logAudit(companyId, req.user, `SOS_${String(status).toUpperCase()}`, "sos_alert", sosId, `Status SOS diperbarui menjadi ${status}`);
      return res.json(detail);
    },
  );

  // ==================== PENGATURAN NADA DERING ALARM SOS ====================
  // Semua pengguna terautentikasi boleh membaca (dipakai APK untuk memutar
  // alarm), tetapi hanya super admin yang boleh mengubahnya.
  const SOS_TONES = ["sirine", "alarm", "bel", "klakson"] as const;

  function readAlarmSettings() {
    const row = db
      .prepare(
        `SELECT tone, frequency_hz, sweep_hz, duration_ms, gap_ms, volume, vibration, updated_at, updated_by
           FROM sos_alarm_settings WHERE id = 1`,
      )
      .get() as
      | {
          tone: string;
          frequency_hz: number;
          sweep_hz: number;
          duration_ms: number;
          gap_ms: number;
          volume: number;
          vibration: number;
          updated_at: string | null;
          updated_by: string | null;
        }
      | undefined;
    return {
      tone: row?.tone ?? "sirine",
      frequencyHz: row?.frequency_hz ?? 1600,
      sweepHz: row?.sweep_hz ?? 1100,
      durationMs: row?.duration_ms ?? 380,
      gapMs: row?.gap_ms ?? 70,
      volume: row?.volume ?? 0.98,
      vibration: Boolean(row?.vibration ?? 1),
      updatedAt: row?.updated_at ?? null,
      updatedBy: row?.updated_by ?? null,
    };
  }

  app.get("/api/sos/alarm-settings", requireAuth, (_req, res) => {
    res.json(readAlarmSettings());
  });

  app.put(
    "/api/sos/alarm-settings",
    requireAuth,
    requirePermission("alarm.manage"),
    (req: AuthenticatedRequest, res) => {
      const { tone, frequencyHz, sweepHz, durationMs, gapMs, volume, vibration } =
        req.body || {};
      const clamp = (value: unknown, min: number, max: number, fallback: number) => {
        const num = Number(value);
        if (!Number.isFinite(num)) return fallback;
        return Math.min(max, Math.max(min, Math.round(num)));
      };
      const nextTone = SOS_TONES.includes(String(tone) as (typeof SOS_TONES)[number])
        ? String(tone)
        : "sirine";
      const nextVolume = Number.isFinite(Number(volume))
        ? Math.min(1, Math.max(0.05, Number(volume)))
        : 0.98;

      db.prepare(
        `UPDATE sos_alarm_settings
            SET tone = ?, frequency_hz = ?, sweep_hz = ?, duration_ms = ?,
                gap_ms = ?, volume = ?, vibration = ?, updated_at = datetime('now'),
                updated_by = ?
          WHERE id = 1`,
      ).run(
        nextTone,
        clamp(frequencyHz, 200, 4000, 1600),
        clamp(sweepHz, 200, 4000, 1100),
        clamp(durationMs, 80, 2000, 380),
        clamp(gapMs, 0, 2000, 70),
        nextVolume,
        vibration === false || vibration === 0 ? 0 : 1,
        req.user!.full_name,
      );

      logAudit(
        resolveCompanyScope(req),
        req.user!,
        "SOS_ALARM_SETTINGS_UPDATED",
        "sos_alarm_settings",
        1,
        `Nada dering alarm SOS diubah menjadi ${nextTone}`,
      );

      res.json(readAlarmSettings());
    },
  );

  // ==================== ATTENDANCE & BIOMETRICS ====================
  app.get(
    "/api/attendance",
    requireAuth,
    requirePermission("attendance.self", "attendance.view_all", "attendance.approve"),
    (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAllAttendance =
      permissions["attendance.view_all"] === true ||
      permissions["attendance.approve"] === true;
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const args = siteId ? [companyId, siteId] : [companyId];
    const siteFilter = siteId ? "AND a.site_id = ?" : "";
    const scopeUserId = canViewAllAttendance ? null : req.user!.id;
    const logArgs = scopeUserId ? [...args, scopeUserId] : args;

    const logs = (
      db
      .prepare(
        `SELECT a.*, u.full_name, u.nik, u.role, s.name as site_name, s.geofence_radius_m, s.timezone
         FROM attendance_logs a
         JOIN users u ON u.id = a.user_id
         JOIN sites s ON s.id = a.site_id
         WHERE a.company_id = COALESCE(?, a.company_id) ${siteFilter}
               ${scopeUserId ? "AND a.user_id = ?" : ""}
         ORDER BY a.id DESC LIMIT 100`,
      )
      .all(...logArgs) as Array<Record<string, unknown>>
    ).map((row) => {
      // Durasi kerja dihitung dari selisih check-in/check-out (UTC) sehingga
      // laporan tidak perlu menghitung ulang di setiap klien.
      const toUtc = (value: unknown): number | null => {
        if (!value) return null;
        const text = String(value).includes("T")
          ? String(value)
          : `${String(value).replace(" ", "T")}Z`;
        const ms = new Date(text).getTime();
        return Number.isFinite(ms) ? ms : null;
      };
      const start = toUtc(row.check_in_at);
      const end = toUtc(row.check_out_at);
      const workDurationMinutes =
        start != null && end != null ? Math.max(0, Math.round((end - start) / 60000)) : null;

      // Keterlambatan & pulang cepat dihitung terhadap roster shift (bila ada).
      const tzByCode: Record<string, string> = {
        WIB: "Asia/Jakarta",
        WITA: "Asia/Makassar",
        WIT: "Asia/Jayapura",
      };
      const timezone = tzByCode[String(row.timezone || "WIB")] || "Asia/Jakarta";
      const localMinutes = (ms: number): number => {
        const parts = new Intl.DateTimeFormat("en-GB", {
          timeZone: timezone,
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).formatToParts(new Date(ms));
        const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
        const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
        return (hour % 24) * 60 + minute;
      };
      const parseHm = (value: unknown): number | null => {
        const match = String(value || "").match(/^(\d{1,2}):(\d{2})/);
        if (!match) return null;
        return Number(match[1]) * 60 + Number(match[2]);
      };
      // Modul 3 — jam acuan diambil dari SNAPSHOT shift yang dibekukan saat
      // absen masuk. Membaca ulang dari master shift akan membuat laporan
      // keterlambatan bulan lalu berubah setiap admin memperbaiki jam shift.
      // Absensi lama yang belum punya snapshot jatuh ke roster tanggal itu.
      const roster =
        row.shift_start_time && row.shift_end_time
          ? {
              name: String(row.shift_name || ""),
              start_time: String(row.shift_start_time),
              end_time: String(row.shift_end_time),
            }
          : (db
              .prepare(
                `SELECT sh.name, sh.start_time, sh.end_time
                   FROM shift_rosters sr
                   JOIN shifts sh ON sh.id = sr.shift_id
                  WHERE sr.user_id = ? AND sr.roster_date = ?`,
              )
              .get(row.user_id, row.attendance_date) as
              | { name: string; start_time: string; end_time: string }
              | undefined);

      const startMin = roster ? parseHm(roster.start_time) : null;
      const endMin = roster ? parseHm(roster.end_time) : null;
      // Keterlambatan yang DIHITUNG server saat absen masuk lebih dipercaya:
      // ia sudah memperhitungkan toleransi dan shift lintas tengah malam.
      const minutesLateTersimpan =
        row.minutes_late === null || row.minutes_late === undefined
          ? null
          : Number(row.minutes_late);
      const minutesLate =
        minutesLateTersimpan ??
        (start != null && startMin != null
          ? Math.max(0, localMinutes(start) - startMin)
          : null);
      const earlyLeaveMinutes =
        end != null && endMin != null ? Math.max(0, endMin - localMinutes(end)) : null;

      return {
        ...row,
        nik: maskNik(String(row.nik || "")),
        work_duration_minutes: workDurationMinutes,
        minutes_late: minutesLate,
        early_leave_minutes: earlyLeaveMinutes,
        // Modul 1.4 — teks notifikasi "Sedang bertugas" di APK memakai nama
        // shift & jamnya. Dikirim dari server supaya aplikasi tidak menebak.
        shift_name: row.shift_name ?? roster?.name ?? null,
        shift_start_time: roster?.start_time ?? null,
        shift_end_time: roster?.end_time ?? null,
      };
    });

    const leaves = db
      .prepare(
        `SELECT l.*, u.full_name, s.name as site_name
         FROM leave_requests l
         JOIN users u ON u.id = l.user_id
         JOIN sites s ON s.id = l.site_id
         WHERE l.company_id = COALESCE(?, l.company_id) ${siteId ? "AND l.site_id = ?" : ""}
               ${scopeUserId ? "AND l.user_id = ?" : ""}
         ORDER BY l.id DESC`,
      )
      .all(...logArgs);

    res.json({ logs, leaves });
  });

  // Tanggal absensi mengikuti WIB, bukan UTC. Dengan UTC, absen masuk sebelum
  // 07:00 WIB tercatat di tanggal kemarin sehingga absen pulang tidak ketemu.
  function jakartaDateIso(offsetDays = 0, basisMs = Date.now()): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(basisMs + offsetDays * 86_400_000));
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${pick("year")}-${pick("month")}-${pick("day")}`;
  }
  function jakartaHour(): number {
    return Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", hour12: false })
        .format(new Date()),
    ) % 24;
  }
  /** Batas aman jam kerja per minggu untuk input roster manual (40 jam normal + lembur). */
  const MAX_WEEKLY_SHIFT_HOURS = Number(process.env.MAX_WEEKLY_SHIFT_HOURS) || 72;
  // Jarak Euclidean descriptor face-api: < 0.6 umumnya orang yang sama.
const FACE_MATCH_MAX_DISTANCE = Number(process.env.FACE_MATCH_MAX_DISTANCE) || 0.55;
/**
 * Batas "wajah ganda" saat MENDAFTARKAN wajah (bandingkan dengan akun lain).
 * Sengaja lebih ketat dari batas verifikasi absen: model 128-dimensi ini
 * cukup sering menilai dua orang BERBEDA berjarak ~0,45–0,55 (terutama foto
 * kamera depan HP di cahaya kurang), sehingga 0,55 memblokir petugas yang sah.
 * Satu orang yang sama biasanya berjarak < 0,4.
 */
const FACE_DUPLICATE_MAX_DISTANCE = Number(process.env.FACE_DUPLICATE_MAX_DISTANCE) || 0.4;

/**
 * Cari akun lain yang wajahnya "sama" dengan probe (jarak <= batas ganda).
 * Dipakai saat validasi wajah pertama kali masuk dan saat registrasi mandiri.
 * Akun Super Admin tidak ikut dibandingkan: akun pengelola sistem wajar
 * dipegang orang yang juga punya akun petugas/supervisor sendiri. Akun yang
 * pendaftarannya sudah ditolak juga dilewati.
 */
function cariWajahGanda(probe: number[], kecualiUserId?: number): { id: number; jarak: number } | null {
  const lain = db
    .prepare(
      `SELECT id, face_embedding FROM users
        WHERE id <> ? AND face_embedding IS NOT NULL AND face_embedding <> '' AND is_active = 1
          AND role <> 'super_admin' AND COALESCE(approval_status, 'approved') <> 'rejected'`,
    )
    .all(kecualiUserId ?? -1) as Array<{ id: number; face_embedding: string }>;
  for (const row of lain) {
    let ref: unknown = null;
    try {
      ref = JSON.parse(row.face_embedding);
    } catch {
      continue;
    }
    if (!Array.isArray(ref) || ref.length !== 128) continue;
    const jarak = Math.sqrt(ref.reduce((sum: number, v, i) => sum + (Number(v) - probe[i]) ** 2, 0));
    if (jarak <= FACE_DUPLICATE_MAX_DISTANCE) return { id: row.id, jarak };
  }
  return null;
}

/** Batas baris per unggahan Tambah Banyak Pengguna. */
const BATAS_TAMBAH_BANYAK = 500;

/**
 * Sandi awal bila kolom "Kata Sandi" pada berkas Tambah Banyak dikosongkan.
 * Akun hasil Tambah Banyak selalu ditandai must_change_password, sehingga
 * sandi ini hanya berlaku sampai pemilik akun menggantinya saat pertama masuk.
 */
const SANDI_AWAL_BAKU = "1234";

/** Isian kolom "Peran" pada berkas Tambah Banyak -> kode peran sistem. */
const ALIAS_PERAN: Record<string, string> = {
  guard: "guard",
  petugas: "guard",
  satpam: "guard",
  security: "guard",
  "petugas keamanan": "guard",
  supervisor: "supervisor",
  spv: "supervisor",
  danru: "supervisor",
  "komandan regu": "supervisor",
  admin: "company_admin",
  company_admin: "company_admin",
  "admin perusahaan": "company_admin",
  owner: "owner",
  pemilik: "owner",
  client: "client",
  klien: "client",
};

/** true bila kolom face_embedding berisi acuan wajah 128 dimensi yang sah. */
function punyaWajahTerdaftar(nilai: string | null | undefined): boolean {
  if (!nilai) return false;
  try {
    const arr = JSON.parse(nilai);
    return Array.isArray(arr) && arr.length === 128;
  } catch {
    return false;
  }
}

  /**
   * Absen offline: HP menyimpan absen saat tidak ada sinyal lalu mengirimnya
   * belakangan dengan `waktuOffline` (ISO). Waktu itu dipakai sebagai waktu
   * absen asli, dibatasi `absen.offline_maks_jam` ke belakang dan tidak boleh
   * di masa depan. Tanpa `waktuOffline` → absen biasa (waktu server).
   */
  function bacaWaktuOffline(
    body: unknown,
    companyId: number,
    siteId: number,
  ): { ok: true; saat: Date | null } | { ok: false; status: number; pesan: string; kode: string } {
    const mentah = (body as { waktuOffline?: unknown } | null)?.waktuOffline;
    if (mentah === undefined || mentah === null || mentah === "") return { ok: true, saat: null };
    const ms = typeof mentah === "number" ? mentah : Date.parse(String(mentah));
    if (!Number.isFinite(ms)) {
      return { ok: false, status: 400, pesan: "Waktu absen offline tidak valid.", kode: "OFFLINE_WAKTU" };
    }
    if (!settings.bool("absen.izinkan_offline", companyId, siteId)) {
      return {
        ok: false,
        status: 403,
        pesan: "Absen offline tidak diizinkan untuk lokasi ini. Silakan absen ulang saat online.",
        kode: "OFFLINE_DIMATIKAN",
      };
    }
    const sekarang = Date.now();
    // Jam HP boleh sedikit lebih cepat dari server.
    if (ms > sekarang + 2 * 60_000) {
      return { ok: false, status: 400, pesan: "Waktu absen offline berada di masa depan. Periksa jam HP.", kode: "OFFLINE_WAKTU" };
    }
    const maksJam = settings.num("absen.offline_maks_jam", companyId, siteId) || 24;
    if (ms < sekarang - maksJam * 3_600_000) {
      return {
        ok: false,
        status: 422,
        pesan: `Absen offline sudah lebih dari ${maksJam} jam dan tidak dapat diterima. Hubungi supervisor untuk koreksi.`,
        kode: "OFFLINE_KEDALUWARSA",
      };
    }
    return { ok: true, saat: new Date(Math.min(ms, sekarang)) };
  }
  /** Format kolom waktu SQLite (`datetime('now')` = UTC "YYYY-MM-DD HH:MM:SS"). */
  function waktuSqlite(saat: Date): string {
    return saat.toISOString().slice(0, 19).replace("T", " ");
  }

  app.post(
    "/api/attendance/check-in",
    requireAuth,
    requirePermission("attendance.self"),
    (req: AuthenticatedRequest, res) => {
    if (req.user!.role === "client") {
      return res.status(403).json({ error: "Klien tidak dapat melakukan absensi." });
    }
    const companyId = resolveCompanyScope(req);
    const location = readDeviceLocation(req.body);
    if (!location) {
      return res.status(400).json({ error: "Absensi wajib menggunakan koordinat GPS perangkat." });
    }
    const {
      siteId,
      livenessScore,
      faceMatchScore,
      biometricConsent,
      selfieUrl,
      faceEmbedding,
    } = req.body || {};

    if (!biometricConsent) {
      return res.status(400).json({
        error: "Persetujuan pemrosesan koordinat GPS dan foto wajah (UU PDP) diperlukan.",
      });
    }
    if (
      typeof selfieUrl !== "string" ||
      !/^\/uploads\/[A-Za-z0-9._-]+$/.test(selfieUrl)
    ) {
      return res
        .status(400)
        .json({ error: "Foto wajah wajib diambil dari kamera perangkat." });
    }
    const sid = Number(siteId) || req.user!.site_id || 1;
    const offline = bacaWaktuOffline(req.body, companyId, sid);
    if (!offline.ok) {
      return res.status(offline.status).json({ error: offline.pesan, code: offline.kode });
    }
    const saatAbsen = offline.saat ?? new Date();
    const tolakPalsu = tolakBilaLokasiPalsu(req, companyId, sid, "Absen masuk");
    if (tolakPalsu) {
      return res.status(403).json({ error: tolakPalsu, code: "LOKASI_PALSU" });
    }
    const integritas = bacaIntegritas(req);
    const site = db
      .prepare(`SELECT * FROM sites WHERE id = ? AND company_id = ?`)
      .get(sid, companyId) as
      | {
          id: number;
          lat: number;
          lng: number;
          geofence_radius_m: number;
          name: string;
          location_source?: string | null;
          // Modul 3: zona waktu lokasi dipakai menilai keterlambatan, supaya
          // lokasi WITA/WIT tidak dihitung dengan jam Jakarta.
          timezone?: string | null;
        }
      | undefined;
    if (!site) return res.status(404).json({ error: "Site tidak ditemukan." });

    const hasSiteGps = site.location_source === "device_gps";
    const distanceM = hasSiteGps
      ? haversineMeters(location.lat, location.lng, site.lat, site.lng)
      : 0;
    // Akun "absen bebas" (diatur Super Admin) boleh absen di lokasi mana saja:
    // jarak tetap dicatat, tetapi tidak dianggap di luar radius.
    const absenBebas = akunAbsenBebas(db, req.user!.id);
    const isGeofenceValid = absenBebas || (hasSiteGps && distanceM <= site.geofence_radius_m) ? 1 : 0;

    // Skor biometrik tidak lagi disimulasikan. Jika ada perangkat yang benar-benar
    // mengirim skor, nilainya tetap divalidasi; jika tidak, kolom dibiarkan NULL.
    const optionalScore = (value: unknown): number | null => {
      if (value === undefined || value === null || value === "") return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const liveness = optionalScore(livenessScore);
    const faceScore = optionalScore(faceMatchScore);
    const today = jakartaDateIso(0, saatAbsen.getTime());
    const yesterday = jakartaDateIso(-1, saatAbsen.getTime());
    const openSession = db
      .prepare(
        `SELECT id FROM attendance_logs
          WHERE company_id = ? AND user_id = ? AND attendance_date IN (?, ?)
            AND check_in_at IS NOT NULL AND check_out_at IS NULL
          ORDER BY id DESC LIMIT 1`,
      )
      .get(companyId, req.user!.id, today, yesterday);
    if (openSession) {
      return res.status(409).json({ error: "Anda masih memiliki sesi absen masuk aktif. Lakukan absen keluar terlebih dahulu." });
    }
    const doneToday = db
      .prepare(
        `SELECT id FROM attendance_logs
          WHERE company_id = ? AND user_id = ? AND attendance_date = ? AND check_in_at IS NOT NULL
          LIMIT 1`,
      )
      .get(companyId, req.user!.id, today);
    if (doneToday) {
      return res.status(409).json({ error: "Absen masuk sudah tercatat hari ini." });
    }

    if (
      !Array.isArray(faceEmbedding) ||
      faceEmbedding.length !== 128 ||
      faceEmbedding.some((value: unknown) => !Number.isFinite(Number(value)))
    ) {
      return res.status(422).json({ error: "Scan biometrik wajah wajib dilakukan sebelum absensi." });
    }
    const probe = faceEmbedding.map(Number) as number[];
    const enrolled = db
      .prepare(`SELECT face_embedding FROM users WHERE id = ?`)
      .get(req.user!.id) as { face_embedding?: string | null } | undefined;
    let reference: unknown = null;
    try {
      reference = JSON.parse(enrolled?.face_embedding || "null");
    } catch {
      reference = null;
    }
    let verifiedFaceScore: number | null = faceScore;
    let enrolledNow = false;
    if (Array.isArray(reference) && reference.length === 128) {
      const distance = Math.sqrt(
        reference.reduce(
          (sum: number, value, index) => sum + (Number(value) - probe[index]) ** 2,
          0,
        ),
      );
      verifiedFaceScore = Math.round(Math.max(0, Math.min(100, (1 - distance) * 100)) * 10) / 10;
      if (distance > FACE_MATCH_MAX_DISTANCE) {
        return res.status(422).json({
          error: `Wajah tidak cocok dengan data terdaftar (skor ${verifiedFaceScore}). Pastikan pencahayaan cukup, lepas masker/kacamata gelap, lalu coba lagi.`,
        });
      }
    } else {
      // Akun yang dibuat admin belum punya biometrik: absen masuk pertama
      // sekaligus mendaftarkan wajah sebagai referensi verifikasi berikutnya.
      db.prepare(
        `UPDATE users SET face_embedding = ?, face_enrollment_url = COALESCE(face_enrollment_url, ?) WHERE id = ?`,
      ).run(JSON.stringify(probe), selfieUrl, req.user!.id);
      verifiedFaceScore = 100;
      enrolledNow = true;
    }
    if (liveness !== null && liveness < 85) {
      return res.status(422).json({
        error: "Liveness detection gagal. Pastikan pencahayaan cukup dan gunakan kamera langsung.",
      });
    }

    // Modul 3 — shift WAJIB dipilih, dan statusnya dihitung terhadap jam shift
    // yang berlaku pada tanggal ini. Sebelumnya status ditentukan satu baris
    // `nowHour > 8 && nowHour < 13`, yang menganggap semua orang shift pagi:
    // petugas shift malam yang terlambat 2 jam tetap tercatat "hadir".
    const pilihan = absensiShift.validasiPilihanShift({
      companyId,
      siteId: sid,
      userId: req.user!.id,
      zona: zonaLokasi(site.timezone),
      shiftId: req.body?.shiftId,
      saat: offline.saat ?? undefined,
      bebas: absenBebas,
    });
    if (!pilihan.ok) {
      return res.status(pilihan.status).json({ error: pilihan.pesan, code: pilihan.kode });
    }
    const status = pilihan.status;

    const result = db
      .prepare(
        `INSERT INTO attendance_logs
          (company_id, site_id, user_id, attendance_date, status, check_in_at,
           lat, lng, accuracy_m, location_source, distance_m, liveness_score,
           face_match_score, is_geofence_valid, is_mock_location, is_rooted_device, selfie_url, type,
           shift_id, shift_code, shift_name, shift_start_time, shift_end_time,
           shift_break_minutes, shift_crosses_midnight, shift_wage_multiplier,
           late_tolerance_minutes, minutes_late, shift_source, is_offline)
         VALUES (?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?, ?, ?, 'device_gps', ?, ?, ?, ?, ?, ?, ?, 'check_in',
                 ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        companyId,
        sid,
        req.user!.id,
        today,
        status,
        offline.saat ? waktuSqlite(offline.saat) : null,
        location.lat,
        location.lng,
        location.accuracyM,
        distanceM,
        liveness,
        verifiedFaceScore,
        isGeofenceValid,
        integritas.mock ? 1 : 0,
        integritas.root ? 1 : 0,
        selfieUrl ? String(selfieUrl) : null,
        // Salinan shift: jam yang dipakai menilai keterlambatan ini DIBEKUKAN,
        // supaya perubahan jam shift nanti tidak mengubah absensi yang sudah
        // tercatat.
        pilihan.shift.id,
        pilihan.shift.code,
        pilihan.shift.name,
        pilihan.shift.startTime,
        pilihan.shift.endTime,
        pilihan.shift.breakMinutes,
        pilihan.shift.crossesMidnight,
        pilihan.shift.wageMultiplier,
        pilihan.toleransiMenit,
        pilihan.minutesLate,
        pilihan.sumber === "jadwal" ? "jadwal" : "dipilih",
        offline.saat ? 1 : 0,
      );

    // Simpan posisi awal tepat setelah absen masuk agar petugas langsung
    // terlihat di peta. Pembaruan berikutnya dikirim selama sesi aktif.
    db.prepare(
      `INSERT INTO guard_positions
        (user_id, company_id, site_id, lat, lng, battery_level, battery_level_reported, accuracy_m, location_source, captured_at, is_online, last_activity, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, NULL, ?, 'device_gps', ?, 1, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         company_id = excluded.company_id,
         site_id = excluded.site_id,
         lat = excluded.lat,
         lng = excluded.lng,
         accuracy_m = excluded.accuracy_m,
         location_source = 'device_gps',
         captured_at = excluded.captured_at,
         is_online = 1,
         last_activity = excluded.last_activity,
         updated_at = datetime('now')`,
    ).run(
      req.user!.id,
      companyId,
      sid,
      location.lat,
      location.lng,
      location.accuracyM,
      new Date().toISOString(),
      `Absen masuk di ${site.name}`,
    );
    broadcastToCompany(companyId, "location:updated", {
      userId: req.user!.id,
      lat: location.lat,
      lng: location.lng,
      accuracyM: location.accuracyM,
      siteId: sid,
    });

    logAudit(
      companyId,
      req.user,
      "ATTENDANCE_CHECK_IN",
      "attendance",
      Number(result.lastInsertRowid),
      `${offline.saat ? `[OFFLINE ${offline.saat.toISOString()}] ` : ""}Check-in GPS di ${site.name} · Shift ${pilihan.shift.code} ${pilihan.shift.startTime}–${pilihan.shift.endTime}` +
        ` (${status}${pilihan.minutesLate > 0 ? `, terlambat ${pilihan.minutesLate} menit` : ""})` +
        ` (${hasSiteGps ? `jarak ${distanceM}m` : "titik site belum di-GPS"}, akurasi ${location.accuracyM ?? "-"}m)${enrolledNow ? " · biometrik wajah didaftarkan" : ""}`,
    );

    res.status(201).json({
      id: result.lastInsertRowid,
      status,
      offline: Boolean(offline.saat),
      distanceM,
      isGeofenceValid: Boolean(isGeofenceValid),
      // Modul 3 — dikembalikan agar aplikasi dapat menyalakan notifikasi
      // "Sedang bertugas" dengan nama & jam shift yang benar (Modul 1.4).
      shift: {
        id: pilihan.shift.id,
        kode: pilihan.shift.code,
        nama: pilihan.shift.name,
        jamMulai: pilihan.shift.startTime,
        jamSelesai: pilihan.shift.endTime,
      },
      menitTerlambat: pilihan.minutesLate,
      toleransiMenit: pilihan.toleransiMenit,
      warning:
        pilihan.minutesLate > 0
          ? `Tercatat TERLAMBAT ${pilihan.minutesLate} menit dari shift ${pilihan.shift.name} (${pilihan.shift.startTime}), toleransi ${pilihan.toleransiMenit} menit.`
          : !hasSiteGps
          ? `Site ${site.name} belum memiliki titik GPS. Check-in tetap dicatat; minta admin menandai titik site dari perangkat.`
          : isGeofenceValid === 0
            ? `Lokasi Anda berada ${distanceM}m dari pusat ${site.name} (radius ${site.geofence_radius_m}m). Check-in tetap dicatat dengan status di luar geofence.`
            : null,
    });
  });

  app.post(
    "/api/attendance/check-out",
    requireAuth,
    requirePermission("attendance.self"),
    (req: AuthenticatedRequest, res) => {
    if (req.user!.role === "client") {
      return res.status(403).json({ error: "Klien tidak dapat melakukan absensi." });
    }
    const companyId = resolveCompanyScope(req);
    const siteUntukAturan = Number(req.body?.siteId) || req.user!.site_id || 0;
    const offline = bacaWaktuOffline(req.body, companyId, siteUntukAturan);
    if (!offline.ok) {
      return res.status(offline.status).json({ error: offline.pesan, code: offline.kode });
    }
    const basisPulang = (offline.saat ?? new Date()).getTime();
    // Termasuk sesi kemarin agar shift malam yang melewati tengah malam tetap
    // bisa absen pulang.
    const log = db
      .prepare(
        `SELECT id, site_id, check_in_at FROM attendance_logs WHERE company_id = ? AND user_id = ? AND attendance_date IN (?, ?) AND check_in_at IS NOT NULL AND check_out_at IS NULL ORDER BY id DESC LIMIT 1`,
      )
      .get(companyId, req.user!.id, jakartaDateIso(0, basisPulang), jakartaDateIso(-1, basisPulang)) as
      | { id: number; site_id: number; check_in_at: string }
      | undefined;
    if (!log) {
      return res.status(400).json({ error: "Tidak ada sesi check-in aktif hari ini." });
    }
    // Waktu pulang offline tidak boleh sebelum waktu masuk.
    let waktuPulang: string | null = offline.saat ? waktuSqlite(offline.saat) : null;
    if (waktuPulang && waktuPulang < String(log.check_in_at)) waktuPulang = String(log.check_in_at);

    // Lokasi & foto absen keluar bersifat opsional agar tetap kompatibel
    // dengan klien lama, tetapi disimpan bila dikirim.
    const tolakPalsuPulang = tolakBilaLokasiPalsu(req, companyId, log.site_id, "Absen pulang");
    if (tolakPalsuPulang) {
      return res.status(403).json({ error: tolakPalsuPulang, code: "LOKASI_PALSU" });
    }
    const location = readDeviceLocation(req.body);
    const { selfieUrl } = req.body || {};
    let distanceM: number | null = null;
    if (location) {
      const site = db
        .prepare(`SELECT lat, lng, location_source FROM sites WHERE id = ? AND company_id = ?`)
        .get(log.site_id, companyId) as
        | { lat: number; lng: number; location_source?: string | null }
        | undefined;
      if (site?.location_source === "device_gps") {
        distanceM = haversineMeters(location.lat, location.lng, site.lat, site.lng);
      }
    }

    const safeSelfie =
      typeof selfieUrl === "string" && /^\/uploads\/[A-Za-z0-9._-]+$/.test(selfieUrl)
        ? selfieUrl
        : null;

    db.prepare(
      `UPDATE attendance_logs
          SET check_out_at = COALESCE(?, datetime('now')),
              check_out_offline = ?,
              type = 'check_out',
              check_out_lat = ?,
              check_out_lng = ?,
              check_out_accuracy_m = ?,
              check_out_distance_m = ?,
              check_out_selfie_url = ?
        WHERE id = ?`,
    ).run(
      waktuPulang,
      offline.saat ? 1 : 0,
      location?.lat ?? null,
      location?.lng ?? null,
      location?.accuracyM ?? null,
      distanceM,
      safeSelfie,
      log.id,
    );
    // Absen pulang mengakhiri sesi: putuskan semua tracking dengan menghapus
    // posisi petugas dari peta. Lokasi check-out tetap dicatat pada log
    // absensi dan tidak dibatasi geofence (boleh dilakukan di mana saja).
    db.prepare(
      `DELETE FROM guard_positions WHERE user_id = ? AND company_id = ?`,
    ).run(req.user!.id, companyId);
    broadcastToCompany(companyId, "location:removed", { userId: req.user!.id });

    logAudit(
      companyId,
      req.user,
      "ATTENDANCE_CHECK_OUT",
      "attendance",
      log.id,
      `${offline.saat ? `[OFFLINE ${offline.saat.toISOString()}] ` : ""}Check-out / selesai shift`,
    );
    res.json({
      id: log.id,
      checkOutAt: (offline.saat ?? new Date()).toISOString(),
      offline: Boolean(offline.saat),
      distanceM,
    });
  });

  app.post(
    "/api/attendance/:id/correct",
    requireAuth,
    requirePermission("attendance.approve"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const { status, correctionNote } = req.body || {};
      if (!["hadir", "terlambat", "izin", "sakit", "alpa", "lembur"].includes(status)) {
        return res.status(400).json({ error: "Status absensi tidak valid." });
      }
      if (!correctionNote || String(correctionNote).trim().length < 5) {
        return res.status(400).json({ error: "Catatan koreksi supervisor wajib diisi." });
      }
      db.prepare(
        `UPDATE attendance_logs SET status = ?, corrected_by_name = ?, correction_note = ?
         WHERE id = ? AND company_id = ?`,
      ).run(status, req.user!.full_name, String(correctionNote).trim(), id, companyId);

      logAudit(
        companyId,
        req.user,
        "ATTENDANCE_CORRECTED",
        "attendance",
        id,
        `Koreksi status menjadi ${status}: ${correctionNote}`,
      );
      res.json({ ok: true });
    },
  );

  app.post("/api/leaves", requireAuth, requirePermission("attendance.self"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const { siteId, leaveType, startDate, endDate, reason } = req.body || {};
    if (!leaveType || !startDate || !endDate || !reason) {
      return res.status(400).json({ error: "Lengkapi data pengajuan izin/cuti." });
    }
    const result = db
      .prepare(
        `INSERT INTO leave_requests (company_id, site_id, user_id, leave_type, start_date, end_date, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        companyId,
        Number(siteId) || req.user!.site_id || 1,
        req.user!.id,
        leaveType,
        startDate,
        endDate,
        String(reason).trim(),
      );
    broadcastToCompany(companyId, "approval:new", {
      type: "cuti",
      id: result.lastInsertRowid,
    });
    res.status(201).json({ id: result.lastInsertRowid });
  });

  app.patch(
    "/api/leaves/:id",
    requireAuth,
    requirePermission("attendance.approve"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { status } = req.body || {};
      if (!["approved", "rejected"].includes(status)) {
        return res.status(400).json({ error: "Status persetujuan tidak valid." });
      }
      db.prepare(
        `UPDATE leave_requests SET status = ?, reviewed_by_name = ? WHERE id = ? AND company_id = ?`,
      ).run(status, req.user!.full_name, Number(req.params.id), companyId);
      logAudit(
        companyId,
        req.user,
        `LEAVE_${status.toUpperCase()}`,
        "leave_request",
        Number(req.params.id),
        `Pengajuan izin ${status}`,
      );
      res.json({ ok: true });
    },
  );

  // ==================== PATROLS & QR CHECKPOINTS ====================
  app.get("/api/patrols", requireAuth, requirePermission("patrols.self", "patrols.view_all", "patrols.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAllLogs =
      permissions["patrols.view_all"] === true || permissions["patrols.manage"] === true;
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const args = siteId ? [companyId, siteId] : [companyId];
    const siteFilter = siteId ? "AND site_id = ?" : "";

    const checkpoints = db
      .prepare(
        `SELECT c.*, s.name as site_name FROM checkpoints c JOIN sites s ON s.id = c.site_id
         WHERE c.company_id = COALESCE(?, c.company_id) AND c.is_active = 1 ${siteId ? "AND c.site_id = ?" : ""} ORDER BY c.site_id, c.sequence_order`,
      )
      .all(...args);

    const routes = db
      .prepare(
        `SELECT r.*, s.name as site_name FROM patrol_routes r JOIN sites s ON s.id = r.site_id
         WHERE r.company_id = COALESCE(?, r.company_id) ${siteId ? "AND r.site_id = ?" : ""}`,
      )
      .all(...args);

    const logArgs = canViewAllLogs ? args : [...args, req.user!.id];
    const logs = db
      .prepare(
        `SELECT pl.*, c.name as checkpoint_name, c.code as checkpoint_code, u.full_name as guard_name, s.name as site_name
         FROM patrol_logs pl
         JOIN checkpoints c ON c.id = pl.checkpoint_id
         JOIN users u ON u.id = pl.user_id
         JOIN sites s ON s.id = pl.site_id
         WHERE pl.company_id = COALESCE(?, pl.company_id) ${siteId ? "AND pl.site_id = ?" : ""}
               ${canViewAllLogs ? "" : "AND pl.user_id = ?"}
         ORDER BY pl.id DESC LIMIT 100`,
      )
      .all(...logArgs);

    void siteFilter;
    res.json({ checkpoints, routes, logs });
  });

  /*
    Log Aktivitas Patroli (web): saringan PT/site/rentang waktu sendiri, tanpa
    batas 100 baris, berisi semua foto laporan + scan yang DITOLAK server
    (alasan penolakan) supaya admin tahu kenapa patroli tidak tercatat.
    fromUtc/toUtc berformat "YYYY-MM-DD HH:MM:SS" (UTC).
  */
  app.get(
    "/api/patrols/log",
    requireAuth,
    requirePermission("patrols.self", "patrols.view_all", "patrols.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = cakupanBaca(req);
      const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
      const semua = permissions["patrols.view_all"] === true || permissions["patrols.manage"] === true;
      const siteId = Number(req.query.siteId) || null;
      const sqlTime = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
      const fromUtc = String(req.query.fromUtc || "");
      const toUtc = String(req.query.toUtc || "");
      if (!sqlTime.test(fromUtc) || !sqlTime.test(toUtc)) {
        return res.status(400).json({ error: "Rentang waktu log patroli tidak valid." });
      }
      const args: Array<string | number | null> = [companyId, fromUtc, toUtc];
      if (siteId) args.push(siteId);
      if (!semua) args.push(req.user!.id);
      const logs = db
        .prepare(
          `SELECT pl.id, pl.user_id, pl.checkpoint_id, pl.site_id, pl.scanned_at, pl.synced_at, pl.distance_m,
                  pl.photo_url, pl.photo_urls, pl.notes, pl.status, pl.idempotency_key,
                  c.name AS checkpoint_name, c.code AS checkpoint_code,
                  u.full_name AS guard_name, u.nik AS guard_nik, s.name AS site_name, co.name AS company_name
             FROM patrol_logs pl
             LEFT JOIN checkpoints c ON c.id = pl.checkpoint_id
             LEFT JOIN users u ON u.id = pl.user_id
             LEFT JOIN sites s ON s.id = pl.site_id
             LEFT JOIN companies co ON co.id = pl.company_id
            WHERE pl.company_id = COALESCE(?, pl.company_id)
              AND pl.scanned_at BETWEEN ? AND ?
              ${siteId ? "AND pl.site_id = ?" : ""}
              ${semua ? "" : "AND pl.user_id = ?"}
            ORDER BY pl.scanned_at DESC, pl.id DESC
            LIMIT 2000`,
        )
        .all(...args);
      const ditolak = db
        .prepare(
          `SELECT r.id, r.user_id, r.checkpoint_id, r.site_id, COALESCE(r.scanned_at, r.created_at) AS scanned_at,
                  r.created_at, r.reason, r.photo_urls, r.notes,
                  c.name AS checkpoint_name, c.code AS checkpoint_code,
                  u.full_name AS guard_name, u.nik AS guard_nik, s.name AS site_name, co.name AS company_name
             FROM patrol_scan_rejections r
             LEFT JOIN checkpoints c ON c.id = r.checkpoint_id
             LEFT JOIN users u ON u.id = r.user_id
             LEFT JOIN sites s ON s.id = r.site_id
             LEFT JOIN companies co ON co.id = r.company_id
            WHERE r.company_id = COALESCE(?, r.company_id)
              AND COALESCE(r.scanned_at, r.created_at) BETWEEN ? AND ?
              ${siteId ? "AND r.site_id = ?" : ""}
              ${semua ? "" : "AND r.user_id = ?"}
            ORDER BY COALESCE(r.scanned_at, r.created_at) DESC, r.id DESC
            LIMIT 1000`,
        )
        .all(...args);
      res.json({ logs, ditolak });
    },
  );

  app.post(
    "/api/checkpoints",
    requireAuth,
    // Pembuatan barcode/QR checkpoint hanya untuk peran dengan izin kelola patroli.
    requirePermission("patrols.manage"),
    (req: AuthenticatedRequest, res) => {
      const { siteId, code, name, radiusM, sequenceOrder } = req.body || {};
      const location = readDeviceLocation(req.body);
      if (!code || !name || !siteId) {
        return res.status(400).json({ error: "Kode, nama, dan site checkpoint wajib diisi." });
      }
      /*
        Barcode harus tercatat di PT PEMILIK site. Super Admin memilih PT di
        dialog (companyId); bila tidak dikirim, PT diambil dari site. Peran
        lain terkunci ke PT-nya sendiri dan tidak boleh memakai site PT lain.
      */
      const pemilikSite = db.prepare(`SELECT company_id FROM sites WHERE id = ?`).get(Number(siteId)) as
        | { company_id: number }
        | undefined;
      if (!pemilikSite) return res.status(400).json({ error: "Site tidak ditemukan." });
      const companyId =
        req.user!.role === "super_admin" && !req.body?.companyId
          ? Number(pemilikSite.company_id)
          : resolveCompanyScope(req);
      if (Number(pemilikSite.company_id) !== companyId) {
        return res.status(400).json({ error: "Site yang dipilih bukan milik PT ini. Pilih PT dan site yang sesuai." });
      }
      if (!location) {
        return res
          .status(400)
          .json({ error: "Koordinat checkpoint wajib diambil dari GPS perangkat." });
      }
      const qrSecret = `QRSEC-${String(code).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
      const result = db
        .prepare(
          `INSERT INTO checkpoints
            (company_id, site_id, code, name, qr_secret, lat, lng, accuracy_m, location_source, radius_m, sequence_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'device_gps', ?, ?)`,
        )
        .run(
          companyId,
          Number(siteId),
          String(code).trim().toUpperCase(),
          String(name).trim(),
          qrSecret,
          location.lat,
          location.lng,
          location.accuracyM,
          // Radius default mengikuti pengaturan lokasi, bukan angka tetap di kode.
          Number(radiusM) || checkpointSetting(companyId, Number(siteId)).radiusMeter,
          Number(sequenceOrder) || 1,
        );
      logAudit(
        companyId,
        req.user,
        "CHECKPOINT_CREATED",
        "checkpoint",
        Number(result.lastInsertRowid),
        `Membuat checkpoint ${code} (${name})`,
      );
      res.status(201).json({ id: result.lastInsertRowid, qrSecret });
    },
  );

  /**
   * Hapus barcode checkpoint. Riwayat scan lama tetap utuh, jadi barcode
   * hanya dinonaktifkan (is_active = 0) dan kodenya diberi akhiran supaya
   * kode yang sama bisa dipakai lagi untuk barcode baru. QR yang sudah
   * tercetak tidak bisa dipakai scan lagi.
   */
  app.delete(
    "/api/checkpoints/:id",
    requireAuth,
    requirePermission("patrols.manage"),
    (req: AuthenticatedRequest, res) => {
      const id = Number(req.params.id);
      const cp = db
        .prepare(`SELECT id, company_id, code, name, is_active FROM checkpoints WHERE id = ?`)
        .get(id) as { id: number; company_id: number; code: string; name: string; is_active: number } | undefined;
      // Peran selain Super Admin hanya boleh menghapus barcode PT-nya sendiri;
      // barcode PT lain diperlakukan seperti tidak ada.
      if (!cp || cp.is_active !== 1 || (req.user!.role !== "super_admin" && cp.company_id !== req.user!.company_id)) {
        return res.status(404).json({ error: "Barcode checkpoint tidak ditemukan." });
      }
      db.prepare(`UPDATE checkpoints SET is_active = 0, code = ? WHERE id = ?`).run(
        `${cp.code} (dihapus #${cp.id})`,
        cp.id,
      );
      logAudit(cp.company_id, req.user, "CHECKPOINT_DELETED", "checkpoint", cp.id, `Menghapus checkpoint ${cp.code} (${cp.name})`);
      res.json({ ok: true });
    },
  );

  /**
   * Kenali isi QR hasil scan langsung di server.
   *
   * HP mencocokkan QR dengan daftar barcode yang ia simpan, dan daftar itu
   * disaring per site yang dipilih di header serta bisa basi (cache offline).
   * Akibatnya barcode yang SAH dijawab "Barcode tidak dikenali" bila petugas
   * memilih site lain atau daftarnya belum diperbarui. Bila pencocokan lokal
   * gagal, HP bertanya ke sini; jawabannya barcode yang dimaksud, atau alasan
   * yang jelas (bukan barcode Cakra, sudah dihapus, milik PT lain).
   */
  app.post(
    "/api/checkpoints/kenali",
    requireAuth,
    requirePermission("patrols.self", "patrols.view_all", "patrols.manage"),
    (req: AuthenticatedRequest, res) => {
      const raw = String(req.body?.qr ?? "").trim();
      if (!raw) return res.status(400).json({ error: "Isi QR kosong.", alasan: "kosong" });
      let qr: { id?: unknown; code?: unknown; secret?: unknown } | null = null;
      try {
        const hasil = JSON.parse(raw);
        qr = hasil && typeof hasil === "object" ? hasil : { code: raw };
      } catch {
        qr = { code: raw };
      }
      type Baris = { id: number; company_id: number; site_id: number; code: string; name: string; is_active: number; site_name: string | null };
      const pilih = `SELECT c.id, c.company_id, c.site_id, c.code, c.name, c.is_active, s.name AS site_name
                       FROM checkpoints c LEFT JOIN sites s ON s.id = c.site_id`;
      // Urutan: PT akun sendiri dulu, lalu yang aktif. Kode yang sama boleh
      // ada di PT lain dan kode bekas barcode terhapus bisa dipakai ulang.
      const urut = `ORDER BY (c.company_id = ?) DESC, c.is_active DESC, c.id DESC LIMIT 1`;
      const ptSaya = Number(req.user!.company_id ?? 0);
      let cp: Baris | undefined;
      if (qr?.secret) {
        cp = (qr.id !== undefined
          ? db.prepare(`${pilih} WHERE c.qr_secret = ? AND c.id = ? ${urut}`).get(String(qr.secret), Number(qr.id), ptSaya)
          : db.prepare(`${pilih} WHERE c.qr_secret = ? ${urut}`).get(String(qr.secret), ptSaya)) as Baris | undefined;
      }
      if (!cp && qr?.code) {
        cp = db.prepare(`${pilih} WHERE c.code = ? ${urut}`).get(String(qr.code), ptSaya) as Baris | undefined;
      }
      if (!cp) {
        cp = db.prepare(`${pilih} WHERE c.qr_secret = ? ${urut}`).get(raw, ptSaya) as Baris | undefined;
      }
      if (!cp) {
        return res.status(404).json({
          error: "Kode ini bukan barcode checkpoint Cakra Guard yang terdaftar. Pindai barcode resmi yang dicetak dari menu Barcode Checkpoint.",
          alasan: "tidak_terdaftar",
        });
      }
      const lintas = req.user!.role === "super_admin";
      if (!lintas && cp.company_id !== req.user!.company_id) {
        return res.status(403).json({
          error: "Barcode ini terdaftar di PT lain, bukan PT akun Anda. Minta admin membuat barcode untuk PT dan site Anda.",
          alasan: "pt_lain",
        });
      }
      if (cp.is_active !== 1) {
        return res.status(410).json({
          error: "Barcode ini sudah dihapus admin. Minta admin mencetak barcode baru untuk titik ini.",
          alasan: "dihapus",
        });
      }
      res.json({ checkpoint: { id: cp.id, code: cp.code, name: cp.name, siteId: cp.site_id, siteName: cp.site_name } });
    },
  );

  app.post(
    "/api/patrols/sync",
    requireAuth,
    requirePermission("patrols.self"),
    (req: AuthenticatedRequest, res) => {
      const ptAkun = resolveCompanyScope(req);
    const items = Array.isArray(req.body?.logs) ? req.body.logs : [req.body];
    const results: Array<{
      idempotencyKey: string;
      status: string;
      inserted: boolean;
      tungguDetik?: number;
    }> = [];

    for (const item of items) {
      /*
        Setiap item WAJIB menghasilkan satu hasil. Dulu item tanpa
        checkpointId/kunci, atau checkpoint milik PT lain, dilewati diam-diam
        (results kosong) dan aplikasi menganggapnya "berhasil" — petugas
        merasa sudah patroli, padahal tidak ada yang tersimpan.
      */
      if (!item?.checkpointId || !item?.idempotencyKey) {
        results.push({
          idempotencyKey: String(item?.idempotencyKey ?? ""),
          status: "data_tidak_lengkap",
          inserted: false,
        });
        continue;
      }
      const existing = db
        .prepare(`SELECT id, status FROM patrol_logs WHERE idempotency_key = ?`)
        .get(String(item.idempotencyKey)) as { id: number; status: string } | undefined;
      if (existing) {
        results.push({ idempotencyKey: item.idempotencyKey, status: existing.status, inserted: false });
        continue;
      }

      const cp = db
        .prepare(`SELECT * FROM checkpoints WHERE id = ?`)
        .get(Number(item.checkpointId)) as
        | {
            id: number;
            company_id: number;
            site_id: number;
            code: string;
            qr_secret: string;
            lat: number;
            lng: number;
            radius_m: number;
            name: string;
            location_source?: string | null;
          }
        | undefined;
      /*
        Checkpoint boleh dipindai bila milik PT akun, ATAU berada di site
        tempat petugas ditugaskan (akun yang PT-nya berbeda dengan PT pemilik
        site — mis. hasil impor), ATAU oleh Super Admin. Log disimpan di PT
        PEMILIK checkpoint supaya muncul di laporan PT/site tersebut.
      */
      const bolehScan =
        cp &&
        (Number(cp.company_id) === ptAkun ||
          req.user!.role === "super_admin" ||
          (req.user!.site_id != null &&
            Number(req.user!.site_id) === Number(cp.site_id) &&
            // checkpoint harus tercatat di PT pemilik site (data konsisten)
            Number(
              (db.prepare(`SELECT company_id FROM sites WHERE id = ?`).get(cp.site_id) as { company_id: number } | undefined)
                ?.company_id,
            ) === Number(cp.company_id)));
      if (!cp || !bolehScan) {
        catatTolakPatroli(req, ptAkun, cp ? Number(cp.site_id) : null, cp ? Number(cp.id) : null, item, "checkpoint_tidak_ditemukan");
        results.push({
          idempotencyKey: String(item.idempotencyKey),
          status: "checkpoint_tidak_ditemukan",
          inserted: false,
        });
        continue;
      }
      const companyId = Number(cp.company_id);
      const tolak = (status: string, extra: { tungguDetik?: number } = {}) => {
        catatTolakPatroli(req, companyId, cp.site_id, cp.id, item, status);
        results.push({ idempotencyKey: String(item.idempotencyKey), status, inserted: false, ...extra });
      };
      if (Number((cp as { is_active?: number }).is_active ?? 1) !== 1) {
        tolak("checkpoint_dihapus");
        continue;
      }

      // Checkpoint hanya sah jika payload QR benar-benar berasal dari scan
      // dan cocok dengan kode/secret checkpoint. Foto saja tidak cukup.
      const rawQr = item.qrPayload ?? item.qrSecret;
      if (!rawQr) {
        tolak("qr_required");
        continue;
      }
      let qrPayload: { id?: unknown; code?: unknown; secret?: unknown } | null = null;
      try {
        qrPayload = JSON.parse(String(rawQr));
      } catch {
        qrPayload = { code: String(rawQr) };
      }
      const qrSecretMatches =
        Boolean(qrPayload?.secret) &&
        String(qrPayload?.secret) === cp.qr_secret &&
        (qrPayload?.id === undefined || Number(qrPayload.id) === cp.id);
      const qrCodeMatches = Boolean(qrPayload?.code) && String(qrPayload?.code) === cp.code;
      const qrRawSecretMatches = String(rawQr) === cp.qr_secret;
      if (!qrSecretMatches && !qrCodeMatches && !qrRawSecretMatches) {
        tolak("qr_invalid");
        continue;
      }

      if (tolakBilaLokasiPalsu(req, companyId, cp.site_id, `Scan patroli ${cp.code}`)) {
        tolak("mock_location");
        continue;
      }

      const location = readDeviceLocation(item);
      if (!location || cp.location_source !== "device_gps") {
        tolak("location_invalid");
        continue;
      }
      const aturan = checkpointSetting(companyId, cp.site_id);

      /*
        Jeda scan ulang (anti ganda): checkpoint yang sama tidak boleh dicatat
        dua kali dalam jeda yang ditentukan admin. Ini BUKAN sama dengan
        idempotency_key — kunci itu hanya menangkap pengiriman ulang permintaan
        yang sama, sedangkan ini menangkap petugas yang memindai QR yang sama
        dua kali supaya laporannya terlihat penuh.

        Dihitung dengan waktu SERVER (julianday), bukan jam HP, karena jam HP
        bisa diubah petugas.
      */
      if (aturan.jedaScanUlangDetik > 0) {
        const terakhir = db
          .prepare(
            `SELECT scanned_at,
                    CAST((julianday('now') - julianday(scanned_at)) * 86400 AS INTEGER) AS detik
               FROM patrol_logs
              WHERE company_id = ? AND user_id = ? AND checkpoint_id = ?
                AND status IN ('on_time','late','out_of_radius')
              ORDER BY id DESC LIMIT 1`,
          )
          .get(companyId, req.user!.id, cp.id) as { detik: number | null } | undefined;
        const lewat = Number(terakhir?.detik);
        if (Number.isFinite(lewat) && lewat >= 0 && lewat < aturan.jedaScanUlangDetik) {
          tolak("too_soon", { tungguDetik: aturan.jedaScanUlangDetik - lewat });
          continue;
        }
      }

      // Kewajiban foto & catatan ditegakkan di SERVER, bukan hanya disembunyikan
      // tombolnya di aplikasi. Aplikasi versi lama atau permintaan buatan
      // tangan tidak boleh bisa melewatinya.
      /*
        Laporan patroli membawa hingga 3 foto kondisi (photoUrls). APK lama
        hanya mengirim photoUrl tunggal — keduanya digabung. Hanya berkas hasil
        /api/uploads yang diterima, supaya URL luar tidak tersimpan sebagai bukti.
      */
      const fotoScan = Array.from(
        new Set(
          [...(Array.isArray(item.photoUrls) ? item.photoUrls : []), item.photoUrl]
            .filter((u): u is string => typeof u === "string")
            .map((u) => u.trim())
            .filter((u) => u.startsWith("/uploads/") || u.startsWith("/api/uploads/")),
        ),
      ).slice(0, 3);
      item.photoUrl = fotoScan[0] ?? null;

      if (aturan.wajibFotoArea && !item.photoUrl) {
        tolak("photo_required");
        continue;
      }
      if (aturan.wajibSelfie && !item.selfieUrl && !item.photoUrl) {
        tolak("selfie_required");
        continue;
      }
      if (aturan.wajibCatatan && !String(item.notes || "").trim()) {
        tolak("notes_required");
        continue;
      }

      /*
        Scan offline: bila admin mematikannya, hasil scan yang tertunda tidak
        boleh diterima. Dikenali dari penanda yang dikirim aplikasi DAN dari
        selisih waktu scan terhadap waktu server, supaya aplikasi lama yang
        tidak mengirim penanda pun tetap tertangkap.
      */
      if (!aturan.izinkanOffline) {
        const scanMs = Date.parse(String(item.scannedAt || "").replace(" ", "T") + "Z");
        const tertunda =
          Boolean(item.offline) ||
          (Number.isFinite(scanMs) && Date.now() - scanMs > 120_000);
        if (tertunda) {
          tolak("offline_disabled");
          continue;
        }
      }

      const radius = radiusCheckpoint(cp, companyId, cp.site_id);
      const dist = haversineMeters(location.lat, location.lng, cp.lat, cp.lng);
      const status =
        dist > radius ? "out_of_radius" : item.isLate ? "late" : "on_time";

      db.prepare(
        `INSERT INTO patrol_logs
          (company_id, site_id, user_id, checkpoint_id, idempotency_key, scanned_at,
           lat, lng, accuracy_m, location_source, distance_m, photo_url, photo_urls, notes, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'device_gps', ?, ?, ?, ?, ?)`,
      ).run(
        companyId,
        cp.site_id,
        req.user!.id,
        cp.id,
        String(item.idempotencyKey),
        item.scannedAt || new Date().toISOString().replace("T", " ").slice(0, 19),
        location.lat,
        location.lng,
        location.accuracyM,
        dist,
        item.photoUrl ? String(item.photoUrl) : null,
        fotoScan.length ? JSON.stringify(fotoScan) : null,
        String(item.notes || "Checkpoint terverifikasi"),
        status,
      );

      results.push({ idempotencyKey: item.idempotencyKey, status, inserted: true });
      broadcastToCompany(companyId, "patrol:logged", {
        checkpointName: cp.name,
        guardName: req.user!.full_name,
        status,
      });
    }

    res.status(201).json({ synced: results.length, results });
  });

  // ==================== LAPORAN PERIODE (HARIAN/MINGGUAN/BULANAN) ====================
  // Satu endpoint berisi seluruh rekap periode tanpa batas LIMIT 100, agar
  // laporan mingguan/bulanan tidak terpotong. Waktu fromUtc/toUtc berformat
  // "YYYY-MM-DD HH:MM:SS" (UTC), dateFrom/dateTo untuk tanggal absensi lokal.
  app.get(
    "/api/reports/period",
    requireAuth,
    requirePermission("reports.view"),
    (req: AuthenticatedRequest, res) => {
      const companyId = cakupanBaca(req);
      const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
      const siteId = req.query.siteId ? Number(req.query.siteId) : null;
      const sqlTime = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
      const isoDate = /^\d{4}-\d{2}-\d{2}$/;
      const fromUtc = String(req.query.fromUtc || "");
      const toUtc = String(req.query.toUtc || "");
      const dateFrom = String(req.query.dateFrom || "");
      const dateTo = String(req.query.dateTo || "");
      if (!sqlTime.test(fromUtc) || !sqlTime.test(toUtc) || !isoDate.test(dateFrom) || !isoDate.test(dateTo)) {
        return res.status(400).json({ error: "Rentang periode laporan tidak valid." });
      }
      const me = req.user!.id;
      const allAttendance = permissions["attendance.view_all"] === true || permissions["attendance.approve"] === true;
      const allPatrols = permissions["patrols.view_all"] === true || permissions["patrols.manage"] === true;
      const allIncidents = permissions["incidents.view_all"] === true || permissions["incidents.manage"] === true;
      const allSos = permissions["monitoring.view"] === true || permissions["sos.respond"] === true;
      const site = (alias: string) => (siteId ? `AND ${alias}.site_id = ${Number(siteId)}` : "");
      const own = (alias: string, column: string, all: boolean) => (all ? "" : `AND ${alias}.${column} = ${Number(me)}`);

      const attendance = db
        .prepare(
          `SELECT a.id, a.user_id, a.attendance_date, a.status, a.check_in_at, a.check_out_at,
                  a.is_geofence_valid, a.distance_m, a.selfie_url, a.correction_note,
                  u.full_name, u.nik, s.name AS site_name
           FROM attendance_logs a
           JOIN users u ON u.id = a.user_id
           JOIN sites s ON s.id = a.site_id
           WHERE a.company_id = COALESCE(?, a.company_id) ${site("a")} ${own("a", "user_id", allAttendance)}
             AND a.attendance_date BETWEEN ? AND ?
           ORDER BY a.attendance_date ASC, a.check_in_at ASC`,
        )
        .all(companyId, dateFrom, dateTo);

      const patrols = db
        .prepare(
          `SELECT pl.id, pl.user_id, pl.checkpoint_id, pl.scanned_at, pl.distance_m, pl.photo_url, pl.photo_urls, pl.notes, pl.status,
                  c.name AS checkpoint_name, c.code AS checkpoint_code, u.full_name AS guard_name, s.name AS site_name
           FROM patrol_logs pl
           JOIN checkpoints c ON c.id = pl.checkpoint_id
           JOIN users u ON u.id = pl.user_id
           JOIN sites s ON s.id = pl.site_id
           WHERE pl.company_id = COALESCE(?, pl.company_id) ${site("pl")} ${own("pl", "user_id", allPatrols)}
             AND pl.scanned_at BETWEEN ? AND ?
           ORDER BY pl.scanned_at ASC`,
        )
        .all(companyId, fromUtc, toUtc);

      let rounds: unknown[] = [];
      try {
        rounds = db
          .prepare(
            `SELECT r.id, r.kind, r.local_day, r.shift_label, r.round_no, r.round_total, r.planned_start,
                    r.status, r.scanned_count, r.total_count, r.completed_at,
                    s.name AS site_name, u.full_name AS assigned_name
             FROM patrol_rounds r
             JOIN sites s ON s.id = r.site_id
             LEFT JOIN users u ON u.id = r.assigned_user_id
             WHERE s.company_id = COALESCE(?, s.company_id) ${site("r")}
               AND r.planned_start BETWEEN ? AND ? AND r.planned_start <= ?
             ORDER BY r.planned_start ASC`,
          )
          .all(companyId, fromUtc, toUtc, new Date().toISOString().replace("T", " ").slice(0, 19));
      } catch {
        rounds = [];
      }

      const incidents = (
        db
          .prepare(
            `SELECT i.id, i.title, i.category, i.severity, i.status, i.chronology, i.witnesses,
                    i.photos_json, i.occurred_at, i.lat, i.lng,
                    u.full_name AS reporter_name, a.full_name AS assignee_name, s.name AS site_name
             FROM incidents i
             JOIN users u ON u.id = i.reporter_id
             LEFT JOIN users a ON a.id = i.assigned_to
             JOIN sites s ON s.id = i.site_id
             WHERE i.company_id = COALESCE(?, i.company_id) ${site("i")}
                   ${allIncidents ? "" : `AND (i.reporter_id = ${Number(me)} OR i.assigned_to = ${Number(me)})`}
               AND i.occurred_at BETWEEN ? AND ?
             ORDER BY i.occurred_at ASC`,
          )
          .all(companyId, fromUtc, toUtc) as Array<Record<string, unknown>>
      ).map((row) => {
        let photos: string[] = [];
        try {
          const parsed = JSON.parse(String(row.photos_json || "[]"));
          if (Array.isArray(parsed)) photos = parsed.filter((x) => typeof x === "string");
        } catch {
          photos = [];
        }
        const { photos_json: _ignored, ...rest } = row;
        void _ignored;
        return { ...rest, photos };
      });

      const sos = db
        .prepare(
          `SELECT sa.id, sa.status, sa.note, sa.created_at, sa.acknowledged_by_name, sa.acknowledged_at,
                  sa.resolved_by_name, sa.resolved_at, sa.resolution_note,
                  u.full_name AS guard_name, s.name AS site_name
           FROM sos_alerts sa
           JOIN users u ON u.id = sa.user_id
           JOIN sites s ON s.id = sa.site_id
           WHERE sa.company_id = COALESCE(?, sa.company_id) ${site("sa")} ${own("sa", "user_id", allSos)}
             AND sa.created_at BETWEEN ? AND ?
           ORDER BY sa.created_at ASC`,
        )
        .all(companyId, fromUtc, toUtc);

      const company =
        companyId === null
          ? { name: "Semua PT", address: null }
          : (db.prepare(`SELECT name, address FROM companies WHERE id = ?`).get(companyId) as
              | { name: string; address: string | null }
              | undefined);
      const siteRow = siteId
        ? (db.prepare(`SELECT name, address FROM sites WHERE id = ? AND company_id = COALESCE(?, company_id)`).get(siteId, companyId) as
            | { name: string; address: string }
            | undefined)
        : undefined;

      res.json({
        company: company ?? null,
        site: siteRow ?? null,
        attendance,
        patrols,
        rounds,
        incidents,
        sos,
      });
    },
  );

  // ==================== INCIDENTS ====================
  app.get("/api/incidents", requireAuth, requirePermission("incidents.report", "incidents.view_all", "incidents.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAllIncidents =
      permissions["incidents.view_all"] === true || permissions["incidents.manage"] === true;
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const args = siteId ? [companyId, siteId] : [companyId];
    const rows = db
      .prepare(
        `SELECT i.*, u.full_name as reporter_name, a.full_name as assignee_name, s.name as site_name
         FROM incidents i
         JOIN users u ON u.id = i.reporter_id
         LEFT JOIN users a ON a.id = i.assigned_to
         JOIN sites s ON s.id = i.site_id
         WHERE i.company_id = COALESCE(?, i.company_id) ${siteId ? "AND i.site_id = ?" : ""}
               ${
                 canViewAllIncidents
                   ? ""
                   : "AND (i.reporter_id = ? OR i.assigned_to = ?)"
               }
         ORDER BY i.id DESC`,
      )
      .all(
        ...(canViewAllIncidents ? args : [...args, req.user!.id, req.user!.id]),
      );
    res.json({ incidents: rows });
  });

  app.post(
    "/api/incidents",
    requireAuth,
    requirePermission("incidents.report"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
    const { siteId, title, category, severity, chronology, witnesses, photos } = req.body || {};
    const location = readDeviceLocation(req.body);
    if (!title || !category || !chronology) {
      return res.status(400).json({ error: "Judul, kategori, dan kronologi wajib diisi." });
    }
    if (!location) {
      return res.status(400).json({ error: "Laporan insiden wajib menyertakan GPS perangkat." });
    }
    const validPhotos = Array.isArray(photos)
      ? photos.filter((url: unknown) => typeof url === "string" && /^\/uploads\/[A-Za-z0-9._-]+$/.test(url))
      : [];
    if (validPhotos.length === 0) {
      return res.status(400).json({ error: "Foto bukti lapangan wajib dilampirkan sebelum laporan dikirim." });
    }
    const sid = Number(siteId) || req.user!.site_id || 1;

    const result = db
      .prepare(
        `INSERT INTO incidents
          (company_id, site_id, reporter_id, title, category, severity, status,
           chronology, witnesses, lat, lng, accuracy_m, location_source, photos_json, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, 'dilaporkan', ?, ?, ?, ?, ?, 'device_gps', ?, datetime('now'))`,
      )
      .run(
        companyId,
        sid,
        req.user!.id,
        String(title).trim(),
        String(category).trim(),
        ["low", "medium", "high", "critical"].includes(severity) ? severity : "medium",
        String(chronology).trim(),
        String(witnesses || "-"),
        location.lat,
        location.lng,
        location.accuracyM,
        JSON.stringify(validPhotos),
      );

    logAudit(
      companyId,
      req.user,
      "INCIDENT_REPORTED",
      "incident",
      Number(result.lastInsertRowid),
      `Insiden baru: ${title}`,
    );
    broadcastToCompany(companyId, "incident:created", {
      id: result.lastInsertRowid,
      title,
      severity,
    });
    broadcastToCompany(companyId, "approval:new", {
      type: "insiden",
      id: result.lastInsertRowid,
    });
    res.status(201).json({ id: result.lastInsertRowid });
  });

  app.get("/api/incidents/:id", requireAuth, requirePermission("incidents.report", "incidents.view_all", "incidents.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAllIncidents =
      permissions["incidents.view_all"] === true || permissions["incidents.manage"] === true;
    const row = db
      .prepare(
        `SELECT i.*, u.full_name as reporter_name, a.full_name as assignee_name, s.name as site_name
         FROM incidents i
         JOIN users u ON u.id = i.reporter_id
         LEFT JOIN users a ON a.id = i.assigned_to
         JOIN sites s ON s.id = i.site_id
         WHERE i.id = ? AND i.company_id = ?
               ${canViewAllIncidents ? "" : "AND (i.reporter_id = ? OR i.assigned_to = ?)"}`,
      )
      .get(
        ...(canViewAllIncidents
          ? [Number(req.params.id), companyId]
          : [Number(req.params.id), companyId, req.user!.id, req.user!.id]),
      );
    if (!row) return res.status(404).json({ error: "Insiden tidak ditemukan." });
    res.json({ incident: row });
  });

  app.patch(
    "/api/incidents/:id",
    requireAuth,
    requirePermission("incidents.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { status, assignedTo } = req.body || {};
      if (status && !["dilaporkan", "diproses", "selesai", "ditutup"].includes(status)) {
        return res.status(400).json({ error: "Status insiden tidak valid." });
      }
      db.prepare(
        `UPDATE incidents
         SET status = COALESCE(?, status),
             assigned_to = COALESCE(?, assigned_to)
         WHERE id = ? AND company_id = ?`,
      ).run(status || null, assignedTo ? Number(assignedTo) : null, Number(req.params.id), companyId);
      logAudit(
        companyId,
        req.user,
        "INCIDENT_UPDATED",
        "incident",
        Number(req.params.id),
        `Status insiden diperbarui ke ${status}`,
      );
      res.json({ ok: true });
    },
  );

  app.post("/api/incidents/:id/comments", requireAuth, requirePermission("incidents.report", "incidents.view_all", "incidents.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const { text } = req.body || {};
    if (!text) return res.status(400).json({ error: "Komentar tidak boleh kosong." });
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAllIncidents =
      permissions["incidents.view_all"] === true || permissions["incidents.manage"] === true;
    const row = db
      .prepare(
        `SELECT comments_json, reporter_id, assigned_to FROM incidents
          WHERE id = ? AND company_id = ?`,
      )
      .get(Number(req.params.id), companyId) as
      | { comments_json: string; reporter_id: number; assigned_to: number | null }
      | undefined;
    if (!row) return res.status(404).json({ error: "Insiden tidak ditemukan." });
    if (
      !canViewAllIncidents &&
      row.reporter_id !== req.user!.id &&
      row.assigned_to !== req.user!.id
    ) {
      return res.status(403).json({ error: "Anda tidak memiliki akses ke insiden ini." });
    }
    const comments = JSON.parse(row.comments_json || "[]");
    comments.push({
      author: req.user!.full_name,
      text: String(text).trim(),
      at: new Date().toISOString().replace("T", " ").slice(0, 16),
    });
    db.prepare(`UPDATE incidents SET comments_json = ? WHERE id = ?`).run(
      JSON.stringify(comments),
      Number(req.params.id),
    );
    res.status(201).json({ comments });
  });

  // ==================== APPROVAL SUMMARY ====================
  // Satu endpoint ringan untuk badge & notifikasi menu Approval.
  app.get(
    "/api/approvals/summary",
    requireAuth,
    requirePermission("approval.view"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const siteId = req.query.siteId ? Number(req.query.siteId) : null;
      const siteArgs = siteId ? [companyId, siteId] : [companyId];
      const readCount = (row: { count?: number } | undefined) => Number(row?.count || 0);

      // Approver final melihat kasbon pending + yang sudah di-ACC atasan.
      // Approver tahap pertama hanya melihat pengajuan yang belum ia setujui.
      const approverPermissions = getEffectivePermissions(
        permissionCompanyId(req),
        req.user!.role,
      );
      const isFinalKasbonApprover = approverPermissions["kasbon.approve_final"] === true;
      const kasbonStatuses = isFinalKasbonApprover
        ? ["pending", "supervisor_approved"]
        : ["pending"];
      const kasbonPlaceholders = kasbonStatuses.map(() => "?").join(", ");
      const kasbon = readCount(
        db
          .prepare(
            `SELECT COUNT(*) as count FROM cash_advances
             WHERE company_id = ? AND status IN (${kasbonPlaceholders})`,
          )
          .get(companyId, ...kasbonStatuses) as { count?: number } | undefined,
      );

      const cuti = readCount(
        db
          .prepare(
            `SELECT COUNT(*) as count FROM leave_requests
             WHERE company_id = ? AND status = 'pending' ${siteId ? "AND site_id = ?" : ""}`,
          )
          .get(...siteArgs) as { count?: number } | undefined,
      );

      const shift = readCount(
        db
          .prepare(
            `SELECT COUNT(*) as count FROM shift_swaps
             WHERE company_id = ? AND status = 'pending'`,
          )
          .get(companyId) as { count?: number } | undefined,
      );

      const insiden = readCount(
        db
          .prepare(
            `SELECT COUNT(*) as count FROM incidents
             WHERE company_id = ? AND status IN ('dilaporkan','diproses')
             ${siteId ? "AND site_id = ?" : ""}`,
          )
          .get(...siteArgs) as { count?: number } | undefined,
      );

      const sos = readCount(
        db
          .prepare(
            `SELECT COUNT(*) as count FROM sos_alerts
             WHERE company_id = ? AND status IN ('active','acknowledged','en_route')
             ${siteId ? "AND site_id = ?" : ""}`,
          )
          .get(...siteArgs) as { count?: number } | undefined,
      );

      res.json({
        kasbon,
        cuti,
        shift,
        insiden,
        sos,
        total: kasbon + cuti + shift + insiden + sos,
      });
    },
  );

  // ==================== CHAT ====================
  app.get("/api/chat/rooms", requireAuth, requirePermission("chat.use", "chat.moderate"), (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    const userId = req.user?.id ?? 0;
    // Setiap PT punya ruang chat sendiri; buat otomatis untuk PT/site baru.
    // Mode Semua PT (companyId null) hanya membaca ruang yang sudah ada.
    if (companyId !== null) ensureCompanyChatRooms(db, companyId);
    const rooms = db
      .prepare(
        `SELECT r.*,
          (SELECT body FROM chat_messages m WHERE m.room_id = r.id ORDER BY m.id DESC LIMIT 1) as last_message,
          (SELECT created_at FROM chat_messages m WHERE m.room_id = r.id ORDER BY m.id DESC LIMIT 1) as last_at,
          (SELECT attachment_url FROM chat_messages m WHERE m.room_id = r.id ORDER BY m.id DESC LIMIT 1) as last_attachment_url,
          (SELECT COUNT(*) FROM chat_messages m WHERE m.room_id = r.id AND m.is_read = 0 AND m.sender_id != ?) as unread_count
         FROM chat_rooms r
         WHERE r.company_id = COALESCE(?, r.company_id)
           AND (
             NOT EXISTS (SELECT 1 FROM chat_room_members m WHERE m.room_id = r.id)
             OR EXISTS (SELECT 1 FROM chat_room_members m WHERE m.room_id = r.id AND m.user_id = ?)
           )
         ORDER BY r.id ASC`,
      )
      .all(userId, companyId, userId);
    res.json({ rooms });
  });

  /**
   * Ruang tanpa baris anggota = terbuka untuk seluruh PT (ruang bawaan).
   * Ruang dengan anggota hanya boleh dibuka anggotanya. Dicek di server,
   * bukan hanya disembunyikan di tampilan.
   */
  const bolehBukaRuang = (roomId: number, userId: number) => {
    const tertutup = db
      .prepare(`SELECT 1 FROM chat_room_members WHERE room_id = ? LIMIT 1`)
      .get(roomId);
    if (!tertutup) return true;
    return Boolean(
      db
        .prepare(`SELECT 1 FROM chat_room_members WHERE room_id = ? AND user_id = ?`)
        .get(roomId, userId),
    );
  };

  /**
   * Calon anggota grup: personel aktif pada PT yang sedang dibuka.
   * Dipakai layar "Buat Grup" di halaman Chat. Dibatasi izin yang sama
   * dengan pembuatan grup supaya daftar personel tidak bocor ke peran lain.
   */
  app.get(
    "/api/chat/anggota-tersedia",
    requireAuth,
    requirePermission("chat.manage_rooms"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const users = db
        .prepare(
          `SELECT id, full_name, role FROM users
            WHERE company_id = ? AND is_active = 1 AND approval_status = 'approved'
            ORDER BY full_name ASC`,
        )
        .all(companyId);
      res.json({ users });
    },
  );

  /**
   * Membuat grup chat baru berisi anggota pilihan.
   *
   * Hanya peran dengan izin chat.manage_rooms (bawaan: Super Admin & Owner).
   * Grup selalu milik PT yang sedang dibuka (site_id NULL) karena site hanya
   * dipakai untuk titik patroli. Pembuat otomatis menjadi anggota supaya
   * grupnya tidak langsung hilang dari daftarnya sendiri.
   */
  app.post(
    "/api/chat/rooms",
    requireAuth,
    requirePermission("chat.manage_rooms"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const nama = String(req.body?.name || "").trim();
      if (nama.length < 3) {
        return res.status(400).json({ error: "Nama grup minimal 3 karakter." });
      }
      const diminta = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
      const idUnik = Array.from(
        new Set(diminta.map((v: unknown) => Number(v)).filter((v: number) => Number.isInteger(v) && v > 0)),
      );
      // Hanya personel PT ini yang boleh dimasukkan — id dari luar PT dibuang.
      const sah = idUnik.length
        ? (db
            .prepare(
              `SELECT id FROM users WHERE company_id = ? AND is_active = 1 AND id IN (${idUnik
                .map(() => "?")
                .join(",")})`,
            )
            .all(companyId, ...idUnik) as Array<{ id: number }>).map((u) => u.id)
        : [];
      const pembuat = req.user?.id ?? 0;
      const anggota = Array.from(new Set([...sah, pembuat])).filter((id) => id > 0);
      if (anggota.length < 2) {
        return res.status(400).json({ error: "Pilih minimal satu anggota selain Anda." });
      }

      const buat = db.transaction(() => {
        const hasil = db
          .prepare(
            `INSERT INTO chat_rooms (company_id, site_id, room_type, name) VALUES (?, NULL, 'site_group', ?)`,
          )
          .run(companyId, nama);
        const roomId = Number(hasil.lastInsertRowid);
        const tambah = db.prepare(
          `INSERT OR IGNORE INTO chat_room_members (room_id, user_id) VALUES (?, ?)`,
        );
        for (const id of anggota) tambah.run(roomId, id);
        return roomId;
      });
      const roomId = buat();

      const room = db.prepare(`SELECT * FROM chat_rooms WHERE id = ?`).get(roomId);
      broadcastToCompany(companyId, "chat:room-created", room);
      res.status(201).json({ room, memberIds: anggota });
    },
  );

  app.get("/api/chat/rooms/:id/messages", requireAuth, requirePermission("chat.use", "chat.moderate"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const room = db
      .prepare(`SELECT id FROM chat_rooms WHERE id = ? AND company_id = ?`)
      .get(Number(req.params.id), companyId);
    if (!room) return res.status(404).json({ error: "Ruang chat tidak ditemukan." });
    if (!bolehBukaRuang(Number(req.params.id), req.user?.id ?? 0)) {
      return res.status(403).json({ error: "Anda bukan anggota grup ini." });
    }

    const messages = db
      .prepare(`SELECT * FROM chat_messages WHERE room_id = ? ORDER BY id ASC`)
      .all(Number(req.params.id));
    db.prepare(
      `UPDATE chat_messages SET is_read = 1 WHERE room_id = ? AND sender_id != ?`,
    ).run(Number(req.params.id), req.user?.id ?? 0);
    res.json({ messages });
  });

  app.post("/api/chat/rooms/:id/messages", requireAuth, requirePermission("chat.use"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const roomId = Number(req.params.id);
    const room = db
      .prepare(`SELECT id FROM chat_rooms WHERE id = ? AND company_id = ?`)
      .get(roomId, companyId);
    if (!room) return res.status(404).json({ error: "Ruang chat tidak ditemukan." });
    if (!bolehBukaRuang(roomId, req.user?.id ?? 0)) {
      return res.status(403).json({ error: "Anda bukan anggota grup ini." });
    }

    const { body, messageType, lat, lng } = req.body || {};
    /*
      Lampiran chat hanya boleh: berkas hasil /api/uploads (foto/GIF dari
      galeri) atau stiker bawaan (/stiker/<id>.svg dari src/lib/stiker.ts).
      URL luar ditolak supaya chat tidak bisa memuat gambar dari situs lain.
    */
    const attachmentUrl = typeof req.body?.attachmentUrl === "string" ? req.body.attachmentUrl.trim() : "";
    if (attachmentUrl) {
      const stiker = /^\/stiker\/([a-z0-9-]+)\.svg$/.exec(attachmentUrl);
      const unggahan = /^\/(api\/)?uploads\/[A-Za-z0-9._-]+$/.test(attachmentUrl);
      if (!(stiker ? STIKER_SAH.has(stiker[1]) : unggahan)) {
        return res.status(400).json({ error: "Lampiran chat tidak dikenal." });
      }
    }
    if (!body && !attachmentUrl) {
      return res.status(400).json({ error: "Pesan tidak boleh kosong." });
    }

    const result = db
      .prepare(
        `INSERT INTO chat_messages (room_id, sender_id, sender_name, sender_role, message_type, body, attachment_url, lat, lng)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        roomId,
        req.user!.id,
        req.user!.full_name,
        req.user!.role,
        ["text", "photo", "location"].includes(messageType) ? messageType : "text",
        String(body || "").trim(),
        attachmentUrl ? String(attachmentUrl) : null,
        lat ? Number(lat) : null,
        lng ? Number(lng) : null,
      );

    const saved = db
      .prepare(`SELECT * FROM chat_messages WHERE id = ?`)
      .get(result.lastInsertRowid);
    broadcastToCompany(companyId, "chat:message", saved);
    res.status(201).json(saved);
  });

  app.patch(
    "/api/chat/messages/:id/moderate",
    requireAuth,
    requirePermission("chat.moderate"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const message = db
        .prepare(
          `SELECT m.id FROM chat_messages m
            JOIN chat_rooms r ON r.id = m.room_id
            WHERE m.id = ? AND r.company_id = ?`,
        )
        .get(Number(req.params.id), companyId);
      if (!message) {
        return res.status(404).json({ error: "Pesan chat tidak ditemukan." });
      }
      db.prepare(
        `UPDATE chat_messages SET is_moderated = 1, body = '[Pesan dimoderasi oleh Supervisor sesuai kebijakan]', attachment_url = NULL WHERE id = ?`,
      ).run(Number(req.params.id));
      res.json({ ok: true });
    },
  );

  // ==================== SHIFTS & ROSTER ====================
  app.get("/api/shifts", requireAuth, requirePermission("shifts.view", "shifts.manage", "shifts.swap", "shifts.approve"), (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    /*
      Keseluruhan jadwal hanya untuk pengelola (Danru/Admin/Owner/Super Admin).
      Karyawan hanya menerima jadwal site-nya sendiri (perlu untuk memilih rekan
      tukar shift), rekan di site yang sama, dan pengajuan tukar miliknya.
    */
    const lihatSemua = izinPengguna(req, "shifts.manage") || izinPengguna(req, "shifts.approve");
    const saya = req.user!.id;
    const siteSaya = req.user!.site_id ?? null;
    const shifts = db
      .prepare(`SELECT * FROM shifts WHERE company_id = COALESCE(?, company_id)`)
      .all(companyId);
    const rosters = db
      .prepare(
        `SELECT sr.*, u.full_name, u.role, sh.code as shift_code, sh.name as shift_name, sh.start_time, sh.end_time, sh.max_hours, s.name as site_name
         FROM shift_rosters sr
         JOIN users u ON u.id = sr.user_id
         JOIN shifts sh ON sh.id = sr.shift_id
         JOIN sites s ON s.id = sr.site_id
         WHERE sr.company_id = COALESCE(?, sr.company_id) ${lihatSemua ? "" : "AND (sr.user_id = ? OR sr.site_id = ?)"}
         ORDER BY sr.roster_date DESC, sh.start_time ASC`,
      )
      .all(...(lihatSemua ? [companyId] : [companyId, saya, siteSaya ?? -1]));
    const swaps = db
      .prepare(
        `SELECT sw.*, req.full_name as requester_name, tgt.full_name as target_name, sr.roster_date, sh.name as shift_name,
                sr.site_id as site_id, si.name as site_name
         FROM shift_swaps sw
         JOIN users req ON req.id = sw.requester_id
         JOIN users tgt ON tgt.id = sw.target_user_id
         JOIN shift_rosters sr ON sr.id = sw.roster_id
         JOIN shifts sh ON sh.id = sr.shift_id
         LEFT JOIN sites si ON si.id = sr.site_id
         WHERE sw.company_id = COALESCE(?, sw.company_id) ${lihatSemua ? "" : "AND (sw.requester_id = ? OR sw.target_user_id = ?)"}
         ORDER BY sw.id DESC LIMIT 300`,
      )
      .all(...(lihatSemua ? [companyId] : [companyId, saya, saya]));
    const personnel = db
      .prepare(
        `SELECT id, full_name, role, site_id FROM users WHERE company_id = COALESCE(?, company_id) AND role IN ('guard','supervisor') AND approval_status = 'approved'
         ${lihatSemua ? "" : "AND (site_id = ? OR id = ?)"}`,
      )
      .all(...(lihatSemua ? [companyId] : [companyId, siteSaya ?? -1, saya]));

    res.json({
      shifts,
      rosters,
      swaps,
      personnel,
      aturanTukar: { minHari: batasTukarShift(companyId ?? req.user!.company_id), hariIni: jakartaDateIso() },
    });
  });

  /*
    Mode jadwal per site (tombol Simpan di Jadwal & Roster):
      BEBAS     = jadwal berpola → karyawan memilih shift sendiri saat absen
      TERJADWAL = import jadwal  → absen mengikuti jadwal import
    Boleh diubah pengelola jadwal (Danru/Admin/Owner/Super Admin), hanya untuk
    site di PT-nya sendiri. Super Admin memilih PT lewat companyId.
  */
  const siteMilikPt = (companyId: number, siteId: number) =>
    Boolean(siteId && db.prepare(`SELECT 1 FROM sites WHERE id = ? AND company_id = ?`).get(siteId, companyId));
  const modeSiteDari = (companyId: number, siteId: number): "BEBAS" | "TERJADWAL" =>
    String(settings.str("absen.mode_pilih_shift", companyId, siteId)).toUpperCase() === "TERJADWAL" ? "TERJADWAL" : "BEBAS";

  app.get("/api/shifts/mode-site", requireAuth, requirePermission("shifts.view", "shifts.manage", "shifts.approve"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = Number(req.query.siteId) || 0;
    if (!siteMilikPt(companyId, siteId)) return res.status(404).json({ error: "Lokasi tidak ditemukan di PT ini." });
    res.json({ siteId, mode: modeSiteDari(companyId, siteId) });
  });

  app.put("/api/shifts/mode-site", requireAuth, requirePermission("shifts.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = Number(req.body?.siteId) || 0;
    const mode = String(req.body?.mode || "").toUpperCase();
    if (mode !== "BEBAS" && mode !== "TERJADWAL") return res.status(400).json({ error: "Mode jadwal tidak dikenal." });
    if (!siteMilikPt(companyId, siteId)) return res.status(404).json({ error: "Lokasi tidak ditemukan di PT ini." });
    const lama = modeSiteDari(companyId, siteId);
    settings.writeSetting({
      key: "absen.mode_pilih_shift",
      scope: "site",
      companyId,
      siteId,
      value: mode,
      actorName: req.user!.full_name,
    });
    logAudit(companyId, req.user, "MODE_JADWAL_SITE", "site", siteId,
      `Mode jadwal site ${siteId}: ${lama === "TERJADWAL" ? "import" : "berpola"} -> ${mode === "TERJADWAL" ? "import" : "berpola"}`);
    res.json({ siteId, mode });
  });

  /** Batas H-n pengajuan tukar shift (setting per PT). */
  function batasTukarShift(companyId: number): number {
    const n = Number(settings.num("shift.tukar_min_hari", companyId, 0));
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 1;
  }
  const labelShiftRoster = (r: { code?: string; name?: string; start_time?: string; end_time?: string } | undefined) =>
    r ? `${r.code ?? ""} ${r.name ?? ""} (${r.start_time ?? ""}–${r.end_time ?? ""})`.replace(/\s+/g, " ").trim() : "Libur / tidak terjadwal";

  /**
   * Jadwal milik petugas yang login (untuk halaman absen): hari ini s.d.
   * `hari` ke depan, termasuk hasil import & tukar shift yang disetujui,
   * serta pengajuan tukar yang masih menunggu.
   */
  app.get("/api/shifts/saya", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = req.user!.company_id;
    const hari = Math.min(62, Math.max(1, Number(req.query.hari) || 14));
    const dari = jakartaDateIso(-1);
    const sampai = jakartaDateIso(hari);
    const jadwal = db
      .prepare(
        `SELECT sr.id, sr.roster_date, sh.code AS shift_code, sh.name AS shift_name, sh.start_time, sh.end_time,
                s.name AS site_name,
                (SELECT sw.status FROM shift_swaps sw WHERE sw.roster_id = sr.id ORDER BY sw.id DESC LIMIT 1) AS status_tukar
           FROM shift_rosters sr
           JOIN shifts sh ON sh.id = sr.shift_id
           LEFT JOIN sites s ON s.id = sr.site_id
          WHERE sr.company_id = ? AND sr.user_id = ? AND sr.roster_date BETWEEN ? AND ?
          ORDER BY sr.roster_date ASC, sh.start_time ASC`,
      )
      .all(companyId, req.user!.id, dari, sampai);
    const tukar = db
      .prepare(
        `SELECT sw.id, sw.status, sw.reason, sw.requester_shift, sw.target_shift, sw.approved_by_name,
                sr.roster_date, req.full_name AS requester_name, tgt.full_name AS target_name,
                sw.requester_id, sw.target_user_id
           FROM shift_swaps sw
           JOIN shift_rosters sr ON sr.id = sw.roster_id
           JOIN users req ON req.id = sw.requester_id
           JOIN users tgt ON tgt.id = sw.target_user_id
          WHERE sw.company_id = ? AND (sw.requester_id = ? OR sw.target_user_id = ?) AND sr.roster_date >= ?
          ORDER BY sr.roster_date ASC, sw.id DESC`,
      )
      .all(companyId, req.user!.id, req.user!.id, dari);
    res.json({ hariIni: jakartaDateIso(), jadwal, tukar, minHariTukar: batasTukarShift(companyId) });
  });

  app.post(
    "/api/shifts/rosters",
    requireAuth,
    requirePermission("shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { siteId, userId, shiftId, rosterDate } = req.body || {};
      if (!siteId || !userId || !shiftId || !rosterDate) {
        return res.status(400).json({ error: "Lengkapi site, petugas, shift, dan tanggal." });
      }
      // Conflict check: 1 guard cannot hold 2 shifts on the same date
      const conflict = db
        .prepare(`SELECT id FROM shift_rosters WHERE user_id = ? AND roster_date = ?`)
        .get(Number(userId), String(rosterDate));
      if (conflict) {
        return res.status(409).json({
          error: "Konflik jadwal terdeteksi: petugas sudah terdaftar pada tanggal tersebut.",
        });
      }
      // Batas jam kerja per minggu (Senin–Minggu dari tanggal roster).
      // Sebelumnya menghitung SEMUA roster sepanjang masa, sehingga petugas
      // tidak bisa dijadwalkan lagi setelah 6 roster.
      const shiftRow = db
        .prepare(`SELECT max_hours FROM shifts WHERE id = ? AND company_id = ?`)
        .get(Number(shiftId), companyId) as { max_hours: number } | undefined;
      if (!shiftRow) return res.status(400).json({ error: "Shift tidak ditemukan." });
      const weekHours = (
        db
          .prepare(
            `SELECT COALESCE(SUM(sh.max_hours), 0) as h
             FROM shift_rosters sr JOIN shifts sh ON sh.id = sr.shift_id
             WHERE sr.user_id = ?
               AND sr.roster_date BETWEEN date(?, '-' || ((CAST(strftime('%w', ?) AS INTEGER) + 6) % 7) || ' days')
                                      AND date(?, '+' || (6 - (CAST(strftime('%w', ?) AS INTEGER) + 6) % 7) || ' days')`,
          )
          .get(Number(userId), String(rosterDate), String(rosterDate), String(rosterDate), String(rosterDate)) as { h: number }
      ).h;
      if (weekHours + Number(shiftRow.max_hours) > MAX_WEEKLY_SHIFT_HOURS) {
        return res.status(422).json({
          error: `Batas jam kerja mingguan (${MAX_WEEKLY_SHIFT_HOURS} jam) terlampaui untuk petugas ini.`,
        });
      }

      const result = db
        .prepare(
          `INSERT INTO shift_rosters (company_id, site_id, user_id, shift_id, roster_date) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(companyId, Number(siteId), Number(userId), Number(shiftId), String(rosterDate));
      res.status(201).json({ id: result.lastInsertRowid });
    },
  );

  // Ronde patroli terjadwal, perintah patroli, notifikasi & eskalasi.
  registerPatrolRounds({
    cakupanBaca,
    app,
    db,
    requireAuth,
    requirePermission,
    resolveCompanyScope,
    logAudit,
    broadcastToCompany,
  });

  // Aktivitas Tim: peringatan otomatis, timeline, skor & heatmap.
  registerTeamInsights({ app, db, requireAuth, requirePermission, resolveCompanyScope, cakupanBaca });

  // Daftar personel: kehadiran harian (sheet di peta) & personel terdaftar PT.
  registerPersonel({
    app,
    db,
    requireAuth,
    requirePermission,
    resolveCompanyScope,
    punyaIzin: (req, izin) =>
      getEffectivePermissions(permissionCompanyId(req), req.user!.role)[izin] === true,
  });

  // Alat Perbaikan khusus Super Admin: diagnosa & perbaiki kendala akun tanpa ubah kode.
  registerPerbaikan({
    app,
    db,
    requireAuth,
    requireSuperAdmin: requireRole("super_admin"),
    logAudit,
    sandiAwal: SANDI_AWAL_BAKU,
  });

  // Pembaruan aplikasi dari VPS: bundel web otomatis + tombol Update APK.
  registerPembaruan({ app, requireAuth, requireSuperAdmin: requireRole("super_admin"), logAudit });

  // Atensi resmi di chat (hanya Danru/Admin/Owner) + tanda "sudah dibaca".
  registerChatAttention({ app, db, requireAuth, requirePermission, resolveCompanyScope, broadcastToCompany });

  /**
   * Memastikan shift dengan kode tertentu ada di PT (dipakai Jadwal Berpola,
   * Import Jadwal, dan Shift Standar Cakra). Shift yang sudah ada TIDAK diubah
   * jamnya; shift baru dibuat lengkap (lintas tengah malam, aktif, versi jam)
   * supaya langsung bisa dipakai absen.
   */
  function pastikanShiftPt(
    companyId: number,
    defs: Map<string, { name: string; start: string; end: string; hours: number }>,
    actorName: string,
  ): Map<string, number> {
    const findShift = db.prepare(`SELECT id FROM shifts WHERE company_id = ? AND code = ?`);
    const insertShift = db.prepare(
      `INSERT INTO shifts (company_id, code, name, start_time, end_time, max_hours,
                           crosses_midnight, is_active, created_at, updated_at, updated_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'), ?)`,
    );
    const insertShiftVersion = db.prepare(
      `INSERT INTO shift_versions
         (company_id, shift_id, effective_from, start_time, end_time, max_hours,
          break_minutes, crosses_midnight, wage_multiplier, created_by_name)
       VALUES (?, ?, '1970-01-01', ?, ?, ?, 0, ?, 1.0, ?)
       ON CONFLICT(shift_id, effective_from) DO NOTHING`,
    );
    const shiftIds = new Map<string, number>();
    for (const [code, def] of defs) {
      const found = findShift.get(companyId, code) as { id: number } | undefined;
      const lintasTengahMalam = melewatiTengahMalam(def.start, def.end) ? 1 : 0;
      const shiftId = found
        ? found.id
        : Number(
            insertShift.run(companyId, code, def.name, def.start, def.end, def.hours, lintasTengahMalam, actorName)
              .lastInsertRowid,
          );
      // Versi jam dipastikan ada untuk shift baru MAUPUN shift lama yang
      // belum punya (mis. dibuat sebelum Modul 2).
      insertShiftVersion.run(companyId, shiftId, def.start, def.end, def.hours, lintasTengahMalam, actorName);
      shiftIds.set(code, shiftId);
    }
    return shiftIds;
  }

  /**
   * Shift standar sesuai keterangan jadwal Cakra (P, S, M, 12P, 12M).
   * Dipakai mode absen MANUAL: karyawan memilih salah satu shift ini.
   * Shift yang kodenya sudah ada tidak diubah; yang nonaktif diaktifkan lagi.
   */
  const SHIFT_STANDAR_CAKRA = new Map([
    ["PREG", { name: "P · Pagi Reguler (08.00–16.00)", start: "08:00", end: "16:00", hours: 8 }],
    ["SIANG", { name: "S · Sore (15.00–23.00)", start: "15:00", end: "23:00", hours: 8 }],
    ["MALAM", { name: "M · Malam (23.00–07.00)", start: "23:00", end: "07:00", hours: 8 }],
    ["P12", { name: "12P · Pagi 12 Jam (07.00–19.00)", start: "07:00", end: "19:00", hours: 12 }],
    ["M12", { name: "12M · Malam 12 Jam (19.00–07.00)", start: "19:00", end: "07:00", hours: 12 }],
  ]);
  app.post(
    "/api/shifts/standar",
    requireAuth,
    requirePermission("shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const sebelum = new Set(
        (db.prepare(`SELECT code FROM shifts WHERE company_id = ?`).all(companyId) as Array<{ code: string }>).map((r) => r.code),
      );
      const ids = db.transaction(() => {
        const hasil = pastikanShiftPt(companyId, SHIFT_STANDAR_CAKRA, req.user!.full_name);
        const aktifkan = db.prepare(`UPDATE shifts SET is_active = 1, updated_at = datetime('now') WHERE id = ? AND is_active = 0`);
        for (const id of hasil.values()) aktifkan.run(id);
        return hasil;
      })();
      const dibuat = Array.from(ids.keys()).filter((k) => !sebelum.has(k));
      logAudit(companyId, req.user, "SHIFT_STANDAR_DIPASANG", "company", companyId,
        `Shift standar Cakra dipasang; baru: ${dibuat.join(", ") || "-"}`);
      res.status(201).json({ dibuat, sudahAda: Array.from(ids.keys()).filter((k) => sebelum.has(k)) });
    },
  );

  /**
   * Simpan jadwal berpola (mingguan/bulanan) sekaligus.
   * body: { siteId, shiftDefs: [{code,name,start,end,hours}], entries: [{userId, date, code|null}], replaceExisting }
   * code null = libur. Roster yang sudah terkait pengajuan tukar shift tidak diubah.
   */
  app.post(
    "/api/shifts/rosters/bulk",
    requireAuth,
    requirePermission("shifts.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { siteId, shiftDefs, entries, replaceExisting, patternName } = req.body || {};
      const site = db
        .prepare(`SELECT id FROM sites WHERE id = ? AND company_id = ?`)
        .get(Number(siteId), companyId);
      if (!site) return res.status(400).json({ error: "Site tidak valid." });
      if (!Array.isArray(entries) || entries.length === 0 || entries.length > 3200) {
        return res.status(400).json({ error: "Data jadwal kosong atau terlalu banyak." });
      }
      if (!Array.isArray(shiftDefs) || shiftDefs.length === 0 || shiftDefs.length > 10) {
        return res.status(400).json({ error: "Definisi shift tidak valid." });
      }

      const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
      const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
      const defs = new Map<string, { name: string; start: string; end: string; hours: number }>();
      for (const def of shiftDefs) {
        const code = String(def?.code || "").toUpperCase();
        const hours = Number(def?.hours);
        if (
          !/^[A-Z0-9]{2,8}$/.test(code) ||
          !TIME_RE.test(String(def?.start)) ||
          !TIME_RE.test(String(def?.end)) ||
          !(hours >= 1 && hours <= 16)
        ) {
          return res.status(400).json({ error: `Definisi shift ${code || "?"} tidak valid.` });
        }
        defs.set(code, {
          name: String(def?.name || code).slice(0, 60),
          start: String(def.start),
          end: String(def.end),
          hours,
        });
      }

      const dates = new Set<string>();
      const userIds = new Set<number>();
      for (const entry of entries) {
        const date = String(entry?.date || "");
        const code = entry?.code == null ? null : String(entry.code).toUpperCase();
        if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
          return res.status(400).json({ error: `Tanggal ${date} tidak valid.` });
        }
        if (code !== null && !defs.has(code)) {
          return res.status(400).json({ error: `Kode shift ${code} tidak dikenal.` });
        }
        dates.add(date);
        userIds.add(Number(entry?.userId));
      }
      const sortedDates = Array.from(dates).sort();
      const spanDays =
        (Date.parse(sortedDates[sortedDates.length - 1]) - Date.parse(sortedDates[0])) / 86_400_000;
      if (spanDays > 62) {
        return res.status(400).json({ error: "Periode jadwal maksimal 2 bulan sekali simpan." });
      }

      const idList = Array.from(userIds);
      const validUsers = new Set(
        (
          db
            .prepare(
              `SELECT id FROM users WHERE company_id = ? AND role IN ('guard','supervisor')
                 AND approval_status = 'approved' AND id IN (${idList.map(() => "?").join(",")})`,
            )
            .all(companyId, ...idList) as Array<{ id: number }>
        ).map((u) => u.id),
      );
      if (validUsers.size !== idList.length) {
        return res.status(400).json({ error: "Ada personel yang tidak valid untuk perusahaan ini." });
      }

      const summary = { created: 0, updated: 0, removed: 0, skipped: 0, locked: 0 };
      const findRoster = db.prepare(
        `SELECT id, shift_id, site_id FROM shift_rosters WHERE user_id = ? AND roster_date = ?`,
      );
      const hasSwap = db.prepare(`SELECT 1 FROM shift_swaps WHERE roster_id = ? LIMIT 1`);
      const insertRoster = db.prepare(
        `INSERT INTO shift_rosters (company_id, site_id, user_id, shift_id, roster_date) VALUES (?, ?, ?, ?, ?)`,
      );
      const updateRoster = db.prepare(`UPDATE shift_rosters SET shift_id = ?, site_id = ? WHERE id = ?`);
      const deleteRoster = db.prepare(`DELETE FROM shift_rosters WHERE id = ?`);

      db.transaction(() => {
        const shiftIds = pastikanShiftPt(companyId, defs, req.user!.full_name);
        // Shift yang dijadwalkan harus aktif; kalau tidak, petugas tidak bisa
        // memilihnya saat absen walau sudah ada di jadwal.
        const aktifkanShift = db.prepare(`UPDATE shifts SET is_active = 1, updated_at = datetime('now') WHERE id = ? AND is_active = 0`);
        for (const id of shiftIds.values()) aktifkanShift.run(id);
        for (const entry of entries) {
          const userId = Number(entry.userId);
          const date = String(entry.date);
          const code = entry.code == null ? null : String(entry.code).toUpperCase();
          const existing = findRoster.get(userId, date) as
            | { id: number; shift_id: number; site_id: number }
            | undefined;
          if (!existing) {
            if (code) {
              insertRoster.run(companyId, Number(siteId), userId, shiftIds.get(code), date);
              summary.created += 1;
            }
            continue;
          }
          if (!replaceExisting) {
            summary.skipped += 1;
            continue;
          }
          if (hasSwap.get(existing.id)) {
            summary.locked += 1;
            continue;
          }
          if (code) {
            const shiftId = shiftIds.get(code)!;
            if (existing.shift_id === shiftId && existing.site_id === Number(siteId)) {
              summary.skipped += 1;
            } else {
              updateRoster.run(shiftId, Number(siteId), existing.id);
              summary.updated += 1;
            }
          } else {
            deleteRoster.run(existing.id);
            summary.removed += 1;
          }
        }
        logAudit(
          companyId,
          req.user,
          "SHIFT_PATTERN_APPLIED",
          "site",
          Number(siteId),
          `Pola ${String(patternName || "kustom").slice(0, 80)} ${sortedDates[0]} s/d ${
            sortedDates[sortedDates.length - 1]
          } untuk ${idList.length} personel: ${summary.created} baru, ${summary.updated} diubah, ${summary.removed} dihapus.`,
        );
      })();

      res.status(201).json(summary);
    },
  );

  app.post(
    "/api/shifts/swaps",
    requireAuth,
    requirePermission("shifts.swap"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
    const { targetUserId, rosterId, reason } = req.body || {};
    if (!targetUserId || !rosterId || !String(reason || "").trim()) {
      return res.status(400).json({ error: "Lengkapi target petugas, jadwal, dan alasan." });
    }
    const roster = db
      .prepare(
        `SELECT sr.id, sr.user_id, sr.roster_date, sh.code, sh.name, sh.start_time, sh.end_time
           FROM shift_rosters sr JOIN shifts sh ON sh.id = sr.shift_id
          WHERE sr.id = ? AND sr.company_id = ?`,
      )
      .get(Number(rosterId), companyId) as
      | { id: number; user_id: number; roster_date: string; code: string; name: string; start_time: string; end_time: string }
      | undefined;
    if (!roster) return res.status(404).json({ error: "Jadwal tidak ditemukan." });
    // Petugas hanya boleh menukar jadwalnya sendiri; pengelola shift boleh
    // mengajukan atas nama petugas.
    const bolehKelola = Boolean(getEffectivePermissions(permissionCompanyId(req), req.user!.role)["shifts.manage"]);
    if (roster.user_id !== req.user!.id && !bolehKelola) {
      return res.status(403).json({ error: "Anda hanya dapat mengajukan tukar untuk jadwal Anda sendiri." });
    }
    // Aturan H-1: diajukan paling lambat n hari sebelum tanggal jadwal.
    const minHari = batasTukarShift(companyId);
    const batasTanggal = jakartaDateIso(minHari);
    if (roster.roster_date < batasTanggal) {
      return res.status(422).json({
        error:
          minHari > 0
            ? `Tukar shift wajib diajukan paling lambat H-${minHari} (jadwal ${roster.roster_date}; paling cepat untuk tanggal ${batasTanggal}).`
            : "Jadwal yang sudah lewat tidak bisa ditukar.",
        code: "TUKAR_TERLAMBAT",
      });
    }
    const target = db
      .prepare(
        `SELECT id, full_name FROM users WHERE id = ? AND company_id = ? AND approval_status = 'approved'`,
      )
      .get(Number(targetUserId), companyId) as { id: number; full_name: string } | undefined;
    if (!target) return res.status(400).json({ error: "Petugas pengganti tidak ditemukan di PT ini." });
    if (target.id === roster.user_id) {
      return res.status(400).json({ error: "Petugas pengganti tidak boleh sama dengan pemilik jadwal." });
    }
    const sudahAda = db
      .prepare(`SELECT 1 FROM shift_swaps WHERE roster_id = ? AND status = 'pending' LIMIT 1`)
      .get(roster.id);
    if (sudahAda) {
      return res.status(409).json({ error: "Jadwal ini sudah punya pengajuan tukar yang menunggu persetujuan." });
    }
    const jadwalTarget = db
      .prepare(
        `SELECT sh.code, sh.name, sh.start_time, sh.end_time FROM shift_rosters sr JOIN shifts sh ON sh.id = sr.shift_id
          WHERE sr.user_id = ? AND sr.roster_date = ? AND sr.company_id = ?`,
      )
      .get(target.id, roster.roster_date, companyId) as
      | { code: string; name: string; start_time: string; end_time: string }
      | undefined;
    const result = db
      .prepare(
        `INSERT INTO shift_swaps (company_id, requester_id, target_user_id, roster_id, reason, requester_shift, target_shift)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        companyId,
        roster.user_id,
        target.id,
        roster.id,
        String(reason).trim(),
        labelShiftRoster(roster),
        labelShiftRoster(jadwalTarget),
      );
    logAudit(
      companyId,
      req.user,
      "SHIFT_SWAP_REQUESTED",
      "shift_swap",
      Number(result.lastInsertRowid),
      `Tukar shift ${roster.roster_date}: ${labelShiftRoster(roster)} ⇄ ${target.full_name} ${labelShiftRoster(jadwalTarget)}`,
    );
    broadcastToCompany(companyId, "approval:new", {
      type: "tukar_shift",
      id: result.lastInsertRowid,
    });
    res.status(201).json({ id: result.lastInsertRowid });
  });

  app.patch(
    "/api/shifts/swaps/:id",
    requireAuth,
    requirePermission("shifts.approve"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { status } = req.body || {};
      if (!["approved", "rejected"].includes(status)) {
        return res.status(400).json({ error: "Status tidak valid." });
      }
      const swap = db
        .prepare(`SELECT * FROM shift_swaps WHERE id = ? AND company_id = ?`)
        .get(Number(req.params.id), companyId) as
        | { id: number; target_user_id: number; roster_id: number; status: string }
        | undefined;
      if (!swap) return res.status(404).json({ error: "Pengajuan tukar shift tidak ditemukan." });
      if (swap.status !== "pending") {
        return res.status(409).json({ error: "Pengajuan ini sudah diproses sebelumnya." });
      }
      if (status === "approved") {
        const tgl = db.prepare(`SELECT roster_date FROM shift_rosters WHERE id = ?`).get(swap.roster_id) as
          | { roster_date: string }
          | undefined;
        if (tgl && tgl.roster_date < jakartaDateIso()) {
          return res.status(422).json({ error: "Tanggal jadwal sudah lewat; pengajuan tidak bisa disetujui lagi." });
        }
      }

      db.transaction(() => {
        db.prepare(
          `UPDATE shift_swaps SET status = ?, approved_by_name = ?, decided_at = datetime('now') WHERE id = ?`,
        ).run(status, req.user!.full_name, swap.id);
        if (status === "approved") {
          /*
           * Tabel jadwal punya UNIQUE(user_id, roster_date). Dulu persetujuan
           * hanya mengganti user_id jadwal pemohon menjadi petugas tujuan; bila
           * petugas tujuan SUDAH punya jadwal di tanggal itu, INSERT/UPDATE
           * melanggar UNIQUE dan pengguna melihat "Terjadi kesalahan di server".
           * Tukar shift yang benar adalah saling bertukar: jadwal pemohon dan
           * jadwal tujuan bertukar shift & site (kepemilikan baris tetap, jadi
           * UNIQUE aman). Bila tujuan libur di tanggal itu, jadwal dipindahkan.
           */
          const mine = db
            .prepare(`SELECT id, site_id, shift_id, roster_date FROM shift_rosters WHERE id = ? AND company_id = ?`)
            .get(swap.roster_id, companyId) as
            | { id: number; site_id: number; shift_id: number; roster_date: string }
            | undefined;
          if (!mine) {
            throw Object.assign(new Error("Jadwal pada pengajuan ini sudah tidak ada, sehingga tidak bisa disetujui."), { galatPengguna: true });
          }
          const theirs = db
            .prepare(
              `SELECT id, site_id, shift_id FROM shift_rosters
                 WHERE user_id = ? AND roster_date = ? AND company_id = ?`,
            )
            .get(swap.target_user_id, mine.roster_date, companyId) as
            | { id: number; site_id: number; shift_id: number }
            | undefined;
          if (theirs) {
            const setRoster = db.prepare(`UPDATE shift_rosters SET site_id = ?, shift_id = ? WHERE id = ?`);
            setRoster.run(theirs.site_id, theirs.shift_id, mine.id);
            setRoster.run(mine.site_id, mine.shift_id, theirs.id);
          } else {
            db.prepare(`UPDATE shift_rosters SET user_id = ? WHERE id = ?`).run(
              swap.target_user_id,
              mine.id,
            );
          }
        }
      })();

      logAudit(
        companyId,
        req.user,
        `SHIFT_SWAP_${status.toUpperCase()}`,
        "shift_swap",
        swap.id,
        `Tukar shift ${status}`,
      );
      res.json({ ok: true });
    },
  );

  // ==================== PAYROLL, BPJS, PPH 21 TER & KASBON ====================
  app.get(
    "/api/payroll",
    requireAuth,
    requirePermission("payroll.self", "payroll.view_all", "payroll.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const permissions = getEffectivePermissions(
        permissionCompanyId(req),
        req.user!.role,
      );
      const canViewAllSlips =
        permissions["payroll.view_all"] === true || permissions["payroll.manage"] === true;
      const canViewAllKasbon = permissions["kasbon.view_all"] === true;
      const periods = db
        .prepare(`SELECT * FROM payroll_periods WHERE company_id = ? ORDER BY period_month DESC`)
        .all(companyId);

      const periodId = req.query.periodId
        ? Number(req.query.periodId)
        : (periods[0] as { id: number } | undefined)?.id || null;

      const slips = periodId
        ? (
            db
              .prepare(
                `SELECT ps.*, u.full_name, u.nik, u.ptkp_status, u.role
                 FROM payroll_slips ps JOIN users u ON u.id = ps.user_id
                 WHERE ps.payroll_period_id = ? ${canViewAllSlips ? "" : "AND ps.user_id = ?"}`,
              )
              .all(...(canViewAllSlips ? [periodId] : [periodId, req.user!.id])) as Array<
              Record<string, unknown>
            >
          ).map((r) => ({ ...r, nik: maskNik(String(r.nik || "")) }))
        : [];

      const bpjsConfigs = db
        .prepare(`SELECT * FROM bpjs_configs WHERE company_id = ?`)
        .all(companyId);
      const terConfigs = db
        .prepare(`SELECT * FROM tax_ter_configs ORDER BY ter_category, min_gross ASC`)
        .all();
      const kasbons = db
        .prepare(
          `SELECT ca.*, u.full_name, u.role
           FROM cash_advances ca JOIN users u ON u.id = ca.user_id
           WHERE ca.company_id = ? ${canViewAllKasbon ? "" : "AND ca.user_id = ?"}
           ORDER BY ca.id DESC`,
        )
        .all(...(canViewAllKasbon ? [companyId] : [companyId, req.user!.id]));

      res.json({ periods, slips, bpjsConfigs, terConfigs, kasbons });
    },
  );

  app.post(
    "/api/payroll/process",
    requireAuth,
    requirePermission("payroll.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const periodMonth = String(req.body?.periodMonth || "2026-11");

      let period = db
        .prepare(`SELECT * FROM payroll_periods WHERE company_id = ? AND period_month = ?`)
        .get(companyId, periodMonth) as
        | { id: number; status: string }
        | undefined;

      if (period && period.status === "locked") {
        return res.status(409).json({
          error: `Periode ${periodMonth} sudah dikunci (locked) dan tidak dapat dihitung ulang.`,
        });
      }

      const employees = db
        .prepare(
          `SELECT id, full_name, ptkp_status, base_salary, fixed_allowance
           FROM users WHERE company_id = ? AND role IN ('guard','supervisor','company_admin') AND approval_status = 'approved'`,
        )
        .all(companyId) as Array<{
        id: number;
        full_name: string;
        ptkp_status: string;
        base_salary: number;
        fixed_allowance: number;
      }>;

      const processTx = db.transaction(() => {
        if (!period) {
          const r = db
            .prepare(
              `INSERT INTO payroll_periods (company_id, period_month, status) VALUES (?, ?, 'draft')`,
            )
            .run(companyId, periodMonth);
          period = { id: Number(r.lastInsertRowid), status: "draft" };
        } else {
          db.prepare(`DELETE FROM payroll_slips WHERE payroll_period_id = ?`).run(
            period.id,
          );
        }

        for (const emp of employees) {
          const activeKasbon = db
            .prepare(
              `SELECT id, amount, installments, remaining_balance, approved_amount, approved_installments
               FROM cash_advances WHERE company_id = ? AND user_id = ? AND status = 'approved' AND remaining_balance > 0
               ORDER BY id ASC LIMIT 1`,
            )
            .get(companyId, emp.id) as
            | {
                id: number;
                amount: number;
                installments: number;
                remaining_balance: number;
                approved_amount?: number | null;
                approved_installments?: number | null;
              }
            | undefined;

          const approvedAmount = Number(activeKasbon?.approved_amount || activeKasbon?.amount || 0);
          const approvedInstallments = Number(
            activeKasbon?.approved_installments || activeKasbon?.installments || 1,
          );
          const installmentAmt = activeKasbon
            ? Math.min(
                Number(activeKasbon.remaining_balance),
                Math.round(approvedAmount / Math.max(1, approvedInstallments)),
              )
            : 0;

          const lateDays = (
            db
              .prepare(
                `SELECT COUNT(*) as c FROM attendance_logs WHERE user_id = ? AND status = 'terlambat'`,
              )
              .get(emp.id) as { c: number }
          ).c;

          const overtimeHours =
            (
              db
                .prepare(
                  `SELECT COUNT(*) as c FROM attendance_logs WHERE user_id = ? AND status = 'lembur'`,
                )
                .get(emp.id) as { c: number }
            ).c * 3;

          const calc = calculateEmployeePayroll(db, {
            companyId,
            baseSalary: emp.base_salary,
            fixedAllowance: emp.fixed_allowance,
            mealTransportAllowance: 650000,
            overtimeHours,
            lateDays,
            absentDays: 0,
            ptkpStatus: emp.ptkp_status,
            activeKasbonInstallment: installmentAmt,
          });

          db.prepare(
            `INSERT INTO payroll_slips (payroll_period_id, user_id, base_salary, allowances, overtime_pay, late_deduction, bpjs_employee, bpjs_company, pph21_ter, ter_category, ter_rate_percent, kasbon_deduction, net_salary)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            period.id,
            emp.id,
            calc.baseSalary,
            calc.allowances,
            calc.overtimePay,
            calc.lateDeduction,
            calc.bpjsEmployee,
            calc.bpjsCompany,
            calc.pph21Ter,
            calc.terCategory,
            calc.terRatePercent,
            calc.kasbonDeduction,
            calc.netSalary,
          );
        }
        return period.id;
      });

      const periodId = processTx();
      logAudit(
        companyId,
        req.user,
        "PAYROLL_PROCESSED",
        "payroll_period",
        periodId,
        `Memproses payroll ${periodMonth} untuk ${employees.length} personel.`,
      );
      res.status(201).json({ periodId, employeeCount: employees.length });
    },
  );

  app.post(
    "/api/payroll/periods/:id/lock",
    requireAuth,
    requirePermission("payroll.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const periodId = Number(req.params.id);
      const period = db
        .prepare(`SELECT * FROM payroll_periods WHERE id = ? AND company_id = ?`)
        .get(periodId, companyId) as { id: number; status: string; period_month: string } | undefined;
      if (!period) return res.status(404).json({ error: "Periode payroll tidak ditemukan." });
      if (period.status === "locked") {
        return res.status(409).json({ error: "Periode sudah terkunci." });
      }

      db.transaction(() => {
        db.prepare(
          `UPDATE payroll_periods SET status = 'locked', locked_at = datetime('now'), locked_by_name = ? WHERE id = ?`,
        ).run(req.user!.full_name, periodId);

        // Apply kasbon balance deduction permanently upon lock
        const slips = db
          .prepare(`SELECT user_id, kasbon_deduction FROM payroll_slips WHERE payroll_period_id = ? AND kasbon_deduction > 0`)
          .all(periodId) as Array<{ user_id: number; kasbon_deduction: number }>;
        for (const s of slips) {
          const ka = db
            .prepare(
              `SELECT id, remaining_balance FROM cash_advances WHERE company_id = ? AND user_id = ? AND status = 'approved' AND remaining_balance > 0 ORDER BY id ASC LIMIT 1`,
            )
            .get(companyId, s.user_id) as { id: number; remaining_balance: number } | undefined;
          if (ka) {
            const nextBal = Math.max(0, ka.remaining_balance - s.kasbon_deduction);
            db.prepare(
              `UPDATE cash_advances SET remaining_balance = ?, status = ? WHERE id = ?`,
            ).run(nextBal, nextBal === 0 ? "settled" : "approved", ka.id);
          }
        }
      })();

      logAudit(
        companyId,
        req.user,
        "PAYROLL_LOCKED",
        "payroll_period",
        periodId,
        `Periode payroll ${period.period_month} dikunci.`,
      );
      res.json({ ok: true });
    },
  );

  app.put(
    "/api/payroll/bpjs/:id",
    requireAuth,
    requirePermission("payroll.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { employeeRate, companyRate, wageCap } = req.body || {};
      db.prepare(
        `UPDATE bpjs_configs SET employee_rate = ?, company_rate = ?, wage_cap = ? WHERE id = ? AND company_id = ?`,
      ).run(
        Number(employeeRate),
        Number(companyRate),
        wageCap ? Number(wageCap) : null,
        Number(req.params.id),
        companyId,
      );
      logAudit(
        companyId,
        req.user,
        "BPJS_CONFIG_UPDATED",
        "bpjs_config",
        Number(req.params.id),
        "Konfigurasi tarif/plafon BPJS diperbarui.",
      );
      res.json({ ok: true });
    },
  );

  app.put(
    "/api/payroll/ter/:id",
    requireAuth,
    requirePermission("payroll.manage"),
    (req: AuthenticatedRequest, res) => {
      const { ratePercent } = req.body || {};
      db.prepare(`UPDATE tax_ter_configs SET rate_percent = ? WHERE id = ?`).run(
        Number(ratePercent),
        Number(req.params.id),
      );
      logAudit(
        req.user!.company_id,
        req.user,
        "TER_TAX_CONFIG_UPDATED",
        "tax_ter_config",
        Number(req.params.id),
        `Tarif PPh 21 TER diubah menjadi ${ratePercent}%`,
      );
      res.json({ ok: true });
    },
  );

  app.get(
    "/api/kasbon",
    requireAuth,
    requirePermission("kasbon.self", "kasbon.view_all", "kasbon.approve", "kasbon.approve_final"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const permissions = getEffectivePermissions(
        permissionCompanyId(req),
        req.user!.role,
      );
      const canViewAll =
        permissions["kasbon.view_all"] === true ||
        permissions["kasbon.approve"] === true ||
        permissions["kasbon.approve_final"] === true;
      const rows = db
        .prepare(
          `SELECT ca.*, u.full_name, u.base_salary
           FROM cash_advances ca JOIN users u ON u.id = ca.user_id
           WHERE ca.company_id = ? ${canViewAll ? "" : "AND ca.user_id = ?"}
           ORDER BY ca.created_at DESC, ca.id DESC`,
        )
        .all(...(canViewAll ? [companyId] : [companyId, req.user!.id])) as Array<
        Record<string, unknown>
      >;
      const own = db.prepare("SELECT base_salary FROM users WHERE id = ?").get(req.user!.id) as { base_salary?: number } | undefined;
      const activeStatuses = ["pending", "supervisor_approved", "approved"];
      const used = rows.filter((row) => row.user_id === req.user!.id && activeStatuses.includes(String(row.status)))
        .reduce((sum, row) => sum + Number(row.remaining_balance || row.amount || 0), 0);
      res.json({ kasbons: rows, baseSalary: Number(own?.base_salary || 0), usedThisMonth: used });
    },
  );

  app.post(
    "/api/kasbon",
    requireAuth,
    requirePermission("kasbon.self"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { amount, installments, reason } = req.body || {};
      const amt = Number(amount);
      const inst = Number(installments) || 1;
      if (!amt || amt <= 0 || amt > 10000000) {
        return res.status(400).json({ error: "Nominal kasbon harus antara Rp 1 s/d limit Rp 10.000.000." });
      }
      const result = db
        .prepare(
          `INSERT INTO cash_advances (company_id, user_id, amount, installments, remaining_balance, reason, status)
           VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
        )
        .run(companyId, req.user!.id, amt, inst, amt, String(reason || "Keperluan mendesak"));
      broadcastToCompany(companyId, "approval:new", {
        type: "kasbon",
        id: result.lastInsertRowid,
      });
      res.status(201).json({ id: result.lastInsertRowid });
    },
  );

  app.patch(
    "/api/kasbon/:id",
    requireAuth,
    requirePermission("kasbon.approve", "kasbon.approve_final"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { status, approvedAmount, approvedInstallments, note } = req.body || {};
      if (!["supervisor_approved", "approved", "rejected"].includes(status)) {
        return res.status(400).json({ error: "Status kasbon tidak valid." });
      }
      const approverPermissions = getEffectivePermissions(
        permissionCompanyId(req),
        req.user!.role,
      );
      const canFinalApprove = approverPermissions["kasbon.approve_final"] === true;
      const canStageApprove = approverPermissions["kasbon.approve"] === true;
      if (status === "approved" && !canFinalApprove) {
        return res.status(403).json({
          error: "Persetujuan final kasbon hanya dapat dilakukan oleh peran dengan izin approval final.",
        });
      }
      if (status !== "approved" && !canStageApprove && !canFinalApprove) {
        return res.status(403).json({
          error: "Peran Anda tidak memiliki izin menyetujui kasbon.",
        });
      }
      const id = Number(req.params.id);
      const current = db
        .prepare(`SELECT * FROM cash_advances WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as Record<string, unknown> | undefined;
      if (!current) {
        return res.status(404).json({ error: "Pengajuan kasbon tidak ditemukan." });
      }

      let finalAmount = Number(approvedAmount);
      let finalInstallments = Number(approvedInstallments);
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        finalAmount = Number(current.approved_amount || current.amount);
      }
      if (!Number.isFinite(finalInstallments) || finalInstallments < 1) {
        finalInstallments = Number(current.approved_installments || current.installments || 1);
      }
      // Approver boleh mengurangi nominal, tidak boleh menambah di atas pengajuan
      // maupun melewati batas sistem.
      finalAmount = Math.min(Math.round(finalAmount), Math.round(Number(current.amount)), 10_000_000);
      finalInstallments = Math.max(1, Math.min(Math.round(finalInstallments), 24));

      const isApproval = status === "approved" || status === "supervisor_approved";
      db.prepare(
        `UPDATE cash_advances
            SET status = ?,
                approved_by_name = ?,
                approved_amount = ?,
                approved_installments = ?,
                approval_note = ?,
                approved_at = ?,
                remaining_balance = ?
          WHERE id = ? AND company_id = ?`,
      ).run(
        status,
        req.user!.full_name,
        isApproval ? finalAmount : null,
        isApproval ? finalInstallments : null,
        note ? String(note).slice(0, 300) : null,
        isApproval ? new Date().toISOString().replace("T", " ").slice(0, 19) : null,
        isApproval ? finalAmount : Number(current.remaining_balance || 0),
        id,
        companyId,
      );
      logAudit(
        companyId,
        req.user,
        `KASBON_${status.toUpperCase()}`,
        "cash_advance",
        id,
        isApproval
          ? `Disetujui ${finalAmount} dalam ${finalInstallments} cicilan (${Math.ceil(finalAmount / finalInstallments)} per periode)`
          : `Status kasbon diperbarui ke ${status}`,
      );
      res.json({
        ok: true,
        approvedAmount: isApproval ? finalAmount : null,
        approvedInstallments: isApproval ? finalInstallments : null,
        installmentPerPeriod: isApproval ? Math.ceil(finalAmount / finalInstallments) : 0,
      });
    },
  );

  // ==================== PAYROLL V2 (SPEC) / MODUL 9 ====================
  function terbilangRupiah(n: number): string {
    const x = Math.max(0, Math.floor(Math.abs(Number(n) || 0)));
    const angka = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
    const toWords = (v: number): string => {
      if (v < 12) return angka[v] || "";
      if (v < 20) return toWords(v - 10) + " belas";
      if (v < 100) return (toWords(Math.floor(v / 10)) + " puluh " + toWords(v % 10)).trim();
      if (v < 200) return ("seratus " + toWords(v - 100)).trim();
      if (v < 1000) return (toWords(Math.floor(v / 100)) + " ratus " + toWords(v % 100)).trim();
      if (v < 2000) return ("seribu " + toWords(v - 1000)).trim();
      if (v < 1000000) return (toWords(Math.floor(v / 1000)) + " ribu " + toWords(v % 1000)).trim();
      if (v < 1000000000) return (toWords(Math.floor(v / 1000000)) + " juta " + toWords(v % 1000000)).trim();
      if (v < 1000000000000) return (toWords(Math.floor(v / 1000000000)) + " miliar " + toWords(v % 1000000000)).trim();
      return String(v);
    };
    return (toWords(x).replace(/\s+/g, " ").trim() || "nol") + " rupiah";
  }

  function getPayrollSettingsRow(companyId: number): any {
    return (db.prepare("SELECT * FROM payroll_settings WHERE company_id = ? ORDER BY id ASC LIMIT 1").get(companyId) as any) || {};
  }

  function loadKomponenForUser(companyId: number, userId: number, siteId: number | null, jabatan: string): Komponen[] {
    const rows = db.prepare(
      "SELECT k.*, o.nilai AS override_nilai, o.aktif AS override_aktif " +
      "FROM payroll_komponen k LEFT JOIN payroll_komponen_karyawan o ON o.komponen_id = k.id AND o.user_id = ? " +
      "WHERE k.company_id = ? AND k.aktif = 1 ORDER BY k.urutan ASC, k.id ASC"
    ).all(userId, companyId) as any[];
    const out: Komponen[] = [];
    for (const r of rows as any[]) {
      if (r.override_aktif === 0) continue;
      const berlaku = String(r.berlaku_untuk || "SEMUA");
      if (berlaku === "JABATAN" && r.berlaku_jabatan && String(r.berlaku_jabatan) !== String(jabatan)) continue;
      if (berlaku === "LOKASI" && r.berlaku_site_id && Number(r.berlaku_site_id) !== Number(siteId || 0)) continue;
      out.push({
        id: Number(r.id), kode: String(r.kode), nama: String(r.nama), tipe: r.tipe, metode: String(r.metode),
        nilai: r.override_nilai != null ? Number(r.override_nilai) : Number(r.nilai || 0),
        dasar: r.dasar ?? null, batas_upah: r.batas_upah != null ? Number(r.batas_upah) : null,
        pemicu: r.pemicu ?? null, ambang: r.ambang != null ? Number(r.ambang) : null, urutan: Number(r.urutan || 0),
      });
    }
    return out;
  }

  function ptkpToTerCategory(ptkpStatus: string) {
    const s = String(ptkpStatus || 'TK/0').toUpperCase().replace(/\\s/g,'');
    if (['TK/0','TK/1','K/0'].includes(s)) return 'A';
    if (['TK/2','TK/3','K/1','K/2'].includes(s)) return 'B';
    return 'C';
  }
  function pph21TerFor(gross: number, ptkpStatus: string) {
    try {
      const cat = ptkpToTerCategory(ptkpStatus);
      const row = db.prepare(
        "SELECT rate_percent FROM tax_ter_configs WHERE ter_category=? AND ? >= min_gross AND ? <= max_gross ORDER BY min_gross DESC LIMIT 1"
      ).get(cat, gross, gross) as any;
      const rate = Number((row as any)?.rate_percent || 0);
      return Math.round(gross * (rate / 100));
    } catch { return 0; }
  }

  /**
   * Membaca waktu dari kolom absensi.
   *
   * Nilainya tersimpan sebagai "YYYY-MM-DD HH:MM:SS" (waktu server). Dibaca
   * sebagai UTC secara eksplisit supaya kedua ujungnya ditafsirkan dengan
   * aturan yang sama; `new Date("...")` pada bentuk berspasi ditafsirkan
   * sebagai waktu lokal oleh Node dan hasilnya bisa bergeser saat server dan
   * data berada di zona berbeda.
   */
  function waktuAbsen(nilai: unknown): number {
    const teks = String(nilai || "").trim();
    if (!teks) return Number.NaN;
    const iso = teks.includes("T") ? teks : teks.replace(" ", "T");
    return Date.parse(/[Zz]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`);
  }

  /** "HH:MM" menjadi jumlah menit sejak tengah malam; null bila tidak terbaca. */
  function menitJam(nilai: unknown): number | null {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(nilai || "").trim());
    if (!m) return null;
    const jam = Number(m[1]);
    const menit = Number(m[2]);
    if (!Number.isFinite(jam) || !Number.isFinite(menit)) return null;
    return jam * 60 + menit;
  }

  /**
   * Jam lembur satu hari, DIBOBOT dengan pengali upah shift.
   *
   * Sebelumnya lembur dihitung sebagai "jam kerja di atas 8". Itu keliru untuk
   * perusahaan jaga: shift satpam lazim 12 jam, sehingga setiap hari kerja
   * normal otomatis menghasilkan 4 jam lembur — dan pada shift 09.00-17.00
   * dengan istirahat satu jam, jam istirahat ikut terhitung lembur.
   *
   * Yang benar: lembur adalah selisih waktu kerja NYATA terhadap durasi shift
   * yang DIJADWALKAN, setelah istirahat dipotong. Durasi jadwal diambil dari
   * kolom shift yang memang sudah disalin ke setiap baris absensi.
   *
   * Bila baris absensi lama tidak punya data shift, dipakai 8 jam seperti
   * perilaku sebelumnya — supaya periode lama tetap dapat dihitung ulang dan
   * hasilnya tidak berubah tanpa alasan.
   */
  function jamLemburSatuHari(l: any): number {
    const masuk = waktuAbsen(l?.check_in_at);
    const pulang = waktuAbsen(l?.check_out_at);
    if (!Number.isFinite(masuk) || !Number.isFinite(pulang)) return 0;
    const jamKerja = (pulang - masuk) / 3_600_000;
    if (!(jamKerja > 0)) return 0;

    const istirahat = Math.max(0, Number(l?.shift_break_minutes) || 0) / 60;
    const mulai = menitJam(l?.shift_start_time);
    const selesai = menitJam(l?.shift_end_time);
    let jamJadwal = 8;
    if (mulai !== null && selesai !== null) {
      let durasi = selesai - mulai;
      // Shift malam melewati tengah malam: 23:00-07:00 bernilai negatif.
      if (durasi <= 0 || Number(l?.shift_crosses_midnight) === 1) durasi += 24 * 60;
      if (durasi > 0) jamJadwal = durasi / 60;
    }
    jamJadwal = Math.max(0, jamJadwal - istirahat);

    const lembur = jamKerja - istirahat - jamJadwal;
    if (!(lembur > 0)) return 0;
    const pengali = Number(l?.shift_wage_multiplier) > 0 ? Number(l.shift_wage_multiplier) : 1;
    return lembur * pengali;
  }

  function buildRekap(companyId: number, userId: number, _bulan: string, _tahun: number, cutoffMulai: string, cutoffSelesai: string) {
    const logs = db.prepare(
      "SELECT status, check_in_at, check_out_at, shift_code, shift_name, shift_start_time, shift_end_time, " +
      "shift_break_minutes, shift_crosses_midnight, shift_wage_multiplier FROM attendance_logs " +
      "WHERE company_id = ? AND user_id = ? AND attendance_date >= ? AND attendance_date <= ?"
    ).all(companyId, userId, cutoffMulai, cutoffSelesai) as any[];
    let hari_hadir=0, hari_tidak_hadir=0, kali_terlambat=0, kali_pulang_cepat=0, kali_lupa_absen=0;
    let jam_lembur_terbobot=0, kali_shift_malam=0;
    for (const l of logs as any[]) {
      const st = String((l as any).status || "").toLowerCase();
      const isHadir = !!(l as any).check_in_at && !st.includes("tidak hadir") && st !== "absent" && st !== "alpha" && st !== "alpa";
      if (isHadir) hari_hadir += 1; else hari_tidak_hadir += 1;
      if (st.includes("telat") || st.includes("terlambat") || st === "late") kali_terlambat += 1;
      if (st.includes("pulang cepat") || st.includes("early")) kali_pulang_cepat += 1;
      if (st.includes("lupa")) kali_lupa_absen += 1;
      const shiftText = (((l as any).shift_code || "") + " " + ((l as any).shift_name || "")).toLowerCase();
      if (shiftText.includes("malam") || shiftText.includes("night")) kali_shift_malam += 1;
      jam_lembur_terbobot += jamLemburSatuHari(l);
    }
    let hari_cuti=0, hari_izin=0, hari_sakit=0, kali_izin_setengah_hari=0, kali_izin_tengah_jam=0;
    try {
      const leaves = db.prepare(
        "SELECT leave_type, start_date, end_date FROM leave_requests WHERE company_id = ? AND user_id = ? " +
        "AND status IN ('approved','disetujui') AND NOT (end_date < ? OR start_date > ?)"
      ).all(companyId, userId, cutoffMulai, cutoffSelesai);
      for (const lv of leaves) {
        const t = String((lv as any).leave_type || "").toLowerCase();
        const a = new Date((lv as any).start_date + "T00:00:00Z").getTime();
        const b = new Date((lv as any).end_date + "T00:00:00Z").getTime();
        const days = Math.max(1, Math.round((b - a) / 86400000) + 1);
        if (t.includes("cuti")) hari_cuti += days;
        else if (t.includes("sakit")) hari_sakit += days;
        else if (t.includes("setengah")) { hari_izin += days; kali_izin_setengah_hari += days; }
        else if (t.includes("tengah")) { hari_izin += days; kali_izin_tengah_jam += days; }
        else hari_izin += days;
      }
    } catch {}
    let persen_checkpoint = 0;
    try {
      const pr = db.prepare(
        "SELECT COUNT(*) as total, SUM(CASE WHEN status='on_time' OR status='completed' OR status='valid' THEN 1 ELSE 0 END) as ok " +
        "FROM patrol_logs WHERE company_id = ? AND user_id = ? AND scanned_at >= ? AND scanned_at <= ?"
      ).get(companyId, userId, cutoffMulai + " 00:00:00", cutoffSelesai + " 23:59:59") as any;
      const total = Number((pr as any)?.total || 0); const ok = Number((pr as any)?.ok || 0);
      persen_checkpoint = total > 0 ? (ok / total) * 100 : 0;
    } catch {}
    return { hari_hadir, hari_tidak_hadir, hari_cuti, hari_izin, hari_sakit, kali_terlambat, kali_pulang_cepat, kali_lupa_absen,
      kali_izin_setengah_hari, kali_izin_tengah_jam, kali_shift_malam,
      jam_lembur_terbobot: Math.round(jam_lembur_terbobot * 100) / 100, persen_checkpoint: Math.round(persen_checkpoint * 100) / 100 };
  }

  /**
   * Cicilan kasbon yang dipotong satu periode, untuk satu karyawan.
   *
   * Dua cacat yang diperbaiki di sini:
   *
   *  1. **Kasbon kedua dulu terabaikan.** Query lama memakai
   *     "ORDER BY id ASC LIMIT 1", jadi karyawan dengan dua kasbon berjalan
   *     hanya dipotong satu. Sisanya tidak pernah tertagih.
   *  2. **THP bisa menjadi negatif.** Tidak ada batas sama sekali, padahal
   *     pengaturan `batas_maksimal_kasbon_persen` sudah disediakan dan tidak
   *     pernah dipakai. Sekarang total cicilan dijepit ke persentase itu dari
   *     pendapatan periode berjalan. Sisa yang tidak tertagih tetap menempel
   *     sebagai saldo kasbon dan tertagih periode berikutnya — lebih baik
   *     tagihan mundur sebulan daripada satpam menerima slip bernilai minus.
   *
   * Rinciannya dikembalikan agar finalisasi memotong saldo pada kasbon yang
   * sama persis dengan yang diperhitungkan saat slip dibuat.
   */
  function cicilanKasbon(companyId: number, userId: number, batasRupiah: number) {
    const daftar = db
      .prepare(
        `SELECT id, remaining_balance, amount, installments, approved_amount, approved_installments
           FROM cash_advances
          WHERE company_id = ? AND user_id = ? AND status = 'approved' AND remaining_balance > 0
          ORDER BY id ASC`,
      )
      .all(companyId, userId) as Array<any>;

    const batas = Number.isFinite(batasRupiah) && batasRupiah > 0 ? Math.round(batasRupiah) : Number.POSITIVE_INFINITY;
    const rincian: Array<{ id: number; jumlah: number }> = [];
    let total = 0;
    for (const k of daftar) {
      if (total >= batas) break;
      const cicilanPenuh = Math.round(
        Number(k.approved_amount || k.amount || 0) /
          Math.max(1, Number(k.approved_installments || k.installments || 1)),
      );
      const bisa = Math.min(cicilanPenuh, Number(k.remaining_balance) || 0, batas - total);
      if (bisa <= 0) continue;
      rincian.push({ id: Number(k.id), jumlah: bisa });
      total += bisa;
    }
    return { total, rincian };
  }

  function computeAndStoreSlip(opts: any) {
    const { companyId, periodId, userId, siteId, jabatan, mg, settings, bulan, tahun, cutoffMulai, cutoffSelesai } = opts;
    const rekap = buildRekap(companyId, userId, bulan, tahun, cutoffMulai, cutoffSelesai);
    const dasar = { gaji_pokok: Number(mg.gaji_pokok||0), tunjangan_jabatan: Number(mg.tunjangan_jabatan||0), tunjangan_parkir: Number(mg.tunjangan_parkir||0), uang_makan_per_hari: Number(mg.uang_makan_per_hari||0), tarif_lembur_per_jam: Number(mg.tarif_lembur_per_jam||0) };
    const aturan = { pembagi_lembur: Number(settings?.pembagi_lembur||173), pembulatan_rupiah: Number(settings?.pembulatan_rupiah||1), hari_kerja_standar: Number(settings?.hari_kerja_standar||26) };
    const komponen = loadKomponenForUser(companyId, userId, siteId, jabatan);
    // PPh21 support (NONAKTIF / NOMINAL MANUAL / OTOMATIS TER)
    const manualValues: Record<string, number> = {};
    const pphMode = String((settings as any)?.pph21_mode || 'NONAKTIF').toUpperCase();
    const pphKom = komponen.find(k => /pph\s*21|pph21/i.test(k.nama || k.kode));
    if (pphKom && pphMode === 'OTOMATIS_TER') {
      const gross = dasar.gaji_pokok + dasar.tunjangan_jabatan + dasar.tunjangan_parkir + (dasar.uang_makan_per_hari * rekap.hari_hadir);
      const ptkp = String((mg as any).ptkp_status || (opts as any).ptkp_status || 'TK/0');
      manualValues[pphKom.kode] = pph21TerFor(gross, ptkp);
    }
    const hasil = hitungSlip(komponen, dasar, rekap, aturan, manualValues);
    /* Kolom `gaji_absen` pada payroll_detail adalah gaji pokok periode ini.
       Sebelumnya baris ini mengambil komponen UANG_MAKAN — uang makan tampil
       sebagai gaji pokok di slip dan di rekap. Yang dipakai sekarang adalah
       komponen GAJI_POKOK; bila PT belum memilikinya, dipakai gaji pokok
       proporsional terhadap hari hadir seperti perhitungan lama. */
    const gajiAbsen =
      (hasil.baris.find((b) => b.kode === "GAJI_POKOK")?.jumlah) ??
      Math.min(dasar.gaji_pokok, Math.round((rekap.hari_hadir / Math.max(1, aturan.hari_kerja_standar)) * dasar.gaji_pokok));
    const lemburRow = hasil.baris.find(b=>b.metode==="LEMBUR");
    const potBpjs = hasil.baris.filter(b=>b.tipe==="POTONGAN" && /bpjs/i.test(b.nama)).reduce((s,b)=>s+b.jumlah,0);
    const tunjProg = hasil.baris.find(b=>/tunjangan progresif/i.test(b.nama))?.jumlah ?? 0;
    let lokasi_tugas = "";
    try {
      const locs = db.prepare(
        "SELECT s.name, COUNT(*) as c FROM attendance_logs a LEFT JOIN sites s ON s.id=a.site_id " +
        "WHERE a.company_id=? AND a.user_id=? AND a.attendance_date>=? AND a.attendance_date<=? AND a.site_id IS NOT NULL GROUP BY a.site_id ORDER BY c DESC"
      ).all(companyId, userId, cutoffMulai, cutoffSelesai) as any[];
      if (locs.length === 1) lokasi_tugas = String((locs[0] as any)?.name || "");
      else if ((locs as any[]).length > 1) lokasi_tugas = (locs as any[]).map((x:any)=>String((x as any).name || "")).filter(Boolean).join(", ");
    } catch {}
    let potonganKasbon = 0;
    try {
      /* Batas cicilan dihitung dari pendapatan periode ini dikurangi potongan
         lain yang sudah pasti (BPJS, PPh 21, dan seterusnya), lalu dijepit
         lagi oleh batas persen dari pengaturan. Keduanya diperlukan: tanpa
         pengurangan potongan lain, cicilan maksimal masih bisa membuat THP
         minus ketika potongan wajibnya besar. */
      const persenBatas = Number((settings as any)?.batas_maksimal_kasbon_persen);
      const batasPersen = Number.isFinite(persenBatas) && persenBatas > 0
        ? Math.round((hasil.total_pendapatan * persenBatas) / 100)
        : Number.POSITIVE_INFINITY;
      const sisaSetelahPotonganLain = Math.max(0, hasil.total_pendapatan - hasil.total_potongan);
      potonganKasbon = cicilanKasbon(companyId, userId, Math.min(batasPersen, sisaSetelahPotonganLain)).total;
    } catch (error) {
      console.warn("[payroll] cicilan kasbon gagal dihitung:", error);
    }
    const hasKasbonKomponen = hasil.baris.some((b:any)=>/kasbon/i.test(b.nama));
    const totalPot = hasil.total_potongan + (hasKasbonKomponen ? 0 : potonganKasbon);
    const totalThp = hasil.total_pendapatan - totalPot;
    const info = db.prepare(
      "INSERT INTO payroll_detail (payroll_id,user_id,total_hadir,gaji_absen,total_jam_lembur,nominal_lembur,tunjangan_progresif,potongan_bpjs,potongan_kasbon,total_thp," +
      "hari_tidak_hadir,hari_cuti,hari_izin,hari_sakit,kali_terlambat,kali_pulang_cepat,kali_lupa_absen,kali_izin_setengah_hari,kali_izin_tengah_jam,kali_shift_malam," +
      "jam_lembur_terbobot,persen_checkpoint,lokasi_tugas,total_pendapatan,total_potongan) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).run(periodId,userId,rekap.hari_hadir,Number(gajiAbsen||0),rekap.jam_lembur_terbobot,Number(lemburRow?.jumlah||0),Number(tunjProg||0),Number(potBpjs||0),Number(potonganKasbon||0),Number(totalThp||0),
      rekap.hari_tidak_hadir,rekap.hari_cuti,rekap.hari_izin,rekap.hari_sakit,rekap.kali_terlambat,rekap.kali_pulang_cepat,rekap.kali_lupa_absen,rekap.kali_izin_setengah_hari,rekap.kali_izin_tengah_jam,rekap.kali_shift_malam,
      rekap.jam_lembur_terbobot,rekap.persen_checkpoint,lokasi_tugas,hasil.total_pendapatan,totalPot);
    const detailId = Number(info.lastInsertRowid);
    const ins = db.prepare("INSERT OR REPLACE INTO payroll_slip_komponen (payroll_detail_id,komponen_id,kode,nama,tipe,metode,urutan,dasar_hitung,jumlah,diisi_manual) VALUES (?,?,?,?,?,?,?,?,?,?)");
    for (const b of hasil.baris) { const kom = komponen.find(k=>k.kode===b.kode); ins.run(detailId, kom?.id ?? null, b.kode,b.nama,b.tipe,b.metode,b.urutan,b.dasar_hitung,b.jumlah,b.diisi_manual?1:0); }
    /* diisi_manual = 0: cicilan kasbon dihitung mesin, bukan diketik HRD.
       Bila ditandai 1, hitung ulang akan menganggapnya penimpaan manual dan
       membekukan angkanya walaupun saldo kasbonnya sudah berubah. */
    if (!hasKasbonKomponen && potonganKasbon > 0) ins.run(detailId,null,"KASBON","Potongan Kasbon","POTONGAN","OTOMATIS",900,"Cicilan kasbon disetujui",potonganKasbon,0);
    return { detailId, rekap, hasil, totalThp, total_pendapatan: hasil.total_pendapatan, total_potongan: totalPot, lokasi_tugas };
  }

  /**
   * Hitung ulang satu slip DRAFT yang sudah ada.
   *
   * Inilah inti "pengisian manual, penghitungan otomatis":
   *
   *  - Setiap baris dengan `diisi_manual = 1` adalah angka yang diketik HRD.
   *    Angka itu DIPERTAHANKAN apa adanya, termasuk pada komponen yang
   *    biasanya dihitung mesin (lembur, BPJS, dan seterusnya).
   *  - Semua baris lain dihitung ulang dari mesin komponen memakai rekap
   *    kehadiran terbaru dan aturan periode yang dibekukan saat periode
   *    dibuat (bukan pengaturan terkini), supaya slip lama tidak ikut
   *    berubah ketika admin mengubah pengaturan.
   *  - Total pendapatan, total potongan, THP, dan kolom ringkasan
   *    (`gaji_absen`, `nominal_lembur`, `potongan_bpjs`, `potongan_kasbon`)
   *    selalu diturunkan dari baris komponen, tidak pernah diketik.
   *
   * `tambahKomponenBaru = false` dipakai sesudah HRD menyimpan daftar
   * komponen dari layar: baris yang dia hapus tidak boleh muncul lagi.
   * `true` dipakai tombol "Hitung Ulang Otomatis" dan saat master gaji
   * berubah, supaya komponen PT yang baru ditambahkan ikut masuk.
   */
  function hitungUlangSlip(
    companyId: number,
    detailId: number,
    opsi: { tambahKomponenBaru?: boolean } = {},
  ) {
    const tambahKomponenBaru = opsi.tambahKomponenBaru !== false;
    const det = db
      .prepare(
        `SELECT pd.*, pp.status AS period_status, pp.bulan, pp.tahun, pp.cutoff_mulai, pp.cutoff_selesai,
                pp.pembagi_lembur AS p_pembagi, pp.pembulatan_rupiah AS p_pembulatan,
                pp.hari_kerja_standar AS p_hari_kerja, u.site_id AS user_site_id
           FROM payroll_detail pd
           JOIN payroll_periode pp ON pp.id = pd.payroll_id
           LEFT JOIN users u ON u.id = pd.user_id
          WHERE pd.id = ? AND pp.company_id = ?`,
      )
      .get(detailId, companyId) as any;
    if (!det) return null;

    const mg =
      (db.prepare("SELECT * FROM master_gaji_karyawan WHERE user_id = ?").get(det.user_id) as any) || {};
    const pengaturan = getPayrollSettingsRow(companyId) as any;
    const settings = {
      ...(pengaturan || {}),
      pembagi_lembur: det.p_pembagi ?? pengaturan?.pembagi_lembur,
      pembulatan_rupiah: det.p_pembulatan ?? pengaturan?.pembulatan_rupiah,
      hari_kerja_standar: det.p_hari_kerja ?? pengaturan?.hari_kerja_standar,
    };

    /* Periode lama bisa belum punya cutoff beku (dibuat endpoint versi
       sebelumnya). Untuk itu rentangnya dihitung lagi dari pengaturan. */
    let cutoffMulai = det.cutoff_mulai ? String(det.cutoff_mulai) : "";
    let cutoffSelesai = det.cutoff_selesai ? String(det.cutoff_selesai) : "";
    if (!cutoffMulai || !cutoffSelesai) {
      const r = rentangPeriode(
        Number(det.tahun),
        Number(det.bulan),
        Number(pengaturan?.cutoff_mulai_hari ?? 1),
        Number(pengaturan?.cutoff_selesai_hari ?? 0),
      );
      cutoffMulai = r.cutoffMulai;
      cutoffSelesai = r.cutoffSelesai;
    }

    const jabatan = String(mg.jabatan || "Anggota");
    const siteId = det.user_site_id != null ? Number(det.user_site_id) : null;
    const rekap = buildRekap(
      companyId,
      Number(det.user_id),
      String(det.bulan),
      Number(det.tahun),
      cutoffMulai,
      cutoffSelesai,
    );
    const dasar = {
      gaji_pokok: Number(mg.gaji_pokok || 0),
      tunjangan_jabatan: Number(mg.tunjangan_jabatan || 0),
      tunjangan_parkir: Number(mg.tunjangan_parkir || 0),
      uang_makan_per_hari: Number(mg.uang_makan_per_hari || 0),
      tarif_lembur_per_jam: Number(mg.tarif_lembur_per_jam || 0),
    };
    const aturan = {
      pembagi_lembur: Number(settings?.pembagi_lembur || 173),
      pembulatan_rupiah: Number(settings?.pembulatan_rupiah || 1),
      hari_kerja_standar: Number(settings?.hari_kerja_standar || 26),
    };

    const barisLama = db
      .prepare(
        "SELECT kode, nama, tipe, jumlah, urutan, diisi_manual FROM payroll_slip_komponen WHERE payroll_detail_id = ?",
      )
      .all(detailId) as any[];
    const kodeLama = new Set(barisLama.map((r) => String(r.kode)));
    const manualRows = barisLama.filter((r) => Number(r.diisi_manual) === 1);
    const penimpaanManual: Record<string, number> = {};
    for (const r of manualRows) penimpaanManual[String(r.kode)] = Math.round(Number(r.jumlah) || 0);

    const komponen = loadKomponenForUser(companyId, Number(det.user_id), siteId, jabatan);
    const kodeMesin = new Set(komponen.map((k) => k.kode));
    const nilaiManual: Record<string, number> = { ...penimpaanManual };

    /* PPh 21 otomatis tetap jalan, kecuali HRD sudah menimpanya sendiri. */
    const pphMode = String(settings?.pph21_mode || "NONAKTIF").toUpperCase();
    const pphKom = komponen.find((k) => /pph\s*21|pph21/i.test(k.nama || k.kode));
    if (pphKom && pphMode === "OTOMATIS_TER" && !(pphKom.kode in penimpaanManual)) {
      const gross =
        dasar.gaji_pokok +
        dasar.tunjangan_jabatan +
        dasar.tunjangan_parkir +
        dasar.uang_makan_per_hari * rekap.hari_hadir;
      nilaiManual[pphKom.kode] = pph21TerFor(gross, String(mg.ptkp_status || "TK/0"));
    }

    const hasil = hitungSlip(komponen, dasar, rekap, aturan, nilaiManual);
    type Baris = {
      kode: string;
      nama: string;
      tipe: string;
      metode: string;
      urutan: number;
      dasar_hitung: string | null;
      jumlah: number;
      diisi_manual: boolean;
    };
    const baris: Baris[] = [];
    for (const b of hasil.baris) {
      // Komponen PT yang baru, sementara slip ini sudah dikunci daftarnya.
      if (!tambahKomponenBaru && !kodeLama.has(b.kode)) continue;
      if (Object.prototype.hasOwnProperty.call(penimpaanManual, b.kode)) {
        baris.push({
          ...b,
          jumlah: penimpaanManual[b.kode],
          diisi_manual: true,
          dasar_hitung: "diisi manual oleh HRD",
        });
        continue;
      }
      baris.push({ ...b });
    }
    /* Baris manual tanpa komponen induk: item tambahan yang diketik HRD
       sendiri lewat tombol "+ Tambah item". Mesin tidak mengenalinya, jadi
       harus ikut disalin, kalau tidak akan hilang setiap hitung ulang. */
    for (const r of manualRows) {
      const kode = String(r.kode);
      if (kodeMesin.has(kode)) continue;
      baris.push({
        kode,
        nama: String(r.nama || kode),
        tipe: String(r.tipe) === "POTONGAN" ? "POTONGAN" : "PENDAPATAN",
        metode: "MANUAL",
        urutan: Number(r.urutan) || 900,
        dasar_hitung: "diisi manual oleh HRD",
        jumlah: Math.round(Number(r.jumlah) || 0),
        diisi_manual: true,
      });
    }
    baris.sort((x, y) => x.urutan - y.urutan || x.kode.localeCompare(y.kode));

    let totalPendapatan = 0;
    let totalPotongan = 0;
    for (const b of baris) {
      if (b.tipe === "PENDAPATAN") totalPendapatan += b.jumlah;
      else totalPotongan += b.jumlah;
    }

    /* Kasbon: kalau PT punya komponen kasbon sendiri, mesin sudah
       menghitungnya. Kalau tidak, cicilan ditambahkan di sini dan dijepit
       agar THP tidak minus. */
    const barisKasbon = baris.find((b) => /kasbon/i.test(b.nama) || /KASBON/i.test(b.kode));
    let potonganKasbon = barisKasbon ? barisKasbon.jumlah : 0;
    if (!barisKasbon) {
      try {
        const persenBatas = Number(settings?.batas_maksimal_kasbon_persen);
        const batasPersen =
          Number.isFinite(persenBatas) && persenBatas > 0
            ? Math.round((totalPendapatan * persenBatas) / 100)
            : Number.POSITIVE_INFINITY;
        const sisa = Math.max(0, totalPendapatan - totalPotongan);
        potonganKasbon = cicilanKasbon(
          companyId,
          Number(det.user_id),
          Math.min(batasPersen, sisa),
        ).total;
      } catch (error) {
        console.warn("[payroll] cicilan kasbon gagal dihitung ulang:", error);
        potonganKasbon = 0;
      }
      if (potonganKasbon > 0) {
        baris.push({
          kode: "KASBON",
          nama: "Potongan Kasbon",
          tipe: "POTONGAN",
          metode: "OTOMATIS",
          urutan: 900,
          dasar_hitung: "Cicilan kasbon disetujui",
          jumlah: potonganKasbon,
          diisi_manual: false,
        });
        totalPotongan += potonganKasbon;
      }
    }

    const lemburRow = baris.find((b) => b.metode === "LEMBUR" || b.kode === "LEMBUR");
    const potBpjs = baris
      .filter((b) => b.tipe === "POTONGAN" && /bpjs/i.test(b.nama))
      .reduce((t, b) => t + b.jumlah, 0);
    const tunjProg = baris.find((b) => /tunjangan progresif/i.test(b.nama))?.jumlah ?? 0;
    const gajiAbsen =
      baris.find((b) => b.kode === "GAJI_POKOK")?.jumlah ??
      Math.min(
        dasar.gaji_pokok,
        Math.round((rekap.hari_hadir / Math.max(1, aturan.hari_kerja_standar)) * dasar.gaji_pokok),
      );
    const totalThp = totalPendapatan - totalPotongan;

    const tx = db.transaction(() => {
      db.prepare("DELETE FROM payroll_slip_komponen WHERE payroll_detail_id = ?").run(detailId);
      const ins = db.prepare(
        "INSERT INTO payroll_slip_komponen (payroll_detail_id,komponen_id,kode,nama,tipe,metode,urutan,dasar_hitung,jumlah,diisi_manual) VALUES (?,?,?,?,?,?,?,?,?,?)",
      );
      for (const b of baris) {
        const kom = komponen.find((k) => k.kode === b.kode);
        ins.run(
          detailId,
          kom?.id ?? null,
          b.kode,
          b.nama,
          b.tipe,
          b.metode,
          b.urutan,
          b.dasar_hitung,
          b.jumlah,
          b.diisi_manual ? 1 : 0,
        );
      }
      db.prepare(
        `UPDATE payroll_detail
            SET total_hadir = ?, gaji_absen = ?, total_jam_lembur = ?, nominal_lembur = ?,
                tunjangan_progresif = ?, potongan_bpjs = ?, potongan_kasbon = ?,
                hari_tidak_hadir = ?, hari_cuti = ?, hari_izin = ?, hari_sakit = ?,
                kali_terlambat = ?, kali_pulang_cepat = ?, kali_lupa_absen = ?,
                kali_izin_setengah_hari = ?, kali_izin_tengah_jam = ?, kali_shift_malam = ?,
                jam_lembur_terbobot = ?, persen_checkpoint = ?,
                total_pendapatan = ?, total_potongan = ?, total_thp = ?
          WHERE id = ?`,
      ).run(
        rekap.hari_hadir,
        Number(gajiAbsen || 0),
        rekap.jam_lembur_terbobot,
        Number(lemburRow?.jumlah || 0),
        Number(tunjProg || 0),
        Number(potBpjs || 0),
        Number(potonganKasbon || 0),
        rekap.hari_tidak_hadir,
        rekap.hari_cuti,
        rekap.hari_izin,
        rekap.hari_sakit,
        rekap.kali_terlambat,
        rekap.kali_pulang_cepat,
        rekap.kali_lupa_absen,
        rekap.kali_izin_setengah_hari,
        rekap.kali_izin_tengah_jam,
        rekap.kali_shift_malam,
        rekap.jam_lembur_terbobot,
        rekap.persen_checkpoint,
        totalPendapatan,
        totalPotongan,
        totalThp,
        detailId,
      );
    });
    tx();

    return {
      detailId,
      rekap,
      komponen: baris,
      total_pendapatan: totalPendapatan,
      total_potongan: totalPotongan,
      total_thp: totalThp,
    };
  }

  /**
   * Angka ringkasan untuk dasbor payroll: tren antar periode + komposisi
   * pendapatan/potongan satu periode.
   *
   * Dihitung di server dalam dua query agregat. Alternatifnya adalah layar
   * mengunduh detail seluruh periode satu per satu — belasan permintaan
   * yang mengirim data pegawai lengkap hanya untuk digambar jadi balok.
   *
   * Periode lama (dibuat sebelum mesin komponen terpasang) tidak punya baris
   * `payroll_slip_komponen` sama sekali. Untuk itu komposisinya dirangkai
   * dari kolom ringkasan `payroll_detail`, supaya grafiknya tidak kosong
   * melompong pada periode yang sudah ada datanya.
   */
  app.get(
    "/api/payroll/v2/ringkasan",
    requireAuth,
    requirePermission("payroll.manage", "payroll.view_all"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const BATAS_PERIODE = 12;

      const trenTerbaru = db
        .prepare(
          `SELECT pp.id, pp.bulan, pp.tahun, pp.status,
                  COUNT(pd.id) AS jumlah_karyawan,
                  COALESCE(SUM(pd.total_pendapatan), 0) AS total_pendapatan,
                  COALESCE(SUM(pd.total_potongan), 0) AS total_potongan,
                  COALESCE(SUM(pd.total_thp), 0) AS total_thp,
                  COALESCE(SUM(pd.jam_lembur_terbobot), 0) AS jam_lembur
             FROM payroll_periode pp
             LEFT JOIN payroll_detail pd ON pd.payroll_id = pp.id
            WHERE pp.company_id = ?
            GROUP BY pp.id
            ORDER BY pp.tahun DESC, CAST(pp.bulan AS INTEGER) DESC, pp.id DESC
            LIMIT ?`,
        )
        .all(companyId, BATAS_PERIODE) as any[];
      // Dibalik supaya grafik terbaca dari periode terlama ke terbaru.
      const tren = trenTerbaru.slice().reverse().map((r) => ({
        id: Number(r.id),
        bulan: String(r.bulan),
        tahun: Number(r.tahun),
        status: String(r.status),
        jumlah_karyawan: Number(r.jumlah_karyawan || 0),
        total_pendapatan: Number(r.total_pendapatan || 0),
        total_potongan: Number(r.total_potongan || 0),
        total_thp: Number(r.total_thp || 0),
        jam_lembur: Math.round(Number(r.jam_lembur || 0) * 100) / 100,
      }));

      const periodeDiminta = Number(req.query.periodId);
      const periodeId = Number.isFinite(periodeDiminta) && periodeDiminta > 0
        ? periodeDiminta
        : (tren.length ? tren[tren.length - 1].id : 0);
      let komposisi: Array<{ kode: string; nama: string; tipe: string; jumlah: number }> = [];
      if (periodeId > 0) {
        const sah = db
          .prepare("SELECT id FROM payroll_periode WHERE id = ? AND company_id = ?")
          .get(periodeId, companyId);
        if (sah) {
          komposisi = (db
            .prepare(
              `SELECT sk.kode, sk.nama, sk.tipe, SUM(sk.jumlah) AS jumlah
                 FROM payroll_slip_komponen sk
                 JOIN payroll_detail pd ON pd.id = sk.payroll_detail_id
                WHERE pd.payroll_id = ?
                GROUP BY sk.kode, sk.nama, sk.tipe
               HAVING SUM(sk.jumlah) > 0
                ORDER BY jumlah DESC`,
            )
            .all(periodeId) as any[]).map((r) => ({
              kode: String(r.kode),
              nama: String(r.nama),
              tipe: String(r.tipe) === "POTONGAN" ? "POTONGAN" : "PENDAPATAN",
              jumlah: Number(r.jumlah || 0),
            }));

          if (komposisi.length === 0) {
            const ring = db
              .prepare(
                `SELECT COALESCE(SUM(gaji_absen), 0) AS gaji_pokok,
                        COALESCE(SUM(nominal_lembur), 0) AS lembur,
                        COALESCE(SUM(tunjangan_progresif), 0) AS tunjangan,
                        COALESCE(SUM(potongan_bpjs), 0) AS bpjs,
                        COALESCE(SUM(potongan_kasbon), 0) AS kasbon
                   FROM payroll_detail WHERE payroll_id = ?`,
              )
              .get(periodeId) as any;
            const cadangan: Array<[string, string, string, number]> = [
              ["GAJI_POKOK", "Gaji Pokok", "PENDAPATAN", Number(ring?.gaji_pokok || 0)],
              ["LEMBUR", "Lembur", "PENDAPATAN", Number(ring?.lembur || 0)],
              ["TUNJANGAN", "Tunjangan", "PENDAPATAN", Number(ring?.tunjangan || 0)],
              ["BPJS", "Potongan BPJS", "POTONGAN", Number(ring?.bpjs || 0)],
              ["KASBON", "Potongan Kasbon", "POTONGAN", Number(ring?.kasbon || 0)],
            ];
            komposisi = cadangan
              .filter(([, , , jumlah]) => jumlah > 0)
              .map(([kode, nama, tipe, jumlah]) => ({ kode, nama, tipe, jumlah }))
              .sort((a, b) => b.jumlah - a.jumlah);
          }
        }
      }

      res.json({ tren, komposisi, periode_komposisi: periodeId });
    },
  );
  app.get("/api/payroll/v2/settings", requireAuth, requirePermission("payroll.manage", "payroll.view_all"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const row = getPayrollSettingsRow(companyId);
    res.json(row || {});
  });

  app.put("/api/payroll/v2/settings", requireAuth, requirePermission("payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const b = req.body || {};
    const cur = getPayrollSettingsRow(companyId);
    db.prepare(
      `UPDATE payroll_settings
       SET hari_kerja_standar = ?, tarif_lembur_default = ?, persen_bpjs_kesehatan = ?, persen_bpjs_tk = ?,
           progresif_tier_1 = ?, progresif_tier_2 = ?, progresif_tier_3 = ?, batas_maksimal_kasbon_persen = ?,
           cutoff_mulai_hari=?, cutoff_selesai_hari=?, pembagi_lembur=?, pembulatan_rupiah=?, pph21_mode=?,
           updated_at=datetime('now'), updated_by_name=?
       WHERE company_id = ?`,
    ).run(
      Number(b.hari_kerja_standar ?? cur.hari_kerja_standar ?? 26) || 26,
      Number(b.tarif_lembur_default ?? cur.tarif_lembur_default ?? 25000) || 0,
      Number(b.persen_bpjs_kesehatan ?? cur.persen_bpjs_kesehatan ?? 1),
      Number(b.persen_bpjs_tk ?? cur.persen_bpjs_tk ?? 3),
      Number(b.progresif_tier_1 ?? cur.progresif_tier_1 ?? 0),
      Number(b.progresif_tier_2 ?? cur.progresif_tier_2 ?? 0),
      Number(b.progresif_tier_3 ?? cur.progresif_tier_3 ?? 0),
      Number(b.batas_maksimal_kasbon_persen ?? cur.batas_maksimal_kasbon_persen ?? 40),
      Math.max(1, Math.min(28, Number(b.cutoff_mulai_hari ?? cur.cutoff_mulai_hari ?? 1) || 1)),
      Math.max(0, Math.min(31, Number(b.cutoff_selesai_hari ?? cur.cutoff_selesai_hari ?? 0) || 0)),
      Math.max(1, Number(b.pembagi_lembur ?? cur.pembagi_lembur ?? 173) || 173),
      Math.max(1, Number(b.pembulatan_rupiah ?? cur.pembulatan_rupiah ?? 1) || 1),
      String(b.pph21_mode ?? cur.pph21_mode ?? "NONAKTIF"),
      req.user?.full_name || 'Admin',
      companyId,
    );
    res.json({ ok: true });
  });

  app.get("/api/payroll/v2/master-gaji", requireAuth, requirePermission("payroll.manage", "payroll.view_all"), (req, res) => {
    const companyId = resolveCompanyScope(req);
    /*
     * ?semua=1 -> SELURUH petugas/kepala regu aktif PT ini, termasuk yang
     * belum punya baris master (nilai 0, punya_master = 0). Dipakai editor
     * Master Gaji supaya HRD bisa mengisi karyawan baru; karyawan tanpa
     * master gaji tidak ikut Generate Periode.
     */
    if (String((req.query as any).semua || "") === "1") {
      const semua = db
        .prepare(
          `SELECT u.id AS user_id, u.full_name, u.nik, u.site_id, u.role,
                  s.name AS site_name,
                  CASE WHEN mg.user_id IS NULL THEN 0 ELSE 1 END AS punya_master,
                  COALESCE(mg.jabatan, CASE WHEN u.role = 'supervisor' THEN 'Danru' ELSE 'Anggota' END) AS jabatan,
                  COALESCE(mg.gaji_pokok, 0) AS gaji_pokok,
                  COALESCE(mg.tarif_lembur_per_jam, 0) AS tarif_lembur_per_jam,
                  COALESCE(mg.ikut_bpjs, 0) AS ikut_bpjs,
                  COALESCE(mg.potongan_bpjs_tetap, 0) AS potongan_bpjs_tetap,
                  COALESCE(mg.tunjangan_jabatan, 0) AS tunjangan_jabatan,
                  COALESCE(mg.tunjangan_parkir, 0) AS tunjangan_parkir,
                  COALESCE(mg.uang_makan_per_hari, 0) AS uang_makan_per_hari
             FROM users u
             LEFT JOIN master_gaji_karyawan mg ON mg.user_id = u.id
             LEFT JOIN sites s ON s.id = u.site_id
            WHERE u.company_id = ? AND u.is_active = 1
              AND u.role IN ('guard','supervisor')
              AND COALESCE(u.approval_status, 'approved') = 'approved'
            ORDER BY u.full_name COLLATE NOCASE`,
        )
        .all(companyId);
      return res.json(semua);
    }
    const rows = db
      .prepare(
        `SELECT mg.*, u.full_name, u.site_id, u.role
         FROM master_gaji_karyawan mg
         JOIN users u ON u.id = mg.user_id
         WHERE u.company_id = ?`,
      )
      .all(companyId);
    res.json(rows);
  });

  /**
   * Master gaji satu karyawan — semuanya diisi manual oleh HRD.
   *
   * Tiga perbaikan dibanding versi sebelumnya:
   *
   *  1. Tunjangan jabatan, tunjangan parkir, dan uang makan per hari kini
   *     bisa disimpan. Kolomnya sudah ada dan dipakai mesin komponen, tapi
   *     endpoint ini tidak pernah menulisnya sehingga selalu bernilai 0.
   *  2. Potongan BPJS tidak lagi dipatok `gaji * 0.04`. Persentasenya
   *     diambil dari pengaturan PT (kesehatan + tenaga kerja), supaya PT
   *     dengan persentase berbeda tidak ikut terkena angka 4%.
   *  3. Slip DRAFT karyawan ini langsung dihitung ulang. Inilah "isi
   *     manual, hitung otomatis": HRD mengubah gaji pokok, nominal lembur
   *     dan BPJS pada slip berjalan menyesuaikan sendiri.
   */
  app.put(
    "/api/payroll/v2/master-gaji/:userId",
    requireAuth,
    requirePermission("payroll.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const userId = Number(req.params.userId);
      const b = req.body || {};
      const targetUser = db
        .prepare("SELECT id FROM users WHERE id = ? AND company_id = ?")
        .get(userId, companyId);
      if (!targetUser) {
        return res.status(404).json({ error: "Karyawan tidak ditemukan di perusahaan ini." });
      }
      const cur =
        (db.prepare("SELECT * FROM master_gaji_karyawan WHERE user_id = ?").get(userId) as any) || {};
      const bulat = (nilai: unknown, bawaan: number) => {
        const x = Number(nilai);
        return Number.isFinite(x) && x >= 0 ? Math.round(x) : bawaan;
      };
      const jabatan = String(b.jabatan || cur.jabatan || "Anggota") === "Danru" ? "Danru" : "Anggota";
      const gaji = bulat(b.gaji_pokok, Number(cur.gaji_pokok || 0));
      const tarifLembur = bulat(b.tarif_lembur_per_jam, Number(cur.tarif_lembur_per_jam || 25000));
      const tunjJabatan = bulat(b.tunjangan_jabatan, Number(cur.tunjangan_jabatan || 0));
      const tunjParkir = bulat(b.tunjangan_parkir, Number(cur.tunjangan_parkir || 0));
      const uangMakan = bulat(b.uang_makan_per_hari, Number(cur.uang_makan_per_hari || 0));
      const ikut = b.ikut_bpjs === undefined ? Number(cur.ikut_bpjs || 0) ? 1 : 0 : b.ikut_bpjs ? 1 : 0;
      const pengaturan = getPayrollSettingsRow(companyId) as any;
      const persenBpjs =
        Number(pengaturan?.persen_bpjs_kesehatan ?? 1) + Number(pengaturan?.persen_bpjs_tk ?? 3);
      const potongan =
        b.potongan_bpjs_tetap !== undefined
          ? bulat(b.potongan_bpjs_tetap, 0)
          : ikut
            ? Math.round((gaji * (Number.isFinite(persenBpjs) ? persenBpjs : 4)) / 100)
            : 0;

      db.prepare(
        `INSERT INTO master_gaji_karyawan
           (user_id, company_id, jabatan, gaji_pokok, tarif_lembur_per_jam, ikut_bpjs,
            potongan_bpjs_tetap, tunjangan_jabatan, tunjangan_parkir, uang_makan_per_hari)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET
           company_id = excluded.company_id, jabatan = excluded.jabatan,
           gaji_pokok = excluded.gaji_pokok, tarif_lembur_per_jam = excluded.tarif_lembur_per_jam,
           ikut_bpjs = excluded.ikut_bpjs, potongan_bpjs_tetap = excluded.potongan_bpjs_tetap,
           tunjangan_jabatan = excluded.tunjangan_jabatan,
           tunjangan_parkir = excluded.tunjangan_parkir,
           uang_makan_per_hari = excluded.uang_makan_per_hari`,
      ).run(
        userId,
        companyId,
        jabatan,
        gaji,
        tarifLembur,
        ikut,
        potongan,
        tunjJabatan,
        tunjParkir,
        uangMakan,
      );

      /* Slip DRAFT ikut menyesuaikan. Penimpaan manual yang sudah diketik
         HRD tetap dihormati, jadi koreksi tangan tidak hilang. */
      let slipDihitungUlang = 0;
      try {
        const draf = db
          .prepare(
            `SELECT pd.id FROM payroll_detail pd
               JOIN payroll_periode pp ON pp.id = pd.payroll_id
              WHERE pd.user_id = ? AND pp.company_id = ? AND pp.status = 'DRAFT'`,
          )
          .all(userId, companyId) as any[];
        for (const d of draf) {
          if (hitungUlangSlip(companyId, Number(d.id), { tambahKomponenBaru: true })) {
            slipDihitungUlang += 1;
          }
        }
      } catch (error) {
        console.warn("[payroll] slip draft gagal dihitung ulang:", error);
      }

      logAudit(companyId, req.user!, "PAYROLL_EDIT", "master_gaji_karyawan", userId, "Ubah master gaji");
      res.json({ ok: true, slip_dihitung_ulang: slipDihitungUlang });
    },
  );

  /**
   * Rentang tanggal satu periode payroll, dari pengaturan cutoff milik PT.
   *
   * cutoff_selesai_hari = 0 berarti "sampai akhir bulan". Bila hari selesai
   * lebih kecil daripada hari mulai, periodenya menyeberang bulan (pola umum
   * "tanggal 26 sampai 25"), sehingga ujungnya jatuh di bulan berikutnya.
   * Tanggal selalu dijepit ke jumlah hari bulan bersangkutan supaya tanggal 31
   * di bulan Februari tidak menghasilkan tanggal yang tidak ada.
   */
  function rentangPeriode(tahun: number, bulan1: number, mulaiHari: number, selesaiHari: number) {
    const hariDalamBulan = (t: number, b: number) => new Date(Date.UTC(t, b, 0)).getUTCDate();
    const pad = (x: number) => String(x).padStart(2, "0");
    const awalHari = Math.min(Math.max(1, mulaiHari || 1), hariDalamBulan(tahun, bulan1));
    const cutoffMulai = `${tahun}-${pad(bulan1)}-${pad(awalHari)}`;

    if (!selesaiHari || selesaiHari <= 0) {
      return { cutoffMulai, cutoffSelesai: `${tahun}-${pad(bulan1)}-${pad(hariDalamBulan(tahun, bulan1))}` };
    }
    let tAkhir = tahun;
    let bAkhir = bulan1;
    if (selesaiHari < awalHari) {
      bAkhir += 1;
      if (bAkhir > 12) { bAkhir = 1; tAkhir += 1; }
    }
    const akhirHari = Math.min(selesaiHari, hariDalamBulan(tAkhir, bAkhir));
    return { cutoffMulai, cutoffSelesai: `${tAkhir}-${pad(bAkhir)}-${pad(akhirHari)}` };
  }

  /**
   * Membuat periode payroll beserta seluruh slipnya.
   *
   * Ditulis ulang pada Desember 2026. Versi sebelumnya menghitung sendiri
   * dengan rumus sederhana di dalam endpoint ini dan TIDAK PERNAH memanggil
   * computeAndStoreSlip, sehingga seluruh mesin komponen (server/payroll-
   * komponen.ts) menganggur: tunjangan jabatan, tunjangan parkir, uang makan,
   * pembagi lembur, pembulatan per komponen, PPh 21, dan seluruh master
   * `payroll_komponen` tidak ikut terhitung. Buktinya tabel
   * payroll_slip_komponen selalu kosong walau master komponen terisi.
   *
   * Empat hal lain yang diperbaiki sekalian, semuanya pernah terlihat di data
   * nyata:
   *  - pengaturan dibaca per PT; sebelumnya "LIMIT 1" tanpa company_id membuat
   *    semua PT memakai pengaturan PT dengan id terkecil,
   *  - periode kembar ditolak; sebelumnya satu bulan bisa dibuat berkali-kali
   *    (ditemukan 6 periode DRAFT untuk bulan yang sama),
   *  - seluruh pembuatan dibungkus satu transaksi, supaya kegagalan di tengah
   *    tidak meninggalkan periode separuh jadi,
   *  - aturan yang dipakai (cutoff, pembagi lembur, pembulatan, hari kerja)
   *    DIBEKUKAN di baris periode. Slip yang sudah terbit harus tetap dapat
   *    dijelaskan walau admin mengubah pengaturan sesudahnya.
   */
  app.post("/api/payroll/v2/periods", requireAuth, requirePermission("payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const body = req.body || {};

    const bulanNo = Number(body.bulan);
    const tahun = Number(body.tahun);
    if (!Number.isInteger(bulanNo) || bulanNo < 1 || bulanNo > 12) {
      return res.status(400).json({ error: "Bulan harus angka 1 sampai 12." });
    }
    if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2200) {
      return res.status(400).json({ error: "Tahun tidak valid." });
    }
    const bulan = String(bulanNo).padStart(2, "0");
    const siteLokasi = String(body.site_lokasi ?? "");

    // Periode kembar ditolak dengan 409 beserta id yang sudah ada, supaya
    // aplikasi bisa menawarkan membuka periode itu alih-alih diam-diam
    // membuat salinan kedua yang isinya sama.
    const sudahAda = db
      .prepare(
        `SELECT id, status FROM payroll_periode
          WHERE company_id = ? AND bulan = ? AND tahun = ? AND IFNULL(site_lokasi,'') = ?`,
      )
      .get(companyId, bulan, tahun, siteLokasi) as { id: number; status: string } | undefined;
    if (sudahAda) {
      return res.status(409).json({
        error: `Periode ${bulan}/${tahun} sudah pernah dibuat (status ${sudahAda.status}).`,
        code: "PERIODE_SUDAH_ADA",
        id: sudahAda.id,
      });
    }

    const settings = getPayrollSettingsRow(companyId);
    const { cutoffMulai, cutoffSelesai } = rentangPeriode(
      tahun,
      bulanNo,
      Number(settings?.cutoff_mulai_hari) || 1,
      Number(settings?.cutoff_selesai_hari) || 0,
    );

    let users = db
      .prepare(
        `SELECT u.id, u.site_id, mg.jabatan
         FROM users u
         JOIN master_gaji_karyawan mg ON mg.user_id = u.id
         WHERE u.company_id = ? AND u.approval_status = 'approved' AND u.is_active = 1`,
      )
      .all(companyId) as Array<{ id: number; site_id: number | null; jabatan: string | null }>;

    if (siteLokasi && !Number.isNaN(Number(siteLokasi))) {
      users = users.filter((u) => String(u.site_id) === siteLokasi);
    }
    if (!users.length) {
      return res.status(400).json({
        error: "Tidak ada karyawan aktif dengan master gaji pada lingkup ini.",
        code: "TANPA_KARYAWAN",
      });
    }

    let periodId = 0;
    try {
      db.transaction(() => {
        const hasil = db
          .prepare(
            `INSERT INTO payroll_periode
               (company_id, bulan, tahun, site_lokasi, status,
                cutoff_mulai, cutoff_selesai, pembagi_lembur, pembulatan_rupiah, hari_kerja_standar)
             VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?)`,
          )
          .run(
            companyId, bulan, tahun, siteLokasi,
            cutoffMulai, cutoffSelesai,
            Number(settings?.pembagi_lembur) || 173,
            Number(settings?.pembulatan_rupiah) || 1,
            Number(settings?.hari_kerja_standar) || 26,
          );
        periodId = Number(hasil.lastInsertRowid);

        for (const u of users) {
          const mg = db.prepare("SELECT * FROM master_gaji_karyawan WHERE user_id = ?").get(u.id) as any;
          if (!mg) continue;
          computeAndStoreSlip({
            companyId,
            periodId,
            userId: u.id,
            siteId: u.site_id,
            jabatan: String(u.jabatan || mg.jabatan || "Anggota"),
            mg,
            settings,
            bulan,
            tahun,
            cutoffMulai,
            cutoffSelesai,
          });
        }
      })();
    } catch (error) {
      console.error("[payroll] gagal membuat periode:", error);
      return res.status(500).json({
        error: "Periode gagal dibuat dan tidak ada data yang tersimpan. Periksa master gaji & komponen.",
      });
    }

    logAudit(companyId, req.user!, "PAYROLL_GENERATE", "payroll_periode", periodId,
      `Buat periode ${bulan}/${tahun} (${users.length} karyawan, ${cutoffMulai} s/d ${cutoffSelesai})`);
    res.status(201).json({ id: periodId, jumlah_karyawan: users.length, cutoffMulai, cutoffSelesai });
  });

  app.get("/api/payroll/v2/periods", requireAuth, requirePermission("payroll.self", "payroll.view_all", "payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAll = permissions["payroll.view_all"] === true || permissions["payroll.manage"] === true;
    const rows = db
      .prepare(`SELECT * FROM payroll_periode WHERE company_id = ? ${canViewAll ? "" : "AND status = 'PUBLISHED'"} ORDER BY tahun DESC, bulan DESC, id DESC`)
      .all(companyId);
    res.json(rows);
  });

  app.get("/api/payroll/v2/periods/:id/details", requireAuth, requirePermission("payroll.self", "payroll.view_all", "payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAllSlips = permissions["payroll.view_all"] === true || permissions["payroll.manage"] === true;
    const period = db
      .prepare("SELECT * FROM payroll_periode WHERE id = ? AND company_id = ?")
      .get(Number(req.params.id), companyId) as any;
    if (!period) return res.status(404).json({ error: "Periode payroll tidak ditemukan." });
    if (!canViewAllSlips && period.status !== "PUBLISHED") {
      return res.status(403).json({ error: "Slip gaji periode ini belum diterbitkan." });
    }
    const details = db
      .prepare(
        `SELECT pd.*, u.full_name, u.nik, u.join_date, mg.jabatan, mg.gaji_pokok, mg.ikut_bpjs, mg.tunjangan_jabatan, mg.tunjangan_parkir, mg.uang_makan_per_hari
         FROM payroll_detail pd
         JOIN users u ON u.id = pd.user_id
         LEFT JOIN master_gaji_karyawan mg ON mg.user_id = pd.user_id
         WHERE pd.payroll_id = ? AND u.company_id = ? ${canViewAllSlips ? "" : "AND pd.user_id = ?"}`,
      )
      .all(...(canViewAllSlips ? [Number(req.params.id), companyId] : [Number(req.params.id), companyId, req.user!.id]));
    // attach slip components
    const detailIds = (details as any[]).map(d=>d.id);
    let compsByDetail: Record<number, any[]> = {};
    if (detailIds.length) {
      const placeholders = detailIds.map(()=>"?").join(",");
      const comps = db.prepare(`SELECT * FROM payroll_slip_komponen WHERE payroll_detail_id IN (${placeholders}) ORDER BY urutan ASC, id ASC`).all(...detailIds) as any[];
      for (const c of comps as any[]) { ((compsByDetail as any)[(c as any).payroll_detail_id] ||= []).push(c); }
    }
    const detailsWithComps = (details as any[]).map(d => ({ ...d, komponen: compsByDetail[d.id] || [] }));
    res.json({ period, details: detailsWithComps });
  });

  app.put("/api/payroll/v2/details/:id", requireAuth, requirePermission("payroll.manage"), (req, res) => {
    const companyId = resolveCompanyScope(req);
    const { tunjangan_progresif, potongan_kasbon } = req.body || {};
    const row = db.prepare("SELECT * FROM payroll_detail WHERE id = ?").get(Number(req.params.id)) as any;
    if (!row) return res.status(404).json({ error: "Detail tidak ditemukan." });
    const ownerRow = db
      .prepare(`SELECT id FROM users WHERE id = ? AND company_id = ?`)
      .get(row.user_id, companyId);
    if (!ownerRow) return res.status(404).json({ error: "Detail tidak ditemukan di perusahaan ini." });
    const mg = db.prepare("SELECT * FROM master_gaji_karyawan WHERE user_id = ?").get(row.user_id) as any;
    const batas = mg ? Math.round(mg.gaji_pokok * 0.4) : 0;
    const tunj = tunjangan_progresif !== undefined ? Number(tunjangan_progresif) : row.tunjangan_progresif;
    const kasbon = potongan_kasbon !== undefined ? Number(potongan_kasbon) : row.potongan_kasbon;
    const totalThp = row.gaji_absen + row.nominal_lembur + tunj - (row.potongan_bpjs + kasbon);
    db.prepare(`UPDATE payroll_detail SET tunjangan_progresif = ?, potongan_kasbon = ?, total_thp = ? WHERE id = ?`).run(
      tunj,
      kasbon,
      totalThp,
      Number(req.params.id),
    );
    res.json({ ok: true, warning: kasbon > batas ? "Kasbon melebihi 40% gaji pokok." : null });
  });

  app.post("/api/payroll/v2/periods/:id/finalize", requireAuth, requirePermission("payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const periodId = Number(req.params.id);
    const period = db
      .prepare("SELECT id, status FROM payroll_periode WHERE id = ? AND company_id = ?")
      .get(periodId, companyId) as any;
    if (!period) return res.status(404).json({ error: "Periode payroll tidak ditemukan." });
    if (period.status === "FINAL" || period.status === "PUBLISHED") return res.status(400).json({ error: "Periode sudah difinalisasi." });
    db.transaction(() => {
      db.prepare("UPDATE payroll_periode SET status='FINAL', finalized_at=datetime('now'), finalized_by_name=? WHERE id=?").run(req.user?.full_name || 'Admin', periodId);
      // Kurangi saldo kasbon sesuai potongan yang masuk payroll.
      const rows = db
        .prepare(`SELECT user_id, potongan_kasbon FROM payroll_detail WHERE payroll_id = ? AND potongan_kasbon > 0`)
        .all(periodId) as Array<{ user_id: number; potongan_kasbon: number }>;
      for (const row of rows) {
        /* Potongan dibagikan ke kasbon dengan urutan yang sama seperti saat
           slip dihitung. Versi lama selalu mengurangi kasbon PERTAMA sebesar
           total potongan; bila potongan itu berasal dari dua kasbon, saldo
           kasbon pertama berkurang terlalu banyak dan kasbon kedua tidak
           pernah berkurang sama sekali. */
        let sisa = Number(row.potongan_kasbon) || 0;
        const daftar = db
          .prepare(
            `SELECT id, remaining_balance FROM cash_advances
              WHERE user_id = ? AND status = 'approved' AND remaining_balance > 0
              ORDER BY id ASC`,
          )
          .all(row.user_id) as Array<{ id: number; remaining_balance: number }>;
        for (const ka of daftar) {
          if (sisa <= 0) break;
          const ambil = Math.min(sisa, Number(ka.remaining_balance) || 0);
          if (ambil <= 0) continue;
          const saldoBaru = Math.max(0, Number(ka.remaining_balance) - ambil);
          db.prepare(`UPDATE cash_advances SET remaining_balance = ?, status = ? WHERE id = ?`).run(
            saldoBaru,
            saldoBaru <= 0 ? "settled" : "approved",
            ka.id,
          );
          sisa -= ambil;
        }
      }
    })();
    logAudit(companyId, req.user!, "PAYROLL_FINALIZE", "payroll_periode", periodId, "Finalisasi periode payroll");
    res.json({ ok: true });
  });

  app.post("/api/payroll/v2/periods/:id/publish", requireAuth, requirePermission("payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const periodId = Number(req.params.id);
    const period = db.prepare("SELECT * FROM payroll_periode WHERE id=? AND company_id=?").get(periodId, companyId) as any;
    if (!period) return res.status(404).json({ error: "Periode payroll tidak ditemukan." });
    if (period.status !== "FINAL" && period.status !== "PUBLISHED") return res.status(400).json({ error: "Finalisasi dulu sebelum terbitkan." });
    try {
      db.prepare("UPDATE payroll_periode SET status='PUBLISHED', published_at=datetime('now'), published_by_name=? WHERE id=?").run(req.user?.full_name || 'Admin', periodId);
    } catch (error) {
      /* Database yang belum menjalankan migrasi status masih memakai
         CHECK(status IN ('DRAFT','FINAL')) dan menolak 'PUBLISHED'. Dulu ini
         keluar sebagai 500 tanpa penjelasan; sekarang pesannya menyebut
         sebabnya supaya tidak dikira slipnya yang bermasalah. */
      console.error("[payroll] gagal menerbitkan periode:", error);
      return res.status(500).json({
        error: "Status periode tidak dapat diubah menjadi PUBLISHED. Jalankan ulang server agar migrasi skema payroll diterapkan.",
      });
    }
    try {
      const rows = db.prepare("SELECT DISTINCT user_id FROM payroll_detail WHERE payroll_id=?").all(periodId) as any[];
      const ins = db.prepare("INSERT INTO notifications (company_id, user_id, type, title, body, ref_type, ref_id, created_at) VALUES (?,?,?,?,?,?,?,datetime('now'))");
      for (const r of rows) { try { ins.run(companyId, r.user_id, 'payroll', 'Slip Gaji Terbit', 'Slip gaji periode ' + period.bulan + '/' + period.tahun + ' sudah diterbitkan. Buka menu Slip Gaji.', 'payroll_periode', periodId); } catch {} }
    } catch {}
    logAudit(companyId, req.user!, "PAYROLL_PUBLISH", "payroll_periode", periodId, "Terbitkan slip gaji");
    res.json({ ok: true });
  });


  // --- Profil PT untuk kepala slip ---
  app.get("/api/payroll/v2/company-profile", requireAuth, requirePermission("payroll.manage","payroll.view_all","payroll.self"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const row = db.prepare("SELECT id,name,code,address,city,npwp,logo_url,hrd_name,hrd_signature_url FROM companies WHERE id=?").get(companyId) || {};
    res.json(row);
  });
  app.put("/api/payroll/v2/company-profile", requireAuth, requirePermission("payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const b=req.body||{};
    db.prepare("UPDATE companies SET name=COALESCE(?,name), address=COALESCE(?,address), city=COALESCE(?,city), npwp=COALESCE(?,npwp), logo_url=COALESCE(?,logo_url), hrd_name=COALESCE(?,hrd_name), hrd_signature_url=COALESCE(?,hrd_signature_url) WHERE id=?")
      .run(b.name??null,b.address??null,b.city??null,b.npwp??null,b.logo_url??null,b.hrd_name??null,b.hrd_signature_url??null, companyId);
    res.json({ok:true});
  });

  // --- Master komponen gaji per PT ---
  app.get("/api/payroll/v2/components", requireAuth, requirePermission("payroll.manage","payroll.view_all"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const rows = db.prepare("SELECT * FROM payroll_komponen WHERE company_id=? ORDER BY urutan ASC, id ASC").all(companyId);
    res.json(rows);
  });
  app.post("/api/payroll/v2/components", requireAuth, requirePermission("payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req); const b=req.body||{};
    const kode = String(b.kode||"").trim().toUpperCase().replace(/[^A-Z0-9_]+/g,"_").slice(0,40);
    if(!kode || !b.nama) return res.status(400).json({error:"Kode dan nama wajib diisi."});
    try {
      const info = db.prepare(`INSERT INTO payroll_komponen (company_id,kode,nama,tipe,metode,nilai,dasar,batas_upah,pemicu,ambang,urutan,aktif,berlaku_untuk,berlaku_jabatan,berlaku_site_id,updated_at,updated_by_name)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'),?)`)
        .run(companyId,kode,String(b.nama),String(b.tipe||'PENDAPATAN'),String(b.metode||'TETAP'),Number(b.nilai||0),b.dasar||null,b.batas_upah??null,b.pemicu||null,b.ambang??null,Number(b.urutan||0), b.aktif===0?0:1, String(b.berlaku_untuk||'SEMUA'), b.berlaku_jabatan||null, b.berlaku_site_id??null, req.user?.full_name||'Admin');
      res.status(201).json({id: info.lastInsertRowid});
    } catch(e:any) { return res.status(400).json({error: "Gagal simpan komponen: "+(e.message||e)}); }
  });
  app.put("/api/payroll/v2/components/:id", requireAuth, requirePermission("payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req); const id=Number(req.params.id); const b=req.body||{};
    const row = db.prepare("SELECT id FROM payroll_komponen WHERE id=? AND company_id=?").get(id,companyId);
    if(!row) return res.status(404).json({error:"Komponen tidak ditemukan."});
    db.prepare(`UPDATE payroll_komponen SET nama=COALESCE(?,nama), tipe=COALESCE(?,tipe), metode=COALESCE(?,metode), nilai=COALESCE(?,nilai), dasar=?, batas_upah=?, pemicu=?, ambang=?, urutan=COALESCE(?,urutan), aktif=COALESCE(?,aktif), berlaku_untuk=COALESCE(?,berlaku_untuk), berlaku_jabatan=?, berlaku_site_id=?, updated_at=datetime('now'), updated_by_name=? WHERE id=? AND company_id=?`)
      .run(b.nama??null,b.tipe??null,b.metode??null, b.nilai===undefined?null:Number(b.nilai), b.dasar??null, b.batas_upah??null, b.pemicu??null, b.ambang??null, b.urutan===undefined?null:Number(b.urutan), b.aktif===undefined?null:(b.aktif?1:0), b.berlaku_untuk??null, b.berlaku_jabatan??null, b.berlaku_site_id??null, req.user?.full_name||'Admin', id, companyId);
    res.json({ok:true});
  });
  app.delete("/api/payroll/v2/components/:id", requireAuth, requirePermission("payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req); const id=Number(req.params.id);
    db.prepare("DELETE FROM payroll_komponen WHERE id=? AND company_id=?").run(id,companyId);
    res.json({ok:true});
  });

  // --- Detail slip (termasuk komponen) ---
  app.get("/api/payroll/v2/slip/:detailId", requireAuth, requirePermission("payroll.self","payroll.view_all","payroll.manage"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const detailId = Number(req.params.detailId);
    const row = db.prepare(`
      SELECT pd.*, u.full_name, u.nik, u.join_date, u.site_id, mg.jabatan, mg.gaji_pokok,
             pp.bulan, pp.tahun, pp.status as period_status, pp.cutoff_mulai, pp.cutoff_selesai, pp.site_lokasi as period_site, pp.published_at,
             c.name as company_name, c.address as company_address, c.city as company_city, c.logo_url as company_logo_url, c.hrd_name, c.hrd_signature_url
        FROM payroll_detail pd
        JOIN payroll_periode pp ON pp.id=pd.payroll_id
        JOIN users u ON u.id=pd.user_id
        LEFT JOIN master_gaji_karyawan mg ON mg.user_id=pd.user_id
        LEFT JOIN companies c ON c.id=pp.company_id
       WHERE pd.id=? AND pp.company_id=?`).get(detailId, companyId) as any;
    if(!row) return res.status(404).json({error:"Slip tidak ditemukan."});
    const permissions = getEffectivePermissions(permissionCompanyId(req), req.user!.role);
    const canViewAll = permissions["payroll.view_all"]===true || permissions["payroll.manage"]===true;
    if(!canViewAll && row.user_id !== req.user!.id) return res.status(403).json({error:"Tidak boleh melihat slip orang lain."});
    if(!canViewAll && row.period_status !== "PUBLISHED") return res.status(403).json({error:"Slip belum diterbitkan."});
    const komponen = db.prepare("SELECT * FROM payroll_slip_komponen WHERE payroll_detail_id=? ORDER BY urutan ASC, id ASC").all(detailId);
    res.json({ slip: row, komponen });
  });

  // --- Update manual komponen / koreksi (DRAFT only) ---
  /**
   * Simpan komponen yang diketik HRD, lalu hitung ulang sisanya.
   *
   * Nominal yang dikirim dari layar disimpan sebagai PENIMPAAN MANUAL
   * (`diisi_manual = 1`) sehingga tidak akan tergeser oleh perhitungan
   * berikutnya. Setelah itu `hitungUlangSlip` menurunkan total pendapatan,
   * total potongan, THP, dan kolom ringkasan dari baris komponen — jadi
   * total tidak pernah dikirim klien dan tidak bisa ngawur.
   *
   * `tambahKomponenBaru: false` dipakai di sini karena daftar yang dikirim
   * adalah daftar lengkap yang dilihat HRD; baris yang dia hapus tidak boleh
   * dihidupkan lagi oleh mesin.
   */
  app.put(
    "/api/payroll/v2/details/:id/components",
    requireAuth,
    requirePermission("payroll.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const detailId = Number(req.params.id);
      if (!Number.isFinite(detailId) || detailId <= 0) {
        return res.status(400).json({ error: "Id detail slip tidak sah." });
      }
      const row = db
        .prepare(
          `SELECT pd.id, pd.catatan_koreksi, pp.status AS period_status
             FROM payroll_detail pd
             JOIN payroll_periode pp ON pp.id = pd.payroll_id
            WHERE pd.id = ? AND pp.company_id = ?`,
        )
        .get(detailId, companyId) as any;
      if (!row) return res.status(404).json({ error: "Detail tidak ditemukan." });
      if (row.period_status !== "DRAFT") {
        return res.status(400).json({ error: "Slip sudah final/terbit. Tidak bisa diubah." });
      }

      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      if (items.length === 0) {
        /* Daftar kosong dulu diterima dan membuat slip bernilai nol tanpa
           peringatan. Lebih baik ditolak: HRD yang memang ingin menolkan
           satu komponen cukup mengisi 0 pada barisnya. */
        return res.status(400).json({ error: "Tidak ada komponen yang dikirim." });
      }
      const note =
        typeof req.body?.catatan_koreksi === "string" ? req.body.catatan_koreksi : row.catatan_koreksi;

      const tx = db.transaction(() => {
        const dikirim = new Set<string>();
        for (const it of items) {
          const kode = String(it?.kode || "").trim().toUpperCase();
          if (!kode) continue;
          dikirim.add(kode);
          const jumlah = Math.max(0, Math.round(Number(it?.jumlah) || 0));
          const tipe = String(it?.tipe) === "POTONGAN" ? "POTONGAN" : "PENDAPATAN";
          const nama = String(it?.nama || kode).trim() || kode;
          const urutan = Number(it?.urutan) || 900;
          const ada = db
            .prepare("SELECT id FROM payroll_slip_komponen WHERE payroll_detail_id = ? AND kode = ?")
            .get(detailId, kode) as any;
          if (ada) {
            db.prepare(
              "UPDATE payroll_slip_komponen SET nama = ?, tipe = ?, jumlah = ?, urutan = ?, diisi_manual = 1 WHERE id = ?",
            ).run(nama, tipe, jumlah, urutan, ada.id);
          } else {
            db.prepare(
              "INSERT INTO payroll_slip_komponen (payroll_detail_id,komponen_id,kode,nama,tipe,metode,urutan,dasar_hitung,jumlah,diisi_manual) VALUES (?,?,?,?,?,?,?,?,?,1)",
            ).run(detailId, null, kode, nama, tipe, "MANUAL", urutan, null, jumlah);
          }
        }
        /* Baris yang tidak ada lagi di layar benar-benar dihapus. Dulu
           endpoint ini hanya menimpa, jadi komponen yang dihapus HRD tetap
           ikut terhitung di slip dan di THP. */
        const sisa = db
          .prepare("SELECT id, kode FROM payroll_slip_komponen WHERE payroll_detail_id = ?")
          .all(detailId) as any[];
        for (const r of sisa) {
          if (!dikirim.has(String(r.kode))) {
            db.prepare("DELETE FROM payroll_slip_komponen WHERE id = ?").run(r.id);
          }
        }
        db.prepare("UPDATE payroll_detail SET catatan_koreksi = ? WHERE id = ?").run(
          note ?? null,
          detailId,
        );
      });
      tx();

      const hasil = hitungUlangSlip(companyId, detailId, { tambahKomponenBaru: false });
      logAudit(
        companyId,
        req.user!,
        "PAYROLL_EDIT",
        "payroll_detail",
        detailId,
        "Koreksi komponen slip (manual) + hitung ulang otomatis",
      );
      res.json({
        ok: true,
        total_pendapatan: hasil?.total_pendapatan ?? 0,
        total_potongan: hasil?.total_potongan ?? 0,
        total_thp: hasil?.total_thp ?? 0,
        komponen: hasil?.komponen ?? [],
      });
    },
  );

  /**
   * Hitung ulang satu slip DRAFT dari mesin komponen.
   *
   * Nilai yang sudah diketik HRD tetap dipertahankan. Kirim
   * `{ lepas_manual: true }` untuk membuang semua penimpaan manual dan
   * kembali ke angka mesin sepenuhnya — ini yang dipakai tombol
   * "Kembalikan ke Hitungan Otomatis".
   */
  app.post(
    "/api/payroll/v2/details/:id/hitung-ulang",
    requireAuth,
    requirePermission("payroll.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const detailId = Number(req.params.id);
      if (!Number.isFinite(detailId) || detailId <= 0) {
        return res.status(400).json({ error: "Id detail slip tidak sah." });
      }
      const row = db
        .prepare(
          `SELECT pd.id, pp.status AS period_status
             FROM payroll_detail pd
             JOIN payroll_periode pp ON pp.id = pd.payroll_id
            WHERE pd.id = ? AND pp.company_id = ?`,
        )
        .get(detailId, companyId) as any;
      if (!row) return res.status(404).json({ error: "Detail tidak ditemukan." });
      if (row.period_status !== "DRAFT") {
        return res.status(400).json({ error: "Slip sudah final/terbit. Tidak bisa dihitung ulang." });
      }
      if (req.body?.lepas_manual === true) {
        db.prepare(
          "UPDATE payroll_slip_komponen SET diisi_manual = 0 WHERE payroll_detail_id = ?",
        ).run(detailId);
      }
      const hasil = hitungUlangSlip(companyId, detailId, { tambahKomponenBaru: true });
      if (!hasil) return res.status(404).json({ error: "Detail tidak ditemukan." });
      logAudit(
        companyId,
        req.user!,
        "PAYROLL_EDIT",
        "payroll_detail",
        detailId,
        req.body?.lepas_manual === true
          ? "Hitung ulang slip, penimpaan manual dibuang"
          : "Hitung ulang slip, penimpaan manual dipertahankan",
      );
      res.json({ ok: true, ...hasil });
    },
  );
  // ==================== PAYROLL EXCEL TEMPLATE & IMPORT ====================
  // Unduh template Excel payroll (isi manual nilai gaji karyawan per periode).
  app.get(
    "/api/payroll/v2/template-excel",
    requireAuth,
    requirePermission("payroll.manage"),
    (req, res) => {
      const header = [
        "email",
        "nama",
        "jabatan",
        "gaji_pokok",
        "tarif_lembur_per_jam",
        "ikut_bpjs",
        "tunjangan",
        "kasbon",
      ];
      const example: Array<string | number> = ["", "", "Anggota", 5250000, 25000, 1, 0, 0];
      const ws = XLSX.utils.aoa_to_sheet([header, example]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Payroll");
      const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="payroll_template_${new Date().toISOString().slice(0, 10)}.xlsx"`,
      );
      res.send(out);
    },
  );

  // Import nilai payroll karyawan dari file Excel (.xlsx). Baris dengan
  // kolom `email` dipetakan ke akun karyawan di perusahaan aktif, lalu nilai
  // master gaji & tunjangan/kasbon di-upsert ke periode payroll.
  app.post(
    "/api/payroll/v2/import-excel",
    requireAuth,
    requirePermission("payroll.manage"),
    uploadExcel.single("file"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const file = req.file as Express.Multer.File | undefined;
      const bulan = String(req.body?.bulan || "").trim();
      const tahun = String(req.body?.tahun || "").trim();
      const siteLokasi = String(req.body?.site_lokasi || "").trim();
      if (!file) {
        return res.status(400).json({ error: "File Excel wajib diisi." });
      }
      if (!bulan || !tahun) {
        return res.status(400).json({ error: "Periode (bulan & tahun) wajib diisi." });
      }

      const buf = fs.readFileSync(path.resolve(UPLOAD_DIR, file.filename));
      const workbook = XLSX.read(buf, { type: "buffer" }) as XLSX.WorkBook;
      const worksheet = workbook.Sheets[workbook.SheetNames[0]];
      const grid = (XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1,
        defval: "",
      }) ?? []) as Array<Array<string | number>>;

      // Cari baris header (kolom pertama bernama "email").
      let headerRowIndex = -1;
      let columns: Record<string, number> = {};
      for (let i = 0; i < grid.length; i += 1) {
        const cells = (grid[i] || []).map((c) => String(c ?? "").trim().toLowerCase());
        const found: Record<string, number> = {};
        cells.forEach((cell, idx) => {
          if (cell) found[cell] = idx;
        });
        if (found["email"]) {
          headerRowIndex = i;
          columns = found;
          break;
        }
      }
      if (headerRowIndex < 0) {
        return res.status(400).json({ error: "Header kolom 'email' tidak ditemukan di file Excel." });
      }

      const col = (key: string) => columns[key] ?? -1;
      const ciEmail = col("email");
      const ciJabatan = col("jabatan");
      const ciGaji = col("gaji_pokok");
      const ciTarif = col("tarif_lembur_per_jam");
      const ciIkut = col("ikut_bpjs");
      const ciTunj = col("tunjangan");
      const ciKasbon = col("kasbon");

      const period = (db.prepare(
        "SELECT * FROM payroll_periode WHERE company_id = ? AND bulan = ? AND tahun = ?",
      ).get(companyId, String(bulan), Number(tahun)) || {}) as any;
      let periodId = period?.id;
      if (!periodId) {
        const insertResult = db
          .prepare(
            `INSERT INTO payroll_periode (company_id, bulan, tahun, site_lokasi, status) VALUES (?, ?, ?, ?, 'DRAFT')`,
          )
          .run(companyId, String(bulan), Number(tahun), siteLokasi);
        periodId = Number(insertResult.lastInsertRowid);
      }

      const updated: Array<{ email: string; user_id: number }> = [];
      const skipped: Array<{ email: string; reason: string }> = [];
      const dataRows = grid.slice(headerRowIndex + 1);
      for (const row of dataRows) {
        const email = String(row[ciEmail] ?? "").trim();
        if (!email) continue;
        const user = db
          .prepare("SELECT * FROM users WHERE LOWER(email) = LOWER(?) AND company_id = ?")
          .get(email, companyId) as any;
        if (!user) {
          skipped.push({ email, reason: "email_tidak_ada" });
          continue;
        }
        const jabatanRaw = String(row[ciJabatan ?? -1] ?? "").trim();
        const jabatan = jabatanRaw === "Danru" ? "Danru" : "Anggota";
        const toNum = (value: unknown) => Number(String(value ?? "").replace(/[^\d]/g, "")) || 0;
        const gajiPokok = toNum(row[ciGaji ?? -1]);
        const tarif = toNum(row[ciTarif ?? -1]);
        const ikut = ["1", "ya", "y", "true", "iya", "iya"].includes(
          String(row[ciIkut ?? -1] ?? "").trim().toLowerCase(),
        );
        const tunjangan = toNum(row[ciTunj ?? -1]);
        const kasbon = toNum(row[ciKasbon ?? -1]);

        db.prepare(
          `INSERT INTO master_gaji_karyawan (user_id, jabatan, gaji_pokok, tarif_lembur_per_jam, ikut_bpjs, potongan_bpjs_tetap)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             jabatan = excluded.jabatan,
             gaji_pokok = excluded.gaji_pokok,
             tarif_lembur_per_jam = excluded.tarif_lembur_per_jam,
             ikut_bpjs = excluded.ikut_bpjs,
             potongan_bpjs_tetap = excluded.potongan_bpjs_tetap`,
        ).run(user.id, jabatan, gajiPokok, tarif, ikut ? 1 : 0, ikut ? Math.round(gajiPokok * 0.04) : 0);

        const detail = db
          .prepare(
            `SELECT pd.* FROM payroll_detail pd
              JOIN payroll_periode pp ON pp.id = pd.payroll_id
             WHERE pp.company_id = ? AND pd.payroll_id = ? AND pd.user_id = ?`,
          )
          .get(companyId, periodId, user.id) as any;
        if (!detail) {
          skipped.push({ email, reason: "detail_belum_dihasilkan" });
          continue;
        }
        const potonganBpjs = ikut ? Math.round(gajiPokok * 0.04) : 0;
        const totalThp = detail.gaji_absen + detail.nominal_lembur + tunjangan - (potonganBpjs + kasbon);
        db.prepare(
          `UPDATE payroll_detail
           SET tunjangan_progresif = ?, potongan_bpjs = ?, potongan_kasbon = ?, total_thp = ?
           WHERE id = ?`,
        ).run(tunjangan, potonganBpjs, kasbon, totalThp, detail.id);
        updated.push({ email, user_id: user.id });
      }

      res.json({ ok: true, file: file.originalname, periodId, bulan, tahun, updated, skipped });
    },
  );

  // ==================== ADMIN, RBAC, DEVICE BINDING & POSTGRES EXPORT ====================
  app.get(
    "/api/admin/overview",
    requireAuth,
    requirePermission("users.manage", "settings.view", "settings.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const users = (
        db
          .prepare(
            `SELECT u.id, u.company_id, u.site_id, u.nik, u.full_name, u.email, u.phone, u.role, u.ptkp_status, u.base_salary, u.approval_status, u.is_active, u.absen_bebas,
                    s.name as site_name, ud.device_model, ud.device_fingerprint, ud.last_seen_at,
                    CASE WHEN u.face_embedding IS NOT NULL AND u.face_embedding <> '' THEN 1 ELSE 0 END AS face_enrolled
             FROM users u
             LEFT JOIN sites s ON s.id = u.site_id
             LEFT JOIN user_devices ud ON ud.user_id = u.id AND ud.is_active = 1
             WHERE u.company_id = ?
             ORDER BY u.id ASC`,
          )
          .all(companyId) as Array<Record<string, unknown>>
      ).map((r) => ({
        ...r,
        nik: maskNik(String(r.nik || "")),
        // Dipakai form edit: NIK yang ditampilkan di tabel sudah dimasker UU PDP.
        raw_nik: String(r.nik || ""),
      }));

      const sites = db
        .prepare(`SELECT * FROM sites WHERE company_id = ?`)
        .all(companyId);

      const auditLogs = db
        .prepare(`SELECT * FROM audit_logs WHERE company_id = ? ORDER BY id DESC LIMIT 50`)
        .all(companyId);

      // Nama jabatan yang dapat disesuaikan per perusahaan (ditampilkan di UI).
      const roleLabels = Object.fromEntries(
        getEffectiveRoleSettings(companyId).map((item) => [item.role, item.displayName]),
      );

      res.json({ users, sites, auditLogs, roleLabels });
    },
  );

  app.post(
    "/api/admin/users",
    requireAuth,
    requirePermission("users.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { siteId, nik, fullName, email, phone, role, ptkpStatus, baseSalary, password } =
        req.body || {};
      if (!nik || !fullName || !email || !password || String(password).length < 8) {
        return res.status(400).json({ error: "Lengkapi data pengguna dan sandi minimal 8 karakter." });
      }
      if (!["owner", "company_admin", "supervisor", "guard", "client", "pemantau"].includes(role)) {
        return res.status(400).json({ error: "Role tidak valid." });
      }
      // Pemantau melihat SEMUA PT: hanya Super Admin yang boleh mengangkatnya.
      if (role === "pemantau" && req.user!.role !== "super_admin") {
        return res.status(403).json({ error: "Hanya Super Admin yang dapat membuat akun Pemantau." });
      }
      // Hanya Super Admin yang boleh mengangkat akun Owner perusahaan.
      if (role === "owner" && req.user!.role !== "super_admin") {
        return res
          .status(403)
          .json({ error: "Hanya Super Admin yang dapat membuat akun Owner." });
      }
      const result = db
        .prepare(
          `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, ptkp_status, base_salary, biometric_consent_at, approval_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'approved')`,
        )
        .run(
          companyId,
          siteId ? Number(siteId) : null,
          String(nik).trim(),
          String(fullName).trim(),
          String(email).trim().toLowerCase(),
          String(phone || ""),
          hashPassword(String(password)),
          role,
          ptkpStatus || "TK/0",
          Number(baseSalary) || 5250000,
        );
      logAudit(
        companyId,
        req.user,
        "USER_CREATED",
        "user",
        Number(result.lastInsertRowid),
        `Menambahkan akun ${fullName} (${role})`,
      );
      res.status(201).json({ id: result.lastInsertRowid });
    },
  );

  /**
   * Tambah banyak pengguna sekaligus (khusus Super Admin, menu Pengaturan).
   *
   * Kolom mengikuti formulir Daftar Baru: NIK, Nama Lengkap, Email, No HP,
   * Kata Sandi, Site (+ Peran opsional, bawaan Petugas). PT = perusahaan yang
   * sedang dipilih di Pengaturan (companyId).
   * - dryRun: hanya memeriksa, tidak menyimpan apa pun (untuk pratinjau).
   * - Tanpa dryRun: baris yang lolos disimpan dalam SATU transaksi; baris
   *   bermasalah dilewati dan dilaporkan per nomor baris Excel.
   * Akun langsung disetujui; wajah belum terdaftar sehingga pemilik akun
   * wajib scan wajah saat pertama kali masuk (/api/me/face-enrollment).
   */
  app.post(
    "/api/admin/users/bulk",
    requireAuth,
    requireRole("super_admin"),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { rows, dryRun } = req.body || {};
      if (!Array.isArray(rows) || rows.length === 0) {
        return res.status(400).json({ error: "Berkas tidak berisi baris pengguna." });
      }
      if (rows.length > BATAS_TAMBAH_BANYAK) {
        return res
          .status(400)
          .json({ error: `Maksimal ${BATAS_TAMBAH_BANYAK} pengguna per unggahan.` });
      }
      const perusahaan = db
        .prepare(`SELECT id, name FROM companies WHERE id = ?`)
        .get(companyId) as { id: number; name: string } | undefined;
      if (!perusahaan) return res.status(400).json({ error: "Perusahaan tidak ditemukan." });

      const daftarSite = db
        .prepare(`SELECT id, code, name FROM sites WHERE company_id = ? AND is_active = 1`)
        .all(companyId) as Array<{ id: number; code: string | null; name: string }>;
      const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
      const cariSite = (v: unknown) => {
        const k = norm(v);
        if (!k) return undefined;
        return daftarSite.find((s) => norm(s.code) === k || norm(s.name) === k || String(s.id) === k);
      };
      const emailDb = db.prepare(`SELECT id FROM users WHERE LOWER(email) = ?`);
      const nikDb = db.prepare(`SELECT id FROM users WHERE nik = ?`);
      const emailFile = new Set<string>();
      const nikFile = new Set<string>();

      type Hasil = {
        baris: number;
        nama: string;
        email: string;
        ok: boolean;
        galat: string[];
        id?: number;
      };
      const siap: Array<{ hasil: Hasil; data: { nik: string; nama: string; email: string; hp: string; sandi: string; peran: string; siteId: number | null } }> = [];
      const hasil: Hasil[] = rows.slice(0, BATAS_TAMBAH_BANYAK).map((r: any, i: number) => {
        const baris = Number.isInteger(Number(r?.baris)) && Number(r.baris) > 0 ? Number(r.baris) : i + 2;
        const nik = String(r?.nik ?? "").trim();
        const nama = String(r?.nama ?? "").trim().replace(/\s+/g, " ");
        const email = String(r?.email ?? "").trim().toLowerCase();
        const hp = String(r?.hp ?? "").trim();
        // Sandi kosong = sandi awal standar; tetap wajib diganti saat pertama masuk.
        const sandi = String(r?.sandi ?? "").trim() || SANDI_AWAL_BAKU;
        const peranMentah = norm(r?.peran);
        const peran = peranMentah ? ALIAS_PERAN[peranMentah] : "guard";
        const galat: string[] = [];

        if (!nik) galat.push("NIK wajib diisi.");
        else if (/e\+?\d/i.test(nik)) galat.push("NIK terbaca sebagai angka ilmiah — format kolom NIK di Excel sebagai Teks.");
        else if (!/^[A-Za-z0-9./-]{3,30}$/.test(nik)) galat.push("NIK hanya boleh huruf/angka (3–30 karakter).");
        if (!nama) galat.push("Nama lengkap wajib diisi.");
        else if (nama.length > 120) galat.push("Nama terlalu panjang.");
        if (!email) galat.push("Email wajib diisi.");
        else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) galat.push("Format email tidak valid.");
        if (hp && !/^[+0-9 ()-]{6,20}$/.test(hp)) galat.push("No HP tidak valid.");
        if (sandi.length < 4) galat.push("Kata sandi awal minimal 4 karakter.");
        if (!peran) galat.push(`Peran "${r?.peran}" tidak dikenal (Petugas, Supervisor, Admin, Owner, Klien).`);

        let siteId: number | null = null;
        if (peran && peran !== "company_admin" && peran !== "owner") {
          const site = cariSite(r?.site);
          if (!String(r?.site ?? "").trim()) galat.push("Site wajib diisi.");
          else if (!site) galat.push(`Site "${String(r.site).trim()}" tidak ditemukan di ${perusahaan.name}.`);
          else siteId = site.id;
        }

        if (email && emailFile.has(email)) galat.push("Email ganda di dalam berkas.");
        else if (email && emailDb.get(email)) galat.push("Email sudah terdaftar.");
        if (nik && nikFile.has(nik)) galat.push("NIK ganda di dalam berkas.");
        else if (nik && nikDb.get(nik)) galat.push("NIK sudah terdaftar.");
        if (email) emailFile.add(email);
        if (nik) nikFile.add(nik);

        const h: Hasil = { baris, nama, email, ok: galat.length === 0, galat };
        if (h.ok) siap.push({ hasil: h, data: { nik, nama, email, hp, sandi, peran: peran!, siteId } });
        return h;
      });

      const ringkas = () => ({
        perusahaan: perusahaan.name,
        total: hasil.length,
        valid: hasil.filter((h) => h.ok).length,
        gagal: hasil.filter((h) => !h.ok).length,
        hasil,
      });
      if (dryRun) return res.json({ ...ringkas(), dibuat: 0, dryRun: true });

      // Express 4 tidak menangkap galat handler async — tangani di sini.
      try {
      // Hash di luar transaksi (asinkron) supaya server tetap melayani.
      const hashes: string[] = [];
      for (let i = 0; i < siap.length; i += 8) {
        hashes.push(...(await Promise.all(siap.slice(i, i + 8).map((x) => hashPasswordAsync(x.data.sandi)))));
      }
      const sisip = db.prepare(
        `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, approval_status, must_change_password)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1)`,
      );
      let dibuat = 0;
      db.transaction(() => {
        siap.forEach((x, i) => {
          // Periksa ulang: bisa saja email/NIK baru terdaftar sejak pratinjau.
          if (emailDb.get(x.data.email) || nikDb.get(x.data.nik)) {
            x.hasil.ok = false;
            x.hasil.galat.push("Email/NIK baru saja terdaftar oleh proses lain.");
            return;
          }
          const r = sisip.run(companyId, x.data.siteId, x.data.nik, x.data.nama, x.data.email, x.data.hp, hashes[i], x.data.peran);
          x.hasil.id = Number(r.lastInsertRowid);
          dibuat++;
        });
      })();
      logAudit(
        companyId,
        req.user!,
        "USER_BULK_CREATED",
        "user",
        0,
        `Tambah banyak pengguna: ${dibuat} dibuat, ${hasil.length - dibuat} dilewati.`,
      );
      res.status(dibuat > 0 ? 201 : 200).json({ ...ringkas(), dibuat, dryRun: false });
      } catch (err) {
        console.error("[tambah-banyak] gagal", err);
        res.status(500).json({ error: "Gagal menyimpan pengguna. Tidak ada akun yang dibuat dari proses ini." });
      }
    },
  );

  app.patch(
    "/api/admin/users/:id",
    requireAuth,
    requirePermission("users.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const userId = Number(req.params.id);
      const {
        siteId,
        nik,
        fullName,
        email,
        phone,
        role,
        ptkpStatus,
        baseSalary,
        approvalStatus,
        isActive,
        password,
        absenBebas,
      } = req.body || {};

      if (!nik || !fullName || !email || !role) {
        return res.status(400).json({ error: "Lengkapi nama, NIK, email, dan role." });
      }
      if (!["owner", "company_admin", "supervisor", "guard", "client", "pemantau"].includes(role)) {
        return res.status(400).json({ error: "Role tidak valid." });
      }
      if (
        approvalStatus !== undefined &&
        !["approved", "pending", "rejected"].includes(approvalStatus)
      ) {
        return res.status(400).json({ error: "Status persetujuan tidak valid." });
      }
      const nextPassword = password ? String(password) : "";
      // Sandi yang diset admin adalah sandi awal (boleh pendek, mis. "1234"):
      // pemilik akun wajib menggantinya sendiri saat masuk berikutnya.
      if (nextPassword && nextPassword.length < 4) {
        return res.status(400).json({ error: "Kata sandi awal minimal 4 karakter." });
      }

      const target = db
        .prepare(`SELECT id, role FROM users WHERE id = ? AND company_id = ?`)
        .get(userId, companyId) as { id: number; role: string } | undefined;
      if (!target) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
      if (target.role === "super_admin") {
        return res.status(403).json({ error: "Super Admin tidak dapat diubah lewat menu ini." });
      }
      if ((target.role === "pemantau" || role === "pemantau") && req.user!.role !== "super_admin") {
        return res.status(403).json({ error: "Hanya Super Admin yang dapat mengatur akun Pemantau." });
      }
      if (absenBebas !== undefined && req.user!.role !== "super_admin") {
        return res.status(403).json({ error: "Hanya Super Admin yang dapat mengatur absen bebas." });
      }
      if (req.user!.role !== "super_admin") {
        const isSelf = target.id === req.user!.id;
        if (target.role === "owner" && !isSelf) {
          return res.status(403).json({ error: "Hanya Super Admin yang dapat mengubah akun Owner." });
        }
        if (role === "owner" && !(isSelf && target.role === "owner")) {
          return res.status(403).json({ error: "Hanya Super Admin yang dapat mengangkat akun Owner." });
        }
      }
      if (target.id === req.user!.id && (role !== target.role || isActive === false || isActive === 0 || isActive === "0")) {
        return res
          .status(400)
          .json({ error: "Tidak dapat mengubah role atau menonaktifkan akun sendiri." });
      }

      const duplicate = db
        .prepare(`SELECT id FROM users WHERE LOWER(email) = ? AND id <> ?`)
        .get(String(email).trim().toLowerCase(), userId);
      if (duplicate) return res.status(409).json({ error: "Email sudah dipakai akun lain." });

      const finalSiteId = role === "company_admin" || role === "owner" ? null : siteId ? Number(siteId) : null;
      if (finalSiteId !== null) {
        if (!Number.isInteger(finalSiteId) || finalSiteId <= 0) {
          return res.status(400).json({ error: "Site tidak valid." });
        }
        const site = db
          .prepare(`SELECT id FROM sites WHERE id = ? AND company_id = ?`)
          .get(finalSiteId, companyId);
        if (!site) return res.status(400).json({ error: "Site tidak valid untuk perusahaan ini." });
      }

      const sets: string[] = [];
      const values: Array<string | number | null> = [];
      const add = (column: string, value: string | number | null) => {
        sets.push(`${column} = ?`);
        values.push(value);
      };
      add("site_id", finalSiteId);
      add("nik", String(nik).trim());
      add("full_name", String(fullName).trim());
      add("email", String(email).trim().toLowerCase());
      add("phone", String(phone || "").trim());
      add("role", role);
      add("ptkp_status", String(ptkpStatus || "TK/0"));
      add("base_salary", Number(baseSalary) || 5250000);
      if (approvalStatus !== undefined) add("approval_status", approvalStatus);
      if (absenBebas !== undefined) add("absen_bebas", absenBebas === true || absenBebas === 1 || absenBebas === "1" ? 1 : 0);
      if (isActive !== undefined) {
        add("is_active", isActive === true || isActive === 1 || isActive === "1" ? 1 : 0);
      }
      if (nextPassword) {
        add("password_hash", hashPassword(nextPassword));
        // Mengganti sandi akun sendiri tidak perlu dipaksa ganti lagi.
        add("must_change_password", target.id === req.user!.id ? 0 : 1);
      }
      values.push(userId, companyId);

      db.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ? AND company_id = ?`).run(
        ...values,
      );
      logAudit(
        companyId,
        req.user!,
        "USER_UPDATED",
        "user",
        userId,
        `Data pengguna diperbarui (${role}).`,
      );
      res.json({ ok: true });
    },
  );

  app.delete(
    "/api/admin/users/:id",
    requireAuth,
    requirePermission("users.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const userId = Number(req.params.id);
      const target = db
        .prepare(`SELECT id, role, full_name FROM users WHERE id = ? AND company_id = ?`)
        .get(userId, companyId) as { id: number; role: string; full_name: string } | undefined;
      if (!target) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
      if (target.id === req.user!.id) {
        return res.status(400).json({ error: "Tidak dapat menghapus akun sendiri." });
      }
      if (target.role === "super_admin") {
        return res.status(403).json({ error: "Super Admin tidak dapat dihapus lewat menu ini." });
      }
      if ((target.role === "owner" || target.role === "pemantau") && req.user!.role !== "super_admin") {
        return res.status(403).json({ error: "Hanya Super Admin yang dapat menghapus akun ini." });
      }

      db.transaction(() => {
        db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
        db.prepare("DELETE FROM user_devices WHERE user_id = ?").run(userId);
        db.prepare("DELETE FROM attendance_logs WHERE user_id = ?").run(userId);
        db.prepare("DELETE FROM leave_requests WHERE user_id = ?").run(userId);
        db.prepare("DELETE FROM patrol_logs WHERE user_id = ?").run(userId);
        db.prepare("DELETE FROM guard_positions WHERE user_id = ?").run(userId);

        const rosters = db
          .prepare("SELECT id FROM shift_rosters WHERE user_id = ?")
          .all(userId) as Array<{ id: number }>;
        const deleteSwap = db.prepare("DELETE FROM shift_swaps WHERE roster_id = ?");
        for (const roster of rosters) deleteSwap.run(roster.id);
        db.prepare("DELETE FROM shift_swaps WHERE requester_id = ? OR target_user_id = ?").run(
          userId,
          userId,
        );
        db.prepare("DELETE FROM shift_rosters WHERE user_id = ?").run(userId);

        db.prepare("DELETE FROM incidents WHERE reporter_id = ?").run(userId);
        db.prepare("UPDATE incidents SET assigned_to = NULL WHERE assigned_to = ?").run(userId);
        db.prepare("DELETE FROM sos_alerts WHERE user_id = ?").run(userId);
        db.prepare("DELETE FROM chat_messages WHERE sender_id = ?").run(userId);
        db.prepare("DELETE FROM cash_advances WHERE user_id = ?").run(userId);
        db.prepare("DELETE FROM payroll_slips WHERE user_id = ?").run(userId);

        db.prepare("DELETE FROM users WHERE id = ? AND company_id = ?").run(userId, companyId);
      })();

      logAudit(
        companyId,
        req.user!,
        "USER_DELETED",
        "user",
        userId,
        `Pengguna ${target.full_name} dihapus beserta data terkaitnya.`,
      );
      res.json({ ok: true });
    },
  );

  app.patch(
    "/api/admin/users/:id/approve",
    requireAuth,
    requirePermission("users.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { approvalStatus } = req.body || {};
      if (!["approved", "rejected"].includes(approvalStatus)) {
        return res.status(400).json({ error: "Status persetujuan tidak valid." });
      }
      db.prepare(
        `UPDATE users SET approval_status = ? WHERE id = ? AND company_id = ?`,
      ).run(approvalStatus, Number(req.params.id), companyId);
      logAudit(
        companyId,
        req.user,
        `USER_${approvalStatus.toUpperCase()}`,
        "user",
        Number(req.params.id),
        `Status registrasi pengguna diubah ke ${approvalStatus}`,
      );
      res.json({ ok: true });
    },
  );

  app.post(
    "/api/admin/users/:id/reset-device",
    requireAuth,
    requirePermission("users.manage"),
    (req: AuthenticatedRequest, res) => {
      const userId = Number(req.params.id);
      if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(400).json({ error: "ID pengguna tidak valid." });
      }
      // Admin PT hanya boleh mereset perangkat pengguna di PT-nya sendiri;
      // super admin boleh lintas PT.
      const target = db
        .prepare(`SELECT id, company_id FROM users WHERE id = ?`)
        .get(userId) as { id: number; company_id: number } | undefined;
      if (
        !target ||
        (req.user!.role !== "super_admin" && target.company_id !== req.user!.company_id)
      ) {
        return res.status(404).json({ error: "Pengguna tidak ditemukan." });
      }
      db.prepare(`UPDATE user_devices SET is_active = 0 WHERE user_id = ?`).run(userId);
      logAudit(
        target.company_id,
        req.user,
        "DEVICE_BINDING_RESET",
        "user",
        userId,
        "Ikatan perangkat 1:1 direset oleh Admin/Supervisor.",
      );
      res.json({ ok: true });
    },
  );

  /**
   * Reset data wajah satu akun: pemiliknya wajib scan wajah ulang saat masuk
   * berikutnya. Dipakai bila wajah terdaftar keliru (mis. yang terekam wajah
   * rekan yang membantu) atau scan ditolak karena "mirip akun lain".
   */
  app.post(
    "/api/admin/users/:id/reset-face",
    requireAuth,
    requirePermission("users.manage"),
    (req: AuthenticatedRequest, res) => {
      const userId = Number(req.params.id);
      if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(400).json({ error: "ID pengguna tidak valid." });
      }
      const target = db
        .prepare(`SELECT id, company_id, role, full_name FROM users WHERE id = ?`)
        .get(userId) as { id: number; company_id: number; role: string; full_name: string } | undefined;
      if (
        !target ||
        (req.user!.role !== "super_admin" && target.company_id !== req.user!.company_id)
      ) {
        return res.status(404).json({ error: "Pengguna tidak ditemukan." });
      }
      if (target.role === "super_admin" && req.user!.role !== "super_admin") {
        return res.status(403).json({ error: "Wajah Super Admin tidak dapat direset lewat menu ini." });
      }
      db.prepare(`UPDATE users SET face_embedding = NULL, face_enrollment_url = NULL WHERE id = ?`).run(userId);
      logAudit(
        target.company_id,
        req.user,
        "FACE_RESET",
        "user",
        userId,
        `Data wajah ${target.full_name} direset; wajib scan wajah ulang saat masuk.`,
      );
      res.json({ ok: true });
    },
  );

  app.post(
    "/api/admin/sites",
    requireAuth,
    requirePermission("settings.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { code, name, address, timezone, geofenceRadiusM } = req.body || {};
      const location = readDeviceLocation(req.body);
      if (!code || !name || !address) {
        return res.status(400).json({ error: "Kode, nama, dan alamat site wajib diisi." });
      }
      if (!location) {
        return res
          .status(400)
          .json({ error: "Titik pusat site wajib diambil dari GPS perangkat." });
      }
      const result = db
        .prepare(
          `INSERT INTO sites
            (company_id, code, name, address, timezone, lat, lng, accuracy_m, geofence_radius_m, location_source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'device_gps')`,
        )
        .run(
          companyId,
          String(code).toUpperCase().trim(),
          String(name).trim(),
          String(address).trim(),
          ["WIB", "WITA", "WIT"].includes(timezone) ? timezone : "WIB",
          location.lat,
          location.lng,
          location.accuracyM,
          Number(geofenceRadiusM) || 150,
        );
      logAudit(
        companyId,
        req.user,
        "SITE_CREATED",
        "site",
        Number(result.lastInsertRowid),
        `Menambahkan site baru ${name}`,
      );
      res.status(201).json({ id: result.lastInsertRowid });
    },
  );

  app.patch(
    "/api/admin/sites/:id/location",
    requireAuth,
    requirePermission("settings.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const location = readDeviceLocation(req.body);
      if (!location) {
        return res
          .status(400)
          .json({ error: "Titik pusat site wajib diambil dari GPS perangkat." });
      }
      const id = Number(req.params.id);
      const site = db
        .prepare(`SELECT id, name, company_id FROM sites WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as { id: number; name: string; company_id: number } | undefined;
      if (!site) return res.status(404).json({ error: "Site tidak ditemukan." });

      db.prepare(
        `UPDATE sites SET lat = ?, lng = ?, accuracy_m = ?, location_source = 'device_gps'
         WHERE id = ? AND company_id = ?`,
      ).run(location.lat, location.lng, location.accuracyM, id, companyId);
      logAudit(
        companyId,
        req.user,
        "SITE_GPS_UPDATED",
        "site",
        id,
        `Titik pusat ${site.name} ditandai dari GPS perangkat (${location.lat.toFixed(6)}, ${location.lng.toFixed(6)})`,
      );
      res.json({ ok: true, id, location });
    },
  );

  app.get("/api/architecture/postgres-schema", requireAuth, requirePermission("settings.view", "settings.manage", "rbac.manage"), (_req, res) => {
    res.json({
      sql: POSTGRES_POSTGIS_SCHEMA_SQL,
      endpoints: REST_ENDPOINTS_SPEC,
    });
  });

  /*
   * ==================== 404 API UNTUK SEMUA METODE ====================
   *
   * Dulu satu-satunya penjaga adalah app.get("*") di bawah — dan itu HANYA
   * menangani GET. Akibatnya setiap POST/PUT/PATCH/DELETE ke alamat /api yang
   * tidak cocok jatuh ke penangan 404 bawaan Express, yang membalas HALAMAN
   * HTML. Di sisi aplikasi, api.ts membaca balasan HTML itu dan menampilkan
   * "Server mengembalikan halaman web, bukan data API. Pastikan backend
   * terbaru sudah dijalankan ulang." — pesan yang menuduh server ketinggalan
   * versi, padahal sebabnya hanya alamat/metode yang tidak cocok. Pendaftaran
   * memakai POST, jadi justru di situ pesan menyesatkan itu muncul.
   *
   * Diletakkan SETELAH semua route API dan SEBELUM penyajian berkas statis.
   */
  app.use((req, res, next) => {
    if (req.path === "/api" || req.path.startsWith("/api/")) {
      res.status(404).json({
        error: "API route tidak ditemukan",
        method: req.method,
        path: req.path,
      });
      return;
    }
    next();
  });

  // ==================== VITE / STATIC SERVING ====================
  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    // Express 4 memakai pola "*" (bukan sintaks Express 5 /{*splat}).
    // Route API sudah ditangani penjaga di atas untuk SEMUA metode, jadi di
    // sini tinggal mengembalikan index.html untuk BrowserRouter.
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Domain publik di belakang Nginx harus diizinkan, jika tidak Vite
        // membalas 403 "Blocked request" sebelum request mencapai route API.
        allowedHosts: viteAllowedHosts(),
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  /*
   * ==================== PENANGAN GALAT: API SELALU JSON ====================
   *
   * Sebelum ini TIDAK ADA penangan galat sama sekali, sehingga setiap galat
   * yang dilempar middleware dibalas Express dengan halaman HTML:
   *  - body JSON di atas 2 MB  -> body-parser melempar entity.too.large;
   *  - berkas unggahan > 5 MB  -> multer LIMIT_FILE_SIZE;
   *  - format berkas ditolak   -> galat dari fileFilter.
   * Ketiganya muncul di aplikasi sebagai "Server mengembalikan halaman web,
   * bukan data API" — pengguna disuruh menjalankan ulang backend padahal yang
   * salah adalah berkasnya. Terbukti pada 14 Des 2026: POST 2,1 MB ke
   * /api/auth/login membalas HTTP 413 text/html.
   *
   * Harus empat argumen (termasuk `next`) agar Express mengenalinya sebagai
   * penangan galat, dan harus didaftarkan PALING AKHIR.
   */
  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const galat = err as { type?: string; code?: string; message?: string; galatPengguna?: boolean };
    let status = 500;
    let pesan = "Terjadi kesalahan di server. Coba lagi beberapa saat lagi.";

    if (galat?.type === "entity.too.large") {
      status = 413;
      pesan = "Data yang dikirim terlalu besar (batas 2 MB). Kecilkan isian atau foto lalu coba lagi.";
    } else if (galat?.code === "LIMIT_FILE_SIZE") {
      status = 413;
      pesan = "Berkas terlalu besar. Maksimal 5 MB per berkas.";
    } else if (galat?.code === "LIMIT_UNEXPECTED_FILE") {
      status = 400;
      pesan = "Nama kolom berkas tidak dikenal oleh server.";
    } else if (galat?.galatPengguna && galat.message) {
      /* Galat yang memang ditujukan untuk dibaca pengguna, mis. dari
         fileFilter. Pesan selain ini TIDAK diteruskan supaya rincian internal
         server tidak bocor ke aplikasi. */
      status = 400;
      pesan = galat.message;
    } else {
      console.error("Galat tidak tertangani:", err);
    }

    if (req.path === "/api" || req.path.startsWith("/api/")) {
      res.status(status).json({ error: pesan });
      return;
    }
    res.status(status).type("text/plain").send(pesan);
  });

  server.listen(PORT, HOST, () => {
    console.log(`Aplikasi Patroli Server listening on http://${HOST}:${PORT}`);
    console.log(
      `Mode: ${process.env.NODE_ENV === "production" ? "production" : "development"}`,
    );
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});










