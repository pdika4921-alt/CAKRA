import crypto from "crypto";
import dotenv from "dotenv";
import express from "express";
import fs from "fs";
import http from "http";
import multer from "multer";
import path from "path";
import { createServer as createViteServer } from "vite";
import { WebSocket, WebSocketServer } from "ws";
import {
  type AuthenticatedRequest,
  type AuthUser,
  type UserRole,
  hashPassword,
  maskNik,
  rateLimit,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "./auth.ts";
import { db, initDatabase } from "./db.ts";
import { calculateEmployeePayroll } from "./payroll_calc.ts";
import {
  POSTGRES_POSTGIS_SCHEMA_SQL,
  REST_ENDPOINTS_SPEC,
} from "./schema_postgres.ts";

dotenv.config();
initDatabase();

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
    const safeExt = [".jpg", ".jpeg", ".png", ".webp"].includes(ext)
      ? ext
      : ".jpg";
    cb(null, `evidence_${Date.now()}_${crypto.randomBytes(6).toString("hex")}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Format file tidak didukung. Gunakan JPG, PNG, atau WEBP."));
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

function resolveCompanyScope(req: AuthenticatedRequest): number {
  const user = req.user!;
  if (user.role === "super_admin") {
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
    .prepare(`SELECT id, expires_at FROM sessions WHERE id = ? AND user_id = ?`)
    .get(payload.sessionId, payload.userId) as
    | { id: string; expires_at: number }
    | undefined;
  if (!session || Date.now() > session.expires_at) {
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
      "Authorization, Content-Type, Accept, Origin, X-Requested-With, X-Device-Fingerprint",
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

  // Serve uploaded evidence safely.
  app.use("/uploads", express.static(UPLOAD_DIR));
  // Jalur alternatif lewat /api/ agar foto tetap tampil walau Nginx hanya
  // mem-proxy prefix /api/ dan tidak mem-proxy /uploads/.
  app.use("/api/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));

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
        (client.companyId === companyId || client.role === "super_admin")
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

  // Server-side SOS escalation watchdog (runs every 15s)
  setInterval(() => {
    const activeSos = db
      .prepare(
        `SELECT s.id, s.company_id, s.escalation_level, s.created_at, s.ticket_no, c.sos_escalation_minutes
         FROM sos_alerts s
         JOIN companies c ON c.id = s.company_id
         WHERE s.status = 'active'`,
      )
      .all() as Array<{
      id: number;
      company_id: number;
      escalation_level: number;
      created_at: string;
      ticket_no: string | null;
      sos_escalation_minutes: number;
    }>;

    const nowMs = Date.now();
    for (const sos of activeSos) {
      const createdMs = Date.parse(sos.created_at.replace(" ", "T") + "Z");
      const minsElapsed = (nowMs - createdMs) / 60000;
      if (
        !Number.isNaN(minsElapsed) &&
        minsElapsed >= sos.sos_escalation_minutes * sos.escalation_level &&
        sos.escalation_level < 3
      ) {
        const nextLevel = sos.escalation_level + 1;
        db.prepare(`UPDATE sos_alerts SET escalation_level = ? WHERE id = ?`).run(
          nextLevel,
          sos.id,
        );
        broadcastToCompany(sos.company_id, "sos:updated", {
          id: sos.id,
          ticket_no: sos.ticket_no,
          escalation_level: nextLevel,
          autoEscalated: true,
        });
      }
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
    const trialAccounts: Record<string, { role: "super_admin" | "company_admin" | "supervisor" | "guard"; name: string }> = {
      "owner@cakra.id": { role: "super_admin", name: "Owner Trial Cakra" },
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
    const activeDevice = db
      .prepare(
        `SELECT id, device_fingerprint, device_model FROM user_devices WHERE user_id = ? AND is_active = 1`,
      )
      .get(user.id) as
      | { id: number; device_fingerprint: string; device_model: string }
      | undefined;

    if (activeDevice && activeDevice.device_fingerprint !== fp) {
      if (user.role === "guard" || user.role === "supervisor") {
        return res.status(403).json({
          error: `Perangkat ditolak: akun terikat pada perangkat ${activeDevice.device_model}. Hubungi Admin untuk reset device binding.`,
        });
      }
    } else if (!activeDevice) {
      db.prepare(
        `INSERT INTO user_devices (user_id, device_fingerprint, device_model, os_version)
         VALUES (?, ?, ?, 'Web/Mobile')`,
      ).run(user.id, fp, String(deviceModel || "Web Browser").slice(0, 100));
    } else {
      db.prepare(`UPDATE user_devices SET last_seen_at = datetime('now') WHERE id = ?`).run(
        activeDevice.id,
      );
    }

    const sessionId = crypto.randomUUID();
    const expiresAt = Date.now() + 1000 * 60 * 60 * 12;
    db.prepare(
      `INSERT INTO sessions (id, user_id, device_fingerprint, expires_at) VALUES (?, ?, ?, ?)`,
    ).run(sessionId, user.id, fp, expiresAt);

    logAudit(
      user.company_id,
      user,
      "LOGIN_SUCCESS",
      "user",
      user.id,
      `Login dari perangkat ${fp}`,
    );

    const token = signSessionToken({
      sessionId,
      userId: user.id,
      companyId: user.company_id,
      role: user.role,
    });

    res.json({
      token,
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

    const cid = Number(companyId) || 1;
    const sid = siteId ? Number(siteId) : 1;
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
      user.role === "super_admin"
        ? db.prepare(`SELECT id, code, name, sos_escalation_minutes FROM companies`).all()
        : db
            .prepare(`SELECT id, code, name, sos_escalation_minutes FROM companies WHERE id = ?`)
            .all(user.company_id);

    const sites =
      user.role === "super_admin"
        ? db.prepare(`SELECT * FROM sites WHERE is_active = 1`).all()
        : user.site_id && (user.role === "client" || user.role === "guard")
          ? db
              .prepare(`SELECT * FROM sites WHERE company_id = ? AND id = ? AND is_active = 1`)
              .all(user.company_id, user.site_id)
          : db
              .prepare(`SELECT * FROM sites WHERE company_id = ? AND is_active = 1`)
              .all(user.company_id);

    res.json({
      user: { ...user, nik: maskNik(user.nik) },
      companies,
      sites,
    });
  });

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
      .prepare(`SELECT password_hash FROM users WHERE id = ?`)
      .get(req.user!.id) as { password_hash: string | null } | undefined;
    if (row?.password_hash && !verifyPassword(String(currentPassword || ""), row.password_hash)) {
      return res.status(401).json({ error: "Kata sandi saat ini tidak sesuai." });
    }
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(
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
  app.get("/api/dashboard/overview", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const siteFilter = siteId ? "AND site_id = ?" : "";
    const args = siteId ? [companyId, siteId] : [companyId];

    const guardCount = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM users WHERE company_id = ? ${siteId ? "AND site_id = ?" : ""} AND role IN ('guard','supervisor') AND approval_status = 'approved'`,
        )
        .get(...args) as { c: number }
    ).c;

    const onlineGuards = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM guard_positions WHERE company_id = ? ${siteFilter} AND is_online = 1`,
        )
        .get(...args) as { c: number }
    ).c;

    const attendanceStats = db
      .prepare(
        `SELECT status, COUNT(*) as count FROM attendance_logs WHERE company_id = ? ${siteFilter} GROUP BY status`,
      )
      .all(...args) as Array<{ status: string; count: number }>;

    const patrolTotal = (
      db
        .prepare(`SELECT COUNT(*) as c FROM patrol_logs WHERE company_id = ? ${siteFilter}`)
        .get(...args) as { c: number }
    ).c;
    const patrolOnTime = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM patrol_logs WHERE company_id = ? ${siteFilter} AND status = 'on_time'`,
        )
        .get(...args) as { c: number }
    ).c;

    const openIncidents = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM incidents WHERE company_id = ? ${siteFilter} AND status IN ('dilaporkan','diproses')`,
        )
        .get(...args) as { c: number }
    ).c;

    const activeSos = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM sos_alerts WHERE company_id = ? ${siteFilter} AND status != 'resolved'`,
        )
        .get(...args) as { c: number }
    ).c;

    const kasbonPending = (
      db
        .prepare(
          `SELECT COALESCE(SUM(remaining_balance), 0) as total FROM cash_advances WHERE company_id = ? AND status IN ('pending','supervisor_approved','approved')`,
        )
        .get(companyId) as { total: number }
    ).total;

    const incidentsByCategory = db
      .prepare(
        `SELECT category, COUNT(*) as count FROM incidents WHERE company_id = ? ${siteFilter} GROUP BY category`,
      )
      .all(...args) as Array<{ category: string; count: number }>;

    const recentAudit = db
      .prepare(
        `SELECT id, actor_name, action, entity_type, details, created_at
         FROM audit_logs WHERE company_id = ? ORDER BY id DESC LIMIT 6`,
      )
      .all(companyId);

    const weeklyTrend = [
      { day: "Sen", kepatuhan: 91, kehadiran: 96, insiden: 1 },
      { day: "Sel", kepatuhan: 94, kehadiran: 98, insiden: 0 },
      { day: "Rab", kepatuhan: 89, kehadiran: 95, insiden: 2 },
      { day: "Kam", kepatuhan: 96, kehadiran: 99, insiden: 1 },
      { day: "Jum", kepatuhan: 95, kehadiran: 97, insiden: 0 },
      { day: "Sab", kepatuhan: 92, kehadiran: 94, insiden: 1 },
      {
        day: "Min",
        kepatuhan: patrolTotal > 0 ? Math.round((patrolOnTime / patrolTotal) * 100) : 95,
        kehadiran: 97,
        insiden: openIncidents,
      },
    ];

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
  app.get("/api/dashboard/attendance-distribution", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = resolveSiteScope(req, companyId);
    const from = readDateFilter(req.query.from, isoDaysAgo(29));
    const to = readDateFilter(req.query.to, isoDaysAgo(0));
    const userId = Number(req.query.user_id) || null;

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
  app.get("/api/dashboard/incident-distribution", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = resolveSiteScope(req, companyId);
    const from = readDateFilter(req.query.from, isoDaysAgo(29));
    const to = readDateFilter(req.query.to, isoDaysAgo(0));
    const groupBy = req.query.group_by === "severity" ? "severity" : "status";

    if (from > to) {
      return res.status(400).json({ error: "Rentang periode tidak valid (from > to)." });
    }

    const cacheKey = `inc:${companyId}:${siteId ?? "all"}:${from}:${to}:${groupBy}`;
    const body = cachedDistribution(cacheKey, () => {
      const args: Array<number | string> = [companyId, from, to];
      let where = "company_id = ? AND date(occurred_at) >= ? AND date(occurred_at) <= ?";
      if (siteId) {
        where += " AND site_id = ?";
        args.push(siteId);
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
  app.get("/api/monitoring/live", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const siteFilter = siteId ? "AND gp.site_id = ?" : "";
    const args = siteId ? [companyId, siteId] : [companyId];

    const guards = db
      .prepare(
        `SELECT gp.*, gp.battery_level_reported as battery_level,
          u.full_name, u.role, u.phone, s.name as site_name, s.timezone
         FROM guard_positions gp
         JOIN users u ON u.id = gp.user_id
         JOIN sites s ON s.id = gp.site_id
         WHERE gp.company_id = ? ${siteFilter}`,
      )
      .all(...args);

    const checkpoints = db
      .prepare(
        `SELECT * FROM checkpoints WHERE company_id = ? ${siteId ? "AND site_id = ?" : ""} AND location_source = 'device_gps' ORDER BY sequence_order ASC`,
      )
      .all(...args);

    const sites = db
      .prepare(
        `SELECT * FROM sites WHERE company_id = ? ${siteId ? "AND id = ?" : ""} AND is_active = 1 AND location_source = 'device_gps'`,
      )
      .all(...args);

    const incidents = db
      .prepare(
        `SELECT i.id, i.title, i.severity, i.status, i.lat, i.lng, i.occurred_at, u.full_name as reporter_name
         FROM incidents i JOIN users u ON u.id = i.reporter_id
         WHERE i.company_id = ? ${siteId ? "AND i.site_id = ?" : ""} AND i.lat IS NOT NULL`,
      )
      .all(...args);

    const sosAlerts = db
      .prepare(
        `SELECT sa.*, u.full_name as guard_name, u.phone as guard_phone, s.name as site_name
         FROM sos_alerts sa
         JOIN users u ON u.id = sa.user_id
         JOIN sites s ON s.id = sa.site_id
         WHERE sa.company_id = ? ${siteId ? "AND sa.site_id = ?" : ""}
         ORDER BY sa.id DESC LIMIT 20`,
      )
      .all(...args);

    const patrolPlayback = db
      .prepare(
        `SELECT pl.id, pl.lat, pl.lng, pl.scanned_at, pl.status, c.name as checkpoint_name, u.full_name as guard_name
         FROM patrol_logs pl
         JOIN checkpoints c ON c.id = pl.checkpoint_id
         JOIN users u ON u.id = pl.user_id
         WHERE pl.company_id = ? ${siteId ? "AND pl.site_id = ?" : ""}
         ORDER BY pl.scanned_at ASC LIMIT 50`,
      )
      .all(...args);

    res.json({ guards, checkpoints, sites, incidents, sosAlerts, patrolPlayback });
  });

  app.get("/api/sos/alerts", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const { q, status, from, to, page = "1", page_size = "10", site_id } = req.query;
    
    const pageNum = Math.max(1, Number(page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(page_size) || 10));
    const offset = (pageNum - 1) * pageSize;

    let siteIdNum = site_id ? Number(site_id) : (req.user!.site_id || null);
    if (req.user!.role === "client" && req.user!.site_id) {
      siteIdNum = req.user!.site_id;
    }

    const conditions: string[] = ["sa.company_id = ?"];
    const params: any[] = [companyId];

    if (siteIdNum) {
      conditions.push("sa.site_id = ?");
      params.push(siteIdNum);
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
             resolved_user.full_name as resolved_by_name
      FROM sos_alerts sa
      JOIN users u ON u.id = sa.user_id
      JOIN sites s ON s.id = sa.site_id
      LEFT JOIN users resolved_user ON resolved_user.id = sa.resolved_by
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

  app.post("/api/monitoring/position", requireAuth, (req: AuthenticatedRequest, res) => {
    const location = readDeviceLocation(req.body);
    if (!location) {
      return res.status(400).json({ error: "Koordinat GPS perangkat wajib dikirim." });
    }
    const { siteId, batteryLevel, lastActivity } = req.body || {};
    const targetUserId = req.user!.id;
    const companyId = resolveCompanyScope(req);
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

  function generateTicketNo(companyId: number, createdAtIso: string): string {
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
    // Nomor urut berikutnya untuk hari ini (per perusahaan). Penghitungan dan
    // INSERT berjalan sinkron dalam satu proses; unique index ticket_no menjadi
    // pengaman terakhir jika ada penulisan bersamaan.
    const last = db
      .prepare(
        `SELECT COALESCE(MAX(CAST(SUBSTR(ticket_no, 14) AS INTEGER)), 0) as max_n
           FROM sos_alerts WHERE ticket_no LIKE ? AND company_id = ?`,
      )
      .get(`${prefix}-%`, companyId) as { max_n: number };
    return `${prefix}-${String((last?.max_n ?? 0) + 1).padStart(4, "0")}`;
  }

  app.post("/api/sos/trigger", requireAuth, rateLimit(15, 60_000), (req: AuthenticatedRequest, res) => {
    if (req.user!.role === "client") {
      return res.status(403).json({ error: "Klien tidak dapat memicu SOS petugas." });
    }
    const location = readDeviceLocation(req.body);
    if (!location) {
      return res
        .status(400)
        .json({ error: "SOS hanya dapat dipicu dengan koordinat GPS perangkat yang asli." });
    }
    const companyId = resolveCompanyScope(req);
    const { siteId, note } = req.body || {};
    const sid = Number(siteId) || req.user!.site_id || 1;
    const site = db
      .prepare(`SELECT name FROM sites WHERE id = ? AND company_id = ?`)
      .get(sid, companyId) as { name: string } | undefined;

    let ticketNo = generateTicketNo(companyId, new Date().toISOString());

    const insertSos = db.prepare(
      `INSERT INTO sos_alerts
        (company_id, site_id, user_id, lat, lng, accuracy_m, location_source, status, escalation_level, note, ticket_no)
       VALUES (?, ?, ?, ?, ?, ?, 'device_gps', 'active', 1, ?, ?)`,
    );
    let result: { lastInsertRowid: number | bigint } | undefined;
    // Unique index ticket_no menjaga duplikasi; ulangi dengan nomor berikutnya
    // bila ada dua SOS masuk bersamaan.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        result = insertSos.run(
          companyId,
          sid,
          req.user!.id,
          location.lat,
          location.lng,
          location.accuracyM,
          String(note || "Sinyal darurat ditekan dari perangkat petugas"),
          ticketNo,
        );
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (attempt < 4 && message.includes("UNIQUE constraint failed: sos_alerts.ticket_no")) {
          ticketNo = generateTicketNo(companyId, new Date().toISOString());
          continue;
        }
        throw error;
      }
    }
    if (!result) throw new Error("Gagal membuat tiket SOS.");

    const sos = db
      .prepare(
        `SELECT sa.*, u.full_name as guard_name, u.phone as guard_phone, s.name as site_name, ticket_no
         FROM sos_alerts sa
         JOIN users u ON u.id = sa.user_id
         JOIN sites s ON s.id = sa.site_id
         WHERE sa.id = ?`,
      )
      .get(result.lastInsertRowid) as { ticket_no?: string };

    logAudit(
      companyId,
      req.user,
      "SOS_TRIGGERED",
      "sos_alert",
      Number(result.lastInsertRowid),
      `SOS dipicu di ${site?.name || sid}, tiket ${sos.ticket_no}`,
    );
    broadcastToCompany(companyId, "sos:triggered", sos);
    res.status(201).json(sos);
  });

  app.patch(
    "/api/sos/:id/status",
    requireAuth,
    requireRole("super_admin", "company_admin", "supervisor"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const sosId = Number(req.params.id);
      const { status, resolutionNote } = req.body || {};
      if (!["acknowledged", "en_route", "resolved"].includes(status)) {
        return res.status(400).json({ error: "Status SOS tidak valid." });
      }

      if (status === "acknowledged" || status === "en_route") {
        db.prepare(
          `UPDATE sos_alerts
           SET status = ?, acknowledged_by_name = COALESCE(acknowledged_by_name, ?),
               acknowledged_at = COALESCE(acknowledged_at, datetime('now'))
           WHERE id = ? AND company_id = ?`,
        ).run(status, req.user!.full_name, sosId, companyId);
      } else {
        db.prepare(
          `UPDATE sos_alerts
           SET status = 'resolved', resolved_by_name = ?, resolved_at = datetime('now'),
               resolution_note = ?
           WHERE id = ? AND company_id = ?`,
        ).run(
          req.user!.full_name,
          String(resolutionNote || "Situasi aman terkendali"),
          sosId,
          companyId,
        );
      }

      const updated = db
        .prepare(
          `SELECT sa.*, u.full_name as guard_name, s.name as site_name
           FROM sos_alerts sa
           JOIN users u ON u.id = sa.user_id
           JOIN sites s ON s.id = sa.site_id
           WHERE sa.id = ?`,
        )
        .get(sosId);

      logAudit(
        companyId,
        req.user,
        `SOS_${String(status).toUpperCase()}`,
        "sos_alert",
        sosId,
        `Status SOS diperbarui menjadi ${status}`,
      );
      broadcastToCompany(companyId, "sos:updated", updated);
      res.json(updated);
    },
  );

  // ==================== ATTENDANCE & BIOMETRICS ====================
  app.get("/api/attendance", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const args = siteId ? [companyId, siteId] : [companyId];
    const siteFilter = siteId ? "AND a.site_id = ?" : "";

    const logs = (
      db
      .prepare(
        `SELECT a.*, u.full_name, u.nik, u.role, s.name as site_name, s.geofence_radius_m
         FROM attendance_logs a
         JOIN users u ON u.id = a.user_id
         JOIN sites s ON s.id = a.site_id
         WHERE a.company_id = ? ${siteFilter}
         ORDER BY a.id DESC LIMIT 100`,
      )
      .all(...args) as Array<Record<string, unknown>>
    ).map((row) => ({
        ...row,
        nik: maskNik(String(row.nik || "")),
      }));

    const leaves = db
      .prepare(
        `SELECT l.*, u.full_name, s.name as site_name
         FROM leave_requests l
         JOIN users u ON u.id = l.user_id
         JOIN sites s ON s.id = l.site_id
         WHERE l.company_id = ? ${siteId ? "AND l.site_id = ?" : ""}
         ORDER BY l.id DESC`,
      )
      .all(...args);

    res.json({ logs, leaves });
  });

  app.post("/api/attendance/check-in", requireAuth, (req: AuthenticatedRequest, res) => {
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
      isMockLocation,
      isRootedDevice,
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
    if (isMockLocation || isRootedDevice) {
      return res.status(403).json({
        error: "Absensi ditolak: terdeteksi Fake GPS / Mock Location atau perangkat Root/Jailbreak.",
      });
    }

    const sid = Number(siteId) || req.user!.site_id || 1;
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
        }
      | undefined;
    if (!site) return res.status(404).json({ error: "Site tidak ditemukan." });

    const hasSiteGps = site.location_source === "device_gps";
    const distanceM = hasSiteGps
      ? haversineMeters(location.lat, location.lng, site.lat, site.lng)
      : 0;
    const isGeofenceValid = hasSiteGps && distanceM <= site.geofence_radius_m ? 1 : 0;

    // Skor biometrik tidak lagi disimulasikan. Jika ada perangkat yang benar-benar
    // mengirim skor, nilainya tetap divalidasi; jika tidak, kolom dibiarkan NULL.
    const optionalScore = (value: unknown): number | null => {
      if (value === undefined || value === null || value === "") return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const liveness = optionalScore(livenessScore);
    const faceScore = optionalScore(faceMatchScore);
    let verifiedFaceScore = faceScore;
    if (Array.isArray(faceEmbedding) && faceEmbedding.length === 128) {
      const enrolled = db.prepare(`SELECT face_embedding FROM users WHERE id = ?`).get(req.user!.id) as { face_embedding?: string | null } | undefined;
      try {
        const reference = JSON.parse(enrolled?.face_embedding || "null") as unknown;
        if (!Array.isArray(reference) || reference.length !== 128) throw new Error("missing");
        const distance = Math.sqrt(reference.reduce((sum: number, value, index) => sum + (Number(value) - Number(faceEmbedding[index])) ** 2, 0));
        verifiedFaceScore = Math.max(0, Math.min(100, 100 - distance * 100));
      } catch {
        return res.status(422).json({ error: "Biometrik wajah belum terdaftar dengan benar. Hubungi admin." });
      }
    } else {
      return res.status(422).json({ error: "Scan biometrik wajah wajib dilakukan sebelum absensi." });
    }
    if ((liveness !== null && liveness < 85) || verifiedFaceScore < 85) {
      return res.status(422).json({
        error: "Verifikasi wajah / Liveness detection gagal. Pastikan pencahayaan cukup dan gunakan kamera langsung.",
      });
    }

    const nowHour = new Date().getHours();
    const status = nowHour > 8 && nowHour < 13 ? "terlambat" : "hadir";
    const today = new Date().toISOString().slice(0, 10);

    const result = db
      .prepare(
        `INSERT INTO attendance_logs
          (company_id, site_id, user_id, attendance_date, status, check_in_at,
           lat, lng, accuracy_m, location_source, distance_m, liveness_score,
           face_match_score, is_geofence_valid, is_mock_location, is_rooted_device, selfie_url)
         VALUES (?, ?, ?, ?, ?, datetime('now'), ?, ?, ?, 'device_gps', ?, ?, ?, ?, 0, 0, ?)`,
      )
      .run(
        companyId,
        sid,
        req.user!.id,
        today,
        status,
        location.lat,
        location.lng,
        location.accuracyM,
        distanceM,
        liveness,
        verifiedFaceScore,
        isGeofenceValid,
        selfieUrl ? String(selfieUrl) : null,
      );

    logAudit(
      companyId,
      req.user,
      "ATTENDANCE_CHECK_IN",
      "attendance",
      Number(result.lastInsertRowid),
      `Check-in GPS di ${site.name} (${hasSiteGps ? `jarak ${distanceM}m` : "titik site belum di-GPS"}, akurasi ${location.accuracyM ?? "-"}m)`,
    );

    res.status(201).json({
      id: result.lastInsertRowid,
      status,
      distanceM,
      isGeofenceValid: Boolean(isGeofenceValid),
      warning:
        !hasSiteGps
          ? `Site ${site.name} belum memiliki titik GPS. Check-in tetap dicatat; minta admin menandai titik site dari perangkat.`
          : isGeofenceValid === 0
            ? `Lokasi Anda berada ${distanceM}m dari pusat ${site.name} (radius ${site.geofence_radius_m}m). Check-in tetap dicatat dengan status di luar geofence.`
            : null,
    });
  });

  app.post("/api/attendance/check-out", requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.user!.role === "client") {
      return res.status(403).json({ error: "Klien tidak dapat melakukan absensi." });
    }
    const companyId = resolveCompanyScope(req);
    const today = new Date().toISOString().slice(0, 10);
    const log = db
      .prepare(
        `SELECT id FROM attendance_logs WHERE company_id = ? AND user_id = ? AND attendance_date = ? AND check_in_at IS NOT NULL AND check_out_at IS NULL ORDER BY id DESC LIMIT 1`,
      )
      .get(companyId, req.user!.id, today) as { id: number } | undefined;
    if (!log) {
      return res.status(400).json({ error: "Tidak ada sesi check-in aktif hari ini." });
    }
    db.prepare(`UPDATE attendance_logs SET check_out_at = datetime('now') WHERE id = ?`).run(log.id);
    logAudit(companyId, req.user, "ATTENDANCE_CHECK_OUT", "attendance", log.id, "Check-out / selesai shift");
    res.json({ id: log.id, checkOutAt: new Date().toISOString() });
  });

  app.post(
    "/api/attendance/:id/correct",
    requireAuth,
    requireRole("super_admin", "company_admin", "supervisor"),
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

  app.post("/api/leaves", requireAuth, (req: AuthenticatedRequest, res) => {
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
    requireRole("super_admin", "company_admin", "supervisor"),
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
  app.get("/api/patrols", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const args = siteId ? [companyId, siteId] : [companyId];
    const siteFilter = siteId ? "AND site_id = ?" : "";

    const checkpoints = db
      .prepare(
        `SELECT c.*, s.name as site_name FROM checkpoints c JOIN sites s ON s.id = c.site_id
         WHERE c.company_id = ? ${siteId ? "AND c.site_id = ?" : ""} ORDER BY c.site_id, c.sequence_order`,
      )
      .all(...args);

    const routes = db
      .prepare(
        `SELECT r.*, s.name as site_name FROM patrol_routes r JOIN sites s ON s.id = r.site_id
         WHERE r.company_id = ? ${siteId ? "AND r.site_id = ?" : ""}`,
      )
      .all(...args);

    const logs = db
      .prepare(
        `SELECT pl.*, c.name as checkpoint_name, c.code as checkpoint_code, u.full_name as guard_name, s.name as site_name
         FROM patrol_logs pl
         JOIN checkpoints c ON c.id = pl.checkpoint_id
         JOIN users u ON u.id = pl.user_id
         JOIN sites s ON s.id = pl.site_id
         WHERE pl.company_id = ? ${siteId ? "AND pl.site_id = ?" : ""}
         ORDER BY pl.id DESC LIMIT 100`,
      )
      .all(...args);

    void siteFilter;
    res.json({ checkpoints, routes, logs });
  });

  app.post(
    "/api/checkpoints",
    requireAuth,
    requireRole("super_admin", "company_admin", "supervisor"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { siteId, code, name, radiusM, sequenceOrder } = req.body || {};
      const location = readDeviceLocation(req.body);
      if (!code || !name || !siteId) {
        return res.status(400).json({ error: "Kode, nama, dan site checkpoint wajib diisi." });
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
          Number(radiusM) || 35,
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

  app.post("/api/patrols/sync", requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.user!.role === "client") {
      return res.status(403).json({ error: "Klien hanya memiliki akses baca." });
    }
    const companyId = resolveCompanyScope(req);
    const items = Array.isArray(req.body?.logs) ? req.body.logs : [req.body];
    const results: Array<{ idempotencyKey: string; status: string; inserted: boolean }> = [];

    for (const item of items) {
      if (!item?.checkpointId || !item?.idempotencyKey) continue;
      const existing = db
        .prepare(`SELECT id, status FROM patrol_logs WHERE idempotency_key = ?`)
        .get(String(item.idempotencyKey)) as { id: number; status: string } | undefined;
      if (existing) {
        results.push({ idempotencyKey: item.idempotencyKey, status: existing.status, inserted: false });
        continue;
      }

      const cp = db
        .prepare(`SELECT * FROM checkpoints WHERE id = ? AND company_id = ?`)
        .get(Number(item.checkpointId), companyId) as
        | {
            id: number;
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
      if (!cp) continue;

      // Checkpoint hanya sah jika payload QR benar-benar berasal dari scan
      // dan cocok dengan kode/secret checkpoint. Foto saja tidak cukup.
      const rawQr = item.qrPayload ?? item.qrSecret;
      if (!rawQr) {
        results.push({
          idempotencyKey: String(item.idempotencyKey),
          status: "qr_required",
          inserted: false,
        });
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
        results.push({
          idempotencyKey: String(item.idempotencyKey),
          status: "qr_invalid",
          inserted: false,
        });
        continue;
      }

      const location = readDeviceLocation(item);
      if (!location || cp.location_source !== "device_gps") {
        results.push({
          idempotencyKey: String(item.idempotencyKey),
          status: "location_invalid",
          inserted: false,
        });
        continue;
      }
      const dist = haversineMeters(location.lat, location.lng, cp.lat, cp.lng);
      const status =
        dist > cp.radius_m ? "out_of_radius" : item.isLate ? "late" : "on_time";

      db.prepare(
        `INSERT INTO patrol_logs
          (company_id, site_id, user_id, checkpoint_id, idempotency_key, scanned_at,
           lat, lng, accuracy_m, location_source, distance_m, photo_url, notes, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'device_gps', ?, ?, ?, ?)`,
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

  // ==================== INCIDENTS ====================
  app.get("/api/incidents", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const siteId = req.query.siteId ? Number(req.query.siteId) : null;
    const args = siteId ? [companyId, siteId] : [companyId];
    const rows = db
      .prepare(
        `SELECT i.*, u.full_name as reporter_name, a.full_name as assignee_name, s.name as site_name
         FROM incidents i
         JOIN users u ON u.id = i.reporter_id
         LEFT JOIN users a ON a.id = i.assigned_to
         JOIN sites s ON s.id = i.site_id
         WHERE i.company_id = ? ${siteId ? "AND i.site_id = ?" : ""}
         ORDER BY i.id DESC`,
      )
      .all(...args);
    res.json({ incidents: rows });
  });

  app.post("/api/incidents", requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.user!.role === "client") {
      return res.status(403).json({ error: "Klien tidak dapat membuat laporan insiden baru." });
    }
    const companyId = resolveCompanyScope(req);
    const { siteId, title, category, severity, chronology, witnesses, photos } = req.body || {};
    const location = readDeviceLocation(req.body);
    if (!title || !category || !chronology) {
      return res.status(400).json({ error: "Judul, kategori, dan kronologi wajib diisi." });
    }
    if (!location) {
      return res.status(400).json({ error: "Laporan insiden wajib menyertakan GPS perangkat." });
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
        JSON.stringify(Array.isArray(photos) ? photos : []),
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

  app.get("/api/incidents/:id", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const row = db
      .prepare(
        `SELECT i.*, u.full_name as reporter_name, a.full_name as assignee_name, s.name as site_name
         FROM incidents i
         JOIN users u ON u.id = i.reporter_id
         LEFT JOIN users a ON a.id = i.assigned_to
         JOIN sites s ON s.id = i.site_id
         WHERE i.id = ? AND i.company_id = ?`,
      )
      .get(Number(req.params.id), companyId);
    if (!row) return res.status(404).json({ error: "Insiden tidak ditemukan." });
    res.json({ incident: row });
  });

  app.patch(
    "/api/incidents/:id",
    requireAuth,
    requireRole("super_admin", "company_admin", "supervisor"),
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

  app.post("/api/incidents/:id/comments", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const { text } = req.body || {};
    if (!text) return res.status(400).json({ error: "Komentar tidak boleh kosong." });
    const row = db
      .prepare(`SELECT comments_json FROM incidents WHERE id = ? AND company_id = ?`)
      .get(Number(req.params.id), companyId) as { comments_json: string } | undefined;
    if (!row) return res.status(404).json({ error: "Insiden tidak ditemukan." });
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
    requireRole("super_admin", "company_admin", "supervisor"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const siteId = req.query.siteId ? Number(req.query.siteId) : null;
      const siteArgs = siteId ? [companyId, siteId] : [companyId];
      const readCount = (row: { count?: number } | undefined) => Number(row?.count || 0);

      // Supervisor hanya perlu melihat kasbon yang belum ia setujui.
      // Admin/HRD melihat kasbon pending + yang sudah di-ACC atasan.
      const kasbonStatuses =
        req.user!.role === "supervisor"
          ? ["pending"]
          : ["pending", "supervisor_approved"];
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
  app.get("/api/chat/rooms", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const userId = req.user?.id ?? 0;
    const rooms = db
      .prepare(
        `SELECT r.*,
          (SELECT body FROM chat_messages m WHERE m.room_id = r.id ORDER BY m.id DESC LIMIT 1) as last_message,
          (SELECT created_at FROM chat_messages m WHERE m.room_id = r.id ORDER BY m.id DESC LIMIT 1) as last_at,
          (SELECT attachment_url FROM chat_messages m WHERE m.room_id = r.id ORDER BY m.id DESC LIMIT 1) as last_attachment_url,
          (SELECT COUNT(*) FROM chat_messages m WHERE m.room_id = r.id AND m.is_read = 0 AND m.sender_id != ?) as unread_count
         FROM chat_rooms r WHERE r.company_id = ? ORDER BY r.id ASC`,
      )
      .all(userId, companyId);
    res.json({ rooms });
  });

  app.get("/api/chat/rooms/:id/messages", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const room = db
      .prepare(`SELECT id FROM chat_rooms WHERE id = ? AND company_id = ?`)
      .get(Number(req.params.id), companyId);
    if (!room) return res.status(404).json({ error: "Ruang chat tidak ditemukan." });

    const messages = db
      .prepare(`SELECT * FROM chat_messages WHERE room_id = ? ORDER BY id ASC`)
      .all(Number(req.params.id));
    db.prepare(
      `UPDATE chat_messages SET is_read = 1 WHERE room_id = ? AND sender_id != ?`,
    ).run(Number(req.params.id), req.user?.id ?? 0);
    res.json({ messages });
  });

  app.post("/api/chat/rooms/:id/messages", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const roomId = Number(req.params.id);
    const room = db
      .prepare(`SELECT id FROM chat_rooms WHERE id = ? AND company_id = ?`)
      .get(roomId, companyId);
    if (!room) return res.status(404).json({ error: "Ruang chat tidak ditemukan." });

    const { body, messageType, attachmentUrl, lat, lng } = req.body || {};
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
    requireRole("super_admin", "company_admin", "supervisor"),
    (req: AuthenticatedRequest, res) => {
      db.prepare(
        `UPDATE chat_messages SET is_moderated = 1, body = '[Pesan dimoderasi oleh Supervisor sesuai kebijakan]' WHERE id = ?`,
      ).run(Number(req.params.id));
      res.json({ ok: true });
    },
  );

  // ==================== SHIFTS & ROSTER ====================
  app.get("/api/shifts", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const shifts = db
      .prepare(`SELECT * FROM shifts WHERE company_id = ?`)
      .all(companyId);
    const rosters = db
      .prepare(
        `SELECT sr.*, u.full_name, u.role, sh.code as shift_code, sh.name as shift_name, sh.start_time, sh.end_time, sh.max_hours, s.name as site_name
         FROM shift_rosters sr
         JOIN users u ON u.id = sr.user_id
         JOIN shifts sh ON sh.id = sr.shift_id
         JOIN sites s ON s.id = sr.site_id
         WHERE sr.company_id = ? ORDER BY sr.roster_date DESC, sh.start_time ASC`,
      )
      .all(companyId);
    const swaps = db
      .prepare(
        `SELECT sw.*, req.full_name as requester_name, tgt.full_name as target_name, sr.roster_date, sh.name as shift_name
         FROM shift_swaps sw
         JOIN users req ON req.id = sw.requester_id
         JOIN users tgt ON tgt.id = sw.target_user_id
         JOIN shift_rosters sr ON sr.id = sw.roster_id
         JOIN shifts sh ON sh.id = sr.shift_id
         WHERE sw.company_id = ? ORDER BY sw.id DESC`,
      )
      .all(companyId);
    const personnel = db
      .prepare(
        `SELECT id, full_name, role, site_id FROM users WHERE company_id = ? AND role IN ('guard','supervisor') AND approval_status = 'approved'`,
      )
      .all(companyId);

    res.json({ shifts, rosters, swaps, personnel });
  });

  app.post(
    "/api/shifts/rosters",
    requireAuth,
    requireRole("super_admin", "company_admin", "supervisor"),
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
      // Max weekly hours check (> 48h warning/block)
      const existingCount = (
        db
          .prepare(`SELECT COUNT(*) as c FROM shift_rosters WHERE user_id = ?`)
          .get(Number(userId)) as { c: number }
      ).c;
      if (existingCount >= 6) {
        return res.status(422).json({
          error: "Batas jam kerja mingguan (48 jam / 6 shift) tercapai untuk petugas ini.",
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

  app.post("/api/shifts/swaps", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const { targetUserId, rosterId, reason } = req.body || {};
    if (!targetUserId || !rosterId || !reason) {
      return res.status(400).json({ error: "Lengkapi target petugas, jadwal, dan alasan." });
    }
    const result = db
      .prepare(
        `INSERT INTO shift_swaps (company_id, requester_id, target_user_id, roster_id, reason)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(companyId, req.user!.id, Number(targetUserId), Number(rosterId), String(reason));
    broadcastToCompany(companyId, "approval:new", {
      type: "tukar_shift",
      id: result.lastInsertRowid,
    });
    res.status(201).json({ id: result.lastInsertRowid });
  });

  app.patch(
    "/api/shifts/swaps/:id",
    requireAuth,
    requireRole("super_admin", "company_admin", "supervisor"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { status } = req.body || {};
      if (!["approved", "rejected"].includes(status)) {
        return res.status(400).json({ error: "Status tidak valid." });
      }
      const swap = db
        .prepare(`SELECT * FROM shift_swaps WHERE id = ? AND company_id = ?`)
        .get(Number(req.params.id), companyId) as
        | { id: number; target_user_id: number; roster_id: number }
        | undefined;
      if (!swap) return res.status(404).json({ error: "Pengajuan tukar shift tidak ditemukan." });

      db.transaction(() => {
        db.prepare(
          `UPDATE shift_swaps SET status = ?, approved_by_name = ? WHERE id = ?`,
        ).run(status, req.user!.full_name, swap.id);
        if (status === "approved") {
          db.prepare(`UPDATE shift_rosters SET user_id = ? WHERE id = ?`).run(
            swap.target_user_id,
            swap.roster_id,
          );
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
    requireRole("super_admin", "company_admin", "supervisor", "guard"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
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
                 WHERE ps.payroll_period_id = ? ${req.user!.role === "guard" ? "AND ps.user_id = ?" : ""}`,
              )
              .all(...(req.user!.role === "guard" ? [periodId, req.user!.id] : [periodId])) as Array<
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
           WHERE ca.company_id = ? ${req.user!.role === "guard" ? "AND ca.user_id = ?" : ""}
           ORDER BY ca.id DESC`,
        )
        .all(...(req.user!.role === "guard" ? [companyId, req.user!.id] : [companyId]));

      res.json({ periods, slips, bpjsConfigs, terConfigs, kasbons });
    },
  );

  app.post(
    "/api/payroll/process",
    requireAuth,
    requireRole("super_admin", "company_admin"),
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
    requireRole("super_admin", "company_admin"),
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
    requireRole("super_admin", "company_admin"),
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
    requireRole("super_admin", "company_admin"),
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

  app.get("/api/kasbon", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const rows = db.prepare(
      `SELECT ca.*, u.full_name, u.base_salary
       FROM cash_advances ca JOIN users u ON u.id = ca.user_id
       WHERE ca.company_id = ? ${req.user!.role === "guard" ? "AND ca.user_id = ?" : ""}
       ORDER BY ca.created_at DESC, ca.id DESC`,
    ).all(...(req.user!.role === "guard" ? [companyId, req.user!.id] : [companyId])) as Array<Record<string, unknown>>;
    const own = db.prepare("SELECT base_salary FROM users WHERE id = ?").get(req.user!.id) as { base_salary?: number } | undefined;
    const activeStatuses = ["pending", "supervisor_approved", "approved"];
    const used = rows.filter((row) => row.user_id === req.user!.id && activeStatuses.includes(String(row.status)))
      .reduce((sum, row) => sum + Number(row.remaining_balance || row.amount || 0), 0);
    res.json({ kasbons: rows, baseSalary: Number(own?.base_salary || 0), usedThisMonth: used });
  });

  app.post("/api/kasbon", requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.user!.role === "client") {
      return res.status(403).json({ error: "Akses ditolak." });
    }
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
  });

  app.patch(
    "/api/kasbon/:id",
    requireAuth,
    requireRole("super_admin", "company_admin", "supervisor"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { status, approvedAmount, approvedInstallments, note } = req.body || {};
      if (!["supervisor_approved", "approved", "rejected"].includes(status)) {
        return res.status(400).json({ error: "Status kasbon tidak valid." });
      }
      if (status === "approved" && req.user!.role === "supervisor") {
        return res.status(403).json({
          error: "Persetujuan final kasbon hanya dapat dilakukan oleh HRD / Admin Perusahaan.",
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

  // ==================== PAYROLL V2 (SPEC) ====================
  app.get("/api/payroll/v2/settings", requireAuth, requireRole("super_admin", "company_admin"), (req, res) => {
    const row = db.prepare("SELECT * FROM payroll_settings ORDER BY id ASC LIMIT 1").get();
    res.json(row || {});
  });

  app.put("/api/payroll/v2/settings", requireAuth, requireRole("super_admin", "company_admin"), (req, res) => {
    const {
      hari_kerja_standar,
      tarif_lembur_default,
      persen_bpjs_kesehatan,
      persen_bpjs_tk,
      progresif_tier_1,
      progresif_tier_2,
      progresif_tier_3,
      batas_maksimal_kasbon_persen,
    } = req.body || {};
    db.prepare(
      `UPDATE payroll_settings
       SET hari_kerja_standar = ?, tarif_lembur_default = ?, persen_bpjs_kesehatan = ?, persen_bpjs_tk = ?,
           progresif_tier_1 = ?, progresif_tier_2 = ?, progresif_tier_3 = ?, batas_maksimal_kasbon_persen = ?
       WHERE id = (SELECT id FROM payroll_settings ORDER BY id ASC LIMIT 1)`,
    ).run(
      Number(hari_kerja_standar) || 26,
      Number(tarif_lembur_default) || 25000,
      Number(persen_bpjs_kesehatan) || 1,
      Number(persen_bpjs_tk) || 3,
      Number(progresif_tier_1) || 0,
      Number(progresif_tier_2) || 0,
      Number(progresif_tier_3) || 0,
      Number(batas_maksimal_kasbon_persen) || 40,
    );
    res.json({ ok: true });
  });

  app.get("/api/payroll/v2/master-gaji", requireAuth, requireRole("super_admin", "company_admin", "supervisor"), (req, res) => {
    const companyId = resolveCompanyScope(req);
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

  app.put("/api/payroll/v2/master-gaji/:userId", requireAuth, requireRole("super_admin", "company_admin"), (req, res) => {
    const { jabatan, gaji_pokok, tarif_lembur_per_jam, ikut_bpjs } = req.body || {};
    const gaji = Number(gaji_pokok) || 0;
    const ikut = ikut_bpjs ? 1 : 0;
    const potongan = ikut ? Math.round(gaji * 0.04) : 0;
    db.prepare(
      `UPDATE master_gaji_karyawan
       SET jabatan = ?, gaji_pokok = ?, tarif_lembur_per_jam = ?, ikut_bpjs = ?, potongan_bpjs_tetap = ?
       WHERE user_id = ?`,
    ).run(String(jabatan || "Anggota"), gaji, Number(tarif_lembur_per_jam) || 25000, ikut, potongan, Number(req.params.userId));
    res.json({ ok: true });
  });

  app.post("/api/payroll/v2/periods", requireAuth, requireRole("super_admin", "company_admin"), (req, res) => {
    const companyId = resolveCompanyScope(req);
    const { bulan, tahun, site_lokasi } = req.body || {};
    const settings = db.prepare("SELECT * FROM payroll_settings ORDER BY id ASC LIMIT 1").get() as any;
    const standardDays = Number(settings?.hari_kerja_standar) || 26;
    const prog1 = Number(settings?.progresif_tier_1) || 0;
    const prog2 = Number(settings?.progresif_tier_2) || 0;
    const prog3 = Number(settings?.progresif_tier_3) || 0;

    const periodResult = db
      .prepare(`INSERT INTO payroll_periode (bulan, tahun, site_lokasi, status) VALUES (?, ?, ?, 'DRAFT')`)
      .run(String(bulan), Number(tahun), String(site_lokasi || ""));
    const periodId = periodResult.lastInsertRowid;

    let users = db
      .prepare(
        `SELECT u.id, u.site_id
         FROM users u
         JOIN master_gaji_karyawan mg ON mg.user_id = u.id
         WHERE u.company_id = ? AND u.approval_status = 'approved'`,
      )
      .all(companyId) as Array<{ id: number; site_id: number | null }>;

    if (site_lokasi && !Number.isNaN(Number(site_lokasi))) {
      users = users.filter((u) => String(u.site_id) === String(site_lokasi));
    }

    const monthPrefix = `${tahun}-${String(bulan).padStart(2, "0")}`;
    for (const u of users) {
      const mg = db.prepare("SELECT * FROM master_gaji_karyawan WHERE user_id = ?").get(u.id) as any;
      const logs = db
        .prepare(
          `SELECT status, check_in_at, check_out_at
           FROM attendance_logs
           WHERE company_id = ? AND user_id = ? AND attendance_date LIKE ?`,
        )
        .all(companyId, u.id, `${monthPrefix}%`) as Array<{
        status: string;
        check_in_at: string;
        check_out_at: string;
      }>;

      const totalHadir = logs.length;
      const telat = logs.filter((l) => {
        const s = String(l.status || "").toLowerCase();
        return s.includes("telat") || s.includes("terlambat") || s === "late";
      }).length;
      const alpa = totalHadir < standardDays;

      let tunjangan = prog3;
      if (!alpa) {
        if (telat === 0) tunjangan = prog1;
        else if (telat <= 2) tunjangan = prog2;
        else tunjangan = prog3;
      }

      const gajiAbsen = Math.min(mg.gaji_pokok, Math.round((totalHadir / standardDays) * mg.gaji_pokok));

      let totalJamLembur = 0;
      for (const l of logs) {
        if (l.check_in_at && l.check_out_at) {
          const ms = new Date(l.check_out_at).getTime() - new Date(l.check_in_at).getTime();
          const hours = ms / (1000 * 60 * 60);
          if (hours > 8) totalJamLembur += hours - 8;
        }
      }
      totalJamLembur = Math.round(totalJamLembur * 100) / 100;
      const nominalLembur = Math.round(totalJamLembur * (mg.tarif_lembur_per_jam || 25000));
      const potonganBpjs = mg.ikut_bpjs ? mg.potongan_bpjs_tetap : 0;
      // Potongan kasbon memakai nominal & tenor yang disetujui approver.
      const kasbon = db
        .prepare(
          `SELECT remaining_balance, amount, installments, approved_amount, approved_installments
             FROM cash_advances
            WHERE company_id = ? AND user_id = ? AND status = 'approved' AND remaining_balance > 0
            ORDER BY id ASC LIMIT 1`,
        )
        .get(companyId, u.id) as
        | {
            remaining_balance: number;
            amount: number;
            installments: number;
            approved_amount?: number | null;
            approved_installments?: number | null;
          }
        | undefined;
      const potonganKasbon = kasbon
        ? Math.min(
            Number(kasbon.remaining_balance),
            Math.round(
              Number(kasbon.approved_amount || kasbon.amount) /
                Math.max(1, Number(kasbon.approved_installments || kasbon.installments || 1)),
            ),
          )
        : 0;
      const totalThp = gajiAbsen + nominalLembur + tunjangan - (potonganBpjs + potonganKasbon);

      db.prepare(
        `INSERT INTO payroll_detail (payroll_id, user_id, total_hadir, gaji_absen, total_jam_lembur, nominal_lembur, tunjangan_progresif, potongan_bpjs, potongan_kasbon, total_thp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(periodId, u.id, totalHadir, gajiAbsen, totalJamLembur, nominalLembur, tunjangan, potonganBpjs, potonganKasbon, totalThp);
    }

    res.status(201).json({ id: periodId });
  });

  app.get("/api/payroll/v2/periods", requireAuth, requireRole("super_admin", "company_admin", "supervisor"), (req, res) => {
    const rows = db.prepare("SELECT * FROM payroll_periode ORDER BY tahun DESC, bulan DESC").all();
    res.json(rows);
  });

  app.get("/api/payroll/v2/periods/:id/details", requireAuth, requireRole("super_admin", "company_admin", "supervisor", "guard"), (req, res) => {
    const period = db.prepare("SELECT * FROM payroll_periode WHERE id = ?").get(Number(req.params.id));
    const details = db
      .prepare(
        `SELECT pd.*, u.full_name, mg.jabatan, mg.gaji_pokok, mg.ikut_bpjs
         FROM payroll_detail pd
         JOIN users u ON u.id = pd.user_id
         LEFT JOIN master_gaji_karyawan mg ON mg.user_id = pd.user_id
         WHERE pd.payroll_id = ?`,
      )
      .all(Number(req.params.id));
    res.json({ period, details });
  });

  app.put("/api/payroll/v2/details/:id", requireAuth, requireRole("super_admin", "company_admin"), (req, res) => {
    const { tunjangan_progresif, potongan_kasbon } = req.body || {};
    const row = db.prepare("SELECT * FROM payroll_detail WHERE id = ?").get(Number(req.params.id)) as any;
    if (!row) return res.status(404).json({ error: "Detail tidak ditemukan." });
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

  app.post("/api/payroll/v2/periods/:id/finalize", requireAuth, requireRole("super_admin", "company_admin"), (req, res) => {
    const periodId = Number(req.params.id);
    db.transaction(() => {
      db.prepare("UPDATE payroll_periode SET status = 'FINAL' WHERE id = ?").run(periodId);
      // Kurangi saldo kasbon sesuai potongan yang masuk payroll.
      const rows = db
        .prepare(`SELECT user_id, potongan_kasbon FROM payroll_detail WHERE payroll_id = ? AND potongan_kasbon > 0`)
        .all(periodId) as Array<{ user_id: number; potongan_kasbon: number }>;
      for (const row of rows) {
        const ka = db
          .prepare(
            `SELECT id, remaining_balance FROM cash_advances
              WHERE user_id = ? AND status = 'approved' AND remaining_balance > 0
              ORDER BY id ASC LIMIT 1`,
          )
          .get(row.user_id) as { id: number; remaining_balance: number } | undefined;
        if (!ka) continue;
        db.prepare(`UPDATE cash_advances SET remaining_balance = ?, status = ? WHERE id = ?`).run(
          Math.max(0, Number(ka.remaining_balance) - Number(row.potongan_kasbon)),
          Math.max(0, Number(ka.remaining_balance) - Number(row.potongan_kasbon)) <= 0 ? "settled" : "approved",
          ka.id,
        );
      }
    })();
    res.json({ ok: true });
  });

  // ==================== ADMIN, RBAC, DEVICE BINDING & POSTGRES EXPORT ====================
  app.get(
    "/api/admin/overview",
    requireAuth,
    requireRole("super_admin", "company_admin", "supervisor"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const users = (
        db
          .prepare(
            `SELECT u.id, u.company_id, u.site_id, u.nik, u.full_name, u.email, u.phone, u.role, u.ptkp_status, u.base_salary, u.approval_status, u.is_active,
                    s.name as site_name, ud.device_model, ud.device_fingerprint, ud.last_seen_at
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

      res.json({ users, sites, auditLogs });
    },
  );

  app.post(
    "/api/admin/users",
    requireAuth,
    requireRole("super_admin", "company_admin"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const { siteId, nik, fullName, email, phone, role, ptkpStatus, baseSalary, password } =
        req.body || {};
      if (!nik || !fullName || !email || !password || String(password).length < 8) {
        return res.status(400).json({ error: "Lengkapi data pengguna dan sandi minimal 8 karakter." });
      }
      if (!["company_admin", "supervisor", "guard", "client"].includes(role)) {
        return res.status(400).json({ error: "Role tidak valid." });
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

  app.patch(
    "/api/admin/users/:id",
    requireAuth,
    requireRole("super_admin", "company_admin"),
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
      } = req.body || {};

      if (!nik || !fullName || !email || !role) {
        return res.status(400).json({ error: "Lengkapi nama, NIK, email, dan role." });
      }
      if (!["company_admin", "supervisor", "guard", "client"].includes(role)) {
        return res.status(400).json({ error: "Role tidak valid." });
      }
      if (
        approvalStatus !== undefined &&
        !["approved", "pending", "rejected"].includes(approvalStatus)
      ) {
        return res.status(400).json({ error: "Status persetujuan tidak valid." });
      }
      const nextPassword = password ? String(password) : "";
      if (nextPassword && nextPassword.length < 8) {
        return res.status(400).json({ error: "Kata sandi baru minimal 8 karakter." });
      }

      const target = db
        .prepare(`SELECT id, role FROM users WHERE id = ? AND company_id = ?`)
        .get(userId, companyId) as { id: number; role: string } | undefined;
      if (!target) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
      if (target.role === "super_admin") {
        return res.status(403).json({ error: "Super Admin tidak dapat diubah lewat menu ini." });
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

      const finalSiteId = role === "company_admin" ? null : siteId ? Number(siteId) : null;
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
      if (isActive !== undefined) {
        add("is_active", isActive === true || isActive === 1 || isActive === "1" ? 1 : 0);
      }
      if (nextPassword) add("password_hash", hashPassword(nextPassword));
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
    requireRole("super_admin", "company_admin"),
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
    requireRole("super_admin", "company_admin"),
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
    requireRole("super_admin", "company_admin", "supervisor"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const userId = Number(req.params.id);
      db.prepare(`UPDATE user_devices SET is_active = 0 WHERE user_id = ?`).run(userId);
      logAudit(
        companyId,
        req.user,
        "DEVICE_BINDING_RESET",
        "user",
        userId,
        "Ikatan perangkat 1:1 direset oleh Admin/Supervisor.",
      );
      res.json({ ok: true });
    },
  );

  app.post(
    "/api/admin/sites",
    requireAuth,
    requireRole("super_admin", "company_admin"),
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
    requireRole("super_admin", "company_admin"),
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

  app.get("/api/architecture/postgres-schema", requireAuth, (_req, res) => {
    res.json({
      sql: POSTGRES_POSTGIS_SCHEMA_SQL,
      endpoints: REST_ENDPOINTS_SPEC,
    });
  });

  // ==================== VITE / STATIC SERVING ====================
  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    // Express 4 memakai pola "*" (bukan sintaks Express 5 /{*splat}).
    // Route API sudah didaftarkan di atas, sehingga semua route non-API
    // termasuk /dashboard dikembalikan ke index.html untuk BrowserRouter.
    app.get("*", (req, res) => {
      if (req.path === "/api" || req.path.startsWith("/api/")) {
        res.status(404).json({ error: "API route tidak ditemukan" });
        return;
      }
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
