/**
 * Aktivitas Tim: data tambahan untuk halaman "Aktivitas Tim".
 *
 *  - GET /api/team/insights          → peringatan otomatis per petugas (baterai,
 *    di luar area, tidak aktif, belum scan pos di ronde aktif), progres ronde
 *    berjalan, skor kepatuhan 7 hari, dan "Petugas Teladan Minggu Ini".
 *  - GET /api/team/:userId/timeline  → riwayat hari ini (absen, scan pos,
 *    insiden, SOS) lengkap dengan foto bukti.
 *  - GET /api/team/heatmap           → jumlah kunjungan per checkpoint dan titik
 *    scan N hari terakhir, untuk melihat area yang jarang dilewati.
 *
 * Semua waktu di database UTC "YYYY-MM-DD HH:MM:SS".
 */
import type express from "express";
import type Database from "better-sqlite3";
import type { AuthenticatedRequest } from "./auth";

type Db = Database.Database;
type Handler = (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => unknown;

export interface TeamInsightDeps {
  app: express.Express;
  db: Db;
  requireAuth: Handler;
  requirePermission: (...permissions: string[]) => Handler;
  resolveCompanyScope: (req: AuthenticatedRequest) => number;
  /** Seperti resolveCompanyScope, tetapi null = Semua PT (khusus akun lintas PT). */
  cakupanBaca: (req: AuthenticatedRequest) => number | null;
}

const MIN = 60_000;
const IDLE_MINUTES = 30;
const LOW_BATTERY = 20;
const NO_SCAN_AFTER_MINUTES = 20;
const SCAN_STATUSES = "('on_time','late','out_of_radius')";

const toSql = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
const fromSql = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const text = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
};
const toIso = (value: string | null | undefined) => {
  const ms = fromSql(value);
  return ms == null ? null : new Date(ms).toISOString();
};

function tzOffsetHours(tz: string | null | undefined): number {
  const t = String(tz || "").toUpperCase();
  if (t.includes("WIT") && !t.includes("WITA")) return 9;
  if (t.includes("WITA") || t.includes("MAKASSAR")) return 8;
  if (t.includes("JAYAPURA")) return 9;
  return 7;
}

function localDayIso(ms: number, offsetH: number) {
  return new Date(ms + offsetH * 3600_000).toISOString().slice(0, 10);
}

