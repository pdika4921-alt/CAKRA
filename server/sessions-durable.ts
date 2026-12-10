/**
 * Modul 1 — sesi login awet (tidak mudah logout di latar belakang).
 *
 * Isi modul ini:
 *  1. Penerbitan sesi terpusat (`terbitkanSesi`) dengan umur dari Pengaturan
 *     (sesi.access_token_jam, sesi.refresh_token_hari) — bukan angka di kode.
 *  2. Rotasi refresh token: tiap pemakaian menerbitkan generasi baru dan
 *     generasi lama langsung tidak berlaku. Pemakaian ulang token lama
 *     dianggap indikasi pencurian -> seluruh sesi itu dibatalkan.
 *  3. Kontrol admin: daftar perangkat login per pengguna + "Paksa Logout"
 *     per perangkat/pengguna, dan opsi multi-perangkat (ya/tidak).
 *  4. Heartbeat selama shift + penandaan "Tidak terhubung" di dashboard.
 *  5. Token push notification per perangkat (didaftarkan ulang tiap aplikasi
 *     dibuka, login, dan saat token berubah).
 *  6. PIN 6 digit untuk buka cepat setelah idle (tanpa login penuh).
 *  7. Pemeriksaan Kesiapan HP (checklist izin & pengaturan pabrikan).
 *
 * Catatan keamanan: refresh token hanya boleh dipakai di /api/auth/refresh,
 * tidak pernah sebagai Bearer token API biasa (dijaga di auth.ts lewat `type`).
 */
import crypto from "crypto";
import type express from "express";
import type Database from "better-sqlite3";
import {
  hashPassword,
  newRefreshTokenId,
  signRefreshToken,
  signSessionToken,
  verifyPassword,
  verifyRefreshToken,
  type AuthenticatedRequest,
  type AuthUser,
  type UserRole,
} from "./auth.ts";
import type { SettingsResolver } from "./settings.ts";

type Handler = (
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction,
) => unknown;

const toSql = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
const fromSql = (value: string | null | undefined): number | null =>
  value ? Date.parse(`${String(value).replace(" ", "T")}Z`) : null;

export interface SesiBaru {
  token: string;
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  /** Umur yang benar-benar dipakai, untuk ditampilkan/diuji. */
  accessTokenJam: number;
  refreshTokenHari: number;
}

/**
 * Membuat satu sesi login lengkap: baris `sessions`, access token, dan refresh
 * token generasi pertama. SEMUA jalur login (password, OTP, trial) wajib
 * memakai fungsi ini supaya tidak ada lagi jalur yang lupa memberi refresh
 * token — penyebab pengguna login password harus login ulang tiap 12 jam.
 */
