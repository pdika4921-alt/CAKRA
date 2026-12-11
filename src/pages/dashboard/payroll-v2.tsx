import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, Calendar, Calculator, Download, Eye, FileSpreadsheet, Filter, Lock, MapPin, Pencil, Printer, Search, Send, Settings, ShieldAlert, Users, Wallet } from "lucide-react";
import { AndroidPageHeader } from "@/components/dashboard/android-compact";
import PayrollRingkasan, { type KomposisiKomponen, type TrenPeriode } from "@/components/dashboard/payroll-ringkasan";
import TieredSettingsPanel from "@/components/settings/tiered-settings-panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiDownloadBlob, apiFetch, getAuthToken } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { downloadCsv, downloadPdf } from "@/lib/file-export";
import { formatRupiah } from "@/lib/format";
import {
  createPayrollSlipPdf,
  payrollSlipCsv,
  payrollSlipFilename,
  type PayrollSlipData,
} from "@/lib/payroll-slip";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { BULAN_PANJANG } from "@/lib/tanggal-id";

function formatThousands(raw: string): string {
  const digits = String(raw ?? "").replace(/[^\d]/g, "");
  if (!digits) return "";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}
function n(v: unknown) { return Number(v || 0); }
function monthName(m: string | number) {
  const idx = Math.max(1, Math.min(12, Number(m))) - 1;
  return BULAN_PANJANG[idx] || String(m);
}
function uid() { return Math.random().toString(36).slice(2, 10); }
function dateId(value?: string | null) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" });
}

interface RupiahInputProps { value: string; onChange: (raw: string) => void; disabled?: boolean; className?: string; prefix?: string; }
function RupiahInput({ value, onChange, disabled, className, prefix }: RupiahInputProps) {
  return (
    <span className={`lp-payroll-input-wrap ${className || ""}`}>
      {prefix !== "" ? <span className="lp-payroll-input-prefix">{prefix ?? "Rp"}</span> : null}
      <input inputMode="numeric" value={formatThousands(value)} disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))} />
    </span>
  );
}

interface PayrollSettings { id: number; hari_kerja_standar: number; tarif_lembur_default: number; persen_bpjs_kesehatan: number; persen_bpjs_tk: number; progresif_tier_1: number; progresif_tier_2: number; progresif_tier_3: number; batas_maksimal_kasbon_persen: number; }
interface MasterGaji { user_id: number; full_name: string; site_id: number | null; role: string; jabatan: "Anggota" | "Danru"; gaji_pokok: number; tarif_lembur_per_jam: number; ikut_bpjs: number; potongan_bpjs_tetap: number; }
interface PayrollPeriod { id: number; bulan: string; tahun: number; site_lokasi: string; status: "DRAFT" | "FINAL" | "PUBLISHED"; created_at: string; cutoff_mulai?: string | null; cutoff_selesai?: string | null; finalized_at?: string | null; published_at?: string | null; }
interface PayrollDetail {
  id: number; payroll_id: number; user_id: number; full_name: string; nik?: string; join_date?: string; lokasi_tugas?: string;
  jabatan: string; gaji_pokok: number; ikut_bpjs: number; total_hadir: number; gaji_absen: number; total_jam_lembur: number;
  nominal_lembur: number; tunjangan_progresif: number; potongan_bpjs: number; potongan_kasbon: number; total_thp: number;
  hari_tidak_hadir?: number; hari_cuti?: number; hari_izin?: number; hari_sakit?: number; kali_terlambat?: number; kali_pulang_cepat?: number;
  kali_lupa_absen?: number; kali_izin_setengah_hari?: number; kali_izin_tengah_jam?: number; kali_shift_malam?: number; persen_checkpoint?: number; jam_lembur_terbobot?: number;
  total_pendapatan?: number; total_potongan?: number;
  komponen?: Array<{ nama: string; tipe: "PENDAPATAN"|"POTONGAN"; jumlah: number; dasar_hitung?: string | null; kode?: string }>;
}

type EditableComponent = { id: string; nama: string; tipe: "PENDAPATAN" | "POTONGAN"; jumlah: string; locked?: boolean; kode?: string };

const DEFAULT_EARNINGS = [
  { kode: "GAJI_POKOK", nama: "Gaji Pokok", locked: true },
  { kode: "LEMBUR", nama: "Lembur", locked: false },
  { kode: "TUNJANGAN_JABATAN", nama: "Tunjangan Jabatan", locked: false },
  { kode: "UANG_MAKAN", nama: "Uang Makan", locked: false },
  { kode: "TUNJANGAN_PARKIR", nama: "Tunjangan Parkir", locked: false },
];
const DEFAULT_DEDUCTIONS = [
  { kode: "POT_ABSEN", nama: "Potongan Absen", locked: false },
  { kode: "POT_TERLAMBAT", nama: "Potongan Datang Terlambat", locked: false },
  { kode: "BPJS_KES", nama: "Potongan BPJS Kesehatan", locked: false },
  { kode: "BPJS_TK_JHT", nama: "Potongan BPJS TK JHT", locked: false },
  { kode: "BPJS_TK_JP", nama: "Potongan BPJS TK JP", locked: false },
  { kode: "PPH21", nama: "Potongan Pajak PPh21", locked: false },
];

function ensureDefaults(items: EditableComponent[], defaults: typeof DEFAULT_EARNINGS, tipe: "PENDAPATAN"|"POTONGAN"): EditableComponent[] {
  const byName = new Map(items.map((i) => [i.nama.toLowerCase().trim(), i]));
  const out: EditableComponent[] = [];
  for (const d of defaults) {
    const found = byName.get(d.nama.toLowerCase().trim());
    out.push({
      id: found?.id || uid(),
      kode: found?.kode || d.kode,
      nama: d.nama,
      tipe,
      jumlah: found?.jumlah ?? "0",
      locked: d.locked,
    });
    if (found) byName.delete(d.nama.toLowerCase().trim());
  }
  // append custom items not in defaults
  for (const i of items) {
    if (out.find((o) => o.id === i.id)) continue;
    out.push(i);
  }
  // de-dup by name
  const seen = new Set<string>();
  return out.filter((i) => { const k=i.nama.toLowerCase().trim(); if (seen.has(k)) return false; seen.add(k); return true; });
}

function componentsFromDetail(d: PayrollDetail): { earnings: EditableComponent[]; deductions: EditableComponent[] } {
  const src = Array.isArray(d.komponen) ? d.komponen : [];
  const earnings: EditableComponent[] = [];
  const deductions: EditableComponent[] = [];
  for (const c of src) {
    const item: EditableComponent = { id: uid(), kode: c.kode, nama: c.nama, tipe: c.tipe, jumlah: String(Math.round(n(c.jumlah))) };
    if (c.tipe === "POTONGAN") deductions.push(item); else earnings.push(item);
  }
  // fallback legacy if no komponen
  if (src.length === 0) {
    earnings.push({ id: uid(), kode: "GAJI_POKOK", nama: "Gaji Pokok", tipe: "PENDAPATAN", jumlah: String(Math.round(n(d.gaji_pokok))), locked: true });
    earnings.push({ id: uid(), kode: "LEMBUR", nama: "Lembur", tipe: "PENDAPATAN", jumlah: String(Math.round(n(d.nominal_lembur))) });
    earnings.push({ id: uid(), kode: "TUNJANGAN_JABATAN", nama: "Tunjangan Jabatan", tipe: "PENDAPATAN", jumlah: String(Math.round(n(d.tunjangan_progresif))) });
    deductions.push({ id: uid(), kode: "POT_KASBON", nama: "Potongan Kasbon", tipe: "POTONGAN", jumlah: String(Math.round(n(d.potongan_kasbon))) });
    deductions.push({ id: uid(), kode: "BPJS", nama: "Potongan BPJS Kesehatan", tipe: "POTONGAN", jumlah: String(Math.round(n(d.potongan_bpjs))) });
  }
  return {
    earnings: ensureDefaults(earnings, DEFAULT_EARNINGS, "PENDAPATAN"),
    deductions: ensureDefaults(deductions, DEFAULT_DEDUCTIONS, "POTONGAN"),
  };
}

