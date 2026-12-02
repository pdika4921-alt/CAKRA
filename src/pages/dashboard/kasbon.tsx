import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Clock3, FileText, Plus, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { AndroidActions, type AndroidActionItem } from "@/components/dashboard/android-controls";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { formatRupiah } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";

interface KasbonRow {
  id: number;
  full_name: string;
  amount: number;
  installments: number;
  remaining_balance: number;
  reason: string;
  status: string;
  approved_by_name?: string;
  created_at: string;
  user_id: number;
  approved_amount?: number | null;
  approved_installments?: number | null;
  approval_note?: string | null;
}

interface KasbonResponse {
  kasbons: KasbonRow[];
  baseSalary: number;
  usedThisMonth: number;
}

const statusMeta: Record<string, { label: string; tone: string }> = {
  pending: { label: "Menunggu Persetujuan", tone: "pending" },
  supervisor_approved: { label: "Disetujui Supervisor", tone: "approved" },
  approved: { label: "Disetujui", tone: "approved" },
  settled: { label: "Terpotong Payroll", tone: "approved" },
  rejected: { label: "Ditolak", tone: "rejected" },
};

export default function KasbonPage() {
  const navigate = useNavigate();
  const { selectedCompanyId, user } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [installments, setInstallments] = useState("1");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");

  // Approval dialog
  const [approvalTarget, setApprovalTarget] = useState<KasbonRow | null>(null);
  const [approvalAction, setApprovalAction] = useState<"approved" | "rejected">("approved");
  const [approvedAmount, setApprovedAmount] = useState("");
  const [approvedInstallments, setApprovedInstallments] = useState("1");
  const [approvalNote, setApprovalNote] = useState("");

  const { data } = useQuery({
    queryKey: ["kasbon", selectedCompanyId],
    queryFn: () =>
      apiFetch<KasbonResponse>(`/api/kasbon?companyId=${selectedCompanyId || ""}`),
  });

  const limit = Math.round((data?.baseSalary || 0) * 0.4);
  const used = data?.usedThisMonth || 0;
  const remaining = Math.max(0, limit - used);
  const numericAmount = Number(amount) || 0;
  const validation =
    numericAmount > remaining
      ? `Maksimal pengajuan ${formatRupiah(remaining)}`
      : numericAmount < 1
        ? "Masukkan nominal kasbon"
        : "";

  const create = useMutation({
    mutationFn: () =>
      apiFetch("/api/kasbon", {
        method: "POST",
        body: JSON.stringify({
          companyId: selectedCompanyId,
          amount: numericAmount,
          installments: Number(installments) || 1,
          reason: `${reason}${note.trim() ? ` — ${note.trim()}` : ""}`,
        }),
      }),
    onSuccess: () => {
      setOpen(false);
      setAmount("");
      setReason("");
      setNote("");
      qc.invalidateQueries({ queryKey: ["kasbon"] });
      qc.invalidateQueries({ queryKey: ["payroll"] });
    },
  });

  const update = useMutation({
    mutationFn: (v: {
      id: number;
      status: string;
      approvedAmount?: number;
      approvedInstallments?: number;
      note?: string;
    }) =>
      apiFetch(`/api/kasbon/${v.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: v.status,
          approvedAmount: v.approvedAmount,
          approvedInstallments: v.approvedInstallments,
          note: v.note,
        }),
      }),
    onSuccess: () => {
      setApprovalTarget(null);
      qc.invalidateQueries({ queryKey: ["kasbon"] });
      qc.invalidateQueries({ queryKey: ["payroll"] });
    },
  });

  const canApprove = ["super_admin", "company_admin", "supervisor"].includes(user?.role || "");
  const actions: AndroidActionItem[] = [
    {
      id: "add",
      label: "Ajukan Kasbon",
      ariaLabel: "Ajukan Kasbon",
      icon: <Plus className="h-4 w-4" />,
      tone: "safe",
      onClick: () => setOpen(true),
    },
  ];
  const rows = data?.kasbons || [];
  const submit = () => {
    if (!validation && reason.trim()) create.mutate();
  };

  const openApproval = (row: KasbonRow, action: "approved" | "rejected") => {
    setApprovalTarget(row);
    setApprovalAction(action);
    setApprovedAmount(String(row.approved_amount || row.amount));
    setApprovedInstallments(String(row.approved_installments || row.installments || 1));
    setApprovalNote("");
  };

  const approvalNominal = Math.max(0, Math.min(Number(approvedAmount) || 0, approvalTarget?.amount || 0));
  const approvalTenor = Math.max(1, Math.min(Number(approvedInstallments) || 1, 24));
  const installmentPerPeriod = approvalTenor > 0 ? Math.ceil(approvalNominal / approvalTenor) : 0;

  const submitApproval = () => {
    if (!approvalTarget) return;
    update.mutate({
      id: approvalTarget.id,
      status: approvalAction,
      approvedAmount: approvalAction === "approved" ? approvalNominal : undefined,
      approvedInstallments: approvalAction === "approved" ? approvalTenor : undefined,
      note: approvalNote.trim() || undefined,
    });
  };

  return (
    <div className={IS_ANDROID_BUILD ? "lp-kasbon-shell" : "mx-auto max-w-3xl space-y-5 pb-28"}>
      <header className="lp-kasbon-topbar">
        <button
          type="button"
          className="lp-kasbon-back"
          onClick={() => navigate("/dashboard")}
          aria-label="Kembali"
        >
          <ArrowLeft />
        </button>
        <div>
          <h1>Kasbon</h1>
          <p>Pengajuan &amp; Riwayat Kasbon</p>
        </div>
        <AndroidActions actions={actions} />
      </header>

      <section className="lp-kasbon-limit">
        <span>Sisa Plafon Kasbon (Max 40% Gaji Pokok)</span>
        <strong>{formatRupiah(remaining)}</strong>
        <div>
          <span>
            Terpakai Bulan Ini <b>{formatRupiah(used)}</b>
          </span>
          <span>
            Gaji Pokok <b>{formatRupiah(data?.baseSalary || 0)}</b>
          </span>
        </div>
      </section>

      <button className="lp-kasbon-primary" type="button" onClick={() => setOpen(true)}>
        <Plus /> Ajukan Kasbon
      </button>

      <section className="lp-kasbon-history">
        <div className="lp-kasbon-section-head">
          <div>
            <h2>Riwayat &amp; Status Pengajuan</h2>
            <p>Pengajuan kasbon terhubung dengan potongan Payroll</p>
          </div>
          <b>{rows.length}</b>
        </div>
        {rows.length ? (
          <div className="lp-kasbon-list">
            {rows.map((k) => {
              const meta = statusMeta[k.status] || statusMeta.pending;
              const nominalDisetujui = Number(k.approved_amount || 0);
              const cicilanDisetujui = Number(k.approved_installments || 0);
              const perPeriode =
                nominalDisetujui > 0 && cicilanDisetujui > 0
                  ? Math.ceil(nominalDisetujui / cicilanDisetujui)
                  : 0;
              return (
                <article className="lp-kasbon-item" key={k.id}>
                  <div className="lp-kasbon-item-icon">
                    <FileText />
                  </div>
                  <div className="lp-kasbon-item-main">
                    <h3>{k.reason || "Keperluan kasbon"}</h3>
                    <strong>{formatRupiah(k.amount)}</strong>
                    <p>
                      {new Intl.DateTimeFormat("id-ID", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(k.created_at))}{" "}
                      · {k.installments}x cicilan diajukan
                    </p>
                    {nominalDisetujui > 0 ? (
                      <p>
                        Disetujui: <b>{formatRupiah(nominalDisetujui)}</b> · {cicilanDisetujui}x cicilan
                        {" "}
                        ({formatRupiah(perPeriode)}/periode)
                      </p>
                    ) : null}
                    <small>
                      {k.status === "approved" || k.status === "settled"
                        ? "Akan/diproses melalui potongan Payroll."
                        : k.approved_by_name
                          ? `Diverifikasi oleh ${k.approved_by_name}`
                          : "Menunggu verifikasi pengajuan."}
                    </small>
                    {canApprove && k.status === "pending" ? (
                      <div className="lp-kasbon-actions">
                        <Button size="sm" onClick={() => openApproval(k, "approved")}>
                          <Check /> Setujui
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openApproval(k, "rejected")}
                        >
                          <X /> Tolak
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  <span className={`lp-kasbon-status lp-kasbon-status--${meta.tone}`}>
                    {meta.tone === "pending" ? <Clock3 /> : null}
                    {meta.label}
                  </span>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="lp-kasbon-empty">
            <FileText />
            <h3>Belum ada pengajuan kasbon</h3>
            <p>
              Ajukan kasbon untuk kebutuhan mendesak. Status dan potongan Payroll akan tampil di sini.
            </p>
          </div>
        )}
      </section>

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Ajukan Kasbon"
        description="Pengajuan baru akan berstatus Menunggu Persetujuan."
      >
        <div className="lp-kasbon-form">
          <label>
            Nominal (Rp)
            <Input
              type="number"
              min="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Contoh: 1000000"
            />
          </label>
          {validation && amount ? <p className="lp-kasbon-error">{validation}</p> : null}
          <label>
            Jumlah cicilan
            <Input
              type="number"
              min="1"
              value={installments}
              onChange={(e) => setInstallments(e.target.value)}
            />
          </label>
          <label>
            Keperluan
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Pilih keperluan</option>
              <option>Kebutuhan keluarga</option>
              <option>Kesehatan</option>
              <option>Pendidikan</option>
              <option>Keperluan mendesak</option>
              <option>Lainnya</option>
            </select>
          </label>
          <label>
            Catatan (opsional)
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Tambahkan catatan"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Batal
            </Button>
            <Button onClick={submit} disabled={Boolean(validation) || !reason || create.isPending}>
              {create.isPending ? "Mengirim..." : "Ajukan Sekarang"}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(approvalTarget)}
        onOpenChange={(v) => !v && setApprovalTarget(null)}
        title={approvalAction === "approved" ? "Setujui Kasbon" : "Tolak Kasbon"}
        description={
          approvalTarget
            ? `Pengajuan ${approvalTarget.full_name}: ${formatRupiah(approvalTarget.amount)} (${approvalTarget.installments}x cicilan)`
            : ""
        }
      >
        <div className="lp-kasbon-form space-y-3">
          {approvalAction === "approved" ? (
            <>
              <label>
                Nominal yang Disetujui (Rp)
                <Input
                  type="number"
                  min="1"
                  max={approvalTarget?.amount || 0}
                  value={approvedAmount}
                  onChange={(e) => setApprovedAmount(e.target.value)}
                />
              </label>
              <p className="text-xs text-[var(--lp-ink-soft)]">
                Nominal disetujui dapat dikurangi, maksimal sesuai nominal pengajuan{" "}
                {formatRupiah(approvalTarget?.amount || 0)}.
              </p>
              <label>
                Jumlah Cicilan / Tenor yang Disetujui
                <Input
                  type="number"
                  min="1"
                  max="24"
                  value={approvedInstallments}
                  onChange={(e) => setApprovedInstallments(e.target.value)}
                />
              </label>
              <div className="rounded-md border border-[var(--lp-line)] bg-[var(--lp-surface)] p-3 text-sm">
                <div>Nominal disetujui: <b>{formatRupiah(approvalNominal)}</b></div>
                <div>Tenor disetujui: <b>{approvalTenor}x</b></div>
                <div>
                  Estimasi potongan per periode: <b>{formatRupiah(installmentPerPeriod)}</b>
                </div>
              </div>
            </>
          ) : (
            <p className="text-sm text-[var(--lp-ink-soft)]">
              Pengajuan akan ditolak dan tidak masuk potongan payroll.
            </p>
          )}
          <label>
            Catatan persetujuan (opsional)
            <textarea
              value={approvalNote}
              onChange={(e) => setApprovalNote(e.target.value)}
              placeholder="Contoh: Disetujui sebagian sesuai plafon"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setApprovalTarget(null)}>
              Batal
            </Button>
            <Button
              onClick={submitApproval}
              disabled={
                update.isPending ||
                (approvalAction === "approved" && (approvalNominal < 1 || approvalTenor < 1))
              }
            >
              {update.isPending
                ? "Menyimpan..."
                : approvalAction === "approved"
                  ? "Simpan Persetujuan"
                  : "Tolak Pengajuan"}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
