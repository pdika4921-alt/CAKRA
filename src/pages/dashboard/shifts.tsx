import React, { useState } from "react";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { ShiftPatternPlanner, type BulkResult } from "@/components/shifts/shift-pattern-planner";
import { jakartaDateIso } from "@/lib/format";
import { addDaysIso, mondayOf } from "@/lib/shift-patterns";
import { HARI_SINGKAT, hariKe, labelPeriodeSingkat } from "@/lib/tanggal-id";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, CalendarRange, Check, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import {
  AndroidActions,
  type AndroidActionItem,
} from "@/components/dashboard/android-controls";
import {
  AndroidCompactCard,
  AndroidCompactItem,
  AndroidCompactList,
  AndroidPageHeader,
  androidLabel,
} from "@/components/dashboard/android-compact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";

/** Status tukar shift dari server (nilai mentah tetap dipakai untuk logika). */
const LABEL_STATUS_TUKAR: Record<string, KunciTeks> = {
  pending: "shift.statusMenunggu",
  approved: "shift.statusDisetujui",
  rejected: "shift.statusDitolak",
};

/** Rentang minggu untuk bahasa selain Indonesia ("30 Nov – 6 Dec 2026"). */
function labelMingguIntl(mulai: string, selesai: string, locale: string) {
  const tgl = (iso: string, opsi: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...opsi, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  return `${tgl(mulai, { day: "numeric", month: "short" })} – ${tgl(selesai, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })}`;
}

interface ShiftsResponse {
  shifts: Array<{
    id: number;
    code: string;
    name: string;
    start_time: string;
    end_time: string;
    max_hours: number;
  }>;
  rosters: Array<{
    id: number;
    user_id: number;
    full_name: string;
    shift_code: string;
    shift_name: string;
    start_time: string;
    end_time: string;
    site_name: string;
    roster_date: string;
  }>;
  swaps: Array<{
    id: number;
    requester_name: string;
    target_name: string;
    roster_date: string;
    shift_name: string;
    reason: string;
    status: string;
    approved_by_name?: string;
  }>;
  personnel: Array<{
    id: number;
    full_name: string;
    role: string;
    site_id: number;
  }>;
}

export default function ShiftsPage() {
  const { t, locale } = useBahasa();
  const { user, sites, selectedCompanyId, selectedSiteId, can } = useAuth();
  const labelStatusTukar = (status: string) => {
    const kunci = LABEL_STATUS_TUKAR[status];
    return kunci ? t(kunci) : androidLabel(status);
  };
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [rosterOpen, setRosterOpen] = useState(false);
  const [siteId, setSiteId] = useState("1");
  const [userId, setUserId] = useState("");
  const [shiftId, setShiftId] = useState("1");
  const [rosterDate, setRosterDate] = useState("2026-11-27");
  const [rosterErr, setRosterErr] = useState<string | null>(null);

  const [swapOpen, setSwapOpen] = useState(false);
  const [swapRosterId, setSwapRosterId] = useState("");
  const [swapTargetUserId, setSwapTargetUserId] = useState("");
  const [swapReason, setSwapReason] = useState("");
  const [selectedDate, setSelectedDate] = useState(() => jakartaDateIso());
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [plannerResult, setPlannerResult] = useState<string | null>(null);

  const handlePlannerApplied = (r: BulkResult) => {
    setPlannerOpen(false);
    setPlannerResult(
      t("shift.jadwalTersimpan", { baru: r.created, diubah: r.updated, dihapus: r.removed }) +
        (r.skipped ? t("shift.tersimpanDilewati", { jumlah: r.skipped }) : "") +
        (r.locked ? t("shift.tersimpanDikunci", { jumlah: r.locked }) : "") +
        ".",
    );
    qc.invalidateQueries({ queryKey: ["shifts"] });
  };

  const { data } = useQuery({
    queryKey: ["shifts", selectedCompanyId],
    queryFn: () =>
      apiFetch<ShiftsResponse>(`/api/shifts?companyId=${selectedCompanyId || ""}`),
  });

  const addRosterMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/shifts/rosters", {
        method: "POST",
        body: JSON.stringify({
          siteId: Number(siteId),
          userId: Number(userId || data?.personnel[0]?.id),
          shiftId: Number(shiftId),
          rosterDate,
        }),
      }),
    onSuccess: () => {
      setRosterErr(null);
      setRosterOpen(false);
      qc.invalidateQueries({ queryKey: ["shifts"] });
    },
    onError: (err) => setRosterErr(err instanceof Error ? err.message : t("shift.konflikJadwal")),
  });

  const createSwapMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/shifts/swaps", {
        method: "POST",
        body: JSON.stringify({
          rosterId: Number(swapRosterId || data?.rosters[0]?.id),
          targetUserId: Number(swapTargetUserId || data?.personnel[0]?.id),
          reason: swapReason,
        }),
      }),
    onSuccess: () => {
      setSwapOpen(false);
      setSwapReason("");
      qc.invalidateQueries({ queryKey: ["shifts"] });
    },
  });

  const approveSwapMutation = useMutation({
    mutationFn: (vars: { id: number; status: "approved" | "rejected" }) =>
      apiFetch(`/api/shifts/swaps/${vars.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: vars.status }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["shifts"] }),
  });

  const canManage = Boolean(user && can("shifts.manage"));

  const androidHeaderActions: AndroidActionItem[] =
    can("shifts.swap")
      ? [
          ...(canManage
            ? [
                {
                  id: "add-roster",
                  label: t("shift.rosterPlus"),
                  ariaLabel: t("shift.tambahRosterAria"),
                  icon: <Plus className="h-4 w-4" />,
                  tone: "primary" as const,
                  onClick: () => setRosterOpen(true),
                },
              ]
            : []),
          {
            id: "request-swap",
            label: t("shift.tukar"),
            ariaLabel: t("shift.tukarShift"),
            icon: <ArrowLeftRight className="h-4 w-4" />,
            tone: "secondary",
            onClick: () => setSwapOpen(true),
          },
        ]
      : [];

  if (IS_ANDROID_BUILD) {
    const rosters = data?.rosters || [];
    const swaps = data?.swaps || [];
    const shifts = data?.shifts || [];
    // Modul 5: nama hari dari tanggal-id.ts, bukan salinan array di berkas ini.
    const weekStart = mondayOf(selectedDate);
    const week = Array.from({ length: 7 }, (_, i) => {
      const iso = addDaysIso(weekStart, i);
      const name =
        locale === "id-ID"
          ? HARI_SINGKAT[hariKe(iso)]
          : new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
              new Date(`${iso}T00:00:00Z`),
            );
      return { iso, name, num: Number(iso.slice(8)) };
    });
    const dayRosters = rosters.filter((r) => r.roster_date === selectedDate);
    const shiftClass = (code: string) => {
      const c = (code || "").toUpperCase();
      if (c.includes("PAGI") || c === "P12") return "amber";
      if (c.includes("SIANG")) return "blue";
      if (c.includes("MALAM") || c === "M12") return "indigo";
      return "emerald";
    };
    const pendingSwaps = swaps.filter((s) => s.status === "pending");

    return (
      <div className="lp-shift-shell">
        <AndroidTopBar
          title={t("shift.judulAndroid")}
          subtitle={t("shift.subAndroid")}
          backLabel={t("shift.kembaliBeranda")}
          onBack={() => navigate(MENU_HOME_PATH)}
        />

        {canManage ? (
          <button type="button" className="lp-shift-pattern-cta" onClick={() => setPlannerOpen(true)}>
            <span className="lp-shift-pattern-cta-icon" aria-hidden="true">
              <CalendarRange />
            </span>
            <span>
              <strong>{t("shift.buatJadwalBerpola")}</strong>
              <small>{t("shift.ctaBerpolaSub")}</small>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        ) : null}

        {plannerResult ? (
          <p className="lp-shift-result" role="status">
            <Check aria-hidden="true" /> {plannerResult}
          </p>
        ) : null}

        <div className="lp-shift-actions">
          {canManage ? (
            <button type="button" className="lp-shift-btn-outline" onClick={() => setRosterOpen(true)}>
              <Plus aria-hidden="true" /> {t("shift.rosterSatuan")}
            </button>
          ) : <span />}
          {can("shifts.swap") ? (
            <button type="button" className="lp-shift-btn-outline" onClick={() => setSwapOpen(true)}>
              <ArrowLeftRight aria-hidden="true" /> {t("shift.tukarShiftJudul")}
            </button>
          ) : null}
        </div>

        <div className="lp-shift-weeknav">
          <button type="button" aria-label={t("shift.mingguSebelumnya")} onClick={() => setSelectedDate(addDaysIso(selectedDate, -7))}>
            <ChevronLeft aria-hidden="true" />
          </button>
          {/*
            Modul 5: label minggu memakai labelPeriodeSingkat supaya minggu yang
            melintasi dua bulan tertulis benar ("30 Nov – 6 Des 2026"). Bentuk
            lama "30–6 · November 2026" menyebut bulan yang salah untuk enam
            dari tujuh harinya.
          */}
          <span>
            {locale === "id-ID"
              ? labelPeriodeSingkat(week[0].iso, week[6].iso)
              : labelMingguIntl(week[0].iso, week[6].iso, locale)}
          </span>
          <button type="button" aria-label={t("shift.mingguBerikutnya")} onClick={() => setSelectedDate(addDaysIso(selectedDate, 7))}>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>

        <div className="lp-shift-calendar">
          {week.map((d) => (
            <button
              key={d.iso}
              type="button"
              className={"lp-shift-day" + (selectedDate === d.iso ? " is-active" : "")}
              onClick={() => setSelectedDate(d.iso)}
            >
              <span className="lp-shift-day-name">{d.name}</span>
              <span className="lp-shift-day-num">{d.num}</span>
            </button>
          ))}
        </div>

        <div className="lp-shift-legend">
          {shifts.map((sh) => (
            <div key={sh.id} className={"lp-shift-legend-pill is-" + shiftClass(sh.code)}>
              <span>{sh.code} · {sh.start_time}–{sh.end_time}</span>
            </div>
          ))}
        </div>

        <div className="lp-shift-roster">
          <p className="lp-shift-section-title">{t("shift.rosterAktif", { tanggal: selectedDate })}</p>
          {dayRosters.length ? (
            <div className="lp-shift-list">
              {dayRosters.map((r) => (
                <div key={r.id} className="lp-shift-roster-card">
                  <div className="lp-shift-roster-info">
                    <span className="lp-shift-roster-name">{r.full_name}</span>
                    <span className="lp-shift-roster-meta">{r.site_name}</span>
                  </div>
                  <span className={"lp-shift-badge is-" + shiftClass(r.shift_code)}>{r.shift_name}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="lp-shift-empty">
              <p>{t("shift.belumAdaRosterTanggal")}</p>
              {canManage ? <button type="button" className="lp-shift-btn-outline" onClick={() => setRosterOpen(true)}>{t("shift.tambahRosterTanggal")}</button> : null}
            </div>
          )}
        </div>

        <div className="lp-shift-swap">
          <p className="lp-shift-section-title">{t("shift.pengajuanTukarDanru")}</p>
          {pendingSwaps.length ? (
            <div className="lp-shift-list">
              {pendingSwaps.map((sw) => (
                <div key={sw.id} className="lp-shift-swap-card">
                  <span className="lp-shift-swap-badge">{t("shift.menungguDanru")}</span>
                  <p className="lp-shift-swap-title">{sw.requester_name} → {sw.target_name}</p>
                  <p className="lp-shift-roster-meta">{sw.roster_date} · {sw.shift_name}</p>
                  {sw.reason ? <p className="lp-shift-roster-meta">{sw.reason}</p> : null}
                  {canManage ? (
                    <div className="lp-shift-swap-actions">
                      <button type="button" className="lp-shift-btn-emerald" onClick={() => approveSwapMutation.mutate({ id: sw.id, status: "approved" })}><Check aria-hidden="true" /> {t("shift.setujui")}</button>
                      <button type="button" className="lp-shift-btn-ghost" onClick={() => approveSwapMutation.mutate({ id: sw.id, status: "rejected" })}><X aria-hidden="true" /> {t("shift.tolak")}</button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="lp-shift-empty"><p>{t("shift.belumAdaAntrean")}</p></div>
          )}
        </div>

        <Dialog open={rosterOpen} onOpenChange={setRosterOpen} title={t("shift.buatRoster")} description={t("shift.cegahGanda")}>
          <div className="space-y-3 text-sm">
            {rosterErr ? <div className="rounded-lg border border-[var(--lp-alert)] bg-[var(--lp-surface)] p-2.5 text-[var(--lp-alert-ink)]">{rosterErr}</div> : null}
            <div><label className="mb-1 block font-medium">{t("shift.site")}</label><Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>{sites.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}</Select></div>
            <div><label className="mb-1 block font-medium">{t("shift.personel")}</label><Select value={userId || data?.personnel[0]?.id || ""} onChange={(e) => setUserId(e.target.value)}>{data?.personnel.map((p) => (<option key={p.id} value={p.id}>{p.full_name}</option>))}</Select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="mb-1 block font-medium">{t("shift.shiftLabel")}</label><Select value={shiftId} onChange={(e) => setShiftId(e.target.value)}>{shifts.map((sh) => (<option key={sh.id} value={sh.id}>{sh.name} ({sh.start_time})</option>))}</Select></div>
              <div><label className="mb-1 block font-medium">{t("shift.tanggal")}</label><Input type="date" value={rosterDate} onChange={(e) => setRosterDate(e.target.value)} /></div>
            </div>
            <div className="flex justify-end gap-2 pt-2"><Button variant="outline" size="sm" onClick={() => setRosterOpen(false)}>{t("shift.batal")}</Button><Button size="sm" onClick={() => addRosterMutation.mutate()}>{t("shift.simpan")}</Button></div>
          </div>
        </Dialog>

        <Dialog open={swapOpen} onOpenChange={setSwapOpen} title={t("shift.tukarShiftJudul")}>
          <div className="space-y-3 text-sm">
            <div><label className="mb-1 block font-medium">{t("shift.jadwal")}</label><Select value={swapRosterId || rosters[0]?.id || ""} onChange={(e) => setSwapRosterId(e.target.value)}>{rosters.map((r) => (<option key={r.id} value={r.id}>{r.roster_date} · {r.full_name} ({r.shift_name})</option>))}</Select></div>
            <div><label className="mb-1 block font-medium">{t("shift.pengganti")}</label><Select value={swapTargetUserId || data?.personnel[0]?.id || ""} onChange={(e) => setSwapTargetUserId(e.target.value)}>{data?.personnel.map((p) => (<option key={p.id} value={p.id}>{p.full_name}</option>))}</Select></div>
            <div><label className="mb-1 block font-medium">{t("shift.alasan")}</label><Input placeholder={t("shift.alasanPh")} value={swapReason} onChange={(e) => setSwapReason(e.target.value)} /></div>
            <div className="flex justify-end gap-2 pt-2"><Button variant="outline" size="sm" onClick={() => setSwapOpen(false)}>{t("shift.batal")}</Button><Button size="sm" onClick={() => createSwapMutation.mutate()} disabled={!swapReason.trim()}>{t("shift.ajukan")}</Button></div>
          </div>
        </Dialog>

        <ShiftPatternPlanner
          open={plannerOpen}
          onClose={() => setPlannerOpen(false)}
          sites={sites}
          personnel={data?.personnel ?? []}
          existingRosters={rosters}
          defaultSiteId={selectedSiteId ?? null}
          onApplied={handlePlannerApplied}
        />

        <p className="lp-tactical-footer">Cakra Guard™</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {IS_ANDROID_BUILD ? (
        <AndroidPageHeader
          title={t("shift.shiftLabel")}
          description={t("shift.rosterTukarDesk")}
          actions={<AndroidActions actions={androidHeaderActions} />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">
              {t("shift.judulWeb")}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              {t("shift.subWeb")}
            </p>
          </div>

          {can("shifts.swap") && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setSwapOpen(true)}>
                <ArrowLeftRight className="h-4 w-4" />
                <span>{t("shift.ajukanTukarShift")}</span>
              </Button>
              {canManage && (
                <Button size="sm" variant="outline" onClick={() => setRosterOpen(true)}>
                  <Plus className="h-4 w-4" />
                  <span>{t("shift.tambahRosterJudul")}</span>
                </Button>
              )}
              {canManage && (
                <Button size="sm" onClick={() => setPlannerOpen(true)}>
                  <CalendarRange className="h-4 w-4" />
                  <span>{t("shift.buatJadwalBerpola")}</span>
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        <AndroidCompactCard title={t("shift.masterShift")} description={t("shift.jamDurasi")}>
          {data?.shifts.length ? (
            <div className="flex flex-wrap gap-1" role="list" aria-label={t("shift.daftarMasterShift")}>
              {data.shifts.map((sh) => (
                <span
                  key={sh.id}
                  role="listitem"
                  className="rounded-full border border-[var(--lp-line)] bg-[var(--lp-paper)] px-2 py-1 text-[11px] font-medium text-[var(--lp-ink)]"
                >
                  {sh.code} · {sh.start_time}–{sh.end_time}
                </span>
              ))}
            </div>
          ) : (
            <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("shift.belumAdaMaster")}</p>
          )}
        </AndroidCompactCard>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {data?.shifts.map((sh) => (
            <Card key={sh.id}>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-semibold text-[var(--lp-safe-ink)]">
                    {sh.code}
                  </span>
                  <span className="font-mono text-sm text-[var(--lp-ink-soft)]">{t("shift.maksJam", { jam: sh.max_hours })}</span>
                </div>
                <CardTitle className="text-base">{sh.name}</CardTitle>
                <CardDescription className="font-mono tabular-nums">
                  {sh.start_time} — {sh.end_time}
                </CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        data?.rosters.length ? (
          <AndroidCompactCard
            title={t("shift.rosterRegu")}
            description={t("shift.jadwalPerSite")}
          >
          {data?.rosters.length ? (
            <AndroidCompactList label={t("shift.daftarRosterRegu")}>
              {data.rosters.map((r) => (
                <AndroidCompactItem
                  key={r.id}
                  title={r.full_name}
                  meta={`${r.roster_date} · ${r.site_name}`}
                  summary={
                    <span className="tabular-nums">
                      {r.start_time} — {r.end_time}
                    </span>
                  }
                  status={
                    <StatusText tone={r.shift_code === "MALAM" ? "amber" : "emerald"}>
                      {r.shift_name}
                    </StatusText>
                  }
                >
                  <p>{t("shift.kode", { kode: r.shift_code })}</p>
                </AndroidCompactItem>
              ))}
            </AndroidCompactList>
          ) : (
            <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("shift.belumAdaRoster")}</p>
          )}
          </AndroidCompactCard>
        ) : null
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t("shift.rosterPenugasan")}</CardTitle>
            <CardDescription>{t("shift.rosterPenugasanSub")}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                <tr>
                  <th className="py-2 pr-4 font-medium">{t("shift.tanggal")}</th>
                  <th className="py-2 pr-4 font-medium">{t("shift.personel")}</th>
                  <th className="py-2 pr-4 font-medium">{t("shift.site")}</th>
                  <th className="py-2 pr-4 font-medium">{t("shift.shiftLabel")}</th>
                  <th className="py-2 font-medium text-right">{t("shift.jamTugas")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lp-line)]">
                {data?.rosters.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 pr-4 font-mono tabular-nums">{r.roster_date}</td>
                    <td className="py-2.5 pr-4 font-medium">{r.full_name}</td>
                    <td className="py-2.5 pr-4 text-[var(--lp-ink-soft)]">{r.site_name}</td>
                    <td className="py-2.5 pr-4">
                      <StatusText tone={r.shift_code === "MALAM" ? "amber" : "emerald"}>
                        {r.shift_name}
                      </StatusText>
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {r.start_time} - {r.end_time}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {IS_ANDROID_BUILD ? (
        <AndroidCompactCard
          title={t("shift.tukarShift")}
          description={t("shift.persetujuanDanru")}
        >
          {data?.swaps.length ? (
            <AndroidCompactList label={t("shift.antreanTukar")}>
              {data.swaps.map((sw) => {
                const tone = (
                  sw.status === "approved"
                    ? "emerald"
                    : sw.status === "rejected"
                      ? "red"
                      : "amber"
                ) as "emerald" | "red" | "amber";
                return (
                  <AndroidCompactItem
                    key={sw.id}
                    title={`${sw.requester_name} → ${sw.target_name}`}
                    meta={`${sw.roster_date} · ${sw.shift_name}`}
                    summary={sw.reason}
                    status={<StatusText tone={tone}>{labelStatusTukar(sw.status)}</StatusText>}
                  >
                    {sw.approved_by_name ? <p>{t("shift.oleh", { nama: sw.approved_by_name })}</p> : null}
                    {sw.status === "pending" && canManage ? (
                      <AndroidActions
                        actions={[
                          {
                            id: `approve-${sw.id}`,
                            label: t("shift.setujui"),
                            icon: <Check className="h-4 w-4" />,
                            tone: "primary",
                            onClick: () =>
                              approveSwapMutation.mutate({ id: sw.id, status: "approved" }),
                          },
                          {
                            id: `reject-${sw.id}`,
                            label: t("shift.tolak"),
                            icon: <X className="h-4 w-4" />,
                            tone: "secondary",
                            onClick: () =>
                              approveSwapMutation.mutate({ id: sw.id, status: "rejected" }),
                          },
                        ]}
                      />
                    ) : null}
                  </AndroidCompactItem>
                );
              })}
            </AndroidCompactList>
          ) : (
            <div className="space-y-2">
              <p className="py-2 text-sm text-[var(--lp-ink-soft)]">
                {t("shift.belumAdaAntreanGuard")}
              </p>
              <AndroidActions
                actions={[
                  {
                    id: "request-swap-empty",
                    label: t("shift.ajukanTukar"),
                    ariaLabel: t("shift.ajukanTukarAria"),
                    icon: <ArrowLeftRight className="h-4 w-4" />,
                    tone: "secondary",
                    onClick: () => setSwapOpen(true),
                  },
                ]}
              />
            </div>
          )}
        </AndroidCompactCard>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t("shift.antreanTukarJudul")}</CardTitle>
            <CardDescription>{t("shift.persetujuanDanruSupervisor")}</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-[var(--lp-line)]">
            {data?.swaps.map((sw) => (
              <div
                key={sw.id}
                className="flex flex-wrap items-center justify-between gap-4 py-3 text-sm"
              >
                <div>
                  <p className="font-semibold">
                    {sw.requester_name} → {sw.target_name} ({sw.roster_date} · {sw.shift_name})
                  </p>
                  <p className="mt-0.5 text-[var(--lp-ink-soft)]">{sw.reason}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusText
                    tone={
                      sw.status === "approved"
                        ? "emerald"
                        : sw.status === "rejected"
                          ? "red"
                          : "amber"
                    }
                  >
                    {labelStatusTukar(sw.status).toUpperCase()}
                  </StatusText>
                  {sw.status === "pending" && canManage && (
                    <>
                      <Button
                        size="sm"
                        className="h-9 px-2 text-sm"
                        onClick={() => approveSwapMutation.mutate({ id: sw.id, status: "approved" })}
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{t("shift.setujui")}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 px-2 text-sm"
                        onClick={() => approveSwapMutation.mutate({ id: sw.id, status: "rejected" })}
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>{t("shift.tolak")}</span>
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Add Roster Dialog */}
      <Dialog
        open={rosterOpen}
        onOpenChange={setRosterOpen}
        title={IS_ANDROID_BUILD ? t("shift.tambahRosterJudul") : t("shift.tambahkanJadwalRoster")}
        description={
          IS_ANDROID_BUILD
            ? t("shift.cegahGanda")
            : t("shift.sistemMenolakGanda")
        }
      >
        <div className="space-y-3 text-sm">
          {rosterErr && (
            <div className="rounded-lg border border-[var(--lp-alert)] bg-[var(--lp-surface)] p-2.5 text-[var(--lp-alert-ink)]">
              {rosterErr}
            </div>
          )}
          <div>
            <label className="mb-1 block font-medium">{t("shift.site")}</label>
            <Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t("shift.personel")}</label>
            <Select
              value={userId || data?.personnel[0]?.id || ""}
              onChange={(e) => setUserId(e.target.value)}
            >
              {data?.personnel.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">{t("shift.shiftLabel")}</label>
              <Select value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
                {data?.shifts.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.name} ({sh.start_time})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">{t("shift.tanggal")}</label>
              <Input
                type="date"
                value={rosterDate}
                onChange={(e) => setRosterDate(e.target.value)}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setRosterOpen(false)}>
              {t("shift.batal")}
            </Button>
            <Button size="sm" onClick={() => addRosterMutation.mutate()}>
              {IS_ANDROID_BUILD ? t("shift.simpan") : t("shift.simpanJadwal")}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Swap Dialog */}
      <Dialog
        open={swapOpen}
        onOpenChange={setSwapOpen}
        title={IS_ANDROID_BUILD ? t("shift.tukarShiftJudul") : t("shift.ajukanTukarShift")}
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("shift.jadwal") : t("shift.jadwalDitukar")}
            </label>
            <Select
              value={swapRosterId || data?.rosters[0]?.id || ""}
              onChange={(e) => setSwapRosterId(e.target.value)}
            >
              {data?.rosters.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.roster_date} · {r.full_name} ({r.shift_name})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t("shift.pengganti")}</label>
            <Select
              value={swapTargetUserId || data?.personnel[0]?.id || ""}
              onChange={(e) => setSwapTargetUserId(e.target.value)}
            >
              {data?.personnel.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t("shift.alasan")}</label>
            <Input
              placeholder={IS_ANDROID_BUILD ? t("shift.alasanPh") : t("shift.alasanTukarPh")}
              value={swapReason}
              onChange={(e) => setSwapReason(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setSwapOpen(false)}>
              {t("shift.batal")}
            </Button>
            <Button
              size="sm"
              onClick={() => createSwapMutation.mutate()}
              disabled={!swapReason.trim()}
            >
              {t("shift.ajukan")}
            </Button>
          </div>
        </div>
      </Dialog>

      {plannerResult ? (
        <p className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-3 text-sm" role="status">
          {plannerResult}
        </p>
      ) : null}
      <ShiftPatternPlanner
        open={plannerOpen}
        onClose={() => setPlannerOpen(false)}
        sites={sites}
        personnel={data?.personnel ?? []}
        existingRosters={data?.rosters ?? []}
        defaultSiteId={selectedSiteId ?? null}
        onApplied={handlePlannerApplied}
      />
    </div>
  );
}
