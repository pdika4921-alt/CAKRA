import { FITUR_KASBON } from "@/lib/fitur";
import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BadgeCheck,
  CalendarClock,
  Check,
  ChevronRight,
  Clock3,
  Eye,
  HandCoins,
  Inbox,
  MapPin,
  Navigation,
  Phone,
  ShieldAlert,
  Siren,
  UserCheck,
  X,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import { formatTimestampTz } from "@/lib/format";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { localeAktif, useBahasa, type KunciTeks } from "@/lib/bahasa";

type Category = "all" | "kasbon" | "cuti" | "shift" | "insiden" | "sos";

interface KasbonRow {
  id: number;
  user_id: number;
  full_name: string;
  amount: number;
  installments: number;
  remaining_balance: number;
  reason: string;
  status: string;
  created_at: string;
  approved_amount?: number | null;
  approved_installments?: number | null;
  approved_by_name?: string;
  approval_note?: string | null;
}

interface LeaveRow {
  id: number;
  full_name: string;
  site_name: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  reason: string;
  status: string;
}

interface SwapRow {
  id: number;
  site_id?: number | null;
  requester_name: string;
  target_name: string;
  roster_date: string;
  shift_name: string;
  reason: string;
  status: string;
}

interface IncidentRow {
  id: number;
  title: string;
  category: string;
  severity: string;
  status: string;
  site_name: string;
  reporter_name: string;
  assignee_name?: string;
  chronology: string;
  witnesses?: string;
  photos_json?: string;
  comments_json?: string;
  lat?: number;
  lng?: number;
  occurred_at: string;
}

interface IncidentComment {
  author: string;
  text: string;
  at: string;
}

interface SosRow {
  id: number;
  ticket_no?: string | null;
  guard_name: string;
  guard_phone?: string;
  site_name: string;
  status: string;
  escalation_level?: number;
  note?: string | null;
  created_at: string;
  acknowledged_by_name?: string | null;
  resolved_by_name?: string | null;
  resolution_note?: string | null;
}

/** label = kunci kamus; diterjemahkan saat render. */
const SOS_STATUS: Record<string, { label: KunciTeks; className: string }> = {
  active: { label: "admin.sosBaru", className: "bg-red-100 text-red-700" },
  acknowledged: { label: "admin.sosDitangani", className: "bg-amber-100 text-amber-700" },
  en_route: { label: "admin.sosMenujuLokasi", className: "bg-sky-100 text-sky-700" },
  resolved: { label: "admin.statusSelesai", className: "bg-emerald-100 text-emerald-700" },
};

