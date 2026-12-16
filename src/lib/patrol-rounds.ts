import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./api";
import { useAuth } from "./auth-context";
import { IS_NATIVE_APP } from "./platform";
import { useWs } from "./ws-context";
import { localeAktif, t, type KunciTeks } from "./bahasa";

export type RoundStatus =
  | "scheduled"
  | "active"
  | "in_progress"
  | "done"
  | "late"
  | "partial"
  | "missed"
  | "no_checkpoint";

export interface PatrolRound {
  id: number;
  siteId: number;
  kind: "scheduled" | "command";
  localDay: string;
  shiftCode: string;
  shiftLabel: string;
  roundNo: number;
  roundTotal: number;
  plannedStart: string;
  windowEnd: string;
  lateUntil: string;
  assignment: "rotate" | "all";
  assignedUserId: number | null;
  assignedName: string | null;
  status: RoundStatus;
  scannedCount: number;
  totalCount: number;
  completedAt: string | null;
  note: string | null;
  createdByName: string | null;
  checkpoints: Array<{ id: number; code: string; name: string; scanned: boolean }>;
}

export interface AppNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  refId: number | null;
  createdAt: string;
  read: boolean;
}

export const ROUND_STATUS_LABEL: Record<RoundStatus, string> = {
  scheduled: "Terjadwal",
  active: "Waktunya patroli",
  in_progress: "Sedang berjalan",
  done: "Tepat waktu",
  late: "Terlambat",
  partial: "Tidak lengkap",
  missed: "Terlewat",
  no_checkpoint: "Tanpa checkpoint",
};

/** Label status ronde untuk tampilan (ROUND_STATUS_LABEL tetap Indonesia untuk dokumen resmi). */
export function labelStatusRonde(status: RoundStatus): string {
  return t(`umum.ronde.${status}` as KunciTeks);
}

export function roundTitle(round: Pick<PatrolRound, "kind" | "roundNo" | "roundTotal">) {
  return round.kind === "command"
    ? t("umum.ronde.perintah")
    : t("umum.ronde.judul", { no: round.roundNo, total: round.roundTotal });
}

export function hhmm(iso: string | null) {
  if (!iso) return "–";
  return new Date(iso).toLocaleTimeString(localeAktif(), {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  });
}

/** Ronde yang sedang wajib dikerjakan (sudah mulai, belum lewat batas, belum selesai). */
export function currentRound(rounds: PatrolRound[], now = Date.now()) {
  return rounds.find(
    (r) =>
      ["active", "in_progress"].includes(r.status) &&
      Date.parse(r.plannedStart) <= now &&
      now <= Date.parse(r.windowEnd),
  );
}

export function nextRound(rounds: PatrolRound[], now = Date.now()) {
  return rounds.find((r) => Date.parse(r.plannedStart) > now);
}

/** Ronde milik petugas login. Dipakai alarm, Beranda, dan halaman patroli. */
export function useMyPatrolRounds() {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const { lastEvent } = useWs();
  const enabled = Boolean(user && can("patrols.self"));

  // Perubahan ronde/perintah baru dari server: segarkan segera.
  useEffect(() => {
    if (!enabled || !lastEvent) return;
    if (lastEvent.event.startsWith("patrol:")) {
      void qc.invalidateQueries({ queryKey: ["patrol-rounds-mine"] });
    }
  }, [enabled, lastEvent, qc]);

  return useQuery({
    queryKey: ["patrol-rounds-mine", user?.id],
    queryFn: () => apiFetch<{ onDuty: boolean; rounds: PatrolRound[] }>("/api/patrol-rounds/mine"),
    enabled,
    refetchInterval: 30_000,
  });
}

// ---------------------------------------------------------------------------
// Notifikasi lokal Android (tetap berbunyi walau aplikasi ditutup)
// ---------------------------------------------------------------------------
const CHANNEL_ID = "cakra-patroli";
let channelReady: Promise<void> | null = null;

async function localNotifications() {
  if (!IS_NATIVE_APP) return null;
  try {
    const mod = await import("@capacitor/local-notifications");
    return mod.LocalNotifications;
  } catch {
    return null;
  }
}

async function ensureChannel() {
  const LN = await localNotifications();
  if (!LN) return null;
  if (!channelReady) {
    channelReady = (async () => {
      const perm = await LN.checkPermissions();
      if (perm.display !== "granted") await LN.requestPermissions();
      await LN.createChannel({
        id: CHANNEL_ID,
        name: "Pengingat Patroli",
        description: "Pengingat ronde patroli & perintah patroli",
        importance: 5,
        visibility: 1,
        vibration: true,
        lights: true,
      }).catch(() => undefined);
    })().catch(() => undefined);
  }
  await channelReady;
  return LN;
}

