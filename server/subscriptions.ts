/**
 * Langganan per perusahaan (multi-tenant).
 *
 *  - Perusahaan baru yang mendaftar sendiri mendapat masa trial.
 *  - Tagihan = jumlah petugas aktif (guard + supervisor) x harga per petugas x bulan.
 *  - Pembayaran lewat transfer manual: klien upload bukti, Super Admin menyetujui.
 *  - Setelah habis ada masa tenggang (default 3 hari), lalu aplikasi terkunci
 *    untuk semua akun perusahaan itu (kecuali halaman langganan).
 *  - expires_at NULL = tanpa batas (dipakai untuk perusahaan lama agar tidak
 *    langsung terkunci saat fitur ini dipasang).
 *
 * Semua waktu disimpan UTC "YYYY-MM-DD HH:MM:SS".
 */
import crypto from "crypto";
import type express from "express";
import { db } from "./db.ts";
import { hashPassword, rateLimit, type AuthenticatedRequest, type AuthUser } from "./auth.ts";

type Handler = (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => unknown;

const DAY = 24 * 60 * 60 * 1000;
const toSql = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
const fromSql = (value: string) => Date.parse(`${value.replace(" ", "T")}Z`);

export interface SubscriptionSettings {
  price_per_guard: number;
  trial_days: number;
  grace_days: number;
  warn_days: number;
  bank_name: string;
  bank_account: string;
  bank_holder: string;
  contact_whatsapp: string;
}

export type SubscriptionStatus = "unlimited" | "trial" | "active" | "grace" | "expired";

export interface SubscriptionState {
  companyId: number;
  status: SubscriptionStatus;
  plan: "trial" | "paid" | "unlimited";
  expiresAt: string | null;
  graceEndsAt: string | null;
  daysLeft: number | null;
  locked: boolean;
  /** Tampilkan peringatan (mendekati habis / tenggang / terkunci). */
  warning: boolean;
  activeGuards: number;
  pricePerGuard: number;
  hasPendingInvoice: boolean;
}

export function ensureSubscriptionTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS subscription_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      price_per_guard INTEGER NOT NULL DEFAULT 25000,
      trial_days INTEGER NOT NULL DEFAULT 14,
      grace_days INTEGER NOT NULL DEFAULT 3,
      warn_days INTEGER NOT NULL DEFAULT 7,
      bank_name TEXT NOT NULL DEFAULT '',
      bank_account TEXT NOT NULL DEFAULT '',
      bank_holder TEXT NOT NULL DEFAULT '',
      contact_whatsapp TEXT NOT NULL DEFAULT ''
    );
    INSERT OR IGNORE INTO subscription_settings (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS company_subscriptions (
      company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
      plan TEXT NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial','paid','unlimited')),
      expires_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subscription_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      months INTEGER NOT NULL,
      guard_count INTEGER NOT NULL,
      price_per_guard INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      proof_url TEXT,
      note TEXT,
      requested_by INTEGER,
      requested_by_name TEXT,
      reviewed_by_name TEXT,
      review_note TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sub_invoices_company ON subscription_invoices(company_id, status);
  `);

  // Perusahaan yang sudah ada sebelum fitur ini: tanpa batas, supaya tidak
  // langsung terkunci. Super Admin bisa menetapkan tanggal berakhir kapan saja.
  db.prepare(
    `INSERT OR IGNORE INTO company_subscriptions (company_id, plan, expires_at)
     SELECT id, 'unlimited', NULL FROM companies`,
  ).run();
}

export function getSubscriptionSettings(): SubscriptionSettings {
  return db.prepare(`SELECT * FROM subscription_settings WHERE id = 1`).get() as SubscriptionSettings;
}

function activeGuardCount(companyId: number): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM users
       WHERE company_id = ? AND role IN ('guard','supervisor') AND is_active = 1 AND approval_status = 'approved'`,
    )
    .get(companyId) as { c: number };
  return Number(row?.c || 0);
}

