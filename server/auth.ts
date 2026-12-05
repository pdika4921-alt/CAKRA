import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString("hex");

export type UserRole =
  | "super_admin"
  | "owner"
  | "company_admin"
  | "supervisor"
  | "guard"
  | "client";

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

export function signSessionToken(payload: {
  sessionId: string;
  userId: number;
  companyId: number;
  role: UserRole;
}): string {
  return signToken(payload, "session", 1000 * 60 * 60 * 12); // 12 jam
}

// Refresh token berumur panjang dan hanya boleh dipakai di /auth/refresh.
// Token ini tidak dapat dipakai sebagai Bearer token API biasa.
export function signRefreshToken(payload: {
  sessionId: string;
  userId: number;
  companyId: number;
  role: UserRole;
}): string {
  return signToken(payload, "refresh", 1000 * 60 * 60 * 24 * 30); // 30 hari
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
