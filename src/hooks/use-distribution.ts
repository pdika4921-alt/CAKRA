import { keepPreviousData, useQuery } from "@tanstack/react-query";

import type { DistributionItem } from "@/components/dashboard/distribution-donut";
import { apiFetch } from "@/lib/api";

/*
 * Hook fetch untuk dua donut chart section "Distribusi Status Absensi & Insiden".
 *
 * - queryKey memuat SEMUA filter (periode, site, petugas, group_by) agar cache
 *   terpisah per kombinasi filter.
 * - staleTime 60 detik meniru cache Redis 60 detik di sisi server.
 * - placeholderData: keepPreviousData mencegah chart berkedip saat filter berubah
 *   (data lama tetap tampil sampai data baru tiba).
 * - Mapping respons API → DistributionItem[] (termasuk warna token) dilakukan
 *   HANYA DI SINI (fungsi toDistributionItems), komponen cukup merender.
 */

export type DistributionFilters = {
  /** YYYY-MM-DD */
  from: string;
  /** YYYY-MM-DD */
  to: string;
  siteId: number | null;
  userId: number | null;
};

export type IncidentGroupBy = "status" | "severity";

type RawDistributionItem = { key: string; label: string; value: number };
type RawDistributionResponse = {
  data: { total: number; items: RawDistributionItem[] };
};

/* ------------------------------------------------------------------ */
/* Peta warna: kunci API (Inggris/kode data) → token warna di index.css */
/* ------------------------------------------------------------------ */

const FALLBACK_COLOR = "hsl(var(--muted-foreground))";

/** 6 status absensi (dicek tetap di server: hadir, terlambat, izin, sakit, alpa, lembur) */
export const ATTENDANCE_COLORS: Record<string, string> = {
  hadir: "hsl(var(--chart-hadir))",
  terlambat: "hsl(var(--chart-terlambat))",
  izin: "hsl(var(--chart-izin))",
  sakit: "hsl(var(--chart-sakit))",
  alpa: "hsl(var(--chart-alpa))",
  lembur: "hsl(var(--chart-lembur))",
};

/** Status insiden: dilaporkan, diproses, selesai_ditutup (selesai + ditutup digabung) */
export const INCIDENT_STATUS_COLORS: Record<string, string> = {
  dilaporkan: "hsl(var(--chart-dilaporkan))",
  diproses: "hsl(var(--chart-diproses))",
  selesai_ditutup: "hsl(var(--chart-selesai))",
};

/** Tingkat keparahan insiden: low, medium, high, critical */
export const INCIDENT_SEVERITY_COLORS: Record<string, string> = {
  low: "hsl(var(--chart-severity-low))",
  medium: "hsl(var(--chart-severity-medium))",
  high: "hsl(var(--chart-severity-high))",
  critical: "hsl(var(--chart-severity-critical))",
};

/** Satu-satunya tempat mapping respons API → item siap render. */
function toDistributionItems(
  raw: RawDistributionItem[],
  colors: Record<string, string>,
): DistributionItem[] {
  return raw.map((item) => ({
    key: item.key,
    label: item.label,
    value: Number(item.value) || 0,
    color: colors[item.key] ?? FALLBACK_COLOR,
  }));
}

/* ------------------------------------------------------------------ */
/* Helper filter                                                       */
/* ------------------------------------------------------------------ */

function toDateInputValue(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Periode default: 30 hari terakhir (termasuk hari ini). */
export function defaultDistributionRange(): { from: string; to: string } {
  const today = new Date();
  const from = new Date(today);
  from.setDate(today.getDate() - 29);
  return { from: toDateInputValue(from), to: toDateInputValue(today) };
}

function buildQuery(filters: DistributionFilters, extra?: Record<string, string>): string {
  const params = new URLSearchParams();
  params.set("from", filters.from);
  params.set("to", filters.to);
  if (filters.siteId) params.set("site_id", String(filters.siteId));
  if (filters.userId) params.set("user_id", String(filters.userId));
  for (const [key, value] of Object.entries(extra ?? {})) {
    params.set(key, value);
  }
  return params.toString();
}

const INCIDENT_COLORS_BY_GROUP: Record<IncidentGroupBy, Record<string, string>> = {
  status: INCIDENT_STATUS_COLORS,
  severity: INCIDENT_SEVERITY_COLORS,
};

const SHARED_QUERY_OPTIONS = {
  staleTime: 60_000,
  placeholderData: keepPreviousData,
} as const;

/* ------------------------------------------------------------------ */
/* Hooks                                                               */
/* ------------------------------------------------------------------ */

export function useAttendanceDistribution(filters: DistributionFilters) {
  return useQuery({
    queryKey: ["distribution", "attendance", filters],
    queryFn: async () => {
      const res = await apiFetch<RawDistributionResponse>(
        `/api/dashboard/attendance-distribution?${buildQuery(filters)}`,
      );
      return {
        total: res.data.total,
        items: toDistributionItems(res.data.items, ATTENDANCE_COLORS),
      };
    },
    ...SHARED_QUERY_OPTIONS,
  });
}

export function useIncidentDistribution(
  filters: DistributionFilters,
  groupBy: IncidentGroupBy,
) {
  return useQuery({
    queryKey: ["distribution", "incident", filters, groupBy],
    queryFn: async () => {
      const res = await apiFetch<RawDistributionResponse>(
        `/api/dashboard/incident-distribution?${buildQuery(filters, { group_by: groupBy })}`,
      );
      return {
        total: res.data.total,
        items: toDistributionItems(res.data.items, INCIDENT_COLORS_BY_GROUP[groupBy]),
      };
    },
    ...SHARED_QUERY_OPTIONS,
  });
}
