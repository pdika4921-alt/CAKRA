import { CincinMuat } from "@/components/ui/progress-ring";
import { useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Building2, CreditCard, Receipt, Settings2, Upload, Users } from "lucide-react";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { apiFetch } from "@/lib/api";
import { kompresFoto, namaFotoJpg } from "@/lib/kompres-foto";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import { formatRupiah, formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";
import {
  type SubscriptionInvoice,
  type SubscriptionPublicSettings,
  type SubscriptionState,
} from "@/lib/subscription";

interface MySubscriptionResponse {
  state: SubscriptionState;
  settings: SubscriptionPublicSettings;
  canBill: boolean;
  invoices: SubscriptionInvoice[];
}

interface AdminSettings {
  price_per_guard: number;
  trial_days: number;
  grace_days: number;
  warn_days: number;
  bank_name: string;
  bank_account: string;
  bank_holder: string;
  contact_whatsapp: string;
}

interface AdminResponse {
  companies: Array<{ id: number; code: string; name: string; state: SubscriptionState }>;
  pending: SubscriptionInvoice[];
  recent: SubscriptionInvoice[];
  settings: AdminSettings;
}

const MONTH_OPTIONS = [1, 3, 6, 12];
/* Label disimpan sebagai kunci kamus dan diterjemahkan saat render. */
const INVOICE_LABEL: Record<SubscriptionInvoice["status"], KunciTeks> = {
  pending: "keuangan.sub.invPending",
  approved: "keuangan.sub.invApproved",
  rejected: "keuangan.sub.invRejected",
};
const STATUS_KUNCI: Record<SubscriptionState["status"], KunciTeks> = {
  unlimited: "keuangan.sub.tanpaBatas",
  trial: "keuangan.sub.statusTrial",
  active: "keuangan.sub.statusAktif",
  grace: "keuangan.sub.statusGrace",
  expired: "keuangan.sub.statusExpired",
};

/** Sama dengan formatSubDate di lib/subscription, tetapi mengikuti bahasa aktif. */
function formatSubDate(iso: string | null, locale: string): string {
  if (!iso) return "-";
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));
}

function StatusPill({ state }: { state: SubscriptionState }) {
  const { t } = useBahasa();
  return <span className={`lp-sub-pill is-${state.status}`}>{t(STATUS_KUNCI[state.status])}</span>;
}

