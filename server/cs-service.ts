/**
 * Modul 7 — Customer Service: AI dulu, lalu 3 CS di Telegram.
 *
 * Berkas ini memegang aturan yang tidak boleh dilanggar, semuanya di sisi
 * SERVER (Bagian A2: "validasi & hak akses di BACKEND, bukan hanya di
 * tampilan"):
 *
 *  - Maksimal 3 CS per PT. Ditegakkan di dalam transaksi database, bukan dengan
 *    menyembunyikan tombol.
 *  - Klaim tiket ATOMIK: dua CS menekan AMBIL bersamaan -> hanya satu berhasil.
 *  - Webhook Telegram hanya diterima bila header secret token cocok DAN
 *    chat_id-nya milik CS terdaftar.
 *  - Data sensitif (NIK, rekening, nominal gaji) tidak pernah dikirim ke
 *    Telegram; CS membuka detailnya lewat "Lihat Riwayat" yang butuh login.
 *  - Waktu memakai waktu server (Asia/Jakarta), bukan jam HP.
 */
import type { Express, Request, Response } from "express";
import crypto from "crypto";
import type Database from "better-sqlite3";
import type { AuthUser, AuthenticatedRequest } from "./auth.ts";
import type { SettingsResolver } from "./settings.ts";
import { bukaRahasia, kunciRahasia, topengRahasia } from "./rahasia.ts";
import { lampiranSah, simpanBerkasTelegram } from "./cs-berkas.ts";
import {
  PENGETAHUAN_BAWAAN,
  apiKeyAi,
  apiKeyPublik,
  cariPengetahuan,
  susunInstruksiPublik,
  mintaManusia,
  ringkas,
  saringDataSensitif,
  susunInstruksi,
  tanyaClaude,
  terdeteksiFrustrasi,
  klasifikasiTiket,
  labelKategori,
  topikWajibManusia,
  type FaktaPengguna,
  type ItemPengetahuan,
  type RiwayatPesan,
} from "./cs-ai.ts";
import {
  PENGETAHUAN_APK,
  PENGETAHUAN_APK_PUBLIK,
} from "./cs-pengetahuan-apk.ts";
import {
  infoBot,
  jawabTombol,
  kirimPesan,
  lepasWebhook,
  pasangWebhook,
  suntingPesan,
  teksAman,
  urlBerkas,
  type TombolTelegram,
  type UpdateTelegram,
} from "./telegram.ts";

/** Batas keras dari spesifikasi: tidak boleh lebih dari 3 CS per PT. */
export const MAKS_CS = 3;

// ---------------------------------------------------------------------------
// Pembantu waktu (selalu waktu server)
// ---------------------------------------------------------------------------

const toSql = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

/** Jam & menit sekarang di satu zona, dari waktu SERVER. */
export function jamDiZona(zona: string, saat = new Date()): { jam: number; menit: number } {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: zona,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const [jam, menit] = fmt.format(saat).split(":").map(Number);
  return { jam, menit };
}

/**
 * Apakah sekarang di dalam jam operasional CS.
 * Mendukung jam yang melewati tengah malam (mis. 20:00-06:00) karena pos jaga
 * memang bekerja malam.
 */
export function dalamJamOperasional(
  mulai: string,
  selesai: string,
  zona: string,
  saat = new Date(),
): boolean {
  const keMenit = (t: string) => {
    const [h, m] = String(t || "0:0").split(":").map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };
  const sekarang = (() => {
    const { jam, menit } = jamDiZona(zona, saat);
    return jam * 60 + menit;
  })();
  const a = keMenit(mulai);
  const b = keMenit(selesai);
  if (a === b) return true; // 24 jam
  if (a < b) return sekarang >= a && sekarang < b;
  // Melewati tengah malam.
  return sekarang >= a || sekarang < b;
}

/** Nomor tiket: CS-YYYYMMDD-NNNN, unik lintas PT seperti tiket SOS. */
function nomorTiketBaru(db: Database.Database): string {
  const hari = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date())
    .replace(/-/g, "");
  const prefix = `CS-${hari}`;
  const last = db
    .prepare(
      `SELECT COALESCE(MAX(CAST(SUBSTR(ticket_no, 13) AS INTEGER)), 0) AS maks
         FROM cs_tickets WHERE ticket_no LIKE ?`,
    )
    .get(`${prefix}-%`) as { maks: number };
  return `${prefix}-${String((last?.maks ?? 0) + 1).padStart(4, "0")}`;
}

// ---------------------------------------------------------------------------
// Pembatas laju per pengguna (7.6) — disimpan di database
// ---------------------------------------------------------------------------

/**
 * Mengembalikan true bila masih boleh. Jendela 1 jam.
 *
 * Disimpan di database, bukan memori, dengan alasan yang sama seperti pembatas
 * PIN di Modul 1: pembatas di memori hilang setiap deploy, dan di pos jaga
 * seluruh satpam berbagi satu WiFi sehingga pembatas per IP akan menghukum
 * orang yang tidak bersalah. Di sini kuncinya adalah SUBJEK (akun/chat), bukan IP.
 */
export function bolehKirim(
  db: Database.Database,
  subject: string,
  maksPerJam: number,
): { boleh: boolean; sisa: number; tungguDetik: number } {
  const sekarang = Date.now();
  const row = db
    .prepare(`SELECT window_started_at, hit_count, blocked_until FROM cs_rate_limits WHERE subject = ?`)
    .get(subject) as
    | { window_started_at: string; hit_count: number; blocked_until: string | null }
    | undefined;

  const parse = (t: string | null) => (t ? Date.parse(`${t.replace(" ", "T")}Z`) : 0);

  if (row?.blocked_until) {
    const sampai = parse(row.blocked_until);
    if (sampai > sekarang) {
      return { boleh: false, sisa: 0, tungguDetik: Math.ceil((sampai - sekarang) / 1000) };
    }
  }

  const mulaiJendela = row ? parse(row.window_started_at) : 0;
  const jendelaHabis = !row || sekarang - mulaiJendela > 3_600_000;

  if (jendelaHabis) {
    db.prepare(
      `INSERT INTO cs_rate_limits (subject, window_started_at, hit_count, blocked_until)
       VALUES (?, ?, 1, NULL)
       ON CONFLICT(subject) DO UPDATE SET
         window_started_at = excluded.window_started_at,
         hit_count = 1,
         blocked_until = NULL`,
    ).run(subject, toSql(sekarang));
    return { boleh: true, sisa: maksPerJam - 1, tungguDetik: 0 };
  }

  const baru = (row?.hit_count ?? 0) + 1;
  if (baru > maksPerJam) {
    // Diblokir sampai jendela berakhir, bukan selamanya.
    const sampai = mulaiJendela + 3_600_000;
    db.prepare(`UPDATE cs_rate_limits SET hit_count = ?, blocked_until = ? WHERE subject = ?`).run(
      baru,
      toSql(sampai),
      subject,
    );
    return { boleh: false, sisa: 0, tungguDetik: Math.ceil((sampai - sekarang) / 1000) };
  }
  db.prepare(`UPDATE cs_rate_limits SET hit_count = ? WHERE subject = ?`).run(baru, subject);
  return { boleh: true, sisa: maksPerJam - baru, tungguDetik: 0 };
}

// ---------------------------------------------------------------------------
// Pendaftaran rute
// ---------------------------------------------------------------------------

export interface DepsCs {
  app: Express;
  db: Database.Database;
  settings: SettingsResolver;
  requireAuth: (req: AuthenticatedRequest, res: any, next: any) => void;
  requirePermission: (...permissions: string[]) => any;
  resolveCompanyScope: (req: AuthenticatedRequest) => number;
  logAudit: (
    companyId: number,
    actor: AuthUser | undefined,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string,
  ) => void;
  broadcastToCompany: (companyId: number, event: string, payload: unknown) => void;
  /**
   * Memeriksa satu izin untuk pengguna pada permintaan ini.
   *
   * WAJIB memakai sumber kebenaran RBAC milik server (getEffectivePermissions),
   * bukan daftar peran yang ditulis ulang di modul ini: Super Admin dapat
   * mengubah izin per PT dari halaman Pengaturan, dan daftar peran yang
   * di-hardcode akan mengabaikan perubahan itu.
   */
  punyaIzin: (req: AuthenticatedRequest, izin: string) => boolean;
  /** Zona waktu lokasi; dipakai jam operasional. Default Asia/Jakarta. */
  zonaLokasi: (timezone?: string | null) => string;
  /**
   * Direktori unggahan. Foto dari CS (Telegram) disalin ke sini supaya URL
   * Telegram yang memuat token bot dan cepat kedaluwarsa tidak pernah
   * tersimpan di database.
   */
  direktoriUnggah: string;
}

