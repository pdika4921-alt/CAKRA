import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, Settings } from "lucide-react";
import { AndroidPageHeader } from "@/components/dashboard/android-compact";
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

function formatThousands(raw: string): string {
  const digits = String(raw ?? "").replace(/[^\d]/g, "");
  if (!digits) return "";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

interface RupiahInputProps {
  value: string;
  onChange: (raw: string) => void;
  onCommit?: (raw: string) => void;
  disabled?: boolean;
  className?: string;
  prefix?: string;
}

function RupiahInput({ value, onChange, onCommit, disabled, className, prefix }: RupiahInputProps) {
  return (
    <span className={`lp-payroll-input-wrap ${className || ""}`}>
      {prefix !== "" ? <span className="lp-payroll-input-prefix">{prefix ?? "Rp"}</span> : null}
      <input
        inputMode="numeric"
        value={formatThousands(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))}
        onBlur={() => onCommit?.(value)}
      />
    </span>
  );
}

interface PayrollSettings {
  id: number;
  hari_kerja_standar: number;
  tarif_lembur_default: number;
  persen_bpjs_kesehatan: number;
  persen_bpjs_tk: number;
  progresif_tier_1: number;
  progresif_tier_2: number;
  progresif_tier_3: number;
  batas_maksimal_kasbon_persen: number;
}

interface MasterGaji {
  user_id: number;
  full_name: string;
  site_id: number | null;
  role: string;
  jabatan: "Anggota" | "Danru";
  gaji_pokok: number;
  tarif_lembur_per_jam: number;
  ikut_bpjs: number;
  potongan_bpjs_tetap: number;
}

interface PayrollPeriod {
  id: number;
  bulan: string;
  tahun: number;
  site_lokasi: string;
  status: "DRAFT" | "FINAL" | "PUBLISHED";
  created_at: string;
  cutoff_mulai?: string | null;
  cutoff_selesai?: string | null;
  finalized_at?: string | null;
  published_at?: string | null;
}

interface PayrollDetail {
  id: number;
  payroll_id: number;
  user_id: number;
  full_name: string;
  nik?: string;
  join_date?: string;
  lokasi_tugas?: string;
  jabatan: string;
  gaji_pokok: number;
  ikut_bpjs: number;
  total_hadir: number;
  gaji_absen: number;
  total_jam_lembur: number;
  nominal_lembur: number;
  tunjangan_progresif: number;
  potongan_bpjs: number;
  potongan_kasbon: number;
  total_thp: number;
  hari_tidak_hadir?: number;
  hari_cuti?: number;
  hari_izin?: number;
  hari_sakit?: number;
  kali_terlambat?: number;
  kali_pulang_cepat?: number;
  kali_lupa_absen?: number;
  kali_izin_setengah_hari?: number;
  kali_izin_tengah_jam?: number;
  kali_shift_malam?: number;
  persen_checkpoint?: number;
  jam_lembur_terbobot?: number;
  total_pendapatan?: number;
  total_potongan?: number;
  komponen?: Array<{ nama: string; tipe: "PENDAPATAN"|"POTONGAN"; jumlah: number; dasar_hitung?: string | null }>;
}

interface KasbonApprovalRow {
  id: number;
  user_id: number;
  amount: number;
  installments: number;
  remaining_balance: number;
  status: string;
  approved_amount?: number | null;
  approved_installments?: number | null;
  approval_note?: string | null;
  approved_by_name?: string | null;
}

