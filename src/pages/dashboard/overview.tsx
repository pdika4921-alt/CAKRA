import { FITUR_KASBON } from "@/lib/fitur";
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bell,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Download,
  MessageSquareWarning,
  Printer,
  QrCode,
  ScanFace,
  Settings,
  Siren,
  UserCheck,
  Wallet,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ALL_ROLES, menuTersembunyi } from "@/lib/dashboard-nav";
import { downloadCsv } from "@/lib/file-export";
import { formatRupiah, formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { useApprovalSummary } from "@/lib/use-approval-summary";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import AttendanceIncidentDistribution from "@/components/dashboard/attendance-incident-distribution";
import { useBahasa } from "@/lib/bahasa";

interface OverviewResponse {
  kpis: {
    guardCount: number;
    onlineGuards: number;
    patrolCompliancePct: number;
    patrolTotal: number;
    openIncidents: number;
    activeSos: number;
    kasbonTotal: number;
  };
  attendanceStats: Array<{ status: string; count: number }>;
  incidentsByCategory: Array<{ category: string; count: number }>;
  weeklyTrend: Array<{ day: string; kepatuhan: number; kehadiran: number; insiden: number }>;
  recentAudit: Array<{
    id: number;
    actor_name: string;
    action: string;
    entity_type: string;
    details: string;
    created_at: string;
  }>;
}

function AndroidOverview({ data }: { data?: OverviewResponse }) {
  const navigate = useNavigate();
  const { t } = useBahasa();
  const { user } = useAuth();
  const approval = useApprovalSummary();
  const online = data ? `${data.kpis.onlineGuards}/${data.kpis.guardCount}` : "–/–";
  const compliance = data ? `${data.kpis.patrolCompliancePct}%` : "–";

  const secondaryActions = [
    {
      to: "/dashboard/approval",
      label: "Approval",
      icon: UserCheck,
      iconImage: "",
      roles: ["super_admin", "owner", "company_admin", "supervisor"],
    },
    { to: "/dashboard/chat", label: "Chat", icon: MessageSquareWarning, iconImage: "/gambar/ICONMENU/ikon_chat.png", roles: ALL_ROLES },
    { to: "/dashboard/incidents", label: t("dasbor.laporanInsiden"), icon: ClipboardList, iconImage: "/gambar/ICONMENU/ikon_laporan_insiden.png", roles: ALL_ROLES },
    {
      to: "/dashboard/shifts",
      label: t("dasbor.jadwalShift"),
      icon: CalendarDays,
      iconImage: "/gambar/ICONMENU/ikon_jadwal_shift.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "client"],
    },
    {
      to: "/dashboard/payroll",
      label: "Payroll",
      icon: Wallet,
      iconImage: "/gambar/ICONMENU/ikon_payroll.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
    },
    {
      to: "/dashboard/kasbon",
      label: "Kasbon",
      icon: Wallet,
      iconImage: "/gambar/ICONMENU/ikon_payroll.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
    },
    {
      to: "/dashboard/settings",
      label: t("dasbor.pengaturan"),
      icon: Settings,
      iconImage: "/gambar/ICONMENU/ikon_pengaturan.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor"],
    },
  ].filter((action) => !user || (action.roles.includes(user.role) && !menuTersembunyi(user.role, action.to)));

  return (
    <div
      className="lp-android-overview lp-home-cheerful"
      style={{ backgroundImage: 'url("/gambar/latar_bg1.jpg")' }}
    >
      {/* Header tunggal beserta tanggal dan jam ada di DashboardLayout. */}

      {/* Kartu Apel Sore */}
      <section className="lp-android-notice lp-home-apel" aria-labelledby="lp-android-apel-title">
        <span className="lp-home-apel-icon" aria-hidden="true"><Bell /></span>
        <div className="lp-home-apel-body">
          <h1 id="lp-android-apel-title">{t("dasbor.apelSore")}</h1>
          <p>{t("dasbor.apelSorePukul")}</p>
          <div className="lp-android-pills">
            <span className="lp-android-pill lp-android-pill--safe">{t("dasbor.pilOnline")} <strong>{online}</strong></span>
            <span className="lp-android-pill lp-android-pill--amber">{t("dasbor.pilPatroli")} <strong>{compliance}</strong></span>
          </div>
        </div>
      </section>

      {/* Banner Utama Absensi (Ungu) */}
      <button
        type="button"
        className="lp-home-absensi"
        onClick={() => navigate("/dashboard/attendance")}
        aria-label={t("dasbor.absensiWajahAria")}
      >
        <span className="lp-home-absensi-icon" aria-hidden="true">
          <img src="/gambar/ICONMENU/ikon_absensi.png" alt="" />
        </span>
        <span className="lp-home-absensi-copy">
          <strong className="lp-home-absensi-title">{t("dasbor.absensi")}</strong>
          <span className="lp-home-absensi-sub">{t("dasbor.absenWajah")}</span>
        </span>
        <ChevronRight className="lp-home-absensi-chevron" aria-hidden="true" />
      </button>

      {/* Dua Kartu Aksi Utama (Merah & Biru) */}
      <div className="lp-home-dual">
        <button
          type="button"
          className="lp-home-sos"
          onClick={() => navigate("/dashboard/monitoring")}
          aria-label={t("dasbor.sosBukaPetaAria")}
        >
          <span className="lp-home-sos-copy">
            <strong className="lp-home-sos-title">SOS</strong>
            <span className="lp-home-sos-sub">{t("dasbor.bukaPeta")}</span>
          </span>
          <span className="lp-home-sos-icon" aria-hidden="true">
            <img src="/gambar/ICONMENU/ikon_sos.png" alt="" />
          </span>
        </button>
        <button
          type="button"
          className="lp-home-patrol"
          onClick={() => navigate("/dashboard/patrols")}
          aria-label={t("dasbor.buatLaporanPatroli")}
        >
          <strong className="lp-home-patrol-title">{t("dasbor.buatLaporanPatroli")}</strong>
          <span className="lp-home-patrol-icon" aria-hidden="true">
            <img src="/gambar/ICONMENU/ikon_laporan_patroli.png" alt="" />
          </span>
        </button>
      </div>

      {/* Grid Menu Sekunder (3 Kolom seragam) */}
      <nav className="lp-android-menu-list" aria-label={t("dasbor.aksiCepat")}>
        <div className="lp-home-menu-grid">
          {secondaryActions.map((action) => {
            const Icon = action.icon;
            const pending = action.to === "/dashboard/approval" ? approval.summary.total : 0;
            return (
              <Link
                key={action.to}
                to={action.to}
                className={`lp-android-menu-card lp-home-menu-card ${
                  pending > 0 ? "is-attention" : ""
                }`}
              >
                <span className="lp-android-menu-icon lp-home-menu-icon" aria-hidden="true">
                  {action.iconImage ? <img src={action.iconImage} alt="" /> : <Icon />}
                </span>
                <span className="lp-android-menu-label">{action.label}</span>
                {pending > 0 ? (
                  <span
                    className="lp-home-menu-badge"
                    aria-label={t("dasbor.approvalMenunggu", { jumlah: pending })}
                  >
                    {pending}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default function OverviewPage() {
  const { t } = useBahasa();
  const { selectedCompanyId, selectedSiteId, timezone } = useAuth();
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["overview", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<OverviewResponse>(`/api/dashboard/overview?${params.toString()}`);
    },
  });

  const handleExportCsv = async () => {
    if (!data) return;
    setExporting(true);
    setExportNotice(null);
    try {
      const saved = await downloadCsv({
        filename: `rekap-dashboard-${new Date().toISOString().slice(0, 10)}.csv`,
        headers: ["Kategori", "Metrik", "Nilai", "Keterangan"],
        rows: [
          ["KPI", "Personel online", `${data.kpis.onlineGuards}/${data.kpis.guardCount}`, "GPS aktif"],
          ["KPI", "Kepatuhan patroli", `${data.kpis.patrolCompliancePct}%`, `${data.kpis.patrolTotal} checkpoint`],
          ["KPI", "Insiden terbuka", data.kpis.openIncidents, ""],
          ["KPI", "SOS aktif", data.kpis.activeSos, ""],
          ...(FITUR_KASBON ? [["KPI", "Saldo kasbon aktif", data.kpis.kasbonTotal, formatRupiah(data.kpis.kasbonTotal)]] : []),
          ...data.attendanceStats.map((x) => ["Absensi", x.status, x.count, ""]),
          ...data.incidentsByCategory.map((x) => ["Insiden", x.category, x.count, ""]),
          ...data.weeklyTrend.map((x) => [
            "Tren",
            x.day,
            x.kepatuhan,
            `Kehadiran ${x.kehadiran}, insiden ${x.insiden}`,
          ]),
          ...data.recentAudit.map((x) => [
            "Audit",
            x.action,
            x.details,
            `${x.actor_name} - ${formatTimestampTz(x.created_at, timezone)}`,
          ]),
        ],
        title: "Rekap Dashboard Cakra Guard",
      });
      setExportNotice({
        tone: "success",
        message: t("dasbor.eksporBerhasil", { berkas: saved.filename, lokasi: saved.location }),
      });
    } catch (exportError) {
      setExportNotice({
        tone: "error",
        message: t("dasbor.eksporGagal", {
          pesan: exportError instanceof Error ? exportError.message : t("dasbor.terjadiKesalahan"),
        }),
      });
    } finally {
      setExporting(false);
    }
  };

  if (IS_ANDROID_BUILD) {
    return <AndroidOverview data={data} />;
  }

  if (isLoading) {
    return (
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={`rounded-xl border border-[var(--lp-line)] h-20 bg-[var(--lp-surface)]`}
          />
        ))}
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-[var(--lp-alert-ink)]">
          {t("dasbor.gagalMemuatStatistik")}
        </CardContent>
      </Card>
    );
  }

  const gridStroke = "var(--lp-line)";
  const tickColor = "var(--lp-ink-soft)";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[var(--lp-ink)]">
            {t("dasbor.judulOperasional")}
          </h1>
          <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
            {t("dasbor.subOperasional")}
          </p>
        </div>
        <div className="no-print flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleExportCsv()}
            disabled={exporting}
          >
            <Download className="h-4 w-4" />
            <span>{exporting ? t("dasbor.menyiapkan") : t("dasbor.eksporExcel")}</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="h-4 w-4" />
            <span>{t("dasbor.cetakPdf")}</span>
          </Button>
        </div>
      </div>

      {exportNotice ? (
        <p className={`lp-download-note lp-download-note--${exportNotice.tone}`} role="status">
          {exportNotice.message}
        </p>
      ) : null}

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Card className="min-w-0">
          <CardHeader className="gap-0.5 p-3 pb-1.5">
            <CardDescription>{t("dasbor.personelOnline")}</CardDescription>
            <CardTitle className="font-mono text-base leading-tight tabular-nums sm:text-lg">
              {data.kpis.onlineGuards} / {data.kpis.guardCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 text-sm text-[var(--lp-safe-ink)]">
            {t("dasbor.gpsAktifSiap")}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="gap-0.5 p-3 pb-1.5">
            <CardDescription>{t("dasbor.kepatuhanPatroli")}</CardDescription>
            <CardTitle className="font-mono text-base leading-tight tabular-nums text-[var(--lp-safe-ink)] sm:text-lg">
              {data.kpis.patrolCompliancePct}%
            </CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 text-sm text-[var(--lp-ink-soft)]">
            {t("dasbor.checkpointTercatat", { jumlah: data.kpis.patrolTotal })}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="gap-0.5 p-3 pb-1.5">
            <CardDescription>{t("dasbor.insidenSos")}</CardDescription>
            <CardTitle className="font-mono text-base leading-tight tabular-nums text-[var(--lp-amber-ink)] sm:text-lg">
              {t("dasbor.insidenDanSos", { insiden: data.kpis.openIncidents, sos: data.kpis.activeSos })}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 text-sm text-[var(--lp-ink-soft)]">
            {t("dasbor.perluTindakLanjut")}
          </CardContent>
        </Card>

        {FITUR_KASBON ? (
        <Card className="min-w-0">
          <CardHeader className="gap-0.5 p-3 pb-1.5">
            <CardDescription>{t("dasbor.kasbonBerjalan")}</CardDescription>
            <CardTitle className="break-words font-mono text-base leading-tight tabular-nums sm:text-lg">
              {formatRupiah(data.kpis.kasbonTotal)}
            </CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 text-sm text-[var(--lp-ink-soft)]">
            {t("dasbor.potonganPayroll")}
          </CardContent>
        </Card>
        ) : null}
      </div>

      {/* Distribusi Status Absensi & Insiden — dua donut chart */}
      <AttendanceIncidentDistribution />

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-12">
          <CardHeader>
            <CardTitle>{t("dasbor.trenJudulWeb")}</CardTitle>
            <CardDescription>{t("dasbor.trenSub")}</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.weeklyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="day" stroke={tickColor} fontSize={14} />
                <YAxis domain={[70, 100]} stroke={tickColor} fontSize={14} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--lp-surface)",
                    borderColor: gridStroke,
                    fontSize: "14px",
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="kepatuhan"
                  name={t("dasbor.kepatuhanPersen")}
                  stroke="var(--lp-safe-ink)"
                  fill="var(--lp-safe-ink)"
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="kehadiran"
                  name={t("dasbor.kehadiranPersen")}
                  stroke="var(--lp-amber)"
                  fill="var(--lp-amber)"
                  fillOpacity={0.1}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {/* Audit Log Snapshot */}
      <Card>
        <CardHeader>
          <CardTitle>{t("dasbor.auditTerbaru")}</CardTitle>
          <CardDescription>{t("dasbor.auditSub", { zona: timezone })}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="divide-y divide-[var(--lp-line)]">
            {data.recentAudit.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-[var(--lp-ink)]">
                    {item.actor_name}
                  </span>
                  <span className="mx-2 text-[var(--lp-ink-soft)]">·</span>
                  <span className="font-mono text-[var(--lp-safe-ink)]">
                    {item.action}
                  </span>
                  <p className="mt-0.5 text-[var(--lp-ink-soft)]">
                    {item.details}
                  </p>
                </div>
                <span className="font-mono text-sm tabular-nums text-[var(--lp-ink-soft)]">
                  {formatTimestampTz(item.created_at, timezone)}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}