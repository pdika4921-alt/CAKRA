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
import { useBahasa } from "@/lib/bahasa";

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
  const { user, selectedCompanyId, can } = useAuth();
  const qc = useQueryClient();
  const { t } = useBahasa();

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

  const isHrAdmin = Boolean(user && can("payroll.manage"));
  const canSupervise = Boolean(
    user && (can("payroll.view_all") || can("payroll.manage")),
  );

  const androidHeaderActions: AndroidActionItem[] = [
    ...(isHrAdmin
      ? [
          {
            id: "process-payroll",
            label: processMutation.isPending ? t("keuangan.menghitung") : t("keuangan.pay.hitung"),
            ariaLabel: t("keuangan.pay.hitungPayroll"),
            icon: <Calculator className="h-4 w-4" />,
            tone: "primary" as const,
            disabled: processMutation.isPending,
            onClick: () => processMutation.mutate(),
          },
        ]
      : []),
    {
      id: "request-kasbon",
      label: t("keuangan.kasbon"),
      ariaLabel: t("keuangan.ajukanKasbon"),
      icon: <Plus className="h-4 w-4" />,
      tone: "amber" as const,
      onClick: () => setKasbonOpen(true),
    },
    ...(isHrAdmin
      ? [
          {
            id: "payroll-config",
            label: t("keuangan.pay.tarif"),
            ariaLabel: t("keuangan.pay.tabelTarifAria"),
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
          title={t("keuangan.pay.judulApk")}
          description={t("keuangan.pay.descApk")}
          actions={
            <div className="space-y-2">
              {isHrAdmin ? (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="android-payroll-period"
                    className="shrink-0 text-[11.5px] text-[var(--lp-ink-soft)]"
                  >
                    {t("keuangan.periode")}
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
              {t("keuangan.pay.judul")}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              {t("keuangan.pay.sub")}
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            {isHrAdmin && (
              <Button variant="outline" size="sm" onClick={() => setConfigOpen(true)}>
                <Settings2 className="h-4 w-4" />
                <span>{t("keuangan.pay.tabelTarif")}</span>
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setKasbonOpen(true)}>
              <Plus className="h-4 w-4" />
              <span>{t("keuangan.ajukanKasbon")}</span>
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
                  <span>{t("keuangan.pay.hitungPayroll")}</span>
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        <p className="rounded-[var(--lp-radius-control)] border border-[var(--lp-amber)] bg-[var(--lp-amber-soft)] px-3 py-2 text-sm text-[var(--lp-amber-ink)]">
          {t("keuangan.pay.validasiApk")}
        </p>
      ) : (
        <div className="rounded-lg border border-[var(--lp-amber)] bg-[var(--lp-surface)] px-4 py-3 text-sm text-[var(--lp-amber-ink)]">
          <strong>{t("keuangan.pay.catatanJudul")}</strong> {t("keuangan.pay.catatan1")}{" "}
          <em>{t("keuangan.pay.tabelTarif")}</em>. {t("keuangan.pay.catatan2")}
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        <AndroidCompactCard
          title={t("keuangan.pay.slipGajiKecil")}
          description={`${t("keuangan.periode")} ${activePeriod?.period_month || "draft"} · ${
            activePeriod?.status === "locked" ? t("keuangan.pay.dikunci") : t("keuangan.pv2.statusDraft")
          }`}
          actions={
            <AndroidActions
              actions={[
                ...(data?.slips.length
                  ? [
                      {
                        id: "export-payroll",
                        label: "CSV",
                        ariaLabel: t("keuangan.pay.eksporCsv"),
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
                        label: t("keuangan.pay.kunci"),
                        ariaLabel: t("keuangan.pay.kunciPeriodeAria"),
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
            <AndroidCompactList label={t("keuangan.pay.daftarSlip")}>
              {data.slips.map((s) => (
                <AndroidCompactItem
                  key={s.id}
                  title={s.full_name}
                  meta={`${s.nik} · PTKP ${s.ptkp_status}`}
                  summary={
                    <span className="tabular-nums">{t("keuangan.pay.bersih")} {formatRupiah(s.net_salary)}</span>
                  }
                  status={<StatusText tone="neutral">TER {s.ter_category}</StatusText>}
                >
                  <p>{t("keuangan.pay.pokokLabel")} {formatRupiah(s.base_salary)}</p>
                  <p>{t("keuangan.pay.tunjanganLabel")} {formatRupiah(s.allowances)}</p>
                  <p>{t("keuangan.pv2.lemburLabel")} {formatRupiah(s.overtime_pay)}</p>
                  <p>{t("keuangan.pay.potTelatLabel")} {formatRupiah(s.late_deduction)}</p>
                  <p>
                    BPJS: {formatRupiah(s.bpjs_employee)} / {formatRupiah(s.bpjs_company)}
                  </p>
                  <p>PPh 21 ({s.ter_rate_percent}%): {formatRupiah(s.pph21_ter)}</p>
                  <p>{t("keuangan.pay.kasbonLabel")} {formatRupiah(s.kasbon_deduction)}</p>
                  <AndroidActions
                    actions={[
                      {
                        id: `slip-${s.id}`,
                        label: t("keuangan.pay.slip"),
                        ariaLabel: t("keuangan.pay.lihatSlip"),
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
              {t("keuangan.pay.belumAdaSlipApk")}
            </p>
          )}
        </AndroidCompactCard>
      ) : (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle>
                {t("keuangan.pay.rekapSlip")}{" "}
                {activePeriod ? `${t("keuangan.periode")} ${activePeriod.period_month}` : t("keuangan.pay.belumDiproses")}
              </CardTitle>
              <CardDescription>
                {activePeriod?.status === "locked"
                  ? t("keuangan.pay.dikunciOleh", { nama: activePeriod.locked_by_name ?? "" })
                  : t("keuangan.pay.klikHitung")}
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
                  <span>{t("keuangan.pay.eksporRekapBank")}</span>
                </Button>
              )}
              {isHrAdmin && activePeriod && activePeriod.status === "draft" && (
                <Button
                  variant="amber"
                  size="sm"
                  onClick={() => lockMutation.mutate(activePeriod.id)}
                >
                  <Lock className="h-4 w-4" />
                  <span>{t("keuangan.pay.kunciPeriode")}</span>
                </Button>
              )}
            </div>
          </CardHeader>

          <CardContent className="overflow-x-auto">
            {data?.slips && data.slips.length > 0 ? (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">{t("keuangan.pay.personel")}</th>
                    <th className="py-2 pr-3 font-medium">PTKP / TER</th>
                    <th className="py-2 pr-3 font-medium text-right">{t("keuangan.pay.pokokTunj")}</th>
                    <th className="py-2 pr-3 font-medium text-right">{t("keuangan.pay.bpjsKary")}</th>
                    <th className="py-2 pr-3 font-medium text-right">PPh 21 TER</th>
                    <th className="py-2 pr-3 font-medium text-right">{t("keuangan.kasbon")}</th>
                    <th className="py-2 pr-3 font-medium text-right">{t("keuangan.pay.gajiBersih")}</th>
                    <th className="py-2 font-medium text-right">{t("keuangan.pay.slip")}</th>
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
                          <span>{t("keuangan.pay.slipPdf")}</span>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="py-6 text-center text-sm text-[var(--lp-ink-soft)]">
                {t("keuangan.pay.belumAdaSlip1")} <strong>{t("keuangan.pay.hitungPayroll")}</strong>{" "}
                {t("keuangan.pay.belumAdaSlip2")}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {IS_ANDROID_BUILD ? (
        <AndroidCompactCard
          title={t("keuangan.kasbon")}
          description={t("keuangan.pay.kasbonDescApk")}
        >
          {data?.kasbons.length ? (
            <AndroidCompactList label={t("keuangan.pay.daftarKasbon")}>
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
                      <span className="tabular-nums">{t("keuangan.pay.sisa")} {formatRupiah(k.remaining_balance)}</span>
                    }
                    status={<StatusText tone={tone}>{androidLabel(k.status)}</StatusText>}
                  >
                    <p>{t("keuangan.pay.alasanLabel")} {k.reason}</p>
                    {k.approved_by_name ? <p>{t("keuangan.pay.olehLabel")} {k.approved_by_name}</p> : null}
                    {canSupervise && k.status === "pending" ? (
                      <AndroidActions
                        actions={[
                          {
                            id: `verify-kasbon-${k.id}`,
                            label: t("keuangan.pay.verifikasi"),
                            ariaLabel: t("keuangan.pay.verifikasiDanru"),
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
                            label: t("keuangan.setujui"),
                            ariaLabel: t("keuangan.pay.setujuiFinal"),
                            icon: <Check className="h-4 w-4" />,
                            tone: "primary",
                            onClick: () =>
                              updateKasbonMutation.mutate({ id: k.id, status: "approved" }),
                          },
                          {
                            id: `reject-kasbon-${k.id}`,
                            label: t("keuangan.tolak"),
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
                {t("keuangan.pay.belumAdaKasbon")}
              </p>
              <AndroidActions
                actions={[
                  {
                    id: "request-kasbon-empty",
                    label: t("keuangan.ajukanKasbon"),
                    ariaLabel: t("keuangan.ajukanKasbon"),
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
            <CardTitle>{t("keuangan.pay.kasbonJudul")}</CardTitle>
            <CardDescription>
              {t("keuangan.pay.kasbonAlur")}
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
                    {t("keuangan.pay.xCicilan", { n: k.installments })})
                  </p>
                  <p className="mt-0.5 text-[var(--lp-ink-soft)]">
                    {t("keuangan.pay.sisaSaldo")}{" "}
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
                      {t("keuangan.pay.verifikasiDanru")}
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
                          <span>{t("keuangan.pay.setujuiFinal")}</span>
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
                          <span>{t("keuangan.tolak")}</span>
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
        title={`${IS_ANDROID_BUILD ? t("keuangan.pay.slip") : t("keuangan.slipGaji")} — ${slipModal?.full_name || ""}`}
        maxWidthClass="max-w-lg"
      >
        {slipModal && (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border border-[var(--lp-line)] p-4 space-y-2">
              <div className="flex justify-between font-semibold border-b border-[var(--lp-line)] pb-2">
                <span>{slipModal.full_name}</span>
                <span className="font-mono">{t("keuangan.periode")} {activePeriod?.period_month}</span>
              </div>
              <div className="flex justify-between">
                <span>{t("keuangan.gajiPokok")}</span>
                <span className="font-mono tabular-nums">{formatRupiah(slipModal.base_salary)}</span>
              </div>
              <div className="flex justify-between">
                <span>{t("keuangan.pay.tunjanganMakan")}</span>
                <span className="font-mono tabular-nums">{formatRupiah(slipModal.allowances)}</span>
              </div>
              <div className="flex justify-between">
                <span>{t("keuangan.lembur")}</span>
                <span className="font-mono tabular-nums">{formatRupiah(slipModal.overtime_pay)}</span>
              </div>
              <div className="flex justify-between text-[var(--lp-amber-ink)]">
                <span>{t("keuangan.pay.potTerlambatAlpa")}</span>
                <span className="font-mono tabular-nums">-{formatRupiah(slipModal.late_deduction)}</span>
              </div>
              <div className="flex justify-between text-[var(--lp-amber-ink)]">
                <span>{t("keuangan.pay.bpjsPorsiKaryawan")}</span>
                <span className="font-mono tabular-nums">-{formatRupiah(slipModal.bpjs_employee)}</span>
              </div>
              <div className="flex justify-between text-[var(--lp-amber-ink)]">
                <span>
                  PPh 21 TER {slipModal.ter_category} ({slipModal.ter_rate_percent}%)
                </span>
                <span className="font-mono tabular-nums">-{formatRupiah(slipModal.pph21_ter)}</span>
              </div>
              <div className="flex justify-between text-[var(--lp-alert-ink)]">
                <span>{t("keuangan.pay.cicilanKasbon")}</span>
                <span className="font-mono tabular-nums">-{formatRupiah(slipModal.kasbon_deduction)}</span>
              </div>
              <div className="flex justify-between border-t border-[var(--lp-line)] pt-2 text-sm font-bold text-[var(--lp-safe-ink)]">
                <span>{t("keuangan.pay.totalDiterima")}</span>
                <span className="font-mono tabular-nums">{formatRupiah(slipModal.net_salary)}</span>
              </div>
              <p className="text-sm text-[var(--lp-ink-soft)] pt-1">
                {t("keuangan.pay.kontribusiBpjs")} {formatRupiah(slipModal.bpjs_company)} · PTKP:{" "}
                {slipModal.ptkp_status}
              </p>
            </div>
            <div className="no-print flex justify-end gap-2">
              <Button size="sm" onClick={() => window.print()}>
                <Printer className="h-4 w-4" />
                <span>{t("keuangan.pay.cetakSlipPdf")}</span>
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Kasbon Request Modal */}
      <Dialog
        open={kasbonOpen}
        onOpenChange={setKasbonOpen}
        title={IS_ANDROID_BUILD ? t("keuangan.kasbon") : t("keuangan.pay.ajukanKasbonPersonel")}
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("keuangan.nominalRp") : t("keuangan.pay.nominalMaks")}
            </label>
            <Input
              type="number"
              value={kasbonAmt}
              onChange={(e) => setKasbonAmt(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("keuangan.pay.tenorBln") : t("keuangan.pay.tenorOtomatis")}
            </label>
            <Select value={kasbonInst} onChange={(e) => setKasbonInst(e.target.value)}>
              <option value="1">{t("keuangan.pay.potongSekali")}</option>
              <option value="2">{t("keuangan.pay.nxCicilan", { n: 2 })}</option>
              <option value="3">{t("keuangan.pay.nxCicilan", { n: 3 })}</option>
              <option value="6">{t("keuangan.pay.nxCicilan", { n: 6 })}</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block font-medium">{IS_ANDROID_BUILD ? t("keuangan.pay.alasan") : t("keuangan.keperluan")}</label>
            <Input
              placeholder={IS_ANDROID_BUILD ? t("keuangan.pay.alasanPh") : t("keuangan.pay.alasanPengajuanPh")}
              value={kasbonReason}
              onChange={(e) => setKasbonReason(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setKasbonOpen(false)}>
              {t("keuangan.batal")}
            </Button>
            <Button
              size="sm"
              onClick={() => createKasbonMutation.mutate()}
              disabled={!kasbonReason.trim()}
            >
              {IS_ANDROID_BUILD ? t("keuangan.pay.ajukan") : t("keuangan.ajukanKasbon")}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Editable TER & BPJS Configuration Dialog */}
      <Dialog
        open={configOpen}
        onOpenChange={setConfigOpen}
        title={IS_ANDROID_BUILD ? t("keuangan.pay.tarifJudulApk") : t("keuangan.pay.tarifJudul")}
        description={
          IS_ANDROID_BUILD
            ? t("keuangan.pay.tarifDescApk")
            : t("keuangan.pay.tarifDesc")
        }
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-6 text-sm">
          <div>
            <h4 className="font-semibold mb-2">{t("keuangan.pay.konfigBpjs")}</h4>
            <table className="w-full text-left">
              <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                <tr>
                  <th className="py-1.5">{t("keuangan.pay.program")}</th>
                  <th className="py-1.5 text-right">{t("keuangan.pay.porsiKaryawan")}</th>
                  <th className="py-1.5 text-right">{t("keuangan.pay.porsiPerusahaan")}</th>
                  <th className="py-1.5 text-right">{t("keuangan.pay.batasUpah")}</th>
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
                      {b.wage_cap ? formatRupiah(b.wage_cap) : t("keuangan.pay.tanpaBatas")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h4 className="font-semibold mb-2">{t("keuangan.pay.matriksTer")}</h4>
            <div className="max-h-60 overflow-y-auto border border-[var(--lp-line)] rounded-lg">
              <table className="w-full text-left">
                <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)] bg-[var(--lp-line-soft)]">
                  <tr>
                    <th className="px-3 py-1.5">{t("keuangan.pay.kat")}</th>
                    <th className="px-3 py-1.5">{t("keuangan.pay.penghasilanBruto")}</th>
                    <th className="px-3 py-1.5 text-right">{t("keuangan.pay.tarifPersen")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--lp-line)]">
                  {data?.terConfigs.map((ter) => (
                    <tr key={ter.id}>
                      <td className="px-3 py-1.5 font-mono font-bold">TER {ter.ter_category}</td>
                      <td className="px-3 py-1.5 font-mono tabular-nums">
                        {formatRupiah(ter.min_gross)} –{" "}
                        {ter.max_gross ? formatRupiah(ter.max_gross) : "∞"}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <input
                          type="number"
                          step="0.25"
                          defaultValue={ter.rate_percent}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val !== ter.rate_percent) {
                              updateTerRateMutation.mutate({ id: ter.id, ratePercent: val });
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
