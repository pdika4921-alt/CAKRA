import { FITUR_KASBON } from "@/lib/fitur";
import { useMemo, useState } from "react";
import { AlertTriangle, BarChart3, ChevronDown, Eye, Footprints, Images, Route, Siren, UserCheck, Wallet } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { AndroidCompactCard, AndroidCompactItem, AndroidCompactList } from "@/components/dashboard/android-compact";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { ReportPreviewDialog, type ExportFormat } from "@/components/reports/report-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiFetch } from "@/lib/api";
import { lintasPt } from "@/lib/rbac";
import { useAuth } from "@/lib/auth-context";
import { downloadExcel, downloadPdf } from "@/lib/file-export";
import { formatRupiah, formatTimestampTz, type IndonesiaTimezone } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { ROUND_STATUS_LABEL, type RoundStatus } from "@/lib/patrol-rounds";
import {
  HARI_SINGKAT,
  hariKe,
  labelDariBulanIso,
  labelTanggalDenganHari,
} from "@/lib/tanggal-id";
import { createReportWorkbook } from "@/lib/report-excel";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";
import {
  createReportPdf,
  type ReportDocument,
  type ReportEvidence,
  type ReportPdfSection,
  type ReportSummaryItem,
} from "@/lib/report-pdf";

// ---------------------------------------------------------------------------
// Tipe data
// ---------------------------------------------------------------------------
interface PeriodAttendance {
  id: number;
  user_id: number;
  full_name: string;
  nik: string;
  site_name: string;
  attendance_date: string;
  status: string;
  check_in_at: string | null;
  check_out_at: string | null;
  is_geofence_valid: number;
  distance_m: number | null;
  correction_note: string | null;
}
interface PeriodPatrol {
  id: number;
  user_id: number;
  checkpoint_id: number;
  checkpoint_name: string;
  checkpoint_code: string;
  guard_name: string;
  site_name: string;
  scanned_at: string;
  distance_m: number;
  photo_url: string | null;
  /** JSON array hingga 3 foto kondisi (laporan patroli baru). */
  photo_urls?: string | null;
  notes: string | null;
  status: string;
}

/** Semua foto satu scan patroli; data lama hanya punya photo_url. */
function fotoPatroli(p: { photo_url: string | null; photo_urls?: string | null }): string[] {
  try {
    const list = JSON.parse(p.photo_urls || "[]");
    if (Array.isArray(list) && list.length) return list.filter((u): u is string => typeof u === "string");
  } catch {
    /* data lama */
  }
  return p.photo_url ? [p.photo_url] : [];
}
interface PeriodRound {
  id: number;
  kind: "scheduled" | "command";
  local_day: string;
  shift_label: string;
  round_no: number;
  round_total: number;
  planned_start: string;
  status: RoundStatus;
  scanned_count: number;
  total_count: number;
  completed_at: string | null;
  site_name: string;
  assigned_name: string | null;
}
interface PeriodIncident {
  id: number;
  title: string;
  category: string;
  severity: string;
  status: string;
  chronology: string;
  witnesses: string | null;
  photos: string[];
  occurred_at: string;
  reporter_name: string;
  assignee_name: string | null;
  site_name: string;
}
interface PeriodSos {
  id: number;
  status: string;
  note: string | null;
  created_at: string;
  acknowledged_by_name: string | null;
  resolved_by_name: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  guard_name: string;
  site_name: string;
}
interface PeriodReportResponse {
  company: { name: string; address: string | null } | null;
  site: { name: string; address: string } | null;
  attendance: PeriodAttendance[];
  patrols: PeriodPatrol[];
  rounds: PeriodRound[];
  incidents: PeriodIncident[];
  sos: PeriodSos[];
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

/*
 * MODE_LABELS, PATROL_STATUS, SEVERITY dan SOS_STATUS di atas/bawah ini dipakai
 * untuk ISI dokumen PDF/Excel resmi (tetap Bahasa Indonesia). Teks di LAYAR
 * memakai kunci kamus di bawah dan diterjemahkan saat render.
 */
const MODE_KUNCI: Record<ReportMode, KunciTeks> = {
  daily: "laporan.harian",
  weekly: "laporan.mingguan",
  monthly: "laporan.bulanan",
};
const MODE_KUNCI_KECIL: Record<ReportMode, KunciTeks> = {
  daily: "laporan.harianKecil",
  weekly: "laporan.mingguanKecil",
  monthly: "laporan.bulananKecil",
};
const PATROL_STATUS_KUNCI: Record<string, KunciTeks> = {
  on_time: "laporan.patroliTepat",
  late: "laporan.patroliTerlambat",
  out_of_radius: "laporan.patroliLuarRadius",
};
const SEVERITY_KUNCI: Record<string, KunciTeks> = {
  low: "laporan.tingkatRendah",
  medium: "laporan.tingkatSedang",
  high: "laporan.tingkatTinggi",
  critical: "laporan.tingkatKritis",
};

const TZ_OFFSET_HOURS: Record<IndonesiaTimezone, number> = { WIB: 7, WITA: 8, WIT: 9 };

const PATROL_STATUS: Record<string, string> = {
  on_time: "Tepat waktu",
  late: "Terlambat",
  out_of_radius: "Di luar radius",
};
const SEVERITY: Record<string, string> = { low: "Rendah", medium: "Sedang", high: "Tinggi", critical: "Kritis" };
const SOS_STATUS: Record<string, string> = {
  active: "Aktif",
  acknowledged: "Diterima",
  en_route: "Menuju lokasi",
  resolved: "Selesai",
};
const capitalize = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : "-");

