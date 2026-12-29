/**
 * Ronde patroli terjadwal (Pola A/B/D + urutan checkpoint bergilir + perintah
 * patroli sekarang), penilaian kepatuhan, dan eskalasi.
 *
 * Alur:
 *  - Tiap site punya `patrol_plans` (pola, interval, batas waktu 45 menit, dst).
 *  - Ticker tiap menit membuat ronde dari roster shift site tersebut
 *    (atau 24 jam bila site belum punya roster), membagi petugas bergilir dari
 *    yang sudah absen masuk, menilai status dari `patrol_logs`, lalu
 *    mengirim pengingat & eskalasi ke Danru, Owner, dan Super Admin.
 *
 * Semua waktu ronde disimpan UTC dengan format "YYYY-MM-DD HH:MM:SS",
 * sama seperti patrol_logs.scanned_at.
 */
import type express from "express";
import type Database from "better-sqlite3";
import type { AuthenticatedRequest, AuthUser } from "./auth";

type Db = Database.Database;
type Handler = (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => unknown;

export interface PatrolRoundDeps {
  app: express.Express;
  db: Db;
  requireAuth: Handler;
  requirePermission: (...permissions: string[]) => Handler;
  resolveCompanyScope: (req: AuthenticatedRequest) => number;
  /** null = Semua PT (khusus akun lintas PT, hanya untuk membaca). */
  cakupanBaca: (req: AuthenticatedRequest) => number | null;
  logAudit: (
    companyId: number,
    actor: AuthUser | undefined,
    action: string,
    entityType: string,
    entityId: number | null,
    details: string,
  ) => void;
  broadcastToCompany: (companyId: number, event: string, payload: unknown) => void;
}

export type PatrolPattern = "fixed" | "random" | "night";
export type OrderMode = "alternate" | "forward" | "random";
export type AssignmentMode = "rotate" | "all";

interface PlanRow {
  id: number;
  company_id: number;
  site_id: number;
  pattern: PatrolPattern;
  interval_minutes: number;
  window_minutes: number;
  order_mode: OrderMode;
  assignment: AssignmentMode;
  is_active: number;
  updated_at: string;
  updated_by_name: string | null;
}

interface RoundRow {
  id: number;
  company_id: number;
  site_id: number;
  kind: "scheduled" | "command";
  local_day: string;
  shift_code: string;
  shift_label: string;
  round_no: number;
  round_total: number;
  planned_start: string;
  window_end: string;
  late_until: string;
  assignment: AssignmentMode;
  assigned_user_id: number | null;
  checkpoint_order: string;
  status: string;
  scanned_count: number;
  total_count: number;
  completed_at: string | null;
  reminded_at: string | null;
  escalated_at: string | null;
  note: string | null;
  created_by_name: string | null;
}

const MIN = 60_000;
const ESCALATION_ROLES = ["supervisor", "owner", "super_admin"] as const;
export const DEFAULT_PLAN = {
  pattern: "fixed" as PatrolPattern,
  interval_minutes: 120,
  window_minutes: 45,
  order_mode: "alternate" as OrderMode,
  assignment: "rotate" as AssignmentMode,
  is_active: 1,
};
const COMMAND_WINDOW_MINUTES = 30;
const REMINDER_AFTER_MINUTES = 20;
const ASSIGN_BEFORE_MINUTES = 15;

// ---------------------------------------------------------------------------
// Waktu
// ---------------------------------------------------------------------------
function tzOffsetHours(tz: string | null | undefined): number {
  const t = String(tz || "WIB").toUpperCase();
  if (t.includes("WITA")) return 8;
  if (t.includes("WIT")) return 9;
  return 7;
}

export function toSqlUtc(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19);
}

function fromSqlUtc(text: string): number {
  return Date.parse(`${text.replace(" ", "T")}Z`);
}

function sqlToIso(text: string | null): string | null {
  return text ? `${text.replace(" ", "T")}Z` : null;
}

function localDayIso(ms: number, offsetH: number): string {
  return new Date(ms + offsetH * 3600_000).toISOString().slice(0, 10);
}

function localToUtcMs(dayIso: string, hhmm: string, offsetH: number): number {
  const [y, m, d] = dayIso.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - offsetH * 3600_000;
}

