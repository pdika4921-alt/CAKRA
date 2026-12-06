import { useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Building2, CreditCard, Receipt, Settings2, Upload, Users } from "lucide-react";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { apiFetch } from "@/lib/api";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import { formatRupiah, formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import {
  SUBSCRIPTION_STATUS_LABEL,
  formatSubDate,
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
const INVOICE_LABEL: Record<SubscriptionInvoice["status"], string> = {
  pending: "Menunggu verifikasi",
  approved: "Disetujui",
  rejected: "Ditolak",
};

function StatusPill({ state }: { state: SubscriptionState }) {
  return <span className={`lp-sub-pill is-${state.status}`}>{SUBSCRIPTION_STATUS_LABEL[state.status]}</span>;
}

function InvoiceList({ invoices, showCompany }: { invoices: SubscriptionInvoice[]; showCompany?: boolean }) {
  if (!invoices.length) return <p className="lp-sub-muted">Belum ada riwayat pembayaran.</p>;
  return (
    <ul className="lp-sub-invoices">
      {invoices.map((inv) => (
        <li key={inv.id}>
          <div>
            <strong>
              {showCompany && inv.company_name ? `${inv.company_name} · ` : ""}
              {inv.months} bulan · {formatRupiah(inv.amount)}
            </strong>
            <small>
              {inv.guard_count} petugas × {formatRupiah(inv.price_per_guard)} · {formatTimestampTz(inv.created_at)}
              {inv.requested_by_name ? ` · ${inv.requested_by_name}` : ""}
            </small>
            {inv.review_note ? <small>Catatan: {inv.review_note}</small> : null}
          </div>
          <div className="lp-sub-invoice-side">
            <span className={`lp-sub-pill is-inv-${inv.status}`}>{INVOICE_LABEL[inv.status]}</span>
            {inv.proof_url ? (
              <a href={mediaUrl(inv.proof_url)} target="_blank" rel="noreferrer">
                Lihat bukti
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
    onError: (error) => setMessage({ tone: "error", text: error instanceof Error ? error.message : "Gagal mengirim." }),
  });

  const uploadProof = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.append("photos", file);
      const res = await apiFetch<{ urls: string[] }>("/api/uploads", { method: "POST", body: form });
      setProofUrl(res.urls?.[0] ?? null);
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Gagal mengunggah bukti." });
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  };

  if (query.isLoading) return <p className="lp-sub-muted">Memuat status langganan…</p>;
  if (query.isError || !query.data) {
    return <p className="lp-sub-alert is-error">Gagal memuat status langganan.</p>;
  }
  const { state, settings, canBill, invoices } = query.data;
  const guards = Math.max(1, state.activeGuards);
  const total = guards * settings.pricePerGuard * months;

  return (
    <>
      <section className="lp-sub-card">
        <div className="lp-sub-card-head">
          <h2>
            <BadgeCheck aria-hidden="true" /> Status Langganan
          </h2>
          <StatusPill state={state} />
        </div>
        <dl className="lp-sub-facts">
          <div>
            <dt>Berlaku sampai</dt>
            <dd>{state.status === "unlimited" ? "Tanpa batas" : formatSubDate(state.expiresAt)}</dd>
          </div>
          {state.status !== "unlimited" ? (
            <div>
              <dt>Sisa waktu</dt>
              <dd>{(state.daysLeft ?? 0) > 0 ? `${state.daysLeft} hari` : "Habis"}</dd>
            </div>
          ) : null}
          {state.status === "grace" ? (
            <div>
              <dt>Terkunci pada</dt>
              <dd>{formatSubDate(state.graceEndsAt)}</dd>
            </div>
          ) : null}
          <div>
            <dt>Petugas aktif</dt>
            <dd>{state.activeGuards} orang</dd>
          </div>
          <div>
            <dt>Harga</dt>
            <dd>{formatRupiah(settings.pricePerGuard)} / petugas / bulan</dd>
          </div>
        </dl>
      </section>

      {!canBill ? (
        <p className="lp-sub-alert">Perpanjangan langganan hanya dapat dilakukan oleh Owner atau Admin Perusahaan.</p>
      ) : (
        <section className="lp-sub-card">
          <div className="lp-sub-card-head">
            <h2>
              <CreditCard aria-hidden="true" /> Upgrade / Perpanjang
            </h2>
          </div>
          {state.hasPendingInvoice ? (
            <p className="lp-sub-alert">
              Pembayaran sebelumnya masih menunggu verifikasi Super Admin. Langganan aktif otomatis setelah disetujui.
            </p>
          ) : (
            <>
              <p className="lp-sub-label">1. Pilih durasi</p>
              <div className="lp-sub-months">
                {MONTH_OPTIONS.map((m) => (
                  <button key={m} type="button" className={months === m ? "active" : ""} onClick={() => setMonths(m)}>
                    {m} bulan
                  </button>
                ))}
              </div>
              <div className="lp-sub-total">
                <span>
                  {guards} petugas × {formatRupiah(settings.pricePerGuard)} × {months} bulan
                </span>
                <strong>{formatRupiah(total)}</strong>
              </div>

              <p className="lp-sub-label">2. Transfer ke rekening</p>
              {settings.bankAccount ? (
                <div className="lp-sub-bank">
                  <span>{settings.bankName}</span>
                  <strong>{settings.bankAccount}</strong>
                  <small>a.n. {settings.bankHolder}</small>
                </div>
              ) : (
                <p className="lp-sub-alert">Rekening tujuan belum diatur. Hubungi Super Admin / CS Cakra Guard.</p>
              )}
              {settings.contactWhatsapp ? (
                <p className="lp-sub-muted">Konfirmasi / bantuan: WhatsApp {settings.contactWhatsapp}</p>
              ) : null}

              <p className="lp-sub-label">3. Unggah bukti transfer</p>
              <button type="button" className="lp-sub-upload" onClick={() => fileRef.current?.click()} disabled={uploading}>
                <Upload aria-hidden="true" />
                {uploading ? "Mengunggah…" : proofUrl ? "Bukti terunggah ✓ (ganti)" : "Pilih foto bukti transfer"}
              </button>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void uploadProof(e)} />
              {proofUrl ? <img className="lp-sub-proof" src={mediaUrl(proofUrl)} alt="Bukti transfer" /> : null}
              <textarea
                className="lp-sub-note"
                rows={2}
                placeholder="Catatan (opsional), mis. nama pengirim / bank asal"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <button
                type="button"
                className="lp-sub-submit"
                disabled={!proofUrl || submit.isPending}
                onClick={() => submit.mutate()}
              >
                {submit.isPending ? "Mengirim…" : `Kirim Pembayaran ${formatRupiah(total)}`}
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
              <Receipt aria-hidden="true" /> Riwayat Pembayaran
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
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const [expiryEdits, setExpiryEdits] = useState<Record<number, string>>({});

  const query = useQuery({
    queryKey: ["subscription-admin"],
    queryFn: () => apiFetch<AdminResponse>("/api/admin/subscriptions"),
  });
  const reload = () => qc.invalidateQueries({ queryKey: ["subscription-admin"] });
  const fail = (error: unknown) => setMessage({ tone: "error", text: error instanceof Error ? error.message : "Gagal." });

  const approve = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/admin/subscriptions/invoices/${id}/approve`, { method: "POST", body: "{}" }),
    onSuccess: () => {
      setMessage({ tone: "success", text: "Pembayaran disetujui, langganan diperpanjang." });
      void reload();
    },
    onError: fail,
  });
  const reject = useMutation({
    mutationFn: ({ id, note }: { id: number; note: string }) =>
      apiFetch(`/api/admin/subscriptions/invoices/${id}/reject`, { method: "POST", body: JSON.stringify({ note }) }),
    onSuccess: () => {
      setMessage({ tone: "success", text: "Pembayaran ditolak." });
      void reload();
    },
    onError: fail,
  });
  const setExpiry = useMutation({
    mutationFn: ({ companyId, body }: { companyId: number; body: Record<string, string> }) =>
      apiFetch(`/api/admin/subscriptions/${companyId}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: () => {
      setMessage({ tone: "success", text: "Masa langganan perusahaan diperbarui." });
      void reload();
    },
    onError: fail,
  });
  const saveSettings = useMutation({
    mutationFn: (body: AdminSettings) => apiFetch("/api/admin/subscription-settings", { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => {
      setMessage({ tone: "success", text: "Pengaturan langganan disimpan." });
      setDraft(null);
      void reload();
    },
    onError: fail,
  });

  if (query.isLoading) return <p className="lp-sub-muted">Memuat data langganan…</p>;
  if (query.isError || !query.data) return <p className="lp-sub-alert is-error">Gagal memuat data langganan.</p>;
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
            <Receipt aria-hidden="true" /> Pembayaran Menunggu Verifikasi
          </h2>
          <span className="lp-sub-pill is-grace">{pending.length}</span>
        </div>
        {pending.length ? (
          <ul className="lp-sub-invoices">
            {pending.map((inv) => (
              <li key={inv.id}>
                <div>
                  <strong>
                    {inv.company_name} · {inv.months} bulan · {formatRupiah(inv.amount)}
                  </strong>
                  <small>
                    {inv.guard_count} petugas × {formatRupiah(inv.price_per_guard)} · {inv.requested_by_name} ·{" "}
                    {formatTimestampTz(inv.created_at)}
                  </small>
                  {inv.note ? <small>Catatan: {inv.note}</small> : null}
                </div>
                <div className="lp-sub-invoice-side">
                  {inv.proof_url ? (
                    <a href={mediaUrl(inv.proof_url)} target="_blank" rel="noreferrer">
                      <img className="lp-sub-proof-thumb" src={mediaUrl(inv.proof_url)} alt="Bukti transfer" />
                    </a>
                  ) : null}
                  <button type="button" className="lp-sub-btn is-ok" disabled={approve.isPending} onClick={() => approve.mutate(inv.id)}>
                    Setujui
                  </button>
                  <button
                    type="button"
                    className="lp-sub-btn is-no"
                    disabled={reject.isPending}
                    onClick={() => {
                      const note = window.prompt("Alasan penolakan:");
                      if (note?.trim()) reject.mutate({ id: inv.id, note: note.trim() });
                    }}
                  >
                    Tolak
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="lp-sub-muted">Tidak ada pembayaran yang menunggu.</p>
        )}
      </section>

      <section className="lp-sub-card">
        <div className="lp-sub-card-head">
          <h2>
            <Building2 aria-hidden="true" /> Langganan Perusahaan
          </h2>
        </div>
        <div className="lp-sub-table-wrap">
          <table className="lp-sub-table">
            <thead>
              <tr>
                <th>Perusahaan</th>
                <th>Status</th>
                <th>Berlaku s/d</th>
                <th>Petugas</th>
                <th>Atur masa berlaku</th>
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
                  <td>{c.state.status === "unlimited" ? "Tanpa batas" : formatSubDate(c.state.expiresAt)}</td>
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
                        Simpan
                      </button>
                      <button
                        type="button"
                        className="lp-sub-btn"
                        disabled={setExpiry.isPending || c.state.status === "unlimited"}
                        onClick={() => setExpiry.mutate({ companyId: c.id, body: { plan: "unlimited" } })}
                      >
                        Tanpa batas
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
            <Settings2 aria-hidden="true" /> Pengaturan Harga &amp; Rekening
          </h2>
        </div>
        <div className="lp-sub-grid">
          {field("price_per_guard", "Harga per petugas / bulan (Rp)", "number")}
          {field("trial_days", "Lama trial (hari)", "number")}
          {field("grace_days", "Masa tenggang (hari)", "number")}
          {field("warn_days", "Peringatan sebelum habis (hari)", "number")}
          {field("bank_name", "Nama bank")}
          {field("bank_account", "No. rekening")}
          {field("bank_holder", "Atas nama")}
          {field("contact_whatsapp", "WhatsApp CS")}
        </div>
        <button type="button" className="lp-sub-submit" disabled={!draft || saveSettings.isPending} onClick={() => draft && saveSettings.mutate(draft)}>
          {saveSettings.isPending ? "Menyimpan…" : "Simpan Pengaturan"}
        </button>
      </section>

      <section className="lp-sub-card">
        <div className="lp-sub-card-head">
          <h2>
            <Receipt aria-hidden="true" /> Riwayat Verifikasi
          </h2>
        </div>
        <InvoiceList invoices={recent} showCompany />
      </section>
    </>
  );
}

export default function SubscriptionPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === "super_admin";
  const title = isSuperAdmin ? "Kelola Langganan" : "Langganan";
  const subtitle = isSuperAdmin ? "Verifikasi pembayaran & masa berlaku" : "Status, upgrade & pembayaran";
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
