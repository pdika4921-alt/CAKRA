import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calculator, Check, Download, Lock, Plus, Printer, Settings2, X } from "lucide-react";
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
import { exportRowsToCsv, formatRupiah } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";

interface PayrollResponse {
  periods: Array<{
    id: number;
    period_month: string;
    status: string;
    locked_at?: string;
    locked_by_name?: string;
  }>;
  slips: Array<{
    id: number;
    full_name: string;
    nik: string;
    ptkp_status: string;
    role: string;
    base_salary: number;
    allowances: number;
    overtime_pay: number;
    late_deduction: number;
    bpjs_employee: number;
    bpjs_company: number;
    pph21_ter: number;
    ter_category: string;
    ter_rate_percent: number;
    kasbon_deduction: number;
    net_salary: number;
  }>;
  bpjsConfigs: Array<{
    id: number;
    program_code: string;
    program_name: string;
    employee_rate: number;
    company_rate: number;
    wage_cap: number | null;
  }>;
  terConfigs: Array<{
    id: number;
    ter_category: string;
    min_gross: number;
    max_gross: number | null;
    rate_percent: number;
    pmk_reference: string;
  }>;
  kasbons: Array<{
    id: number;
    full_name: string;
    amount: number;
    installments: number;
    remaining_balance: number;
    reason: string;
    status: string;
    approved_by_name?: string;
  }>;
}

