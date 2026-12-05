import React, { useMemo, useState } from "react";
import { BarChart3, ChevronDown, FileText, Wallet } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { AndroidCompactCard, AndroidCompactItem, AndroidCompactList } from "@/components/dashboard/android-compact";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { downloadPdf } from "@/lib/file-export";
import { formatRupiah, formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { createReportPdf, type ReportPdfSection } from "@/lib/report-pdf";

interface AttendanceLog {
  id: number;
  full_name: string;
  site_name: string;
  attendance_date: string;
  status: string;
  check_in_at: string;
  is_geofence_valid: number;
}
interface IncidentRow {
  id: number;
  site_name: string;
  reporter_name: string;
  title: string;
  category: string;
  severity: string;
  status: string;
  occurred_at: string;
}
interface PatrolLog {
  id: number;
  checkpoint_name: string;
  guard_name: string;
  site_name: string;
  scanned_at: string;
  status: string;
}
interface SosAlert {
  id: number;
  guard_name: string;
  site_name: string;
  status: string;
  created_at: string;
}
interface Kasbon {
  id: number;
  full_name: string;
  amount: number;
  approved_amount?: number | null;
  approved_installments?: number | null;
  status: string;
  created_at: string;
  remaining_balance?: number;
}
interface PayrollSlip {
  id: number;
  full_name: string;
  nik: string;
  base_salary: number;
  allowances: number;
  overtime_pay: number;
  late_deduction: number;
  bpjs_employee: number;
  pph21_ter: number;
  kasbon_deduction: number;
  net_salary: number;
}
interface AttendanceResponse {
  logs: AttendanceLog[];
}
interface IncidentsResponse {
  incidents: IncidentRow[];
}
interface PatrolResponse {
  logs: PatrolLog[];
}
interface MonitoringResponse {
  sosAlerts: SosAlert[];
}
interface PayrollResponse {
  kasbons: Kasbon[];
  slips?: PayrollSlip[];
  baseSalary?: number;
}

type ReportType = "operational" | "payroll";
type ReportMode = "daily" | "weekly" | "monthly";
type DownloadState = { tone: "success" | "error"; message: string } | null;

const MODE_LABELS: Record<ReportMode, string> = {
  daily: "Harian",
  weekly: "Mingguan",
  monthly: "Bulanan",
};

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Rentang Senin–Minggu yang memuat tanggal terpilih. */
function weekRangeFor(dateIso: string): { start: string; end: string } {
  const base = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(base.getTime())) {
    const today = new Date();
    return { start: toIsoDate(today), end: toIsoDate(today) };
  }
  const offset = (base.getDay() + 6) % 7; // Senin = 0
  const start = new Date(base);
  start.setDate(base.getDate() - offset);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { start: toIsoDate(start), end: toIsoDate(end) };
}

