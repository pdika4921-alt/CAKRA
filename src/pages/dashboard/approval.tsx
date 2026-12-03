import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BadgeCheck,
  CalendarClock,
  Check,
  ChevronRight,
  HandCoins,
  Inbox,
  ShieldAlert,
  Siren,
  UserCheck,
  X,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { formatTimestampTz } from "@/lib/format";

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
  chronology: string;
  occurred_at: string;
}

interface SosRow {
  id: number;
  guard_name: string;
  guard_phone?: string;
  site_name: string;
  status: string;
  created_at: string;
}

const rupiah = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(
    Number(n) || 0,
  );

const CATEGORY_META: Record<Exclude<Category, "all">, { label: string; icon: React.ReactNode }> = {
  kasbon: { label: "Kasbon", icon: <HandCoins className="h-5 w-5" /> },
  cuti: { label: "Cuti / Izin", icon: <CalendarClock className="h-5 w-5" /> },
  shift: { label: "Tukar Shift", icon: <BadgeCheck className="h-5 w-5" /> },
  insiden: { label: "Laporan Insiden", icon: <ShieldAlert className="h-5 w-5" /> },
  sos: { label: "SOS", icon: <Siren className="h-5 w-5" /> },
};

const leaveLabel = (t: string) => {
  const map: Record<string, string> = {
    izin: "Izin",
    cuti: "Cuti",
    sakit: "Sakit",
    dinas_luar: "Dinas Luar",
    tukar_shift: "Tukar Shift",
  };
  return map[t] || t;
};