export default function PayrollPage() {
  const { user, selectedCompanyId } = useAuth();
  const qc = useQueryClient();

  const [periodMonth, setPeriodMonth] = useState("2026-11");
  const [slipModal, setSlipModal] = useState<PayrollResponse["slips"][0] | null>(null);
  const [configOpen, setConfigOpen] = useState(false);

  const [kasbonOpen, setKasbonOpen] = useState(false);
  const [kasbonAmt, setKasbonAmt] = useState("1000000");
  const [kasbonInst, setKasbonInst] = useState("2");
  const [kasbonReason, setKasbonReason] = useState("");

  const { data } = useQuery({
    queryKey: ["payroll", selectedCompanyId],
    queryFn: () =>
      apiFetch<PayrollResponse>(`/api/payroll?companyId=${selectedCompanyId || ""}`),
  });

  const activePeriod = data?.periods[0];

  const processMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/payroll/process", {
        method: "POST",
        body: JSON.stringify({ companyId: selectedCompanyId, periodMonth }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });

  const lockMutation = useMutation({
    mutationFn: (periodId: number) =>
      apiFetch(`/api/payroll/periods/${periodId}/lock`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });

  const createKasbonMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/kasbon", {
        method: "POST",
        body: JSON.stringify({
          companyId: selectedCompanyId,
          amount: Number(kasbonAmt),
          installments: Number(kasbonInst),
          reason: kasbonReason,
        }),
      }),
    onSuccess: () => {
      setKasbonOpen(false);
      setKasbonReason("");
      qc.invalidateQueries({ queryKey: ["payroll"] });
    },
  });

  const updateKasbonMutation = useMutation({
    mutationFn: (vars: { id: number; status: string }) =>
      apiFetch(`/api/kasbon/${vars.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: vars.status }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });

  const updateTerRateMutation = useMutation({
    mutationFn: (vars: { id: number; ratePercent: number }) =>
      apiFetch(`/api/payroll/ter/${vars.id}`, {
        method: "PUT",
        body: JSON.stringify({ ratePercent: vars.ratePercent }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["payroll"] }),
  });

  const isHrAdmin = user && ["super_admin", "company_admin"].includes(user.role);
  const canSupervise = user && ["super_admin", "company_admin", "supervisor"].includes(user.role);

  const androidHeaderActions: AndroidActionItem[] = [
    ...(isHrAdmin
      ? [
          {
            id: "process-payroll",
            label: processMutation.isPending ? "Menghitung..." : "Hitung",
            ariaLabel: "Hitung Payroll",
            icon: <Calculator className="h-4 w-4" />,
            tone: "primary" as const,
            disabled: processMutation.isPending,
            onClick: () => processMutation.mutate(),
          },
        ]
      : []),
    {
      id: "request-kasbon",
      label: "Kasbon",
      ariaLabel: "Ajukan Kasbon",
      icon: <Plus className="h-4 w-4" />,
      tone: "amber" as const,
      onClick: () => setKasbonOpen(true),
    },
    ...(isHrAdmin
      ? [
          {
            id: "payroll-config",
            label: "Tarif",
            ariaLabel: "Tabel Tarif TER dan BPJS",
            icon: <Settings2 className="h-4 w-4" />,
            tone: "secondary" as const,
            onClick: () => setConfigOpen(true),
          },
        ]
      : []),
  ];
  const androidHeaderColumns: 1 | 2 | 3 =
    androidHeaderActions.length >= 3 ? 3 : androidHeaderActions.length === 1 ? 1 : 2;

  return (
    <div className="space-y-6">
      {IS_ANDROID_BUILD ? (
        <AndroidPageHeader
          title="Payroll"
          description="Slip, kasbon & tarif."
          actions={
            <div className="space-y-2">
              {isHrAdmin ? (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="android-payroll-period"
                    className="shrink-0 text-[11.5px] text-[var(--lp-ink-soft)]"
                  >
                    Periode
                  </label>
                  <Input
                    id="android-payroll-period"
                    type="month"
                    className="h-10 flex-1 text-sm"
                    value={periodMonth}
                    onChange={(e) => setPeriodMonth(e.target.value)}
                  />
                </div>
              ) : null}
              <AndroidActions columns={androidHeaderColumns} actions={androidHeaderActions} />
            </div>
          }
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">
              Payroll, BPJS, PPh 21 TER & Manajemen Kasbon
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              Kalkulasi gaji berbasis tabel konfigurasi BPJS Kesehatan/Ketenagakerjaan & tarif
              efektif PPh 21 TER (PMK 168/2023).
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            {isHrAdmin && (
              <Button variant="outline" size="sm" onClick={() => setConfigOpen(true)}>
                <Settings2 className="h-4 w-4" />
                <span>Tabel Tarif TER & BPJS</span>
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setKasbonOpen(true)}>
              <Plus className="h-4 w-4" />
              <span>Ajukan Kasbon</span>
            </Button>
            {isHrAdmin && (
              <>
                <Input
                  type="month"
                  className="h-9 w-36 text-sm"
                  value={periodMonth}
                  onChange={(e) => setPeriodMonth(e.target.value)}
                />
                <Button
                  size="sm"
                  onClick={() => processMutation.mutate()}
                  disabled={processMutation.isPending}
                >
                  <Calculator className="h-4 w-4" />
                  <span>Hitung Payroll</span>
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        <p className="rounded-[var(--lp-radius-control)] border border-[var(--lp-amber)] bg-[var(--lp-amber-soft)] px-3 py-2 text-sm text-[var(--lp-amber-ink)]">
          Validasi HR/pajak sebelum pembayaran.
        </p>
      ) : (
        <div className="rounded-lg border border-[var(--lp-amber)] bg-[var(--lp-surface)] px-4 py-3 text-sm text-[var(--lp-amber-ink)]">
          <strong>Catatan Kepatuhan Pajak & BPJS:</strong> Perhitungan BPJS (JKN, JHT, JP, JKK, JKM)
          serta PPh 21 metode TER menggunakan tabel konfigurasi yang dapat disesuaikan di menu{" "}
          <em>Tabel Tarif TER & BPJS</em>. Seluruh angka perhitungan wajib divalidasi oleh ahli
          pajak atau konsultan HR sebelum digunakan pada pembayaran produksi resmi.
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        <AndroidCompactCard
          title="Slip gaji"
          description={`Periode ${activePeriod?.period_month || "draft"} · ${
            activePeriod?.status === "locked" ? "Dikunci" : "Draft"
          }`}
          actions={
            <AndroidActions
              actions={[
                ...(data?.slips.length
                  ? [
                      {
                        id: "export-payroll",
                        label: "CSV",
                        ariaLabel: "Ekspor CSV",
                        icon: <Download className="h-4 w-4" />,
                        tone: "secondary" as const,
                        onClick: () =>
                          exportRowsToCsv(
                            `rekap-bank-payroll-${activePeriod?.period_month || "draft"}.csv`,
                            [
                              "Nama",
                              "NIK",
                              "PTKP",
                              "Gaji Pokok",
                              "Tunjangan",
                              "Lembur",
                              "Pot. Telat",
                              "BPJS Karyawan",
                              "PPh 21 TER",
                              "Cicilan Kasbon",
                              "Take Home Pay",
                            ],
                            data.slips.map((s) => [
                              s.full_name,
                              s.nik,
                              s.ptkp_status,
                              s.base_salary,
                              s.allowances,
                              s.overtime_pay,
                              s.late_deduction,
                              s.bpjs_employee,
                              s.pph21_ter,
                              s.kasbon_deduction,
                              s.net_salary,
                            ]),
                          ),
                      },
                    ]
                  : []),
                ...(isHrAdmin && activePeriod?.status === "draft"
                  ? [
                      {
                        id: "lock-period",
                        label: "Kunci",
                        ariaLabel: "Kunci periode",
                        icon: <Lock className="h-4 w-4" />,
                        tone: "amber" as const,
                        onClick: () => lockMutation.mutate(activePeriod.id),
                      },
                    ]
                  : []),
              ]}
            />
          }
        >
          {data?.slips.length ? (
            <AndroidCompactList label="Daftar slip gaji">
              {data.slips.map((s) => (
                <AndroidCompactItem
                  key={s.id}
                  title={s.full_name}
                  meta={`${s.nik} · PTKP ${s.ptkp_status}`}
                  summary={
                    <span className="tabular-nums">Bersih {formatRupiah(s.net_salary)}</span>
                  }
                  status={<StatusText tone="neutral">TER {s.ter_category}</StatusText>}
                >
                  <p>Pokok: {formatRupiah(s.base_salary)}</p>
                  <p>Tunjangan: {formatRupiah(s.allowances)}</p>
                  <p>Lembur: {formatRupiah(s.overtime_pay)}</p>
                  <p>Pot. telat: {formatRupiah(s.late_deduction)}</p>
                  <p>
                    BPJS: {formatRupiah(s.bpjs_employee)} / {formatRupiah(s.bpjs_company)}
                  </p>
                  <p>PPh 21 ({s.ter_rate_percent}%): {formatRupiah(s.pph21_ter)}</p>
                  <p>Kasbon: {formatRupiah(s.kasbon_deduction)}</p>
                  <AndroidActions
                    actions={[
                      {
                        id: `slip-${s.id}`,
                        label: "Slip",
                        ariaLabel: "Lihat slip",
                        icon: <Printer className="h-4 w-4" />,
                        tone: "secondary",
                        fullWidth: true,
                        onClick: () => setSlipModal(s),
                      },
                    ]}
                  />
                </AndroidCompactItem>
              ))}
            </AndroidCompactList>
          ) : (
            <p className="py-2 text-sm text-[var(--lp-ink-soft)]">
              Belum ada slip. Tekan Hitung.
            </p>
          )}
        </AndroidCompactCard>
      ) : (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle>
                Rekap Slip Gaji{" "}
                {activePeriod ? `Periode ${activePeriod.period_month}` : "(Belum Diproses)"}
              </CardTitle>
              <CardDescription>
                {activePeriod?.status === "locked"
                  ? `Periode dikunci oleh ${activePeriod.locked_by_name}`
                  : "Klik Hitung Payroll untuk memproses gaji dan potongan cicilan kasbon."}
              </CardDescription>
            </div>
            <div className="no-print flex items-center gap-2">
              {data?.slips && data.slips.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    exportRowsToCsv(
                      `rekap-bank-payroll-${activePeriod?.period_month || "draft"}.csv`,
                      [
                        "Nama",
                        "NIK",
                        "PTKP",
                        "Gaji Pokok",
                        "Tunjangan",
                        "Lembur",
                        "Pot. Telat",
                        "BPJS Karyawan",
                        "PPh 21 TER",
                        "Cicilan Kasbon",
                        "Take Home Pay",
                      ],
                      data.slips.map((s) => [
                        s.full_name,
                        s.nik,
                        s.ptkp_status,
                        s.base_salary,
                        s.allowances,
                        s.overtime_pay,
                        s.late_deduction,
                        s.bpjs_employee,
                        s.pph21_ter,
                        s.kasbon_deduction,
                        s.net_salary,
                      ]),
                    )
                  }
                >
                  <Download className="h-4 w-4" />
                  <span>Ekspor Rekap Bank (CSV)</span>
                </Button>
              )}
              {isHrAdmin && activePeriod && activePeriod.status === "draft" && (
                <Button
                  variant="amber"
                  size="sm"
                  onClick={() => lockMutation.mutate(activePeriod.id)}
                >
                  <Lock className="h-4 w-4" />
                  <span>Kunci Periode</span>
                </Button>
              )}
            </div>
          </CardHeader>

          <CardContent className="overflow-x-auto">
            {data?.slips && data.slips.length > 0 ? (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Personel</th>
                    <th className="py-2 pr-3 font-medium">PTKP / TER</th>
                    <th className="py-2 pr-3 font-medium text-right">Pokok + Tunj.</th>
                    <th className="py-2 pr-3 font-medium text-right">BPJS (Kary.)</th>
                    <th className="py-2 pr-3 font-medium text-right">PPh 21 TER</th>
                    <th className="py-2 pr-3 font-medium text-right">Kasbon</th>
                    <th className="py-2 pr-3 font-medium text-right">Gaji Bersih</th>
                    <th className="py-2 font-medium text-right">Slip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--lp-line)]">
                  {data.slips.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium">{s.full_name}</div>
                        <div className="font-mono text-sm text-[var(--lp-ink-soft)]">{s.nik}</div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono">
                        {s.ptkp_status} · TER {s.ter_category} ({s.ter_rate_percent}%)
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {formatRupiah(s.base_salary + s.allowances)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[var(--lp-amber-ink)]">
                        -{formatRupiah(s.bpjs_employee)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[var(--lp-amber-ink)]">
                        -{formatRupiah(s.pph21_ter)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[var(--lp-alert-ink)]">
                        -{formatRupiah(s.kasbon_deduction)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono font-bold tabular-nums text-[var(--lp-safe-ink)]">
                        {formatRupiah(s.net_salary)}
                      </td>
                      <td className="py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-9 px-2 text-sm"
                          onClick={() => setSlipModal(s)}
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>Slip PDF</span>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="py-6 text-center text-sm text-[var(--lp-ink-soft)]">
                Belum ada slip gaji di periode aktif. Klik tombol <strong>Hitung Payroll</strong> di
                kanan atas untuk memproses otomatis.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {IS_ANDROID_BUILD ? (
        <AndroidCompactCard
          title="Kasbon"
          description="Pengajuan & persetujuan."
        >
          {data?.kasbons.length ? (
            <AndroidCompactList label="Daftar kasbon">
              {data.kasbons.map((k) => {
                const tone = (
                  k.status === "approved" || k.status === "settled"
                    ? "emerald"
                    : k.status === "rejected"
                      ? "red"
                      : "amber"
                ) as "emerald" | "red" | "amber";
                return (
                  <AndroidCompactItem
                    key={k.id}
                    title={k.full_name}
                    meta={`${formatRupiah(k.amount)} · ${k.installments}x`}
                    summary={
                      <span className="tabular-nums">Sisa {formatRupiah(k.remaining_balance)}</span>
                    }
                    status={<StatusText tone={tone}>{androidLabel(k.status)}</StatusText>}
                  >
                    <p>Alasan: {k.reason}</p>
                    {k.approved_by_name ? <p>Oleh: {k.approved_by_name}</p> : null}
                    {canSupervise && k.status === "pending" ? (
                      <AndroidActions
                        actions={[
                          {
                            id: `verify-kasbon-${k.id}`,
                            label: "Verifikasi",
                            ariaLabel: "Verifikasi Danru",
                            icon: <Check className="h-4 w-4" />,
                            tone: "safe" as const,
                            fullWidth: true,
                            onClick: () =>
                              updateKasbonMutation.mutate({
                                id: k.id,
                                status: "supervisor_approved",
                              }),
                          },
                        ]}
                      />
                    ) : null}
                    {isHrAdmin &&
                    (k.status === "pending" || k.status === "supervisor_approved") ? (
                      <AndroidActions
                        actions={[
                          {
                            id: `approve-kasbon-${k.id}`,
                            label: "Setujui",
                            ariaLabel: "Setujui Final",
                            icon: <Check className="h-4 w-4" />,
                            tone: "primary",
                            onClick: () =>
                              updateKasbonMutation.mutate({ id: k.id, status: "approved" }),
                          },
                          {
                            id: `reject-kasbon-${k.id}`,
                            label: "Tolak",
                            icon: <X className="h-4 w-4" />,
                            tone: "alert" as const,
                            onClick: () =>
                              updateKasbonMutation.mutate({ id: k.id, status: "rejected" }),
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
                Belum ada pengajuan kasbon. Guard dapat mengajukan dari tombol Kasbon di atas.
              </p>
              <AndroidActions
                actions={[
                  {
                    id: "request-kasbon-empty",
                    label: "Ajukan Kasbon",
                    ariaLabel: "Ajukan Kasbon",
                    icon: <Plus className="h-4 w-4" />,
                    tone: "amber",
                    onClick: () => setKasbonOpen(true),
                  },
                ]}
              />
            </div>
          )}
        </AndroidCompactCard>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Pengajuan & Saldo Kasbon (Persetujuan Bertingkat)</CardTitle>
            <CardDescription>
              Alur: Pengajuan → Persetujuan Danru/Supervisor → Persetujuan Final HRD/Admin Perusahaan
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-[var(--lp-line)]">
            {data?.kasbons.map((k) => (
              <div
                key={k.id}
                className="flex flex-wrap items-center justify-between gap-4 py-3 text-sm"
              >
                <div>
                  <p className="font-semibold">
                    {k.full_name} ·{" "}
                    <span className="font-mono tabular-nums">{formatRupiah(k.amount)}</span> (
                    {k.installments}x cicilan)
                  </p>
                  <p className="mt-0.5 text-[var(--lp-ink-soft)]">
                    Sisa saldo:{" "}
                    <strong className="font-mono tabular-nums">
                      {formatRupiah(k.remaining_balance)}
                    </strong>{" "}
                    — {k.reason}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusText
                    tone={
                      k.status === "approved" || k.status === "settled"
                        ? "emerald"
                        : k.status === "rejected"
                          ? "red"
                          : "amber"
                    }
                  >
                    {k.status.toUpperCase()}
                  </StatusText>
                  {canSupervise && k.status === "pending" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-9 px-2 text-sm"
                      onClick={() =>
                        updateKasbonMutation.mutate({
                          id: k.id,
                          status: "supervisor_approved",
                        })
                      }
                    >
                      Verifikasi Danru
                    </Button>
                  )}
                  {isHrAdmin &&
                    (k.status === "pending" || k.status === "supervisor_approved") && (
                      <>
                        <Button
                          size="sm"
                          className="h-9 px-2 text-sm"
                          onClick={() =>
                            updateKasbonMutation.mutate({ id: k.id, status: "approved" })
                          }
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Setujui Final</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-9 px-2 text-sm"
                          onClick={() =>
                            updateKasbonMutation.mutate({ id: k.id, status: "rejected" })
                          }
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Tolak</span>
                        </Button>
                      </>
                    )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Printable Slip PDF Modal */}
      <Dialog
        open={Boolean(slipModal)}
        onOpenChange={(v) => !v && setSlipModal(null)}
        title={`${IS_ANDROID_BUILD ? "Slip" : "Slip Gaji"} — ${slipModal?.full_name || ""}`}
        maxWidthClass="max-w-lg"
      >
        {slipModal && (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border border-[var(--lp-line)] p-4 space-y-2">
              <div className="flex justify-between font-semibold border-b border-[var(--lp-line)] pb-2">
                <span>{slipModal.full_name}</span>
                <span className="font-mono">Periode {activePeriod?.period_month}</span>
              </div>
              <div className="flex justify-between">
                <span>Gaji Pokok</span>
                <span className="font-mono tabular-nums">{formatRupiah(slipModal.base_salary)}</span>
              </div>
              <div className="flex justify-between">
                <span>Tunjangan & Makan/Transport</span>
                <span className="font-mono tabular-nums">{formatRupiah(slipModal.allowances)}</span>
              </div>
              <div className="flex justify-between">
                <span>Lembur</span>
                <span className="font-mono tabular-nums">{formatRupiah(slipModal.overtime_pay)}</span>
              </div>
              <div className="flex justify-between text-[var(--lp-amber-ink)]">
                <span>Potongan Terlambat / Alpa</span>
                <span className="font-mono tabular-nums">-{formatRupiah(slipModal.late_deduction)}</span>
              </div>
              <div className="flex justify-between text-[var(--lp-amber-ink)]">
                <span>BPJS Kesehatan & TK (Porsi Karyawan)</span>
                <span className="font-mono tabular-nums">-{formatRupiah(slipModal.bpjs_employee)}</span>
              </div>
              <div className="flex justify-between text-[var(--lp-amber-ink)]">
                <span>
                  PPh 21 TER {slipModal.ter_category} ({slipModal.ter_rate_percent}%)
                </span>
                <span className="font-mono tabular-nums">-{formatRupiah(slipModal.pph21_ter)}</span>
              </div>
              <div className="flex justify-between text-[var(--lp-alert-ink)]">
                <span>Cicilan Kasbon</span>
                <span className="font-mono tabular-nums">-{formatRupiah(slipModal.kasbon_deduction)}</span>
              </div>
              <div className="flex justify-between border-t border-[var(--lp-line)] pt-2 text-sm font-bold text-[var(--lp-safe-ink)]">
                <span>Total Diterima (Take Home Pay)</span>
                <span className="font-mono tabular-nums">{formatRupiah(slipModal.net_salary)}</span>
              </div>
              <p className="text-sm text-[var(--lp-ink-soft)] pt-1">
                Kontribusi BPJS Perusahaan: {formatRupiah(slipModal.bpjs_company)} · PTKP:{" "}
                {slipModal.ptkp_status}
              </p>
            </div>
            <div className="no-print flex justify-end gap-2">
              <Button size="sm" onClick={() => window.print()}>
                <Printer className="h-4 w-4" />
                <span>Cetak Slip PDF</span>
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Kasbon Request Modal */}
      <Dialog
        open={kasbonOpen}
        onOpenChange={setKasbonOpen}
        title={IS_ANDROID_BUILD ? "Kasbon" : "Ajukan Kasbon Personel"}
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? "Nominal (Rp)" : "Nominal (Rp, maks Rp 10.000.000)"}
            </label>
            <Input
              type="number"
              value={kasbonAmt}
              onChange={(e) => setKasbonAmt(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? "Tenor (bln)" : "Tenor Cicilan Otomatis (Bulan)"}
            </label>
            <Select value={kasbonInst} onChange={(e) => setKasbonInst(e.target.value)}>
              <option value="1">1x Potong Gaji</option>
              <option value="2">2x Cicilan</option>
              <option value="3">3x Cicilan</option>
              <option value="6">6x Cicilan</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block font-medium">{IS_ANDROID_BUILD ? "Alasan" : "Keperluan"}</label>
            <Input
              placeholder={IS_ANDROID_BUILD ? "Alasan..." : "Alasan pengajuan kasbon..."}
              value={kasbonReason}
              onChange={(e) => setKasbonReason(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setKasbonOpen(false)}>
              Batal
            </Button>
            <Button
              size="sm"
              onClick={() => createKasbonMutation.mutate()}
              disabled={!kasbonReason.trim()}
            >
              {IS_ANDROID_BUILD ? "Ajukan" : "Ajukan Kasbon"}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Editable TER & BPJS Configuration Dialog */}
      <Dialog
        open={configOpen}
        onOpenChange={setConfigOpen}
        title={IS_ANDROID_BUILD ? "Tarif BPJS & PPh 21" : "Tabel Konfigurasi BPJS & PPh 21 TER (PMK 168/2023)"}
        description={
          IS_ANDROID_BUILD
            ? "Tarif dari tabel basis data."
            : "Tarif disimpan dalam tabel basis data dan dapat disesuaikan sewaktu-waktu tanpa ubah kode."
        }
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-6 text-sm">
          <div>
            <h4 className="font-semibold mb-2">Konfigurasi BPJS Kesehatan & Ketenagakerjaan</h4>
            <table className="w-full text-left">
              <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                <tr>
                  <th className="py-1.5">Program</th>
                  <th className="py-1.5 text-right">Porsi Karyawan</th>
                  <th className="py-1.5 text-right">Porsi Perusahaan</th>
                  <th className="py-1.5 text-right">Batas Upah (Cap)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lp-line)]">
                {data?.bpjsConfigs.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2 font-medium">{b.program_name}</td>
                    <td className="py-2 text-right font-mono">
                      {(b.employee_rate * 100).toFixed(2)}%
                    </td>
                    <td className="py-2 text-right font-mono">
                      {(b.company_rate * 100).toFixed(2)}%
                    </td>
                    <td className="py-2 text-right font-mono">
                      {b.wage_cap ? formatRupiah(b.wage_cap) : "Tanpa Batas"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h4 className="font-semibold mb-2">Matriks Tarif Efektif PPh 21 (TER A / B / C)</h4>
            <div className="max-h-60 overflow-y-auto border border-[var(--lp-line)] rounded-lg">
              <table className="w-full text-left">
                <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)] bg-[var(--lp-line-soft)]">
                  <tr>
                    <th className="px-3 py-1.5">Kat.</th>
                    <th className="px-3 py-1.5">Penghasilan Bruto</th>
                    <th className="px-3 py-1.5 text-right">Tarif (%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--lp-line)]">
                  {data?.terConfigs.map((t) => (
                    <tr key={t.id}>
                      <td className="px-3 py-1.5 font-mono font-bold">TER {t.ter_category}</td>
                      <td className="px-3 py-1.5 font-mono tabular-nums">
                        {formatRupiah(t.min_gross)} –{" "}
                        {t.max_gross ? formatRupiah(t.max_gross) : "∞"}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <input
                          type="number"
                          step="0.25"
                          defaultValue={t.rate_percent}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val !== t.rate_percent) {
                              updateTerRateMutation.mutate({ id: t.id, ratePercent: val });
                            }
                          }}
                          className="w-20 rounded border border-[var(--lp-line)] bg-transparent px-2 py-0.5 text-right font-mono"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