export default function ReportsPage() {
  const { selectedCompanyId, selectedSiteId, timezone } = useAuth();
  const [mode, setMode] = useState<ReportMode>("daily");
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7));
  const [reportType, setReportType] = useState<ReportType>("operational");
  const [logsOpen, setLogsOpen] = useState(false);
  const [downloading, setDownloading] = useState<"pdf" | null>(null);
  const [downloadState, setDownloadState] = useState<DownloadState>(null);

  const params = new URLSearchParams();
  if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
  if (selectedSiteId) params.set("siteId", String(selectedSiteId));
  const query = params.toString();

  const { data: attendanceData } = useQuery({ queryKey: ["reports-attendance", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<AttendanceResponse>(`/api/attendance?${query}`) });
  const { data: incidentsData } = useQuery({ queryKey: ["reports-incidents", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<IncidentsResponse>(`/api/incidents?${query}`) });
  const { data: patrolsData } = useQuery({ queryKey: ["reports-patrols", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<PatrolResponse>(`/api/patrols?${query}`) });
  const { data: monitoringData } = useQuery({ queryKey: ["reports-monitoring", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<MonitoringResponse>(`/api/monitoring/live?${query}`) });
  const { data: payrollData } = useQuery({ queryKey: ["reports-payroll", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<PayrollResponse>(`/api/payroll?${query}`) });

  const weekRange = weekRangeFor(selectedDate);
  const matchesPeriod = (value?: string) => {
    if (!value) return false;
    const day = value.slice(0, 10);
    if (mode === "daily") return day === selectedDate;
    if (mode === "weekly") return day >= weekRange.start && day <= weekRange.end;
    return value.startsWith(selectedMonth);
  };
  const periodKey = `${mode}-${selectedDate}-${selectedMonth}`;
  const attendanceLogs = useMemo(() => (attendanceData?.logs || []).filter((x) => matchesPeriod(x.attendance_date || x.check_in_at)), [attendanceData, periodKey]);
  const incidents = useMemo(() => (incidentsData?.incidents || []).filter((x) => matchesPeriod(x.occurred_at)), [incidentsData, periodKey]);
  const patrolLogs = useMemo(() => (patrolsData?.logs || []).filter((x) => matchesPeriod(x.scanned_at)), [patrolsData, periodKey]);
  const sosAlerts = useMemo(() => (monitoringData?.sosAlerts || []).filter((x) => matchesPeriod(x.created_at)), [monitoringData, periodKey]);
  const kasbons = useMemo(() => (payrollData?.kasbons || []).filter((x) => matchesPeriod(x.created_at)), [payrollData, periodKey]);
  const slips = payrollData?.slips || [];
  const usedKasbon = kasbons.reduce((sum, x) => sum + Number(x.amount || 0), 0);
  const approvedKasbon = kasbons
    .filter((x) => x.status === "approved" || x.status === "settled")
    .reduce((sum, x) => sum + Number(x.approved_amount || x.amount || 0), 0);
  const kasbonLimit = Math.round(Number(payrollData?.baseSalary || 0) * 0.4);
  const reportPeriod =
    mode === "daily"
      ? selectedDate
      : mode === "weekly"
        ? `${weekRange.start} s/d ${weekRange.end}`
        : selectedMonth;
  const reportPeriodKey =
    mode === "daily"
      ? selectedDate
      : mode === "weekly"
        ? `${weekRange.start}_${weekRange.end}`
        : selectedMonth;
  const reportTitle = reportType === "operational" ? "Laporan Operasional" : "Laporan Payroll & Kasbon";
  const filenameBase = `cakra-guard-${reportType}-${mode}-${reportPeriodKey}`;

  const metrics = [
    { label: "Absensi", value: attendanceLogs.length, detail: `${attendanceLogs.filter((x) => x.is_geofence_valid).length} dalam radius`, percent: Math.min(100, attendanceLogs.length * 10), tone: "navy" },
    { label: "Patroli", value: patrolLogs.length, detail: `${patrolLogs.filter((x) => x.status === "on_time").length} checkpoint selesai`, percent: Math.min(100, patrolLogs.length * 10), tone: "blue" },
    { label: "Insiden", value: incidents.length, detail: `${incidents.filter((x) => x.status === "resolved").length} ditindaklanjuti`, percent: Math.min(100, incidents.length * 15), tone: "amber" },
    { label: "SOS", value: sosAlerts.length, detail: "peringatan darurat", percent: Math.min(100, sosAlerts.length * 20), tone: "red" },
  ];
  const weekDays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
  const weekValues = weekDays.map((_, index) => [...attendanceLogs, ...patrolLogs, ...incidents].filter((item) => { const date = new Date("check_in_at" in item ? item.check_in_at : "scanned_at" in item ? item.scanned_at : item.occurred_at); return ((date.getDay() + 6) % 7) === index; }).length);
  const maxWeek = Math.max(1, ...weekValues);

  const operationalSections = (): ReportPdfSection[] => [
    {
      title: "Rekap Absensi",
      headers: ["Nama", "Site", "Tanggal", "Status", "Radius"],
      weights: [1.8, 1.5, 1.2, 1.2, 1],
      rows: attendanceLogs.map((x) => [
        x.full_name,
        x.site_name,
        x.check_in_at ? formatTimestampTz(x.check_in_at, timezone) : x.attendance_date,
        x.status,
        x.is_geofence_valid ? "Dalam radius" : "Luar radius",
      ]),
    },
    {
      title: "Rekap Patroli",
      headers: ["Petugas", "Checkpoint", "Site", "Waktu", "Status"],
      weights: [1.4, 1.6, 1.4, 1.4, 1],
      rows: patrolLogs.map((x) => [x.guard_name, x.checkpoint_name, x.site_name, formatTimestampTz(x.scanned_at, timezone), x.status]),
    },
    {
      title: "Rekap Insiden",
      headers: ["Judul", "Pelapor", "Site", "Waktu", "Status"],
      weights: [2, 1.2, 1.2, 1.4, 1],
      rows: incidents.map((x) => [x.title, x.reporter_name, x.site_name, formatTimestampTz(x.occurred_at, timezone), x.status]),
    },
    {
      title: "Rekap SOS",
      headers: ["Petugas", "Site", "Waktu", "Status"],
      weights: [1.4, 1.4, 1.4, 1],
      rows: sosAlerts.map((x) => [x.guard_name, x.site_name, formatTimestampTz(x.created_at, timezone), x.status]),
    },
  ];

  const payrollSections = (): ReportPdfSection[] => [
    {
      title: "Ringkasan Kasbon",
      headers: ["Keterangan", "Nilai"],
      weights: [2, 1],
      rows: [
        ["Total pengajuan kasbon", formatRupiah(usedKasbon)],
        ["Total kasbon disetujui", formatRupiah(approvedKasbon)],
        ["Batas kasbon (40% gaji pokok)", formatRupiah(kasbonLimit)],
        ["Sisa batas kasbon", formatRupiah(Math.max(0, kasbonLimit - usedKasbon))],
      ],
    },
    {
      title: "Rincian Kasbon",
      headers: ["Nama", "Pengajuan", "Disetujui", "Tenor", "Status", "Tanggal"],
      weights: [1.5, 1.1, 1.1, 0.7, 1, 1.3],
      rows: kasbons.map((x) => [
        x.full_name,
        formatRupiah(x.amount),
        x.approved_amount ? formatRupiah(x.approved_amount) : "-",
        x.approved_installments ? `${x.approved_installments}x` : "-",
        x.status,
        formatTimestampTz(x.created_at, timezone),
      ]),
    },
    {
      title: "Rekap Slip Gaji",
      headers: ["Nama", "NIK", "Pokok", "Tunjangan", "Lembur", "BPJS", "PPh 21", "Kasbon", "THP"],
      weights: [1.5, 1.1, 1, 1, 0.9, 0.9, 0.9, 0.9, 1.2],
      rows: slips.map((x) => [
        x.full_name,
        x.nik,
        formatRupiah(x.base_salary),
        formatRupiah(x.allowances),
        formatRupiah(x.overtime_pay),
        formatRupiah(x.bpjs_employee + x.late_deduction),
        formatRupiah(x.pph21_ter),
        formatRupiah(x.kasbon_deduction),
        formatRupiah(x.net_salary),
      ]),
    },
  ];

  const downloadReportPdf = async () => {
    setDownloading("pdf");
    setDownloadState(null);
    try {
      const blob = await createReportPdf({
        title: reportTitle,
        period: `${reportPeriod} (${MODE_LABELS[mode]})`,
        sections: reportType === "operational" ? operationalSections() : payrollSections(),
      });
      const saved = await downloadPdf({
        filename: `${filenameBase}.pdf`,
        blob,
        title: reportTitle,
      });
      setDownloadState({
        tone: "success",
        message: `${saved.filename} berhasil dibuat (${saved.location}). ${saved.shared ? "Dialog buka/simpan sudah dibuka." : "Buka lewat aplikasi PDF di perangkat."}`,
      });
    } catch (error) {
      setDownloadState({
        tone: "error",
        message: `Gagal membuat PDF: ${error instanceof Error ? error.message : "terjadi kesalahan"}`,
      });
    } finally {
      setDownloading(null);
    }
  };

  return <div className={IS_ANDROID_BUILD ? "lp-reports-shell pb-28" : "space-y-4 pb-28"}>
    {IS_ANDROID_BUILD ? (
      <AndroidTopBar
        title={reportTitle}
        subtitle={`Rekapan ${MODE_LABELS[mode].toLowerCase()} site`}
        actions={
          <button
            type="button"
            className="lp-topbar-action"
            onClick={() => void downloadReportPdf()}
            disabled={downloading !== null}
            aria-label="Unduh atau cetak laporan PDF"
          >
            <FileText aria-hidden="true" />
            <span>{downloading === "pdf" ? "Menyiapkan…" : "PDF"}</span>
          </button>
        }
      />
    ) : (
      <div className="lp-reports-toolbar"><div><h1>{reportTitle}</h1><p>Rekapan {MODE_LABELS[mode].toLowerCase()} site</p></div><div className="lp-report-actions"><Button variant="outline" size="sm" onClick={() => void downloadReportPdf()} disabled={downloading !== null}><FileText /> {downloading === "pdf" ? "Menyiapkan..." : "Unduh / Cetak PDF"}</Button></div></div>
    )}
    {downloadState ? <p className={`lp-download-note lp-download-note--${downloadState.tone}`} role="status">{downloadState.message}</p> : null}
    <section className="lp-report-type-toggle"><button className={reportType === "operational" ? "active" : ""} onClick={() => setReportType("operational")}>Operasional</button><button className={reportType === "payroll" ? "active" : ""} onClick={() => setReportType("payroll")}>Payroll &amp; Kasbon</button></section>
    <section className="lp-reports-controls"><div className="lp-reports-toggle"><button className={mode === "daily" ? "active" : ""} onClick={() => setMode("daily")}>Harian</button><button className={mode === "weekly" ? "active" : ""} onClick={() => setMode("weekly")}>Mingguan</button><button className={mode === "monthly" ? "active" : ""} onClick={() => setMode("monthly")}>Bulanan</button></div><Input type={mode === "monthly" ? "month" : "date"} value={mode === "monthly" ? selectedMonth : selectedDate} onChange={(e) => mode === "monthly" ? setSelectedMonth(e.target.value) : setSelectedDate(e.target.value)} /></section>
    {mode === "weekly" ? <p className="lp-report-period-note">Periode mingguan: {weekRange.start} s/d {weekRange.end}</p> : null}

    {reportType === "operational" ? <>
      <section className="lp-reports-card"><div className="lp-reports-card-title"><div><h2>Rekapan Aktivitas Periode</h2><p>Periode {reportPeriod}</p></div><BarChart3 /></div><div className="lp-report-metrics">{metrics.map((metric) => <div className="lp-report-metric" key={metric.label}><div className="lp-report-metric-top"><span>{metric.label}</span><strong>{metric.value}</strong></div><div className="lp-report-track"><i className={`lp-report-fill lp-report-fill--${metric.tone}`} style={{ width: `${Math.max(metric.percent, metric.value ? 5 : 0)}%` }} /></div><small>{metric.detail}</small></div>)}</div></section>
      <section className="lp-reports-card"><div className="lp-reports-card-title"><div><h2>{mode === "daily" ? "Distribusi Aktivitas Harian" : mode === "weekly" ? "Tren Aktivitas Mingguan" : "Tren Rekapan Bulanan"}</h2><p>Perbandingan aktivitas periode terpilih</p></div></div><div className="lp-report-chart">{weekValues.map((value, index) => <div className="lp-report-column" key={weekDays[index]}><div className="lp-report-column-bar" style={{ height: `${Math.max(value ? 12 : 3, value / maxWeek * 100)}%` }}><span>{value || ""}</span></div><small>{weekDays[index]}</small></div>)}</div></section>
    </> : <section className="lp-reports-card lp-payroll-report-card"><div className="lp-reports-card-title"><div><h2>Rekap Payroll &amp; Kasbon</h2><p>{kasbons.length} transaksi pada periode terpilih</p></div><Wallet /></div><div className="lp-payroll-summary-grid"><div><strong>{formatRupiah(usedKasbon)}</strong><span>Total pengajuan kasbon</span></div><div><strong>{formatRupiah(approvedKasbon)}</strong><span>Total disetujui</span></div><div><strong>{formatRupiah(Math.max(0, kasbonLimit - usedKasbon))}</strong><span>Sisa batas kasbon</span></div></div><div className="lp-payroll-note">Payroll mingguan/bulanan ditampilkan sebagai rekap periode. Detail payroll final mengikuti data yang tersedia di sistem.</div></section>}

    <section className="lp-reports-log-card">
      <button className="lp-reports-log-head" onClick={() => setLogsOpen((open) => !open)} aria-expanded={logsOpen}>
        <span><h2>Rincian Log Periode</h2><p>{logsOpen ? "Klik untuk menyembunyikan rincian" : "Klik untuk melihat rincian agar halaman tetap ringkas"}</p></span>
        <ChevronDown className={logsOpen ? "is-open" : ""} />
      </button>
      {logsOpen && reportType === "operational" && (
        <AndroidCompactCard title="Absensi" description={`${attendanceLogs.length} log pada periode ini.`}>
          {attendanceLogs.length ? <AndroidCompactList label="Log absensi">{attendanceLogs.slice(0, 50).map((log) => <AndroidCompactItem key={log.id} title={log.full_name} meta={`${log.site_name} - ${log.attendance_date}`} summary={log.check_in_at ? `Check-in ${formatTimestampTz(log.check_in_at, timezone)}` : "-"} status={<StatusText tone={log.is_geofence_valid ? "emerald" : "amber"}>{log.status} - {log.is_geofence_valid ? "Dalam Radius" : "Luar Radius"}</StatusText>} />)}</AndroidCompactList> : <p className="py-2 text-sm text-[var(--lp-ink-soft)]">Belum ada data absensi.</p>}
        </AndroidCompactCard>
      )}
      {logsOpen && reportType === "payroll" && (
        <AndroidCompactCard title="Kasbon" description={`${kasbons.length} transaksi pada periode ini.`}>
          {kasbons.length ? <AndroidCompactList label="Log kasbon">{kasbons.slice(0, 50).map((item) => <AndroidCompactItem key={item.id} title={item.full_name} meta={`${item.status} - ${item.created_at}`} summary={formatRupiah(item.approved_amount || item.amount)} />)}</AndroidCompactList> : <p className="py-2 text-sm text-[var(--lp-ink-soft)]">Belum ada data kasbon.</p>}
        </AndroidCompactCard>
      )}
    </section>
    {!IS_ANDROID_BUILD && <Card><CardContent>Grafik dan data laporan tersedia pada tampilan aplikasi.</CardContent></Card>}
  </div>;
}
