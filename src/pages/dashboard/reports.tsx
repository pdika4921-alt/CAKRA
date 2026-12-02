import React, { useMemo, useState } from "react";
import { BarChart3, ChevronDown, Download, FileText, Printer, Wallet } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { AndroidCompactCard, AndroidCompactItem, AndroidCompactList } from "@/components/dashboard/android-compact";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { formatRupiah, formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";

interface AttendanceLog { id: number; full_name: string; site_name: string; attendance_date: string; status: string; check_in_at: string; is_geofence_valid: number; }
interface IncidentRow { id: number; site_name: string; reporter_name: string; title: string; category: string; severity: string; status: string; occurred_at: string; }
interface PatrolLog { id: number; checkpoint_name: string; guard_name: string; site_name: string; scanned_at: string; status: string; }
interface SosAlert { id: number; guard_name: string; site_name: string; status: string; created_at: string; }
interface Kasbon { id: number; full_name: string; amount: number; status: string; created_at: string; remaining_balance?: number; }
interface AttendanceResponse { logs: AttendanceLog[]; }
interface IncidentsResponse { incidents: IncidentRow[]; }
interface PatrolResponse { logs: PatrolLog[]; }
interface MonitoringResponse { sosAlerts: SosAlert[]; }
interface PayrollResponse { kasbons: Kasbon[]; baseSalary?: number; }

type ReportType = "operational" | "payroll";

export default function ReportsPage() {
  const { selectedCompanyId, selectedSiteId, timezone } = useAuth();
  const [mode, setMode] = useState<"daily" | "monthly">("daily");
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7));
  const [reportType, setReportType] = useState<ReportType>("operational");
  const [logsOpen, setLogsOpen] = useState(false);

  const params = new URLSearchParams();
  if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
  if (selectedSiteId) params.set("siteId", String(selectedSiteId));
  const query = params.toString();

  const { data: attendanceData } = useQuery({ queryKey: ["reports-attendance", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<AttendanceResponse>(`/api/attendance?${query}`) });
  const { data: incidentsData } = useQuery({ queryKey: ["reports-incidents", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<IncidentsResponse>(`/api/incidents?${query}`) });
  const { data: patrolsData } = useQuery({ queryKey: ["reports-patrols", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<PatrolResponse>(`/api/patrols?${query}`) });
  const { data: monitoringData } = useQuery({ queryKey: ["reports-monitoring", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<MonitoringResponse>(`/api/monitoring/live?${query}`) });
  const { data: payrollData } = useQuery({ queryKey: ["reports-payroll", selectedCompanyId, selectedSiteId], queryFn: () => apiFetch<PayrollResponse>(`/api/payroll?${query}`) });

  const matchesPeriod = (value?: string) => Boolean(value) && (mode === "daily" ? value!.startsWith(selectedDate) : value!.startsWith(selectedMonth));
  const attendanceLogs = useMemo(() => (attendanceData?.logs || []).filter((x) => matchesPeriod(x.attendance_date || x.check_in_at)), [attendanceData, mode, selectedDate, selectedMonth]);
  const incidents = useMemo(() => (incidentsData?.incidents || []).filter((x) => matchesPeriod(x.occurred_at)), [incidentsData, mode, selectedDate, selectedMonth]);
  const patrolLogs = useMemo(() => (patrolsData?.logs || []).filter((x) => matchesPeriod(x.scanned_at)), [patrolsData, mode, selectedDate, selectedMonth]);
  const sosAlerts = useMemo(() => (monitoringData?.sosAlerts || []).filter((x) => matchesPeriod(x.created_at)), [monitoringData, mode, selectedDate, selectedMonth]);
  const kasbons = useMemo(() => (payrollData?.kasbons || []).filter((x) => matchesPeriod(x.created_at)), [payrollData, mode, selectedDate, selectedMonth]);
  const usedKasbon = kasbons.reduce((sum, x) => sum + Number(x.amount || 0), 0);
  const approvedKasbon = kasbons.filter((x) => x.status === "approved").reduce((sum, x) => sum + Number(x.amount || 0), 0);
  const kasbonLimit = Math.round(Number(payrollData?.baseSalary || 0) * 0.4);
  const reportPeriod = mode === "daily" ? selectedDate : selectedMonth;

  const metrics = [
    { label: "Absensi", value: attendanceLogs.length, detail: `${attendanceLogs.filter((x) => x.is_geofence_valid).length} dalam radius`, percent: Math.min(100, attendanceLogs.length * 10), tone: "navy" },
    { label: "Patroli", value: patrolLogs.length, detail: `${patrolLogs.filter((x) => x.status === "on_time").length} checkpoint selesai`, percent: Math.min(100, patrolLogs.length * 10), tone: "blue" },
    { label: "Insiden", value: incidents.length, detail: `${incidents.filter((x) => x.status === "resolved").length} ditindaklanjuti`, percent: Math.min(100, incidents.length * 15), tone: "amber" },
    { label: "SOS", value: sosAlerts.length, detail: "peringatan darurat", percent: Math.min(100, sosAlerts.length * 20), tone: "red" },
  ];
  const weekDays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
  const weekValues = weekDays.map((_, index) => [...attendanceLogs, ...patrolLogs, ...incidents].filter((item) => { const date = new Date("check_in_at" in item ? item.check_in_at : "scanned_at" in item ? item.scanned_at : item.occurred_at); return ((date.getDay() + 6) % 7) === index; }).length);
  const maxWeek = Math.max(1, ...weekValues);

  const downloadExcel = () => {
    const rows = reportType === "operational"
      ? [["Jenis", "Nama", "Site", "Waktu", "Status"], ...attendanceLogs.map((x) => ["Absensi", x.full_name, x.site_name, x.check_in_at, `${x.status} - ${x.is_geofence_valid ? "Dalam Radius" : "Luar Radius"}`]), ...patrolLogs.map((x) => ["Patroli", x.guard_name, x.site_name, x.scanned_at, x.status]), ...incidents.map((x) => ["Insiden", x.reporter_name, x.site_name, x.occurred_at, x.status]), ...sosAlerts.map((x) => ["SOS", x.guard_name, x.site_name, x.created_at, x.status])]
      : [["Nama", "Nominal Pengajuan", "Status", "Tanggal", "Sisa Saldo"], ...kasbons.map((x) => [x.full_name, x.amount, x.status, x.created_at, x.remaining_balance ?? 0])];
    const table = `<table border="1"><tr>${rows[0].map((cell) => `<th>${String(cell)}</th>`).join("")}</tr>${rows.slice(1).map((row) => `<tr>${row.map((cell) => `<td>${String(cell ?? "").replace(/[<&>]/g, "")}</td>`).join("")}</tr>`).join("")}</table>`;
    const blob = new Blob([`<html><head><meta charset="utf-8"></head><body><h2>Cakra Guard - ${reportType === "operational" ? "Laporan Operasional" : "Laporan Payroll & Kasbon"}</h2><p>Periode: ${reportPeriod}</p>${table}</body></html>`], { type: "application/vnd.ms-excel;charset=utf-8" });
    const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `cakra-guard-${reportType}-${reportPeriod}.xls`; link.click(); URL.revokeObjectURL(url);
  };

  return <div className={IS_ANDROID_BUILD ? "lp-reports-shell pb-28" : "space-y-4 pb-28"}>
    <div className="lp-reports-toolbar"><div><h1>{reportType === "operational" ? "Laporan Operasional" : "Laporan Payroll & Kasbon"}</h1><p>Rekapan {mode === "daily" ? "harian" : "bulanan"} site</p></div><div className="lp-report-actions"><Button variant="outline" size="sm" onClick={downloadExcel}><Download /> Excel</Button><Button variant="outline" size="sm" onClick={() => window.print()}><Printer /> PDF</Button></div></div>
    <section className="lp-report-type-toggle"><button className={reportType === "operational" ? "active" : ""} onClick={() => setReportType("operational")}>Operasional</button><button className={reportType === "payroll" ? "active" : ""} onClick={() => setReportType("payroll")}>Payroll &amp; Kasbon</button></section>
    <section className="lp-reports-controls"><div className="lp-reports-toggle"><button className={mode === "daily" ? "active" : ""} onClick={() => setMode("daily")}>Harian</button><button className={mode === "monthly" ? "active" : ""} onClick={() => setMode("monthly")}>Bulanan</button></div><Input type={mode === "daily" ? "date" : "month"} value={mode === "daily" ? selectedDate : selectedMonth} onChange={(e) => mode === "daily" ? setSelectedDate(e.target.value) : setSelectedMonth(e.target.value)} /></section>

    {reportType === "operational" ? <>
      <section className="lp-reports-card"><div className="lp-reports-card-title"><div><h2>Rekapan Aktivitas Periode</h2><p>Periode {reportPeriod}</p></div><BarChart3 /></div><div className="lp-report-metrics">{metrics.map((metric) => <div className="lp-report-metric" key={metric.label}><div className="lp-report-metric-top"><span>{metric.label}</span><strong>{metric.value}</strong></div><div className="lp-report-track"><i className={`lp-report-fill lp-report-fill--${metric.tone}`} style={{ width: `${Math.max(metric.percent, metric.value ? 5 : 0)}%` }} /></div><small>{metric.detail}</small></div>)}</div></section>
      <section className="lp-reports-card"><div className="lp-reports-card-title"><div><h2>{mode === "daily" ? "Distribusi Aktivitas Harian" : "Tren Rekapan Bulanan"}</h2><p>Perbandingan aktivitas periode terpilih</p></div></div><div className="lp-report-chart">{weekValues.map((value, index) => <div className="lp-report-column" key={weekDays[index]}><div className="lp-report-column-bar" style={{ height: `${Math.max(value ? 12 : 3, value / maxWeek * 100)}%` }}><span>{value || ""}</span></div><small>{weekDays[index]}</small></div>)}</div></section>
    </> : <section className="lp-reports-card lp-payroll-report-card"><div className="lp-reports-card-title"><div><h2>Rekap Payroll &amp; Kasbon</h2><p>{kasbons.length} transaksi pada periode terpilih</p></div><Wallet /></div><div className="lp-payroll-summary-grid"><div><strong>{formatRupiah(usedKasbon)}</strong><span>Total pengajuan kasbon</span></div><div><strong>{formatRupiah(approvedKasbon)}</strong><span>Total disetujui</span></div><div><strong>{formatRupiah(Math.max(0, kasbonLimit - usedKasbon))}</strong><span>Sisa batas kasbon</span></div></div><div className="lp-payroll-note">Payroll mingguan/bulanan ditampilkan sebagai rekap periode. Detail payroll final mengikuti data yang tersedia di sistem.</div></section>}

    <section className="lp-reports-log-card">
      <button className="lp-reports-log-head" onClick={() => setLogsOpen((open) => !open)} aria-expanded={logsOpen}>
        <span><h2>Rincian Log Periode</h2><p>{logsOpen ? "Klik untuk menyembunyikan rincian" : "Klik untuk melihat rincian agar halaman tetap ringkas"}</p></span>
        <ChevronDown className={logsOpen ? "is-open" : ""} />
      </button>
      {logsOpen && reportType === "operational" && (
        <AndroidCompactCard title="Absensi" description={`${attendanceLogs.length} log pada periode ini.`}>
          {attendanceLogs.length ? <AndroidCompactList label="Log absensi">{attendanceLogs.slice(0, 50).map((log) => <AndroidCompactItem key={log.id} title={log.full_name} meta={`${log.site_name} · ${log.attendance_date}`} summary={log.check_in_at ? `Check-in ${formatTimestampTz(log.check_in_at, timezone)}` : "—"} status={<StatusText tone={log.is_geofence_valid ? "emerald" : "amber"}>{log.status} · {log.is_geofence_valid ? "Dalam Radius" : "Luar Radius"}</StatusText>} />)}</AndroidCompactList> : <p className="py-2 text-sm text-[var(--lp-ink-soft)]">Belum ada data absensi.</p>}
        </AndroidCompactCard>
      )}
      {logsOpen && reportType === "payroll" && (
        <AndroidCompactCard title="Kasbon" description={`${kasbons.length} transaksi pada periode ini.`}>
          {kasbons.length ? <AndroidCompactList label="Log kasbon">{kasbons.slice(0, 50).map((item) => <AndroidCompactItem key={item.id} title={item.full_name} meta={`${item.status} · ${item.created_at}`} summary={formatRupiah(item.amount)} />)}</AndroidCompactList> : <p className="py-2 text-sm text-[var(--lp-ink-soft)]">Belum ada data kasbon.</p>}
        </AndroidCompactCard>
      )}
    </section>    {!IS_ANDROID_BUILD && <Card><CardContent>Grafik dan data laporan tersedia pada tampilan aplikasi.</CardContent></Card>}
  </div>;
}