function addDays(dayIso: string, days: number): string {
  const [y, m, d] = dayIso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function localHour(ms: number, offsetH: number): number {
  return new Date(ms + offsetH * 3600_000).getUTCHours();
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRandom(seed: number) {
  let s = seed || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Pembuatan jam ronde dari satu shift
// ---------------------------------------------------------------------------
export function roundStartsForShift(options: {
  startMs: number;
  endMs: number;
  plan: Pick<PlanRow, "pattern" | "interval_minutes" | "window_minutes">;
  offsetH: number;
  seed: string;
}): number[] {
  const { startMs, endMs, plan, offsetH, seed } = options;
  const interval = plan.interval_minutes * MIN;
  const window = plan.window_minutes * MIN;
  const starts: number[] = [];
  if (plan.pattern === "random") {
    const rand = seededRandom(hashSeed(seed));
    for (let blockStart = startMs; blockStart < endMs; blockStart += interval) {
      const latest = Math.min(blockStart + interval, endMs) - window;
      if (latest < blockStart) break;
      const slots = Math.floor((latest - blockStart) / (5 * MIN));
      starts.push(blockStart + Math.floor(rand() * (slots + 1)) * 5 * MIN);
    }
    return starts;
  }
  let t = startMs + Math.round(interval / 2);
  while (t + window <= endMs) {
    starts.push(t);
    const h = localHour(t, offsetH);
    const isNight = h >= 23 || h < 5;
    t += plan.pattern === "night" && isNight ? Math.min(interval, 60 * MIN) : interval;
  }
  return starts;
}

export function checkpointOrder(ids: number[], mode: OrderMode, roundNo: number, seed: string): number[] {
  if (mode === "forward") return ids;
  if (mode === "alternate") return roundNo % 2 === 1 ? ids : [...ids].reverse();
  const rand = seededRandom(hashSeed(seed));
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Modul utama
// ---------------------------------------------------------------------------
export function registerPatrolRounds(deps: PatrolRoundDeps) {
  const { app, db, requireAuth, requirePermission, resolveCompanyScope, cakupanBaca, logAudit, broadcastToCompany } = deps;

  db.exec(`
    CREATE TABLE IF NOT EXISTS patrol_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL UNIQUE,
      pattern TEXT NOT NULL DEFAULT 'fixed',
      interval_minutes INTEGER NOT NULL DEFAULT 120,
      window_minutes INTEGER NOT NULL DEFAULT 45,
      order_mode TEXT NOT NULL DEFAULT 'alternate',
      assignment TEXT NOT NULL DEFAULT 'rotate',
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_by_name TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS patrol_rounds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      site_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'scheduled',
      local_day TEXT NOT NULL,
      shift_code TEXT NOT NULL,
      shift_label TEXT NOT NULL,
      round_no INTEGER NOT NULL,
      round_total INTEGER NOT NULL,
      planned_start TEXT NOT NULL,
      window_end TEXT NOT NULL,
      late_until TEXT NOT NULL,
      assignment TEXT NOT NULL DEFAULT 'rotate',
      assigned_user_id INTEGER,
      checkpoint_order TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'scheduled',
      scanned_count INTEGER NOT NULL DEFAULT 0,
      total_count INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      reminded_at TEXT,
      escalated_at TEXT,
      note TEXT,
      created_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(site_id, kind, planned_start)
    );
    CREATE INDEX IF NOT EXISTS idx_patrol_rounds_site_start ON patrol_rounds(site_id, planned_start);
    CREATE TABLE IF NOT EXISTS patrol_round_days (
      site_id INTEGER NOT NULL,
      local_day TEXT NOT NULL,
      signature TEXT NOT NULL,
      PRIMARY KEY (site_id, local_day)
    );
    CREATE TABLE IF NOT EXISTS app_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link TEXT,
      ref_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      read_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_app_notifications_user ON app_notifications(user_id, read_at);
  `);

  // ---------------- Helper data ----------------
  const getSite = db.prepare(`SELECT id, company_id, name, timezone FROM sites WHERE id = ?`);
  const getPlan = db.prepare(`SELECT * FROM patrol_plans WHERE site_id = ?`);
  const activeCheckpoints = db.prepare(
    `SELECT id, code, name FROM checkpoints WHERE site_id = ? AND is_active = 1 ORDER BY sequence_order ASC, id ASC`,
  );

  function planFor(siteId: number, companyId: number): PlanRow {
    const row = getPlan.get(siteId) as PlanRow | undefined;
    return (
      row ?? {
        id: 0,
        company_id: companyId,
        site_id: siteId,
        ...DEFAULT_PLAN,
        updated_at: "default",
        updated_by_name: null,
      }
    );
  }

  /** Petugas yang sedang absen masuk (belum pulang) di site. */
  function onDutyUserIds(siteId: number, nowMs: number, offsetH: number): number[] {
    const today = localDayIso(nowMs, offsetH);
    const rows = db
      .prepare(
        `SELECT DISTINCT a.user_id, u.role FROM attendance_logs a JOIN users u ON u.id = a.user_id
         WHERE a.site_id = ? AND a.check_in_at IS NOT NULL AND a.check_out_at IS NULL
           AND a.attendance_date IN (?, ?) AND u.is_active = 1
         ORDER BY a.user_id`,
      )
      .all(siteId, today, addDays(today, -1)) as Array<{ user_id: number; role: string }>;
    const guards = rows.filter((r) => r.role === "guard").map((r) => r.user_id);
    return guards.length ? guards : rows.map((r) => r.user_id);
  }

  function rosteredUserIds(siteId: number, day: string, shiftCode: string): number[] {
    return (
      db
        .prepare(
          `SELECT sr.user_id FROM shift_rosters sr JOIN shifts sh ON sh.id = sr.shift_id
           WHERE sr.site_id = ? AND sr.roster_date = ? AND sh.code = ? ORDER BY sr.user_id`,
        )
        .all(siteId, day, shiftCode) as Array<{ user_id: number }>
    ).map((r) => r.user_id);
  }

  function notify(
    companyId: number,
    userIds: number[],
    kind: string,
    title: string,
    body: string,
    link: string,
    refId: number | null,
  ) {
    const unique = Array.from(new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (!unique.length) return;
    const insert = db.prepare(
      `INSERT INTO app_notifications (company_id, user_id, kind, title, body, link, ref_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const userId of unique) insert.run(companyId, userId, kind, title, body, link, refId);
    broadcastToCompany(companyId, "notification:new", { userIds: unique, kind, title, body, link, refId });
  }

  /** Danru site (atau semua Danru perusahaan bila site belum punya), Owner, Super Admin. */
  function escalationRecipients(companyId: number, siteId: number): number[] {
    const danruSite = db
      .prepare(
        `SELECT id FROM users WHERE company_id = ? AND role = 'supervisor' AND site_id = ? AND is_active = 1`,
      )
      .all(companyId, siteId) as Array<{ id: number }>;
    const danru = danruSite.length
      ? danruSite
      : (db
          .prepare(`SELECT id FROM users WHERE company_id = ? AND role = 'supervisor' AND is_active = 1`)
          .all(companyId) as Array<{ id: number }>);
    const owners = db
      .prepare(`SELECT id FROM users WHERE company_id = ? AND role = 'owner' AND is_active = 1`)
      .all(companyId) as Array<{ id: number }>;
    const supers = db
      .prepare(`SELECT id FROM users WHERE role = 'super_admin' AND is_active = 1`)
      .all() as Array<{ id: number }>;
    return [...danru, ...owners, ...supers].map((u) => u.id);
  }

  function danruOf(companyId: number, siteId: number): number[] {
    return escalationRecipients(companyId, siteId).filter((id) => {
      const row = db.prepare(`SELECT role FROM users WHERE id = ?`).get(id) as { role: string } | undefined;
      return row?.role === "supervisor";
    });
  }

  // ---------------- Pembuatan ronde ----------------
  interface ShiftInstance {
    code: string;
    label: string;
    startMs: number;
    endMs: number;
  }

  function shiftInstancesFor(siteId: number, day: string, offsetH: number, explicitPlan: boolean): ShiftInstance[] {
    const rows = db
      .prepare(
        `SELECT DISTINCT sh.code, sh.name, sh.start_time, sh.end_time FROM shift_rosters sr
         JOIN shifts sh ON sh.id = sr.shift_id WHERE sr.site_id = ? AND sr.roster_date = ?
         ORDER BY sh.start_time`,
      )
      .all(siteId, day) as Array<{ code: string; name: string; start_time: string; end_time: string }>;
    if (!rows.length) {
      // Site tanpa roster: patroli 24 jam hanya bila pola site sudah diatur
      // secara eksplisit (agar site kosong tidak memicu eskalasi palsu).
      if (!explicitPlan) return [];
      const startMs = localToUtcMs(day, "00:00", offsetH);
      return [{ code: "24J", label: "Harian 24 jam", startMs, endMs: startMs + 24 * 60 * MIN }];
    }
    return rows.map((r) => {
      const startMs = localToUtcMs(day, r.start_time, offsetH);
      let endMs = localToUtcMs(day, r.end_time, offsetH);
      if (endMs <= startMs) endMs += 24 * 60 * MIN;
      return { code: r.code, label: r.name, startMs, endMs };
    });
  }

  function daySignature(plan: PlanRow, siteId: number, day: string): string {
    const roster = db
      .prepare(
        `SELECT COUNT(*) AS c, COALESCE(MAX(id), 0) AS m, COALESCE(SUM(shift_id), 0) AS s FROM shift_rosters WHERE site_id = ? AND roster_date = ?`,
      )
      .get(siteId, day) as { c: number; m: number; s: number };
    const cps = db
      .prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(id * sequence_order), 0) AS s FROM checkpoints WHERE site_id = ? AND is_active = 1`)
      .get(siteId) as { c: number; s: number };
    return [
      plan.updated_at,
      plan.pattern,
      plan.interval_minutes,
      plan.window_minutes,
      plan.order_mode,
      plan.assignment,
      roster.c,
      roster.m,
      roster.s,
      cps.c,
      cps.s,
    ].join("|");
  }

  function materializeDay(site: { id: number; company_id: number; timezone: string }, plan: PlanRow, day: string, nowMs: number) {
    const signature = daySignature(plan, site.id, day);
    const known = db
      .prepare(`SELECT signature FROM patrol_round_days WHERE site_id = ? AND local_day = ?`)
      .get(site.id, day) as { signature: string } | undefined;
    if (known?.signature === signature) return;

    // Ronde yang belum dekat waktunya boleh dibuat ulang; yang sudah berjalan dipertahankan.
    const lockBefore = toSqlUtc(nowMs + ASSIGN_BEFORE_MINUTES * MIN);
    db.prepare(
      `DELETE FROM patrol_rounds WHERE site_id = ? AND local_day = ? AND kind = 'scheduled'
         AND status = 'scheduled' AND planned_start > ?`,
    ).run(site.id, day, lockBefore);

    const cpIds = (activeCheckpoints.all(site.id) as Array<{ id: number }>).map((c) => c.id);
    if (plan.is_active && cpIds.length) {
      const offsetH = tzOffsetHours(site.timezone);
      const insert = db.prepare(
        `INSERT OR IGNORE INTO patrol_rounds
          (company_id, site_id, kind, local_day, shift_code, shift_label, round_no, round_total,
           planned_start, window_end, late_until, assignment, checkpoint_order, total_count)
         VALUES (?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const existingStarts = (
        db
          .prepare(`SELECT planned_start FROM patrol_rounds WHERE site_id = ? AND kind = 'scheduled' AND local_day = ?`)
          .all(site.id, day) as Array<{ planned_start: string }>
      ).map((r) => fromSqlUtc(r.planned_start));
      for (const shift of shiftInstancesFor(site.id, day, offsetH, plan.id !== 0)) {
        const starts = roundStartsForShift({
          startMs: shift.startMs,
          endMs: shift.endMs,
          plan,
          offsetH,
          seed: `${site.id}|${day}|${shift.code}`,
        });
        starts.forEach((startMs, index) => {
          if (startMs <= nowMs + ASSIGN_BEFORE_MINUTES * MIN) return; // jangan ubah yang sudah dekat
          // Hindari ronde dobel bila dua shift tumpang tindih (mis. 8 jam & 12 jam).
          if (existingStarts.some((t) => Math.abs(t - startMs) < 30 * MIN)) return;
          existingStarts.push(startMs);
          const next = starts[index + 1] ?? shift.endMs + 60 * MIN;
          const windowEnd = startMs + plan.window_minutes * MIN;
          const lateUntil = Math.max(windowEnd, Math.min(windowEnd + 60 * MIN, next - 10 * MIN));
          const order = checkpointOrder(cpIds, plan.order_mode, index + 1, `${site.id}|${day}|${shift.code}|${index}`);
          insert.run(
            site.company_id,
            site.id,
            day,
            shift.code,
            shift.label,
            index + 1,
            starts.length,
            toSqlUtc(startMs),
            toSqlUtc(windowEnd),
            toSqlUtc(lateUntil),
            plan.assignment,
            JSON.stringify(order),
            order.length,
          );
        });
      }
    }
    db.prepare(
      `INSERT INTO patrol_round_days (site_id, local_day, signature) VALUES (?, ?, ?)
       ON CONFLICT(site_id, local_day) DO UPDATE SET signature = excluded.signature`,
    ).run(site.id, day, signature);
  }

  // ---------------- Penilaian status ----------------
  // Scan QR yang sah dihitung sebagai pos selesai. Scan "out_of_radius"
  // (QR cocok tapi GPS melenceng, mis. di dalam gedung) tetap dihitung agar
  // progres ronde tidak macet; statusnya tetap tercatat di log patroli.
  function scansFor(round: RoundRow) {
    const from = toSqlUtc(fromSqlUtc(round.planned_start) - 10 * MIN);
    return db
      .prepare(
        `SELECT checkpoint_id, MIN(scanned_at) AS first_at FROM patrol_logs
         WHERE site_id = ? AND status IN ('on_time','late','out_of_radius') AND scanned_at BETWEEN ? AND ?
         GROUP BY checkpoint_id`,
      )
      .all(round.site_id, from, round.late_until) as Array<{ checkpoint_id: number; first_at: string }>;
  }

  function evaluate(round: RoundRow, nowMs: number): Partial<RoundRow> {
    const order = JSON.parse(round.checkpoint_order || "[]") as number[];
    const total = order.length;
    const startMs = fromSqlUtc(round.planned_start);
    if (nowMs < startMs) return { status: "scheduled" };
    if (!total) return { status: "no_checkpoint", total_count: 0 };
    const scans = scansFor(round).filter((s) => order.includes(s.checkpoint_id));
    const inWindow = scans.filter((s) => s.first_at <= round.window_end);
    const lastAt = scans.reduce((m, s) => (s.first_at > m ? s.first_at : m), "");
    const windowEndMs = fromSqlUtc(round.window_end);
    let status: string;
    if (inWindow.length >= total) status = "done";
    else if (nowMs <= windowEndMs) status = inWindow.length ? "in_progress" : "active";
    else if (scans.length >= total) status = "late";
    else if (scans.length) status = "partial";
    else status = "missed";
    return {
      status,
      scanned_count: scans.length,
      total_count: total,
      completed_at: status === "done" || status === "late" ? lastAt : null,
    };
  }

  function assignIfNeeded(round: RoundRow, site: { id: number; timezone: string }, nowMs: number) {
    if (round.assigned_user_id || round.assignment !== "rotate" || round.kind !== "scheduled") return;
    if (nowMs < fromSqlUtc(round.planned_start) - ASSIGN_BEFORE_MINUTES * MIN) return;
    const offsetH = tzOffsetHours(site.timezone);
    const onDuty = onDutyUserIds(site.id, nowMs, offsetH);
    const rostered = round.shift_code === "24J" ? [] : rosteredUserIds(site.id, round.local_day, round.shift_code);
    let candidates = rostered.filter((id) => onDuty.includes(id));
    if (!candidates.length) candidates = onDuty;
    if (!candidates.length) candidates = rostered;
    if (!candidates.length) return;
    const dayIndex = Math.round(Date.parse(round.local_day) / (24 * 60 * MIN));
    const pick = candidates[(round.round_no - 1 + dayIndex) % candidates.length];
    db.prepare(`UPDATE patrol_rounds SET assigned_user_id = ? WHERE id = ?`).run(pick, round.id);
    round.assigned_user_id = pick;
  }

  function responsibleUsers(round: RoundRow, site: { id: number; timezone: string }, nowMs: number): number[] {
    if (round.assigned_user_id) return [round.assigned_user_id];
    return onDutyUserIds(site.id, nowMs, tzOffsetHours(site.timezone));
  }

  function localTime(sqlUtc: string, offsetH: number): string {
    return new Date(fromSqlUtc(sqlUtc) + offsetH * 3600_000).toISOString().slice(11, 16);
  }

  function roundTitle(round: RoundRow) {
    return round.kind === "command" ? "Perintah patroli" : `Ronde ${round.round_no}/${round.round_total}`;
  }

  // ---------------- Ticker ----------------
  function tick() {
    const nowMs = Date.now();
    const sites = db.prepare(`SELECT id, company_id, name, timezone FROM sites WHERE is_active = 1`).all() as Array<{
      id: number;
      company_id: number;
      name: string;
      timezone: string;
    }>;
    for (const site of sites) {
      const plan = planFor(site.id, site.company_id);
      const offsetH = tzOffsetHours(site.timezone);
      const today = localDayIso(nowMs, offsetH);
      db.transaction(() => {
        for (const day of [addDays(today, -1), today, addDays(today, 1)]) materializeDay(site, plan, day, nowMs);
      })();

      const open = db
        .prepare(
          `SELECT * FROM patrol_rounds WHERE site_id = ? AND planned_start <= ? AND late_until >= ?
             AND status NOT IN ('done','late')`,
        )
        .all(site.id, toSqlUtc(nowMs + ASSIGN_BEFORE_MINUTES * MIN), toSqlUtc(nowMs - 2 * MIN)) as RoundRow[];
      // Ronde yang sudah melewati late_until tapi status belum final.
      const closing = db
        .prepare(
          `SELECT * FROM patrol_rounds WHERE site_id = ? AND late_until < ? AND status IN ('scheduled','active','in_progress')`,
        )
        .all(site.id, toSqlUtc(nowMs)) as RoundRow[];

      for (const round of [...open, ...closing]) {
        assignIfNeeded(round, site, nowMs);
        const next = evaluate(round, nowMs);
        const changed =
          next.status !== round.status ||
          (next.scanned_count ?? round.scanned_count) !== round.scanned_count;
        if (changed) {
          db.prepare(
            `UPDATE patrol_rounds SET status = ?, scanned_count = ?, total_count = ?, completed_at = ? WHERE id = ?`,
          ).run(
            next.status ?? round.status,
            next.scanned_count ?? round.scanned_count,
            next.total_count ?? round.total_count,
            next.completed_at ?? round.completed_at,
            round.id,
          );
          broadcastToCompany(site.company_id, "patrol:round", { id: round.id, siteId: site.id, status: next.status });
        }
        const status = next.status ?? round.status;
        const startMs = fromSqlUtc(round.planned_start);
        const time = localTime(round.planned_start, offsetH);

        // Pengingat T+20 menit bila belum ada scan sama sekali.
        if (
          !round.reminded_at &&
          status === "active" &&
          nowMs >= startMs + REMINDER_AFTER_MINUTES * MIN
        ) {
          db.prepare(`UPDATE patrol_rounds SET reminded_at = datetime('now') WHERE id = ?`).run(round.id);
          const deadline = localTime(round.window_end, offsetH);
          notify(
            site.company_id,
            responsibleUsers(round, site, nowMs),
            "patrol_reminder",
            `${roundTitle(round)} belum dimulai`,
            `Patroli ${time} di ${site.name} belum ada scan. Batas waktu ${deadline}.`,
            "/dashboard/patrols",
            round.id,
          );
          notify(
            site.company_id,
            danruOf(site.company_id, site.id),
            "patrol_reminder",
            `${roundTitle(round)} ${site.name} belum dimulai`,
            `Ronde ${time} belum ada scan checkpoint setelah ${REMINDER_AFTER_MINUTES} menit.`,
            "/dashboard/patrol-control",
            round.id,
          );
        }

        // Eskalasi saat batas waktu lewat: terlewat / tidak lengkap.
        if (!round.escalated_at && (status === "missed" || status === "partial")) {
          db.prepare(`UPDATE patrol_rounds SET escalated_at = datetime('now') WHERE id = ?`).run(round.id);
          const who = round.assigned_user_id
            ? (db.prepare(`SELECT full_name FROM users WHERE id = ?`).get(round.assigned_user_id) as { full_name: string } | undefined)
                ?.full_name
            : null;
          const label = status === "missed" ? "TERLEWAT" : "TIDAK LENGKAP";
          notify(
            site.company_id,
            escalationRecipients(site.company_id, site.id),
            "patrol_escalation",
            `${roundTitle(round)} ${label} · ${site.name}`,
            `Ronde ${time} (${round.shift_label})${who ? ` oleh ${who}` : ""}: ${
              status === "missed" ? "tidak ada scan" : `${next.scanned_count}/${next.total_count} checkpoint`
            } sampai batas waktu.`,
            "/dashboard/patrol-control",
            round.id,
          );
        }
      }
    }
  }

  function safeTick() {
    try {
      tick();
    } catch (error) {
      console.error("[patrol-rounds] tick gagal:", error);
    }
  }
  setTimeout(safeTick, 5_000);
  setInterval(safeTick, 60_000).unref?.();

  // ---------------- Serialisasi ----------------
  function serialize(round: RoundRow) {
    const order = JSON.parse(round.checkpoint_order || "[]") as number[];
    const cps = order.length
      ? (db
          .prepare(`SELECT id, code, name FROM checkpoints WHERE id IN (${order.map(() => "?").join(",")})`)
          .all(...order) as Array<{ id: number; code: string; name: string }>)
      : [];
    // Hitung langsung dari patrol_logs agar progres "x/y pos" langsung naik
    // setelah scan, tanpa menunggu ticker (60 detik) memperbarui kolom.
    const scanned = new Set(
      scansFor(round)
        .map((s) => s.checkpoint_id)
        .filter((id) => order.includes(id)),
    );
    const assigned = round.assigned_user_id
      ? (db.prepare(`SELECT full_name FROM users WHERE id = ?`).get(round.assigned_user_id) as { full_name: string } | undefined)
      : undefined;
    return {
      id: round.id,
      siteId: round.site_id,
      kind: round.kind,
      localDay: round.local_day,
      shiftCode: round.shift_code,
      shiftLabel: round.shift_label,
      roundNo: round.round_no,
      roundTotal: round.round_total,
      plannedStart: sqlToIso(round.planned_start),
      windowEnd: sqlToIso(round.window_end),
      lateUntil: sqlToIso(round.late_until),
      assignment: round.assignment,
      assignedUserId: round.assigned_user_id,
      assignedName: assigned?.full_name ?? null,
      status: round.status,
      scannedCount: scanned.size,
      totalCount: round.total_count,
      completedAt: sqlToIso(round.completed_at),
      note: round.note,
      createdByName: round.created_by_name,
      checkpoints: order
        .map((id) => cps.find((c) => c.id === id))
        .filter(Boolean)
        .map((c) => ({ id: c!.id, code: c!.code, name: c!.name, scanned: scanned.has(c!.id) })),
    };
  }

  function canControl(user: AuthUser | undefined) {
    return Boolean(user && ["super_admin", "owner", "company_admin", "supervisor"].includes(user.role));
  }

  function siteInScope(req: AuthenticatedRequest, siteId: number) {
    const companyId = resolveCompanyScope(req);
    const site = getSite.get(siteId) as { id: number; company_id: number; name: string; timezone: string } | undefined;
    if (!site) return null;
    if (req.user!.role !== "super_admin" && site.company_id !== companyId) return null;
    return site;
  }

  // ---------------- API: pola per site ----------------
  app.get("/api/patrol-plans", requireAuth, (req: AuthenticatedRequest, res) => {
    if (!canControl(req.user)) return res.status(403).json({ error: "Hanya Danru, Owner, atau Admin." });
    // Semua PT (companyId null): seluruh site aktif, nama PT ikut dikirim.
    const companyId = cakupanBaca(req);
    const sites = db
      .prepare(
        `SELECT s.id, s.name, s.timezone, s.company_id, c.name AS company_name
           FROM sites s LEFT JOIN companies c ON c.id = s.company_id
          WHERE s.company_id = COALESCE(?, s.company_id) AND s.is_active = 1
          ORDER BY c.name, s.name`,
      )
      .all(companyId) as Array<{ id: number; name: string; timezone: string; company_id: number; company_name: string | null }>;
    res.json({
      plans: sites.map((s) => {
        const plan = planFor(s.id, s.company_id);
        return {
          siteId: s.id,
          siteName: companyId === null && s.company_name ? `${s.name} · ${s.company_name}` : s.name,
          pattern: plan.pattern,
          intervalMinutes: plan.interval_minutes,
          windowMinutes: plan.window_minutes,
          orderMode: plan.order_mode,
          assignment: plan.assignment,
          isActive: Boolean(plan.is_active),
          isDefault: plan.id === 0,
          updatedAt: plan.id ? sqlToIso(plan.updated_at) : null,
          updatedByName: plan.updated_by_name,
          checkpointCount: (activeCheckpoints.all(s.id) as unknown[]).length,
        };
      }),
    });
  });

  app.put(
    "/api/patrol-plans/:siteId",
    requireAuth,
    requirePermission("patrols.manage"),
    (req: AuthenticatedRequest, res) => {
      const site = siteInScope(req, Number(req.params.siteId));
      if (!site) return res.status(404).json({ error: "Site tidak ditemukan." });
      const body = req.body || {};
      const pattern = ["fixed", "random", "night"].includes(body.pattern) ? body.pattern : null;
      const orderMode = ["alternate", "forward", "random"].includes(body.orderMode) ? body.orderMode : null;
      const assignment = ["rotate", "all"].includes(body.assignment) ? body.assignment : null;
      const interval = Number(body.intervalMinutes);
      const window = Number(body.windowMinutes);
      if (!pattern || !orderMode || !assignment) return res.status(400).json({ error: "Pilihan pola tidak valid." });
      if (![60, 90, 120, 180, 240].includes(interval)) return res.status(400).json({ error: "Interval harus 1, 1,5, 2, 3, atau 4 jam." });
      if (!(window >= 15 && window <= 90 && window < interval)) {
        return res.status(400).json({ error: "Batas waktu 15–90 menit dan lebih pendek dari interval." });
      }
      db.prepare(
        `INSERT INTO patrol_plans (company_id, site_id, pattern, interval_minutes, window_minutes, order_mode, assignment, is_active, updated_by_name, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(site_id) DO UPDATE SET pattern = excluded.pattern, interval_minutes = excluded.interval_minutes,
           window_minutes = excluded.window_minutes, order_mode = excluded.order_mode, assignment = excluded.assignment,
           is_active = excluded.is_active, updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at`,
      ).run(
        site.company_id,
        site.id,
        pattern,
        interval,
        window,
        orderMode,
        assignment,
        body.isActive === false ? 0 : 1,
        req.user!.full_name,
      );
      logAudit(
        site.company_id,
        req.user,
        "PATROL_PLAN_UPDATED",
        "site",
        site.id,
        `Pola patroli ${site.name}: ${pattern}, tiap ${interval} menit, batas ${window} menit, urutan ${orderMode}, petugas ${assignment}${
          body.isActive === false ? " (nonaktif)" : ""
        }.`,
      );
      safeTick();
      broadcastToCompany(site.company_id, "patrol:plan", { siteId: site.id });
      res.json({ ok: true });
    },
  );

  // ---------------- API: ronde ----------------
  /** Ronde satu site pada satu hari lokal site + kepatuhan 7 hari terakhir. */
  function rondeSite(site: { id: number; name: string; timezone: string }, tanggal: unknown) {
    const offsetH = tzOffsetHours(site.timezone);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(tanggal || ""))
      ? String(tanggal)
      : localDayIso(Date.now(), offsetH);
    const dayStart = toSqlUtc(localToUtcMs(day, "00:00", offsetH));
    const dayEnd = toSqlUtc(localToUtcMs(day, "00:00", offsetH) + 24 * 60 * MIN);
    const rounds = db
      .prepare(
        `SELECT * FROM patrol_rounds WHERE site_id = ? AND planned_start >= ? AND planned_start < ? ORDER BY planned_start`,
      )
      .all(site.id, dayStart, dayEnd) as RoundRow[];

    // Kepatuhan 7 hari terakhir (hanya ronde yang sudah lewat batas waktu).
    const weekStart = toSqlUtc(localToUtcMs(addDays(day, -6), "00:00", offsetH));
    const history = db
      .prepare(
        `SELECT local_day, status, COUNT(*) AS c FROM patrol_rounds
         WHERE site_id = ? AND planned_start >= ? AND planned_start < ? AND window_end < ?
         GROUP BY local_day, status`,
      )
      .all(site.id, weekStart, dayEnd, toSqlUtc(Date.now())) as Array<{ local_day: string; status: string; c: number }>;
    const days = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6)).map((d) => {
      const rows = history.filter((h) => h.local_day === d);
      const total = rows.filter((r) => r.status !== "no_checkpoint").reduce((s, r) => s + r.c, 0);
      const done = rows.filter((r) => r.status === "done").reduce((s, r) => s + r.c, 0);
      const late = rows.filter((r) => r.status === "late").reduce((s, r) => s + r.c, 0);
      return { day: d, total, done, late, pct: total ? Math.round(((done + late * 0.5) / total) * 100) : null };
    });
    return { day, rounds: rounds.map((r) => ({ ...serialize(r), siteId: site.id, siteName: site.name })), history: days };
  }

  // ---------------- API: ronde ----------------
  app.get("/api/patrol-rounds", requireAuth, (req: AuthenticatedRequest, res) => {
    if (!canControl(req.user)) return res.status(403).json({ error: "Hanya Danru, Owner, atau Admin." });
    /*
      Tanpa siteId (atau siteId=semua): gabungan SEMUA site aktif di PT
      terpilih — atau semua PT (companyId=semua) untuk Super Admin/Pemantau —
      sama seperti saringan "Semua site / Semua PT" di halaman lain.
    */
    const semuaSite = !req.query.siteId || req.query.siteId === "semua";
    if (semuaSite) {
      const companyId = cakupanBaca(req);
      const sites = db
        .prepare(
          `SELECT s.id, s.name, s.timezone, c.name AS company_name FROM sites s LEFT JOIN companies c ON c.id = s.company_id
            WHERE s.company_id = COALESCE(?, s.company_id) AND s.is_active = 1 ORDER BY c.name, s.name`,
        )
        .all(companyId) as Array<{ id: number; name: string; timezone: string; company_name: string | null }>;
      const hasil = sites.map((s) =>
        rondeSite({ ...s, name: companyId === null && s.company_name ? `${s.name} · ${s.company_name}` : s.name }, req.query.date),
      );
      const day = hasil[0]?.day ?? localDayIso(Date.now(), 7);
      const rounds = hasil
        .flatMap((h) => h.rounds)
        .sort((x, y) => Date.parse(String(x.plannedStart)) - Date.parse(String(y.plannedStart)));
      const history = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6)).map((d, i) => {
        const total = hasil.reduce((n, h) => n + (h.history[i]?.total ?? 0), 0);
        const done = hasil.reduce((n, h) => n + (h.history[i]?.done ?? 0), 0);
        const late = hasil.reduce((n, h) => n + (h.history[i]?.late ?? 0), 0);
        return { day: d, total, done, late, pct: total ? Math.round(((done + late * 0.5) / total) * 100) : null };
      });
      return res.json({ site: null, siteCount: sites.length, day, rounds, history });
    }
    const site = siteInScope(req, Number(req.query.siteId));
    if (!site) return res.status(404).json({ error: "Site tidak ditemukan." });
    const hasil = rondeSite(site, req.query.date);
    res.json({ site: { id: site.id, name: site.name, timezone: site.timezone }, ...hasil });
  });

  /** Ronde milik petugas yang sedang login (untuk alarm & notifikasi HP). */
  app.get(
    "/api/patrol-rounds/mine",
    requireAuth,
    requirePermission("patrols.self"),
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const nowMs = Date.now();
      const sessions = db
        .prepare(
          `SELECT DISTINCT a.site_id, s.timezone FROM attendance_logs a JOIN sites s ON s.id = a.site_id
           WHERE a.user_id = ? AND a.check_in_at IS NOT NULL AND a.check_out_at IS NULL
             AND a.attendance_date >= date('now', '-2 days')`,
        )
        .all(user.id) as Array<{ site_id: number; timezone: string }>;
      const rosterSites = db
        .prepare(`SELECT DISTINCT site_id FROM shift_rosters WHERE user_id = ? AND roster_date BETWEEN date('now','-1 day') AND date('now','+1 day')`)
        .all(user.id) as Array<{ site_id: number }>;
      const onDutySites = new Set(sessions.map((s) => s.site_id));
      const siteIds = Array.from(new Set([...onDutySites, ...rosterSites.map((r) => r.site_id)]));
      if (!siteIds.length) return res.json({ onDuty: false, rounds: [] });

      const from = toSqlUtc(nowMs - 3 * 60 * MIN);
      const to = toSqlUtc(nowMs + 14 * 60 * MIN);
      const rows = db
        .prepare(
          `SELECT * FROM patrol_rounds WHERE site_id IN (${siteIds.map(() => "?").join(",")})
             AND late_until >= ? AND planned_start <= ? ORDER BY planned_start`,
        )
        .all(...siteIds, from, to) as RoundRow[];
      const mine = rows.filter((r) => {
        if (r.assigned_user_id) return r.assigned_user_id === user.id;
        // Pola "semua ikut" / perintah: semua yang sedang jaga di site itu.
        if (onDutySites.has(r.site_id)) return true;
        // Belum dibagi (lebih dari 15 menit lagi): tampilkan bila saya terjadwal di shift tsb.
        return r.status === "scheduled" && rosteredUserIds(r.site_id, r.local_day, r.shift_code).includes(user.id);
      });
      res.json({ onDuty: onDutySites.size > 0, rounds: mine.map(serialize) });
    },
  );

  /** Perintah Patroli Sekarang (Owner / Super Admin / Admin / Danru). */
  app.post("/api/patrol-rounds/command", requireAuth, (req: AuthenticatedRequest, res) => {
    if (!canControl(req.user)) return res.status(403).json({ error: "Hanya Danru, Owner, atau Admin." });
    const site = siteInScope(req, Number(req.body?.siteId));
    if (!site) return res.status(404).json({ error: "Site tidak ditemukan." });
    const nowMs = Date.now();
    const offsetH = tzOffsetHours(site.timezone);
    const recent = db
      .prepare(`SELECT id FROM patrol_rounds WHERE site_id = ? AND kind = 'command' AND window_end > ?`)
      .get(site.id, toSqlUtc(nowMs));
    if (recent) return res.status(409).json({ error: "Masih ada perintah patroli yang berjalan di site ini." });
    const cpIds = (activeCheckpoints.all(site.id) as Array<{ id: number }>).map((c) => c.id);
    if (!cpIds.length) return res.status(400).json({ error: "Site ini belum punya checkpoint aktif." });
    const onDuty = onDutyUserIds(site.id, nowMs, offsetH);
    const startMs = Math.floor(nowMs / 1000) * 1000;
    const windowEnd = startMs + COMMAND_WINDOW_MINUTES * MIN;
    const note = String(req.body?.note || "").trim().slice(0, 200) || null;
    const result = db
      .prepare(
        `INSERT INTO patrol_rounds
          (company_id, site_id, kind, local_day, shift_code, shift_label, round_no, round_total,
           planned_start, window_end, late_until, assignment, checkpoint_order, total_count, status, note, created_by_name)
         VALUES (?, ?, 'command', ?, 'CMD', 'Perintah patroli', 1, 1, ?, ?, ?, 'all', ?, ?, 'active', ?, ?)`,
      )
      .run(
        site.company_id,
        site.id,
        localDayIso(nowMs, offsetH),
        toSqlUtc(startMs),
        toSqlUtc(windowEnd),
        toSqlUtc(windowEnd + COMMAND_WINDOW_MINUTES * MIN),
        JSON.stringify(cpIds),
        cpIds.length,
        note,
        req.user!.full_name,
      );
    const id = Number(result.lastInsertRowid);
    notify(
      site.company_id,
      onDuty,
      "patrol_command",
      `Perintah Patroli Sekarang · ${site.name}`,
      `${req.user!.full_name}: lakukan patroli seluruh checkpoint dalam ${COMMAND_WINDOW_MINUTES} menit.${note ? ` Catatan: ${note}` : ""}`,
      "/dashboard/patrols",
      id,
    );
    broadcastToCompany(site.company_id, "patrol:command", { id, siteId: site.id, userIds: onDuty });
    logAudit(site.company_id, req.user, "PATROL_COMMAND", "site", site.id, `Perintah patroli sekarang di ${site.name} untuk ${onDuty.length} petugas.`);
    res.status(201).json({ id, notified: onDuty.length });
  });

  // ---------------- API: notifikasi ----------------
  app.get("/api/notifications", requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT id, kind, title, body, link, ref_id, created_at, read_at FROM app_notifications
         WHERE user_id = ? ORDER BY id DESC LIMIT 50`,
      )
      .all(req.user!.id) as Array<{
      id: number;
      kind: string;
      title: string;
      body: string;
      link: string | null;
      ref_id: number | null;
      created_at: string;
      read_at: string | null;
    }>;
    res.json({
      unread: rows.filter((r) => !r.read_at).length,
      notifications: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        body: r.body,
        link: r.link,
        refId: r.ref_id,
        createdAt: sqlToIso(r.created_at),
        read: Boolean(r.read_at),
      })),
    });
  });

  app.post("/api/notifications/read", requireAuth, (req: AuthenticatedRequest, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => Number.isInteger(n)) : [];
    if (ids.length) {
      db.prepare(
        `UPDATE app_notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL AND id IN (${ids
          .map(() => "?")
          .join(",")})`,
      ).run(req.user!.id, ...ids);
    } else {
      db.prepare(`UPDATE app_notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`).run(req.user!.id);
    }
    res.json({ ok: true });
  });

  return { tick: safeTick };
}