function sumItems(items: EditableComponent[]) { return items.reduce((s, i) => s + Math.max(0, Math.round(n(i.jumlah))), 0); }

export default function PayrollV2Page() {
  const navigate = useNavigate();
  const { sites, selectedCompanyId, companies, can } = useAuth();
  const qc = useQueryClient();

  const [bulan, setBulan] = useState(String(new Date().getMonth() + 1));
  const [tahun, setTahun] = useState(String(new Date().getFullYear()));
  const [siteId, setSiteId] = useState("");
  const [selectedPeriodId, setSelectedPeriodId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [payrollTab, setPayrollTab] = useState<'slip'|'nilai'>('slip');
  const [search, setSearch] = useState("");
  const [downloadState, setDownloadState] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [downloadingSlip, setDownloadingSlip] = useState<string | null>(null);

  const [editTarget, setEditTarget] = useState<PayrollDetail | null>(null);
  const [editEarnings, setEditEarnings] = useState<EditableComponent[]>([]);
  const [editDeductions, setEditDeductions] = useState<EditableComponent[]>([]);
  const [previewTarget, setPreviewTarget] = useState<PayrollDetail | null>(null);

  const { data: settingsRaw, isError: settingsError, error: settingsErrorObj } = useQuery({
    queryKey: ["payroll-v2-settings"],
    queryFn: () => apiFetch<PayrollSettings>("/api/payroll/v2/settings"),
  });
  const { data: masterGajiRaw } = useQuery({
    queryKey: ["payroll-v2-master-gaji", selectedCompanyId],
    queryFn: () => apiFetch<MasterGaji[]>(`/api/payroll/v2/master-gaji?companyId=${selectedCompanyId || ""}`),
  });
  const { data: periodsRaw, isError: periodsError } = useQuery({
    queryKey: ["payroll-v2-periods"],
    queryFn: () => apiFetch<PayrollPeriod[]>("/api/payroll/v2/periods"),
  });
  const { data: detailData, isError: detailsError } = useQuery({
    queryKey: ["payroll-v2-details", selectedPeriodId],
    queryFn: () => apiFetch<{ period: PayrollPeriod; details: PayrollDetail[] }>(`/api/payroll/v2/periods/${selectedPeriodId}/details`),
    enabled: selectedPeriodId !== null,
  });
  const { data: companyProfile } = useQuery({
    queryKey: ["payroll-v2-company-profile", selectedCompanyId],
    queryFn: () => apiFetch<any>(`/api/payroll/v2/company-profile?companyId=${selectedCompanyId || ""}`),
    enabled: Boolean(selectedCompanyId),
  });
  const { data: kasbonData } = useQuery({
    queryKey: ["payroll-v2-kasbon", selectedCompanyId, selectedPeriodId],
    queryFn: () => apiFetch<{ kasbons?: any[] }>(`/api/kasbon?companyId=${selectedCompanyId || ""}`),
  });
  const { data: ringkasanRaw } = useQuery({
    queryKey: ["payroll-v2-ringkasan", selectedCompanyId, selectedPeriodId],
    queryFn: () => apiFetch<{ tren: TrenPeriode[]; komposisi: KomposisiKomponen[]; periode_komposisi: number }>(
      `/api/payroll/v2/ringkasan?companyId=${selectedCompanyId || ""}${selectedPeriodId ? `&periodId=${selectedPeriodId}` : ""}`,
    ),
  });

  const settings = settingsRaw && !Array.isArray(settingsRaw) && typeof settingsRaw === "object" ? settingsRaw : undefined;
  const masterGaji: MasterGaji[] = Array.isArray(masterGajiRaw) ? masterGajiRaw : [];
  const periods: PayrollPeriod[] = Array.isArray(periodsRaw) ? periodsRaw : [];
  const details: PayrollDetail[] = Array.isArray(detailData?.details) ? detailData!.details : [];
  const period = detailData?.period ?? undefined;
  const siteList = Array.isArray(sites) ? sites : [];
  const companiesList = Array.isArray(companies) ? companies : [];
  const selectedCompany = companiesList.find((c: any) => c.id === selectedCompanyId) || null;
  const kasbons = Array.isArray((kasbonData as any)?.kasbons) ? (kasbonData as any).kasbons : [];
  const trenPeriode: TrenPeriode[] = Array.isArray(ringkasanRaw?.tren) ? ringkasanRaw!.tren : [];
  const komposisiPeriode: KomposisiKomponen[] = Array.isArray(ringkasanRaw?.komposisi) ? ringkasanRaw!.komposisi : [];

  useEffect(() => { if (selectedPeriodId === null && periods.length > 0) setSelectedPeriodId(periods[0].id); }, [periods, selectedPeriodId]);

  const periodLabel = (p?: PayrollPeriod | null) => p ? `${monthName(p.bulan)} ${p.tahun}` : `${monthName(bulan)} ${tahun}`;
  const currentPeriodLabel = periodLabel(period);
  const periodText = period ? `${String(period.tahun)}/${String(period.bulan).padStart(2, "0")}` : `${tahun}/${String(bulan).padStart(2, "0")}`;

  const filteredDetails = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return details;
    return details.filter((d) => String(d.full_name || "").toLowerCase().includes(q) || String(d.nik || "").toLowerCase().includes(q));
  }, [details, search]);

  const metrics = useMemo(() => {
    const totalKaryawan = details.length;
    const totalPendapatan = details.reduce((s, d) => s + n(d.total_pendapatan ?? (d.gaji_absen + d.nominal_lembur + d.tunjangan_progresif)), 0);
    const totalPotongan = details.reduce((s, d) => s + n(d.total_potongan ?? (d.potongan_bpjs + d.potongan_kasbon)), 0);
    const totalTHP = details.reduce((s, d) => s + n(d.total_thp ?? (n(d.total_pendapatan ?? (d.gaji_absen + d.nominal_lembur + d.tunjangan_progresif)) - n(d.total_potongan ?? (d.potongan_bpjs + d.potongan_kasbon)))), 0);
    /* Jam terbobot dipakai bila ada: itu angka yang sama dengan dasar hitung
       nominal lembur, jadi kartunya tidak pernah berbeda dari slip. */
    const jamLembur = details.reduce((s, d) => s + n(d.jam_lembur_terbobot ?? d.total_jam_lembur), 0);
    return { totalKaryawan, totalPendapatan, totalPotongan, totalTHP, jamLembur };
  }, [details]);

  const generateMutation = useMutation({
    mutationFn: () => apiFetch("/api/payroll/v2/periods", { method: "POST", body: JSON.stringify({ bulan, tahun: Number(tahun), site_lokasi: siteId }) }),
    onSuccess: (res: any) => { qc.invalidateQueries({ queryKey: ["payroll-v2-periods"] }); qc.invalidateQueries({ queryKey: ["payroll-v2-ringkasan"] }); setSelectedPeriodId(res.id); },
  });
  const finalizeMutation = useMutation({
    mutationFn: () => apiFetch(`/api/payroll/v2/periods/${selectedPeriodId}/finalize`, { method: "POST" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["payroll-v2-details", selectedPeriodId] }); qc.invalidateQueries({ queryKey: ["payroll-v2-periods"] }); qc.invalidateQueries({ queryKey: ["payroll-v2-ringkasan"] }); },
  });
  const publishMutation = useMutation({
    mutationFn: () => apiFetch(`/api/payroll/v2/periods/${selectedPeriodId}/publish`, { method: "POST" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["payroll-v2-details", selectedPeriodId] }); qc.invalidateQueries({ queryKey: ["payroll-v2-periods"] }); qc.invalidateQueries({ queryKey: ["payroll-v2-ringkasan"] }); },
  });
  const saveComponentsMutation = useMutation({
    mutationFn: async (payload: { detailId: number; items: Array<{ kode: string; nama: string; tipe: "PENDAPATAN"|"POTONGAN"; jumlah: number; urutan: number }> }) =>
      apiFetch(`/api/payroll/v2/details/${payload.detailId}/components`, { method: "PUT", body: JSON.stringify({ items: payload.items }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["payroll-v2-details", selectedPeriodId] }); qc.invalidateQueries({ queryKey: ["payroll-v2-ringkasan"] }); setEditTarget(null); setDownloadState({ tone: "success", message: "Komponen gaji berhasil disimpan." }); },
    onError: (e: any) => setDownloadState({ tone: "error", message: e?.message || "Gagal menyimpan komponen gaji." }),
  });
  const settingsMutation = useMutation({
    mutationFn: (payload: Partial<PayrollSettings>) => apiFetch("/api/payroll/v2/settings", { method: "PUT", body: JSON.stringify(payload) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["payroll-v2-settings"] }); setSettingsOpen(false); },
  });

  const buildSlip = (detail: PayrollDetail): { slip: PayrollSlipData; meta: any } => {
    const slip: PayrollSlipData = {
      full_name: detail.full_name,
      nik: (detail as any).nik,
      jabatan: detail.jabatan,
      join_date: (detail as any).join_date,
      lokasi_tugas: (detail as any).lokasi_tugas,
      gaji_pokok: detail.gaji_pokok,
      total_hadir: detail.total_hadir,
      gaji_absen: detail.gaji_absen,
      total_jam_lembur: detail.total_jam_lembur,
      nominal_lembur: detail.nominal_lembur,
      tunjangan_progresif: detail.tunjangan_progresif,
      potongan_bpjs: detail.potongan_bpjs,
      potongan_kasbon: detail.potongan_kasbon,
      total_thp: detail.total_thp,
      total_pendapatan: (detail as any).total_pendapatan,
      total_potongan: (detail as any).total_potongan,
      gaji_bersih: detail.total_thp,
      komponen: Array.isArray((detail as any).komponen) ? (detail as any).komponen : undefined,
      attendance: {
        hari_hadir: detail.total_hadir,
        hari_tidak_hadir: (detail as any).hari_tidak_hadir,
        hari_cuti: (detail as any).hari_cuti,
        hari_izin: (detail as any).hari_izin,
        hari_sakit: (detail as any).hari_sakit,
        kali_terlambat: (detail as any).kali_terlambat,
        kali_pulang_cepat: (detail as any).kali_pulang_cepat,
        kali_lupa_absen: (detail as any).kali_lupa_absen,
        kali_izin_setengah_hari: (detail as any).kali_izin_setengah_hari,
        kali_izin_tengah_jam: (detail as any).kali_izin_tengah_jam,
        kali_shift_malam: (detail as any).kali_shift_malam,
        persen_checkpoint: (detail as any).persen_checkpoint,
        jam_lembur_terbobot: (detail as any).jam_lembur_terbobot ?? detail.total_jam_lembur,
      },
    };
    const meta = {
      periodLabel: currentPeriodLabel,
      cutoffLabel: period?.cutoff_mulai && period?.cutoff_selesai ? `${period.cutoff_mulai} s/d ${period.cutoff_selesai}` : undefined,
      status: period?.status || "DRAFT",
      companyName: companyProfile?.name || selectedCompany?.name || "Perusahaan",
      companyAddress: companyProfile?.address || undefined,
      companyCity: companyProfile?.city || undefined,
      companyLogoUrl: companyProfile?.logo_url || undefined,
      hrdName: companyProfile?.hrd_name || undefined,
      hrdSignatureUrl: companyProfile?.hrd_signature_url || undefined,
    };
    return { slip, meta };
  };

  const exportSlip = async (detail: PayrollDetail, format: "pdf" | "csv") => {
    setDownloadingSlip(`${detail.id}-${format}`); setDownloadState(null);
    try {
      const { slip, meta } = buildSlip(detail);
      const filename = payrollSlipFilename(slip, currentPeriodLabel, format);
      const saved = format === "pdf"
        ? await downloadPdf({ filename, blob: await createPayrollSlipPdf(slip, meta), title: `Slip Gaji ${detail.full_name}` })
        : await (() => { const csv = payrollSlipCsv(slip, meta); return downloadCsv({ filename, headers: csv.headers, rows: csv.rows, title: `Slip Gaji ${detail.full_name}` }); })();
      setDownloadState({ tone: "success", message: `${saved.filename} berhasil dibuat (${saved.location}).` });
    } catch (error) {
      setDownloadState({ tone: "error", message: `Gagal mengunduh slip: ${error instanceof Error ? error.message : "terjadi kesalahan"}` });
    } finally { setDownloadingSlip(null); }
  };

  const openEdit = (d: PayrollDetail) => {
    const { earnings, deductions } = componentsFromDetail(d);
    // default gaji pokok from master/detail
    const gp = earnings.find((e) => e.nama.toLowerCase() === "gaji pokok");
    if (gp && n(gp.jumlah) === 0) gp.jumlah = String(Math.round(n(d.gaji_pokok)));
    setEditEarnings(earnings);
    setEditDeductions(deductions);
    setEditTarget(d);
  };

  const saveEdit = () => {
    if (!editTarget) return;
    const items: Array<{ kode: string; nama: string; tipe: "PENDAPATAN"|"POTONGAN"; jumlah: number; urutan: number }> = [];
    editEarnings.forEach((it, idx) => { if (it.nama.trim()) items.push({ kode: (it.kode || it.nama).toUpperCase().replace(/[^A-Z0-9]+/g,'_').slice(0,40) || `E_${idx}`, nama: it.nama.trim(), tipe: "PENDAPATAN", jumlah: Math.max(0, Math.round(n(it.jumlah))), urutan: idx + 1 }); });
    editDeductions.forEach((it, idx) => { if (it.nama.trim()) items.push({ kode: (it.kode || it.nama).toUpperCase().replace(/[^A-Z0-9]+/g,'_').slice(0,40) || `D_${idx}`, nama: it.nama.trim(), tipe: "POTONGAN", jumlah: Math.max(0, Math.round(n(it.jumlah))), urutan: 100 + idx + 1 }); });
    saveComponentsMutation.mutate({ detailId: editTarget.id, items });
  };

  const downloadPayrollTemplate = async () => {
    try {
      const token = getAuthToken();
      const blob = await apiDownloadBlob(`/api/payroll/v2/template-excel?companyId=${selectedCompanyId || ""}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `payroll_template_${bulan}_${tahun}.xlsx`; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setDownloadState({ tone: "success", message: "Template Excel payroll berhasil diunduh." });
    } catch (error) {
      setDownloadState({ tone: "error", message: `Gagal mengunduh template: ${error instanceof Error ? error.message : "terjadi kesalahan"}` });
    }
  };

  const thpOf = (d: PayrollDetail) => n(d.total_thp ?? (n(d.total_pendapatan ?? (d.gaji_absen + d.nominal_lembur + d.tunjangan_progresif)) - n(d.total_potongan ?? (d.potongan_bpjs + d.potongan_kasbon))));
  const pendapatanOf = (d: PayrollDetail) => n(d.total_pendapatan ?? (d.gaji_absen + d.nominal_lembur + d.tunjangan_progresif));
  const potonganOf = (d: PayrollDetail) => n(d.total_potongan ?? (d.potongan_bpjs + d.potongan_kasbon));

  const editTotalPendapatan = sumItems(editEarnings);
  const editTotalPotongan = sumItems(editDeductions);
  const editTHP = editTotalPendapatan - editTotalPotongan;

  const statusLabel = period?.status === "PUBLISHED" ? "Terbit" : period?.status === "FINAL" ? "Final (Terkunci)" : "Draft";

  /* Angka periode aktif untuk blok ringkasan diambil dari tabel detail yang
     sedang tampil, bukan dari endpoint tren, supaya kartu di atas dan daftar
     karyawan di bawahnya tidak pernah menunjukkan dua angka berbeda. */
  const ringkasanPeriode = useMemo(
    () => ({
      label: currentPeriodLabel,
      statusLabel,
      jumlahKaryawan: metrics.totalKaryawan,
      totalPendapatan: metrics.totalPendapatan,
      totalPotongan: metrics.totalPotongan,
      totalTHP: metrics.totalTHP,
      jamLembur: metrics.jamLembur,
    }),
    [currentPeriodLabel, statusLabel, metrics],
  );

  const printPreview = () => {
    window.print();
  };
  const formatDateId = (value?: string | null) => {
    if (!value) return "-";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
    return d.toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" });
  };

  const previewSlip = previewTarget ? buildSlip(previewTarget) : null;
  const previewComps = previewSlip ? (previewSlip.slip.komponen && previewSlip.slip.komponen.length ? previewSlip.slip.komponen : []) : [];
  const previewPendapatan = previewComps.filter(c=>c.tipe==='PENDAPATAN');
  const previewPotongan = previewComps.filter(c=>c.tipe==='POTONGAN');
  const previewTotals = previewSlip ? (() => {
    const total_pendapatan = previewSlip.slip.total_pendapatan != null ? n(previewSlip.slip.total_pendapatan) : previewPendapatan.reduce((s,c)=>s+n(c.jumlah),0);
    const total_potongan = previewSlip.slip.total_potongan != null ? n(previewSlip.slip.total_potongan) : previewPotongan.reduce((s,c)=>s+n(c.jumlah),0);
    const gaji_bersih = previewSlip.slip.gaji_bersih != null ? n(previewSlip.slip.gaji_bersih) : (previewSlip.slip.total_thp != null ? n(previewSlip.slip.total_thp) : total_pendapatan-total_potongan);
    return { total_pendapatan, total_potongan, gaji_bersih };
  })() : null;
  const att = (previewSlip?.slip.attendance || {}) as any;

  return (
    <div className="space-y-4 lp-payroll-page">
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .lp-slip-print-area, .lp-slip-print-area * { visibility: visible !important; }
          .lp-slip-print-area { position: absolute; left: 0; top: 0; width: 100%; padding: 0; margin: 0; background: white; }
          .lp-no-print { display: none !important; }
        }
        .lp-slip-paper { background:#fff; color:#1f2937; border:1px solid #e5e7eb; padding:24px; max-width:980px; margin:0 auto; font-size:13px; }
        .lp-slip-header { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; margin-bottom:18px; }
        .lp-slip-logo { height:54px; width:auto; object-fit:contain; }
        .lp-slip-title { font-size:40px; font-weight:700; color:#1f2937; line-height:1; }
        .lp-slip-company-name { font-size:16px; font-weight:700; margin-top:8px; color:#334155; }
        .lp-slip-muted { color:#6b7280; }
        .lp-slip-ident { display:grid; grid-template-columns:1.2fr 1fr; gap:16px; margin:14px 0 18px; }
        .lp-slip-ident table { width:100%; border-collapse:collapse; }
        .lp-slip-ident td { padding:3px 0; vertical-align:top; }
        .lp-slip-ident td:first-child { width:140px; color:#475569; }
        .lp-slip-ident td:nth-child(2) { width:14px; }
        .lp-slip-two { display:grid; grid-template-columns:1fr 1fr; gap:0; border:1px solid #e5e7eb; }
        .lp-slip-col { min-width:0; }
        .lp-slip-col + .lp-slip-col { border-left:1px solid #e5e7eb; }
        .lp-slip-col-head { background:#e8eaed; padding:10px 14px; font-weight:700; color:#374151; border-bottom:1px solid #e5e7eb; }
        .lp-slip-rows { padding:6px 14px; min-height:180px; }
        .lp-slip-row { display:flex; justify-content:space-between; gap:12px; padding:7px 0; }
        .lp-slip-row .name { color:#374151; }
        .lp-slip-row .val { color:#374151; white-space:nowrap; }
        .lp-slip-total { display:flex; justify-content:space-between; gap:12px; padding:10px 14px; border-top:1px solid #d1d5db; font-weight:700; }
        .lp-slip-net { display:flex; justify-content:flex-end; gap:24px; padding:12px 14px; border:1px solid #e5e7eb; border-top:none; font-weight:700; background:#fafafa; }
        .lp-slip-att { margin-top:16px; border:1px solid #e5e7eb; }
        .lp-slip-att-head { background:#e8eaed; padding:10px 14px; font-weight:700; color:#374151; border-bottom:1px solid #e5e7eb; }
        .lp-slip-att-grid { display:grid; grid-template-columns:1fr 1fr; gap:24px; padding:10px 14px; }
        .lp-slip-att-row { display:flex; justify-content:space-between; gap:12px; padding:5px 0; color:#4b5563; }
        .lp-slip-att-row .v { color:#374151; min-width:90px; text-align:right; }
        @media (max-width: 800px) { .lp-slip-ident,.lp-slip-two,.lp-slip-att-grid{grid-template-columns:1fr;} .lp-slip-col + .lp-slip-col{border-left:none;border-top:1px solid #e5e7eb;} .lp-slip-title{font-size:30px;} }
      `}</style>

      <div className="lp-no-print space-y-4">
        {IS_ANDROID_BUILD ? (
          <div className="lp-payroll-nilai-apk">
            <section className="lp-set-hero lp-payroll-nilai-hero" aria-label="Penggajian">
              <span className="lp-set-hero-ring" aria-hidden="true" />
              <span className="lp-set-hero-icon" aria-hidden="true">{payrollTab === 'nilai' ? <Settings /> : <Wallet />}</span>
              <div className="lp-set-hero-copy">
                <small>PENGGAJIAN</small>
                <strong>{payrollTab === 'nilai' ? 'Pengaturan Nilai' : 'Kelola Payroll'}</strong>
                <span>{payrollTab === 'nilai' ? 'Atur acuan nominal gaji' : 'Kelola pendapatan, potongan & slip gaji'}</span>
              </div>
              {payrollTab === 'slip' && <span className="lp-payroll-hero-info" aria-hidden="true">i</span>}
            </section>
            <nav className="lp-set-tabs lp-payroll-nilai-tabs" aria-label="Menu payroll">
              {[{id:'slip',label:'Slip Gaji'},{id:'nilai',label:'Pengaturan Nilai'}].map((t) => (
                <button key={t.id} type="button" className={`lp-set-tab ${payrollTab===t.id ? 'is-active' : ''}`} aria-pressed={payrollTab===t.id} onClick={() => setPayrollTab(t.id as 'slip'|'nilai')}>
                  <span>{t.label}</span>
                </button>
              ))}
            </nav>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">Dashboard Payroll</h1>
              <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">Input pendapatan & potongan, lalu cetak slip gaji per karyawan.</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-1">
                <button type="button" onClick={() => setPayrollTab('slip')} className={`rounded-md px-3 py-1.5 text-sm font-medium cursor-pointer ${payrollTab==='slip' ? 'bg-[var(--lp-navy)] text-[var(--lp-surface)]' : 'text-[var(--lp-ink-soft)] hover:text-[var(--lp-ink)]'}`}>Slip Gaji</button>
                <button type="button" onClick={() => setPayrollTab('nilai')} className={`rounded-md px-3 py-1.5 text-sm font-medium cursor-pointer ${payrollTab==='nilai' ? 'bg-[var(--lp-navy)] text-[var(--lp-surface)]' : 'text-[var(--lp-ink-soft)] hover:text-[var(--lp-ink)]'}`}>Pengaturan Nilai</button>
              </div>
              <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}><Settings className="mr-1 h-4 w-4" />Acuan Nominal</Button>
            </div>
          </div>
        )}

        {downloadState && (
          <div className={`rounded-lg border px-3 py-2 text-sm ${downloadState.tone === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}>{downloadState.message}</div>
        )}
        {(settingsError || periodsError || detailsError) && (
          <div role="alert" className="rounded-lg border border-[var(--lp-alert)] bg-[var(--lp-alert-soft,#fee2e2)] px-3 py-2 text-xs text-[var(--lp-alert-ink)]">
            <p className="font-semibold">Data payroll gagal dimuat</p>
            <p className="mt-0.5">{(settingsErrorObj as Error | null)?.message || "Periksa koneksi/API payroll."}</p>
          </div>
        )}

        {payrollTab === 'nilai' ? (
          <div className={`space-y-3 ${IS_ANDROID_BUILD ? "lp-payroll-nilai-content" : ""}`}>
            {IS_ANDROID_BUILD ? (
              <TieredSettingsPanel onlyGroups={["Payroll"]} variant="android-nilai" />
            ) : (
              <Card>
                <CardHeader className="p-4 pb-2">
                  <CardTitle className="text-sm font-semibold">Pengaturan Nilai Payroll</CardTitle>
                  <CardDescription>Atur acuan nominal, rumus, dan nilai gaji per PT/lokasi. Tampilan mengikuti gaya pengaturan.</CardDescription>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <TieredSettingsPanel onlyGroups={["Payroll"]} />
                </CardContent>
              </Card>
            )}
          </div>
        ) : IS_ANDROID_BUILD ? (
          <div className="lp-payroll-slip-apk">
            <div className="lp-pay-sum-grid">
              <div className="lp-pay-sum-card">
                <div className="lp-pay-sum-top"><span className="lp-pay-sum-ico is-maroon"><Users /></span><span className="lp-pay-sum-label">Total Karyawan</span></div>
                <div className="lp-pay-sum-value">{metrics.totalKaryawan}</div>
                <div className="lp-pay-sum-sub">Periode aktif</div>
              </div>
              <div className="lp-pay-sum-card">
                <div className="lp-pay-sum-top"><span className="lp-pay-sum-ico is-green"><Wallet /></span><span className="lp-pay-sum-label">Total Pendapatan</span></div>
                <div className="lp-pay-sum-value is-green">{formatRupiah(metrics.totalPendapatan)}</div>
                <div className="lp-pay-sum-sub">Akumulasi gaji kotor</div>
              </div>
              <div className="lp-pay-sum-card">
                <div className="lp-pay-sum-top"><span className="lp-pay-sum-ico is-amber"><ShieldAlert /></span><span className="lp-pay-sum-label">Total Potongan</span></div>
                <div className="lp-pay-sum-value is-red">{formatRupiah(metrics.totalPotongan)}</div>
                <div className="lp-pay-sum-sub">Akumulasi potongan</div>
              </div>
              <div className="lp-pay-sum-card is-highlight">
                <div className="lp-pay-sum-top"><span className="lp-pay-sum-ico is-maroon"><Calculator /></span><span className="lp-pay-sum-label">Total Gaji Bersih (THP)</span></div>
                <div className="lp-pay-sum-value is-maroon">{formatRupiah(metrics.totalTHP)}</div>
                <div className="lp-pay-sum-sub">Pendapatan - Potongan</div>
              </div>
            </div>

            <div className="lp-pay-status-pill">
              <Lock className="lp-pay-status-lock" aria-hidden="true" />
              <span><b>Status Payroll:</b> {statusLabel} <span className="lp-pay-status-dot">•</span> {periodText}</span>
            </div>

            <PayrollRingkasan
              tren={trenPeriode}
              komposisi={komposisiPeriode}
              periodeAktif={ringkasanPeriode}
              rapat
              tanpaKpi
            />

            <section className="lp-pay-filter-card">
              <div className="lp-pay-filter-head">
                <span className="lp-pay-filter-head-ico"><Filter /></span>
                <div>
                  <h3 className="lp-pay-filter-title">Filter &amp; Periode Payroll</h3>
                  <p className="lp-pay-filter-sub">Atur &amp; cari data karyawan dengan cepat</p>
                </div>
              </div>

              <div className="lp-pay-field">
                <label className="lp-pay-label"><Building2 /> Perusahaan (PT)</label>
                <div className="lp-pay-select-wrap">
                  <select className="lp-pay-select" value={String(selectedCompanyId || "")} disabled>
                    <option value={String(selectedCompanyId || "")}>{selectedCompany?.name || companyProfile?.name || "Perusahaan aktif"}</option>
                  </select>
                  <span className="lp-pay-caret">▾</span>
                </div>
              </div>

              <div className="lp-pay-row2">
                <div className="lp-pay-field">
                  <label className="lp-pay-label"><Calendar /> Periode Gaji</label>
                  <div className="lp-pay-select-wrap">
                    <select className="lp-pay-select" value={selectedPeriodId ? String(selectedPeriodId) : ""} onChange={(e) => setSelectedPeriodId(e.target.value ? Number(e.target.value) : null)}>
                      <option value="">Pilih periode</option>
                      {periods.map((p) => <option key={p.id} value={p.id}>{monthName(p.bulan)} {p.tahun} • {p.status}</option>)}
                    </select>
                    <span className="lp-pay-caret">▾</span>
                  </div>
                </div>
                <div className="lp-pay-field">
                  <label className="lp-pay-label"><MapPin /> Lokasi / Site</label>
                  <div className="lp-pay-select-wrap">
                    <select className="lp-pay-select" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                      <option value="">Semua Site</option>
                      {siteList.map((s: any) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                    </select>
                    <span className="lp-pay-caret">▾</span>
                  </div>
                </div>
              </div>

              <div className="lp-pay-field">
                <label className="lp-pay-label"><Search /> Cari Karyawan</label>
                <div className="lp-pay-search">
                  <Search className="lp-pay-search-ico" />
                  <input className="lp-pay-search-input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nama atau NIK..." />
                </div>
              </div>

              <div className="lp-pay-actions-row">
                <button type="button" className="lp-pay-btn-primary" onClick={() => generateMutation.mutate()} disabled={generateMutation.isPending}>
                  <Calculator /> <span>{generateMutation.isPending ? "Menghitung..." : "Hitung Periode"}</span>
                </button>
                <button type="button" className="lp-pay-btn-outline" onClick={() => finalizeMutation.mutate()} disabled={!selectedPeriodId || period?.status !== "DRAFT" || finalizeMutation.isPending}>
                  <Lock /> <span>Finalisasi &amp; Kunci</span>
                </button>
              </div>
              <div className="lp-pay-actions-row is-secondary">
                <button type="button" className="lp-pay-btn-soft" onClick={() => publishMutation.mutate()} disabled={!selectedPeriodId || period?.status !== "FINAL" || publishMutation.isPending}>
                  <Send /> <span>Terbitkan Slip</span>
                </button>
                <button type="button" className="lp-pay-btn-soft" onClick={downloadPayrollTemplate}>
                  <FileSpreadsheet /> <span>Template Excel</span>
                </button>
              </div>
            </section>

            <section className="lp-pay-list">
              <div className="lp-pay-list-head">
                <h3 className="lp-pay-list-title">Daftar Payroll Karyawan</h3>
                <span className="lp-pay-list-badge">{filteredDetails.length} karyawan • {periodText}</span>
              </div>

              {!selectedPeriodId ? (
                <div className="lp-pay-empty">Belum ada periode dipilih.</div>
              ) : filteredDetails.length === 0 ? (
                <div className="lp-pay-empty">Tidak ada data karyawan untuk filter ini.</div>
              ) : (
                <div className="lp-pay-emp-list">
                  {filteredDetails.map((d) => {
                    const inits = d.full_name.split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]?.toUpperCase()||"").join("") || "K";
                    return (
                      <button key={d.id} type="button" className="lp-pay-emp-card" onClick={() => setPreviewTarget(d)}>
                        <span className="lp-pay-emp-avatar">{inits}</span>
                        <div className="lp-pay-emp-main">
                          <div className="lp-pay-emp-name">{d.full_name}</div>
                          <div className="lp-pay-emp-meta">{d.nik || "-"} • {d.jabatan || "Karyawan"}</div>
                        </div>
                        <div className="lp-pay-emp-side">
                          <div className="lp-pay-emp-att">{d.total_hadir} hari • Lembur {n(d.total_jam_lembur)} jam</div>
                          <div className="lp-pay-emp-amount">{formatRupiah(thpOf(d))}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : (<>
        {/* Ringkasan: kartu angka, tren antar periode, komposisi komponen */}
        <PayrollRingkasan
          tren={trenPeriode}
          komposisi={komposisiPeriode}
          periodeAktif={ringkasanPeriode}
        />

        {/* Filter + Generate */}
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm font-semibold">Filter & Periode Payroll</CardTitle>
            <CardDescription>Pilih PT/perusahaan, periode, dan cari karyawan.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 p-4 pt-0 md:grid-cols-5">
            <div className="md:col-span-1">
              <label className="mb-1 block text-[11px] text-[var(--lp-ink-soft)]">Perusahaan (PT)</label>
              <div className="rounded-md border border-[var(--lp-line)] bg-[var(--lp-surface-muted,#f8fafc)] px-3 py-2 text-sm">{selectedCompany?.name || companyProfile?.name || "Perusahaan aktif"}</div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--lp-ink-soft)]">Periode Gaji</label>
              <Select value={selectedPeriodId ? String(selectedPeriodId) : ""} onChange={(e) => setSelectedPeriodId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">-- Pilih periode --</option>
                {periods.map((p) => <option key={p.id} value={p.id}>{monthName(p.bulan)} {p.tahun} · {p.status}</option>)}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--lp-ink-soft)]">Cari Nama / NIK</label>
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nama atau NIK..." />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--lp-ink-soft)]">Bulan / Tahun (generate)</label>
              <div className="flex gap-2">
                <Select value={bulan} onChange={(e) => setBulan(e.target.value)}>
                  {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
                </Select>
                <Input value={tahun} onChange={(e) => setTahun(e.target.value)} className="w-24" />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--lp-ink-soft)]">Lokasi/Site</label>
              <Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                <option value="">Semua site</option>
                {siteList.map((s: any) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
              </Select>
            </div>
            <div className="md:col-span-5 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => generateMutation.mutate()} disabled={generateMutation.isPending}>{generateMutation.isPending ? "Menghitung..." : "Generate / Hitung Periode"}</Button>
              <Button size="sm" variant="outline" onClick={() => finalizeMutation.mutate()} disabled={!selectedPeriodId || period?.status !== "DRAFT" || finalizeMutation.isPending}>Finalisasi & Kunci</Button>
              <Button size="sm" variant="outline" onClick={() => publishMutation.mutate()} disabled={!selectedPeriodId || period?.status !== "FINAL" || publishMutation.isPending}>Terbitkan Slip</Button>
              <Button size="sm" variant="ghost" onClick={downloadPayrollTemplate}><Download className="mr-1 h-4 w-4" />Template Excel</Button>
            </div>
          </CardContent>
        </Card>

        {/* Tabel payroll */}
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm font-semibold">Daftar Payroll Karyawan</CardTitle>
            <CardDescription>{period ? `${currentPeriodLabel} · Status: ${period.status} · ${filteredDetails.length} karyawan` : "Pilih/generate periode untuk menampilkan data."}</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {!selectedPeriodId ? (
              <div className="p-6 text-sm text-[var(--lp-ink-soft)]">Belum ada periode dipilih.</div>
            ) : filteredDetails.length === 0 ? (
              <div className="p-6 text-sm text-[var(--lp-ink-soft)]">Tidak ada data karyawan untuk filter ini.</div>
            ) : (
              <div className="overflow-auto">
                <table className="w-full min-w-[980px] text-sm">
                  <thead className="bg-[var(--lp-surface-muted,#f8fafc)] text-left text-[11px] uppercase tracking-wide text-[var(--lp-ink-soft)]">
                    <tr>
                      <th className="px-3 py-2">Karyawan</th>
                      <th className="px-3 py-2">NIK / Jabatan</th>
                      <th className="px-3 py-2">Hadir</th>
                      <th className="px-3 py-2 text-right">Pendapatan</th>
                      <th className="px-3 py-2 text-right">Potongan</th>
                      <th className="px-3 py-2 text-right">Gaji Bersih (THP)</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDetails.map((d) => (
                      <tr key={d.id} className="border-t border-[var(--lp-line)] align-top">
                        <td className="px-3 py-2 font-medium text-[var(--lp-ink)]">{d.full_name}<div className="text-[11px] font-normal text-[var(--lp-ink-soft)]">{d.lokasi_tugas || "-"}</div></td>
                        <td className="px-3 py-2 text-[var(--lp-ink-soft)]"><div>{d.nik || "-"}</div><div className="text-[11px]">{d.jabatan || "-"}</div></td>
                        <td className="px-3 py-2">{d.total_hadir} hari<div className="text-[11px] text-[var(--lp-ink-soft)]">Lembur {n(d.total_jam_lembur)} jam</div></td>
                        <td className="px-3 py-2 text-right text-green-700">{formatRupiah(pendapatanOf(d))}</td>
                        <td className="px-3 py-2 text-right text-red-700">{formatRupiah(potonganOf(d))}</td>
                        <td className="px-3 py-2 text-right font-semibold text-[var(--lp-brand)]">{formatRupiah(thpOf(d))}</td>
                        <td className="px-3 py-2"><span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${period?.status === "PUBLISHED" ? "bg-green-100 text-green-800" : period?.status === "FINAL" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"}`}>{period?.status || "DRAFT"}</span></td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1.5">
                            <Button size="sm" variant="outline" className="h-8 px-2 text-xs" onClick={() => openEdit(d)} disabled={period?.status !== "DRAFT" || !can("payroll.manage")}><Pencil className="mr-1 h-3.5 w-3.5" />Input / Edit</Button>
                            <Button size="sm" variant="outline" className="h-8 px-2 text-xs" onClick={() => setPreviewTarget(d)}><Eye className="mr-1 h-3.5 w-3.5" />Preview & Print</Button>
                            <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => void exportSlip(d, "pdf")} disabled={downloadingSlip === `${d.id}-pdf`}><Download className="mr-1 h-3.5 w-3.5" />PDF</Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
        </>)}
      </div>

      {/* Dialog edit komponen */}
      <Dialog open={!!editTarget} onOpenChange={(v) => { if (!v) setEditTarget(null); }} title={`Input / Edit Komponen Gaji${editTarget ? ` - ${editTarget.full_name}` : ""}`} description="Isi nominal pendapatan dan potongan. Total dihitung otomatis.">
        {editTarget && (
          <div className="space-y-4">
            <div className="grid gap-3 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface-muted,#f8fafc)] p-3 text-sm md:grid-cols-2">
              <div>
                <p className="text-[11px] text-[var(--lp-ink-soft)]">Biodata Karyawan (dari master PT)</p>
                <p className="font-semibold text-[var(--lp-ink)]">{editTarget.full_name}</p>
                <p className="text-xs text-[var(--lp-ink-soft)]">NIK: {editTarget.nik || "-"} · {editTarget.jabatan || "-"}</p>
                <p className="text-xs text-[var(--lp-ink-soft)]">Tgl mulai kerja: {formatDateId(editTarget.join_date)}</p>
                <p className="text-xs text-[var(--lp-ink-soft)]">Gaji pokok default: {formatRupiah(editTarget.gaji_pokok)}</p>
              </div>
              <div>
                <p className="text-[11px] text-[var(--lp-ink-soft)]">Rangkuman Kehadiran (referensi)</p>
                <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-[var(--lp-ink-soft)]">
                  <span>Hadir: <b className="text-[var(--lp-ink)]">{n(editTarget.total_hadir)} hari</b></span>
                  <span>Terlambat: <b className="text-[var(--lp-ink)]">{n(editTarget.kali_terlambat)} kali</b></span>
                  <span>Tidak hadir: <b className="text-[var(--lp-ink)]">{n(editTarget.hari_tidak_hadir)} hari</b></span>
                  <span>Pulang cepat: <b className="text-[var(--lp-ink)]">{n(editTarget.kali_pulang_cepat)} kali</b></span>
                  <span>Cuti/Izin/Sakit: <b className="text-[var(--lp-ink)]">{n(editTarget.hari_cuti)}/{n(editTarget.hari_izin)}/{n(editTarget.hari_sakit)}</b></span>
                  <span>Lembur: <b className="text-[var(--lp-ink)]">{n(editTarget.total_jam_lembur)} jam</b></span>
                </div>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-green-200 bg-green-50/40 p-3">
                <div className="mb-2 flex items-center justify-between"><h4 className="text-sm font-semibold text-green-800">Pendapatan</h4><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setEditEarnings((arr) => [...arr, { id: uid(), nama: "", tipe: "PENDAPATAN", jumlah: "0" }])}>+ Tambah item</Button></div>
                <div className="space-y-2">
                  {editEarnings.map((it, idx) => (
                    <div key={it.id} className="grid grid-cols-[1fr_140px_32px] items-center gap-2">
                      <Input value={it.nama} disabled={it.locked} onChange={(e) => setEditEarnings((arr) => arr.map((x) => x.id === it.id ? { ...x, nama: e.target.value } : x))} placeholder="Nama pendapatan" className="h-9" />
                      <RupiahInput value={it.jumlah} onChange={(raw) => setEditEarnings((arr) => arr.map((x) => x.id === it.id ? { ...x, jumlah: raw } : x))} className="h-9" />
                      <button type="button" className="text-xs text-red-600 disabled:opacity-30" disabled={it.locked} onClick={() => setEditEarnings((arr) => arr.filter((x) => x.id !== it.id))} aria-label="Hapus">✕</button>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-green-200 pt-2 text-sm font-semibold text-green-800"><span>Total Pendapatan</span><span>{formatRupiah(editTotalPendapatan)}</span></div>
              </div>

              <div className="rounded-lg border border-red-200 bg-red-50/40 p-3">
                <div className="mb-2 flex items-center justify-between"><h4 className="text-sm font-semibold text-red-800">Potongan</h4><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setEditDeductions((arr) => [...arr, { id: uid(), nama: "", tipe: "POTONGAN", jumlah: "0" }])}>+ Tambah item</Button></div>
                <div className="space-y-2">
                  {editDeductions.map((it) => (
                    <div key={it.id} className="grid grid-cols-[1fr_140px_32px] items-center gap-2">
                      <Input value={it.nama} disabled={it.locked} onChange={(e) => setEditDeductions((arr) => arr.map((x) => x.id === it.id ? { ...x, nama: e.target.value } : x))} placeholder="Nama potongan" className="h-9" />
                      <RupiahInput value={it.jumlah} onChange={(raw) => setEditDeductions((arr) => arr.map((x) => x.id === it.id ? { ...x, jumlah: raw } : x))} className="h-9" />
                      <button type="button" className="text-xs text-red-600 disabled:opacity-30" disabled={it.locked} onClick={() => setEditDeductions((arr) => arr.filter((x) => x.id !== it.id))} aria-label="Hapus">✕</button>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-red-200 pt-2 text-sm font-semibold text-red-800"><span>Total Potongan</span><span>{formatRupiah(editTotalPotongan)}</span></div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--lp-line)] bg-white p-3">
              <div>
                <p className="text-xs text-[var(--lp-ink-soft)]">Gaji Bersih (Take Home Pay)</p>
                <p className={`text-xl font-bold ${editTHP < 0 ? "text-red-700" : "text-[var(--lp-brand)]"}`}>{formatRupiah(editTHP)}</p>
                {editTHP < 0 && <p className="text-[11px] text-red-700">Total potongan melebihi pendapatan. Periksa kembali nominal.</p>}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setEditTarget(null)}>Batal</Button>
                <Button onClick={saveEdit} disabled={saveComponentsMutation.isPending || editTHP < 0}>{saveComponentsMutation.isPending ? "Menyimpan..." : "Simpan Komponen Gaji"}</Button>
              </div>
            </div>
          </div>
        )}
      </Dialog>

      {/* Preview / Print Slip */}
      <Dialog open={!!previewTarget} onOpenChange={(v) => { if (!v) setPreviewTarget(null); }} title={`Preview & Print Slip Gaji${previewTarget ? ` - ${previewTarget.full_name}` : ""}`} maxWidthClass="max-w-6xl">
        {previewSlip && previewTarget && (
          <div className="space-y-3">
            <div className="lp-no-print flex flex-wrap gap-2">
              <Button size="sm" onClick={printPreview}><Printer className="mr-1 h-4 w-4" />Cetak Slip Gaji</Button>
              <Button size="sm" variant="outline" onClick={() => void exportSlip(previewTarget, "pdf")} disabled={downloadingSlip === `${previewTarget.id}-pdf`}><Download className="mr-1 h-4 w-4" />Download PDF</Button>
              <Button size="sm" variant="ghost" onClick={() => void exportSlip(previewTarget, "csv")} disabled={downloadingSlip === `${previewTarget.id}-csv`}>Download CSV</Button>
            </div>

            <div className="lp-slip-print-area">
              <div className="lp-slip-paper">
                <div className="lp-slip-header">
                  <div style={{display:'flex', gap:14, alignItems:'flex-start'}}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="lp-slip-logo" src={previewSlip.meta.companyLogoUrl || companyProfile?.logo_url || "/gambar/logo111.png"} alt="Logo perusahaan" onError={(e)=>{ (e.currentTarget as HTMLImageElement).style.display='none'; }} />
                    <div>
                      <div className="lp-slip-company-name">{previewSlip.meta.companyName || "Nama PT"}</div>
                      <div className="lp-slip-muted">{previewSlip.meta.companyAddress || "Alamat perusahaan"}</div>
                      <div className="lp-slip-muted">{previewSlip.meta.companyCity || "Kota, Indonesia"}</div>
                    </div>
                  </div>
                  <div className="lp-slip-title">Slip Gaji</div>
                </div>

                <div className="lp-slip-ident">
                  <div>
                    <table><tbody>
                      <tr><td>Perusahaan</td><td>:</td><td><b>{previewSlip.meta.companyName || "-"}</b></td></tr>
                      <tr><td>Alamat</td><td>:</td><td>{previewSlip.meta.companyAddress || "-"}{previewSlip.meta.companyCity ? `, ${previewSlip.meta.companyCity}` : ""}</td></tr>
                    </tbody></table>
                  </div>
                  <div>
                    <table><tbody>
                      <tr><td>Nama / NIK</td><td>:</td><td><b>{previewSlip.slip.full_name}</b> / {previewSlip.slip.nik || "-"}</td></tr>
                      <tr><td>Dept / Jabatan</td><td>:</td><td>{previewSlip.slip.lokasi_tugas || "-"} / {previewSlip.slip.jabatan || "-"}</td></tr>
                      <tr><td>Tgl Mulai Bekerja</td><td>:</td><td>{formatDateId(previewSlip.slip.join_date)}</td></tr>
                      <tr><td>Periode Gaji</td><td>:</td><td><b>{periodText}</b></td></tr>
                    </tbody></table>
                  </div>
                </div>

                <div className="lp-slip-two">
                  <div className="lp-slip-col">
                    <div className="lp-slip-col-head">Pendapatan</div>
                    <div className="lp-slip-rows">
                      {(previewPendapatan.length ? previewPendapatan : [{nama:"Gaji Pokok", jumlah: previewSlip.slip.gaji_pokok || 0, tipe:'PENDAPATAN' as const}]).map((c, i) => (
                        <div className="lp-slip-row" key={`p-${i}`}><span className="name">{c.nama}</span><span className="val">Rp {formatThousands(String(Math.round(n(c.jumlah))))}</span></div>
                      ))}
                    </div>
                    <div className="lp-slip-total"><span>Total Pendapatan</span><span>Rp {formatThousands(String(Math.round(n(previewTotals?.total_pendapatan))))}</span></div>
                  </div>
                  <div className="lp-slip-col">
                    <div className="lp-slip-col-head">Potongan</div>
                    <div className="lp-slip-rows">
                      {(previewPotongan.length ? previewPotongan : [{nama:"-", jumlah:0, tipe:'POTONGAN' as const}]).map((c, i) => (
                        <div className="lp-slip-row" key={`d-${i}`}><span className="name">{c.nama}</span><span className="val">Rp {formatThousands(String(Math.round(n(c.jumlah))))}</span></div>
                      ))}
                    </div>
                    <div className="lp-slip-total"><span>Total Potongan</span><span>Rp {formatThousands(String(Math.round(n(previewTotals?.total_potongan))))}</span></div>
                  </div>
                </div>
                <div className="lp-slip-net"><span>Gaji Bersih (Take Home Pay)</span><span>Rp {formatThousands(String(Math.round(n(previewTotals?.gaji_bersih))))}</span></div>

                <div className="lp-slip-att">
                  <div className="lp-slip-att-head">Rangkuman Informasi Kehadiran</div>
                  <div className="lp-slip-att-grid">
                    <div>
                      <div className="lp-slip-att-row"><span>Kehadiran</span><span className="v">{n(att.hari_hadir ?? previewSlip.slip.total_hadir)} Hari</span></div>
                      <div className="lp-slip-att-row"><span>Ketidak Hadiran</span><span className="v">{n(att.hari_tidak_hadir)} Hari</span></div>
                      <div className="lp-slip-att-row"><span>Cuti</span><span className="v">{n(att.hari_cuti)} Hari</span></div>
                      <div className="lp-slip-att-row"><span>Izin</span><span className="v">{n(att.hari_izin)} Hari</span></div>
                      <div className="lp-slip-att-row"><span>Sakit</span><span className="v">{n(att.hari_sakit)} Hari</span></div>
                    </div>
                    <div>
                      <div className="lp-slip-att-row"><span>Terlambat</span><span className="v">{n(att.kali_terlambat)} Kali</span></div>
                      <div className="lp-slip-att-row"><span>Pulang Lebih Dulu</span><span className="v">{n(att.kali_pulang_cepat)} Kali</span></div>
                      <div className="lp-slip-att-row"><span>Lupa Absen</span><span className="v">{n(att.kali_lupa_absen)} Kali</span></div>
                      <div className="lp-slip-att-row"><span>Ijin Setengah Hari</span><span className="v">{n(att.kali_izin_setengah_hari)} Kali</span></div>
                      <div className="lp-slip-att-row"><span>Ijin Ditengah Jam Kerja</span><span className="v">{n(att.kali_izin_tengah_jam)} Kali</span></div>
                    </div>
                  </div>
                </div>

                <div style={{marginTop:16, display:'flex', justifyContent:'space-between', gap:16, color:'#6b7280', fontSize:11}}>
                  <span>Dicetak: {new Date().toLocaleString("id-ID")}</span>
                  <span>{previewSlip.meta.status ? `Status: ${previewSlip.meta.status}` : ""}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </Dialog>

      {/* Settings dialog (simple) */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen} title="Pengaturan Acuan Nominal Payroll">
        {settings && (
          <div className="space-y-3">
            {([
              ["hari_kerja_standar","Hari Kerja Standar","hari"],
              ["tarif_lembur_default","Tarif Lembur Default","Rp"],
              ["persen_bpjs_kesehatan","BPJS Kesehatan","%"],
              ["persen_bpjs_tk","BPJS Ketenagakerjaan","%"],
              ["batas_maksimal_kasbon_persen","Batas Kasbon","% gaji"],
            ] as const).map(([key, label, suffix]) => (
              <label key={key} className="block">
                <span className="mb-1 block text-xs font-medium text-[var(--lp-ink-soft)]">{label}</span>
                <div className="flex items-center gap-2">
                  <Input type="number" value={(settings as any)[key]} onChange={(e) => {
                    const val = Number(e.target.value); qc.setQueryData(["payroll-v2-settings"], { ...(settings as any), [key]: val });
                  }} />
                  <span className="text-xs text-[var(--lp-ink-muted)]">{suffix}</span>
                </div>
              </label>
            ))}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setSettingsOpen(false)}>Tutup</Button>
              <Button onClick={() => settings && settingsMutation.mutate(settings)} disabled={settingsMutation.isPending}>{settingsMutation.isPending ? "Menyimpan..." : "Simpan"}</Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