const rupiah = (n: number) =>
  new Intl.NumberFormat(localeAktif(), { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(
    Number(n) || 0,
  );

const CATEGORY_META: Record<Exclude<Category, "all">, { label: KunciTeks; icon: React.ReactNode }> = {
  kasbon: { label: "admin.katKasbon", icon: <HandCoins className="h-5 w-5" /> },
  cuti: { label: "admin.katCuti", icon: <CalendarClock className="h-5 w-5" /> },
  shift: { label: "admin.katTukarShift", icon: <BadgeCheck className="h-5 w-5" /> },
  insiden: { label: "admin.katInsiden", icon: <ShieldAlert className="h-5 w-5" /> },
  sos: { label: "admin.katSos", icon: <Siren className="h-5 w-5" /> },
};

const LABEL_JENIS_IZIN: Record<string, KunciTeks> = {
  izin: "admin.jenisIzin",
  cuti: "admin.jenisCuti",
  sakit: "admin.jenisSakit",
  dinas_luar: "admin.jenisDinasLuar",
  tukar_shift: "admin.katTukarShift",
};

const parseJsonArray = <T,>(value?: string): T[] => {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

export default function ApprovalPage() {
  const { t } = useBahasa();
  const leaveLabel = (jenis: string) => {
    const kunci = LABEL_JENIS_IZIN[jenis];
    return kunci ? t(kunci) : jenis;
  };
  const navigate = useNavigate();
  const { user, selectedCompanyId: ptHeader, selectedSiteId: siteHeader, sites, companies, timezone, can } = useAuth();
  /*
    Saringan PT & site Approval. Super Admin memilih PT dan site; Supervisor
    memilih site di PT-nya sendiri. Peran lain mengikuti pilihan header.
    Tanpa saringan ini Super Admin melihat pengajuan satu PT saja dari header
    dan tidak bisa memilah per site.
  */
  const saringPtBoleh = user?.role === "super_admin";
  const saringSiteBoleh = saringPtBoleh || user?.role === "supervisor";
  const [saringPt, setSaringPt] = useState<number | null>(null);
  const [saringSite, setSaringSite] = useState<number | null>(siteHeader);
  const selectedCompanyId = saringPtBoleh ? saringPt ?? ptHeader : ptHeader;
  const selectedSiteId = saringSiteBoleh ? saringSite : siteHeader;
  const qc = useQueryClient();
  const [category, setCategory] = useState<Category>("all");
  const [incidentView, setIncidentView] = useState<IncidentRow | null>(null);
  const [photoView, setPhotoView] = useState<string | null>(null);
  const [kasbonDecision, setKasbonDecision] = useState<{
    row: KasbonRow;
    action: "approved" | "rejected";
  } | null>(null);
  const [approvedAmount, setApprovedAmount] = useState("");
  const [approvedInstallments, setApprovedInstallments] = useState("1");
  const [approvalNote, setApprovalNote] = useState("");

  const isApprover = Boolean(user && can("approval.view"));
  const isSupervisor = can("kasbon.approve") && !can("kasbon.approve_final");
  const canFinalKasbon = Boolean(user && can("kasbon.approve_final"));

  const companyParam = (base: string) => {
    const params = new URLSearchParams();
    if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
    if (selectedSiteId) params.set("siteId", String(selectedSiteId));
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  };

  const kasbonQuery = useQuery({
    queryKey: ["approval-kasbon", selectedCompanyId],
    enabled: isApprover && FITUR_KASBON,
    queryFn: () =>
      apiFetch<{ kasbons: KasbonRow[] }>(`/api/kasbon?companyId=${selectedCompanyId || ""}`),
  });
  const attendanceQuery = useQuery({
    queryKey: ["approval-leaves", selectedCompanyId, selectedSiteId],
    enabled: isApprover,
    queryFn: () => apiFetch<{ leaves: LeaveRow[] }>(companyParam("/api/attendance")),
  });
  const shiftsQuery = useQuery({
    queryKey: ["approval-swaps", selectedCompanyId],
    enabled: isApprover,
    queryFn: () => apiFetch<{ swaps: SwapRow[] }>(`/api/shifts?companyId=${selectedCompanyId || ""}`),
  });
  const incidentsQuery = useQuery({
    queryKey: ["approval-incidents", selectedCompanyId, selectedSiteId],
    enabled: isApprover,
    queryFn: () => apiFetch<{ incidents: IncidentRow[] }>(companyParam("/api/incidents")),
  });
  const sosQuery = useQuery({
    queryKey: ["approval-sos", selectedCompanyId, selectedSiteId],
    enabled: isApprover,
    queryFn: () => apiFetch<{ sosAlerts: SosRow[] }>(companyParam("/api/monitoring/live")),
  });

  const pendingKasbon = useMemo(() => {
    const statuses = isSupervisor ? ["pending"] : ["pending", "supervisor_approved"];
    return (kasbonQuery.data?.kasbons || []).filter((k) => statuses.includes(k.status));
  }, [kasbonQuery.data, isSupervisor]);
  const pendingLeaves = useMemo(
    () => (attendanceQuery.data?.leaves || []).filter((l) => l.status === "pending"),
    [attendanceQuery.data],
  );
  const pendingSwaps = useMemo(
    () =>
      (shiftsQuery.data?.swaps || []).filter(
        (s) => s.status === "pending" && (!selectedSiteId || s.site_id === selectedSiteId),
      ),
    [shiftsQuery.data, selectedSiteId],
  );
  const openIncidents = useMemo(
    () =>
      (incidentsQuery.data?.incidents || []).filter((i) =>
        ["dilaporkan", "diproses"].includes(i.status),
      ),
    [incidentsQuery.data],
  );
  const sosAll = useMemo(() => {
    const rank = (status: string) =>
      status === "active" ? 0 : status === "acknowledged" ? 1 : status === "en_route" ? 2 : 3;
    return (sosQuery.data?.sosAlerts || []).slice().sort((a, b) => {
      const byStatus = rank(a.status) - rank(b.status);
      return byStatus !== 0 ? byStatus : b.id - a.id;
    });
  }, [sosQuery.data]);
  const activeSos = useMemo(
    () => sosAll.filter((s) => ["active", "acknowledged", "en_route"].includes(s.status)),
    [sosAll],
  );
  const sosDisplay = useMemo(
    () => (category === "sos" ? sosAll : activeSos),
    [category, sosAll, activeSos],
  );
  const sosCounts = useMemo(
    () => ({
      active: sosAll.filter((s) => s.status === "active").length,
      acknowledged: sosAll.filter((s) => s.status === "acknowledged").length,
      en_route: sosAll.filter((s) => s.status === "en_route").length,
      resolved: sosAll.filter((s) => s.status === "resolved").length,
    }),
    [sosAll],
  );

  const counts: Record<Exclude<Category, "all">, number> = {
    kasbon: pendingKasbon.length,
    cuti: pendingLeaves.length,
    shift: pendingSwaps.length,
    insiden: openIncidents.length,
    sos: activeSos.length,
  };
  const totalPending = Object.values(counts).reduce((a, b) => a + b, 0);

  const action = useMutation({
    mutationFn: (vars: { path: string; body: Record<string, unknown> }) =>
      apiFetch(vars.path, { method: "PATCH", body: JSON.stringify(vars.body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["approval-kasbon"] });
      qc.invalidateQueries({ queryKey: ["approval-leaves"] });
      qc.invalidateQueries({ queryKey: ["approval-swaps"] });
      qc.invalidateQueries({ queryKey: ["approval-incidents"] });
      qc.invalidateQueries({ queryKey: ["approval-sos"] });
      qc.invalidateQueries({ queryKey: ["kasbon"] });
      qc.invalidateQueries({ queryKey: ["attendance"] });
      qc.invalidateQueries({ queryKey: ["shifts"] });
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["monitoring-live"] });
      qc.invalidateQueries({ queryKey: ["approval-summary"] });
    },
  });

  const busy = action.isPending;

  const openKasbonApproval = (
    row: KasbonRow,
    decision: "approved" | "rejected",
  ) => {
    setKasbonDecision({ row, action: decision });
    setApprovedAmount(String(row.approved_amount || row.amount));
    setApprovedInstallments(String(row.approved_installments || row.installments || 1));
    setApprovalNote("");
  };

  const kasbonNominal = Math.max(
    0,
    Math.min(Number(approvedAmount) || 0, kasbonDecision?.row.amount || 0),
  );
  const kasbonTenor = Math.max(1, Math.min(Number(approvedInstallments) || 1, 24));
  const kasbonPerPeriod = kasbonTenor > 0 ? Math.ceil(kasbonNominal / kasbonTenor) : 0;

  const submitKasbonApproval = () => {
    if (!kasbonDecision) return;
    const isApprove = kasbonDecision.action === "approved";
    action.mutate(
      {
        path: `/api/kasbon/${kasbonDecision.row.id}`,
        body: {
          status: isApprove
            ? canFinalKasbon
              ? "approved"
              : "supervisor_approved"
            : "rejected",
          approvedAmount: isApprove ? kasbonNominal : undefined,
          approvedInstallments: isApprove ? kasbonTenor : undefined,
          note: approvalNote.trim() || undefined,
        },
      },
      { onSuccess: () => setKasbonDecision(null) },
    );
  };

  const decideLeave = (id: number, status: "approved" | "rejected") =>
    action.mutate({ path: `/api/leaves/${id}`, body: { status } });

  const decideSwap = (id: number, status: "approved" | "rejected") =>
    action.mutate({ path: `/api/shifts/swaps/${id}`, body: { status } });

  const advanceIncident = (id: number, status: "diproses" | "selesai" | "ditutup") =>
    action.mutate({ path: `/api/incidents/${id}`, body: { status } });

  const updateSos = (id: number, status: "acknowledged" | "en_route" | "resolved") =>
    action.mutate({ path: `/api/sos/${id}/status`, body: { status } });

  const catButton = (id: Category, label: string, icon: React.ReactNode, count: number) => {
    const active = category === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => setCategory(id)}
        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
          active
            ? "border-[var(--lp-navy)] bg-[var(--lp-navy)] text-white"
            : "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)] hover:bg-[var(--lp-line-soft)]"
        }`}
      >
        <span className={active ? "text-white" : "text-[var(--lp-navy)]"}>{icon}</span>
        <span className="flex-1 text-sm font-semibold">{label}</span>
        {count > 0 ? (
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-bold ${
              active ? "bg-white text-[var(--lp-navy)]" : "bg-[var(--lp-alert-soft)] text-[var(--lp-alert-ink)]"
            }`}
          >
            {count}
          </span>
        ) : null}
      </button>
    );
  };

  const sectionTitle = (label: string, count: number) => (
    <div className="mb-2 flex items-center justify-between">
      <h2 className="flex items-center gap-2 text-base font-bold text-[var(--lp-ink)]">{label}</h2>
      <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{t("admin.nMenunggu", { jumlah: count })}</span>
    </div>
  );

  const approveReject = (
    onApprove: () => void,
    onReject: () => void,
    approveLabel = t("admin.setujui"),
  ) => (
    <div className="mt-3 flex gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={onApprove}
        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
      >
        <Check className="h-4 w-4" /> {approveLabel}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={onReject}
        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-60"
      >
        <X className="h-4 w-4" /> {t("admin.tolak")}
      </button>
    </div>
  );

  const cardClass = "rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-3 shadow-sm";
  const metaClass = "text-xs text-[var(--lp-ink-soft)]";

  if (!isApprover) {
    return (
      <div className="p-6">
        <div className="mx-auto max-w-md rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-6 text-center">
          <UserCheck className="mx-auto mb-3 h-10 w-10 text-[var(--lp-ink-soft)]" />
          <h1 className="text-lg font-bold text-[var(--lp-ink)]">{t("admin.menuJudul")}</h1>
          <p className="mt-2 text-sm text-[var(--lp-ink-soft)]">
            {t("admin.hanyaAtasan")}
          </p>
          <button
            type="button"
            onClick={() => navigate(MENU_HOME_PATH)}
            className="mt-4 rounded-lg bg-[var(--lp-navy)] px-4 py-2 text-sm font-semibold text-white"
          >
            {t("admin.kembaliDashboard")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {IS_ANDROID_BUILD ? (
        <AndroidTopBar
          title={t("admin.judul")}
          subtitle={t("admin.sub")}
          actions={
            <span className="lp-topbar-pill" aria-label={t("admin.pengajuanMenungguAria", { jumlah: totalPending })}>
                <strong>{totalPending}</strong> {t("admin.menunggu")}
              </span>
          }
        />
      ) : null}
    <div className={`lp-approval-page space-y-4 pb-24 ${IS_ANDROID_BUILD ? "" : "p-3"}`}>
      {/* Header (web) */}
      {!IS_ANDROID_BUILD ? (
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate(MENU_HOME_PATH)}
          className="grid h-10 w-10 place-items-center rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)]"
          aria-label={t("umum.kembali")}
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex-1">
          <h1 className="text-lg font-bold text-[var(--lp-ink)]">{t("admin.judul")}</h1>
          <p className="text-xs text-[var(--lp-ink-soft)]">{t("admin.sub")}</p>
        </div>
        <div className="rounded-lg bg-[var(--lp-alert-soft)] px-3 py-1.5 text-center">
          <div className="text-lg font-extrabold leading-none text-[var(--lp-alert-ink)]">{totalPending}</div>
          <div className="text-[10px] font-medium text-[var(--lp-alert-ink)]">{t("admin.menunggu")}</div>
        </div>
      </div>
      ) : null}

      {/* Kategori */}
      {saringSiteBoleh ? (
        <div className="lp-saring-ptsite" aria-label={t("admin.saringPtSite")}>
          {saringPtBoleh ? (
            <label>
              <span>{t("patroli.cpPt")}</span>
              <select
                value={selectedCompanyId ?? ""}
                onChange={(e) => {
                  setSaringPt(Number(e.target.value) || null);
                  setSaringSite(null);
                }}
              >
                {[...companies]
                  .sort((a, b) => a.name.localeCompare(b.name, "id"))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
          ) : null}
          <label>
            <span>{t("patroli.cpSite")}</span>
            <select
              value={selectedSiteId ?? ""}
              onChange={(e) => setSaringSite(Number(e.target.value) || null)}
            >
              <option value="">{t("peta.semuaSite")}</option>
              {sites
                .filter((st) => !selectedCompanyId || st.company_id === selectedCompanyId)
                .map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {catButton(
          "all",
          t("admin.semua"),
          <Inbox className="h-5 w-5" />,
          totalPending,
        )}
        {(Object.keys(CATEGORY_META) as Array<Exclude<Category, "all">>).filter((id) => FITUR_KASBON || id !== "kasbon").map((id) =>
          catButton(id, t(CATEGORY_META[id].label), CATEGORY_META[id].icon, counts[id]),
        )}
      </div>

      {action.isError ? (
        <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">
          {action.error instanceof Error ? action.error.message : t("admin.gagalProses")}
        </p>
      ) : null}

      {/* SOS: status, antrean, dan tindakan */}
      {(category === "all" || category === "sos") &&
      (category === "sos" || sosDisplay.length > 0) ? (
        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-[var(--lp-ink)]">
              <Siren className="h-5 w-5 text-red-600" /> {t("admin.sosAntrean")}
            </h2>
            <span className="text-xs font-medium text-[var(--lp-ink-soft)]">
              {t("admin.sosAktifTotal", { aktif: activeSos.length, total: sosAll.length })}
            </span>
          </div>

          <div className="mb-2 grid grid-cols-4 gap-2 text-center">
            {(
              [
                { label: t("admin.sosBaru"), value: sosCounts.active, className: "text-red-600" },
                { label: t("admin.sosDitangani"), value: sosCounts.acknowledged, className: "text-amber-600" },
                { label: t("admin.menuju"), value: sosCounts.en_route, className: "text-sky-600" },
                { label: t("admin.statusSelesai"), value: sosCounts.resolved, className: "text-emerald-600" },
              ] as const
            ).map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] px-1 py-1.5"
              >
                <div className={`text-base font-extrabold leading-none ${item.className}`}>
                  {item.value}
                </div>
                <div className="mt-0.5 text-[10px] font-medium text-[var(--lp-ink-soft)]">
                  {item.label}
                </div>
              </div>
            ))}
          </div>

          {sosQuery.isLoading ? (
            <p className={metaClass}>{t("admin.memuat")}</p>
          ) : sosDisplay.length === 0 ? (
            <p className={metaClass}>{t("admin.tidakAdaSos")}</p>
          ) : (
            <div className="space-y-2">
              {sosDisplay.map((s) => {
                const meta = SOS_STATUS[s.status] || SOS_STATUS.active;
                const isOpen = s.status !== "resolved";
                return (
                  <div
                    key={s.id}
                    className={`${cardClass} ${isOpen ? "border-l-4 border-l-red-500" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-[11px] font-semibold text-[var(--lp-navy)]">
                          {s.ticket_no || `SOS-${s.id}`}
                        </p>
                        <p className="truncate font-semibold text-[var(--lp-ink)]">
                          {s.guard_name}
                        </p>
                        <p className={metaClass}>
                          {s.site_name} · {formatTimestampTz(s.created_at, timezone)}
                        </p>
                        {s.guard_phone ? (
                          <a
                            href={`tel:${s.guard_phone}`}
                            className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[var(--lp-navy)]"
                          >
                            <Phone className="h-3.5 w-3.5" /> {s.guard_phone}
                          </a>
                        ) : null}
                        {typeof s.escalation_level === "number" && s.escalation_level > 0 ? (
                          <p className={metaClass}>{t("admin.eskalasi", { level: s.escalation_level })}</p>
                        ) : null}
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${meta.className}`}
                      >
                        {t(meta.label)}
                      </span>
                    </div>

                    {isOpen ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {s.status === "active" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => updateSos(s.id, "acknowledged")}
                            className="flex-1 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
                          >
                            {t("admin.tangani")}
                          </button>
                        ) : null}
                        {s.status === "active" || s.status === "acknowledged" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => updateSos(s.id, "en_route")}
                            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
                          >
                            <Navigation className="h-4 w-4" /> {t("admin.menuju")}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => updateSos(s.id, "resolved")}
                          className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          {t("admin.selesaikan")}
                        </button>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-[var(--lp-ink-soft)]">
                        {t("admin.ditanganiOleh", { nama: s.resolved_by_name || "-" })}
                        {s.resolution_note ? ` · ${s.resolution_note}` : ""}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* Kasbon */}
      {FITUR_KASBON && (category === "all" || category === "kasbon") && (category === "kasbon" || pendingKasbon.length > 0) ? (
        <section>
          {sectionTitle(t("admin.katKasbon"), pendingKasbon.length)}
          <div className="space-y-2">
            {kasbonQuery.isLoading ? (
              <p className={metaClass}>{t("admin.memuat")}</p>
            ) : pendingKasbon.length === 0 ? (
              <p className={metaClass}>{t("admin.tidakAdaKasbon")}</p>
            ) : (
              pendingKasbon.map((k) => (
                <div key={k.id} className={cardClass}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--lp-ink)]">{k.full_name}</p>
                      <p className={metaClass}>
                        {rupiah(k.amount)} · {t("admin.angsuran", { jumlah: k.installments })}
                      </p>
                    </div>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
                      {k.status === "supervisor_approved" ? t("admin.accAtasan") : t("admin.menungguBadge")}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--lp-ink-soft)]">{k.reason}</p>
                  <p className="mt-1 text-[11px] text-[var(--lp-ink-soft)]">
                    {formatTimestampTz(k.created_at, timezone)}
                  </p>
                  {Number(k.approved_amount || 0) > 0 ? (
                    <p className="mt-1 text-xs font-medium text-emerald-700">
                      {t("admin.disetujuiAtasan", {
                        nominal: rupiah(Number(k.approved_amount)),
                        jumlah: Number(k.approved_installments) || k.installments,
                      })}
                    </p>
                  ) : null}
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openKasbonApproval(k, "approved")}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <Check className="h-4 w-4" />{" "}
                      {canFinalKasbon ? t("admin.setujui") : t("admin.accAtasanTombol")}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openKasbonApproval(k, "rejected")}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-60"
                    >
                      <X className="h-4 w-4" /> {t("admin.tolak")}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}

      {/* Cuti / Izin */}
      {(category === "all" || category === "cuti") && (category === "cuti" || pendingLeaves.length > 0) ? (
        <section>
          {sectionTitle(t("admin.katCuti"), pendingLeaves.length)}
          <div className="space-y-2">
            {attendanceQuery.isLoading ? (
              <p className={metaClass}>{t("admin.memuat")}</p>
            ) : pendingLeaves.length === 0 ? (
              <p className={metaClass}>{t("admin.tidakAdaCuti")}</p>
            ) : (
              pendingLeaves.map((l) => (
                <div key={l.id} className={cardClass}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--lp-ink)]">{l.full_name}</p>
                      <p className={metaClass}>
                        {leaveLabel(l.leave_type)} ·{" "}
                        {t("admin.rentang", { mulai: l.start_date, selesai: l.end_date })}
                      </p>
                    </div>
                    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-700">
                      {l.site_name}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--lp-ink-soft)]">{l.reason}</p>
                  {approveReject(() => decideLeave(l.id, "approved"), () => decideLeave(l.id, "rejected"))}
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}

      {/* Tukar Shift */}
      {(category === "all" || category === "shift") && (category === "shift" || pendingSwaps.length > 0) ? (
        <section>
          {sectionTitle(t("admin.katTukarShift"), pendingSwaps.length)}
          <div className="space-y-2">
            {shiftsQuery.isLoading ? (
              <p className={metaClass}>{t("admin.memuat")}</p>
            ) : pendingSwaps.length === 0 ? (
              <p className={metaClass}>{t("admin.tidakAdaTukar")}</p>
            ) : (
              pendingSwaps.map((s) => (
                <div key={s.id} className={cardClass}>
                  <p className="font-semibold text-[var(--lp-ink)]">
                    {s.requester_name} <ChevronRight className="inline h-4 w-4" /> {s.target_name}
                  </p>
                  <p className={metaClass}>
                    {s.shift_name} · {s.roster_date}
                  </p>
                  <p className="mt-1 text-sm text-[var(--lp-ink-soft)]">{s.reason}</p>
                  {approveReject(() => decideSwap(s.id, "approved"), () => decideSwap(s.id, "rejected"))}
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}

      {/* Laporan Insiden */}
      {(category === "all" || category === "insiden") &&
      (category === "insiden" || openIncidents.length > 0) ? (
        <section>
          {sectionTitle(t("admin.katInsiden"), openIncidents.length)}
          <div className="space-y-2">
            {incidentsQuery.isLoading ? (
              <p className={metaClass}>{t("admin.memuat")}</p>
            ) : openIncidents.length === 0 ? (
              <p className={metaClass}>{t("admin.tidakAdaInsiden")}</p>
            ) : (
              openIncidents.map((i) => (
                <div key={i.id} className={cardClass}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--lp-ink)]">{i.title}</p>
                      <p className={metaClass}>
                        {i.reporter_name} · {i.site_name} · {formatTimestampTz(i.occurred_at, timezone)}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        i.status === "diproses" ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-700"
                      }`}
                    >
                      {i.status === "diproses" ? t("admin.diproses") : t("admin.dilaporkan")}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-[var(--lp-ink-soft)]">{i.chronology}</p>
                  <button
                    type="button"
                    onClick={() => setIncidentView(i)}
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--lp-navy)] bg-[var(--lp-surface)] px-3 py-2 text-sm font-semibold text-[var(--lp-navy)] hover:bg-[var(--lp-line-soft)]"
                  >
                    <Eye className="h-4 w-4" /> {t("admin.lihatKronologi")}
                  </button>
                  <div className="mt-2 flex gap-2">
                    {i.status === "dilaporkan" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => advanceIncident(i.id, "diproses")}
                        className="flex-1 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
                      >
                        {t("admin.proses")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => advanceIncident(i.id, "selesai")}
                      className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {t("admin.tandaiSelesai")}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}

      {totalPending === 0 &&
      !kasbonQuery.isLoading &&
      !attendanceQuery.isLoading &&
      !shiftsQuery.isLoading &&
      !incidentsQuery.isLoading &&
      !sosQuery.isLoading ? (
        <div className="mt-6 flex flex-col items-center gap-2 rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] p-8 text-center">
          <BadgeCheck className="h-10 w-10 text-emerald-500" />
          <p className="font-semibold text-[var(--lp-ink)]">{t("admin.semuaBeres")}</p>
          <p className="text-sm text-[var(--lp-ink-soft)]">{t("admin.tidakAdaMenunggu")}</p>
        </div>
      ) : null}

      {/* Dialog persetujuan kasbon: pilih nominal & tenor seperti di halaman Kasbon. */}
      <Dialog
        open={Boolean(kasbonDecision)}
        onOpenChange={(open) => {
          if (!open) setKasbonDecision(null);
        }}
        title={
          kasbonDecision?.action === "approved"
            ? canFinalKasbon
              ? t("admin.setujuiKasbon")
              : t("admin.accKasbonAtasan")
            : t("admin.tolakKasbon")
        }
        description={
          kasbonDecision
            ? t("admin.deskKasbon", {
                nama: kasbonDecision.row.full_name,
                nominal: rupiah(kasbonDecision.row.amount),
                jumlah: kasbonDecision.row.installments,
              })
            : ""
        }
      >
        {kasbonDecision ? (
          <div className="space-y-3">
            {kasbonDecision.action === "approved" ? (
              <>
                <label className="block text-sm font-medium text-[var(--lp-ink)]">
                  {t("admin.nominalDisetujuiLabel")}
                  <Input
                    type="number"
                    min="1"
                    max={kasbonDecision.row.amount}
                    value={approvedAmount}
                    onChange={(e) => setApprovedAmount(e.target.value)}
                    className="mt-1"
                  />
                </label>
                <p className="text-xs text-[var(--lp-ink-soft)]">
                  {t("admin.nominalDapatDikurangi", { nominal: rupiah(kasbonDecision.row.amount) })}
                </p>
                <label className="block text-sm font-medium text-[var(--lp-ink)]">
                  {t("admin.tenorLabel")}
                  <Input
                    type="number"
                    min="1"
                    max="24"
                    value={approvedInstallments}
                    onChange={(e) => setApprovedInstallments(e.target.value)}
                    className="mt-1"
                  />
                </label>
                <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-line-soft)] p-3 text-sm text-[var(--lp-ink)]">
                  <div>
                    {t("admin.nominalDisetujui")} <b>{rupiah(kasbonNominal)}</b>
                  </div>
                  <div>
                    {t("admin.tenorDisetujui")} <b>{kasbonTenor}×</b>
                  </div>
                  <div>
                    {t("admin.estimasiPotongan")} <b>{rupiah(kasbonPerPeriod)}</b>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-sm text-[var(--lp-ink-soft)]">
                {t("admin.akanDitolak")}
              </p>
            )}
            <label className="block text-sm font-medium text-[var(--lp-ink)]">
              {t("admin.catatanPersetujuan")}
              <textarea
                value={approvalNote}
                onChange={(e) => setApprovalNote(e.target.value)}
                placeholder={t("admin.catatanPh")}
                className="mt-1 w-full rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-2 text-sm"
                rows={3}
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setKasbonDecision(null)}
                className="rounded-lg border border-[var(--lp-line)] px-3 py-2 text-sm font-semibold text-[var(--lp-ink)] hover:bg-[var(--lp-line-soft)]"
              >
                {t("admin.batal")}
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  (kasbonDecision.action === "approved" &&
                    (kasbonNominal < 1 || kasbonTenor < 1))
                }
                onClick={submitKasbonApproval}
                className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {busy
                  ? t("admin.menyimpan")
                  : kasbonDecision.action === "approved"
                    ? t("admin.simpanPersetujuan")
                    : t("admin.tolakPengajuan")}
              </button>
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* Dialog kronologi insiden lengkap (bukan hanya tombol approval). */}
      <Dialog
        open={Boolean(incidentView)}
        onOpenChange={(open) => {
          if (!open) setIncidentView(null);
        }}
        title={
          incidentView
            ? t("admin.kronologiInsidenNo", { id: incidentView.id })
            : t("admin.kronologiInsiden")
        }
        description={
          incidentView
            ? `${incidentView.title} - ${incidentView.site_name}`
            : t("admin.detailKejadian")
        }
        maxWidthClass="max-w-2xl"
        panelClassName="border-slate-200 bg-white text-slate-900"
      >
        {incidentView ? (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  incidentView.status === "selesai" ||
                  incidentView.status === "ditutup"
                    ? "bg-emerald-100 text-emerald-700"
                    : incidentView.status === "diproses"
                      ? "bg-amber-100 text-amber-700"
                      : "bg-red-100 text-red-700"
                }`}
              >
                {incidentView.status === "selesai"
                  ? t("admin.statusSelesai")
                  : incidentView.status === "ditutup"
                    ? t("admin.ditutup")
                    : incidentView.status === "diproses"
                      ? t("admin.diproses")
                      : t("admin.dilaporkan")}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  incidentView.severity === "critical" ||
                  incidentView.severity === "high"
                    ? "bg-red-100 text-red-700"
                    : incidentView.severity === "medium"
                      ? "bg-amber-100 text-amber-700"
                      : "bg-slate-100 text-slate-700"
                }`}
              >
                {incidentView.severity || "medium"}
              </span>
              <span className="text-xs text-slate-500">
                {incidentView.category} ·{" "}
                {formatTimestampTz(incidentView.occurred_at, timezone)}
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <h3 className="mb-1 font-semibold text-slate-900">
                {t("admin.kronologiKejadian")}
              </h3>
              <p className="whitespace-pre-wrap leading-relaxed text-slate-700">
                {incidentView.chronology || t("admin.kronologiKosong")}
              </p>
            </div>

            <div className="grid gap-2 text-xs sm:grid-cols-2">
              <p className="text-slate-500">
                <strong className="text-slate-900">{t("admin.pelapor")}</strong>{" "}
                {incidentView.reporter_name}
              </p>
              <p className="text-slate-500">
                <strong className="text-slate-900">{t("admin.saksi")}</strong>{" "}
                {incidentView.witnesses || "-"}
              </p>
              <p className="flex items-center gap-1 text-slate-500">
                <MapPin className="h-3.5 w-3.5" />
                <strong className="text-slate-900">GPS:</strong>{" "}
                {typeof incidentView.lat === "number" &&
                typeof incidentView.lng === "number"
                  ? `${incidentView.lat.toFixed(5)}, ${incidentView.lng.toFixed(5)}`
                  : "-"}
              </p>
              <p className="text-slate-500">
                <strong className="text-slate-900">{t("admin.petugas")}</strong>{" "}
                {incidentView.assignee_name || "-"}
              </p>
            </div>

            {parseJsonArray<string>(incidentView.photos_json).length ? (
              <div>
                <h3 className="mb-2 font-semibold text-slate-900">{t("admin.fotoBukti")}</h3>
                <div className="flex flex-wrap gap-2">
                  {parseJsonArray<string>(incidentView.photos_json).map(
                    (src, index) => (
                      <img
                        key={`${src}-${index}`}
                        src={mediaUrl(src)}
                        alt={t("admin.buktiInsidenAlt", { id: incidentView.id })}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="h-24 w-36 cursor-zoom-in rounded-lg border border-slate-200 object-cover"
                        onClick={() => setPhotoView(mediaUrl(src))}
                      />
                    ),
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500">{t("admin.fotoTidakTersedia")}</p>
            )}

            <div className="border-t border-slate-200 pt-3">
              <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-slate-900">
                <Clock3 className="h-4 w-4" /> {t("admin.riwayatTindakLanjut")}
              </h3>
              {parseJsonArray<IncidentComment>(incidentView.comments_json).length ? (
                <div className="space-y-2">
                  {parseJsonArray<IncidentComment>(
                    incidentView.comments_json,
                  ).map((comment, index) => (
                    <div
                      key={`${comment.at}-${index}`}
                      className="rounded-md border border-slate-200 bg-slate-50 p-2 text-xs"
                    >
                      <div className="flex flex-wrap justify-between gap-1">
                        <strong className="text-slate-900">
                          {comment.author}
                        </strong>
                        <span className="text-slate-500">{comment.at}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-slate-700">
                        {comment.text}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  {t("admin.belumAdaCatatan")}
                </p>
              )}
            </div>
          </div>
        ) : null}
      </Dialog>

      {photoView ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" onClick={() => setPhotoView(null)}>
          <button type="button" className="absolute right-4 top-4 rounded-full bg-white px-3 py-2 text-slate-900" onClick={() => setPhotoView(null)}>{t("admin.tutup")}</button>
          <img src={photoView} alt={t("admin.fotoBuktiAlt")} className="max-h-[90vh] max-w-full rounded-lg object-contain" onClick={(event) => event.stopPropagation()} />
        </div>
      ) : null}

      <p className="pt-2 text-center text-xs text-[var(--lp-ink-soft)]">Cakra Guard™</p>
    </div>
    </>
  );
}