export function registerCustomerService(deps: DepsCs) {
  const {
    app,
    db,
    settings,
    requireAuth,
    requirePermission,
    resolveCompanyScope,
    logAudit,
    broadcastToCompany,
    punyaIzin,
    zonaLokasi,
    direktoriUnggah,
  } = deps;

  // -------------------------------------------------------------------------
  // Rahasia per-PT
  // -------------------------------------------------------------------------

  function bacaRahasiaPt(companyId: number, nama: string): string | null {
    const row = db
      .prepare(`SELECT value_encrypted FROM cs_secrets WHERE company_id = ? AND name = ?`)
      .get(companyId, nama) as { value_encrypted?: string } | undefined;
    return bukaRahasia(row?.value_encrypted);
  }

  function tulisRahasiaPt(
    companyId: number,
    nama: string,
    nilai: string,
    olehNama: string,
  ): void {
    db.prepare(
      `INSERT INTO cs_secrets (company_id, name, value_encrypted, masked_hint, updated_at, updated_by_name)
       VALUES (?, ?, ?, ?, datetime('now'), ?)
       ON CONFLICT(company_id, name) DO UPDATE SET
         value_encrypted = excluded.value_encrypted,
         masked_hint = excluded.masked_hint,
         updated_at = datetime('now'),
         updated_by_name = excluded.updated_by_name`,
    ).run(companyId, nama, kunciRahasia(nilai), topengRahasia(nilai), olehNama);
  }

  /** Token bot PT ini. null = belum diatur, seluruh fitur Telegram nonaktif. */
  const tokenBot = (companyId: number) => bacaRahasiaPt(companyId, "telegram_bot_token");

  /**
   * Secret webhook: dibuat otomatis sekali, lalu dipakai memeriksa setiap
   * permintaan masuk. Tidak pernah ditampilkan ke admin karena admin tidak
   * perlu tahu — ini urusan server dengan Telegram.
   */
  function secretWebhook(companyId: number, olehNama = "sistem"): string {
    const ada = bacaRahasiaPt(companyId, "telegram_webhook_secret");
    if (ada) return ada;
    const baru = crypto.randomBytes(24).toString("hex");
    tulisRahasiaPt(companyId, "telegram_webhook_secret", baru, olehNama);
    return baru;
  }

  // -------------------------------------------------------------------------
  // Daftar CS (maksimal 3, ditegakkan di dalam transaksi)
  // -------------------------------------------------------------------------

  interface BarisAgen {
    id: number;
    company_id: number;
    name: string;
    telegram_username: string | null;
    phone: string | null;
    telegram_chat_id: string | null;
    link_code: string | null;
    link_code_expires_at: string | null;
    linked_at: string | null;
    priority: number;
    is_active: number;
  }

  const bacaAgen = db.prepare(
    `SELECT * FROM cs_agents WHERE company_id = ? ORDER BY priority ASC, id ASC`,
  );

  /** CS yang siap dikirimi notifikasi: aktif DAN sudah terhubung. */
  const bacaAgenSiap = db.prepare(
    `SELECT * FROM cs_agents
      WHERE company_id = ? AND is_active = 1 AND telegram_chat_id IS NOT NULL
      ORDER BY priority ASC, id ASC`,
  );

  function bentukAgen(row: BarisAgen, botUsername: string | null) {
    return {
      id: row.id,
      nama: row.name,
      usernameTelegram: row.telegram_username,
      telepon: row.phone,
      prioritas: row.priority,
      aktif: row.is_active === 1,
      terhubung: Boolean(row.telegram_chat_id),
      statusHubung: row.telegram_chat_id ? "Terhubung" : "Belum terhubung",
      terhubungPada: row.linked_at,
      /**
       * Link unik untuk menghubungkan akun. Dibuat hanya bila bot sudah diatur,
       * karena tanpa username bot link-nya tidak berguna.
       */
      linkHubung:
        row.link_code && botUsername ? `https://t.me/${botUsername}?start=${row.link_code}` : null,
      kodeKedaluwarsa: row.link_code_expires_at,
    };
  }

  app.get(
    "/api/cs/agents",
    requireAuth,
    requirePermission("cs.manage"),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const rows = bacaAgen.all(companyId) as BarisAgen[];
      const token = tokenBot(companyId);
      let botUsername: string | null = null;
      let botGalat: string | null = null;
      if (token) {
        const info = await infoBot(token);
        if (info.ok) botUsername = info.username ?? null;
        else botGalat = info.galat ?? "token bot tidak dapat diverifikasi";
      }
      const saluran = saluranCs(companyId);
      const nomorWa = nomorWaCs(companyId);
      res.json({
        maksCs: MAKS_CS,
        /* Saluran aktif supaya panel tidak menampilkan bagian yang tidak dipakai. */
        saluran,
        /* Nomor apa adanya dari pengaturan, untuk ditampilkan ke admin. */
        waNomorAsli: settings.str("cs.wa_nomor", companyId),
        /* Bentuk yang benar-benar dipakai wa.me; "" berarti nomornya tidak sah. */
        waNomor: nomorWa,
        waLinkUji: nomorWa ? `https://wa.me/${nomorWa}` : null,
        /* Token tidak pernah dikirim utuh; hanya bentuk tersamar. */
        tokenTersimpan: Boolean(token),
        tokenTopeng: token ? topengRahasia(token) : "",
        botUsername,
        botGalat,
        agents: rows.map((r) => bentukAgen(r, botUsername)),
        /* Dijelaskan ke admin supaya tidak mengira ini bug aplikasi. */
        catatanTelegram:
          "Bot Telegram tidak dapat mengirim pesan hanya dari nomor HP. Setiap CS " +
          "harus membuka link unik di bawah dan menekan START satu kali, agar " +
          "sistem memperoleh chat_id-nya.",
      });
    },
  );

  app.post(
    "/api/cs/agents",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const nama = String(req.body?.nama || "").trim();
      const usernameTelegram = String(req.body?.usernameTelegram || "").trim().replace(/^@/, "");
      const telepon = String(req.body?.telepon || "").trim();
      const prioritas = Number(req.body?.prioritas);
      if (nama.length < 2 || nama.length > 60) {
        return res.status(400).json({ error: "Nama CS wajib diisi (2-60 karakter)." });
      }
      if (!usernameTelegram && !telepon) {
        return res
          .status(400)
          .json({ error: "Isi username Telegram atau nomor HP agar CS dapat dikenali." });
      }

      let dibuatId = 0;
      try {
        db.transaction(() => {
          /**
           * Batas 3 CS diperiksa DI DALAM transaksi, tepat sebelum menulis.
           * Memeriksanya di luar transaksi akan bisa dilewati bila dua admin
           * menambah CS pada saat yang sama.
           */
          const jumlah = db
            .prepare(`SELECT COUNT(*) AS n FROM cs_agents WHERE company_id = ?`)
            .get(companyId) as { n: number };
          if (jumlah.n >= MAKS_CS) {
            const err = new Error(
              `Maksimal ${MAKS_CS} petugas CS per perusahaan. Nonaktifkan atau hapus salah satu lebih dulu.`,
            );
            (err as any).kode = "MAKS_CS";
            throw err;
          }
          const kode = crypto.randomBytes(8).toString("hex");
          const hasil = db
            .prepare(
              `INSERT INTO cs_agents
                 (company_id, name, telegram_username, phone, priority, is_active,
                  link_code, link_code_expires_at, updated_by_name)
               VALUES (?, ?, ?, ?, ?, 1, ?, datetime('now', '+7 days'), ?)`,
            )
            .run(
              companyId,
              nama,
              usernameTelegram || null,
              telepon || null,
              Number.isFinite(prioritas) && prioritas >= 1 && prioritas <= MAKS_CS
                ? prioritas
                : jumlah.n + 1,
              kode,
              req.user!.full_name,
            );
          dibuatId = Number(hasil.lastInsertRowid);
        })();
      } catch (error) {
        const kode = (error as any)?.kode;
        if (kode === "MAKS_CS") {
          return res.status(409).json({ error: (error as Error).message, code: "MAKS_CS" });
        }
        throw error;
      }

      logAudit(
        companyId,
        req.user,
        "CS_AGENT_CREATED",
        "cs_agent",
        dibuatId,
        `Menambah petugas CS "${nama}"`,
      );
      const row = db.prepare(`SELECT * FROM cs_agents WHERE id = ?`).get(dibuatId) as BarisAgen;
      res.status(201).json(bentukAgen(row, null));
    },
  );

  app.put(
    "/api/cs/agents/:id",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const row = db
        .prepare(`SELECT * FROM cs_agents WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisAgen | undefined;
      // Isolasi multi-PT: id dari PT lain diperlakukan seolah tidak ada.
      if (!row) return res.status(404).json({ error: "Petugas CS tidak ditemukan." });

      const nama = req.body?.nama === undefined ? row.name : String(req.body.nama).trim();
      if (nama.length < 2 || nama.length > 60) {
        return res.status(400).json({ error: "Nama CS wajib diisi (2-60 karakter)." });
      }
      const aktif = req.body?.aktif === undefined ? row.is_active === 1 : Boolean(req.body.aktif);
      const prioritasBaru = Number(req.body?.prioritas);
      const prioritas =
        Number.isFinite(prioritasBaru) && prioritasBaru >= 1 && prioritasBaru <= MAKS_CS
          ? prioritasBaru
          : row.priority;
      const usernameTelegram =
        req.body?.usernameTelegram === undefined
          ? row.telegram_username
          : String(req.body.usernameTelegram).trim().replace(/^@/, "") || null;
      const telepon =
        req.body?.telepon === undefined ? row.phone : String(req.body.telepon).trim() || null;

      db.prepare(
        `UPDATE cs_agents
            SET name = ?, telegram_username = ?, phone = ?, priority = ?, is_active = ?,
                updated_at = datetime('now'), updated_by_name = ?
          WHERE id = ? AND company_id = ?`,
      ).run(
        nama,
        usernameTelegram,
        telepon,
        prioritas,
        aktif ? 1 : 0,
        req.user!.full_name,
        id,
        companyId,
      );
      logAudit(
        companyId,
        req.user,
        "CS_AGENT_UPDATED",
        "cs_agent",
        id,
        `Ubah CS "${row.name}" -> "${nama}", aktif ${row.is_active === 1} -> ${aktif}, prioritas ${row.priority} -> ${prioritas}`,
      );
      const baru = db.prepare(`SELECT * FROM cs_agents WHERE id = ?`).get(id) as BarisAgen;
      res.json(bentukAgen(baru, null));
    },
  );

  /** Membuat ulang link hubung (kode lama langsung tidak berlaku). */
  app.post(
    "/api/cs/agents/:id/link",
    requireAuth,
    requirePermission("cs.manage"),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const row = db
        .prepare(`SELECT * FROM cs_agents WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisAgen | undefined;
      if (!row) return res.status(404).json({ error: "Petugas CS tidak ditemukan." });
      const token = tokenBot(companyId);
      if (!token) {
        return res.status(400).json({
          error: "Isi token bot Telegram lebih dulu, agar link hubung dapat dibuat.",
          code: "TOKEN_BELUM_ADA",
        });
      }
      const info = await infoBot(token);
      if (!info.ok || !info.username) {
        return res
          .status(400)
          .json({ error: `Token bot tidak valid: ${info.galat || "gagal getMe"}` });
      }
      const kode = crypto.randomBytes(8).toString("hex");
      db.prepare(
        `UPDATE cs_agents
            SET link_code = ?, link_code_expires_at = datetime('now', '+7 days'),
                updated_at = datetime('now'), updated_by_name = ?
          WHERE id = ? AND company_id = ?`,
      ).run(kode, req.user!.full_name, id, companyId);
      logAudit(companyId, req.user, "CS_AGENT_LINK_ISSUED", "cs_agent", id, `Buat link hubung untuk CS "${row.name}"`);
      res.json({
        linkHubung: `https://t.me/${info.username}?start=${kode}`,
        berlakuSampai: "7 hari",
        petunjuk:
          "Kirim link ini ke CS. CS membukanya di HP, menekan START satu kali, " +
          "lalu statusnya berubah menjadi Terhubung.",
      });
    },
  );

  /** Memutus hubungan akun Telegram CS (mis. CS berganti orang). */
  app.delete(
    "/api/cs/agents/:id/link",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const row = db
        .prepare(`SELECT * FROM cs_agents WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisAgen | undefined;
      if (!row) return res.status(404).json({ error: "Petugas CS tidak ditemukan." });
      db.prepare(
        `UPDATE cs_agents SET telegram_chat_id = NULL, linked_at = NULL,
                              updated_at = datetime('now'), updated_by_name = ?
          WHERE id = ? AND company_id = ?`,
      ).run(req.user!.full_name, id, companyId);
      logAudit(companyId, req.user, "CS_AGENT_UNLINKED", "cs_agent", id, `Putus akun Telegram CS "${row.name}"`);
      res.json({ ok: true, terhubung: false });
    },
  );

  app.delete(
    "/api/cs/agents/:id",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const row = db
        .prepare(`SELECT * FROM cs_agents WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisAgen | undefined;
      if (!row) return res.status(404).json({ error: "Petugas CS tidak ditemukan." });
      /**
       * CS yang masih memegang tiket tidak boleh dihapus: tiketnya akan
       * kehilangan penanggung jawab dan riwayatnya jadi tidak bisa dibaca.
       * Admin diarahkan menonaktifkan, yang menghentikan notifikasi baru tanpa
       * merusak riwayat.
       */
      const aktif = db
        .prepare(
          `SELECT COUNT(*) AS n FROM cs_tickets
            WHERE claimed_by_agent_id = ? AND status IN ('antrean','ditangani')`,
        )
        .get(id) as { n: number };
      if (aktif.n > 0) {
        return res.status(409).json({
          error: `CS ini masih menangani ${aktif.n} tiket. Selesaikan atau alihkan tiket itu dulu, atau cukup nonaktifkan CS-nya.`,
          code: "MASIH_ADA_TIKET",
        });
      }
      db.prepare(`DELETE FROM cs_agents WHERE id = ? AND company_id = ?`).run(id, companyId);
      logAudit(companyId, req.user, "CS_AGENT_DELETED", "cs_agent", id, `Hapus petugas CS "${row.name}"`);
      res.json({ ok: true });
    },
  );

  // -------------------------------------------------------------------------
  // Token bot & webhook
  // -------------------------------------------------------------------------

  /**
   * Menyimpan token bot. Hanya boleh Super Admin.
   *
   * Alasan dibatasi Super Admin (bukan Admin PT): token bot adalah kredensial
   * yang bisa dipakai mengirim pesan ke siapa pun yang pernah menekan START di
   * bot itu. Spesifikasi menempatkan pengaturan ini di "PENGATURAN oleh Super
   * Admin", dan server menegakkannya.
   */
  app.put(
    "/api/cs/telegram/token",
    requireAuth,
    requirePermission("cs.manage"),
    async (req: AuthenticatedRequest, res) => {
      if (req.user!.role !== "super_admin") {
        return res.status(403).json({
          error: "Hanya Super Admin yang boleh mengisi token bot Telegram.",
          code: "HANYA_SUPER_ADMIN",
        });
      }
      const companyId = resolveCompanyScope(req);
      const token = String(req.body?.token || "").trim();
      if (!/^\d{6,}:[A-Za-z0-9_-]{30,}$/.test(token)) {
        return res.status(400).json({
          error:
            "Format token bot tidak sesuai. Token dari @BotFather berbentuk " +
            "123456789:AA... Periksa kembali, jangan disalin sebagian.",
        });
      }
      // Token diverifikasi ke Telegram SEBELUM disimpan, supaya admin tidak
      // menyimpan token salah lalu mengira fiturnya rusak.
      const info = await infoBot(token);
      if (!info.ok) {
        return res
          .status(400)
          .json({ error: `Token ditolak Telegram: ${info.galat || "gagal getMe"}` });
      }
      tulisRahasiaPt(companyId, "telegram_bot_token", token, req.user!.full_name);
      secretWebhook(companyId, req.user!.full_name);
      logAudit(
        companyId,
        req.user,
        "CS_TELEGRAM_TOKEN_SET",
        "cs_secret",
        null,
        `Token bot Telegram diperbarui (bot @${info.username}). Nilai token tidak dicatat.`,
      );
      res.json({
        ok: true,
        botUsername: info.username,
        botNama: info.nama,
        tokenTopeng: topengRahasia(token),
        catatan: "Token disimpan terenkripsi di server dan tidak pernah dikirim ke aplikasi HP.",
      });
    },
  );

  app.delete(
    "/api/cs/telegram/token",
    requireAuth,
    requirePermission("cs.manage"),
    async (req: AuthenticatedRequest, res) => {
      if (req.user!.role !== "super_admin") {
        return res.status(403).json({ error: "Hanya Super Admin yang boleh menghapus token bot." });
      }
      const companyId = resolveCompanyScope(req);
      const token = tokenBot(companyId);
      if (token) await lepasWebhook(token);
      db.prepare(`DELETE FROM cs_secrets WHERE company_id = ? AND name = 'telegram_bot_token'`).run(
        companyId,
      );
      logAudit(companyId, req.user, "CS_TELEGRAM_TOKEN_CLEARED", "cs_secret", null, "Token bot Telegram dihapus");
      res.json({ ok: true });
    },
  );

  /**
   * Kunci API AI per PT.
   *
   * Tanpa kunci ini asisten CS tidak dapat menjawab apa pun: setiap pertanyaan
   * langsung menjadi tiket untuk petugas. Sebelumnya kunci hanya bisa diisi
   * lewat environment server, sehingga admin melihat asisten "rusak" tanpa
   * tahu sebabnya — karena itu kolomnya sekarang ada di UI Pengaturan.
   *
   * Aturannya sama dengan token Telegram: hanya Super Admin, disimpan
   * terenkripsi, tidak pernah dikirim ke aplikasi HP, nilainya tidak dicatat.
   */
  app.get(
    "/api/cs/ai/kunci",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const row = db
        .prepare(
          `SELECT masked_hint, updated_at, updated_by_name FROM cs_secrets
            WHERE company_id = ? AND name = 'ai_api_key'`,
        )
        .get(companyId) as
        | { masked_hint?: string; updated_at?: string; updated_by_name?: string }
        | undefined;
      res.json({
        terpasang: Boolean(row),
        topeng: row?.masked_hint ?? null,
        diperbaruiPada: row?.updated_at ?? null,
        diperbaruiOleh: row?.updated_by_name ?? null,
        // Kunci global server dipakai sebagai cadangan bila PT belum mengisi.
        adaCadanganServer: Boolean(process.env.ANTHROPIC_API_KEY),
      });
    },
  );

  app.put(
    "/api/cs/ai/kunci",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      if (req.user!.role !== "super_admin") {
        return res.status(403).json({
          error: "Hanya Super Admin yang boleh mengisi kunci API AI.",
          code: "HANYA_SUPER_ADMIN",
        });
      }
      const companyId = resolveCompanyScope(req);
      const kunci = String(req.body?.kunci || "").trim();
      /**
       * Bentuk kunci diperiksa di sini supaya kunci dari layanan lain (mis.
       * token Google berawalan "AQ.") tidak tersimpan diam-diam lalu membuat
       * asisten CS tampak rusak tanpa sebab yang jelas.
       */
      if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(kunci)) {
        return res.status(400).json({
          error:
            "Bentuk kunci tidak sesuai. Kunci API Anthropic selalu diawali " +
            "'sk-ant-'. Kunci dari layanan lain tidak akan bekerja di sini.",
        });
      }
      tulisRahasiaPt(companyId, "ai_api_key", kunci, req.user!.full_name);
      logAudit(
        companyId,
        req.user,
        "CS_AI_KEY_SET",
        "cs_secret",
        null,
        "Kunci API AI diperbarui. Nilai kunci tidak dicatat.",
      );
      res.json({
        ok: true,
        topeng: topengRahasia(kunci),
        catatan: "Kunci disimpan terenkripsi di server dan tidak pernah dikirim ke aplikasi HP.",
      });
    },
  );

  app.delete(
    "/api/cs/ai/kunci",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      if (req.user!.role !== "super_admin") {
        return res
          .status(403)
          .json({ error: "Hanya Super Admin yang boleh menghapus kunci API AI." });
      }
      const companyId = resolveCompanyScope(req);
      db.prepare(`DELETE FROM cs_secrets WHERE company_id = ? AND name = 'ai_api_key'`).run(
        companyId,
      );
      logAudit(companyId, req.user, "CS_AI_KEY_CLEARED", "cs_secret", null, "Kunci API AI dihapus");
      res.json({ ok: true });
    },
  );

  /**
   * Memasang webhook. URL publik harus diberikan admin karena server tidak
   * dapat mengetahui nama domainnya sendiri di belakang proxy.
   */
  app.post(
    "/api/cs/telegram/webhook-setup",
    requireAuth,
    requirePermission("cs.manage"),
    async (req: AuthenticatedRequest, res) => {
      if (req.user!.role !== "super_admin") {
        return res.status(403).json({ error: "Hanya Super Admin yang boleh memasang webhook." });
      }
      const companyId = resolveCompanyScope(req);
      const token = tokenBot(companyId);
      if (!token) return res.status(400).json({ error: "Token bot belum diisi." });
      const basis = String(req.body?.baseUrl || process.env.PUBLIC_BASE_URL || "").trim();
      if (!/^https:\/\/[^\s/]+/.test(basis)) {
        return res.status(400).json({
          error:
            "Alamat publik harus HTTPS (Telegram menolak HTTP). Contoh: https://patroli.contoh.id",
        });
      }
      const secret = secretWebhook(companyId, req.user!.full_name);
      const url = `${basis.replace(/\/$/, "")}/api/cs/telegram/webhook/${companyId}`;
      const hasil = await pasangWebhook(token, url, secret);
      if (!hasil.ok) return res.status(400).json({ error: `Telegram menolak: ${hasil.galat}` });
      logAudit(companyId, req.user, "CS_TELEGRAM_WEBHOOK_SET", "cs_secret", null, `Webhook dipasang ke ${url}`);
      res.json({ ok: true, url });
    },
  );

  /** Tombol "Kirim Notifikasi Tes" (7.1). */
  app.post(
    "/api/cs/telegram/test",
    requireAuth,
    requirePermission("cs.manage"),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const token = tokenBot(companyId);
      if (!token) return res.status(400).json({ error: "Token bot belum diisi." });
      const siap = bacaAgenSiap.all(companyId) as BarisAgen[];
      if (!siap.length) {
        return res.status(400).json({
          error:
            "Belum ada CS yang terhubung. Kirim link hubung ke CS dan minta mereka menekan START.",
          code: "BELUM_ADA_CS_TERHUBUNG",
        });
      }
      const hasil: Array<{ nama: string; ok: boolean; galat?: string }> = [];
      for (const agen of siap) {
        const kirim = await kirimPesan(
          token,
          agen.telegram_chat_id!,
          [
            `*Notifikasi tes Cakra Guard*`,
            "",
            `Halo ${teksAman(agen.name)}, notifikasi dari sistem sudah sampai di akun Anda\\.`,
            `Dikirim oleh ${teksAman(req.user!.full_name)} pada ${teksAman(
              new Intl.DateTimeFormat("id-ID", {
                timeZone: "Asia/Jakarta",
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date()),
            )} WIB\\.`,
          ].join("\n"),
        );
        hasil.push({ nama: agen.name, ok: kirim.ok, galat: kirim.galat });
      }
      logAudit(
        companyId,
        req.user,
        "CS_TELEGRAM_TEST",
        "cs_agent",
        null,
        `Kirim notifikasi tes ke ${hasil.length} CS, berhasil ${hasil.filter((h) => h.ok).length}`,
      );
      res.json({ hasil });
    },
  );

  // -------------------------------------------------------------------------
  // 7.3 Notifikasi tiket ke semua CS aktif & terhubung
  // -------------------------------------------------------------------------

  interface BarisTiket {
    id: number;
    company_id: number;
    ticket_no: string;
    user_id: number;
    user_name: string;
    user_role: string;
    site_name: string | null;
    category: string;
    priority: string;
    status: string;
    escalation_reason: string | null;
    ai_summary: string | null;
    ai_attempts: number;
    claimed_by_agent_id: number | null;
    claimed_by_name: string | null;
    claimed_at: string | null;
    escalated_at: string | null;
    created_at: string;
    sla_resend_count: number;
  }

  const bacaTiket = db.prepare(`SELECT * FROM cs_tickets WHERE id = ?`);

  function lamaMenunggu(sejak: string): string {
    const ms = Date.now() - Date.parse(`${sejak.replace(" ", "T")}Z`);
    if (!Number.isFinite(ms) || ms < 0) return "baru saja";
    const menit = Math.floor(ms / 60_000);
    if (menit < 1) return "baru saja";
    if (menit < 60) return `${menit} menit`;
    const jam = Math.floor(menit / 60);
    return `${jam} jam ${menit % 60} menit`;
  }

  const LABEL_ALASAN: Record<string, string> = {
    diminta: "pengguna meminta CS manusia",
    ai_gagal: "AI tidak dapat menjawab",
    topik_wajib: "topik wajib ditangani manusia",
    frustrasi: "pengguna terdeteksi kesal",
  };

  /**
   * Menyusun teks notifikasi.
   *
   * SENGAJA tidak memuat NIK, nomor rekening, atau rincian gaji (aturan 7.6).
   * Ringkasan sudah melewati saringDataSensitif, dan pesan terakhir disaring
   * ulang di sini — dua lapis, karena Telegram tidak bisa ditarik kembali.
   */
  /**
   * Saluran yang dipakai untuk meneruskan tiket ke petugas CS.
   *
   * Sejak 13 Des 2026 bawaannya WHATSAPP: tiket dilanjutkan lewat tautan
   * wa.me ke nomor CS (pengaturan cs.wa_nomor). Jalur bot Telegram tidak
   * dihapus — tetap bisa dinyalakan kembali dengan cs.saluran = "telegram".
   *
   * Batas yang jujur untuk jalur WhatsApp: balasan CS terjadi DI DALAM
   * WhatsApp, tidak kembali ke layar Bantuan, dan tidak ada tombol AMBIL.
   * Tiketnya tetap tercatat dan tetap dapat dibalas dari dashboard CS.
   */
  function saluranCs(companyId: number): "whatsapp" | "telegram" {
    return settings.str("cs.saluran", companyId).trim().toLowerCase() === "telegram"
      ? "telegram"
      : "whatsapp";
  }

  /**
   * Nomor WA CS dalam bentuk internasional tanpa tanda plus (wa.me menolak
   * "+" dan angka berawalan 0). Mengembalikan "" bila nomornya belum diisi
   * atau tidak masuk akal, supaya aplikasi tidak pernah membuka tautan rusak.
   */
  function nomorWaCs(companyId: number): string {
    const angka = settings.str("cs.wa_nomor", companyId).replace(/\D/g, "");
    const intl = angka.startsWith("0")
      ? `62${angka.slice(1)}`
      : angka.startsWith("62")
        ? angka
        : angka.startsWith("8")
          ? `62${angka}`
          : angka;
    return intl.length >= 10 && intl.length <= 15 ? intl : "";
  }

  /** Pesan pengguna terakhir di satu tiket (dipakai notifikasi Telegram & WA). */
  function pesanTerakhirPengguna(ticketId: number): string {
    return (
      (
        db
          .prepare(
            `SELECT body FROM cs_messages
              WHERE ticket_id = ? AND sender_type = 'pengguna'
              ORDER BY id DESC LIMIT 1`,
          )
          .get(ticketId) as { body?: string } | undefined
      )?.body || ""
    );
  }

  /**
   * Tautan WhatsApp siap buka, lengkap dengan pesan pembuka.
   *
   * Teksnya SENGAJA polos (bukan MarkdownV2 seperti Telegram) dan melewati
   * saringDataSensitif dua lapis: WhatsApp pun tidak bisa ditarik kembali,
   * jadi NIK, rekening, dan nominal gaji tidak boleh ikut.
   */
  function tautanWaCs(tiket: BarisTiket, nomor: string): string {
    if (!nomor) return "";
    const basisUrl = String(process.env.PUBLIC_BASE_URL || "").trim().replace(/\/$/, "");
    const baris = [
      `Tiket ${tiket.ticket_no} | prioritas ${tiket.priority}`,
      `Kategori: ${labelKategori(tiket.category)}`,
      `Pengguna: ${tiket.user_name} (${tiket.user_role})`,
      `Lokasi: ${tiket.site_name || "tidak disebutkan"}`,
      `Diteruskan karena: ${LABEL_ALASAN[tiket.escalation_reason || ""] || "tidak dicatat"}`,
      "",
      "Ringkasan masalah:",
      saringDataSensitif(ringkas(tiket.ai_summary || "(ringkasan belum tersedia)", 400)),
      "",
      "Pesan terakhir:",
      saringDataSensitif(ringkas(pesanTerakhirPengguna(tiket.id), 300)),
      "",
      "Rincian seperti NIK, rekening, dan nominal gaji tidak dikirim lewat WhatsApp.",
    ];
    if (basisUrl) {
      baris.push(`Riwayat lengkap (perlu login): ${basisUrl}/dashboard/cs?tiket=${tiket.id}`);
    }
    return `https://wa.me/${nomor}?text=${encodeURIComponent(baris.join("\n"))}`;
  }

  function teksNotifikasi(
    tiket: BarisTiket,
    pesanTerakhir: string,
    nomorAntrean: number,
  ): string {
    const baris = [
      `*Tiket ${teksAman(tiket.ticket_no)}* \\| prioritas *${teksAman(tiket.priority)}*`,
      `Kategori: ${teksAman(labelKategori(tiket.category))}`,
      `Pengguna: ${teksAman(tiket.user_name)} \\(${teksAman(tiket.user_role)}\\)`,
      `Lokasi: ${teksAman(tiket.site_name || "tidak disebutkan")}`,
      `Diteruskan karena: ${teksAman(LABEL_ALASAN[tiket.escalation_reason || ""] || "tidak dicatat")}`,
      "",
      `*Ringkasan masalah:*`,
      teksAman(ringkas(tiket.ai_summary || "(ringkasan belum tersedia)", 400)),
      "",
      `*Pesan terakhir:*`,
      teksAman(ringkas(pesanTerakhir, 300)),
      "",
      `Menunggu: ${teksAman(lamaMenunggu(tiket.escalated_at || tiket.created_at))}`,
      `Antrean: ${nomorAntrean} tiket belum diambil`,
      "",
      `_Rincian seperti NIK, rekening, dan nominal gaji tidak dikirim lewat Telegram\\._`,
      `_Buka "Lihat Riwayat" \\(perlu login\\) untuk detail lengkap\\._`,
    ];
    return baris.join("\n");
  }

  function tombolTiket(tiketId: number, basisUrl: string): TombolTelegram[][] {
    const tombol: TombolTelegram[][] = [
      [{ text: "✋ AMBIL", callback_data: `ambil:${tiketId}` }],
    ];
    // Tombol "Lihat Riwayat" berupa URL ke dashboard: membuka detail WAJIB
    // login, jadi data sensitif tidak pernah melewati Telegram.
    if (basisUrl) {
      (tombol[0] as any).push({
        text: "👁 Lihat Riwayat",
        url: `${basisUrl.replace(/\/$/, "")}/dashboard/cs?tiket=${tiketId}`,
      });
    }
    return tombol;
  }

  function jumlahAntrean(companyId: number): number {
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM cs_tickets WHERE company_id = ? AND status = 'antrean'`)
      .get(companyId) as { n: number };
    return row?.n ?? 0;
  }

  /**
   * Mengirim notifikasi tiket ke seluruh CS siap.
   * `kirimUlang` dipakai mekanisme SLA agar teksnya menyebut pengiriman ulang.
   */
  async function sebarkanTiket(
    tiket: BarisTiket,
    opsi: { kirimUlang?: boolean } = {},
  ): Promise<{ terkirim: number; gagal: number; tanpaCs: boolean }> {
    // Saluran WhatsApp tidak mengirim apa pun dari server (tidak ada bot):
    // tiket dilanjutkan oleh pengguna lewat tautan wa.me. Dikembalikan
    // tanpaCs = true supaya pemeriksa SLA juga tidak mencoba kirim ulang.
    if (saluranCs(tiket.company_id) === "whatsapp") {
      return { terkirim: 0, gagal: 0, tanpaCs: true };
    }
    const token = tokenBot(tiket.company_id);
    const agenSiap = bacaAgenSiap.all(tiket.company_id) as BarisAgen[];
    if (!token || !agenSiap.length) {
      return { terkirim: 0, gagal: 0, tanpaCs: true };
    }
    const pesanTerakhir = pesanTerakhirPengguna(tiket.id);
    const basisUrl = String(process.env.PUBLIC_BASE_URL || "").trim();
    const kepala = opsi.kirimUlang
      ? `⏰ *BELUM DIAMBIL* \\(pengingat ke\\-${tiket.sla_resend_count + 1}\\)\n\n`
      : "";
    const teks = kepala + teksNotifikasi(tiket, pesanTerakhir, jumlahAntrean(tiket.company_id));

    let terkirim = 0;
    let gagal = 0;
    for (const agen of agenSiap) {
      const hasil = await kirimPesan(
        token,
        agen.telegram_chat_id!,
        teks,
        tombolTiket(tiket.id, basisUrl),
      );
      db.prepare(
        `INSERT INTO cs_notifications (company_id, ticket_id, agent_id, chat_id, message_id, send_error)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        tiket.company_id,
        tiket.id,
        agen.id,
        agen.telegram_chat_id,
        hasil.messageId ?? null,
        hasil.ok ? null : hasil.galat ?? "gagal",
      );
      if (hasil.ok) terkirim += 1;
      else gagal += 1;
    }
    return { terkirim, gagal, tanpaCs: false };
  }

  // -------------------------------------------------------------------------
  // 7.4 Siapa cepat dia dapat — klaim ATOMIK
  // -------------------------------------------------------------------------

  /**
   * Klaim tiket oleh satu CS.
   *
   * Keatomikan datang dari satu pernyataan UPDATE bersyarat:
   *
   *   UPDATE cs_tickets SET ... WHERE id = ? AND status = 'antrean'
   *
   * SQLite menjalankan UPDATE ini sebagai satu operasi; hanya pemanggil
   * pertama yang melihat `changes === 1`. CS kedua mendapat `changes === 0`
   * dan diberi tahu siapa yang sudah menangani. Tidak ada celah "baca lalu
   * tulis" yang bisa dimasuki dua CS sekaligus.
   */
  function klaimTiket(
    tiketId: number,
    agen: BarisAgen,
  ): { berhasil: boolean; tiket: BarisTiket | undefined; olehNama?: string; olehJam?: string } {
    const hasil = db
      .prepare(
        `UPDATE cs_tickets
            SET status = 'ditangani',
                claimed_by_agent_id = ?,
                claimed_by_name = ?,
                claimed_at = datetime('now'),
                first_response_at = COALESCE(first_response_at, datetime('now')),
                updated_at = datetime('now')
          WHERE id = ? AND company_id = ? AND status = 'antrean'`,
      )
      .run(agen.id, agen.name, tiketId, agen.company_id);

    const tiket = bacaTiket.get(tiketId) as BarisTiket | undefined;
    if (hasil.changes === 1) return { berhasil: true, tiket };
    return {
      berhasil: false,
      tiket,
      olehNama: tiket?.claimed_by_name ?? "CS lain",
      olehJam: tiket?.claimed_at
        ? new Intl.DateTimeFormat("id-ID", {
            timeZone: "Asia/Jakarta",
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date(`${tiket.claimed_at.replace(" ", "T")}Z`))
        : "-",
    };
  }

  /**
   * Setelah tiket diklaim: notifikasi CS LAIN diedit menjadi "sudah
   * ditangani" dan tombolnya dihapus, sesuai 7.4.
   */
  async function tutupNotifikasiCsLain(
    tiket: BarisTiket,
    agenPengambilId: number,
  ): Promise<void> {
    const token = tokenBot(tiket.company_id);
    if (!token) return;
    const jam = tiket.claimed_at
      ? new Intl.DateTimeFormat("id-ID", {
          timeZone: "Asia/Jakarta",
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(`${tiket.claimed_at.replace(" ", "T")}Z`))
      : "-";
    const notif = db
      .prepare(
        `SELECT id, agent_id, chat_id, message_id FROM cs_notifications
          WHERE ticket_id = ? AND is_superseded = 0 AND message_id IS NOT NULL`,
      )
      .all(tiket.id) as Array<{
      id: number;
      agent_id: number;
      chat_id: string;
      message_id: string;
    }>;
    for (const n of notif) {
      const teks =
        n.agent_id === agenPengambilId
          ? `✅ *Anda menangani Tiket ${teksAman(tiket.ticket_no)}*\n\nBalas pesan ini untuk menjawab pengguna\\.\nPerintah: /selesai, /alihkan, /ai, /tiket`
          : `✔️ Tiket ${teksAman(tiket.ticket_no)} sudah ditangani oleh ${teksAman(
              tiket.claimed_by_name || "CS lain",
            )} pukul ${teksAman(jam)}`;
      await suntingPesan(token, n.chat_id, n.message_id, teks);
      db.prepare(`UPDATE cs_notifications SET is_superseded = 1 WHERE id = ?`).run(n.id);
    }
  }

  // -------------------------------------------------------------------------
  // 7.2 Berkas fakta pengguna — satu-satunya data yang boleh dilihat AI
  // -------------------------------------------------------------------------

  /**
   * Menyiapkan fakta tentang PENGGUNA YANG BERTANYA saja.
   *
   * Semua kueri di bawah dikunci ke `user_id` pengguna itu dan `company_id`
   * PT-nya. Inilah pengganti "fungsi backend yang dicek hak aksesnya" pada
   * spesifikasi: AI tidak diberi alat untuk bertanya ke database, jadi tidak
   * ada jalan bagi AI (atau pengguna yang memancing AI) untuk membaca data
   * rekan kerja.
   *
   * Nominal gaji TIDAK dimasukkan — hanya status slipnya. Pengguna melihat
   * angkanya di menu Slip Gaji yang sudah punya kontrol aksesnya sendiri.
   */
  function faktaUntuk(companyId: number, user: AuthUser): FaktaPengguna {
    const pt = db.prepare(`SELECT name FROM companies WHERE id = ?`).get(companyId) as
      | { name?: string }
      | undefined;
    const lokasi = user.site_id
      ? (db.prepare(`SELECT name FROM sites WHERE id = ? AND company_id = ?`).get(
          user.site_id,
          companyId,
        ) as { name?: string } | undefined)
      : undefined;

    const jadwal = db
      .prepare(
        `SELECT r.roster_date, s.name AS shift_name, s.start_time, s.end_time
           FROM shift_rosters r JOIN shifts s ON s.id = r.shift_id
          WHERE r.user_id = ? AND r.company_id = ? AND r.roster_date >= date('now')
          ORDER BY r.roster_date ASC LIMIT 1`,
      )
      .get(user.id, companyId) as
      | { roster_date: string; shift_name: string; start_time: string; end_time: string }
      | undefined;

    const absen = db
      .prepare(
        `SELECT status, check_in_at, check_out_at, shift_name, minutes_late
           FROM attendance_logs
          WHERE user_id = ? AND company_id = ? AND attendance_date = date('now')
          ORDER BY id DESC LIMIT 1`,
      )
      .get(user.id, companyId) as
      | {
          status: string;
          check_in_at: string | null;
          check_out_at: string | null;
          shift_name: string | null;
          minutes_late: number | null;
        }
      | undefined;

    const slip = db
      .prepare(
        `SELECT p.period_month, p.status
           FROM payroll_slips s JOIN payroll_periods p ON p.id = s.payroll_period_id
          WHERE s.user_id = ? AND p.company_id = ?
          ORDER BY p.period_month DESC LIMIT 1`,
      )
      .get(user.id, companyId) as { period_month?: string; status?: string } | undefined;

    return {
      nama: user.full_name,
      peran: user.role,
      namaPt: pt?.name || "-",
      namaLokasi: lokasi?.name ?? null,
      jadwalBerikut: jadwal
        ? `${jadwal.roster_date}, ${jadwal.shift_name} (${jadwal.start_time}-${jadwal.end_time})`
        : null,
      statusAbsenHariIni: absen
        ? [
            `status ${absen.status}`,
            absen.shift_name ? `shift ${absen.shift_name}` : null,
            absen.check_in_at ? `masuk ${absen.check_in_at.slice(11, 16)}` : "belum absen masuk",
            absen.check_out_at ? `pulang ${absen.check_out_at.slice(11, 16)}` : null,
            absen.minutes_late ? `terlambat ${absen.minutes_late} menit` : null,
          ]
            .filter(Boolean)
            .join(", ")
        : null,
      // Status saja, tanpa nominal.
      statusSlipTerakhir: slip?.period_month
        ? `periode ${slip.period_month}, status ${slip.status}`
        : null,
    };
  }

  /**
   * Basis pengetahuan yang dipakai asisten: FAQ milik PT DITAMBAH pengetahuan
   * bawaan tentang aplikasi.
   *
   * FAQ admin diletakkan LEBIH DULU dengan sengaja. cariPengetahuan() memakai
   * perbandingan "skor lebih besar" sehingga pada skor seri yang terdepan yang
   * menang — artinya aturan khusus perusahaan mengalahkan jawaban bawaan bila
   * keduanya sama-sama cocok, dan itu memang yang diinginkan: admin tahu
   * kebijakan perusahaannya, kita tidak.
   *
   * Tanpa penggabungan ini, pemasangan baru (tabel cs_knowledge kosong)
   * membuat asisten tidak punya pengetahuan apa pun tentang aplikasinya
   * sendiri, lalu setiap pertanyaan menumpuk di antrean CS.
   */
  function pengetahuanPt(companyId: number): ItemPengetahuan[] {
    const faqAdmin = db
      .prepare(
        `SELECT id, question, answer FROM cs_knowledge
          WHERE company_id = ? AND is_active = 1 ORDER BY use_count DESC, id ASC`,
      )
      .all(companyId) as ItemPengetahuan[];
    return [...faqAdmin, ...PENGETAHUAN_APK];
  }

  function zonaPt(companyId: number, siteId: number | null): string {
    const row = siteId
      ? (db.prepare(`SELECT timezone FROM sites WHERE id = ? AND company_id = ?`).get(
          siteId,
          companyId,
        ) as { timezone?: string | null } | undefined)
      : undefined;
    return zonaLokasi(row?.timezone ?? null);
  }

  // -------------------------------------------------------------------------
  // Tiket: membuat & menambah pesan
  // -------------------------------------------------------------------------

  function tiketAktifPengguna(companyId: number, userId: number): BarisTiket | undefined {
    return db
      .prepare(
        `SELECT * FROM cs_tickets
          WHERE company_id = ? AND user_id = ? AND status IN ('ai','antrean','ditangani')
          ORDER BY id DESC LIMIT 1`,
      )
      .get(companyId, userId) as BarisTiket | undefined;
  }

  function tambahPesan(opsi: {
    companyId: number;
    ticketId: number;
    senderType: "pengguna" | "ai" | "cs" | "sistem";
    senderName: string;
    body: string;
    agentId?: number | null;
    attachmentUrl?: string | null;
    telegramMessageId?: string | null;
  }): number {
    const hasil = db
      .prepare(
        `INSERT INTO cs_messages
           (company_id, ticket_id, sender_type, sender_name, agent_id, body,
            attachment_url, telegram_message_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        opsi.companyId,
        opsi.ticketId,
        opsi.senderType,
        opsi.senderName,
        opsi.agentId ?? null,
        opsi.body,
        opsi.attachmentUrl ?? null,
        opsi.telegramMessageId ?? null,
      );
    db.prepare(`UPDATE cs_tickets SET updated_at = datetime('now') WHERE id = ?`).run(
      opsi.ticketId,
    );
    return Number(hasil.lastInsertRowid);
  }

  /** Meneruskan tiket ke antrean CS, lalu menyebarkan notifikasi. */
  async function teruskanKeCs(
    tiket: BarisTiket,
    alasan: "diminta" | "ai_gagal" | "topik_wajib" | "frustrasi",
    ringkasan: string,
  ): Promise<{ tanpaCs: boolean; terkirim: number; waLink: string }> {
    db.prepare(
      `UPDATE cs_tickets
          SET status = 'antrean', escalation_reason = ?, ai_summary = ?,
              escalated_at = COALESCE(escalated_at, datetime('now')),
              updated_at = datetime('now')
        WHERE id = ? AND status = 'ai'`,
    ).run(alasan, saringDataSensitif(ringkasan), tiket.id);
    const segar = bacaTiket.get(tiket.id) as BarisTiket;

    // Saluran WhatsApp: server tidak mengirim notifikasi: tiket dilanjutkan
    // pengguna lewat tautan wa.me yang dikembalikan di sini.
    if (saluranCs(segar.company_id) === "whatsapp") {
      const waLink = tautanWaCs(segar, nomorWaCs(segar.company_id));
      tambahPesan({
        companyId: segar.company_id,
        ticketId: segar.id,
        senderType: "sistem",
        senderName: "Sistem",
        body: waLink
          ? "Tiket masuk antrean. Tekan tombol WhatsApp untuk melanjutkan ke petugas CS."
          : "Tiket masuk antrean. Nomor WhatsApp CS belum diatur, jadi tiket menunggu dijawab dari dashboard CS.",
      });
      broadcastToCompany(segar.company_id, "cs:ticket-queued", {
        id: segar.id,
        ticketNo: segar.ticket_no,
        alasan,
      });
      return { tanpaCs: !waLink, terkirim: 0, waLink };
    }

    const hasil = await sebarkanTiket(segar);
    tambahPesan({
      companyId: segar.company_id,
      ticketId: segar.id,
      senderType: "sistem",
      senderName: "Sistem",
      body: hasil.tanpaCs
        ? "Tiket masuk antrean. Belum ada petugas CS yang terhubung ke Telegram, jadi notifikasi belum dapat dikirim."
        : `Tiket diteruskan ke ${hasil.terkirim} petugas CS.`,
    });
    broadcastToCompany(segar.company_id, "cs:ticket-queued", {
      id: segar.id,
      ticketNo: segar.ticket_no,
      alasan,
    });
    return { tanpaCs: hasil.tanpaCs, terkirim: hasil.terkirim, waLink: "" };
  }

  // -------------------------------------------------------------------------
  // 7.2 Endpoint aplikasi: chat dengan AI
  // -------------------------------------------------------------------------

  /** Membuka/meneruskan percakapan bantuan milik pengguna sendiri. */
  app.get(
    "/api/cs/percakapan",
    requireAuth,
    requirePermission("cs.use"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const tiket = tiketAktifPengguna(companyId, req.user!.id);
      const zona = zonaPt(companyId, req.user!.site_id ?? null);
      const bukaMulai = settings.str("cs.jam_operasional_mulai", companyId);
      const bukaSelesai = settings.str("cs.jam_operasional_selesai", companyId);
      const sedangBuka = dalamJamOperasional(bukaMulai, bukaSelesai, zona);
      const pesan = tiket
        ? (db
            .prepare(
              `SELECT id, sender_type, sender_name, body, attachment_url, created_at
                 FROM cs_messages WHERE ticket_id = ? ORDER BY id ASC LIMIT 200`,
            )
            .all(tiket.id) as Array<Record<string, unknown>>)
        : [];
      res.json({
        aiAktif: settings.bool("cs.ai_aktif", companyId),
        namaAi: settings.str("cs.ai_nama", companyId),
        sapaan: settings.str("cs.ai_sapaan", companyId),
        jamOperasional: { mulai: bukaMulai, selesai: bukaSelesai, zona, sedangBuka },
        pesanLuarJam: sedangBuka ? null : settings.str("cs.pesan_luar_jam", companyId),
        slaMenit: settings.num("cs.sla_respon_menit", companyId),
        wajibRating: settings.bool("cs.wajib_rating", companyId),
        saluran: saluranCs(companyId),
        /*
          Tautan dikirim ulang setiap kali layar dibuka, bukan disimpan di
          database: isinya memuat ringkasan tiket yang masih bisa berubah, dan
          nomor CS bisa diganti admin kapan saja.
        */
        waLink:
          tiket && tiket.status !== "ai" && saluranCs(companyId) === "whatsapp"
            ? tautanWaCs(tiket, nomorWaCs(companyId)) || null
            : null,
        tiket: tiket
          ? {
              id: tiket.id,
              nomor: tiket.ticket_no,
              status: tiket.status,
              kategori: tiket.category,
              // Label siap-tampil dihitung di SERVER agar aplikasi HP, panel
              // admin, dan pesan Telegram menyebut kategori dengan kata yang
              // sama persis. Kalau tiap tampilan punya daftar sendiri, statistik
              // "topik terbanyak" dan apa yang dibaca pengguna bisa berbeda.
              kategoriLabel: labelKategori(tiket.category),
              prioritas: tiket.priority,
              ditanganiOleh: tiket.claimed_by_name,
              dibuatPada: tiket.created_at,
            }
          : null,
        pesan,
        /* Jam server dikirim agar aplikasi tidak memakai jam HP. */
        jamServer: new Date().toISOString(),
      });
    },
  );

  /**
   * Mengirim pesan pengguna. Inilah inti alur 7.2:
   * aturan pasti dulu (minta manusia / topik wajib / frustrasi), lalu FAQ,
   * lalu AI, dan diteruskan ke CS bila AI gagal melebihi batas.
   */
  app.post(
    "/api/cs/pesan",
    requireAuth,
    requirePermission("cs.use"),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const user = req.user!;
      const isi = String(req.body?.pesan || "").trim();
      if (isi.length < 1) return res.status(400).json({ error: "Pesan tidak boleh kosong." });
      if (isi.length > 2000) {
        return res.status(400).json({ error: "Pesan terlalu panjang (maksimal 2000 karakter)." });
      }

      // Pembatas laju per AKUN (bukan per IP): di pos jaga semua satpam
      // berbagi satu WiFi, pembatas per IP akan menghukum yang tidak bersalah.
      const batas = bolehKirim(
        db,
        `user:${user.id}`,
        settings.num("cs.maks_pesan_per_jam", companyId),
      );
      if (!batas.boleh) {
        return res.status(429).json({
          error: `Terlalu banyak pesan. Coba lagi dalam ${Math.ceil(batas.tungguDetik / 60)} menit.`,
          code: "TERLALU_BANYAK",
          tungguDetik: batas.tungguDetik,
        });
      }

      /**
       * Lampiran WAJIB diverifikasi, tidak boleh dipercaya apa adanya.
       * Tanpa ini, `lampiranUrl` bisa diisi tautan situs luar (yang lalu
       * tampil di dalam tiket) atau path keluar direktori seperti
       * "/uploads/../../.env".
       */
      const lampiran = lampiranSah(req.body?.lampiranUrl, direktoriUnggah);
      if (!lampiran.ok) {
        return res.status(400).json({ error: lampiran.galat, code: "LAMPIRAN_TIDAK_VALID" });
      }

      // Kategori & prioritas ditentukan server dari isi pesan (7.3), bukan
      // dikirim aplikasi — kalau aplikasi yang menentukan, setiap tiket bisa
      // mengaku "tinggi" dan antrean CS kehilangan arti.
      const topikWajibAwal = topikWajibManusia(
        isi,
        settings.str("cs.ai_topik_wajib_manusia", companyId),
      );
      const kelas = klasifikasiTiket(isi, {
        frustrasi: terdeteksiFrustrasi(isi),
        topikWajib: Boolean(topikWajibAwal),
      });

      // Tiket dibuat saat pesan pertama, bukan saat layar dibuka, supaya tidak
      // ada tiket kosong yang membanjiri antrean CS.
      let tiket = tiketAktifPengguna(companyId, user.id);
      if (!tiket) {
        const nomor = nomorTiketBaru(db);
        const lokasi = user.site_id
          ? (db.prepare(`SELECT name FROM sites WHERE id = ?`).get(user.site_id) as
              | { name?: string }
              | undefined)
          : undefined;
        const hasil = db
          .prepare(
            `INSERT INTO cs_tickets
               (company_id, ticket_no, user_id, user_name, user_role, site_id, site_name,
                status, category, priority)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'ai', ?, ?)`,
          )
          .run(
            companyId,
            nomor,
            user.id,
            user.full_name,
            user.role,
            user.site_id ?? null,
            lokasi?.name ?? null,
            kelas.kategori,
            kelas.prioritas,
          );
        tiket = bacaTiket.get(Number(hasil.lastInsertRowid)) as BarisTiket;
      } else if (tiket.status === "ai") {
        /**
         * Tiket yang masih dijawab AI boleh berubah kategori: keluhan sering
         * baru jelas di pesan kedua ("tadi soal absen, ternyata gajinya juga
         * salah"). Prioritas hanya DINAIKKAN, tidak pernah diturunkan, supaya
         * satu pesan tenang tidak menghapus tanda mendesak dari pesan sebelumnya.
         */
        const urutan = ["rendah", "normal", "tinggi"];
        const prioritasBaru =
          urutan.indexOf(kelas.prioritas) > urutan.indexOf(tiket.priority)
            ? kelas.prioritas
            : tiket.priority;
        if (kelas.kategori !== "umum" && (tiket.category === "umum" || prioritasBaru !== tiket.priority)) {
          db.prepare(
            `UPDATE cs_tickets SET category = ?, priority = ?, updated_at = datetime('now')
              WHERE id = ?`,
          ).run(kelas.kategori, prioritasBaru, tiket.id);
          tiket = bacaTiket.get(tiket.id) as BarisTiket;
        }
      }

      tambahPesan({
        companyId,
        ticketId: tiket.id,
        senderType: "pengguna",
        senderName: user.full_name,
        body: isi,
        attachmentUrl: lampiran.url ?? null,
      });
      /**
       * Beri tahu kotak masuk CS di aplikasi bahwa ada pesan baru. Tanpa ini,
       * petugas yang membalas dari dashboard hanya melihat pesan setelah
       * menekan muat ulang — percakapan terasa satu arah.
       */
      // Isi pesan TIDAK ikut disiarkan: siaran ini diterima seluruh pengguna
      // satu perusahaan, sedangkan isi tiket hanya boleh dibaca pemiliknya
      // dan petugas berizin. Penerima cukup menyegarkan percakapannya sendiri.
      broadcastToCompany(companyId, "cs:message", {
        ticketId: tiket.id,
        dari: user.full_name,
        dariPengguna: true,
      });

      // Tiket yang sudah dipegang CS: pesan diteruskan ke CS itu SAJA (7.5),
      // tidak kembali ke AI.
      if (tiket.status === "ditangani" || tiket.status === "antrean") {
        if (tiket.status === "ditangani" && tiket.claimed_by_agent_id) {
          const token = tokenBot(companyId);
          const agen = db
            .prepare(`SELECT * FROM cs_agents WHERE id = ? AND company_id = ?`)
            .get(tiket.claimed_by_agent_id, companyId) as BarisAgen | undefined;
          if (token && agen?.telegram_chat_id) {
            await kirimPesan(
              token,
              agen.telegram_chat_id,
              `💬 *${teksAman(tiket.ticket_no)}* — ${teksAman(user.full_name)}:\n${teksAman(
                ringkas(isi, 900),
              )}`,
            );
          }
        }
        return res.json({
          tiket: { id: tiket.id, nomor: tiket.ticket_no, status: tiket.status },
          balasan: null,
          menungguCs: true,
        });
      }

      const aiAktif = settings.bool("cs.ai_aktif", companyId);
      const topikWajib = settings.str("cs.ai_topik_wajib_manusia", companyId);

      // --- Aturan pasti, diperiksa sebelum memanggil AI ---------------------
      const cocokTopik = topikWajibManusia(isi, topikWajib);
      const alasanLangsung: "diminta" | "topik_wajib" | "frustrasi" | null = mintaManusia(isi)
        ? "diminta"
        : cocokTopik
          ? "topik_wajib"
          : terdeteksiFrustrasi(isi)
            ? "frustrasi"
            : null;

      /**
       * FAQ lokal dijawab LEBIH DULU, bahkan ketika AI dinonaktifkan admin.
       * Panduan "cara pakai ..." bersifat pasti dan tidak mengarang, jadi tidak
       * perlu menunggu petugas — kecuali pengguna memang minta manusia, kesal,
       * atau topiknya wajib ditangani petugas.
       */
      const pengetahuan = pengetahuanPt(companyId);
      const faq = alasanLangsung
        ? null
        : cariPengetahuan(isi, [...pengetahuan, ...PENGETAHUAN_BAWAAN]);
      if (faq) {
        // id negatif = panduan bawaan, tidak punya baris di cs_knowledge.
        if (faq.item.id > 0) {
          db.prepare(`UPDATE cs_knowledge SET use_count = use_count + 1 WHERE id = ?`).run(
            faq.item.id,
          );
        }
        tambahPesan({
          companyId,
          ticketId: tiket.id,
          senderType: "ai",
          senderName: settings.str("cs.ai_nama", companyId),
          body: faq.item.answer,
        });
        return res.json({
          tiket: { id: tiket.id, nomor: tiket.ticket_no, status: "ai" },
          balasan: faq.item.answer,
          sumber: "faq",
        });
      }

      if (!aiAktif || alasanLangsung) {
        const alasan = alasanLangsung ?? "diminta";
        const aiMati = !aiAktif && !alasanLangsung;
        const ringkasan = aiMati
          ? `Asisten AI dinonaktifkan admin, pesan perlu ditangani petugas. Pesan: ${isi}`
          : alasan === "topik_wajib"
            ? `Topik wajib manusia ("${cocokTopik}"). Pesan pengguna: ${isi}`
            : alasan === "frustrasi"
              ? `Pengguna terdeteksi kesal. Pesan: ${isi}`
              : `Pengguna meminta CS manusia. Pesan: ${isi}`;
        const hasil = await teruskanKeCs(tiket, alasan, ringkasan);
        const balasan = hasil.tanpaCs
          ? "Permintaan Anda sudah dicatat. Saat ini belum ada petugas CS yang aktif, " +
            "tim akan menghubungi Anda pada jam kerja berikutnya."
          : hasil.waLink
            ? "Baik, saya sambungkan ke petugas CS lewat WhatsApp. Tekan tombol " +
              "WhatsApp di bawah untuk melanjutkan — nomor tiket dan ringkasan " +
              "keluhan Anda sudah ikut tertulis."
            : "Baik, saya sambungkan ke petugas CS. Mohon tunggu sebentar.";
        tambahPesan({
          companyId,
          ticketId: tiket.id,
          senderType: "ai",
          senderName: settings.str("cs.ai_nama", companyId),
          body: balasan,
        });
        return res.json({
          tiket: { id: tiket.id, nomor: tiket.ticket_no, status: "antrean" },
          balasan,
          diteruskan: true,
          alasan,
          saluran: saluranCs(companyId),
          waLink: hasil.waLink || null,
        });
      }

      // --- Baru panggil AI --------------------------------------------------
      const kunci = apiKeyAi(db, companyId);
      const riwayat = (
        db
          .prepare(
            `SELECT sender_type, body FROM cs_messages
              WHERE ticket_id = ? AND sender_type IN ('pengguna','ai')
              ORDER BY id DESC LIMIT 12`,
          )
          .all(tiket.id) as Array<{ sender_type: string; body: string }>
      )
        .reverse()
        .map<RiwayatPesan>((m) => ({
          peran: m.sender_type === "pengguna" ? "pengguna" : "asisten",
          isi: m.body,
        }));

      let jawabanAi: string | null = null;
      let galatAi: string | null = null;
      if (kunci) {
        const instruksi = susunInstruksi({
          namaAsisten: settings.str("cs.ai_nama", companyId),
          gaya: settings.str("cs.ai_gaya_bahasa", companyId),
          fakta: faktaUntuk(companyId, user),
          pengetahuan,
        });
        const hasil = await tanyaClaude({
          apiKey: kunci,
          model: settings.str("cs.ai_model", companyId),
          instruksi,
          riwayat,
        });
        if ("teks" in hasil) jawabanAi = hasil.teks;
        else galatAi = hasil.galat;
      } else {
        galatAi = "API key AI belum diatur";
      }

      /**
       * AI diminta menutup jawaban dengan [TERUSKAN] bila tidak punya data.
       * Penanda ini diperiksa di server, bukan dipercayakan ke aplikasi, lalu
       * dibuang dari teks yang dilihat pengguna.
       */
      const mintaTeruskan = Boolean(jawabanAi && jawabanAi.includes("[TERUSKAN]"));
      const bersih = jawabanAi ? jawabanAi.replace(/\[TERUSKAN\]/g, "").trim() : null;

      if (!bersih || mintaTeruskan) {
        const gagalBaru = tiket.ai_attempts + 1;
        db.prepare(`UPDATE cs_tickets SET ai_attempts = ? WHERE id = ?`).run(gagalBaru, tiket.id);
        const maksGagal = settings.num("cs.ai_maks_gagal", companyId);

        if (bersih) {
          tambahPesan({
            companyId,
            ticketId: tiket.id,
            senderType: "ai",
            senderName: settings.str("cs.ai_nama", companyId),
            body: bersih,
          });
        }

        if (gagalBaru >= maksGagal) {
          // Sebelum meneruskan, AI melengkapi informasi (7.2).
          const ringkasan = [
            `AI gagal menjawab ${gagalBaru} kali.`,
            galatAi ? `Kendala teknis: ${galatAi}.` : null,
            `Pertanyaan pengguna: ${isi}`,
          ]
            .filter(Boolean)
            .join(" ");
          const hasil = await teruskanKeCs(tiket, "ai_gagal", ringkasan);
          const penutup = hasil.tanpaCs
            ? "Saya belum menemukan jawabannya. Tiket Anda sudah masuk antrean, " +
              "tetapi belum ada petugas CS yang aktif saat ini."
            : hasil.waLink
              ? "Saya belum menemukan jawabannya, jadi saya teruskan ke petugas CS " +
                "lewat WhatsApp. Tekan tombol WhatsApp di bawah untuk melanjutkan."
              : "Saya belum menemukan jawabannya, jadi saya teruskan ke petugas CS. " +
                "Mohon tunggu sebentar.";
          tambahPesan({
            companyId,
            ticketId: tiket.id,
            senderType: "ai",
            senderName: settings.str("cs.ai_nama", companyId),
            body: penutup,
          });
          return res.json({
            tiket: { id: tiket.id, nomor: tiket.ticket_no, status: "antrean" },
            balasan: penutup,
            diteruskan: true,
            alasan: "ai_gagal",
            saluran: saluranCs(companyId),
            waLink: hasil.waLink || null,
          });
        }

        const belum =
          bersih ??
          "Maaf, saya belum bisa menjawab itu sekarang. Bisa dijelaskan sedikit lebih rinci? " +
            "Bila perlu, ketik \"bicara dengan CS\" untuk langsung ke petugas.";
        if (!bersih) {
          tambahPesan({
            companyId,
            ticketId: tiket.id,
            senderType: "ai",
            senderName: settings.str("cs.ai_nama", companyId),
            body: belum,
          });
        }
        return res.json({
          tiket: { id: tiket.id, nomor: tiket.ticket_no, status: "ai" },
          balasan: belum,
          sumber: "aturan",
          percobaanGagal: gagalBaru,
          maksGagal,
        });
      }

      tambahPesan({
        companyId,
        ticketId: tiket.id,
        senderType: "ai",
        senderName: settings.str("cs.ai_nama", companyId),
        body: bersih,
      });
      res.json({
        tiket: { id: tiket.id, nomor: tiket.ticket_no, status: "ai" },
        balasan: bersih,
        sumber: "ai",
      });
    },
  );

  /** Pengguna meminta CS secara eksplisit lewat tombol. */
  app.post(
    "/api/cs/teruskan",
    requireAuth,
    requirePermission("cs.use"),
    async (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const tiket = tiketAktifPengguna(companyId, req.user!.id);
      if (!tiket) return res.status(400).json({ error: "Belum ada percakapan untuk diteruskan." });
      if (tiket.status !== "ai") {
        return res.json({
          ok: true,
          status: tiket.status,
          pesan: "Tiket Anda sudah berada di antrean petugas CS.",
        });
      }
      const hasil = await teruskanKeCs(
        tiket,
        "diminta",
        `Pengguna menekan tombol "Hubungkan ke CS". Catatan: ${String(req.body?.catatan || "-")}`,
      );
      res.json({
        ok: true,
        status: "antrean",
        tanpaCs: hasil.tanpaCs,
        terkirim: hasil.terkirim,
        saluran: saluranCs(companyId),
        waLink: hasil.waLink || null,
      });
    },
  );

  /**
   * Balasan petugas CS LANGSUNG DARI APLIKASI (bukan Telegram).
   *
   * Jalur Telegram tetap ada; endpoint ini melengkapinya supaya percakapan
   * benar-benar dua arah tanpa bergantung pada bot. Balasan disimpan dengan
   * sender_type 'cs' dan disiarkan lewat WebSocket agar layar Bantuan pengguna
   * langsung diperbarui.
   */
  app.post(
    "/api/cs/tiket/:id/balas",
    requireAuth,
    requirePermission("cs.use"),
    (req: AuthenticatedRequest, res) => {
      if (!punyaIzin(req, "cs.view_all") && !punyaIzin(req, "cs.manage")) {
        return res.status(403).json({ error: "Anda tidak berwenang membalas tiket CS." });
      }
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const isi = String(req.body?.pesan || "").trim();
      if (isi.length < 1) {
        return res.status(400).json({ error: "Pesan balasan tidak boleh kosong." });
      }
      if (isi.length > 2000) {
        return res.status(400).json({ error: "Pesan terlalu panjang (maksimal 2000 karakter)." });
      }
      const lampiran = lampiranSah(req.body?.lampiranUrl, direktoriUnggah);
      if (!lampiran.ok) {
        return res.status(400).json({ error: lampiran.galat });
      }
      const tiket = db
        .prepare(`SELECT * FROM cs_tickets WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisTiket | undefined;
      if (!tiket) return res.status(404).json({ error: "Tiket tidak ditemukan." });
      if (tiket.status === "selesai" || tiket.status === "ditutup") {
        return res.status(400).json({ error: "Tiket sudah selesai. Minta pengguna membuka tiket baru." });
      }

      const oleh = req.user!.full_name;
      tambahPesan({
        companyId,
        ticketId: id,
        senderType: "cs",
        senderName: oleh,
        agentId: null,
        body: isi,
        attachmentUrl: lampiran.url ?? null,
      });
      // Balasan pertama dari aplikasi menjadikan tiket "ditangani" agar
      // pengguna tahu sudah ada petugas yang membaca, bukan menunggu antrean.
      db.prepare(
        `UPDATE cs_tickets
            SET status = 'ditangani',
                claimed_by_name = COALESCE(claimed_by_name, ?),
                claimed_at = COALESCE(claimed_at, datetime('now')),
                first_response_at = COALESCE(first_response_at, datetime('now')),
                updated_at = datetime('now')
          WHERE id = ? AND company_id = ?`,
      ).run(oleh, id, companyId);
      logAudit(companyId, req.user, "CS_TICKET_REPLIED", "cs_ticket", id, `Balasan CS ${oleh}`);
      // Sama seperti pesan pengguna: siaran hanya menjadi pemicu segarkan,
      // isi tiket tidak disebar ke seluruh perusahaan lewat WebSocket.
      broadcastToCompany(companyId, "cs:message", {
        ticketId: id,
        dari: oleh,
        dariPengguna: false,
      });
      broadcastToCompany(companyId, "cs:ticket-claimed", {
        id,
        ticketNo: tiket.ticket_no,
        oleh,
      });
      res.json({ ok: true, tiket: { id, status: "ditangani" } });
    },
  );

  /** Menutup tiket dari aplikasi. */
  app.post(
    "/api/cs/tiket/:id/selesai",
    requireAuth,
    requirePermission("cs.use"),
    (req: AuthenticatedRequest, res) => {
      if (!punyaIzin(req, "cs.view_all") && !punyaIzin(req, "cs.manage")) {
        return res.status(403).json({ error: "Anda tidak berwenang menutup tiket CS." });
      }
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const tiket = db
        .prepare(`SELECT * FROM cs_tickets WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisTiket | undefined;
      if (!tiket) return res.status(404).json({ error: "Tiket tidak ditemukan." });
      if (tiket.status === "selesai" || tiket.status === "ditutup") {
        return res.json({ ok: true, status: tiket.status });
      }
      const oleh = req.user!.full_name;
      db.prepare(
        `UPDATE cs_tickets
            SET status = 'selesai', resolved_at = datetime('now'),
                resolved_by_name = ?, resolved_by_ai = 0, updated_at = datetime('now')
          WHERE id = ? AND company_id = ?`,
      ).run(oleh, id, companyId);
      tambahPesan({
        companyId,
        ticketId: id,
        senderType: "sistem",
        senderName: "Sistem",
        body: `Tiket diselesaikan oleh ${oleh}.`,
      });
      logAudit(companyId, req.user, "CS_TICKET_RESOLVED", "cs_ticket", id, `Ditutup dari aplikasi oleh ${oleh}`);
      broadcastToCompany(companyId, "cs:ticket-resolved", {
        id,
        ticketNo: tiket.ticket_no,
      });
      res.json({ ok: true, status: "selesai" });
    },
  );

  /** Rating 1-5 setelah tiket selesai (7.5). */
  app.post(
    "/api/cs/tiket/:id/rating",
    requireAuth,
    requirePermission("cs.use"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const nilai = Number(req.body?.rating);
      if (!(nilai >= 1 && nilai <= 5)) {
        return res.status(400).json({ error: "Rating harus 1 sampai 5." });
      }
      const tiket = db
        .prepare(`SELECT * FROM cs_tickets WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisTiket | undefined;
      if (!tiket) return res.status(404).json({ error: "Tiket tidak ditemukan." });
      // Hanya pemilik tiket yang boleh menilai; dicek di server.
      if (tiket.user_id !== req.user!.id) {
        return res.status(403).json({ error: "Hanya pemilik tiket yang dapat memberi rating." });
      }
      if (tiket.status !== "selesai" && tiket.status !== "ditutup") {
        return res.status(400).json({ error: "Rating hanya untuk tiket yang sudah selesai." });
      }
      db.prepare(
        `UPDATE cs_tickets SET rating = ?, rating_note = ?, updated_at = datetime('now')
          WHERE id = ? AND company_id = ?`,
      ).run(nilai, String(req.body?.catatan || "").slice(0, 500) || null, id, companyId);
      res.json({ ok: true, rating: nilai });
    },
  );

  // -------------------------------------------------------------------------
  // 7.5 Webhook Telegram — chat dua arah
  // -------------------------------------------------------------------------

  /**
   * Penerima update Telegram.
   *
   * TIGA lapis pemeriksaan sebelum satu pun data dipercaya:
   *  1. Header X-Telegram-Bot-Api-Secret-Token harus cocok, dibandingkan
   *     dengan timingSafeEqual (bukan ===) agar tidak bisa ditebak lewat
   *     perbedaan waktu respons.
   *  2. chat_id pengirim harus milik CS yang terdaftar di PT ini — kecuali
   *     perintah /start yang membawa kode hubung yang sah.
   *  3. Pembatas laju per chat_id, supaya bot yang ditemukan orang lain tidak
   *     bisa dipakai membanjiri server.
   *
   * Selalu menjawab 200: Telegram akan mengirim ulang update bila mendapat
   * status lain, dan pengiriman ulang terus-menerus justru memperparah
   * keadaan. Penolakan dicatat di log, bukan dikembalikan sebagai galat.
   */
  app.post("/api/cs/telegram/webhook/:companyId", async (req: Request, res: Response) => {
    const companyId = Number(req.params.companyId);
    if (!Number.isFinite(companyId) || companyId <= 0) return res.status(200).json({ ok: true });

    const token = tokenBot(companyId);
    if (!token) return res.status(200).json({ ok: true });

    const diharapkan = bacaRahasiaPt(companyId, "telegram_webhook_secret");
    const diberikan = String(req.header("X-Telegram-Bot-Api-Secret-Token") || "");
    const cocok = (() => {
      if (!diharapkan || diberikan.length !== diharapkan.length) return false;
      try {
        return crypto.timingSafeEqual(Buffer.from(diberikan), Buffer.from(diharapkan));
      } catch {
        return false;
      }
    })();
    if (!cocok) {
      console.warn(`[cs] webhook PT ${companyId} ditolak: secret token tidak cocok`);
      return res.status(200).json({ ok: true });
    }

    const update = (req.body || {}) as UpdateTelegram;

    // ---- Penekanan tombol (AMBIL) -----------------------------------------
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = String(cq.message?.chat?.id ?? cq.from?.id ?? "");
      const agen = db
        .prepare(
          `SELECT * FROM cs_agents WHERE company_id = ? AND telegram_chat_id = ? AND is_active = 1`,
        )
        .get(companyId, chatId) as BarisAgen | undefined;
      if (!agen) {
        await jawabTombol(token, cq.id, "Akun Anda tidak terdaftar sebagai CS aktif.", true);
        return res.status(200).json({ ok: true });
      }
      const batas = bolehKirim(db, `tg:${chatId}`, settings.num("cs.maks_pesan_per_jam", companyId));
      if (!batas.boleh) {
        await jawabTombol(token, cq.id, "Terlalu banyak permintaan. Coba lagi nanti.", true);
        return res.status(200).json({ ok: true });
      }

      const data = String(cq.data || "");
      if (data.startsWith("ambil:")) {
        const tiketId = Number(data.slice(6));
        const tiket = db
          .prepare(`SELECT * FROM cs_tickets WHERE id = ? AND company_id = ?`)
          .get(tiketId, companyId) as BarisTiket | undefined;
        if (!tiket) {
          await jawabTombol(token, cq.id, "Tiket tidak ditemukan.", true);
          return res.status(200).json({ ok: true });
        }
        const hasil = klaimTiket(tiketId, agen);
        if (!hasil.berhasil) {
          await jawabTombol(
            token,
            cq.id,
            `Tiket sudah diambil ${hasil.olehNama} pukul ${hasil.olehJam}.`,
            true,
          );
          // Tetap bereskan tampilan di HP CS ini.
          if (hasil.tiket) await tutupNotifikasiCsLain(hasil.tiket, hasil.tiket.claimed_by_agent_id ?? 0);
          return res.status(200).json({ ok: true });
        }
        await jawabTombol(token, cq.id, `Anda menangani tiket ${tiket.ticket_no}.`);
        const segar = bacaTiket.get(tiketId) as BarisTiket;
        await tutupNotifikasiCsLain(segar, agen.id);
        tambahPesan({
          companyId,
          ticketId: tiketId,
          senderType: "sistem",
          senderName: "Sistem",
          body: `Anda sekarang terhubung dengan ${agen.name}.`,
        });
        logAudit(
          companyId,
          undefined,
          "CS_TICKET_CLAIMED",
          "cs_ticket",
          tiketId,
          `Tiket ${segar.ticket_no} diambil CS ${agen.name}`,
        );
        broadcastToCompany(companyId, "cs:ticket-claimed", {
          id: tiketId,
          ticketNo: segar.ticket_no,
          oleh: agen.name,
        });
        return res.status(200).json({ ok: true });
      }
      await jawabTombol(token, cq.id, "Perintah tombol tidak dikenal.");
      return res.status(200).json({ ok: true });
    }

    // ---- Pesan biasa -------------------------------------------------------
    const msg = update.message;
    if (!msg) return res.status(200).json({ ok: true });
    const chatId = String(msg.chat?.id ?? "");
    const teks = String(msg.text || msg.caption || "").trim();

    // /start KODE: menghubungkan akun CS. Satu-satunya jalur yang boleh
    // diakses chat_id yang belum terdaftar.
    const cocokStart = /^\/start\s+([A-Za-z0-9]{8,64})$/.exec(teks);
    if (cocokStart) {
      const kode = cocokStart[1];
      const agen = db
        .prepare(
          `SELECT * FROM cs_agents
            WHERE company_id = ? AND link_code = ?
              AND (link_code_expires_at IS NULL OR link_code_expires_at > datetime('now'))`,
        )
        .get(companyId, kode) as BarisAgen | undefined;
      if (!agen) {
        await kirimPesan(
          token,
          chatId,
          "Kode hubung tidak dikenal atau sudah kedaluwarsa\\. Minta admin membuat link baru\\.",
        );
        return res.status(200).json({ ok: true });
      }
      // Kode dipakai sekali lalu dihapus, agar link yang pernah tersebar di
      // grup chat tidak bisa dipakai orang lain mengaku sebagai CS.
      db.prepare(
        `UPDATE cs_agents
            SET telegram_chat_id = ?, linked_at = datetime('now'),
                link_code = NULL, link_code_expires_at = NULL, updated_at = datetime('now')
          WHERE id = ?`,
      ).run(chatId, agen.id);
      await kirimPesan(
        token,
        chatId,
        [
          `✅ *Terhubung*`,
          "",
          `Halo ${teksAman(agen.name)}, akun Telegram Anda sudah terhubung sebagai petugas CS\\.`,
          "Anda akan menerima notifikasi tiket baru di sini\\.",
          "",
          "Perintah: /tiket, /selesai, /alihkan, /ai",
        ].join("\n"),
      );
      logAudit(
        companyId,
        undefined,
        "CS_AGENT_LINKED",
        "cs_agent",
        agen.id,
        `CS ${agen.name} menghubungkan akun Telegram`,
      );
      return res.status(200).json({ ok: true });
    }

    // Selain /start, chat_id WAJIB sudah terdaftar.
    const agen = db
      .prepare(`SELECT * FROM cs_agents WHERE company_id = ? AND telegram_chat_id = ?`)
      .get(companyId, chatId) as BarisAgen | undefined;
    if (!agen) {
      // Tidak membalas apa pun: membalas akan memberi tahu orang asing bahwa
      // bot ini milik sistem yang aktif.
      return res.status(200).json({ ok: true });
    }
    if (agen.is_active !== 1) {
      await kirimPesan(token, chatId, "Akun CS Anda sedang dinonaktifkan admin\\.");
      return res.status(200).json({ ok: true });
    }
    const batas = bolehKirim(db, `tg:${chatId}`, settings.num("cs.maks_pesan_per_jam", companyId));
    if (!batas.boleh) {
      await kirimPesan(token, chatId, "Terlalu banyak pesan\\. Coba lagi beberapa saat lagi\\.");
      return res.status(200).json({ ok: true });
    }

    /** Tiket yang sedang dipegang CS ini. */
    const tiketSaya = db
      .prepare(
        `SELECT * FROM cs_tickets
          WHERE company_id = ? AND claimed_by_agent_id = ? AND status = 'ditangani'
          ORDER BY claimed_at DESC LIMIT 1`,
      )
      .get(companyId, agen.id) as BarisTiket | undefined;

    // ---- Perintah bot ------------------------------------------------------
    if (teks.startsWith("/")) {
      const perintah = teks.split(/\s+/)[0].toLowerCase();

      if (perintah === "/tiket") {
        const antre = db
          .prepare(
            `SELECT ticket_no, user_name, category, escalated_at, created_at
               FROM cs_tickets WHERE company_id = ? AND status = 'antrean'
               ORDER BY id ASC LIMIT 10`,
          )
          .all(companyId) as Array<{
          ticket_no: string;
          user_name: string;
          category: string;
          escalated_at: string | null;
          created_at: string;
        }>;
        const isi = antre.length
          ? antre
              .map(
                (t) =>
                  `• *${teksAman(t.ticket_no)}* — ${teksAman(t.user_name)} \\(${teksAman(
                    labelKategori(t.category),
                  )}\\), menunggu ${teksAman(lamaMenunggu(t.escalated_at || t.created_at))}`,
              )
              .join("\n")
          : "_Tidak ada tiket di antrean\\._";
        const milik = tiketSaya
          ? `\n\nTiket Anda: *${teksAman(tiketSaya.ticket_no)}* \\(${teksAman(
              tiketSaya.user_name,
            )}\\)`
          : "\n\n_Anda sedang tidak menangani tiket\\._";
        await kirimPesan(token, chatId, `*Antrean tiket*\n${isi}${milik}`);
        return res.status(200).json({ ok: true });
      }

      if (!tiketSaya) {
        await kirimPesan(
          token,
          chatId,
          "Anda sedang tidak menangani tiket\\. Tekan AMBIL pada notifikasi tiket lebih dulu\\.",
        );
        return res.status(200).json({ ok: true });
      }

      if (perintah === "/selesai") {
        const catatan = teks.slice(perintah.length).trim();
        db.prepare(
          `UPDATE cs_tickets
              SET status = 'selesai', resolved_at = datetime('now'),
                  resolved_by_name = ?, resolved_by_ai = 0, updated_at = datetime('now')
            WHERE id = ? AND company_id = ?`,
        ).run(agen.name, tiketSaya.id, companyId);
        tambahPesan({
          companyId,
          ticketId: tiketSaya.id,
          senderType: "cs",
          senderName: agen.name,
          agentId: agen.id,
          body: catatan || "Tiket ditutup oleh petugas CS.",
        });
        tambahPesan({
          companyId,
          ticketId: tiketSaya.id,
          senderType: "sistem",
          senderName: "Sistem",
          body: settings.bool("cs.wajib_rating", companyId)
            ? "Tiket selesai. Mohon beri penilaian 1-5 untuk layanan ini."
            : "Tiket selesai.",
        });
        await kirimPesan(
          token,
          chatId,
          `✅ Tiket ${teksAman(tiketSaya.ticket_no)} ditandai selesai\\.`,
        );
        logAudit(
          companyId,
          undefined,
          "CS_TICKET_RESOLVED",
          "cs_ticket",
          tiketSaya.id,
          `Tiket ${tiketSaya.ticket_no} diselesaikan CS ${agen.name}`,
        );
        broadcastToCompany(companyId, "cs:ticket-resolved", {
          id: tiketSaya.id,
          ticketNo: tiketSaya.ticket_no,
        });
        return res.status(200).json({ ok: true });
      }

      if (perintah === "/alihkan") {
        // Dilepas kembali ke antrean lalu disebar ulang, sehingga CS lain bisa
        // mengambil. Riwayat tetap utuh.
        db.prepare(
          `UPDATE cs_tickets
              SET status = 'antrean', claimed_by_agent_id = NULL, claimed_by_name = NULL,
                  claimed_at = NULL, sla_notified_at = NULL, updated_at = datetime('now')
            WHERE id = ? AND company_id = ?`,
        ).run(tiketSaya.id, companyId);
        db.prepare(`UPDATE cs_notifications SET is_superseded = 1 WHERE ticket_id = ?`).run(
          tiketSaya.id,
        );
        tambahPesan({
          companyId,
          ticketId: tiketSaya.id,
          senderType: "sistem",
          senderName: "Sistem",
          body: `Tiket dialihkan kembali ke antrean oleh ${agen.name}.`,
        });
        const segar = bacaTiket.get(tiketSaya.id) as BarisTiket;
        await sebarkanTiket(segar);
        await kirimPesan(
          token,
          chatId,
          `↩️ Tiket ${teksAman(tiketSaya.ticket_no)} dikembalikan ke antrean\\.`,
        );
        return res.status(200).json({ ok: true });
      }

      if (perintah === "/ai") {
        // Dikembalikan ke AI: dipakai bila ternyata pertanyaannya sederhana.
        db.prepare(
          `UPDATE cs_tickets
              SET status = 'ai', claimed_by_agent_id = NULL, claimed_by_name = NULL,
                  claimed_at = NULL, ai_attempts = 0, escalation_reason = NULL,
                  updated_at = datetime('now')
            WHERE id = ? AND company_id = ?`,
        ).run(tiketSaya.id, companyId);
        tambahPesan({
          companyId,
          ticketId: tiketSaya.id,
          senderType: "sistem",
          senderName: "Sistem",
          body: `${agen.name} mengembalikan percakapan ke asisten AI.`,
        });
        await kirimPesan(
          token,
          chatId,
          `🤖 Tiket ${teksAman(tiketSaya.ticket_no)} dikembalikan ke asisten AI\\.`,
        );
        return res.status(200).json({ ok: true });
      }

      await kirimPesan(token, chatId, "Perintah tidak dikenal\\. Tersedia: /tiket, /selesai, /alihkan, /ai");
      return res.status(200).json({ ok: true });
    }

    // ---- Balasan CS ke pengguna -------------------------------------------
    if (!tiketSaya) {
      await kirimPesan(
        token,
        chatId,
        "Anda belum menangani tiket apa pun\\. Tekan AMBIL pada notifikasi tiket lebih dulu\\.",
      );
      return res.status(200).json({ ok: true });
    }

    /**
     * Foto dari CS DISALIN ke penyimpanan sendiri, bukan disimpan sebagai URL
     * Telegram. Dua alasannya: URL Telegram memuat token bot di dalam
     * alamatnya (bocor ke siapa pun yang membaca tabel atau respons API) dan
     * kedaluwarsa dalam waktu singkat (fotonya hilang).
     *
     * Bila penyalinan gagal, pesan teksnya TETAP disimpan dan CS diberi tahu.
     * Kehilangan isi keluhan jauh lebih merugikan daripada kehilangan foto.
     */
    let lampiran: string | null = null;
    let galatLampiran: string | null = null;
    if (msg.photo?.length) {
      // Telegram mengirim beberapa ukuran; yang terakhir adalah resolusi tertinggi.
      const terbesar = msg.photo[msg.photo.length - 1];
      const berkas = await urlBerkas(token, terbesar.file_id);
      if (!berkas.ok || !berkas.url) {
        galatLampiran = berkas.galat ?? "tidak dapat mengambil berkas dari Telegram";
      } else {
        const simpan = await simpanBerkasTelegram({
          url: berkas.url,
          direktoriUnggah,
        });
        if (simpan.ok && simpan.url) lampiran = simpan.url;
        else galatLampiran = simpan.galat ?? "gagal menyimpan berkas";
      }
      if (galatLampiran) {
        console.warn(`[cs] foto dari CS gagal disimpan: ${galatLampiran}`);
        await kirimPesan(
          token,
          chatId,
          `⚠️ Foto gagal disimpan \\(${teksAman(galatLampiran)}\\)\\. Teks pesan Anda tetap terkirim\\.`,
        );
      }
    }

    if (!teks && !lampiran) return res.status(200).json({ ok: true });

    tambahPesan({
      companyId,
      ticketId: tiketSaya.id,
      senderType: "cs",
      senderName: agen.name,
      agentId: agen.id,
      body: teks || "(foto)",
      attachmentUrl: lampiran,
      telegramMessageId: String(msg.message_id),
    });
    db.prepare(
      `UPDATE cs_tickets SET first_response_at = COALESCE(first_response_at, datetime('now')),
                             updated_at = datetime('now')
        WHERE id = ?`,
    ).run(tiketSaya.id);
    // Cukup pemicu segarkan; isi balasan tidak disiarkan ke seluruh perusahaan.
    broadcastToCompany(companyId, "cs:message", {
      ticketId: tiketSaya.id,
      dari: agen.name,
      dariPengguna: false,
    });
    return res.status(200).json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // 7.1 Basis pengetahuan (FAQ/SOP)
  // -------------------------------------------------------------------------

  app.get(
    "/api/cs/pengetahuan",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const rows = db
        .prepare(
          `SELECT id, question, answer, tags, is_active, use_count, source_ticket_id,
                  updated_at, updated_by_name
             FROM cs_knowledge WHERE company_id = ? ORDER BY use_count DESC, id DESC`,
        )
        .all(companyId);
      res.json({ items: rows });
    },
  );

  app.post(
    "/api/cs/pengetahuan",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const question = String(req.body?.pertanyaan || "").trim();
      const answer = String(req.body?.jawaban || "").trim();
      if (question.length < 5 || answer.length < 5) {
        return res
          .status(400)
          .json({ error: "Pertanyaan dan jawaban wajib diisi, minimal 5 karakter." });
      }
      const hasil = db
        .prepare(
          `INSERT INTO cs_knowledge
             (company_id, question, answer, tags, source_ticket_id, updated_by_name)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          companyId,
          question.slice(0, 500),
          answer.slice(0, 4000),
          String(req.body?.tag || "").slice(0, 200) || null,
          Number(req.body?.dariTiketId) || null,
          req.user!.full_name,
        );
      logAudit(
        companyId,
        req.user,
        "CS_FAQ_CREATED",
        "cs_knowledge",
        Number(hasil.lastInsertRowid),
        `FAQ baru: "${question.slice(0, 80)}"`,
      );
      res.status(201).json({ id: Number(hasil.lastInsertRowid) });
    },
  );

  app.put(
    "/api/cs/pengetahuan/:id",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const row = db
        .prepare(`SELECT * FROM cs_knowledge WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as
        | { question: string; answer: string; tags: string | null; is_active: number }
        | undefined;
      if (!row) return res.status(404).json({ error: "FAQ tidak ditemukan." });
      const question =
        req.body?.pertanyaan === undefined ? row.question : String(req.body.pertanyaan).trim();
      const answer = req.body?.jawaban === undefined ? row.answer : String(req.body.jawaban).trim();
      if (question.length < 5 || answer.length < 5) {
        return res.status(400).json({ error: "Pertanyaan dan jawaban minimal 5 karakter." });
      }
      const aktif = req.body?.aktif === undefined ? row.is_active === 1 : Boolean(req.body.aktif);
      db.prepare(
        `UPDATE cs_knowledge
            SET question = ?, answer = ?, tags = ?, is_active = ?,
                updated_at = datetime('now'), updated_by_name = ?
          WHERE id = ? AND company_id = ?`,
      ).run(
        question.slice(0, 500),
        answer.slice(0, 4000),
        req.body?.tag === undefined ? row.tags : String(req.body.tag).slice(0, 200) || null,
        aktif ? 1 : 0,
        req.user!.full_name,
        id,
        companyId,
      );
      logAudit(
        companyId,
        req.user,
        "CS_FAQ_UPDATED",
        "cs_knowledge",
        id,
        `FAQ diubah: "${row.question.slice(0, 60)}" -> "${question.slice(0, 60)}", aktif ${
          row.is_active === 1
        } -> ${aktif}`,
      );
      res.json({ ok: true });
    },
  );

  app.delete(
    "/api/cs/pengetahuan/:id",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const hasil = db
        .prepare(`DELETE FROM cs_knowledge WHERE id = ? AND company_id = ?`)
        .run(id, companyId);
      if (!hasil.changes) return res.status(404).json({ error: "FAQ tidak ditemukan." });
      logAudit(companyId, req.user, "CS_FAQ_DELETED", "cs_knowledge", id, "FAQ dihapus");
      res.json({ ok: true });
    },
  );

  /** Tombol "Jadikan FAQ" dari tiket selesai (7.6). */
  app.post(
    "/api/cs/tiket/:id/jadikan-faq",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const tiket = db
        .prepare(`SELECT * FROM cs_tickets WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisTiket | undefined;
      if (!tiket) return res.status(404).json({ error: "Tiket tidak ditemukan." });

      // Usulan isi diambil dari pesan pertama pengguna dan balasan terakhir CS,
      // tetapi admin tetap boleh menimpanya lewat body — jawaban FAQ akan
      // dibaca banyak orang, jadi tidak boleh langsung disalin apa adanya.
      const tanya =
        String(req.body?.pertanyaan || "").trim() ||
        ((
          db
            .prepare(
              `SELECT body FROM cs_messages WHERE ticket_id = ? AND sender_type = 'pengguna'
                ORDER BY id ASC LIMIT 1`,
            )
            .get(id) as { body?: string } | undefined
        )?.body ?? "");
      const jawab =
        String(req.body?.jawaban || "").trim() ||
        ((
          db
            .prepare(
              `SELECT body FROM cs_messages WHERE ticket_id = ? AND sender_type IN ('cs','ai')
                ORDER BY id DESC LIMIT 1`,
            )
            .get(id) as { body?: string } | undefined
        )?.body ?? "");
      if (tanya.length < 5 || jawab.length < 5) {
        return res.status(400).json({
          error:
            "Tiket ini belum punya cukup isi untuk dijadikan FAQ. Isi pertanyaan dan jawabannya secara manual.",
        });
      }
      // Data sensitif disaring: FAQ dibaca seluruh pengguna PT.
      const hasil = db
        .prepare(
          `INSERT INTO cs_knowledge (company_id, question, answer, source_ticket_id, updated_by_name)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(
          companyId,
          saringDataSensitif(tanya).slice(0, 500),
          saringDataSensitif(jawab).slice(0, 4000),
          id,
          req.user!.full_name,
        );
      logAudit(
        companyId,
        req.user,
        "CS_FAQ_FROM_TICKET",
        "cs_knowledge",
        Number(hasil.lastInsertRowid),
        `FAQ dibuat dari tiket ${tiket.ticket_no}`,
      );
      res.status(201).json({ id: Number(hasil.lastInsertRowid) });
    },
  );

  // -------------------------------------------------------------------------
  // 7.6 Dashboard tiket & statistik
  // -------------------------------------------------------------------------

  app.get(
    "/api/cs/tiket",
    requireAuth,
    requirePermission("cs.use"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      // Tanpa izin cs.view_all, pengguna hanya melihat tiketnya sendiri.
      // Diperiksa di server memakai RBAC yang sama dengan seluruh aplikasi.
      const bolehSemua = punyaIzin(req, "cs.view_all");
      const filterStatus = String(req.query.status || "").trim();
      const kondisi: string[] = ["company_id = ?"];
      const nilai: unknown[] = [companyId];
      if (!bolehSemua) {
        kondisi.push("user_id = ?");
        nilai.push(req.user!.id);
      }
      if (["ai", "antrean", "ditangani", "selesai", "ditutup"].includes(filterStatus)) {
        kondisi.push("status = ?");
        nilai.push(filterStatus);
      }
      const rows = db
        .prepare(
          `SELECT id, ticket_no, user_name, user_role, site_name, category, priority, status,
                  escalation_reason, ai_summary, claimed_by_name, claimed_at, escalated_at,
                  resolved_at, resolved_by_name, resolved_by_ai, rating, created_at
             FROM cs_tickets WHERE ${kondisi.join(" AND ")}
             ORDER BY CASE status WHEN 'antrean' THEN 0 WHEN 'ditangani' THEN 1
                                  WHEN 'ai' THEN 2 ELSE 3 END,
                      id DESC
             LIMIT 200`,
        )
        .all(...nilai) as Array<Record<string, unknown>>;
      res.json({
        tickets: rows.map((r) => ({
          ...r,
          kategoriLabel: labelKategori(String(r.category ?? "")),
        })),
      });
    },
  );

  /** Riwayat satu tiket — inilah "Lihat Riwayat" yang butuh login (7.6). */
  app.get(
    "/api/cs/tiket/:id",
    requireAuth,
    requirePermission("cs.use"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const id = Number(req.params.id);
      const tiket = db
        .prepare(`SELECT * FROM cs_tickets WHERE id = ? AND company_id = ?`)
        .get(id, companyId) as BarisTiket | undefined;
      if (!tiket) return res.status(404).json({ error: "Tiket tidak ditemukan." });
      if (!punyaIzin(req, "cs.view_all") && tiket.user_id !== req.user!.id) {
        return res.status(403).json({ error: "Anda hanya dapat membuka tiket milik sendiri." });
      }
      const pesan = db
        .prepare(
          `SELECT id, sender_type, sender_name, body, attachment_url, created_at
             FROM cs_messages WHERE ticket_id = ? ORDER BY id ASC`,
        )
        .all(id);
      res.json({ tiket: { ...tiket, kategoriLabel: labelKategori(tiket.category) }, pesan });
    },
  );

  // -------------------------------------------------------------------------
  // Asisten publik di halaman LOGIN (TANPA autentikasi)
  // -------------------------------------------------------------------------

  /**
   * Batas pesan per JAM per alamat IP untuk jalur publik.
   *
   * Dipisah dari `cs.maks_pesan_per_jam` (yang berlaku per AKUN) dan dibuat
   * lebih ketat dengan sengaja: endpoint ini terbuka tanpa akun, jadi satu-
   * satunya identitas yang kita punya adalah IP, dan setiap pesan dapat
   * memakai kuota API key. Angkanya cukup untuk orang yang betul-betul
   * kesulitan masuk (belasan pertanyaan), tetapi tidak cukup untuk dipakai
   * sebagai chatbot gratis.
   */
  const MAKS_PESAN_PUBLIK_PER_JAM = 15;

  /** Panjang maksimum satu pesan di kotak chat login. */
  const MAKS_AKSARA_PESAN_PUBLIK = 500;

  /**
   * Berapa pesan terakhir dari riwayat kiriman klien yang dipakai.
   *
   * Riwayat di jalur ini datang DARI KLIEN, karena tanpa login tidak ada tiket
   * tempat menyimpannya di server. Itu berarti isinya tidak dapat dipercaya:
   * orang dapat menyusun riwayat palsu, termasuk membuat seolah-olah "asisten"
   * sudah menyetujui sesuatu. Mitigasinya berlapis: riwayat dipotong pendek,
   * tidak pernah disimpan, tidak pernah dipakai sebagai dasar keputusan apa
   * pun di server, dan instruksi sistem tetap satu-satunya sumber aturan —
   * instruksi itulah yang melarang asisten mereset akun atau memastikan status
   * akun, berapa pun banyaknya "riwayat" yang mengaku sebaliknya.
   */
  const MAKS_RIWAYAT_PUBLIK = 8;

  /** Membersihkan riwayat kiriman klien menjadi bentuk yang aman dipakai. */
  function riwayatPublikBersih(mentah: unknown): RiwayatPesan[] {
    if (!Array.isArray(mentah)) return [];
    const hasil: RiwayatPesan[] = [];
    for (const item of mentah.slice(-MAKS_RIWAYAT_PUBLIK)) {
      if (!item || typeof item !== "object") continue;
      const o = item as { peran?: unknown; isi?: unknown };
      const isi = String(o.isi ?? "").trim().slice(0, MAKS_AKSARA_PESAN_PUBLIK);
      if (!isi) continue;
      hasil.push({ peran: o.peran === "asisten" ? "asisten" : "pengguna", isi });
    }
    return hasil;
  }

  /**
   * Chat bantuan di halaman login.
   *
   * Dibuat terpisah dari /api/cs/pesan, tidak sekadar "versi tanpa requireAuth",
   * karena empat hal pada jalur bertiket TIDAK boleh ada di sini:
   *
   *  - **Tidak membuat tiket.** Tiket wajib terikat company_id dan user_id;
   *    keduanya belum diketahui. Tiket anonim hanya akan mengotori antrean CS
   *    dengan baris yang tidak dapat ditindaklanjuti.
   *  - **Tidak meneruskan ke Telegram.** Tanpa PT yang diketahui, tidak jelas
   *    bot dan petugas CS milik siapa yang harus dipanggil; dan membiarkan
   *    orang tak dikenal memicu notifikasi ke ponsel petugas adalah jalur
   *    gangguan yang terbuka lebar.
   *  - **Tidak ada data pengguna di konteks AI.** Lihat susunInstruksiPublik.
   *  - **Tidak memakai FAQ milik PT**, yang dapat memuat aturan internal.
   *
   * Yang bisa dilakukan asisten di sini hanyalah menjelaskan cara masuk dan
   * mengarahkan ke Admin Perusahaan. Itu memang batas wajarnya: tindakan atas
   * akun harus melewati orang yang dapat memverifikasi identitas pemiliknya.
   */
  app.post("/api/cs/publik/pesan", async (req: Request, res: Response) => {
    const isi = String(req.body?.pesan || "").trim();
    if (!isi) return res.status(400).json({ error: "Pesan tidak boleh kosong." });
    if (isi.length > MAKS_AKSARA_PESAN_PUBLIK) {
      return res.status(400).json({
        error: `Pesan terlalu panjang (maksimal ${MAKS_AKSARA_PESAN_PUBLIK} karakter).`,
      });
    }

    // Di jalur ini pembatas laju memakai IP, bukan akun — belum ada akun.
    // Prefiks "publik:" memisahkan penghitungnya dari penghitung per akun
    // supaya keduanya tidak saling menghabiskan kuota.
    const ip = String(req.ip || req.socket.remoteAddress || "tidak-diketahui");
    const batas = bolehKirim(db, `publik:${ip}`, MAKS_PESAN_PUBLIK_PER_JAM);
    if (!batas.boleh) {
      return res.status(429).json({
        error:
          `Terlalu banyak pertanyaan dari jaringan ini. Coba lagi dalam ` +
          `${Math.ceil(batas.tungguDetik / 60)} menit, atau hubungi Admin Perusahaan Anda.`,
        code: "TERLALU_BANYAK",
        tungguDetik: batas.tungguDetik,
      });
    }

    const namaAi = settings.str("cs.ai_nama", 0);

    /**
     * Permintaan bicara dengan manusia dijawab dengan arahan, BUKAN dengan
     * membuat tiket. Menjanjikan "saya sambungkan ke CS" di halaman login akan
     * menjadi janji yang tidak pernah ditepati: tidak ada tiket, tidak ada
     * petugas yang menerima, dan orangnya menunggu sia-sia.
     */
    if (mintaManusia(isi) || terdeteksiFrustrasi(isi)) {
      return res.json({
        balasan:
          "Saya mengerti. Dari halaman login saya belum dapat menyambungkan Anda ke petugas CS, " +
          "karena akun Anda belum terbaca sistem. Silakan hubungi Admin Perusahaan atau Super Admin " +
          "Anda — mereka dapat memeriksa dan memulihkan akses akun Anda. Setelah berhasil masuk, " +
          "menu Bantuan di dalam aplikasi dapat menyambungkan Anda langsung ke petugas CS.",
        sumber: "aturan",
        perluAdmin: true,
      });
    }

    // FAQ bawaan lebih dulu: pasti, cepat, tidak memakai kuota, dan tetap
    // bekerja ketika API key belum diisi sama sekali.
    const faq = cariPengetahuan(isi, PENGETAHUAN_APK_PUBLIK);
    if (faq) {
      return res.json({ balasan: faq.item.answer, sumber: "faq" });
    }

    const kunci = settings.bool("cs.ai_aktif", 0) ? apiKeyPublik() : null;
    if (!kunci) {
      return res.json({
        balasan:
          "Maaf, saya belum dapat menjawab pertanyaan itu dari halaman login. Untuk kendala masuk, " +
          "pastikan NIK atau email dan kata sandi Anda benar. Bila akun terkunci, lupa sandi, atau " +
          "Anda baru berganti HP, hubungi Admin Perusahaan atau Super Admin Anda untuk dipulihkan.",
        sumber: "aturan",
        perluAdmin: true,
      });
    }

    const riwayat = riwayatPublikBersih(req.body?.riwayat);
    // Pesan sekarang selalu ditaruh paling akhir oleh SERVER, apa pun isi
    // riwayat kiriman klien — supaya yang dijawab model pasti pertanyaan ini,
    // bukan kalimat yang diselipkan di ekor riwayat.
    riwayat.push({ peran: "pengguna", isi });

    const hasil = await tanyaClaude({
      apiKey: kunci,
      model: settings.str("cs.ai_model", 0),
      instruksi: susunInstruksiPublik({
        namaAsisten: namaAi,
        gaya: settings.str("cs.ai_gaya_bahasa", 0),
      }),
      riwayat,
    });

    if ("galat" in hasil) {
      console.warn("[cs] asisten publik gagal:", hasil.galat);
      return res.json({
        balasan:
          "Maaf, asisten sedang tidak dapat dihubungi. Untuk kendala masuk, hubungi Admin Perusahaan " +
          "atau Super Admin Anda; mereka dapat mereset kata sandi, membuka akun terkunci, dan mereset " +
          "perangkat bila Anda berganti HP.",
        sumber: "aturan",
        perluAdmin: true,
      });
    }

    /**
     * Penanda [TERUSKAN] dibuang di sini. Di jalur bertiket penanda itu memicu
     * eskalasi ke CS; di jalur publik tidak ada yang dapat dituju, jadi
     * menampilkannya ke pengguna hanya memperlihatkan penanda internal.
     */
    const bersih = hasil.teks.replace(/\[TERUSKAN\]/g, "").trim();
    res.json({
      balasan:
        bersih ||
        "Maaf, saya belum menemukan jawabannya. Silakan hubungi Admin Perusahaan Anda.",
      sumber: "ai",
    });
  });

  app.get(
    "/api/cs/statistik",
    requireAuth,
    requirePermission("cs.manage"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const hari = Math.min(365, Math.max(1, Number(req.query.hari) || 30));
      const sejak = `-${hari} days`;

      const ringkasanStatus = db
        .prepare(
          `SELECT status, COUNT(*) AS jumlah FROM cs_tickets
            WHERE company_id = ? AND created_at >= datetime('now', ?)
            GROUP BY status`,
        )
        .all(companyId, sejak) as Array<{ status: string; jumlah: number }>;

      const total = ringkasanStatus.reduce((a, b) => a + b.jumlah, 0);
      const olehAi = db
        .prepare(
          `SELECT COUNT(*) AS n FROM cs_tickets
            WHERE company_id = ? AND created_at >= datetime('now', ?)
              AND status IN ('selesai','ditutup') AND escalated_at IS NULL`,
        )
        .get(companyId, sejak) as { n: number };

      /**
       * Waktu respon & penyelesaian per CS, dihitung di SQL dari selisih waktu
       * server. Memakai julianday agar selisihnya benar walau melewati tengah
       * malam atau ganti bulan.
       */
      const perCs = db
        .prepare(
          `SELECT a.id, a.name,
                  COUNT(t.id) AS tiket_ditangani,
                  AVG(CASE WHEN t.claimed_at IS NOT NULL AND t.escalated_at IS NOT NULL
                           THEN (julianday(t.claimed_at) - julianday(t.escalated_at)) * 1440 END)
                    AS rata_respon_menit,
                  AVG(CASE WHEN t.resolved_at IS NOT NULL AND t.claimed_at IS NOT NULL
                           THEN (julianday(t.resolved_at) - julianday(t.claimed_at)) * 1440 END)
                    AS rata_selesai_menit,
                  AVG(t.rating) AS rata_rating
             FROM cs_agents a
             LEFT JOIN cs_tickets t
                    ON t.claimed_by_agent_id = a.id
                   AND t.created_at >= datetime('now', ?)
            WHERE a.company_id = ?
            GROUP BY a.id, a.name
            ORDER BY a.priority ASC`,
        )
        .all(sejak, companyId) as Array<Record<string, unknown>>;

      const topik = db
        .prepare(
          `SELECT category, COUNT(*) AS jumlah FROM cs_tickets
            WHERE company_id = ? AND created_at >= datetime('now', ?)
            GROUP BY category ORDER BY jumlah DESC LIMIT 10`,
        )
        .all(companyId, sejak);

      const rating = db
        .prepare(
          `SELECT AVG(rating) AS rata, COUNT(rating) AS jumlah FROM cs_tickets
            WHERE company_id = ? AND created_at >= datetime('now', ?) AND rating IS NOT NULL`,
        )
        .get(companyId, sejak) as { rata: number | null; jumlah: number };

      res.json({
        hari,
        total,
        perStatus: ringkasanStatus,
        selesaiTanpaManusia: olehAi.n,
        persenSelesaiAi: total ? Math.round((olehAi.n / total) * 100) : 0,
        perCs,
        // Label ikut dikirim agar panel admin tidak perlu punya daftar
        // kategori sendiri yang bisa berbeda dari daftar server.
        topikTerbanyak: (topik as Array<{ category: string; jumlah: number }>).map((t) => ({
          ...t,
          kategoriLabel: labelKategori(t.category),
        })),
        rataRating: rating.rata ? Number(rating.rata.toFixed(2)) : null,
        jumlahRating: rating.jumlah,
        slaMenit: settings.num("cs.sla_respon_menit", companyId),
      });
    },
  );

  // -------------------------------------------------------------------------
  // 7.4 SLA: kirim ulang notifikasi bila tidak ada yang mengambil
  // -------------------------------------------------------------------------

  /**
   * Pemeriksa SLA.
   *
   * Dijalankan berkala, memakai waktu server. Tiket yang sudah melewati batas
   * SLA dan belum diambil akan dinotifikasikan ulang, sampai batas kirim ulang
   * yang diatur admin. Setelah batas itu tiket TIDAK dinotifikasikan lagi
   * supaya HP CS tidak terus berbunyi — tiketnya tetap di antrean dan terlihat
   * di dashboard.
   */
  async function periksaSla(): Promise<void> {
    const antre = db
      .prepare(
        `SELECT * FROM cs_tickets WHERE status = 'antrean' ORDER BY id ASC LIMIT 50`,
      )
      .all() as BarisTiket[];
    for (const tiket of antre) {
      const slaMenit = settings.num("cs.sla_respon_menit", tiket.company_id);
      const maksUlang = settings.num("cs.sla_kirim_ulang_maks", tiket.company_id);
      if (tiket.sla_resend_count >= maksUlang) continue;

      const acuan = (() => {
        const row = db
          .prepare(`SELECT sla_notified_at, escalated_at, created_at FROM cs_tickets WHERE id = ?`)
          .get(tiket.id) as {
          sla_notified_at: string | null;
          escalated_at: string | null;
          created_at: string;
        };
        return row.sla_notified_at || row.escalated_at || row.created_at;
      })();
      const lewatMs = Date.now() - Date.parse(`${acuan.replace(" ", "T")}Z`);
      if (!Number.isFinite(lewatMs) || lewatMs < slaMenit * 60_000) continue;

      const hasil = await sebarkanTiket(tiket, { kirimUlang: true });
      if (hasil.tanpaCs) continue;
      db.prepare(
        `UPDATE cs_tickets
            SET sla_notified_at = datetime('now'), sla_resend_count = sla_resend_count + 1
          WHERE id = ?`,
      ).run(tiket.id);
      logAudit(
        tiket.company_id,
        undefined,
        "CS_SLA_RESEND",
        "cs_ticket",
        tiket.id,
        `Notifikasi tiket ${tiket.ticket_no} dikirim ulang (SLA ${slaMenit} menit terlewati)`,
      );
    }
  }

  // Jeda 60 detik: SLA diukur dalam menit, memeriksa lebih sering hanya
  // menambah beban tanpa mengubah hasil.
  const timerSla = setInterval(() => {
    void periksaSla().catch((e) =>
      console.warn("[cs] pemeriksa SLA gagal:", e instanceof Error ? e.message : e),
    );
  }, 60_000);
  // Jangan menahan proses tetap hidup hanya karena timer ini (penting untuk uji).
  if (typeof timerSla.unref === "function") timerSla.unref();

  // Diekspor untuk pengujian: fungsi-fungsi ini memegang aturan yang wajib
  // diuji (batas 3 CS, klaim atomik, jam operasional, pembatas laju).
  return { klaimTiket, sebarkanTiket, periksaSla, teruskanKeCs, faktaUntuk };
}
