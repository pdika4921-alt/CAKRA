import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, Clock3, FileText, Plus } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { MENU_HOME_PATH } from "@/lib/platform";
import { useAuth } from "@/lib/auth-context";
import { formatRupiah } from "@/lib/format";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";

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

/** Label disimpan sebagai kunci kamus; diterjemahkan saat render. */
const statusMeta: Record<string, { label: KunciTeks; tone: string }> = {
  pending: { label: "keuangan.kas.statusPending", tone: "pending" },
  supervisor_approved: { label: "keuangan.kas.statusSupervisor", tone: "approved" },
  approved: { label: "keuangan.kas.statusApproved", tone: "approved" },
  settled: { label: "keuangan.kas.statusSettled", tone: "approved" },
  rejected: { label: "keuangan.kas.statusRejected", tone: "rejected" },
};

/* Nilai option dikirim ke server sebagai teks alasan, jadi tetap Indonesia;
   hanya label yang tampil yang diterjemahkan. */
const KEPERLUAN: Array<{ nilai: string; label: KunciTeks }> = [
  { nilai: "Kebutuhan keluarga", label: "keuangan.kas.kebutuhanKeluarga" },
  { nilai: "Kesehatan", label: "keuangan.kas.kesehatan" },
  { nilai: "Pendidikan", label: "keuangan.kas.pendidikan" },
  { nilai: "Keperluan mendesak", label: "keuangan.kas.mendesak" },
  { nilai: "Lainnya", label: "keuangan.kas.lainnya" },
];

export default function KasbonPage() {
  const navigate = useNavigate();
  const { selectedCompanyId, user, can } = useAuth();
  const qc = useQueryClient();
  const { t, locale } = useBahasa();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [installments, setInstallments] = useState("1");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);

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
      ? t("keuangan.kas.maksimal", { nominal: formatRupiah(remaining) })
      : numericAmount < 1
        ? t("keuangan.kas.masukkanNominal")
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

  const canApproveKasbon = Boolean(
    can("kasbon.approve") || can("kasbon.approve_final"),
  );
  const rows = data?.kasbons || [];
  const submit = () => {
    if (!validation && reason.trim()) create.mutate();
  };

  return (
    <div className="lp-kasbon-shell">
      <header className="lp-kasbon-topbar">
        <button
          type="button"
          className="lp-kasbon-back"
          onClick={() => navigate(MENU_HOME_PATH)}
          aria-label={t("keuangan.kembali")}
        >
          <ArrowLeft />
        </button>
        <div>
          <h1>{t("keuangan.kasbon")}</h1>
          <p>{t("keuangan.kas.sub")}</p>
        </div>
      </header>

      <section className="lp-kasbon-limit">
        <span>{t("keuangan.kas.sisaPlafon")}</span>
        <strong>{formatRupiah(remaining)}</strong>
        <div>
          <span>
            {t("keuangan.kas.terpakai")} <b>{formatRupiah(used)}</b>
          </span>
          <span>
            {t("keuangan.gajiPokok")} <b>{formatRupiah(data?.baseSalary || 0)}</b>
          </span>
        </div>
      </section>

      <button className="lp-kasbon-primary" type="button" onClick={() => setOpen(true)}>
        <Plus /> {t("keuangan.ajukanKasbon")}
      </button>

      {canApproveKasbon ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">{t("keuangan.kas.approvalJudul")}</p>
          <p className="mt-1 text-xs">
            {t("keuangan.kas.approvalIsi")}
          </p>
          <button
            type="button"
            onClick={() => navigate("/dashboard/approval")}
            className="mt-2 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-600"
          >
            {t("keuangan.kas.bukaApproval")}
          </button>
        </div>
      ) : null}

      {rows.length ? (
        <section className="lp-kasbon-history">
          <button
            type="button"
            className="lp-kasbon-history-toggle"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((value) => !value)}
          >
            <span>
              <strong>{t("keuangan.kas.riwayatJudul")}</strong>
              <small>{t("keuangan.kas.riwayatSub", { n: rows.length })}</small>
            </span>
            <b>{rows.length}</b>
            <ChevronDown aria-hidden="true" />
          </button>
          {historyOpen ? (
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
                    <div className="lp-kasbon-item-main">
                      <div className="lp-kasbon-item-line">
                        <h3>{k.reason || t("keuangan.kas.keperluanKasbon")}</h3>
                        <span className={`lp-kasbon-status lp-kasbon-status--${meta.tone}`}>
                          {meta.tone === "pending" ? <Clock3 /> : null}
                          {t(meta.label)}
                        </span>
                      </div>
                      <strong>{formatRupiah(k.amount)}</strong>
                      <p>
                        {new Intl.DateTimeFormat(locale, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(k.created_at))}{" "}
                        · {t("keuangan.pay.xCicilan", { n: k.installments })}
                        {nominalDisetujui > 0
                          ? ` · ${t("keuangan.kas.disetujuiRinci", { nominal: formatRupiah(nominalDisetujui), n: cicilanDisetujui, perPeriode: formatRupiah(perPeriode) })}`
                          : ""}
                      </p>
                      {k.approved_by_name ? (
                        <small>{t("keuangan.kas.diverifikasiOleh", { nama: k.approved_by_name })}</small>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : (
        <section className="lp-kasbon-history">
          <div className="lp-kasbon-empty">
            <FileText />
            <h3>{t("keuangan.kas.kosongJudul")}</h3>
            <p>
              {t("keuangan.kas.kosongIsi")}
            </p>
          </div>
        </section>
      )}

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t("keuangan.ajukanKasbon")}
        description={t("keuangan.kas.dialogDesc")}
      >
        <div className="lp-kasbon-form">
          <label>
            {t("keuangan.nominalRp")}
            <Input
              type="number"
              min="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={t("keuangan.kas.contohNominal")}
            />
          </label>
          {validation && amount ? <p className="lp-kasbon-error">{validation}</p> : null}
          <label>
            {t("keuangan.kas.jumlahCicilan")}
            <Input
              type="number"
              min="1"
              value={installments}
              onChange={(e) => setInstallments(e.target.value)}
            />
          </label>
          <label>
            {t("keuangan.keperluan")}
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">{t("keuangan.kas.pilihKeperluan")}</option>
              {KEPERLUAN.map((k) => (
                <option key={k.nilai} value={k.nilai}>
                  {t(k.label)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("keuangan.kas.catatanOpsional")}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("keuangan.kas.tambahCatatan")}
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("keuangan.batal")}
            </Button>
            <Button onClick={submit} disabled={Boolean(validation) || !reason || create.isPending}>
              {create.isPending ? t("keuangan.kas.mengirim") : t("keuangan.kas.ajukanSekarang")}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