export function buatPenerbitSesi(deps: { db: Database.Database; settings: SettingsResolver }) {
  const { db, settings } = deps;

  return function terbitkanSesi(params: {
    user: Pick<AuthUser, "id" | "company_id" | "role">;
    deviceFingerprint: string;
    deviceModel?: string | null;
    osVersion?: string | null;
    appVersion?: string | null;
    loginMethod: "password" | "otp" | "trial" | "biometrik";
  }): SesiBaru {
    const companyId = params.user.company_id;
    const accessJam = settings.num("sesi.access_token_jam", companyId);
    const refreshHari = settings.num("sesi.refresh_token_hari", companyId);
    const izinMulti = settings.bool("sesi.izinkan_multi_perangkat", companyId);

    const sessionId = crypto.randomUUID();
    const refreshTokenId = newRefreshTokenId();
    // Sesi di database hidup selama refresh token masih mungkin dipakai.
    const expiresAt = Date.now() + refreshHari * 24 * 60 * 60 * 1000;

    db.transaction(() => {
      // Multi-perangkat dimatikan: sesi lain milik pengguna ini dibatalkan.
      if (!izinMulti) {
        db.prepare(
          `UPDATE sessions
              SET revoked_at = datetime('now'),
                  revoked_by_name = 'Sistem',
                  revoke_reason = 'Login di perangkat lain (multi-perangkat dimatikan)'
            WHERE user_id = ? AND revoked_at IS NULL AND device_fingerprint <> ?`,
        ).run(params.user.id, params.deviceFingerprint);
      }

      db.prepare(
        `INSERT INTO sessions
          (id, user_id, company_id, device_fingerprint, expires_at, refresh_token_id,
           device_model, os_version, app_version, login_method, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      ).run(
        sessionId,
        params.user.id,
        companyId,
        params.deviceFingerprint,
        expiresAt,
        refreshTokenId,
        params.deviceModel ?? null,
        params.osVersion ?? null,
        params.appVersion ?? null,
        params.loginMethod,
      );
    })();

    const payload = {
      sessionId,
      userId: params.user.id,
      companyId,
      role: params.user.role as UserRole,
    };
    const token = signSessionToken(payload, accessJam);
    const refreshToken = signRefreshToken({ ...payload, tokenId: refreshTokenId }, refreshHari);

    return {
      token,
      accessToken: token,
      refreshToken,
      sessionId,
      accessTokenJam: accessJam,
      refreshTokenHari: refreshHari,
    };
  }
}

export type PenerbitSesi = ReturnType<typeof buatPenerbitSesi>;

// ---------------------------------------------------------------------------
// Pembatas percobaan PIN — per pengguna, bukan per alamat IP.
//
// Di pos jaga seluruh satpam berbagi satu WiFi/NAT, sehingga pembatas per IP
// membuat satu orang yang salah PIN mengunci seluruh rekannya. Hitungannya
// disimpan di memori: cukup untuk tujuannya (memperlambat penebakan PIN pada
// perangkat yang sudah punya sesi valid), dan reset saat server restart tidak
// membuka celah berarti karena penyerang tetap butuh access token yang sah.
// ---------------------------------------------------------------------------

/** Percobaan PIN salah sebelum dikunci sementara. */
const MAKS_PIN_SALAH = 5;
/** Lama penguncian setelah percobaan habis. */
const JEDA_PIN_MENIT = 5;

const pinSalah = new Map<number, { jumlah: number; kunciSampai: number }>();

function sisaPercobaanPin(userId: number): number {
  const catatan = pinSalah.get(userId);
  if (!catatan) return MAKS_PIN_SALAH;
  if (Date.now() > catatan.kunciSampai) {
    pinSalah.delete(userId);
    return MAKS_PIN_SALAH;
  }
  return Math.max(0, MAKS_PIN_SALAH - catatan.jumlah);
}

function catatPinSalah(userId: number): number {
  const kunciSampai = Date.now() + JEDA_PIN_MENIT * 60_000;
  const catatan = pinSalah.get(userId);
  if (!catatan || Date.now() > catatan.kunciSampai) {
    pinSalah.set(userId, { jumlah: 1, kunciSampai });
  } else {
    // Jendela diperpanjang pada setiap kegagalan supaya penebakan lambat
    // tidak bisa menunggu jendela berakhir.
    pinSalah.set(userId, { jumlah: catatan.jumlah + 1, kunciSampai });
  }
  return Math.max(0, MAKS_PIN_SALAH - pinSalah.get(userId)!.jumlah);
}

function hapusPinSalah(userId: number): void {
  pinSalah.delete(userId);
}

export function registerDurableSessions(deps: {
  app: express.Express;
  db: Database.Database;
  settings: SettingsResolver;
  terbitkanSesi: PenerbitSesi;
  requireAuth: Handler;
  requirePermission: (...permissions: string[]) => Handler;
  rateLimit: (maxRequests: number, windowMs: number) => Handler;
  logAudit: (
    companyId: number,
    actor: AuthUser | undefined,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string,
  ) => void;
  resolveCompanyScope: (req: AuthenticatedRequest) => number;
}) {
  const {
    app,
    db,
    settings,
    requireAuth,
    requirePermission,
    rateLimit,
    logAudit,
    resolveCompanyScope,
  } = deps;

  // ======================================================================
  // 1.2 — REFRESH DENGAN ROTASI
  // ======================================================================
  /**
   * Menukar refresh token dengan access token baru + refresh token baru.
   *
   * Aturan:
   * - Refresh ditolak bila sesi tidak ada, kedaluwarsa, atau sudah dibatalkan
   *   admin ("Paksa Logout"). Hanya dalam kasus itu aplikasi logout.
   * - Bila `tokenId` tidak cocok dengan generasi aktif, berarti token lama
   *   dipakai ulang (kemungkinan dicuri) -> seluruh sesi dibatalkan.
   * - Token lama tanpa `tokenId` (terbitan sebelum fitur rotasi) tetap
   *   diterima sekali, lalu langsung dirotasi, supaya pengguna yang sudah
   *   login tidak dipaksa login ulang saat pembaruan ini dipasang.
   */
  app.post("/api/auth/refresh", rateLimit(60, 60_000), (req, res) => {
    const refreshToken = String(req.body?.refreshToken || "");
    const payload = verifyRefreshToken(refreshToken);
    if (!payload) {
      return res
        .status(401)
        .json({ error: "Refresh token tidak valid atau kedaluwarsa." });
    }

    const session = db
      .prepare(
        `SELECT id, user_id, company_id, expires_at, refresh_token_id, revoked_at, revoke_reason
           FROM sessions WHERE id = ? AND user_id = ?`,
      )
      .get(payload.sessionId, payload.userId) as
      | {
          id: string;
          user_id: number;
          company_id: number | null;
          expires_at: number;
          refresh_token_id: string | null;
          revoked_at: string | null;
          revoke_reason: string | null;
        }
      | undefined;

    if (!session) {
      return res.status(401).json({ error: "Sesi telah berakhir. Silakan login ulang." });
    }
    if (session.revoked_at) {
      return res.status(401).json({
        error:
          session.revoke_reason ||
          "Sesi dihentikan oleh admin. Silakan login ulang.",
        code: "SESSION_REVOKED",
      });
    }
    if (Date.now() > session.expires_at) {
      return res.status(401).json({ error: "Sesi telah berakhir. Silakan login ulang." });
    }

    // Deteksi pemakaian ulang generasi lama.
    if (
      session.refresh_token_id &&
      payload.tokenId &&
      payload.tokenId !== session.refresh_token_id
    ) {
      db.prepare(
        `UPDATE sessions
            SET revoked_at = datetime('now'),
                reuse_detected_at = datetime('now'),
                revoked_by_name = 'Sistem',
                revoke_reason = 'Refresh token lama dipakai ulang (indikasi token dicuri)'
          WHERE id = ?`,
      ).run(session.id);
      const pengguna = db
        .prepare(`SELECT id, company_id, full_name, role, nik, email, site_id FROM users WHERE id = ?`)
        .get(session.user_id) as AuthUser | undefined;
      logAudit(
        session.company_id ?? pengguna?.company_id ?? 0,
        pengguna,
        "SESSION_REFRESH_REUSE",
        "session",
        null,
        `Refresh token lama dipakai ulang pada sesi ${session.id}. Sesi dibatalkan.`,
      );
      return res.status(401).json({
        error: "Sesi tidak aman dan telah dihentikan. Silakan login ulang.",
        code: "REFRESH_REUSE",
      });
    }

    // Pengguna harus masih aktif & disetujui (pengguna nonaktif langsung
    // kehilangan akses, sesuai 1.7).
    const user = db
      .prepare(
        `SELECT id, company_id, site_id, nik, full_name, email, role, is_active, approval_status
           FROM users WHERE id = ?`,
      )
      .get(payload.userId) as
      | (AuthUser & { is_active: number; approval_status: string })
      | undefined;
    if (!user || !user.is_active || user.approval_status !== "approved") {
      db.prepare(
        `UPDATE sessions
            SET revoked_at = datetime('now'),
                revoked_by_name = 'Sistem',
                revoke_reason = 'Akun dinonaktifkan atau belum disetujui'
          WHERE id = ?`,
      ).run(session.id);
      return res
        .status(403)
        .json({ error: "Akun tidak aktif atau belum disetujui.", code: "ACCOUNT_INACTIVE" });
    }

    const accessJam = settings.num("sesi.access_token_jam", user.company_id);
    const refreshHari = settings.num("sesi.refresh_token_hari", user.company_id);
    const tokenIdBaru = newRefreshTokenId();
    const expiresAtBaru = Date.now() + refreshHari * 24 * 60 * 60 * 1000;

    db.prepare(
      `UPDATE sessions
          SET refresh_token_id = ?,
              rotated_at = datetime('now'),
              last_seen_at = datetime('now'),
              expires_at = ?
        WHERE id = ?`,
    ).run(tokenIdBaru, expiresAtBaru, session.id);

    const dasar = {
      sessionId: session.id,
      userId: user.id,
      companyId: user.company_id,
      role: user.role as UserRole,
    };
    const token = signSessionToken(dasar, accessJam);
    const refreshBaru = signRefreshToken({ ...dasar, tokenId: tokenIdBaru }, refreshHari);

    res.json({
      token,
      accessToken: token,
      refreshToken: refreshBaru,
      expiresInSeconds: accessJam * 3600,
    });
  });

  // ======================================================================
  // 1.3 — BUKA CEPAT DENGAN PIN (tanpa login penuh)
  // ======================================================================
  /** Kebijakan kunci layar untuk perangkat: aktif/tidak + durasi idle. */
  app.get("/api/auth/lock-policy", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = req.user!.company_id;
    const punyaPin = Boolean(
      (db.prepare(`SELECT pin_hash FROM users WHERE id = ?`).get(req.user!.id) as
        | { pin_hash: string | null }
        | undefined)?.pin_hash,
    );
    res.json({
      kunciAktif: settings.bool("sesi.kunci_pin_aktif", companyId),
      idleMenit: settings.num("sesi.idle_sebelum_pin_menit", companyId),
      punyaPin,
      // Tombol SOS tetap bisa ditekan dari layar kunci PIN tanpa memasukkan PIN.
      sosTanpaPin: true,
    });
  });

  /**
   * Membuka kunci idle dengan PIN 6 digit. Ini BUKAN login: sesi yang sama
   * dipakai terus, jadi tidak ada token baru yang perlu disimpan ulang.
   * Rate limit ketat agar PIN tidak bisa ditebak.
   */
  app.post(
    "/api/auth/unlock-pin",
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const pin = String(req.body?.pin || "");
      if (!/^\d{6}$/.test(pin)) {
        return res.status(400).json({ error: "PIN harus 6 digit." });
      }
      const row = db.prepare(`SELECT pin_hash FROM users WHERE id = ?`).get(req.user!.id) as
        | { pin_hash: string | null }
        | undefined;
      if (!row?.pin_hash) {
        return res
          .status(409)
          .json({ error: "PIN belum diatur. Buka Profil untuk membuat PIN.", code: "PIN_BELUM_ADA" });
      }

      // Pembatasan percobaan per PENGGUNA, bukan per alamat IP.
      // rateLimit() biasa memakai kunci IP+path; di pos jaga seluruh satpam
      // berbagi satu WiFi/NAT, sehingga satu orang salah PIN akan mengunci
      // rekan-rekannya sekaligus — justru saat mereka butuh masuk cepat.
      const sisa = sisaPercobaanPin(req.user!.id);
      if (sisa <= 0) {
        return res.status(429).json({
          error: `PIN salah terlalu banyak. Coba lagi dalam ${JEDA_PIN_MENIT} menit, atau masuk ulang dengan kata sandi.`,
          code: "PIN_TERKUNCI",
        });
      }

      if (!verifyPassword(pin, row.pin_hash)) {
        const sisaBaru = catatPinSalah(req.user!.id);
        return res.status(401).json({
          error:
            sisaBaru > 0
              ? `PIN salah. Sisa ${sisaBaru} percobaan.`
              : `PIN salah. Buka kunci dengan PIN dikunci ${JEDA_PIN_MENIT} menit.`,
          sisaPercobaan: sisaBaru,
        });
      }

      hapusPinSalah(req.user!.id);
      db.prepare(`UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ?`).run(
        req.sessionId,
      );
      res.json({ ok: true });
    },
  );

  // ======================================================================
  // 1.4 — HEARTBEAT & TOKEN PUSH
  // ======================================================================
  /**
   * Heartbeat berkala selama shift. Juga dipakai sebagai penanda "aplikasi
   * masih hidup" agar dashboard bisa menandai "Tidak terhubung".
   */
  app.post("/api/auth/heartbeat", requireAuth, (req: AuthenticatedRequest, res) => {
    const companyId = req.user!.company_id;
    db.prepare(
      `UPDATE sessions
          SET last_heartbeat_at = datetime('now'),
              last_seen_at = datetime('now'),
              app_version = COALESCE(?, app_version)
        WHERE id = ?`,
    ).run(
      req.body?.appVersion ? String(req.body.appVersion).slice(0, 40) : null,
      req.sessionId,
    );
    res.json({
      ok: true,
      heartbeatDetik: settings.num("sesi.heartbeat_detik", companyId),
      intervalLokasiDetik: settings.num(
        "sesi.interval_lokasi_detik",
        companyId,
        req.user!.site_id ?? 0,
      ),
      batasTidakTerhubungMenit: settings.num("sesi.batas_tidak_terhubung_menit", companyId),
    });
  });

  /**
   * Mendaftarkan/memperbarui token push perangkat. Dipanggil setiap aplikasi
   * dibuka, setiap login, dan saat token push berubah (1.4).
   */
  app.post("/api/devices/push-token", requireAuth, (req: AuthenticatedRequest, res) => {
    const token = String(req.body?.pushToken || "").trim();
    const platform = String(req.body?.platform || "android").toLowerCase();
    const fp = String(req.body?.deviceFingerprint || "").slice(0, 120);
    if (!token || token.length > 400) {
      return res.status(400).json({ error: "Token push tidak valid." });
    }
    if (!["android", "ios", "web"].includes(platform)) {
      return res.status(400).json({ error: "Platform tidak dikenal." });
    }

    // Perangkat dicari dari fingerprint; bila tidak dikirim, pakai perangkat
    // aktif milik pengguna.
    const device = (
      fp
        ? db
            .prepare(
              `SELECT id FROM user_devices WHERE user_id = ? AND device_fingerprint = ? ORDER BY id DESC LIMIT 1`,
            )
            .get(req.user!.id, fp)
        : db
            .prepare(
              `SELECT id FROM user_devices WHERE user_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1`,
            )
            .get(req.user!.id)
    ) as { id: number } | undefined;

    if (!device) {
      return res.status(404).json({ error: "Perangkat belum terdaftar untuk akun ini." });
    }
    db.prepare(
      `UPDATE user_devices
          SET push_token = ?, push_platform = ?, push_updated_at = datetime('now'),
              app_version = COALESCE(?, app_version), last_seen_at = datetime('now')
        WHERE id = ?`,
    ).run(
      token,
      platform,
      req.body?.appVersion ? String(req.body.appVersion).slice(0, 40) : null,
      device.id,
    );
    res.json({ ok: true });
  });

  // ======================================================================
  // 1.5 — PEMERIKSAAN KESIAPAN HP
  // ======================================================================
  /**
   * Menyimpan hasil checklist kesiapan perangkat (izin notifikasi, lokasi
   * "Selalu", optimasi baterai, autostart, aplikasi dikunci).
   * Hasil dipakai dashboard untuk memperingatkan komandan, dan untuk
   * peringatan (tidak memblokir) saat absen masuk.
   */
  app.post("/api/devices/readiness", requireAuth, (req: AuthenticatedRequest, res) => {
    const laporan = req.body?.checklist;
    if (!laporan || typeof laporan !== "object") {
      return res.status(400).json({ error: "Hasil pemeriksaan tidak valid." });
    }
    const KUNCI = [
      "notifikasi",
      "lokasiSelalu",
      "optimasiBateraiMati",
      "autostart",
      "dikunciDiAplikasiTerbaru",
    ] as const;
    const bersih: Record<string, boolean> = {};
    for (const k of KUNCI) bersih[k] = laporan[k] === true;

    const fp = String(req.body?.deviceFingerprint || "").slice(0, 120);
    const device = (
      fp
        ? db
            .prepare(
              `SELECT id FROM user_devices WHERE user_id = ? AND device_fingerprint = ? ORDER BY id DESC LIMIT 1`,
            )
            .get(req.user!.id, fp)
        : db
            .prepare(
              `SELECT id FROM user_devices WHERE user_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1`,
            )
            .get(req.user!.id)
    ) as { id: number } | undefined;
    if (!device) {
      return res.status(404).json({ error: "Perangkat belum terdaftar untuk akun ini." });
    }

    db.prepare(
      `UPDATE user_devices
          SET readiness_json = ?, readiness_updated_at = datetime('now')
        WHERE id = ?`,
    ).run(JSON.stringify(bersih), device.id);

    const belumSiap = KUNCI.filter((k) => !bersih[k]);
    res.json({
      ok: true,
      siap: belumSiap.length === 0,
      belumSiap,
    });
  });

  // ======================================================================
  // 1.7 — KONTROL ADMIN: DAFTAR PERANGKAT & PAKSA LOGOUT
  // ======================================================================
  /** Daftar sesi/perangkat aktif. Satpam hanya melihat miliknya sendiri. */
  app.get(
    "/api/sessions",
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const bolehLihatSemua =
        req.user!.role === "super_admin" ||
        req.user!.role === "owner" ||
        req.user!.role === "company_admin" ||
        req.user!.role === "supervisor";
      const companyId = resolveCompanyScope(req);
      const targetUserId = Number(req.query.userId) || 0;

      // Isolasi multi-PT: daftar selalu dibatasi pada PT yang berhak.
      const params: unknown[] = [];
      let where = "s.revoked_at IS NULL AND s.expires_at > ?";
      params.push(Date.now());

      if (!bolehLihatSemua) {
        where += " AND s.user_id = ?";
        params.push(req.user!.id);
      } else {
        where += " AND u.company_id = ?";
        params.push(companyId);
        if (targetUserId) {
          where += " AND s.user_id = ?";
          params.push(targetUserId);
        }
      }

      const batasMenit = settings.num("sesi.batas_tidak_terhubung_menit", companyId);
      const rows = db
        .prepare(
          `SELECT s.id, s.user_id, s.device_fingerprint, s.device_model, s.os_version,
                  s.app_version, s.login_method, s.created_at, s.last_seen_at,
                  s.last_heartbeat_at, s.rotated_at, s.expires_at,
                  u.full_name, u.role, u.site_id,
                  d.push_token IS NOT NULL AS push_terdaftar,
                  d.readiness_json, d.readiness_updated_at
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             LEFT JOIN user_devices d
                    ON d.user_id = s.user_id AND d.device_fingerprint = s.device_fingerprint
            WHERE ${where}
            ORDER BY s.last_seen_at DESC, s.created_at DESC
            LIMIT 500`,
        )
        .all(...params) as Array<Record<string, unknown>>;

      const sekarang = Date.now();
      const items = rows.map((row) => {
        const heartbeat = fromSql(row.last_heartbeat_at as string | null);
        const menitSejakHeartbeat =
          heartbeat === null ? null : Math.round((sekarang - heartbeat) / 60_000);
        let readiness: Record<string, boolean> | null = null;
        try {
          readiness = row.readiness_json ? JSON.parse(String(row.readiness_json)) : null;
        } catch {
          readiness = null;
        }
        return {
          sessionId: row.id,
          userId: row.user_id,
          namaPengguna: row.full_name,
          peran: row.role,
          siteId: row.site_id,
          perangkat: row.device_model || "Tidak diketahui",
          sidikPerangkat: row.device_fingerprint,
          versiOs: row.os_version,
          versiAplikasi: row.app_version,
          caraLogin: row.login_method,
          dibuatPada: row.created_at,
          terakhirAktif: row.last_seen_at,
          heartbeatTerakhir: row.last_heartbeat_at,
          menitSejakHeartbeat,
          // "Tidak terhubung" bila heartbeat hilang lebih lama dari batas.
          tidakTerhubung:
            menitSejakHeartbeat === null ? true : menitSejakHeartbeat > batasMenit,
          pushTerdaftar: Boolean(row.push_terdaftar),
          kesiapanPerangkat: readiness,
          kesiapanDiperbaruiPada: row.readiness_updated_at,
          kedaluwarsaPada: new Date(Number(row.expires_at)).toISOString(),
        };
      });

      res.json({ batasTidakTerhubungMenit: batasMenit, items });
    },
  );

  /**
   * Paksa Logout satu sesi/perangkat. Perangkat yang dibatalkan akan gagal
   * refresh pada percobaan berikutnya dan kembali ke layar login.
   */
  app.post(
    "/api/sessions/:id/revoke",
    requireAuth,
    requirePermission("users.manage"),
    (req: AuthenticatedRequest, res) => {
      const sessionId = String(req.params.id);
      const companyId = resolveCompanyScope(req);
      const sesi = db
        .prepare(
          `SELECT s.id, s.user_id, u.company_id, u.full_name
             FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.id = ?`,
        )
        .get(sessionId) as
        | { id: string; user_id: number; company_id: number; full_name: string }
        | undefined;
      if (!sesi) return res.status(404).json({ error: "Sesi tidak ditemukan." });
      // Isolasi multi-PT: admin PT tidak boleh menyentuh sesi PT lain.
      if (req.user!.role !== "super_admin" && sesi.company_id !== companyId) {
        return res.status(403).json({ error: "Sesi tersebut bukan milik PT Anda." });
      }

      const alasan = String(req.body?.alasan || "Dihentikan oleh admin").slice(0, 200);
      db.prepare(
        `UPDATE sessions
            SET revoked_at = datetime('now'), revoked_by_name = ?, revoke_reason = ?
          WHERE id = ? AND revoked_at IS NULL`,
      ).run(req.user!.full_name, alasan, sessionId);

      logAudit(
        sesi.company_id,
        req.user,
        "SESSION_REVOKED",
        "session",
        sesi.user_id,
        `Paksa logout perangkat untuk ${sesi.full_name}: ${alasan}`,
      );
      res.json({ ok: true });
    },
  );

  /** Paksa Logout SEMUA perangkat milik satu pengguna. */
  app.post(
    "/api/users/:id/revoke-sessions",
    requireAuth,
    requirePermission("users.manage"),
    (req: AuthenticatedRequest, res) => {
      const userId = Number(req.params.id);
      const companyId = resolveCompanyScope(req);
      const target = db
        .prepare(`SELECT id, company_id, full_name FROM users WHERE id = ?`)
        .get(userId) as { id: number; company_id: number; full_name: string } | undefined;
      if (!target) return res.status(404).json({ error: "Pengguna tidak ditemukan." });
      if (req.user!.role !== "super_admin" && target.company_id !== companyId) {
        return res.status(403).json({ error: "Pengguna tersebut bukan anggota PT Anda." });
      }

      const alasan = String(req.body?.alasan || "Dihentikan oleh admin").slice(0, 200);
      const hasil = db
        .prepare(
          `UPDATE sessions
              SET revoked_at = datetime('now'), revoked_by_name = ?, revoke_reason = ?
            WHERE user_id = ? AND revoked_at IS NULL`,
        )
        .run(req.user!.full_name, alasan, userId);

      logAudit(
        target.company_id,
        req.user,
        "SESSION_REVOKED_ALL",
        "user",
        userId,
        `Paksa logout semua perangkat ${target.full_name} (${hasil.changes} sesi): ${alasan}`,
      );
      res.json({ ok: true, jumlahSesi: hasil.changes });
    },
  );
}

/**
 * Dipanggil dari requireAuth: menolak access token milik sesi yang sudah
 * dibatalkan admin, dan memperbarui jejak "terakhir aktif".
 *
 * Dipisah sebagai fungsi agar requireAuth di index.ts tetap ringkas.
 */
export function cekSesiDibatalkan(
  db: Database.Database,
  sessionId: string,
): { dibatalkan: boolean; alasan: string | null } {
  const row = db
    .prepare(`SELECT revoked_at, revoke_reason FROM sessions WHERE id = ?`)
    .get(sessionId) as { revoked_at: string | null; revoke_reason: string | null } | undefined;
  if (!row) return { dibatalkan: true, alasan: "Sesi tidak ditemukan." };
  return {
    dibatalkan: Boolean(row.revoked_at),
    alasan: row.revoke_reason,
  };
}