function InvoiceList({ invoices, showCompany }: { invoices: SubscriptionInvoice[]; showCompany?: boolean }) {
  const { t } = useBahasa();
  if (!invoices.length) return <p className="lp-sub-muted">{t("keuangan.sub.belumRiwayat")}</p>;
  return (
    <ul className="lp-sub-invoices">
      {invoices.map((inv) => (
        <li key={inv.id}>
          <div>
            <strong>
              {showCompany && inv.company_name ? `${inv.company_name} · ` : ""}
              {t("keuangan.sub.nBulan", { n: inv.months })} · {formatRupiah(inv.amount)}
            </strong>
            <small>
              {t("keuangan.sub.nPetugas", { n: inv.guard_count })} × {formatRupiah(inv.price_per_guard)} · {formatTimestampTz(inv.created_at)}
              {inv.requested_by_name ? ` · ${inv.requested_by_name}` : ""}
            </small>
            {inv.review_note ? <small>{t("keuangan.sub.catatanLabel")} {inv.review_note}</small> : null}
          </div>
          <div className="lp-sub-invoice-side">
            <span className={`lp-sub-pill is-inv-${inv.status}`}>{t(INVOICE_LABEL[inv.status])}</span>
            {inv.proof_url ? (
              <a href={mediaUrl(inv.proof_url)} target="_blank" rel="noreferrer">
                {t("keuangan.sub.lihatBukti")}
              </a>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Halaman klien (Owner / Admin perusahaan)
// ---------------------------------------------------------------------------
function CompanySubscription() {
  const { refreshProfile } = useAuth();
  const qc = useQueryClient();
  const { t, locale } = useBahasa();
  const [months, setMonths] = useState(1);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const query = useQuery({
    queryKey: ["subscription-mine"],
    queryFn: () => apiFetch<MySubscriptionResponse>("/api/subscription"),
  });

  const submit = useMutation({
    mutationFn: () =>
      apiFetch<{ message: string }>("/api/subscription/invoices", {
        method: "POST",
        body: JSON.stringify({ months, proofUrl, note }),
      }),
    onSuccess: async (res) => {
      setMessage({ tone: "success", text: res.message });
      setProofUrl(null);
      setNote("");
      await qc.invalidateQueries({ queryKey: ["subscription-mine"] });
      await refreshProfile().catch(() => undefined);
    },
    onError: (error) => setMessage({ tone: "error", text: error instanceof Error ? error.message : t("keuangan.sub.gagalKirim") }),
  });

  const uploadProof = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.append("photos", await kompresFoto(file), namaFotoJpg(file, "bukti-bayar.jpg"));
      const res = await apiFetch<{ urls: string[] }>("/api/uploads", { method: "POST", body: form });
      setProofUrl(res.urls?.[0] ?? null);
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : t("keuangan.sub.gagalUnggah") });
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  };

  if (query.isLoading) return <p className="lp-sub-muted"><CincinMuat />{t("keuangan.sub.memuatStatus")}</p>;
  if (query.isError || !query.data) {
    return <p className="lp-sub-alert is-error">{t("keuangan.sub.gagalMuatStatus")}</p>;
  }
  const { state, settings, canBill, invoices } = query.data;
  const guards = Math.max(1, state.activeGuards);
  const total = guards * settings.pricePerGuard * months;

  return (
    <>
      <section className="lp-sub-card">
        <div className="lp-sub-card-head">
          <h2>
            <BadgeCheck aria-hidden="true" /> {t("keuangan.sub.statusLangganan")}
          </h2>
          <StatusPill state={state} />
        </div>
        <dl className="lp-sub-facts">
          <div>
            <dt>{t("keuangan.sub.berlakuSampai")}</dt>
            <dd>{state.status === "unlimited" ? t("keuangan.sub.tanpaBatas") : formatSubDate(state.expiresAt, locale)}</dd>
          </div>
          {state.status !== "unlimited" ? (
            <div>
              <dt>{t("keuangan.sub.sisaWaktu")}</dt>
              <dd>{(state.daysLeft ?? 0) > 0 ? t("keuangan.sub.nHari", { n: state.daysLeft ?? 0 }) : t("keuangan.sub.habis")}</dd>
            </div>
          ) : null}
          {state.status === "grace" ? (
            <div>
              <dt>{t("keuangan.sub.terkunciPada")}</dt>
              <dd>{formatSubDate(state.graceEndsAt, locale)}</dd>
            </div>
          ) : null}
          <div>
            <dt>{t("keuangan.sub.petugasAktif")}</dt>
            <dd>{t("keuangan.sub.nOrang", { n: state.activeGuards })}</dd>
          </div>
          <div>
            <dt>{t("keuangan.sub.harga")}</dt>
            <dd>{t("keuangan.sub.hargaPer", { harga: formatRupiah(settings.pricePerGuard) })}</dd>
          </div>
        </dl>
      </section>

      {!canBill ? (
        <p className="lp-sub-alert">{t("keuangan.sub.hanyaOwner")}</p>
      ) : (
        <section className="lp-sub-card">
          <div className="lp-sub-card-head">
            <h2>
              <CreditCard aria-hidden="true" /> {t("keuangan.sub.upgradePerpanjang")}
            </h2>
          </div>
          {state.hasPendingInvoice ? (
            <p className="lp-sub-alert">
              {t("keuangan.sub.masihMenunggu")}
            </p>
          ) : (
            <>
              <p className="lp-sub-label">{t("keuangan.sub.langkah1")}</p>
              <div className="lp-sub-months">
                {MONTH_OPTIONS.map((m) => (
                  <button key={m} type="button" className={months === m ? "active" : ""} onClick={() => setMonths(m)}>
                    {t("keuangan.sub.nBulan", { n: m })}
                  </button>
                ))}
              </div>
              <div className="lp-sub-total">
                <span>
                  {t("keuangan.sub.nPetugas", { n: guards })} × {formatRupiah(settings.pricePerGuard)} × {t("keuangan.sub.nBulan", { n: months })}
                </span>
                <strong>{formatRupiah(total)}</strong>
              </div>

              <p className="lp-sub-label">{t("keuangan.sub.langkah2")}</p>
              {settings.bankAccount ? (
                <div className="lp-sub-bank">
                  <span>{settings.bankName}</span>
                  <strong>{settings.bankAccount}</strong>
                  <small>{t("keuangan.sub.atasNamaSingkat")} {settings.bankHolder}</small>
                </div>
              ) : (
                <p className="lp-sub-alert">{t("keuangan.sub.rekeningBelum")}</p>
              )}
              {settings.contactWhatsapp ? (
                <p className="lp-sub-muted">{t("keuangan.sub.konfirmasiWa", { nomor: settings.contactWhatsapp })}</p>
              ) : null}

              <p className="lp-sub-label">{t("keuangan.sub.langkah3")}</p>
              <button type="button" className="lp-sub-upload" onClick={() => fileRef.current?.click()} disabled={uploading}>
                <Upload aria-hidden="true" />
                {uploading ? t("keuangan.sub.mengunggah") : proofUrl ? t("keuangan.sub.buktiTerunggah") : t("keuangan.sub.pilihFoto")}
              </button>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void uploadProof(e)} />
              {proofUrl ? <img className="lp-sub-proof" src={mediaUrl(proofUrl)} alt={t("keuangan.sub.buktiTransfer")} /> : null}
              <textarea
                className="lp-sub-note"
                rows={2}
                placeholder={t("keuangan.sub.catatanPh")}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <button
                type="button"
                className="lp-sub-submit"
                disabled={!proofUrl || submit.isPending}
                onClick={() => submit.mutate()}
              >
                {submit.isPending ? t("keuangan.sub.mengirim") : t("keuangan.sub.kirimPembayaran", { nominal: formatRupiah(total) })}
              </button>
            </>
          )}
          {message ? <p className={`lp-sub-alert ${message.tone === "error" ? "is-error" : "is-success"}`}>{message.text}</p> : null}
        </section>
      )}

      {canBill ? (
        <section className="lp-sub-card">
          <div className="lp-sub-card-head">
            <h2>
              <Receipt aria-hidden="true" /> {t("keuangan.sub.riwayatPembayaran")}
            </h2>
          </div>
          <InvoiceList invoices={invoices} />
        </section>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Panel Super Admin
// ---------------------------------------------------------------------------
function AdminSubscriptions() {
  const qc = useQueryClient();
  const { t, locale } = useBahasa();
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const [expiryEdits, setExpiryEdits] = useState<Record<number, string>>({});

  const query = useQuery({
    queryKey: ["subscription-admin"],
    queryFn: () => apiFetch<AdminResponse>("/api/admin/subscriptions"),
  });
  const reload = () => qc.invalidateQueries({ queryKey: ["subscription-admin"] });
  const fail = (error: unknown) => setMessage({ tone: "error", text: error instanceof Error ? error.message : t("keuangan.sub.gagal") });

  const approve = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/admin/subscriptions/invoices/${id}/approve`, { method: "POST", body: "{}" }),
    onSuccess: () => {
      setMessage({ tone: "success", text: t("keuangan.sub.disetujuiMsg") });
      void reload();
    },
    onError: fail,
  });
  const reject = useMutation({
    mutationFn: ({ id, note }: { id: number; note: string }) =>
      apiFetch(`/api/admin/subscriptions/invoices/${id}/reject`, { method: "POST", body: JSON.stringify({ note }) }),
    onSuccess: () => {
      setMessage({ tone: "success", text: t("keuangan.sub.ditolakMsg") });
      void reload();
    },
    onError: fail,
  });
  const setExpiry = useMutation({
    mutationFn: ({ companyId, body }: { companyId: number; body: Record<string, string> }) =>
      apiFetch(`/api/admin/subscriptions/${companyId}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: () => {
      setMessage({ tone: "success", text: t("keuangan.sub.masaDiperbarui") });
      void reload();
    },
    onError: fail,
  });
  const saveSettings = useMutation({
    mutationFn: (body: AdminSettings) => apiFetch("/api/admin/subscription-settings", { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => {
      setMessage({ tone: "success", text: t("keuangan.sub.pengaturanDisimpan") });
      setDraft(null);
      void reload();
    },
    onError: fail,
  });

  if (query.isLoading) return <p className="lp-sub-muted"><CincinMuat />{t("keuangan.sub.memuatData")}</p>;
  if (query.isError || !query.data) return <p className="lp-sub-alert is-error">{t("keuangan.sub.gagalMuatData")}</p>;
  const { companies, pending, recent, settings } = query.data;
  const form = draft ?? settings;
  const field = (key: keyof AdminSettings, label: string, type: "number" | "text" = "text") => (
    <label className="lp-sub-field">
      <span>{label}</span>
      <input
        type={type}
        value={form[key]}
        onChange={(e) => setDraft({ ...form, [key]: type === "number" ? Number(e.target.value) : e.target.value })}
      />
    </label>
  );

  return (
    <>
      {message ? <p className={`lp-sub-alert ${message.tone === "error" ? "is-error" : "is-success"}`}>{message.text}</p> : null}

      <section className="lp-sub-card">
        <div className="lp-sub-card-head">
          <h2>
            <Receipt aria-hidden="true" /> {t("keuangan.sub.menungguVerifikasi")}
          </h2>
          <span className="lp-sub-pill is-grace">{pending.length}</span>
        </div>
        {pending.length ? (
          <ul className="lp-sub-invoices">
            {pending.map((inv) => (
              <li key={inv.id}>
                <div>
                  <strong>
                    {inv.company_name} · {t("keuangan.sub.nBulan", { n: inv.months })} · {formatRupiah(inv.amount)}
                  </strong>
                  <small>
                    {t("keuangan.sub.nPetugas", { n: inv.guard_count })} × {formatRupiah(inv.price_per_guard)} · {inv.requested_by_name} ·{" "}
                    {formatTimestampTz(inv.created_at)}
                  </small>
                  {inv.note ? <small>{t("keuangan.sub.catatanLabel")} {inv.note}</small> : null}
                </div>
                <div className="lp-sub-invoice-side">
                  {inv.proof_url ? (
                    <a href={mediaUrl(inv.proof_url)} target="_blank" rel="noreferrer">
                      <img className="lp-sub-proof-thumb" src={mediaUrl(inv.proof_url)} alt={t("keuangan.sub.buktiTransfer")} />
                    </a>
                  ) : null}
                  <button type="button" className="lp-sub-btn is-ok" disabled={approve.isPending} onClick={() => approve.mutate(inv.id)}>
                    {t("keuangan.setujui")}
                  </button>
                  <button
                    type="button"
                    className="lp-sub-btn is-no"
                    disabled={reject.isPending}
                    onClick={() => {
                      const note = window.prompt(t("keuangan.sub.alasanPenolakan"));
                      if (note?.trim()) reject.mutate({ id: inv.id, note: note.trim() });
                    }}
                  >
                    {t("keuangan.tolak")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="lp-sub-muted">{t("keuangan.sub.tidakAdaMenunggu")}</p>
        )}
      </section>

      <section className="lp-sub-card">
        <div className="lp-sub-card-head">
          <h2>
            <Building2 aria-hidden="true" /> {t("keuangan.sub.langgananPerusahaan")}
          </h2>
        </div>
        <div className="lp-sub-table-wrap">
          <table className="lp-sub-table">
            <thead>
              <tr>
                <th>{t("keuangan.sub.perusahaan")}</th>
                <th>{t("keuangan.status")}</th>
                <th>{t("keuangan.sub.berlakuSd")}</th>
                <th>{t("keuangan.sub.petugas")}</th>
                <th>{t("keuangan.sub.aturMasa")}</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong>
                    <small>{c.code}</small>
                  </td>
                  <td>
                    <StatusPill state={c.state} />
                  </td>
                  <td>{c.state.status === "unlimited" ? t("keuangan.sub.tanpaBatas") : formatSubDate(c.state.expiresAt, locale)}</td>
                  <td>
                    <Users aria-hidden="true" className="lp-sub-inline-icon" /> {c.state.activeGuards}
                  </td>
                  <td>
                    <div className="lp-sub-expiry">
                      <input
                        type="date"
                        value={expiryEdits[c.id] ?? ""}
                        onChange={(e) => setExpiryEdits({ ...expiryEdits, [c.id]: e.target.value })}
                      />
                      <button
                        type="button"
                        className="lp-sub-btn"
                        disabled={!expiryEdits[c.id] || setExpiry.isPending}
                        onClick={() => setExpiry.mutate({ companyId: c.id, body: { plan: "paid", expiresAt: expiryEdits[c.id] } })}
                      >
                        {t("keuangan.simpan")}
                      </button>
                      <button
                        type="button"
                        className="lp-sub-btn"
                        disabled={setExpiry.isPending || c.state.status === "unlimited"}
                        onClick={() => setExpiry.mutate({ companyId: c.id, body: { plan: "unlimited" } })}
                      >
                        {t("keuangan.sub.tanpaBatas")}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="lp-sub-card">
        <div className="lp-sub-card-head">
          <h2>
            <Settings2 aria-hidden="true" /> {t("keuangan.sub.pengaturanHarga")}
          </h2>
        </div>
        <div className="lp-sub-grid">
          {field("price_per_guard", t("keuangan.sub.fHarga"), "number")}
          {field("trial_days", t("keuangan.sub.fTrial"), "number")}
          {field("grace_days", t("keuangan.sub.fGrace"), "number")}
          {field("warn_days", t("keuangan.sub.fWarn"), "number")}
          {field("bank_name", t("keuangan.sub.fBank"))}
          {field("bank_account", t("keuangan.sub.fRekening"))}
          {field("bank_holder", t("keuangan.sub.fAtasNama"))}
          {field("contact_whatsapp", t("keuangan.sub.fWa"))}
        </div>
        <button type="button" className="lp-sub-submit" disabled={!draft || saveSettings.isPending} onClick={() => draft && saveSettings.mutate(draft)}>
          {saveSettings.isPending ? t("keuangan.sub.menyimpan") : t("keuangan.sub.simpanPengaturan")}
        </button>
      </section>

      <section className="lp-sub-card">
        <div className="lp-sub-card-head">
          <h2>
            <Receipt aria-hidden="true" /> {t("keuangan.sub.riwayatVerifikasi")}
          </h2>
        </div>
        <InvoiceList invoices={recent} showCompany />
      </section>
    </>
  );
}

export default function SubscriptionPage() {
  const { user } = useAuth();
  const { t } = useBahasa();
  const isSuperAdmin = user?.role === "super_admin";
  const title = isSuperAdmin ? t("keuangan.sub.kelolaLangganan") : t("keuangan.sub.langganan");
  const subtitle = isSuperAdmin ? t("keuangan.sub.subAdmin") : t("keuangan.sub.subKlien");
  return (
    <div className={IS_ANDROID_BUILD ? "lp-sub-shell pb-28" : "lp-sub-shell space-y-4 pb-10"}>
      {IS_ANDROID_BUILD ? (
        <AndroidTopBar title={title} subtitle={subtitle} />
      ) : (
        <header className="lp-sub-header">
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </header>
      )}
      {isSuperAdmin ? <AdminSubscriptions /> : <CompanySubscription />}
    </div>
  );
}