// ---------------------------------------------------------------------------
// Helper periode
// ---------------------------------------------------------------------------
function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Rentang tanggal lokal (inklusif) dan daftar harinya. */
function periodRange(mode: ReportMode, date: string, month: string): { start: string; end: string; days: string[] } {
  let start = date;
  let end = date;
  if (mode === "weekly") {
    const base = new Date(`${date}T00:00:00Z`);
    const offset = Number.isNaN(base.getTime()) ? 0 : (base.getUTCDay() + 6) % 7; // Senin = 0
    start = addDaysIso(date, -offset);
    end = addDaysIso(start, 6);
  } else if (mode === "monthly") {
    const [y, m] = month.split("-").map(Number);
    start = `${month}-01`;
    end = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  }
  const days: string[] = [];
  for (let d = start; d <= end && days.length < 32; d = addDaysIso(d, 1)) days.push(d);
  return { start, end, days };
}

const toSqlUtc = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

function parseServerTime(ts: string): number {
  return Date.parse(ts.includes("T") ? ts : `${ts.replace(" ", "T")}Z`);
}

/** Tanggal lokal (zona site) dari timestamp UTC server "YYYY-MM-DD HH:MM:SS". */
function localDayOf(ts: string | null | undefined, offsetH: number): string {
  if (!ts) return "";
  const ms = parseServerTime(ts);
  if (Number.isNaN(ms)) return ts.slice(0, 10);
  return new Date(ms + offsetH * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Modul 5: nama hari & bulan diambil dari tanggal-id.ts, bukan dari salinan
 * array di berkas ini. Dulu label bulan dibuat dengan `"Agustus".slice(0, 3)`
 * — cara memotong yang kebetulan benar untuk nama Indonesia, tapi akan
 * menghasilkan potongan salah begitu ada nama yang singkatannya tidak sama
 * dengan tiga huruf pertamanya. Label PDF/Excel memakai fungsi yang sama.
 */
function formatDayLabel(iso: string): string {
  try {
    return labelTanggalDenganHari(iso);
  } catch {
    return iso;
  }
}

function formatPeriodLabel(mode: ReportMode, start: string, end: string, month: string): string {
  if (mode === "daily") return formatDayLabel(start);
  if (mode === "monthly") return labelDariBulanIso(month);
  return `${formatDayLabel(start)} s/d ${formatDayLabel(end)}`;
}

/** Label periode untuk LAYAR saat bahasa bukan Indonesia (dokumen tetap memakai formatPeriodLabel). */
function formatPeriodLabelIntl(mode: ReportMode, start: string, end: string, month: string, locale: string): string {
  const day = (iso: string) => {
    const d = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  };
  if (mode === "daily") return day(start);
  if (mode === "monthly") {
    const d = new Date(`${month}-01T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? month : d.toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  }
  return `${day(start)} – ${day(end)}`;
}

// ---------------------------------------------------------------------------
// Halaman
// ---------------------------------------------------------------------------
export default function ReportsPage() {
  const { user, selectedCompanyId: ptHeader, selectedSiteId: siteHeader, timezone, sites, companies } = useAuth();
  /*
    Saringan PT & site laporan agar pemantauan lebih teliti. Akun lintas PT
    (Super Admin, Pemantau) memilih PT dan site; peran lain memilih site di
    PT-nya sendiri. Server tetap mengunci PT untuk akun PT.
  */
  const saringPtBoleh = lintasPt(user?.role);
  const [saringPt, setSaringPt] = useState<number | null>(null);
  const [saringSite, setSaringSite] = useState<number | null>(siteHeader);
  const selectedCompanyId = saringPtBoleh ? saringPt ?? ptHeader : ptHeader;
  const selectedSiteId = saringSite;
  const siteSaringan = sites.filter((st) => !selectedCompanyId || st.company_id === selectedCompanyId);
  const { t, bahasa, locale } = useBahasa();
  const [mode, setMode] = useState<ReportMode>("daily");
  const [selectedDate, setSelectedDate] = useState(toIsoDate(new Date()));
  const [selectedMonth, setSelectedMonth] = useState(toIsoDate(new Date()).slice(0, 7));
  const [reportType, setReportType] = useState<ReportType>("operational");
  const [logsOpen, setLogsOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [downloadState, setDownloadState] = useState<DownloadState>(null);

  const tz: IndonesiaTimezone = timezone || "WIB";
  const offsetH = TZ_OFFSET_HOURS[tz] ?? 7;
  const range = useMemo(() => periodRange(mode, selectedDate, selectedMonth), [mode, selectedDate, selectedMonth]);
  const periodLabel = formatPeriodLabel(mode, range.start, range.end, selectedMonth);
  const periodLabelUi =
    bahasa === "id" ? periodLabel : formatPeriodLabelIntl(mode, range.start, range.end, selectedMonth, locale);

  const scopeParams = new URLSearchParams();
  if (selectedCompanyId) scopeParams.set("companyId", String(selectedCompanyId));
  if (selectedSiteId) scopeParams.set("siteId", String(selectedSiteId));

  const periodParams = new URLSearchParams(scopeParams);
  const [sy, sm, sd] = range.start.split("-").map(Number);
  const [ey, em, ed] = range.end.split("-").map(Number);
  periodParams.set("dateFrom", range.start);
  periodParams.set("dateTo", range.end);
  periodParams.set("fromUtc", toSqlUtc(Date.UTC(sy, sm - 1, sd, 0, 0, 0) - offsetH * 3_600_000));
  periodParams.set("toUtc", toSqlUtc(Date.UTC(ey, em - 1, ed, 23, 59, 59) - offsetH * 3_600_000));

  const periodQuery = useQuery({
    queryKey: ["reports-period", selectedCompanyId, selectedSiteId, range.start, range.end, tz],
    queryFn: () => apiFetch<PeriodReportResponse>(`/api/reports/period?${periodParams.toString()}`),
    enabled: reportType === "operational",
  });
  const { data: payrollData } = useQuery({
    queryKey: ["reports-payroll", selectedCompanyId, selectedSiteId],
    queryFn: () => apiFetch<PayrollResponse>(`/api/payroll?${scopeParams.toString()}`),
    enabled: reportType === "payroll",
  });

  const data = periodQuery.data;
  const attendance = data?.attendance ?? [];
  const patrols = data?.patrols ?? [];
  const rounds = data?.rounds ?? [];
  const incidents = data?.incidents ?? [];
  const sosAlerts = data?.sos ?? [];

  const siteName = data?.site?.name || sites.find((s) => s.id === selectedSiteId)?.name || "Semua site";
  const organization = [data?.company?.name, siteName].filter(Boolean).join(" - ");

  // ----- Statistik operasional -----
  const stats = useMemo(() => {
    const late = attendance.filter((x) => x.status === "terlambat").length;
    const inRadius = attendance.filter((x) => x.is_geofence_valid).length;
    // Pos selesai = checkpoint unik per hari (scan ulang di pos yang sama tidak dihitung dua kali).
    const patrolPoints = new Set(patrols.map((p) => `${localDayOf(p.scanned_at, offsetH)}-${p.checkpoint_id}`)).size;
    const outRadius = patrols.filter((p) => p.status === "out_of_radius").length;
    const roundsDone = rounds.filter((r) => r.status === "done" || r.status === "late").length;
    const roundsMissed = rounds.filter((r) => r.status === "missed" || r.status === "partial").length;
    const incidentsOpen = incidents.filter((i) => i.status !== "selesai" && i.status !== "ditutup").length;
    const sosResolved = sosAlerts.filter((s) => s.status === "resolved").length;
    const evidenceCount =
      patrols.reduce((sum, p) => sum + fotoPatroli(p).length, 0) + incidents.reduce((sum, i) => sum + i.photos.length, 0);
    return { late, inRadius, patrolPoints, outRadius, roundsDone, roundsMissed, incidentsOpen, sosResolved, evidenceCount };
  }, [attendance, patrols, rounds, incidents, sosAlerts, offsetH]);

  const compliance = rounds.length ? Math.round((stats.roundsDone / rounds.length) * 100) : null;

  // ----- Grafik: per 4 jam (harian), per hari (mingguan), per minggu (bulanan) -----
  const chart = useMemo(() => {
    const items = [
      ...attendance.map((x) => x.check_in_at),
      ...patrols.map((x) => x.scanned_at),
      ...incidents.map((x) => x.occurred_at),
      ...sosAlerts.map((x) => x.created_at),
    ].filter(Boolean) as string[];
    if (mode === "daily") {
      const labels = ["00", "04", "08", "12", "16", "20"];
      const values = labels.map(() => 0);
      items.forEach((ts) => {
        const ms = parseServerTime(ts) + offsetH * 3_600_000;
        if (!Number.isNaN(ms)) values[Math.floor(new Date(ms).getUTCHours() / 4)] += 1;
      });
      return { labels: labels.map((h) => `${h}:00`), values };
    }
    if (mode === "weekly") {
      const values = range.days.map((day) => items.filter((ts) => localDayOf(ts, offsetH) === day).length);
      return {
        labels: range.days.map((day) =>
          bahasa === "id"
            ? HARI_SINGKAT[hariKe(day)]
            : new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" }),
        ),
        values,
      };
    }
    const weeks = Math.max(1, Math.ceil(range.days.length / 7));
    const values = Array.from({ length: weeks }, () => 0);
    items.forEach((ts) => {
      const day = Number(localDayOf(ts, offsetH).slice(8, 10));
      if (day) values[Math.min(weeks - 1, Math.floor((day - 1) / 7))] += 1;
    });
    return { labels: values.map((_, i) => t("laporan.mingguKe", { n: i + 1 })), values };
  }, [attendance, patrols, incidents, sosAlerts, mode, range, offsetH, bahasa, locale, t]);
  const maxChart = Math.max(1, ...chart.values);

  // ----- Dokumen laporan operasional -----
  const buildOperationalDoc = (): ReportDocument => {
    const summary: ReportSummaryItem[] = [
      { label: "Absensi", value: attendance.length, detail: `${stats.late} terlambat - ${stats.inRadius} dalam radius` },
      { label: "Scan Patroli", value: patrols.length, detail: `${stats.patrolPoints} pos selesai - ${stats.outRadius} luar radius` },
      {
        label: "Kepatuhan Ronde",
        value: compliance === null ? "-" : `${compliance}%`,
        detail: `${stats.roundsDone}/${rounds.length} ronde - ${stats.roundsMissed} terlewat`,
      },
      { label: "Insiden", value: incidents.length, detail: `${stats.incidentsOpen} belum selesai` },
      { label: "SOS", value: sosAlerts.length, detail: `${stats.sosResolved} ditangani` },
      { label: "Bukti Foto", value: stats.evidenceCount, detail: "patroli & insiden" },
      { label: "Personel Aktif", value: new Set(attendance.map((a) => a.user_id)).size, detail: "melakukan absensi" },
      { label: "Jumlah Hari", value: range.days.length, detail: `${range.start} s/d ${range.end}` },
    ];

    const sections: ReportPdfSection[] = [];

    if (mode !== "daily") {
      sections.push({
        title: "Rekap Harian",
        note: "Jumlah aktivitas per hari pada periode laporan.",
        headers: ["Tanggal", "Absensi", "Terlambat", "Scan Patroli", "Ronde Selesai", "Insiden", "SOS"],
        weights: [1.8, 0.9, 0.9, 1, 1.1, 0.9, 0.7],
        rows: range.days.map((day) => {
          const dayRounds = rounds.filter((r) => r.local_day === day);
          return [
            formatDayLabel(day),
            attendance.filter((a) => a.attendance_date === day).length,
            attendance.filter((a) => a.attendance_date === day && a.status === "terlambat").length,
            patrols.filter((p) => localDayOf(p.scanned_at, offsetH) === day).length,
            dayRounds.length
              ? `${dayRounds.filter((r) => r.status === "done" || r.status === "late").length}/${dayRounds.length}`
              : "-",
            incidents.filter((i) => localDayOf(i.occurred_at, offsetH) === day).length,
            sosAlerts.filter((s) => localDayOf(s.created_at, offsetH) === day).length,
          ];
        }),
      });

      const people = new Map<string, { hadir: number; terlambat: number; lain: number; scan: number; insiden: number }>();
      const person = (name: string) => {
        if (!people.has(name)) people.set(name, { hadir: 0, terlambat: 0, lain: 0, scan: 0, insiden: 0 });
        return people.get(name)!;
      };
      attendance.forEach((a) => {
        const p = person(a.full_name);
        if (a.status === "hadir" || a.status === "lembur") p.hadir += 1;
        else if (a.status === "terlambat") p.terlambat += 1;
        else p.lain += 1;
      });
      patrols.forEach((x) => {
        person(x.guard_name).scan += 1;
      });
      incidents.forEach((x) => {
        person(x.reporter_name).insiden += 1;
      });
      sections.push({
        title: "Rekap per Petugas",
        headers: ["Petugas", "Hadir", "Terlambat", "Izin/Sakit/Alpa", "Scan Patroli", "Lapor Insiden"],
        weights: [2, 0.8, 0.9, 1.2, 1, 1],
        rows: [...people.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([name, p]) => [name, p.hadir, p.terlambat, p.lain, p.scan, p.insiden]),
      });
    }

    sections.push(
      {
        title: "Rekap Absensi",
        headers: ["Tanggal", "Nama", "Site", "Masuk", "Keluar", "Status", "Radius"],
        weights: [1.1, 1.6, 1.3, 1.5, 1.5, 0.9, 0.9],
        rows: attendance.map((x) => [
          x.attendance_date,
          x.full_name,
          x.site_name,
          formatTimestampTz(x.check_in_at, tz, "id-ID"),
          formatTimestampTz(x.check_out_at, tz, "id-ID"),
          capitalize(x.status),
          x.is_geofence_valid ? "Dalam" : "Luar",
        ]),
      },
      {
        title: "Rekap Patroli (Scan Checkpoint)",
        headers: ["Waktu", "Petugas", "Pos", "Status", "Catatan", "Foto"],
        weights: [1.5, 1.4, 1.7, 1, 2, 0.6],
        rows: patrols.map((x) => [
          formatTimestampTz(x.scanned_at, tz, "id-ID"),
          x.guard_name,
          `${x.checkpoint_code} - ${x.checkpoint_name}`,
          PATROL_STATUS[x.status] ?? x.status,
          x.notes || "-",
          fotoPatroli(x).length ? `${fotoPatroli(x).length} foto` : "-",
        ]),
      },
      {
        title: "Kepatuhan Ronde Patroli",
        headers: ["Tanggal", "Ronde", "Shift", "Petugas", "Pos", "Status"],
        weights: [1.1, 1.2, 1, 1.5, 0.8, 1.2],
        rows: rounds.map((r) => [
          r.local_day,
          r.kind === "command" ? "Perintah patroli" : `Ronde ${r.round_no}/${r.round_total}`,
          r.shift_label,
          r.assigned_name || "Semua petugas",
          `${r.scanned_count}/${r.total_count}`,
          ROUND_STATUS_LABEL[r.status] ?? r.status,
        ]),
      },
      {
        title: "Rekap Insiden",
        headers: ["Waktu", "Judul", "Kategori", "Tingkat", "Pelapor", "Status", "Kronologi", "Foto"],
        weights: [1.3, 1.4, 1, 0.8, 1.1, 0.9, 2.2, 0.5],
        rows: incidents.map((x) => [
          formatTimestampTz(x.occurred_at, tz, "id-ID"),
          x.title,
          x.category,
          SEVERITY[x.severity] ?? x.severity,
          x.reporter_name,
          capitalize(x.status),
          x.chronology,
          x.photos.length,
        ]),
      },
      {
        title: "Rekap SOS",
        headers: ["Waktu", "Petugas", "Site", "Status", "Ditangani oleh", "Catatan"],
        weights: [1.4, 1.3, 1.2, 1, 1.3, 2],
        rows: sosAlerts.map((x) => [
          formatTimestampTz(x.created_at, tz, "id-ID"),
          x.guard_name,
          x.site_name,
          SOS_STATUS[x.status] ?? x.status,
          x.resolved_by_name || x.acknowledged_by_name || "-",
          x.resolution_note || x.note || "-",
        ]),
      },
    );

    const evidence: ReportEvidence[] = [
      ...incidents.flatMap((i) =>
        i.photos.map((url) => ({
          url,
          group: "Insiden",
          caption: `Insiden #${i.id} - ${i.title} - ${i.reporter_name} - ${formatTimestampTz(i.occurred_at, tz, "id-ID")}`,
        })),
      ),
      ...patrols.flatMap((p) => {
        const fotos = fotoPatroli(p);
        return fotos.map((url, i) => ({
          url,
          group: "Patroli",
          caption: `Pos ${p.checkpoint_code} ${p.checkpoint_name}${fotos.length > 1 ? ` (foto ${i + 1}/${fotos.length})` : ""} - ${p.guard_name} - ${formatTimestampTz(p.scanned_at, tz, "id-ID")}${
            p.notes ? ` - ${p.notes}` : ""
          }`,
        }));
      }),
    ];

    return {
      title: `Laporan Operasional ${MODE_LABELS[mode]}`,
      period: periodLabel,
      organization,
      generatedAt: formatTimestampTz(new Date().toISOString(), tz, "id-ID"),
      summary,
      sections,
      evidence,
    };
  };

  // ----- Dokumen payroll -----
  const kasbons = useMemo(
    () =>
      (payrollData?.kasbons || []).filter((x) => {
        const day = localDayOf(x.created_at, offsetH);
        return day >= range.start && day <= range.end;
      }),
    [payrollData, range, offsetH],
  );
  const slips = payrollData?.slips || [];
  const usedKasbon = kasbons.reduce((sum, x) => sum + Number(x.amount || 0), 0);
  const approvedKasbon = kasbons
    .filter((x) => x.status === "approved" || x.status === "settled")
    .reduce((sum, x) => sum + Number(x.approved_amount || x.amount || 0), 0);
  const kasbonLimit = Math.round(Number(payrollData?.baseSalary || 0) * 0.4);

  const buildPayrollDoc = (): ReportDocument => ({
    title: `${FITUR_KASBON ? "Laporan Payroll & Kasbon" : "Laporan Payroll"} ${MODE_LABELS[mode]}`,
    period: periodLabel,
    organization: siteName,
    generatedAt: formatTimestampTz(new Date().toISOString(), tz, "id-ID"),
    summary: !FITUR_KASBON ? [
      { label: "Slip Gaji", value: String(slips.length) },
      { label: "Total THP", value: formatRupiah(slips.reduce((s, x) => s + Number(x.net_salary || 0), 0)) },
    ] : [
      { label: "Pengajuan Kasbon", value: formatRupiah(usedKasbon), detail: `${kasbons.length} transaksi` },
      { label: "Kasbon Disetujui", value: formatRupiah(approvedKasbon) },
      { label: "Batas Kasbon", value: formatRupiah(kasbonLimit), detail: "40% gaji pokok" },
      { label: "Sisa Batas", value: formatRupiah(Math.max(0, kasbonLimit - usedKasbon)) },
    ],
    sections: [
      ...(FITUR_KASBON ? [{
        title: "Rincian Kasbon",
        headers: ["Nama", "Pengajuan", "Disetujui", "Tenor", "Status", "Tanggal"],
        weights: [1.5, 1.1, 1.1, 0.7, 1, 1.3],
        rows: kasbons.map((x) => [
          x.full_name,
          formatRupiah(x.amount),
          x.approved_amount ? formatRupiah(x.approved_amount) : "-",
          x.approved_installments ? `${x.approved_installments}x` : "-",
          capitalize(x.status),
          formatTimestampTz(x.created_at, tz, "id-ID"),
        ]),
      }] : []),
      {
        title: "Rekap Slip Gaji",
        headers: ["Nama", "NIK", "Pokok", "Tunjangan", "Lembur", "BPJS", "PPh 21", ...(FITUR_KASBON ? ["Kasbon"] : []), "THP"],
        weights: [1.5, 1.1, 1, 1, 0.9, 0.9, 0.9, ...(FITUR_KASBON ? [0.9] : []), 1.2],
        rows: slips.map((x) => [
          x.full_name,
          x.nik,
          formatRupiah(x.base_salary),
          formatRupiah(x.allowances),
          formatRupiah(x.overtime_pay),
          formatRupiah(x.bpjs_employee + x.late_deduction),
          formatRupiah(x.pph21_ter),
          ...(FITUR_KASBON ? [formatRupiah(x.kasbon_deduction)] : []),
          formatRupiah(x.net_salary),
        ]),
      },
    ],
  });

  const previewLoading = reportType === "operational" ? periodQuery.isLoading : !payrollData;
  const reportDoc = useMemo(
    () => (previewLoading ? null : reportType === "operational" ? buildOperationalDoc() : buildPayrollDoc()),
    // Dokumen dibangun ulang saat data atau periode berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewLoading, reportType, data, payrollData, mode, range, tz, organization],
  );

  const filenameBase = `cakra-guard-${reportType === "operational" ? "operasional" : "payroll"}-${MODE_LABELS[mode].toLowerCase()}-${
    mode === "monthly" ? selectedMonth : mode === "weekly" ? `${range.start}_${range.end}` : range.start
  }`;

  const openPreview = () => {
    setDownloadState(null);
    setProgress(null);
    setPreviewOpen(true);
  };

  const download = async (format: ExportFormat) => {
    if (!reportDoc) return;
    setBusy(format);
    setDownloadState(null);
    try {
      const saved =
        format === "pdf"
          ? await downloadPdf({
              filename: `${filenameBase}.pdf`,
              blob: await createReportPdf(reportDoc, { onProgress: setProgress }),
              title: reportDoc.title,
            })
          : await downloadExcel({
              filename: `${filenameBase}.xlsx`,
              blob: await createReportWorkbook(reportDoc),
              title: reportDoc.title,
            });
      setDownloadState({
        tone: "success",
        message: `${t("laporan.berhasilDisimpan", { nama: saved.filename, lokasi: saved.location })}${saved.shared ? ` ${t("laporan.dialogDibuka")}` : ""}`,
      });
    } catch (error) {
      setDownloadState({
        tone: "error",
        message: t("laporan.gagalMembuat", {
          format: format === "pdf" ? "PDF" : "Excel",
          pesan: error instanceof Error ? error.message : t("laporan.terjadiKesalahan"),
        }),
      });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const reportTitle = reportType === "operational" ? t("laporan.judulOperasional") : t("laporan.judulPayroll");
  const metrics = [
    { label: t("laporan.absensi"), value: attendance.length, detail: t("laporan.detailAbsensi", { radius: stats.inRadius, telat: stats.late }), tone: "maroon", Icon: UserCheck },
    { label: t("laporan.patroli"), value: patrols.length, detail: t("laporan.detailPatroli", { n: stats.patrolPoints }), tone: "green", Icon: Footprints },
    { label: t("laporan.ronde"), value: rounds.length, detail: compliance === null ? t("laporan.belumAdaRonde") : t("laporan.detailKepatuhan", { n: compliance }), tone: "gold", Icon: Route },
    { label: t("laporan.insiden"), value: incidents.length, detail: t("laporan.detailInsiden", { n: stats.incidentsOpen }), tone: "amber", Icon: AlertTriangle },
    { label: "SOS", value: sosAlerts.length, detail: t("laporan.detailSos", { n: stats.sosResolved }), tone: "red", Icon: Siren },
  ];
  const maxMetric = Math.max(1, ...metrics.map((m) => m.value));

  return (
    <div className={IS_ANDROID_BUILD ? "lp-reports-shell pb-28" : "space-y-4 pb-28"}>
      {IS_ANDROID_BUILD ? (
        <AndroidTopBar
          title={reportTitle}
          subtitle={t("laporan.rekapan", { mode: t(MODE_KUNCI_KECIL[mode]), periode: periodLabelUi })}
          actions={
            <button type="button" className="lp-topbar-action" onClick={openPreview} aria-label={t("laporan.pratinjauAria")}>
              <Eye aria-hidden="true" />
              <span>{t("laporan.pratinjau")}</span>
            </button>
          }
        />
      ) : (
        <div className="lp-reports-toolbar">
          <div>
            <h1>{reportTitle}</h1>
            <p>
              {t("laporan.rekapan", { mode: t(MODE_KUNCI_KECIL[mode]), periode: periodLabelUi })}
            </p>
          </div>
          <div className="lp-report-actions">
            <Button variant="outline" size="sm" onClick={openPreview}>
              <Eye /> {t("laporan.pratinjauUnduh")}
            </Button>
          </div>
        </div>
      )}

      <section className="lp-saring-ptsite" aria-label={t("laporan.saringPtSite")}>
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
            {siteSaringan.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="lp-report-type-toggle">
        <button className={reportType === "operational" ? "active" : ""} onClick={() => setReportType("operational")}>
          {t("laporan.operasional")}
        </button>
        <button className={reportType === "payroll" ? "active" : ""} onClick={() => setReportType("payroll")}>
          {FITUR_KASBON ? t("laporan.payrollKasbon") : t("menu.payroll")}
        </button>
      </section>
      <section className="lp-reports-controls">
        <div className="lp-reports-toggle">
          {(["daily", "weekly", "monthly"] as ReportMode[]).map((m) => (
            <button key={m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>
              {t(MODE_KUNCI[m])}
            </button>
          ))}
        </div>
        <Input
          type={mode === "monthly" ? "month" : "date"}
          value={mode === "monthly" ? selectedMonth : selectedDate}
          onChange={(e) => (mode === "monthly" ? setSelectedMonth(e.target.value) : setSelectedDate(e.target.value))}
        />
      </section>
      <p className="lp-report-period-note">
        {t("laporan.periodeMode", { mode: t(MODE_KUNCI_KECIL[mode]) })} <strong>{periodLabelUi}</strong>
        {mode !== "daily" ? ` ${t("laporan.jumlahHari", { n: range.days.length })}` : ""}
      </p>

      {reportType === "operational" ? (
        <>
          {periodQuery.isError ? (
            <p className="lp-download-note lp-download-note--error" role="alert">
              {t("laporan.gagalMemuat", { pesan: periodQuery.error instanceof Error ? periodQuery.error.message : t("laporan.kesalahanServer") })}
            </p>
          ) : null}
          <section className="lp-reports-card">
            <div className="lp-reports-card-title">
              <div>
                <h2>{t("laporan.rekapanAktivitas")}</h2>
                <p>{periodQuery.isLoading ? t("laporan.memuatData") : t("laporan.periodeX", { periode: periodLabelUi })}</p>
              </div>
              <BarChart3 />
            </div>
            <div className="lp-report-metrics">
              {metrics.map((metric) => (
                <div className={`lp-report-metric lp-report-metric--${metric.tone}`} key={metric.label}>
                  <div className="lp-report-metric-top">
                    <span className="lp-report-metric-label">
                      <i className="lp-report-metric-icon" aria-hidden="true">
                        <metric.Icon />
                      </i>
                      {metric.label}
                    </span>
                    <strong>{metric.value}</strong>
                  </div>
                  <div className="lp-report-track">
                    <i
                      className={`lp-report-fill lp-report-fill--${metric.tone}`}
                      style={{ width: `${metric.value ? Math.max(5, (metric.value / maxMetric) * 100) : 0}%` }}
                    />
                  </div>
                  <small>{metric.detail}</small>
                </div>
              ))}
            </div>
          </section>
          <section className="lp-reports-card">
            <div className="lp-reports-card-title">
              <div>
                <h2>
                  {mode === "daily"
                    ? t("laporan.aktivitas4Jam")
                    : mode === "weekly"
                      ? t("laporan.trenHarian")
                      : t("laporan.trenMingguan")}
                </h2>
                <p>{t("laporan.gabungan")}</p>
              </div>
            </div>
            <div className="lp-report-chart">
              {chart.values.map((value, index) => (
                <div className="lp-report-column" key={`${chart.labels[index]}-${index}`}>
                  <div
                    className="lp-report-column-bar"
                    style={{ height: `${Math.max(value ? 12 : 3, (value / maxChart) * 100)}%` }}
                  >
                    <span>{value || ""}</span>
                  </div>
                  <small>{chart.labels[index]}</small>
                </div>
              ))}
            </div>
          </section>
          <section className="lp-reports-card">
            <div className="lp-reports-card-title">
              <div>
                <h2>{t("laporan.buktiFoto")}</h2>
                <p>{t("laporan.buktiFotoSub", { n: stats.evidenceCount })}</p>
              </div>
              <Images />
            </div>
            <Button variant="outline" size="sm" onClick={openPreview}>
              <Eye /> {t("laporan.lihatPratinjau")}
            </Button>
          </section>
        </>
      ) : (
        <section className="lp-reports-card lp-payroll-report-card">
          <div className="lp-reports-card-title">
            <div>
              <h2>{t("laporan.rekapPayroll")}</h2>
              <p>{t("laporan.transaksiTerpilih", { n: kasbons.length })}</p>
            </div>
            <Wallet />
          </div>
          <div className="lp-payroll-summary-grid">
            <div>
              <strong>{formatRupiah(usedKasbon)}</strong>
              <span>{t("laporan.totalPengajuan")}</span>
            </div>
            <div>
              <strong>{formatRupiah(approvedKasbon)}</strong>
              <span>{t("laporan.totalDisetujui")}</span>
            </div>
            <div>
              <strong>{formatRupiah(Math.max(0, kasbonLimit - usedKasbon))}</strong>
              <span>{t("laporan.sisaBatas")}</span>
            </div>
          </div>
          <div className="lp-payroll-note">
            {t("laporan.catatanPayroll")}
          </div>
        </section>
      )}

      <section className="lp-reports-log-card">
        <button className="lp-reports-log-head" onClick={() => setLogsOpen((open) => !open)} aria-expanded={logsOpen}>
          <span>
            <h2>{t("laporan.rincianLog")}</h2>
            <p>{logsOpen ? t("laporan.klikSembunyi") : t("laporan.klikLihat")}</p>
          </span>
          <ChevronDown className={logsOpen ? "is-open" : ""} />
        </button>
        {logsOpen && reportType === "operational" && (
          <>
            <AndroidCompactCard title={t("laporan.absensi")} description={t("laporan.logPeriode", { n: attendance.length })}>
              {attendance.length ? (
                <AndroidCompactList label={t("laporan.logAbsensi")}>
                  {attendance.slice(0, 50).map((log) => (
                    <AndroidCompactItem
                      key={log.id}
                      title={log.full_name}
                      meta={`${log.site_name} - ${log.attendance_date}`}
                      summary={log.check_in_at ? t("laporan.checkIn", { waktu: formatTimestampTz(log.check_in_at, tz) }) : "-"}
                      status={
                        <StatusText tone={log.is_geofence_valid ? "emerald" : "amber"}>
                          {log.status} - {log.is_geofence_valid ? t("laporan.dalamRadius") : t("laporan.luarRadius")}
                        </StatusText>
                      }
                    />
                  ))}
                </AndroidCompactList>
              ) : (
                <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("laporan.belumAbsensi")}</p>
              )}
            </AndroidCompactCard>
            <AndroidCompactCard title={t("laporan.patroli")} description={t("laporan.scanPeriode", { n: patrols.length })}>
              {patrols.length ? (
                <AndroidCompactList label={t("laporan.logPatroli")}>
                  {patrols
                    .slice(-50)
                    .reverse()
                    .map((log) => (
                      <AndroidCompactItem
                        key={log.id}
                        title={`${log.checkpoint_code} - ${log.checkpoint_name}`}
                        meta={`${log.guard_name} - ${formatTimestampTz(log.scanned_at, tz)}`}
                        summary={log.notes || "-"}
                        status={
                          <StatusText tone={log.status === "on_time" ? "emerald" : "amber"}>
                            {PATROL_STATUS_KUNCI[log.status] ? t(PATROL_STATUS_KUNCI[log.status]) : log.status}
                          </StatusText>
                        }
                      />
                    ))}
                </AndroidCompactList>
              ) : (
                <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("laporan.belumScan")}</p>
              )}
            </AndroidCompactCard>
            <AndroidCompactCard title={t("laporan.insiden")} description={t("laporan.insidenPeriode", { n: incidents.length })}>
              {incidents.length ? (
                <AndroidCompactList label={t("laporan.logInsiden")}>
                  {incidents.slice(0, 50).map((item) => (
                    <AndroidCompactItem
                      key={item.id}
                      title={item.title}
                      meta={`${item.reporter_name} - ${formatTimestampTz(item.occurred_at, tz)}`}
                      summary={`${SEVERITY_KUNCI[item.severity] ? t(SEVERITY_KUNCI[item.severity]) : item.severity} - ${t("laporan.nFoto", { n: item.photos.length })}`}
                      status={
                        <StatusText tone={item.status === "selesai" || item.status === "ditutup" ? "emerald" : "amber"}>
                          {capitalize(item.status)}
                        </StatusText>
                      }
                    />
                  ))}
                </AndroidCompactList>
              ) : (
                <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("laporan.belumInsiden")}</p>
              )}
            </AndroidCompactCard>
          </>
        )}
        {FITUR_KASBON && logsOpen && reportType === "payroll" && (
          <AndroidCompactCard title={t("laporan.kasbon")} description={t("laporan.transaksiPeriode", { n: kasbons.length })}>
            {kasbons.length ? (
              <AndroidCompactList label={t("laporan.logKasbon")}>
                {kasbons.slice(0, 50).map((item) => (
                  <AndroidCompactItem
                    key={item.id}
                    title={item.full_name}
                    meta={`${item.status} - ${formatTimestampTz(item.created_at, tz)}`}
                    summary={formatRupiah(item.approved_amount || item.amount)}
                  />
                ))}
              </AndroidCompactList>
            ) : (
              <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("laporan.belumKasbon")}</p>
            )}
          </AndroidCompactCard>
        )}
      </section>

      <ReportPreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        doc={reportDoc}
        loading={previewLoading}
        busy={busy}
        progress={progress}
        status={downloadState}
        onDownload={(format) => void download(format)}
      />
    </div>
  );
}