/** ID notifikasi deterministik per ronde agar bisa diganti/dibatalkan. */
const notifId = (roundId: number, slot: 1 | 2) => 700_000_000 + roundId * 10 + slot;
const isPatrolNotif = (id: number) => id >= 700_000_000 && id < 800_000_000;

export async function syncPatrolNotifications(rounds: PatrolRound[] | null) {
  const LN = await ensureChannel();
  if (!LN) return;
  const now = Date.now();
  const wanted: Array<{ id: number; title: string; body: string; at: Date }> = [];
  for (const r of rounds ?? []) {
    const start = Date.parse(r.plannedStart);
    if (r.status === "done" || r.status === "late") continue;
    const deadline = hhmm(r.windowEnd);
    const places = r.checkpoints.map((c) => c.code).join(" → ");
    if (start - 10 * 60_000 > now) {
      wanted.push({
        id: notifId(r.id, 1),
        title: t("umum.ronde.10menit", { judul: roundTitle(r) }),
        body: t("umum.ronde.body10", { mulai: hhmm(r.plannedStart), batas: deadline, urutan: places }),
        at: new Date(start - 10 * 60_000),
      });
    }
    if (start > now) {
      wanted.push({
        id: notifId(r.id, 2),
        title: t("umum.ronde.waktunya", { judul: roundTitle(r) }),
        body: t("umum.ronde.bodyMulai", { batas: deadline, urutan: places }),
        at: new Date(start),
      });
    }
  }
  const pending = await LN.getPending().catch(() => ({ notifications: [] as Array<{ id: number }> }));
  const wantedIds = new Set(wanted.map((w) => w.id));
  const stale = pending.notifications.filter((n) => isPatrolNotif(Number(n.id)) && !wantedIds.has(Number(n.id)));
  if (stale.length) await LN.cancel({ notifications: stale.map((n) => ({ id: Number(n.id) })) }).catch(() => undefined);
  if (!wanted.length) return;
  await LN.schedule({
    notifications: wanted.map((w) => ({
      id: w.id,
      title: w.title,
      body: w.body,
      channelId: CHANNEL_ID,
      schedule: { at: w.at, allowWhileIdle: true },
      extra: { link: "/dashboard/patrols" },
    })),
  }).catch(() => undefined);
}

/** Tampilkan notifikasi Android sekarang juga (eskalasi / perintah). */
export async function showNowNotification(id: number, title: string, body: string, link: string | null) {
  const LN = await ensureChannel();
  if (!LN) return;
  await LN.schedule({
    notifications: [
      {
        id: 800_000_000 + (id % 100_000_000),
        title,
        body,
        channelId: CHANNEL_ID,
        schedule: { at: new Date(Date.now() + 500), allowWhileIdle: true },
        extra: { link },
      },
    ],
  }).catch(() => undefined);
}

/** Ketuk notifikasi Android → buka halaman terkait. */
export function usePatrolNotificationTap(navigate: (to: string) => void) {
  const navRef = useRef(navigate);
  navRef.current = navigate;
  useEffect(() => {
    let remove: (() => void) | null = null;
    void localNotifications().then(async (LN) => {
      if (!LN) return;
      const handle = await LN.addListener("localNotificationActionPerformed", (event) => {
        const link = (event.notification.extra as { link?: string } | undefined)?.link;
        if (link) navRef.current(link);
      });
      remove = () => void handle.remove();
    });
    return () => remove?.();
  }, []);
}

// ---------------------------------------------------------------------------
// Notifikasi aplikasi (pengingat, eskalasi, perintah)
// ---------------------------------------------------------------------------
export function useAppNotifications() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { lastEvent } = useWs();

  useEffect(() => {
    if (!user || !lastEvent || lastEvent.event !== "notification:new") return;
    const ids = (lastEvent.payload as { userIds?: number[] } | null)?.userIds ?? [];
    if (ids.includes(user.id)) void qc.invalidateQueries({ queryKey: ["app-notifications"] });
  }, [user, lastEvent, qc]);

  return useQuery({
    queryKey: ["app-notifications", user?.id],
    queryFn: () => apiFetch<{ unread: number; notifications: AppNotification[] }>("/api/notifications"),
    enabled: Boolean(user),
    refetchInterval: 30_000,
  });
}

export async function markNotificationsRead(ids?: number[]) {
  await apiFetch("/api/notifications/read", {
    method: "POST",
    body: JSON.stringify({ ids: ids ?? [] }),
  });
}