export default function ApprovalPage() {
  const navigate = useNavigate();
  const { user, selectedCompanyId, selectedSiteId, timezone } = useAuth();
  const qc = useQueryClient();
  const [category, setCategory] = useState<Category>("all");

  const isApprover = Boolean(
    user && ["super_admin", "company_admin", "supervisor"].includes(user.role),
  );
  const isSupervisor = user?.role === "supervisor";
  const canFinalKasbon = Boolean(
    user && ["super_admin", "company_admin"].includes(user.role),
  );

  const companyParam = (base: string) => {
    const params = new URLSearchParams();
    if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
    if (selectedSiteId) params.set("siteId", String(selectedSiteId));
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  };

  const kasbonQuery = useQuery({
    queryKey: ["approval-kasbon", selectedCompanyId],
    enabled: isApprover,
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

  const pendingKasbon = useMemo(
    () =>
      (kasbonQuery.data?.kasbons || []).filter((k) =>
        ["pending", "supervisor_approved"].includes(k.status),
      ),
    [kasbonQuery.data],
  );
  const pendingLeaves = useMemo(
    () => (attendanceQuery.data?.leaves || []).filter((l) => l.status === "pending"),
    [attendanceQuery.data],
  );
  const pendingSwaps = useMemo(
    () => (shiftsQuery.data?.swaps || []).filter((s) => s.status === "pending"),
    [shiftsQuery.data],
  );
  const openIncidents = useMemo(
    () =>
      (incidentsQuery.data?.incidents || []).filter((i) =>
        ["dilaporkan", "diproses"].includes(i.status),
      ),
    [incidentsQuery.data],
  );
  const activeSos = useMemo(
    () =>
      (sosQuery.data?.sosAlerts || []).filter((s) =>
        ["active", "acknowledged", "en_route"].includes(s.status),
      ),
    [sosQuery.data],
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
    },
  });

  const busy = action.isPending;

  const approveKasbon = (id: number) =>
    action.mutate({
      path: `/api/kasbon/${id}`,
      body: { status: canFinalKasbon ? "approved" : "supervisor_approved" },
    });
  const rejectKasbon = (id: number) =>
    action.mutate({ path: `/api/kasbon/${id}`, body: { status: "rejected" } });

  const decideLeave = (id: number, status: "approved" | "rejected") =>
    action.mutate({ path: `/api/leaves/${id}`, body: { status } });

  const decideSwap = (id: number, status: "approved" | "rejected") =>
    action.mutate({ path: `/api/shifts/swaps/${id}`, body: { status } });

  const advanceIncident = (id: number, status: "diproses" | "selesai" | "ditutup") =>
    action.mutate({ path: `/api/incidents/${id}`, body: { status } });

  const updateSos = (id: number, status: "acknowledged" | "resolved") =>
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
      <span className="text-xs font-medium text-[var(--lp-ink-soft)]">{count} menunggu</span>
    </div>
  );

  const approveReject = (
    onApprove: () => void,
    onReject: () => void,
    approveLabel = "Setujui",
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
        <X className="h-4 w-4" /> Tolak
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
          <h1 className="text-lg font-bold text-[var(--lp-ink)]">Menu Approval</h1>
          <p className="mt-2 text-sm text-[var(--lp-ink-soft)]">
            Hanya atasan / supervisor / admin yang dapat mengakses persetujuan.
          </p>
          <button
            type="button"
            onClick={() => navigate("/dashboard")}
            className="mt-4 rounded-lg bg-[var(--lp-navy)] px-4 py-2 text-sm font-semibold text-white"
          >
            Kembali ke Dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="lp-approval-page space-y-4 p-3 pb-24">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate("/dashboard")}
          className="grid h-10 w-10 place-items-center rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)]"
          aria-label="Kembali"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex-1">
          <h1 className="text-lg font-bold text-[var(--lp-ink)]">Approval / Persetujuan</h1>
          <p className="text-xs text-[var(--lp-ink-soft)]">Semua pengajuan tim dalam satu menu</p>
        </div>
        <div className="rounded-lg bg-[var(--lp-alert-soft)] px-3 py-1.5 text-center">
          <div className="text-lg font-extrabold leading-none text-[var(--lp-alert-ink)]">{totalPending}</div>
          <div className="text-[10px] font-medium text-[var(--lp-alert-ink)]">menunggu</div>
        </div>
      </div>

      {/* Kategori */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {catButton(
          "all",
          "Semua",
          <Inbox className="h-5 w-5" />,
          totalPending,
        )}
        {(Object.keys(CATEGORY_META) as Array<Exclude<Category, "all">>).map((id) =>
          catButton(id, CATEGORY_META[id].label, CATEGORY_META[id].icon, counts[id]),
        )}
      </div>

      {action.isError ? (
        <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">
          {action.error instanceof Error ? action.error.message : "Gagal memproses persetujuan."}
        </p>
      ) : null}

      {/* SOS pertama (paling mendesak) */}
      {(category === "all" || category === "sos") && activeSos.length > 0 ? (
        <section>
          {sectionTitle("🚨 SOS Aktif", activeSos.length)}
          <div className="space-y-2">
            {activeSos.map((s) => (
              <div key={s.id} className={`${cardClass} border-l-4 border-l-red-500`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[var(--lp-ink)]">{s.guard_name}</p>
                    <p className={metaClass}>
                      {s.site_name} · {formatTimestampTz(s.created_at, timezone)}
                    </p>
                  </div>
                  <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold uppercase text-red-700">
                    {s.status === "active" ? "Baru" : s.status === "acknowledged" ? "Ditangani" : "Menuju Lokasi"}
                  </span>
                </div>
                <div className="mt-3 flex gap-2">
                  {s.status === "active" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => updateSos(s.id, "acknowledged")}
                      className="flex-1 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
                    >
                      Tangani
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => updateSos(s.id, "resolved")}
                    className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    Tandai Selesai
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Kasbon */}
      {(category === "all" || category === "kasbon") && (category === "kasbon" || pendingKasbon.length > 0) ? (
        <section>
          {sectionTitle("Kasbon", pendingKasbon.length)}
          <div className="space-y-2">
            {kasbonQuery.isLoading ? (
              <p className={metaClass}>Memuat…</p>
            ) : pendingKasbon.length === 0 ? (
              <p className={metaClass}>Tidak ada pengajuan kasbon.</p>
            ) : (
              pendingKasbon.map((k) => (
                <div key={k.id} className={cardClass}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--lp-ink)]">{k.full_name}</p>
                      <p className={metaClass}>
                        {rupiah(k.amount)} · {k.installments}× angsuran
                      </p>
                    </div>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
                      {k.status === "supervisor_approved" ? "ACC Atasan" : "Menunggu"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--lp-ink-soft)]">{k.reason}</p>
                  <p className="mt-1 text-[11px] text-[var(--lp-ink-soft)]">
                    {formatTimestampTz(k.created_at, timezone)}
                  </p>
                  {isSupervisor && k.status === "supervisor_approved" && !canFinalKasbon ? (
                    <p className="mt-2 text-xs text-[var(--lp-ink-soft)]">
                      Menunggu persetujuan final HRD/Admin.
                    </p>
                  ) : (
                    approveReject(
                      () => approveKasbon(k.id),
                      () => rejectKasbon(k.id),
                      canFinalKasbon ? "Setujui" : "ACC Atasan",
                    )
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}

      {/* Cuti / Izin */}
      {(category === "all" || category === "cuti") && (category === "cuti" || pendingLeaves.length > 0) ? (
        <section>
          {sectionTitle("Cuti / Izin", pendingLeaves.length)}
          <div className="space-y-2">
            {attendanceQuery.isLoading ? (
              <p className={metaClass}>Memuat…</p>
            ) : pendingLeaves.length === 0 ? (
              <p className={metaClass}>Tidak ada pengajuan cuti / izin.</p>
            ) : (
              pendingLeaves.map((l) => (
                <div key={l.id} className={cardClass}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--lp-ink)]">{l.full_name}</p>
                      <p className={metaClass}>
                        {leaveLabel(l.leave_type)} · {l.start_date} s/d {l.end_date}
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
          {sectionTitle("Tukar Shift", pendingSwaps.length)}
          <div className="space-y-2">
            {shiftsQuery.isLoading ? (
              <p className={metaClass}>Memuat…</p>
            ) : pendingSwaps.length === 0 ? (
              <p className={metaClass}>Tidak ada pengajuan tukar shift.</p>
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
          {sectionTitle("Laporan Insiden", openIncidents.length)}
          <div className="space-y-2">
            {incidentsQuery.isLoading ? (
              <p className={metaClass}>Memuat…</p>
            ) : openIncidents.length === 0 ? (
              <p className={metaClass}>Tidak ada insiden yang perlu ditindak lanjuti.</p>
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
                      {i.status === "diproses" ? "Diproses" : "Dilaporkan"}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-[var(--lp-ink-soft)]">{i.chronology}</p>
                  <div className="mt-3 flex gap-2">
                    {i.status === "dilaporkan" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => advanceIncident(i.id, "diproses")}
                        className="flex-1 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
                      >
                        Proses
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => advanceIncident(i.id, "selesai")}
                      className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      Tandai Selesai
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
          <p className="font-semibold text-[var(--lp-ink)]">Semua pengajuan sudah beres</p>
          <p className="text-sm text-[var(--lp-ink-soft)]">Tidak ada yang menunggu persetujuan.</p>
        </div>
      ) : null}

      <p className="pt-2 text-center text-xs text-[var(--lp-ink-soft)]">Cakra Guard™</p>
    </div>
  );
}
