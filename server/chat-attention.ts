/**
 * Chat per perusahaan (PT) & Atensi resmi.
 *
 * Ruang chat
 *  - Setiap PT otomatis punya "Ruang <nama PT>" (seluruh anggota PT) dan
 *    "Grup <nama site>" untuk tiap site aktif. Dibuat saat daftar ruang dibuka,
 *    jadi PT/site baru langsung punya ruang sendiri. Data PT lain tidak pernah
 *    terlihat karena semua query dibatasi company_id.
 *
 * Atensi
 *  - Hanya Danru (supervisor), Admin, Owner, Super Admin, dan Pemantau (semua
 *    PT, ke site mana pun) yang boleh mengirim.
 *  - Sasaran: seluruh site PT atau satu site.
 *  - Masa berlaku: 1 shift (12 jam), 24 jam, atau sampai dicabut manual.
 *  - Tetap tersemat sampai kedaluwarsa/dicabut; tidak tergeser chat biasa.
 *  - Petugas mengetuk "Siap, dimengerti"; pengirim melihat siapa yang belum.
 *
 * Semua waktu UTC "YYYY-MM-DD HH:MM:SS".
 */
import type express from "express";
import type Database from "better-sqlite3";
import type { AuthenticatedRequest } from "./auth";

type Db = Database.Database;
type Handler = (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => unknown;

export interface ChatAttentionDeps {
  app: express.Express;
  db: Db;
  requireAuth: Handler;
  requirePermission: (...permissions: string[]) => Handler;
  resolveCompanyScope: (req: AuthenticatedRequest) => number;
  broadcastToCompany: (companyId: number, event: string, payload: unknown) => void;
}

export const ATTENTION_SENDER_ROLES = ["super_admin", "owner", "company_admin", "supervisor", "pemantau"];
const DURATIONS: Record<string, number | null> = { shift: 12, "24h": 24, manual: null };

const toSql = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
const toIso = (value: string | null | undefined) =>
  value ? new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`).toISOString() : null;

/** Pastikan PT punya ruang chat sendiri (ruang PT + grup per site aktif). */
export function ensureCompanyChatRooms(db: Db, companyId: number) {
  const company = db.prepare(`SELECT id, name FROM companies WHERE id = ?`).get(companyId) as
    | { id: number; name: string }
    | undefined;
  if (!company) return;
  // Grup buatan Super Admin/Owner juga memakai site_id NULL, jadi ruang yang
  // punya anggota dikecualikan — tanpa ini ruang bawaan PT tidak akan pernah
  // dibuat pada PT yang grup pertamanya dibuat manual.
  const hasCompanyRoom = db
    .prepare(
      `SELECT id FROM chat_rooms r
        WHERE r.company_id = ? AND r.site_id IS NULL AND r.room_type = 'site_group'
          AND NOT EXISTS (SELECT 1 FROM chat_room_members m WHERE m.room_id = r.id)`,
    )
    .get(companyId);
  if (!hasCompanyRoom) {
    db.prepare(`INSERT INTO chat_rooms (company_id, site_id, room_type, name) VALUES (?, NULL, 'site_group', ?)`).run(
      companyId,
      `Ruang ${company.name}`,
    );
  }
  const sitesWithoutRoom = db
    .prepare(
      `SELECT s.id, s.name FROM sites s
        WHERE s.company_id = ? AND s.is_active = 1
          AND NOT EXISTS (SELECT 1 FROM chat_rooms r WHERE r.company_id = s.company_id AND r.site_id = s.id)`,
    )
    .all(companyId) as Array<{ id: number; name: string }>;
  const insert = db.prepare(`INSERT INTO chat_rooms (company_id, site_id, room_type, name) VALUES (?, ?, 'site_group', ?)`);
  for (const site of sitesWithoutRoom) insert.run(companyId, site.id, `Grup ${site.name}`);
}

export function registerChatAttention({
  app,
  db,
  requireAuth,
  requirePermission,
  resolveCompanyScope,
  broadcastToCompany,
}: ChatAttentionDeps) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_attentions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER,
      body TEXT NOT NULL,
      is_urgent INTEGER NOT NULL DEFAULT 0,
      duration TEXT NOT NULL DEFAULT '24h',
      created_by INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      created_by_role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT,
      revoked_at TEXT,
      revoked_by_name TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_chat_attentions_company ON chat_attentions(company_id, revoked_at, expires_at);
    CREATE TABLE IF NOT EXISTS chat_attention_acks (
      attention_id INTEGER NOT NULL REFERENCES chat_attentions(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      acked_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (attention_id, user_id)
    );
  `);

  const canSend = (role: string | undefined) => Boolean(role && ATTENTION_SENDER_ROLES.includes(role));

  /** Petugas & Danru aktif yang menjadi sasaran atensi. */
  function targetUsers(companyId: number, siteId: number | null, excludeUserId: number) {
    return db
      .prepare(
        `SELECT id, full_name, role, site_id FROM users
          WHERE company_id = ? AND role IN ('guard','supervisor') AND is_active = 1
            AND approval_status = 'approved' AND id != ?
            ${siteId ? "AND site_id = ?" : ""}
          ORDER BY full_name`,
      )
      .all(...(siteId ? [companyId, excludeUserId, siteId] : [companyId, excludeUserId])) as Array<{
      id: number;
      full_name: string;
      role: string;
      site_id: number | null;
    }>;
  }

  interface AttentionRow {
    id: number;
    company_id: number;
    site_id: number | null;
    site_name: string | null;
    body: string;
    is_urgent: number;
    duration: string;
    created_by: number;
    created_by_name: string;
    created_by_role: string;
    created_at: string;
    expires_at: string | null;
    revoked_at: string | null;
  }

  function activeRows(companyId: number) {
    return db
      .prepare(
        `SELECT a.*, s.name AS site_name FROM chat_attentions a LEFT JOIN sites s ON s.id = a.site_id
          WHERE a.company_id = ? AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > ?)
          ORDER BY a.is_urgent DESC, a.id DESC`,
      )
      .all(companyId, toSql(Date.now())) as AttentionRow[];
  }

  // ------------------------------------------------------------------
  app.get(
    "/api/chat/attentions",
    requireAuth,
    requirePermission("chat.use", "chat.moderate"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const user = req.user!;
      const sender = canSend(user.role);
      const rows = activeRows(companyId).filter((row) => {
        if (sender || !row.site_id) return true;
        return row.site_id === user.site_id || row.created_by === user.id;
      });
      const ackStmt = db.prepare(`SELECT user_id, acked_at FROM chat_attention_acks WHERE attention_id = ?`);
      const attentions = rows.map((row) => {
        const acks = ackStmt.all(row.id) as Array<{ user_id: number; acked_at: string }>;
        const ackedIds = new Set(acks.map((a) => a.user_id));
        const targets = targetUsers(companyId, row.site_id, row.created_by);
        const isTarget = targets.some((t) => t.id === user.id);
        const mine = acks.find((a) => a.user_id === user.id);
        return {
          id: row.id,
          siteId: row.site_id,
          siteName: row.site_name,
          body: row.body,
          urgent: Boolean(row.is_urgent),
          duration: row.duration,
          createdBy: row.created_by,
          createdByName: row.created_by_name,
          createdByRole: row.created_by_role,
          createdAt: toIso(row.created_at),
          expiresAt: toIso(row.expires_at),
          isTarget,
          ackedByMe: Boolean(mine),
          ackedAt: toIso(mine?.acked_at),
          canRevoke: row.created_by === user.id || ["super_admin", "owner", "company_admin"].includes(user.role),
          stats: { acked: targets.filter((t) => ackedIds.has(t.id)).length, total: targets.length },
          // Daftar nama hanya untuk pengirim atensi (Danru/Admin/Owner).
          readers: sender
            ? targets.map((t) => ({
                id: t.id,
                name: t.full_name,
                acked: ackedIds.has(t.id),
                ackedAt: toIso(acks.find((a) => a.user_id === t.id)?.acked_at),
              }))
            : undefined,
        };
      });
      const sites = sender
        ? (db
            .prepare(`SELECT id, name FROM sites WHERE company_id = ? AND is_active = 1 ORDER BY name`)
            .all(companyId) as Array<{ id: number; name: string }>)
        : [];
      res.json({ canSend: sender, attentions, sites });
    },
  );

  // ------------------------------------------------------------------
  app.post("/api/chat/attentions", requireAuth, requirePermission("chat.use"), (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    if (!canSend(user.role)) {
      return res.status(403).json({ error: "Atensi hanya bisa dikirim oleh Danru, Admin, atau Owner." });
    }
    const companyId = resolveCompanyScope(req);
    const body = String(req.body?.body || "").trim();
    if (body.length < 3) return res.status(400).json({ error: "Isi atensi minimal 3 karakter." });
    if (body.length > 500) return res.status(400).json({ error: "Isi atensi maksimal 500 karakter." });
    const duration = String(req.body?.duration || "24h");
    if (!(duration in DURATIONS)) return res.status(400).json({ error: "Masa berlaku tidak dikenal." });
    let siteId: number | null = req.body?.siteId ? Number(req.body.siteId) : null;
    if (siteId) {
      const site = db.prepare(`SELECT id FROM sites WHERE id = ? AND company_id = ?`).get(siteId, companyId);
      if (!site) return res.status(404).json({ error: "Site tidak ditemukan." });
    } else {
      siteId = null;
    }
    // Danru hanya untuk site-nya sendiri bila ia terikat ke satu site.
    if (user.role === "supervisor" && user.site_id && siteId !== user.site_id) {
      siteId = user.site_id;
    }
    const urgent = req.body?.urgent ? 1 : 0;
    const hours = DURATIONS[duration];
    const now = Date.now();
    const result = db
      .prepare(
        `INSERT INTO chat_attentions (company_id, site_id, body, is_urgent, duration, created_by, created_by_name, created_by_role, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        companyId,
        siteId,
        body,
        urgent,
        duration,
        user.id,
        user.full_name,
        user.role,
        toSql(now),
        hours ? toSql(now + hours * 3600_000) : null,
      );
    const id = Number(result.lastInsertRowid);

    // Catat juga di ruang chat (ruang site, atau ruang PT bila untuk semua site).
    ensureCompanyChatRooms(db, companyId);
    const room = (siteId
      ? db.prepare(`SELECT id FROM chat_rooms WHERE company_id = ? AND site_id = ? AND room_type = 'site_group' ORDER BY id LIMIT 1`).get(companyId, siteId)
      : db.prepare(`SELECT id FROM chat_rooms WHERE company_id = ? AND site_id IS NULL AND room_type = 'site_group' ORDER BY id LIMIT 1`).get(companyId)) as
      | { id: number }
      | undefined;
    if (room) {
      const msg = db
        .prepare(
          `INSERT INTO chat_messages (room_id, sender_id, sender_name, sender_role, message_type, body, is_read)
           VALUES (?, ?, ?, ?, 'text', ?, 0)`,
        )
        .run(room.id, user.id, user.full_name, user.role, `📌 ATENSI${urgent ? " PENTING" : ""}: ${body}`);
      const saved = db.prepare(`SELECT * FROM chat_messages WHERE id = ?`).get(msg.lastInsertRowid);
      broadcastToCompany(companyId, "chat:message", saved);
    }

    const targets = targetUsers(companyId, siteId, user.id);
    const insertNotif = db.prepare(
      `INSERT INTO app_notifications (company_id, user_id, kind, title, body, link, ref_id) VALUES (?, ?, 'chat_attention', ?, ?, '/dashboard/chat', ?)`,
    );
    const title = `${urgent ? "ATENSI PENTING" : "Atensi"} dari ${user.full_name}`;
    for (const t of targets) insertNotif.run(companyId, t.id, title, body.slice(0, 180), id);
    if (targets.length) {
      broadcastToCompany(companyId, "notification:new", {
        userIds: targets.map((t) => t.id),
        kind: "chat_attention",
        title,
        body: body.slice(0, 180),
        link: "/dashboard/chat",
        refId: id,
      });
    }
    broadcastToCompany(companyId, "chat:attention", { id, action: "created" });
    res.status(201).json({ id, notified: targets.length });
  });

  // ------------------------------------------------------------------
  app.post(
    "/api/chat/attentions/:id/ack",
    requireAuth,
    requirePermission("chat.use", "chat.moderate"),
    (req: AuthenticatedRequest, res) => {
      const companyId = resolveCompanyScope(req);
      const row = db
        .prepare(`SELECT id FROM chat_attentions WHERE id = ? AND company_id = ? AND revoked_at IS NULL`)
        .get(Number(req.params.id), companyId);
      if (!row) return res.status(404).json({ error: "Atensi tidak ditemukan atau sudah dicabut." });
      db.prepare(`INSERT OR IGNORE INTO chat_attention_acks (attention_id, user_id) VALUES (?, ?)`).run(
        Number(req.params.id),
        req.user!.id,
      );
      broadcastToCompany(companyId, "chat:attention", { id: Number(req.params.id), action: "ack" });
      res.json({ ok: true });
    },
  );

  // ------------------------------------------------------------------
  app.post("/api/chat/attentions/:id/revoke", requireAuth, requirePermission("chat.use"), (req: AuthenticatedRequest, res) => {
    const companyId = resolveCompanyScope(req);
    const user = req.user!;
    const row = db
      .prepare(`SELECT id, created_by FROM chat_attentions WHERE id = ? AND company_id = ? AND revoked_at IS NULL`)
      .get(Number(req.params.id), companyId) as { id: number; created_by: number } | undefined;
    if (!row) return res.status(404).json({ error: "Atensi tidak ditemukan atau sudah dicabut." });
    const allowed = row.created_by === user.id || ["super_admin", "owner", "company_admin"].includes(user.role);
    if (!allowed) return res.status(403).json({ error: "Hanya pengirim atau Admin/Owner yang bisa mencabut atensi." });
    db.prepare(`UPDATE chat_attentions SET revoked_at = ?, revoked_by_name = ? WHERE id = ?`).run(
      toSql(Date.now()),
      user.full_name,
      row.id,
    );
    broadcastToCompany(companyId, "chat:attention", { id: row.id, action: "revoked" });
    res.json({ ok: true });
  });
}