export default function PayrollV2Page() {
  const navigate = useNavigate();
  const { user, sites, selectedCompanyId, can } = useAuth();
  const qc = useQueryClient();

  const [bulan, setBulan] = useState(String(new Date().getMonth() + 1));
  const [tahun, setTahun] = useState(String(new Date().getFullYear()));
  const [siteId, setSiteId] = useState("");
  const [selectedPeriodId, setSelectedPeriodId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [masterOpen, setMasterOpen] = useState(false);
  const [payrollImportFile, setPayrollImportFile] = useState<File | null>(null);
  const payrollImportInputRef = useRef<HTMLInputElement>(null);
  const [payrollImportBusy, setPayrollImportBusy] = useState(false);

  const {
    data: settingsRaw,
    isError: settingsError,
    error: settingsErrorObj,
  } = useQuery({
    queryKey: ["payroll-v2-settings"],
    queryFn: () => apiFetch<PayrollSettings>("/api/payroll/v2/settings"),
  });

  const { data: masterGajiRaw, isError: masterGajiError } = useQuery({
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

  const { data: kasbonData } = useQuery({
    queryKey: ["payroll-v2-kasbon", selectedCompanyId, selectedPeriodId],
    queryFn: () =>
      apiFetch<{ kasbons?: KasbonApprovalRow[] }>(
        `/api/kasbon?companyId=${selectedCompanyId || ""}`,
      ),
  });

  // Normalisasi: API bisa saja mengembalikan bentuk tak terduga. Jangan biarkan
  // `.map` / properti dipanggil pada nilai yang bukan array/objek.
  const settings = settingsRaw && !Array.isArray(settingsRaw) && typeof settingsRaw === "object" ? settingsRaw : undefined;
  const masterGaji: MasterGaji[] = Array.isArray(masterGajiRaw) ? masterGajiRaw : [];
  const periods: PayrollPeriod[] = Array.isArray(periodsRaw) ? periodsRaw : [];
  const details: PayrollDetail[] = Array.isArray(detailData?.details) ? detailData!.details : [];
  const kasbons: KasbonApprovalRow[] = Array.isArray(kasbonData?.kasbons)
    ? kasbonData.kasbons
    : [];
  const period = detailData?.period ?? undefined;
  const siteList = Array.isArray(sites) ? sites : [];

  const dataError = settingsError || masterGajiError || periodsError || detailsError;
  const dataErrorMessage =
    (settingsErrorObj as Error | null)?.message ||
    "Sebagian data payroll gagal dimuat dari server.";
  const currentPeriodLabel = period
    ? `${period.bulan} ${period.tahun}${period.site_lokasi ? ` - ${period.site_lokasi}` : ""}`
    : `${bulan}/${tahun}`;

  const downloadPayrollTemplate = async () => {
    try {
      const token = getAuthToken();
      const blob = await apiDownloadBlob(`/api/payroll/v2/template-excel?companyId=${selectedCompanyId || ""}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `payroll_template_${bulan}_${tahun}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setDownloadState({ tone: "success", message: "Template Excel payroll berhasil diunduh. Isi data karyawan lalu unggah kembali." });
    } catch (error) {
      setDownloadState({ tone: "error", message: `Gagal mengunduh template Excel: ${error instanceof Error ? error.message : "terjadi kesalahan"}` });
    }
  };

  const { data: companyProfile } = useQuery({
    queryKey: ["payroll-v2-company-profile", selectedCompanyId],
    queryFn: () => apiFetch<any>(`/api/payroll/v2/company-profile?companyId=${selectedCompanyId || ""}`),
    enabled: Boolean(selectedCompanyId),
  });

  const exportSlip = async (detail: PayrollDetail, format: "pdf" | "csv") => {
    setDownloadingSlip(format);
    setDownloadState(null);
    try {
      const pending = draftInputs[detail.id];
      const tunjangan = Number(pending?.tunjangan ?? detail.tunjangan_progresif);
      const kasbon = Number(pending?.kasbon ?? detail.potongan_kasbon);
      const totalThp = detail.gaji_absen + detail.nominal_lembur + tunjangan - (detail.potongan_bpjs + kasbon);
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
        tunjangan_progresif: tunjangan,
        potongan_bpjs: detail.potongan_bpjs,
        potongan_kasbon: kasbon,
        total_thp: totalThp,
        total_pendapatan: (detail as any).total_pendapatan,
        total_potongan: (detail as any).total_potongan,
        gaji_bersih: totalThp,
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
        companyName: companyProfile?.name || "Cakra Guard",
        companyAddress: companyProfile?.address || undefined,
        companyCity: companyProfile?.city || undefined,
        companyLogoUrl: companyProfile?.logo_url || undefined,
        hrdName: companyProfile?.hrd_name || undefined,
        hrdSignatureUrl: companyProfile?.hrd_signature_url || undefined,
      };
      const filename = payrollSlipFilename(slip, currentPeriodLabel, format);
      const saved = format === "pdf"
        ? await downloadPdf({ filename, blob: await createPayrollSlipPdf(slip, meta), title: `Slip Gaji ${detail.full_name}` })
        : await (() => { const csv = payrollSlipCsv(slip, meta); return downloadCsv({ filename, headers: csv.headers, rows: csv.rows, title: `Slip Gaji ${detail.full_name}` }); })();
      setDownloadState({ tone: "success", message: `${saved.filename} berhasil dibuat (${saved.location}). ${saved.shared ? "Dialog buka/simpan sudah dibuka." : "Buka lewat aplikasi Files/PDF."}` });
    } catch (error) {
      setDownloadState({ tone: "error", message: `Gagal mengunduh slip ${format.toUpperCase()}: ${error instanceof Error ? error.message : "terjadi kesalahan"}` });
    } finally {
      setDownloadingSlip(null);
    }
  };

  const [draftInputs, setDraftInputs] = useState<Record<number, { tunjangan: string; kasbon: string }>>({});
  const [savedId, setSavedId] = useState<number | null>(null);
  const saveTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const [openCard, setOpenCard] = useState<number | null>(null);
  const [downloadingSlip, setDownloadingSlip] = useState<"pdf" | "csv" | null>(null);
  const [downloadState, setDownloadState] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  // Otomatis pilih periode terbaru agar data payroll langsung tampil saat
  // halaman dibuka (tanpa harus klik periode dulu).
  useEffect(() => {
    if (selectedPeriodId === null && periods.length > 0) {
      setSelectedPeriodId(periods[0].id);
    }
  }, [periods, selectedPeriodId]);

  const getInput = (d: PayrollDetail) => draftInputs[d.id] || {
    tunjangan: String(d.tunjangan_progresif),
    kasbon: String(d.potongan_kasbon),
  };

  const updateDetailMutation = useMutation({
    mutationFn: (vars: { id: number; tunjangan: string; kasbon: string }) =>
      apiFetch(`/api/payroll/v2/details/${vars.id}`, {
        method: "PUT",
        body: JSON.stringify({
          tunjangan_progresif: Number(vars.tunjangan || 0),
          potongan_kasbon: Number(vars.kasbon || 0),
        }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll-v2-details", selectedPeriodId] }),
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/payroll/v2/periods", {
        method: "POST",
        body: JSON.stringify({ bulan, tahun: Number(tahun), site_lokasi: siteId }),
      }),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ["payroll-v2-periods"] });
      setSelectedPeriodId(res.id);
    },
  });

  const finalizeMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/payroll/v2/periods/${selectedPeriodId}/finalize`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payroll-v2-details", selectedPeriodId] });
      qc.invalidateQueries({ queryKey: ["payroll-v2-periods"] });
    },
  });
  const publishMutation = useMutation({
    mutationFn: (periodId: number) => apiFetch(`/api/payroll/v2/periods/${periodId}/publish`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payroll-v2-details", selectedPeriodId] });
      qc.invalidateQueries({ queryKey: ["payroll-v2-periods"] });
    },
  });

  const updateSettingsMutation = useMutation({
    mutationFn: (vars: Partial<PayrollSettings>) =>
      apiFetch("/api/payroll/v2/settings", { method: "PUT", body: JSON.stringify(vars) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll-v2-settings"] }),
  });

  const updateMasterMutation = useMutation({
    mutationFn: (vars: { user_id: number; jabatan: string; gaji_pokok: string; tarif_lembur_per_jam: string; ikut_bpjs: boolean }) =>
      apiFetch(`/api/payroll/v2/master-gaji/${vars.user_id}`, {
        method: "PUT",
        body: JSON.stringify({
          jabatan: vars.jabatan,
          gaji_pokok: Number(vars.gaji_pokok || 0),
          tarif_lembur_per_jam: Number(vars.tarif_lembur_per_jam || 0),
          ikut_bpjs: vars.ikut_bpjs,
        }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll-v2-master-gaji", selectedCompanyId] }),
  });

  const importPayrollExcelMutation = useMutation({
    mutationFn: async (vars: { file: File; bulan: string; tahun: string; site_lokasi?: string }) => {
      const formData = new FormData();
      formData.append("file", vars.file);
      formData.append("bulan", vars.bulan);
      formData.append("tahun", vars.tahun);
      if (vars.site_lokasi) formData.append("site_lokasi", vars.site_lokasi);
      return apiFetch<{
        ok: boolean;
        file?: string;
        periodId?: number;
        updated?: Array<{ email: string; user_id: number }>;
        skipped?: Array<{ email: string; reason: string }>;
      }>("/api/payroll/v2/import-excel", { method: "POST", body: formData });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["payroll-v2-periods"] });
      if (res.periodId) qc.invalidateQueries({ queryKey: ["payroll-v2-details", res.periodId] });
      qc.invalidateQueries({ queryKey: ["payroll-v2-master-gaji", selectedCompanyId] });
      setPayrollImportFile(null);
      const skipped = res.skipped && res.skipped.length ? ` (${res.skipped.length} baris dilewati: ${res.skipped.map((s) => s.email).join(", ")})` : "";
      setDownloadState({ tone: "success", message: `Berhasil mengimpor ${res.updated?.length ?? 0} baris payroll dari ${res.file ?? "file Excel"}${skipped}.` });
    },
    onError: (error) =>
      setDownloadState({ tone: "error", message: `Gagal mengimpor file Excel: ${error instanceof Error ? error.message : "terjadi kesalahan"}` }),
  });

  const totals = useMemo(() => {
    let thp = 0;
    let lembur = 0;
    let kasbon = 0;
    for (const d of details) {
      thp += d.total_thp;
      lembur += d.nominal_lembur;
      kasbon += d.potongan_kasbon;
    }
    return { thp, lembur, kasbon };
  }, [details]);

  if (IS_ANDROID_BUILD) {
    const isFinal = period?.status === "FINAL" || period?.status === "PUBLISHED";
  const isPublished = period?.status === "PUBLISHED";
  const canManagePayroll = can("payroll.manage");
  const canViewAllPayroll = can("payroll.view_all") || canManagePayroll;

    const handleSaveDetail = (d: PayrollDetail) => {
      const input = getInput(d);
      updateDetailMutation.mutate({ id: d.id, tunjangan: input.tunjangan, kasbon: input.kasbon });
    };

    const scheduleSave = (d: PayrollDetail, next: { tunjangan: string; kasbon: string }) => {
      if (isFinal) return;
      if (saveTimers.current[d.id]) clearTimeout(saveTimers.current[d.id]);
      saveTimers.current[d.id] = setTimeout(() => {
        updateDetailMutation.mutate({ id: d.id, tunjangan: next.tunjangan, kasbon: next.kasbon }, {
          onSuccess: () => {
            setSavedId(d.id);
            setTimeout(() => setSavedId((cur) => (cur === d.id ? null : cur)), 1500);
          },
        });
      }, 500);
    };

    return (
      <div className="lp-payroll-shell">
        {/* Header */}
        <header className="lp-payroll-topbar">
          <button
            type="button"
            className="lp-payroll-back"
            aria-label="Kembali"
            onClick={() => navigate(MENU_HOME_PATH)}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <div className="lp-payroll-title-wrap">
            <h1 className="lp-payroll-title">Payroll & Slip Gaji</h1>
            <p className="lp-payroll-subtitle">Penggajian otomatis & acuan nilai</p>
          </div>
          <button
            type="button"
            className="lp-payroll-settings-btn"
            aria-label="Acuan Nilai"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings aria-hidden="true" />
            <span>Acuan Nilai</span>
          </button>
        </header>

        {/* Hero Summary Card */}
        <div className="lp-payroll-hero">
          <div className="lp-payroll-hero-top">
            <span className="lp-payroll-hero-label">Total Pengeluaran THP</span>
            <span className={`lp-payroll-hero-badge ${isFinal ? "is-final" : "is-draft"}`}>
              {isFinal ? "FINAL" : "DRAFT"}
            </span>
          </div>
          <p className="lp-payroll-hero-amount">{formatRupiah(totals.thp)}</p>
          <p className="lp-payroll-hero-period">Periode: {currentPeriodLabel}</p>
          <div className="lp-payroll-hero-metrics">
            <div className="lp-payroll-hero-metric">
              <span className="lp-payroll-hero-metric-label">Total Lembur</span>
              <span className="lp-payroll-hero-metric-value">{formatRupiah(totals.lembur)}</span>
            </div>
            <div className="lp-payroll-hero-metric">
              <span className="lp-payroll-hero-metric-label">Total Kasbon</span>
              <span className="lp-payroll-hero-metric-value">{formatRupiah(totals.kasbon)}</span>
            </div>
            <div className="lp-payroll-hero-metric">
              <span className="lp-payroll-hero-metric-label">Personel</span>
              <span className="lp-payroll-hero-metric-value">{details.length}</span>
            </div>
          </div>
        </div>

        {downloadState ? (
          <p className={`lp-download-note lp-download-note--${downloadState.tone}`} role="status">
            {downloadState.message}
          </p>
        ) : null}

        {/* Filter & Aksi */}
        <div className="lp-payroll-filter-card">
          <div className="lp-payroll-filter-row">
            <div className="lp-payroll-filter-field">
              <label className="lp-payroll-filter-label">Periode</label>
              <select
                className="lp-payroll-select"
                value={selectedPeriodId ?? ""}
                onChange={(e) => setSelectedPeriodId(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">Pilih periode</option>
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.bulan}/{p.tahun} · {p.status}
                  </option>
                ))}
              </select>
            </div>
            <div className="lp-payroll-filter-field">
              <label className="lp-payroll-filter-label">Site</label>
              <select
                className="lp-payroll-select"
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
              >
                <option value="">Semua site</option>
                {siteList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="button"
            className="lp-payroll-add-period"
            onClick={() => generateMutation.mutate()}
            disabled={generateMutation.isPending}
          >
            + Periode Baru
          </button>
          <div className="lp-payroll-filter-row">
            <button
              type="button"
              className="lp-payroll-btn-outline"
              onClick={() => generateMutation.mutate()}
              disabled={generateMutation.isPending}
            >
              {generateMutation.isPending ? "Menarik..." : "Tarik Absensi"}
            </button>
            <button
              type="button"
              className="lp-payroll-btn-solid"
              onClick={() => (isFinal ? null : finalizeMutation.mutate())}
              disabled={isFinal || finalizeMutation.isPending || !selectedPeriodId}
            >
              {isFinal ? "Sudah Final" : (finalizeMutation.isPending ? "Memfinalisasi..." : "Finalisasi & Kunci")}
            </button>
            <button
              type="button"
              className="lp-payroll-btn-outline"
              onClick={() => selectedPeriodId && publishMutation.mutate(selectedPeriodId)}
              disabled={!isFinal || publishMutation.isPending || !selectedPeriodId || period?.status === "PUBLISHED"}
            >
              {period?.status === "PUBLISHED" ? "Sudah Terbit" : (publishMutation.isPending ? "Menerbitkan..." : "Terbitkan Slip")}
            </button>
          </div>
        </div>

        {/* Card list */}
        {selectedPeriodId && details.length > 0 && (
          <div className="lp-payroll-card-list">
            {details.map((d) => {
              const input = getInput(d);
              const batas = Math.round(d.gaji_pokok * 0.4);
              const kasbonNum = Number(input.kasbon || 0);
              const overLimit = kasbonNum > batas;
              const thpCalc =
                d.gaji_absen +
                d.nominal_lembur +
                Number(input.tunjangan || 0) -
                (d.potongan_bpjs + Number(input.kasbon || 0));
              const approvedKasbon = kasbons.find(
                (k) =>
                  k.user_id === d.user_id &&
                  (k.status === "approved" || k.status === "settled") &&
                  Number(k.approved_amount || 0) > 0,
              );
              const approvedNominal = Number(approvedKasbon?.approved_amount || 0);
              const approvedTenor = Number(approvedKasbon?.approved_installments || 0);
              const approvedPerPeriod =
                approvedNominal > 0 && approvedTenor > 0
                  ? Math.ceil(approvedNominal / approvedTenor)
                  : 0;
              const badgeColor = d.jabatan === "Danru" ? "gold" : "blue";
              return (
                <div key={d.id} className="lp-payroll-emp-card">
                  {/* Header */}
                  <div className="lp-payroll-emp-header">
                    <div className="lp-payroll-emp-name-wrap">
                      <span className="lp-payroll-emp-name">{d.full_name}</span>
                      <span className={`lp-payroll-emp-badge is-${badgeColor}`}>{d.jabatan}</span>
                    </div>
                    <span className="lp-payroll-emp-bpjs">
                      BPJS: {d.ikut_bpjs ? "Aktif" : "Non"} · {formatRupiah(d.potongan_bpjs)}
                    </span>
                    <button
                      type="button"
                      className="lp-payroll-emp-toggle"
                      aria-label={openCard === d.id ? "Sembunyikan" : "Tampilkan"}
                      onClick={() => setOpenCard(openCard === d.id ? null : d.id)}
                    >
                      {openCard === d.id ? "Sembunyikan" : "Detail"}
                    </button>
                  </div>

                  {openCard === d.id ? (
                  <>
                  {/* Body 2x2 */}
                  <div className="lp-payroll-emp-grid">
                    <div className="lp-payroll-emp-cell">
                      <span className="lp-payroll-emp-cell-label">Kehadiran</span>
                      <span className="lp-payroll-emp-cell-value">
                        {d.total_hadir} Hari
                      </span>
                      <span className="lp-payroll-emp-cell-sub">
                        Gaji Absen: {formatRupiah(d.gaji_absen)}
                      </span>
                    </div>
                    <div className="lp-payroll-emp-cell">
                      <span className="lp-payroll-emp-cell-label">Lembur</span>
                      <span className="lp-payroll-emp-cell-value">
                        {d.total_jam_lembur} Jam
                      </span>
                      <span className="lp-payroll-emp-cell-sub">
                        {formatRupiah(d.nominal_lembur)}
                      </span>
                    </div>
                    <div className="lp-payroll-emp-cell">
                      <span className="lp-payroll-emp-cell-label">Tunjangan Progresif</span>
                      <RupiahInput
                        value={input.tunjangan}
                        disabled={isFinal}
                        onChange={(raw) => {
                          const next = { ...input, tunjangan: raw };
                          setDraftInputs((prev) => ({ ...prev, [d.id]: next }));
                          scheduleSave(d, next);
                        }}
                        onCommit={() => handleSaveDetail(d)}
                      />
                    </div>
                    <div className="lp-payroll-emp-cell">
                      <span className="lp-payroll-emp-cell-label">Potongan Kasbon</span>
                      <RupiahInput
                        value={input.kasbon}
                        disabled={isFinal}
                        onChange={(raw) => {
                          const next = { ...input, kasbon: raw };
                          setDraftInputs((prev) => ({ ...prev, [d.id]: next }));
                          scheduleSave(d, next);
                        }}
                        onCommit={() => handleSaveDetail(d)}
                        className={overLimit ? "is-over" : ""}
                      />
                      {overLimit && <span className="lp-payroll-emp-warn">Melebihi 40%</span>}
                      {approvedKasbon ? (
                        <span className="lp-payroll-emp-cell-sub">
                          Disetujui {formatRupiah(approvedNominal)} · Tenor {approvedTenor}x ·
                          Cicilan {formatRupiah(approvedPerPeriod)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="lp-payroll-emp-footer">
                    <div className="lp-payroll-emp-thp">
                      <span className="lp-payroll-emp-thp-label">THP Diterima</span>
                      <span className="lp-payroll-emp-thp-value">{formatRupiah(thpCalc)}</span>
                    </div>
                    <div className="lp-payroll-emp-actions">
                      {savedId === d.id ? <span className="lp-payroll-emp-saved">Tersimpan ✓</span> : null}
                      <button
                        type="button"
                        className="lp-payroll-emp-slip"
                        onClick={() => void exportSlip(d, "pdf")}
                        disabled={downloadingSlip !== null}
                      >
                        <Download aria-hidden="true" />
                        {downloadingSlip === "pdf" ? "..." : "PDF"}
                      </button>
                    </div>
                  </div>
                  </>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {dataError && (
          <div className="lp-payroll-error" role="alert">
            <p className="font-semibold">Data payroll gagal dimuat</p>
            <p className="mt-0.5">{dataErrorMessage}</p>
          </div>
        )}

        {/* Settings dialog */}
        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen} title="Pengaturan Acuan Nominal">
          {settings && (
            <div className="space-y-3">
              {[
                ["hari_kerja_standar", "Hari Kerja Standar", settings.hari_kerja_standar],
                ["tarif_lembur_default", "Tarif Lembur Default", settings.tarif_lembur_default],
                ["progresif_tier_1", "Progresif Tier 1", settings.progresif_tier_1],
                ["progresif_tier_2", "Progresif Tier 2", settings.progresif_tier_2],
                ["progresif_tier_3", "Progresif Tier 3", settings.progresif_tier_3],
                ["batas_maksimal_kasbon_persen", "Batas Kasbon (%)", settings.batas_maksimal_kasbon_persen],
              ].map(([key, label, value]) => (
                <div key={key} className="space-y-1">
                  <label className="text-xs text-[var(--lp-ink-soft)]">{label}</label>
                  <Input
                    className="h-9 text-xs"
                    defaultValue={value as number}
                    onBlur={(e) =>
                      updateSettingsMutation.mutate({ [key as string]: Number(e.target.value) } as any)
                    }
                  />
                </div>
              ))}
              <div className="flex justify-end">
                <Button size="sm" onClick={() => setSettingsOpen(false)}>
                  Tutup
                </Button>
              </div>
            </div>
          )}
        </Dialog>

        <p className="lp-tactical-footer">Cakra Guard™</p>
      </div>
    );
  }

  const isFinal = period?.status === "FINAL" || period?.status === "PUBLISHED";
  const isPublished = period?.status === "PUBLISHED";
  const canManagePayroll = can("payroll.manage");
  const canViewAllPayroll = can("payroll.view_all") || canManagePayroll;

  return (
    <div className="space-y-4">
      {IS_ANDROID_BUILD ? (
        <AndroidPageHeader title="Payroll" description="Penggajian & acuan nilai." />
      ) : (
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-lg font-bold text-[var(--lp-ink)]">Payroll (Penggajian)</h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              Generate data absensi, hitung THP, validasi kasbon, finalisasi.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            Pengaturan Acuan Nominal
          </Button>
        </div>
      )}

      {downloadState ? (
        <p className={`lp-download-note lp-download-note--${downloadState.tone}`} role="status">
          {downloadState.message}
        </p>
      ) : null}

      {dataError && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--lp-alert)] bg-[var(--lp-alert-soft,#fee2e2)] px-3 py-2 text-xs text-[var(--lp-alert-ink)]"
        >
          <p className="font-semibold">Data payroll gagal dimuat</p>
          <p className="mt-0.5">{dataErrorMessage}</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Card className="min-w-0">
          <CardHeader className="gap-0.5 p-2.5 pb-1">
            <CardDescription className="text-[11px]">Total THP</CardDescription>
            <CardTitle className="font-mono text-sm tabular-nums text-[var(--lp-safe-ink)]">
              {formatRupiah(totals.thp)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="min-w-0">
          <CardHeader className="gap-0.5 p-2.5 pb-1">
            <CardDescription className="text-[11px]">Total Lembur</CardDescription>
            <CardTitle className="font-mono text-sm tabular-nums">{formatRupiah(totals.lembur)}</CardTitle>
          </CardHeader>
        </Card>
        <Card className="min-w-0">
          <CardHeader className="gap-0.5 p-2.5 pb-1">
            <CardDescription className="text-[11px]">Total Kasbon</CardDescription>
            <CardTitle className="font-mono text-sm tabular-nums">{formatRupiah(totals.kasbon)}</CardTitle>
          </CardHeader>
        </Card>
        <Card className="min-w-0">
          <CardHeader className="gap-0.5 p-2.5 pb-1">
            <CardDescription className="text-[11px]">Status</CardDescription>
            <CardTitle className="text-sm">
              {period ? (
                <StatusText tone={period.status === "FINAL" ? "emerald" : "amber"}>{period.status}</StatusText>
              ) : (
                "—"
              )}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-2 p-3">
          <div className="space-y-1">
            <label className="text-xs text-[var(--lp-ink-soft)]">Bulan</label>
            <Input className="h-9 w-20 text-xs" value={bulan} onChange={(e) => setBulan(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-[var(--lp-ink-soft)]">Tahun</label>
            <Input className="h-9 w-24 text-xs" value={tahun} onChange={(e) => setTahun(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-[var(--lp-ink-soft)]">Site</label>
            <Select className="h-9 w-40 text-xs" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">Semua site</option>
              {siteList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <Button variant="outline" size="sm" onClick={() => void downloadPayrollTemplate()}>
            <Download className="h-4 w-4" />
            Unduh Template Excel
          </Button>
          <Button variant="outline" size="sm" onClick={() => payrollImportInputRef.current?.click()} disabled={payrollImportBusy}>
            <Download className="h-4 w-4" />
            Impor dari Excel
          </Button>
          <input
            ref={payrollImportInputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setPayrollImportFile(f);
            }}
          />
          <Button size="sm" onClick={() => generateMutation.mutate()} disabled={generateMutation.isPending}>
            {generateMutation.isPending ? "Menarik..." : "Tarik Data Absensi"}
          </Button>
          {IS_ANDROID_BUILD ? (
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              Pengaturan
            </Button>
          ) : null}
          {period && (
            <Button
              size="sm"
              variant={isFinal ? "outline" : "default"}
              onClick={() => (isFinal ? null : finalizeMutation.mutate())}
              disabled={isFinal || finalizeMutation.isPending}
            >
              {isFinal ? "Dikunci" : "Finalisasi & Kunci"}
            </Button>
          )}
        </CardContent>
      </Card>

      {periods && periods.length > 0 && (
        <Card>
          <CardHeader className="gap-0.5 p-3 pb-1.5">
            <CardTitle className="text-[13px]">Periode Payroll</CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            <div className="flex flex-wrap gap-2">
              {periods.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPeriodId(p.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${selectedPeriodId === p.id ? "border-[var(--map-maroon,#7b0d0d)] bg-[var(--map-maroon,#7b0d0d)] text-white" : "border-[var(--lp-line)] text-[var(--lp-ink-soft)]"}`}
                >
                  {p.bulan}/{p.tahun} · {p.status}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {selectedPeriodId && (
        <Card>
          <CardHeader className="gap-0.5 p-3 pb-1.5">
            <CardTitle className="text-[13px]">Rekap Payroll</CardTitle>
            <CardDescription className="text-[11px]">
              Edit tunjangan progresif & kasbon, THP otomatis. Batas kasbon 40% gaji pokok.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto p-3 pt-0">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--lp-line)] text-left">
                  <th className="py-2 pr-2 font-medium">Nama / Jabatan</th>
                  <th className="py-2 pr-2 font-medium text-right">Hadir</th>
                  <th className="py-2 pr-2 font-medium text-right">Gaji Absen</th>
                  <th className="py-2 pr-2 font-medium text-right">Lembur</th>
                  <th className="py-2 pr-2 font-medium text-right">Tunjangan</th>
                  <th className="py-2 pr-2 font-medium text-right">BPJS</th>
                  <th className="py-2 pr-2 font-medium text-right">Kasbon</th>
                  <th className="py-2 pr-2 font-medium text-right">THP</th>
                  <th className="py-2 font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lp-line)]">
                {details.map((d) => {
                  const input = getInput(d);
                  const batas = Math.round(d.gaji_pokok * 0.4);
                  const kasbonNum = Number(input.kasbon || 0);
                  const overLimit = kasbonNum > batas;
                  return (
                    <tr key={d.id}>
                      <td className="py-2 pr-2">
                        <div className="font-medium">{d.full_name}</div>
                        <div className="text-[10px] text-[var(--lp-ink-soft)]">{d.jabatan}</div>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums">{d.total_hadir}</td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums">{formatRupiah(d.gaji_absen)}</td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums">
                        {d.total_jam_lembur} jam
                        <div className="text-[10px]">{formatRupiah(d.nominal_lembur)}</div>
                      </td>
                      <td className="py-2 pr-2">
                        <Input
                          className="h-8 w-24 text-xs"
                          value={input.tunjangan}
                          disabled={isFinal}
                          onChange={(e) => setDraftInputs((prev) => ({ ...prev, [d.id]: { ...input, tunjangan: e.target.value } }))}
                        />
                      </td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums text-[var(--lp-amber-ink)]">
                        -{formatRupiah(d.potongan_bpjs)}
                      </td>
                      <td className="py-2 pr-2">
                        <Input
                          className={`h-8 w-24 text-xs ${overLimit ? "border-[var(--lp-alert)] text-[var(--lp-alert-ink)]" : ""}`}
                          value={input.kasbon}
                          disabled={isFinal}
                          onChange={(e) => setDraftInputs((prev) => ({ ...prev, [d.id]: { ...input, kasbon: e.target.value } }))}
                        />
                        {overLimit && <div className="text-[10px] text-[var(--lp-alert-ink)]">Melebihi 40%</div>}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono font-bold tabular-nums text-[var(--lp-safe-ink)]">
                        {formatRupiah(
                          d.gaji_absen +
                            d.nominal_lembur +
                            Number(input.tunjangan || 0) -
                            (d.potongan_bpjs + Number(input.kasbon || 0)),
                        )}
                      </td>
                      <td className="py-2">
                        <div className="flex flex-wrap gap-1">
                          {!isFinal && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 px-2 text-xs"
                              onClick={() => updateDetailMutation.mutate({ id: d.id, tunjangan: input.tunjangan, kasbon: input.kasbon })}
                            >
                              Simpan
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 px-2 text-xs"
                            disabled={downloadingSlip !== null}
                            onClick={() => void exportSlip(d, "pdf")}
                          >
                            <Download className="h-3.5 w-3.5" />
                            PDF
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen} title="Pengaturan Acuan Nominal">
        {settings && (
          <div className="space-y-3">
            {[
              ["hari_kerja_standar", "Hari Kerja Standar", settings.hari_kerja_standar],
              ["tarif_lembur_default", "Tarif Lembur Default", settings.tarif_lembur_default],
              ["progresif_tier_1", "Progresif Tier 1", settings.progresif_tier_1],
              ["progresif_tier_2", "Progresif Tier 2", settings.progresif_tier_2],
              ["progresif_tier_3", "Progresif Tier 3", settings.progresif_tier_3],
              ["batas_maksimal_kasbon_persen", "Batas Kasbon (%)", settings.batas_maksimal_kasbon_persen],
            ].map(([key, label, value]) => (
              <div key={key} className="space-y-1">
                <label className="text-xs text-[var(--lp-ink-soft)]">{label}</label>
                <Input
                  className="h-9 text-xs"
                  defaultValue={value as number}
                  onBlur={(e) =>
                    updateSettingsMutation.mutate({ [key as string]: Number(e.target.value) } as any)
                  }
                />
              </div>
            ))}
            <div className="flex justify-end">
              <Button size="sm" onClick={() => setSettingsOpen(false)}>
                Tutup
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog open={masterOpen} onOpenChange={setMasterOpen} title="Master Gaji Karyawan">
        <div className="space-y-2">
          {(masterGaji || []).map((m) => (
            <div key={m.user_id} className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--lp-line)] p-2 text-xs">
              <div className="col-span-2 font-medium">
                {m.full_name} · {m.jabatan}
              </div>
              <Input
                className="h-8 text-xs"
                defaultValue={m.gaji_pokok}
                placeholder="Gaji pokok"
                onBlur={(e) =>
                  updateMasterMutation.mutate({
                    user_id: m.user_id,
                    jabatan: m.jabatan,
                    gaji_pokok: e.target.value,
                    tarif_lembur_per_jam: String(m.tarif_lembur_per_jam),
                    ikut_bpjs: Boolean(m.ikut_bpjs),
                  })
                }
              />
              <Input
                className="h-8 text-xs"
                defaultValue={m.tarif_lembur_per_jam}
                placeholder="Tarif lembur"
                onBlur={(e) =>
                  updateMasterMutation.mutate({
                    user_id: m.user_id,
                    jabatan: m.jabatan,
                    gaji_pokok: String(m.gaji_pokok),
                    tarif_lembur_per_jam: e.target.value,
                    ikut_bpjs: Boolean(m.ikut_bpjs),
                  })
                }
              />
              <select
                className="col-span-2 h-8 rounded-md border border-[var(--lp-line)] px-2 text-xs"
                defaultValue={m.jabatan}
                onChange={(e) =>
                  updateMasterMutation.mutate({
                    user_id: m.user_id,
                    jabatan: e.target.value,
                    gaji_pokok: String(m.gaji_pokok),
                    tarif_lembur_per_jam: String(m.tarif_lembur_per_jam),
                    ikut_bpjs: Boolean(m.ikut_bpjs),
                  })
                }
              >
                <option value="Anggota">Anggota</option>
                <option value="Danru">Danru</option>
              </select>
            </div>
          ))}
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setMasterOpen(false)}>
              Tutup
            </Button>
          </div>
        </div>
      </Dialog>

      {!IS_ANDROID_BUILD && canManagePayroll && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setMasterOpen(true)}>
            Master Gaji
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            Pengaturan Acuan
          </Button>
          <span className="text-xs text-[var(--lp-ink-soft)]">
            Status periode: {period?.status || "-"} {period?.status === "PUBLISHED" ? "(slip sudah tampil ke satpam)" : ""}
          </span>
        </div>
      )}
    </div>
  );
}