function haversine(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/** Koordinat 0,0 berarti belum diatur. */
function hasCoord(lat: number | null | undefined, lng: number | null | undefined) {
  return lat != null && lng != null && !(Number(lat) === 0 && Number(lng) === 0);
}

function tableExists(db: Db, name: string) {
  return Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?`).get(name));
}

interface SiteRow {
  id: number;
  company_id: number;
  name: string;
  timezone: string | null;
  lat: number | null;
  lng: number | null;
  geofence_radius_m: number | null;
}

interface RoundRow {
  id: number;
  site_id: number;
  kind: string;
  shift_label: string;
  round_no: number;
  round_total: number;
  planned_start: string;
  window_end: string;
  late_until: string;
  assignment: string;
  assigned_user_id: number | null;
  checkpoint_order: string;
  status: string;
}

export function registerTeamInsights({ app, db, requireAuth, requirePermission, resolveCompanyScope, cakupanBaca }: TeamInsightDeps) {
  const getSite = db.prepare(
    `SELECT id, company_id, name, timezone, lat, lng, geofence_radius_m FROM sites WHERE id = ?`,
  );

  // ------------------------------------------------------------------
  // Peringatan, ronde berjalan, skor mingguan
  // ------------------------------------------------------------------
  app.get("/api/team/insights", requireAuth, requirePermission("monitoring.view"), (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    const siteFilter = req.query.siteId ? Number(req.query.siteId) : null;
    const now = Date.now();
    const nowSql = toSql(now);

    const users = db
      .prepare(
        `SELECT u.id, u.full_name, u.phone, u.site_id AS home_site_id,
                gp.site_id AS pos_site_id, gp.lat, gp.lng, gp.accuracy_m,
                gp.battery_level_reported AS battery_level,
                COALESCE(gp.captured_at, gp.updated_at) AS last_seen,
                (SELECT al.site_id FROM attendance_logs al
                  WHERE al.user_id = u.id AND al.company_id = u.company_id
                    AND al.check_in_at IS NOT NULL AND al.check_out_at IS NULL
                    AND al.attendance_date >= date('now', '-2 days')
                  ORDER BY al.id DESC LIMIT 1) AS duty_site_id,
                (SELECT al.check_in_at FROM attendance_logs al
                  WHERE al.user_id = u.id AND al.company_id = u.company_id
                    AND al.check_in_at IS NOT NULL AND al.check_out_at IS NULL
                    AND al.attendance_date >= date('now', '-2 days')
                  ORDER BY al.id DESC LIMIT 1) AS check_in_at
           FROM users u
           LEFT JOIN guard_positions gp ON gp.user_id = u.id AND gp.company_id = u.company_id
          WHERE u.company_id = COALESCE(?, u.company_id) AND u.role IN ('guard','supervisor')
            AND u.is_active = 1 AND u.approval_status = 'approved'`,
      )
      .all(companyId) as Array<{
      id: number;
      full_name: string;
      phone: string | null;
      home_site_id: number | null;
      pos_site_id: number | null;
      lat: number | null;
      lng: number | null;
      accuracy_m: number | null;
      battery_level: number | null;
      last_seen: string | null;
      duty_site_id: number | null;
      check_in_at: string | null;
    }>;

    const scoped = users.filter((u) => {
      if (!siteFilter) return true;
      return (u.duty_site_id ?? u.pos_site_id ?? u.home_site_id) === siteFilter;
    });

    // Aktivitas terakhir dari tindakan nyata (scan, insiden, chat, SOS).
    const since = toSql(now - 24 * 60 * MIN);
    const lastScan = new Map<number, string>();
    for (const row of db
      .prepare(
        `SELECT user_id, MAX(scanned_at) AS t FROM patrol_logs WHERE company_id = COALESCE(?, company_id) AND scanned_at >= ? GROUP BY user_id`,
      )
      .all(companyId, since) as Array<{ user_id: number; t: string }>) {
      lastScan.set(row.user_id, row.t);
    }
    const lastOther = new Map<number, string>();
    const pushOther = (userId: number, t: string | null) => {
      if (!t) return;
      const prev = lastOther.get(userId);
      if (!prev || (fromSql(t) ?? 0) > (fromSql(prev) ?? 0)) lastOther.set(userId, t);
    };
    for (const row of db
      .prepare(`SELECT reporter_id AS u, MAX(created_at) AS t FROM incidents WHERE company_id = COALESCE(?, company_id) AND created_at >= ? GROUP BY reporter_id`)
      .all(companyId, since) as Array<{ u: number; t: string }>) pushOther(row.u, row.t);
    for (const row of db
      .prepare(`SELECT user_id AS u, MAX(created_at) AS t FROM sos_alerts WHERE company_id = COALESCE(?, company_id) AND created_at >= ? GROUP BY user_id`)
      .all(companyId, since) as Array<{ u: number; t: string }>) pushOther(row.u, row.t);
    for (const row of db
      .prepare(
        `SELECT m.sender_id AS u, MAX(m.created_at) AS t FROM chat_messages m JOIN chat_rooms r ON r.id = m.room_id
          WHERE r.company_id = COALESCE(?, r.company_id) AND m.created_at >= ? GROUP BY m.sender_id`,
      )
      .all(companyId, since) as Array<{ u: number; t: string }>) pushOther(row.u, row.t);

    // Site yang terlibat.
    const siteIds = new Set<number>();
    for (const u of scoped) {
      const s = u.duty_site_id ?? u.pos_site_id ?? u.home_site_id;
      if (s) siteIds.add(s);
    }
    const sites = new Map<number, SiteRow>();
    for (const id of siteIds) {
      const s = getSite.get(id) as SiteRow | undefined;
      if (s && (companyId === null || s.company_id === companyId)) sites.set(id, s);
    }

    // Ronde berjalan & kepatuhan 7 hari.
    const hasRounds = tableExists(db, "patrol_rounds");
    const activeRounds: Array<{
      id: number;
      siteId: number;
      siteName: string;
      label: string;
      kind: string;
      scanned: number;
      total: number;
      plannedStart: string | null;
      windowEnd: string | null;
      assignedUserId: number | null;
      assignment: string;
      scannersSince: Set<number>;
      startMs: number;
    }> = [];
    const weekly = new Map<number, { done: number; late: number; missed: number; total: number }>();

    if (hasRounds && sites.size) {
      const ids = Array.from(sites.keys());
      const ph = ids.map(() => "?").join(",");
      const rounds = db
        .prepare(
          `SELECT * FROM patrol_rounds WHERE site_id IN (${ph}) AND planned_start <= ? AND late_until >= ?
             AND status NOT IN ('no_checkpoint','done') ORDER BY planned_start`,
        )
        .all(...ids, nowSql, nowSql) as RoundRow[];
      for (const round of rounds) {
        const order = JSON.parse(round.checkpoint_order || "[]") as number[];
        const scans = db
          .prepare(
            `SELECT user_id, checkpoint_id FROM patrol_logs WHERE site_id = ? AND status IN ${SCAN_STATUSES}
               AND scanned_at BETWEEN ? AND ?`,
          )
          .all(round.site_id, round.planned_start, round.late_until) as Array<{ user_id: number; checkpoint_id: number }>;
        const scanned = new Set(scans.map((s) => s.checkpoint_id).filter((id) => order.includes(id)));
        activeRounds.push({
          id: round.id,
          siteId: round.site_id,
          siteName: sites.get(round.site_id)?.name ?? "-",
          label:
            round.kind === "command"
              ? "Perintah patroli"
              : `${round.shift_label} · ronde ${round.round_no}/${round.round_total}`,
          kind: round.kind,
          scanned: scanned.size,
          total: order.length,
          plannedStart: toIso(round.planned_start),
          windowEnd: toIso(round.window_end),
          assignedUserId: round.assigned_user_id,
          assignment: round.assignment,
          scannersSince: new Set(scans.map((s) => s.user_id)),
          startMs: fromSql(round.planned_start) ?? now,
        });
      }

      const weekRows = db
        .prepare(
          `SELECT id, site_id, assignment, assigned_user_id, status, planned_start, late_until FROM patrol_rounds
            WHERE site_id IN (${ph}) AND planned_start >= ? AND late_until < ?
              AND status IN ('done','late','missed','partial')`,
        )
        .all(...ids, toSql(now - 7 * 24 * 60 * MIN), nowSql) as Array<{
        id: number;
        site_id: number;
        assignment: string;
        assigned_user_id: number | null;
        status: string;
        planned_start: string;
        late_until: string;
      }>;
      const participants = db.prepare(
        `SELECT DISTINCT user_id FROM patrol_logs WHERE site_id = ? AND status IN ${SCAN_STATUSES} AND scanned_at BETWEEN ? AND ?`,
      );
      for (const r of weekRows) {
        const responsible = r.assigned_user_id
          ? [r.assigned_user_id]
          : (participants.all(r.site_id, r.planned_start, r.late_until) as Array<{ user_id: number }>).map((p) => p.user_id);
        for (const uid of responsible) {
          const w = weekly.get(uid) ?? { done: 0, late: 0, missed: 0, total: 0 };
          w.total += 1;
          if (r.status === "done") w.done += 1;
          else if (r.status === "late") w.late += 1;
          else w.missed += 1;
          weekly.set(uid, w);
        }
      }
    }

    const members: Record<string, unknown> = {};
    for (const u of scoped) {
      const siteId = u.duty_site_id ?? u.pos_site_id ?? u.home_site_id;
      const site = siteId ? sites.get(siteId) : undefined;
      const onDuty = Boolean(u.check_in_at);
      const alerts: Array<{ code: string; label: string; level: "warn" | "danger" }> = [];

      if (onDuty && u.battery_level != null && u.battery_level < LOW_BATTERY) {
        alerts.push({ code: "battery", label: `Baterai ${u.battery_level}%`, level: u.battery_level < 10 ? "danger" : "warn" });
      }

      let distanceToSite: number | null = null;
      let outsideArea = false;
      if (site && hasCoord(site.lat, site.lng) && hasCoord(u.lat, u.lng)) {
        distanceToSite = haversine(Number(site.lat), Number(site.lng), Number(u.lat), Number(u.lng));
        const radius = Number(site.geofence_radius_m) || 0;
        const slack = Math.min(Number(u.accuracy_m) || 0, 50);
        if (onDuty && radius > 0 && distanceToSite > radius + slack) {
          outsideArea = true;
          const far = distanceToSite - radius;
          alerts.push({
            code: "outside",
            label: `Di luar area ${far >= 1000 ? `${(far / 1000).toFixed(1).replace(".", ",")} km` : `${far} m`}`,
            level: far > 500 ? "danger" : "warn",
          });
        }
      }

      const candidates = [u.last_seen, lastScan.get(u.id) ?? null, lastOther.get(u.id) ?? null, u.check_in_at]
        .map((t) => fromSql(t))
        .filter((t): t is number => t != null);
      const lastActionMs = candidates.length ? Math.max(...candidates) : null;
      const idleMinutes = lastActionMs != null ? Math.floor((now - lastActionMs) / MIN) : null;
      if (onDuty && idleMinutes != null && idleMinutes > IDLE_MINUTES) {
        alerts.push({
          code: "idle",
          label: `Tidak aktif ${idleMinutes >= 120 ? `${Math.floor(idleMinutes / 60)} jam` : `${idleMinutes} mnt`}`,
          level: idleMinutes > 90 ? "danger" : "warn",
        });
      }

      // Ronde berjalan yang menjadi tanggung jawab petugas ini.
      const myRound = activeRounds.find(
        (r) =>
          r.siteId === siteId &&
          (r.assignedUserId ? r.assignedUserId === u.id : onDuty && r.assignment === "all"),
      );
      if (myRound && !myRound.scannersSince.has(u.id) && now - myRound.startMs >= NO_SCAN_AFTER_MINUTES * MIN) {
        alerts.push({ code: "no_scan", label: "Belum scan pos ronde", level: "danger" });
      }

      const w = weekly.get(u.id);
      members[String(u.id)] = {
        siteId: siteId ?? null,
        phone: u.phone || null,
        onDuty,
        checkInAt: toIso(u.check_in_at),
        lastActionAt: lastActionMs != null ? new Date(lastActionMs).toISOString() : null,
        idleMinutes,
        distanceToSiteM: distanceToSite,
        outsideArea,
        alerts,
        round: myRound
          ? {
              id: myRound.id,
              label: myRound.label,
              scanned: myRound.scanned,
              total: myRound.total,
              windowEnd: myRound.windowEnd,
              mine: myRound.scannersSince.has(u.id),
            }
          : null,
        weekScore: w
          ? { ...w, pct: Math.round(((w.done + w.late * 0.5) / Math.max(1, w.total)) * 100) }
          : null,
      };
    }

    // Petugas Teladan: skor tertinggi, minimal 3 ronde dalam 7 hari.
    let champion: { userId: number; name: string; pct: number; done: number; total: number } | null = null;
    for (const u of scoped) {
      const w = weekly.get(u.id);
      if (!w || w.total < 3) continue;
      const pct = Math.round(((w.done + w.late * 0.5) / w.total) * 100);
      if (
        !champion ||
        pct > champion.pct ||
        (pct === champion.pct && w.done > champion.done)
      ) {
        champion = { userId: u.id, name: u.full_name, pct, done: w.done, total: w.total };
      }
    }

    res.json({
      generatedAt: new Date(now).toISOString(),
      members,
      rounds: activeRounds.map(({ scannersSince, startMs, ...rest }) => ({
        ...rest,
        participants: scannersSince.size,
      })),
      champion,
      roundsEnabled: hasRounds,
    });
  });

  // ------------------------------------------------------------------
  // Timeline hari ini per petugas
  // ------------------------------------------------------------------
  app.get(
    "/api/team/:userId/timeline",
    requireAuth,
    requirePermission("monitoring.view"),
    (req: AuthenticatedRequest, res) => {
      const companyId = cakupanBaca(req);
      const userId = Number(req.params.userId);
      const user = db
        .prepare(`SELECT id, company_id, full_name, site_id FROM users WHERE id = ?`)
        .get(userId) as { id: number; company_id: number; full_name: string; site_id: number | null } | undefined;
      if (!user || (companyId !== null && user.company_id !== companyId)) return res.status(404).json({ error: "Petugas tidak ditemukan." });

      const site = user.site_id ? (getSite.get(user.site_id) as SiteRow | undefined) : undefined;
      const offsetH = tzOffsetHours(site?.timezone);
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ""))
        ? String(req.query.date)
        : localDayIso(Date.now(), offsetH);
      const startMs = Date.parse(`${day}T00:00:00Z`) - offsetH * 3600_000;
      const from = toSql(startMs);
      const to = toSql(startMs + 24 * 60 * MIN);

      type Item = {
        at: string;
        type: "check_in" | "check_out" | "patrol" | "incident" | "sos";
        title: string;
        detail: string | null;
        photo: string | null;
        /** Semua foto (laporan patroli bisa 3 foto kondisi). */
        photos?: string[];
        tone: "ok" | "warn" | "danger" | "info";
      };
      const items: Item[] = [];

      const attendance = db
        .prepare(
          `SELECT a.check_in_at, a.check_out_at, a.selfie_url, a.check_out_selfie_url, a.status, a.is_geofence_valid, s.name AS site_name
             FROM attendance_logs a LEFT JOIN sites s ON s.id = a.site_id
            WHERE a.user_id = ? AND ((a.check_in_at BETWEEN ? AND ?) OR (a.check_out_at BETWEEN ? AND ?))
            ORDER BY a.id`,
        )
        .all(userId, from, to, from, to) as Array<{
        check_in_at: string | null;
        check_out_at: string | null;
        selfie_url: string | null;
        check_out_selfie_url: string | null;
        status: string | null;
        is_geofence_valid: number | null;
        site_name: string | null;
      }>;
      for (const a of attendance) {
        const inMs = fromSql(a.check_in_at);
        if (a.check_in_at && inMs != null && inMs >= startMs && inMs < startMs + 24 * 60 * MIN) {
          items.push({
            at: toIso(a.check_in_at)!,
            type: "check_in",
            title: "Absen masuk",
            detail: [a.site_name, a.status === "terlambat" || a.status === "late" ? "Terlambat" : null, a.is_geofence_valid === 0 ? "di luar radius" : null]
              .filter(Boolean)
              .join(" · ") || null,
            photo: a.selfie_url,
            tone: a.status === "terlambat" || a.status === "late" || a.is_geofence_valid === 0 ? "warn" : "ok",
          });
        }
        if (a.check_out_at) {
          const outMs = fromSql(a.check_out_at);
          if (outMs != null && outMs >= startMs && outMs < startMs + 24 * 60 * MIN) {
            items.push({
              at: toIso(a.check_out_at)!,
              type: "check_out",
              title: "Absen keluar",
              detail: a.site_name,
              photo: a.check_out_selfie_url,
              tone: "info",
            });
          }
        }
      }

      const scans = db
        .prepare(
          `SELECT p.scanned_at, p.status, p.photo_url, p.photo_urls, p.notes, p.distance_m, c.code, c.name
             FROM patrol_logs p LEFT JOIN checkpoints c ON c.id = p.checkpoint_id
            WHERE p.user_id = ? AND p.scanned_at BETWEEN ? AND ? ORDER BY p.scanned_at`,
        )
        .all(userId, from, to) as Array<{
        scanned_at: string;
        status: string;
        photo_url: string | null;
        photo_urls: string | null;
        notes: string | null;
        distance_m: number | null;
        code: string | null;
        name: string | null;
      }>;
      for (const s of scans) {
        const statusLabel =
          s.status === "on_time" ? "Tepat waktu" : s.status === "late" ? "Terlambat" : s.status === "out_of_radius" ? "Di luar radius pos" : s.status;
        items.push({
          at: toIso(s.scanned_at)!,
          type: "patrol",
          title: `Scan pos ${s.code ?? ""}${s.name ? ` · ${s.name}` : ""}`.trim(),
          detail: [statusLabel, s.notes].filter(Boolean).join(" · ") || null,
          photo: s.photo_url,
          photos: bacaDaftarFoto(s.photo_urls, s.photo_url),
          tone: s.status === "on_time" ? "ok" : "warn",
        });
      }

      const incidents = db
        .prepare(
          `SELECT title, category, severity, photos_json, created_at FROM incidents
            WHERE reporter_id = ? AND created_at BETWEEN ? AND ? ORDER BY created_at`,
        )
        .all(userId, from, to) as Array<{ title: string; category: string | null; severity: string | null; photos_json: string | null; created_at: string }>;
      for (const i of incidents) {
        let photo: string | null = null;
        try {
          const list = JSON.parse(i.photos_json || "[]");
          if (Array.isArray(list) && list.length) photo = typeof list[0] === "string" ? list[0] : list[0]?.url ?? null;
        } catch {
          photo = null;
        }
        items.push({
          at: toIso(i.created_at)!,
          type: "incident",
          title: `Lapor insiden: ${i.title}`,
          detail: [i.category, i.severity ? `Tingkat ${i.severity}` : null].filter(Boolean).join(" · ") || null,
          photo,
          tone: i.severity === "high" || i.severity === "critical" ? "danger" : "warn",
        });
      }

      const sos = db
        .prepare(`SELECT created_at, status, note, ticket_no FROM sos_alerts WHERE user_id = ? AND created_at BETWEEN ? AND ?`)
        .all(userId, from, to) as Array<{ created_at: string; status: string; note: string | null; ticket_no: string | null }>;
      for (const s of sos) {
        items.push({
          at: toIso(s.created_at)!,
          type: "sos",
          title: `SOS darurat${s.ticket_no ? ` ${s.ticket_no}` : ""}`,
          detail: [s.status, s.note].filter(Boolean).join(" · ") || null,
          photo: null,
          tone: "danger",
        });
      }

      items.sort((a, b) => a.at.localeCompare(b.at));
      res.json({
        user: { id: user.id, name: user.full_name },
        day,
        timezoneOffset: offsetH,
        summary: {
          scans: scans.length,
          uniquePos: new Set(scans.map((s) => s.code)).size,
          incidents: incidents.length,
          sos: sos.length,
        },
        items,
      });
    },
  );

  // ------------------------------------------------------------------
  // Heatmap kunjungan checkpoint
  // ------------------------------------------------------------------
  app.get("/api/team/heatmap", requireAuth, requirePermission("monitoring.view"), (req: AuthenticatedRequest, res) => {
    const companyId = cakupanBaca(req);
    const days = Math.min(30, Math.max(1, Number(req.query.days) || 7));
    const siteList = db
      .prepare(
        `SELECT s.id, s.name, s.lat, s.lng, s.geofence_radius_m,
                (SELECT COUNT(*) FROM checkpoints c WHERE c.site_id = s.id AND c.is_active = 1) AS checkpoints
           FROM sites s WHERE s.company_id = COALESCE(?, s.company_id) AND s.is_active = 1 ORDER BY s.name`,
      )
      .all(companyId) as Array<{ id: number; name: string; lat: number | null; lng: number | null; geofence_radius_m: number | null; checkpoints: number }>;
    const requested = Number(req.query.siteId);
    const site =
      siteList.find((s) => s.id === requested) ?? siteList.find((s) => s.checkpoints > 0) ?? siteList[0];
    if (!site) return res.json({ sites: [], site: null, days, checkpoints: [], points: [] });

    const from = toSql(Date.now() - days * 24 * 60 * MIN);
    const checkpoints = db
      .prepare(
        `SELECT c.id, c.code, c.name,
                CASE WHEN c.lat = 0 AND c.lng = 0 THEN NULL ELSE c.lat END AS lat,
                CASE WHEN c.lat = 0 AND c.lng = 0 THEN NULL ELSE c.lng END AS lng, c.radius_m,
                COUNT(p.id) AS scans, MAX(p.scanned_at) AS last_scan
           FROM checkpoints c
           LEFT JOIN patrol_logs p ON p.checkpoint_id = c.id AND p.scanned_at >= ? AND p.status IN ${SCAN_STATUSES}
          WHERE c.site_id = ? AND c.is_active = 1
          GROUP BY c.id ORDER BY c.sequence_order, c.code`,
      )
      .all(from, site.id) as Array<{
      id: number;
      code: string;
      name: string;
      lat: number | null;
      lng: number | null;
      radius_m: number | null;
      scans: number;
      last_scan: string | null;
    }>;
    const points = db
      .prepare(
        `SELECT lat, lng FROM patrol_logs WHERE site_id = ? AND scanned_at >= ? AND lat IS NOT NULL AND lng IS NOT NULL AND NOT (lat = 0 AND lng = 0)
          ORDER BY id DESC LIMIT 1500`,
      )
      .all(site.id, from) as Array<{ lat: number; lng: number }>;

    res.json({
      sites: siteList.map((s) => ({ id: s.id, name: s.name })),
      site: {
        id: site.id,
        name: site.name,
        lat: hasCoord(site.lat, site.lng) ? site.lat : null,
        lng: hasCoord(site.lat, site.lng) ? site.lng : null,
        radius: site.geofence_radius_m,
      },
      days,
      checkpoints: checkpoints.map((c) => ({ ...c, last_scan: toIso(c.last_scan) })),
      points: points.map((p) => [Number(p.lat), Number(p.lng)]),
    });
  });
}

/** photo_urls (JSON array) → daftar; jatuh ke photo_url tunggal untuk data lama. */
function bacaDaftarFoto(json: string | null, satu: string | null): string[] {
  try {
    const list = JSON.parse(json || "[]");
    if (Array.isArray(list) && list.length) return list.filter((u): u is string => typeof u === "string");
  } catch {
    /* data lama */
  }
  return satu ? [satu] : [];
}
