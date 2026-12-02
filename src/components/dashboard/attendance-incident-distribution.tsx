import React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import DistributionDonut from "./distribution-donut";
import {
  defaultDistributionRange,
  useAttendanceDistribution,
  useIncidentDistribution,
  type DistributionFilters,
  type IncidentGroupBy,
} from "@/hooks/use-distribution";
import { useAuth } from "@/lib/auth-context";

/*
 * Section "Distribusi Status Absensi & Insiden" — dua donut chart berdampingan:
 *   Kiri : Distribusi Status Absensi (6 status)
 *   Kanan: Distribusi Insiden, toggle "Per Status" / "Per Keparahan"
 *
 * Filter global dashboard dibaca dari:
 *   - site   → context auth (selectedSiteId) + override ?site_id= di URL
 *   - periode→ URL search params ?from=&to= (default 30 hari terakhir)
 *   - petugas→ URL search params ?user_id=
 * Semua masuk ke queryKey TanStack Query lewat hooks use-distribution.
 *
 * Radix/Tabs sengaja tidak dipakai (project tanpa Radix) — toggle dibuat dari
 * tombol biasa dengan aria-pressed agar tetap aksesibel.
 */

function readDateParam(value: string | null, fallback: string): string {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return fallback;
}

export default function AttendanceIncidentDistribution() {
  const { selectedSiteId } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [groupBy, setGroupBy] = React.useState<IncidentGroupBy>("status");

  const filters: DistributionFilters = React.useMemo(() => {
    const range = defaultDistributionRange();
    const siteParam = Number(searchParams.get("site_id"));
    const userParam = Number(searchParams.get("user_id"));
    return {
      from: readDateParam(searchParams.get("from"), range.from),
      to: readDateParam(searchParams.get("to"), range.to),
      siteId: Number.isInteger(siteParam) && siteParam > 0 ? siteParam : selectedSiteId,
      userId: Number.isInteger(userParam) && userParam > 0 ? userParam : null,
    };
  }, [searchParams, selectedSiteId]);

  const attendanceQuery = useAttendanceDistribution(filters);
  const incidentQuery = useIncidentDistribution(filters, groupBy);

  const baseParams = React.useMemo(() => {
    const params = new URLSearchParams();
    params.set("from", filters.from);
    params.set("to", filters.to);
    if (filters.siteId) params.set("site_id", String(filters.siteId));
    if (filters.userId) params.set("user_id", String(filters.userId));
    return params;
  }, [filters]);

  // Navigasi ke daftar terfilter (modul Absensi / Insiden)
  const goToAttendance = (key: string) => {
    const params = new URLSearchParams(baseParams);
    params.set("status", key);
    navigate(`/dashboard/attendance?${params.toString()}`);
  };

  const goToIncidents = (key: string) => {
    const params = new URLSearchParams(baseParams);
    params.set(groupBy === "severity" ? "severity" : "status", key);
    navigate(`/dashboard/incidents?${params.toString()}`);
  };

  const toggleOptions: Array<{ value: IncidentGroupBy; label: string }> = [
    { value: "status", label: "Per Status" },
    { value: "severity", label: "Per Keparahan" },
  ];

  return (
    <section aria-labelledby="distribution-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="distribution-heading"
            className="font-display text-base font-semibold text-[var(--lp-ink)]"
          >
            Distribusi Status Absensi &amp; Insiden
          </h2>
          <p className="text-sm text-[var(--lp-ink-soft)]">
            Periode {filters.from} s/d {filters.to}
            {filters.siteId ? ` · Site #${filters.siteId}` : " · Semua site"}
          </p>
        </div>

        {/* Toggle kelompok data insiden (tanpa Radix) */}
        <div
          role="group"
          aria-label="Kelompokkan distribusi insiden"
          className="inline-flex overflow-hidden rounded-lg border border-[var(--lp-line)]"
        >
          {toggleOptions.map((option) => {
            const isActive = groupBy === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => setGroupBy(option.value)}
                className={
                  "px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--lp-navy)] " +
                  (isActive
                    ? "bg-[var(--lp-navy-hover)] text-[var(--lp-surface)]"
                    : "bg-[var(--lp-surface)] text-[var(--lp-ink-soft)] hover:bg-[var(--lp-line-soft)]")
                }
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <DistributionDonut
          title="Distribusi Status Absensi"
          description="Kehadiran, keterlambatan, dan ketidakhadiran petugas"
          items={attendanceQuery.data?.items ?? []}
          totalLabel="Total Catatan"
          isLoading={attendanceQuery.isLoading}
          onSliceClick={goToAttendance}
        />

        <DistributionDonut
          title={
            groupBy === "severity"
              ? "Distribusi Insiden per Keparahan"
              : "Distribusi Insiden per Status"
          }
          description={
            groupBy === "severity"
              ? "Tingkat keparahan kejadian pada periode terpilih"
              : "Tahap penanganan kejadian pada periode terpilih"
          }
          items={incidentQuery.data?.items ?? []}
          totalLabel="Total Insiden"
          isLoading={incidentQuery.isLoading}
          onSliceClick={goToIncidents}
        />
      </div>
    </section>
  );
}