export function getSubscriptionState(companyId: number, nowMs = Date.now()): SubscriptionState {
  const settings = getSubscriptionSettings();
  let row = db
    .prepare(`SELECT plan, expires_at FROM company_subscriptions WHERE company_id = ?`)
    .get(companyId) as { plan: "trial" | "paid" | "unlimited"; expires_at: string | null } | undefined;
  if (!row) {
    // Perusahaan dibuat lewat jalur lain (mis. Super Admin): anggap tanpa batas.
    db.prepare(`INSERT OR IGNORE INTO company_subscriptions (company_id, plan, expires_at) VALUES (?, 'unlimited', NULL)`).run(companyId);
    row = { plan: "unlimited", expires_at: null };
  }
  const pending = db
    .prepare(`SELECT 1 FROM subscription_invoices WHERE company_id = ? AND status = 'pending' LIMIT 1`)
    .get(companyId);
  const base = {
    companyId,
    activeGuards: activeGuardCount(companyId),
    pricePerGuard: settings.price_per_guard,
    hasPendingInvoice: Boolean(pending),
  };
  if (!row.expires_at || row.plan === "unlimited") {
    return { ...base, status: "unlimited", plan: "unlimited", expiresAt: null, graceEndsAt: null, daysLeft: null, locked: false, warning: false };
  }
  const expiresMs = fromSql(row.expires_at);
  const graceMs = expiresMs + settings.grace_days * DAY;
  const daysLeft = Math.ceil((expiresMs - nowMs) / DAY);
  let status: SubscriptionStatus;
  if (nowMs < expiresMs) status = row.plan === "trial" ? "trial" : "active";
  else if (nowMs < graceMs) status = "grace";
  else status = "expired";
  return {
    ...base,
    status,
    plan: row.plan,
    expiresAt: new Date(expiresMs).toISOString(),
    graceEndsAt: new Date(graceMs).toISOString(),
    daysLeft,
    locked: status === "expired",
    warning: status === "grace" || status === "expired" || daysLeft <= settings.warn_days,
  };
}

/** API yang tetap boleh dipakai saat langganan terkunci. */
const LOCK_ALLOWED_PREFIXES = ["/api/auth/", "/api/subscription", "/api/uploads", "/api/notifications"];

/**
 * Dipanggil dari requireAuth. Mengembalikan true bila request diblokir
 * (respons 402 sudah dikirim).
 */
export function blockIfSubscriptionLocked(
  req: AuthenticatedRequest,
  res: express.Response,
): boolean {
  const user = req.user;
  if (!user || user.role === "super_admin") return false;
  const path = req.originalUrl.split("?")[0];
  if (LOCK_ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))) return false;
  const state = getSubscriptionState(user.company_id);
  if (!state.locked) return false;
  res.status(402).json({
    code: "SUBSCRIPTION_LOCKED",
    error: "Masa langganan perusahaan telah berakhir. Aplikasi dikunci sampai langganan diperpanjang.",
  });
  return true;
}

