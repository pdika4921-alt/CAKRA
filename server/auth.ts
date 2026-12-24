import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { NextFunction, Request, Response } from "express";

/**
 * Kunci HMAC token sesi.
 *
 * PENTING (penyebab "ter-logout sendiri"): bila SESSION_SECRET kosong, server
 * dahulu membuat kunci acak setiap start sehingga SEMUA sesi dan refresh token
 * hangus tiap kali server di-restart/deploy — pengguna yang aplikasinya ada di
 * latar belakang langsung terlempar ke layar login. Di produksi ini sekarang
 * dianggap salah konfigurasi dan server menolak jalan, bukan diam-diam
 * membuat kunci acak.
 */
function resolveSessionSecret(): string {
  const fromEnv = process.env.SESSION_SECRET;
  if (fromEnv && fromEnv.length >= 16) return fromEnv;

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SESSION_SECRET wajib diisi minimal 16 karakter di produksi. " +
        "Tanpa kunci tetap, semua sesi pengguna hangus setiap server di-restart " +
        "sehingga petugas ter-logout sendiri. Isi SESSION_SECRET di file .env " +
        "server, lalu jalankan ulang. Membuat kunci acak: " +
        "node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }

  // Mode pengembangan: kunci disimpan di data/.session-secret agar sesi tetap
  // hidup setelah restart `npm run dev`, tanpa perlu menyiapkan .env lebih dulu.
  try {
    const dir = path.resolve(process.cwd(), "data");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, ".session-secret");
    if (fs.existsSync(file)) {
      const saved = fs.readFileSync(file, "utf8").trim();
      if (saved.length >= 16) return saved;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(file, generated, { mode: 0o600 });
    console.warn(
      "[auth] SESSION_SECRET belum diisi. Memakai kunci pengembangan di " +
        "data/.session-secret. Isi SESSION_SECRET di .env sebelum produksi.",
    );
    return generated;
  } catch {
    console.warn(
      "[auth] SESSION_SECRET belum diisi dan kunci pengembangan tidak dapat " +
        "disimpan. Sesi akan hangus setiap server di-restart.",
    );
    return crypto.randomBytes(32).toString("hex");
  }
}

const SESSION_SECRET = resolveSessionSecret();

export type UserRole =
  | "super_admin"
  | "owner"
  | "company_admin"
  | "supervisor"
  | "guard"
  | "client"
  | "pemantau";

export interface AuthUser {
  id: number;
  company_id: number;
  site_id: number | null;
  nik: string;
  full_name: string;
  email: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  sessionId?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

/**
 * Versi asinkron hashPassword (format hasil identik) — dipakai saat membuat
 * banyak akun sekaligus supaya ratusan scrypt tidak memblokir server.
 */
export function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(`${salt}:${derived.toString("hex")}`);
    });
  });
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface SessionTokenPayload {
  sessionId: string;
  userId: number;
  companyId: number;
  role: UserRole;
  type?: "session" | "refresh";
  /** Generasi refresh token aktif (hanya ada pada token bertipe refresh). */
  tokenId?: string;
  iat?: number;
  exp: number;
}

function signToken(
  payload: Omit<SessionTokenPayload, "exp" | "iat" | "type">,
  type: "session" | "refresh",
  ttlMs: number,
): string {
  const data = Buffer.from(
    JSON.stringify({
      ...payload,
      type,
      iat: Date.now(),
      exp: Date.now() + ttlMs,
    }),
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

/** Umur bawaan bila pemanggil tidak memberi nilai dari Pengaturan. */
export const DEFAULT_ACCESS_TOKEN_HOURS = 12;
export const DEFAULT_REFRESH_TOKEN_DAYS = 30;

export function signSessionToken(
  payload: {
    sessionId: string;
    userId: number;
    companyId: number;
    role: UserRole;
  },
  /** Umur access token (jam). Diambil dari Pengaturan: sesi.access_token_jam. */
  ttlHours = DEFAULT_ACCESS_TOKEN_HOURS,
): string {
  const jam = Number(ttlHours) > 0 ? Number(ttlHours) : DEFAULT_ACCESS_TOKEN_HOURS;
  return signToken(payload, "session", 1000 * 60 * 60 * jam);
}

/**
 * Refresh token berumur panjang, hanya boleh dipakai di /auth/refresh dan
 * tidak dapat dipakai sebagai Bearer token API biasa.
 *
 * `tokenId` dipakai untuk ROTASI: setiap kali refresh dipakai, token baru
 * diterbitkan dengan tokenId baru dan tokenId lama tidak berlaku lagi. Dengan
 * begitu refresh token yang dicuri hanya berguna sekali dan pemakaian ulang
 * token lama bisa dideteksi.
 */
export function signRefreshToken(
  payload: {
    sessionId: string;
    userId: number;
    companyId: number;
    role: UserRole;
    tokenId?: string;
  },
  /** Umur refresh token (hari). Dari Pengaturan: sesi.refresh_token_hari. */
  ttlDays = DEFAULT_REFRESH_TOKEN_DAYS,
): string {
  const hari = Number(ttlDays) > 0 ? Number(ttlDays) : DEFAULT_REFRESH_TOKEN_DAYS;
  return signToken(payload, "refresh", 1000 * 60 * 60 * 24 * hari);
}

/** Membuat pengenal acak untuk satu generasi refresh token. */
export function newRefreshTokenId(): string {
  return crypto.randomBytes(16).toString("hex");
}

function verifyToken(
  token: string,
  expectedType: "session" | "refresh",
): SessionTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(data)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as SessionTokenPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    // Token lama (sebelum refresh token ada) tidak punya `type`; tetap
    // diterima sebagai token sesi agar pengguna tidak ter-logout paksa.
    if (parsed.type && parsed.type !== expectedType) return null;
    if (!parsed.type && expectedType !== "session") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  return verifyToken(token, "session");
}

export function verifyRefreshToken(token: string): SessionTokenPayload | null {
  return verifyToken(token, "refresh");
}

// Simple in-memory rate limiter for sensitive auth/SOS routes
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || "local"}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res
        .status(429)
        .json({ error: "Terlalu banyak permintaan. Coba beberapa saat lagi." });
    }
    bucket.count += 1;
    return next();
  };
}

export function maskNik(nik: string): string {
  if (!nik || nik.length < 6) return "******";
  return `${nik.slice(0, 4)}********${nik.slice(-4)}`;
}