function addMonths(ms: number, months: number): number {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

export interface SubscriptionDeps {
  app: express.Express;
  requireAuth: Handler;
  logAudit: (
    companyId: number,
    actor: AuthUser | undefined,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string,
  ) => void;
}

const BILLING_ROLES = ["owner", "company_admin"];
const ALLOWED_MONTHS = [1, 3, 6, 12];

export function registerSubscriptions({ app, requireAuth, logAudit }: SubscriptionDeps) {
  ensureSubscriptionTables();

  const requireSuperAdmin: Handler = (req, res, next) => {
    if (req.user?.role !== "super_admin") {
      return res.status(403).json({ error: "Hanya Super Admin." });
    }
    next();
  };

  const publicSettings = () => {
    const s = getSubscriptionSettings();
    return {
      pricePerGuard: s.price_per_guard,
      trialDays: s.trial_days,
      graceDays: s.grace_days,
      bankName: s.bank_name,
      bankAccount: s.bank_account,
      bankHolder: s.bank_holder,
      contactWhatsapp: s.contact_whatsapp,
    };
  };

  // ---------------- Registrasi perusahaan baru (publik) ----------------
  app.post("/api/auth/register-company", rateLimit(5, 60_000), (req, res) => {
    const { companyName, siteName, siteAddress, ownerName, email, phone, password, lat, lng } = req.body || {};
    const clean = (v: unknown, max = 120) => String(v ?? "").trim().slice(0, max);
    const company = clean(companyName);
    const site = clean(siteName) || "Site Utama";
    const owner = clean(ownerName);
    const mail = clean(email).toLowerCase();
    const pass = String(password ?? "");
    if (company.length < 3 || owner.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
      return res.status(400).json({ error: "Lengkapi nama perusahaan, nama pemilik, dan email yang valid." });
    }
    if (pass.length < 8) {
      return res.status(400).json({ error: "Kata sandi minimal 8 karakter." });
    }
    if (db.prepare(`SELECT 1 FROM users WHERE LOWER(email) = ?`).get(mail)) {
      return res.status(409).json({ error: "Email sudah terdaftar. Silakan masuk atau gunakan email lain." });
    }
    const latNum = Number(lat);
    const lngNum = Number(lng);
    const hasGps = Number.isFinite(latNum) && Number.isFinite(lngNum) && Math.abs(latNum) <= 90 && Math.abs(lngNum) <= 180;
    const settings = getSubscriptionSettings();
    const baseCode = company.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 8) || "PT";

    const result = db.transaction(() => {
      let code = baseCode;
      while (db.prepare(`SELECT 1 FROM companies WHERE code = ?`).get(code)) {
        code = `${baseCode.slice(0, 6)}${crypto.randomInt(10, 99)}`;
      }
      const companyId = Number(
        db.prepare(`INSERT INTO companies (code, name, address) VALUES (?, ?, ?)`).run(code, company, clean(siteAddress, 240) || null)
          .lastInsertRowid,
      );
      const siteId = Number(
        db
          .prepare(
            `INSERT INTO sites (company_id, code, name, address, timezone, lat, lng) VALUES (?, 'SITE1', ?, ?, 'WIB', ?, ?)`,
          )
          .run(companyId, site, clean(siteAddress, 240) || "-", hasGps ? latNum : -6.2, hasGps ? lngNum : 106.816666)
          .lastInsertRowid,
      );
      const userId = Number(
        db
          .prepare(
            `INSERT INTO users (company_id, site_id, nik, full_name, email, phone, password_hash, role, approval_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'owner', 'approved')`,
          )
          .run(companyId, siteId, `OWN-${companyId}`, owner, mail, clean(phone, 30), hashPassword(pass))
          .lastInsertRowid,
      );
      db.prepare(
        `INSERT OR REPLACE INTO company_subscriptions (company_id, plan, expires_at) VALUES (?, 'trial', ?)`,
      ).run(companyId, toSql(Date.now() + settings.trial_days * DAY));
      return { companyId, siteId, userId };
    })();

    logAudit(result.companyId, undefined, "COMPANY_SELF_REGISTER", "company", result.companyId, `Registrasi perusahaan ${company} oleh ${owner} (trial ${settings.trial_days} hari).`);
    res.status(201).json({
      message: `Perusahaan ${company} berhasil didaftarkan. Masa trial ${settings.trial_days} hari sudah aktif. Silakan masuk dengan email ${mail}.`,
      email: mail,
      trialDays: settings.trial_days,
    });
  });

  // ---------------- Status & tagihan perusahaan sendiri ----------------
  app.get("/api/subscription", requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const companyId =
      user.role === "super_admin" && Number(req.query.companyId) > 0 ? Number(req.query.companyId) : user.company_id;
    const canBill = BILLING_ROLES.includes(user.role) || user.role === "super_admin";
    const invoices = canBill
      ? db
          .prepare(
            `SELECT id, months, guard_count, price_per_guard, amount, status, proof_url, note,
                    requested_by_name, reviewed_by_name, review_note, reviewed_at, created_at
             FROM subscription_invoices WHERE company_id = ? ORDER BY id DESC LIMIT 50`,
          )
          .all(companyId)
      : [];
    res.json({
      state: getSubscriptionState(companyId),
      settings: publicSettings(),
      canBill,
      invoices,
    });
  });

  app.post("/api/subscription/invoices", requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    if (!BILLING_ROLES.includes(user.role)) {
      return res.status(403).json({ error: "Hanya Owner atau Admin Perusahaan yang dapat memperpanjang langganan." });
    }
    const months = Number(req.body?.months);
    if (!ALLOWED_MONTHS.includes(months)) {
      return res.status(400).json({ error: "Pilih durasi 1, 3, 6, atau 12 bulan." });
    }
    const proofUrl = String(req.body?.proofUrl || "");
    if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(proofUrl)) {
      return res.status(400).json({ error: "Bukti transfer wajib diunggah." });
    }
    if (db.prepare(`SELECT 1 FROM subscription_invoices WHERE company_id = ? AND status = 'pending'`).get(user.company_id)) {
      return res.status(409).json({ error: "Masih ada pembayaran yang menunggu verifikasi Super Admin." });
    }
    const settings = getSubscriptionSettings();
    const guards = Math.max(1, activeGuardCount(user.company_id));
    const amount = guards * settings.price_per_guard * months;
    const result = db
      .prepare(
        `INSERT INTO subscription_invoices
          (company_id, months, guard_count, price_per_guard, amount, proof_url, note, requested_by, requested_by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(user.company_id, months, guards, settings.price_per_guard, amount, proofUrl, String(req.body?.note || "").slice(0, 300), user.id, user.full_name);
    logAudit(user.company_id, user, "SUBSCRIPTION_PAYMENT_SUBMITTED", "subscription_invoice", Number(result.lastInsertRowid), `Bukti transfer ${months} bulan untuk ${guards} petugas (Rp ${amount.toLocaleString("id-ID")}).`);
    res.status(201).json({
      id: result.lastInsertRowid,
      amount,
      message: "Bukti transfer terkirim. Langganan aktif setelah diverifikasi Super Admin.",
    });
  });

  // ---------------- Super Admin ----------------
  app.get("/api/admin/subscriptions", requireAuth, requireSuperAdmin, (_req: AuthenticatedRequest, res) => {
    const companies = db.prepare(`SELECT id, code, name FROM companies ORDER BY name`).all() as Array<{ id: number; code: string; name: string }>;
    const pending = db
      .prepare(
        `SELECT i.*, c.name AS company_name FROM subscription_invoices i JOIN companies c ON c.id = i.company_id
         WHERE i.status = 'pending' ORDER BY i.id ASC`,
      )
      .all();
    const recent = db
      .prepare(
        `SELECT i.*, c.name AS company_name FROM subscription_invoices i JOIN companies c ON c.id = i.company_id
         WHERE i.status != 'pending' ORDER BY i.id DESC LIMIT 30`,
      )
      .all();
    res.json({
      companies: companies.map((c) => ({ ...c, state: getSubscriptionState(c.id) })),
      pending,
      recent,
      settings: getSubscriptionSettings(),
    });
  });

  app.post("/api/admin/subscriptions/invoices/:id/approve", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const invoice = db
      .prepare(`SELECT * FROM subscription_invoices WHERE id = ? AND status = 'pending'`)
      .get(Number(req.params.id)) as { id: number; company_id: number; months: number; amount: number } | undefined;
    if (!invoice) return res.status(404).json({ error: "Tagihan tidak ditemukan atau sudah diproses." });
    const now = Date.now();
    const current = db
      .prepare(`SELECT expires_at, plan FROM company_subscriptions WHERE company_id = ?`)
      .get(invoice.company_id) as { expires_at: string | null; plan: string } | undefined;
    // Perpanjang dari tanggal berakhir bila masih aktif, atau dari hari ini bila sudah lewat.
    const startMs = current?.expires_at && current.plan !== "unlimited" ? Math.max(now, fromSql(current.expires_at)) : now;
    const newExpiry = toSql(addMonths(startMs, invoice.months));
    db.transaction(() => {
      db.prepare(
        `UPDATE subscription_invoices SET status = 'approved', reviewed_by_name = ?, review_note = ?, reviewed_at = datetime('now') WHERE id = ?`,
      ).run(req.user!.full_name, String(req.body?.note || "").slice(0, 300), invoice.id);
      db.prepare(
        `INSERT INTO company_subscriptions (company_id, plan, expires_at, updated_at) VALUES (?, 'paid', ?, datetime('now'))
         ON CONFLICT(company_id) DO UPDATE SET plan = 'paid', expires_at = excluded.expires_at, updated_at = datetime('now')`,
      ).run(invoice.company_id, newExpiry);
    })();
    logAudit(invoice.company_id, req.user, "SUBSCRIPTION_APPROVED", "subscription_invoice", invoice.id, `Langganan diperpanjang ${invoice.months} bulan s/d ${newExpiry} UTC.`);
    res.json({ ok: true, expiresAt: newExpiry });
  });

  app.post("/api/admin/subscriptions/invoices/:id/reject", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const note = String(req.body?.note || "").trim().slice(0, 300);
    if (!note) return res.status(400).json({ error: "Tuliskan alasan penolakan." });
    const result = db
      .prepare(
        `UPDATE subscription_invoices SET status = 'rejected', reviewed_by_name = ?, review_note = ?, reviewed_at = datetime('now')
         WHERE id = ? AND status = 'pending'`,
      )
      .run(req.user!.full_name, note, Number(req.params.id));
    if (!result.changes) return res.status(404).json({ error: "Tagihan tidak ditemukan atau sudah diproses." });
    res.json({ ok: true });
  });

  /** Atur langsung: { plan: 'unlimited' } atau { expiresAt: 'YYYY-MM-DD', plan?: 'trial'|'paid' }. */
  app.patch("/api/admin/subscriptions/:companyId", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const companyId = Number(req.params.companyId);
    if (!db.prepare(`SELECT 1 FROM companies WHERE id = ?`).get(companyId)) {
      return res.status(404).json({ error: "Perusahaan tidak ditemukan." });
    }
    const plan = String(req.body?.plan || "paid");
    if (plan === "unlimited") {
      db.prepare(
        `INSERT INTO company_subscriptions (company_id, plan, expires_at) VALUES (?, 'unlimited', NULL)
         ON CONFLICT(company_id) DO UPDATE SET plan = 'unlimited', expires_at = NULL, updated_at = datetime('now')`,
      ).run(companyId);
    } else {
      const date = String(req.body?.expiresAt || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !["trial", "paid"].includes(plan)) {
        return res.status(400).json({ error: "Tanggal berakhir (YYYY-MM-DD) atau paket tidak valid." });
      }
      // Berakhir di akhir hari tersebut (WIB, UTC+7).
      const expires = toSql(Date.parse(`${date}T23:59:59Z`) - 7 * 3600_000);
      db.prepare(
        `INSERT INTO company_subscriptions (company_id, plan, expires_at) VALUES (?, ?, ?)
         ON CONFLICT(company_id) DO UPDATE SET plan = excluded.plan, expires_at = excluded.expires_at, updated_at = datetime('now')`,
      ).run(companyId, plan, expires);
    }
    logAudit(companyId, req.user, "SUBSCRIPTION_SET", "company", companyId, `Langganan diatur manual: ${plan} ${req.body?.expiresAt || ""}`.trim());
    res.json({ ok: true, state: getSubscriptionState(companyId) });
  });

  app.put("/api/admin/subscription-settings", requireAuth, requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    const b = req.body || {};
    const int = (v: unknown, min: number, max: number) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
    };
    const price = int(b.price_per_guard, 0, 100_000_000);
    const trial = int(b.trial_days, 0, 365);
    const grace = int(b.grace_days, 0, 60);
    const warn = int(b.warn_days, 0, 60);
    if (price === null || trial === null || grace === null || warn === null) {
      return res.status(400).json({ error: "Harga dan jumlah hari harus berupa angka." });
    }
    db.prepare(
      `UPDATE subscription_settings SET price_per_guard = ?, trial_days = ?, grace_days = ?, warn_days = ?,
         bank_name = ?, bank_account = ?, bank_holder = ?, contact_whatsapp = ? WHERE id = 1`,
    ).run(
      price,
      trial,
      grace,
      warn,
      String(b.bank_name || "").slice(0, 60),
      String(b.bank_account || "").slice(0, 40),
      String(b.bank_holder || "").slice(0, 80),
      String(b.contact_whatsapp || "").slice(0, 30),
    );
    res.json({ ok: true, settings: getSubscriptionSettings() });
  });
}
