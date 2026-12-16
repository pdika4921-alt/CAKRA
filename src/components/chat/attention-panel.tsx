import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, Clock, Megaphone, Plus, Send, Siren, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useWs } from "@/lib/ws-context";
import { localeAktif, t, useBahasa, type KunciTeks } from "@/lib/bahasa";

export interface ChatAttention {
  id: number;
  siteId: number | null;
  siteName: string | null;
  body: string;
  urgent: boolean;
  duration: "shift" | "24h" | "manual";
  createdBy: number;
  createdByName: string;
  createdByRole: string;
  createdAt: string;
  expiresAt: string | null;
  isTarget: boolean;
  ackedByMe: boolean;
  ackedAt: string | null;
  canRevoke: boolean;
  stats: { acked: number; total: number };
  readers?: Array<{ id: number; name: string; acked: boolean; ackedAt: string | null }>;
}

interface AttentionResponse {
  canSend: boolean;
  attentions: ChatAttention[];
  sites: Array<{ id: number; name: string }>;
}

const DURATION_OPTIONS: Array<{ key: ChatAttention["duration"]; labelKey: KunciTeks }> = [
  { key: "shift", labelKey: "chat.durasiShift" },
  { key: "24h", labelKey: "chat.durasi24Jam" },
  { key: "manual", labelKey: "chat.sampaiDicabut" },
];

const ROLE_LABEL_KEY: Record<string, KunciTeks> = {
  super_admin: "chat.peranSuperAdmin",
  owner: "chat.peranOwner",
  company_admin: "chat.peranAdmin",
  supervisor: "chat.peranDanru",
};

function roleLabel(role: string) {
  const key = ROLE_LABEL_KEY[role];
  return key ? t(key) : role;
}

function formatTime(iso: string | null) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString(localeAktif(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function remaining(iso: string | null, now: number) {
  if (!iso) return t("chat.sampaiDicabut");
  const min = Math.max(0, Math.round((new Date(iso).getTime() - now) / 60000));
  if (min < 60) return t("chat.berlakuMenit", { n: min });
  return t("chat.berlakuJam", { n: Math.floor(min / 60) });
}

/**
 * Atensi resmi yang tersemat di atas daftar chat. Hanya Danru/Admin/Owner
 * yang bisa membuat; petugas mengonfirmasi "Siap, dimengerti".
 */
export function AttentionPanel({
  companyId,
  composerOpen,
  onComposerOpenChange,
}: {
  companyId: number | null;
  composerOpen: boolean;
  onComposerOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const { lastEvent } = useWs();
  const { t } = useBahasa();
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState<number | null>(null);
  const scope = companyId ? `?companyId=${companyId}` : "";
  const queryKey = ["chat-attentions", companyId];

  const query = useQuery({
    queryKey,
    queryFn: () => apiFetch<AttentionResponse>(`/api/chat/attentions${scope}`),
    refetchInterval: 60_000,
    retry: 1,
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (lastEvent?.event === "chat:attention") void qc.invalidateQueries({ queryKey: ["chat-attentions"] });
  }, [lastEvent, qc]);

  const ack = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/chat/attentions/${id}/ack${scope}`, { method: "POST" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["chat-attentions"] }),
  });
  const revoke = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/chat/attentions/${id}/revoke${scope}`, { method: "POST" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["chat-attentions"] }),
  });

  const data = query.data;
  const attentions = data?.attentions ?? [];
  const canSend = Boolean(data?.canSend);

  if (!attentions.length && !canSend && !composerOpen) return null;

  return (
    <section className="lp-att" aria-label={t("chat.atensiTersematAria")}>
      {attentions.length ? (
        <ul className="lp-att-list">
          {attentions.map((a) => {
            const pct = a.stats.total ? Math.round((a.stats.acked / a.stats.total) * 100) : 0;
            const open = expanded === a.id;
            return (
              <li key={a.id} className={`lp-att-card${a.urgent ? " is-urgent" : ""}`}>
                <div className="lp-att-head">
                  <span className="lp-att-icon" aria-hidden="true">
                    {a.urgent ? <Siren /> : <Megaphone />}
                  </span>
                  <div className="lp-att-meta">
                    <span className="lp-att-label">
                      {a.urgent ? t("chat.atensiPenting") : t("chat.atensiTersemat")} · {a.siteName ?? t("chat.semuaSite")}
                    </span>
                    <span className="lp-att-from">
                      {a.createdByName} ({roleLabel(a.createdByRole)}) · {formatTime(a.createdAt)}
                    </span>
                  </div>
                  {a.canRevoke ? (
                    <button
                      type="button"
                      className="lp-att-revoke"
                      disabled={revoke.isPending}
                      onClick={() => {
                        if (window.confirm(t("chat.konfirmasiCabut"))) {
                          revoke.mutate(a.id);
                        }
                      }}
                    >
                      {t("chat.cabut")}
                    </button>
                  ) : null}
                </div>

                <p className="lp-att-body">{a.body}</p>

                <div className="lp-att-foot">
                  <span className="lp-att-expiry">
                    <Clock aria-hidden="true" /> {remaining(a.expiresAt, now)}
                  </span>
                  {a.isTarget ? (
                    a.ackedByMe ? (
                      <span className="lp-att-acked">
                        <CheckCircle2 aria-hidden="true" /> {t("chat.andaSudahKonfirmasi")}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="lp-att-ack"
                        disabled={ack.isPending}
                        onClick={() => ack.mutate(a.id)}
                      >
                        <CheckCircle2 aria-hidden="true" /> {t("chat.siapDimengerti")}
                      </button>
                    )
                  ) : null}
                </div>

                {a.readers ? (
                  <div className="lp-att-readers">
                    <button
                      type="button"
                      className="lp-att-progress"
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : a.id)}
                    >
                      <span>
                        {t("chat.dibaca")} <b>{a.stats.acked}</b>/{a.stats.total} {t("chat.petugasKecil")}
                      </span>
                      <span className="lp-att-bar" aria-hidden="true">
                        <span style={{ width: `${pct}%` }} />
                      </span>
                      <ChevronDown className={open ? "is-open" : ""} aria-hidden="true" />
                    </button>
                    {open ? (
                      <ul className="lp-att-reader-list">
                        {a.readers.length === 0 ? <li>{t("chat.belumAdaPetugasSasaran")}</li> : null}
                        {[...a.readers]
                          .sort((x, y) => Number(x.acked) - Number(y.acked))
                          .map((r) => (
                            <li key={r.id} className={r.acked ? "is-acked" : "is-pending"}>
                              <span>{r.name}</span>
                              <span>{r.acked ? `✓ ${formatTime(r.ackedAt)}` : t("chat.belumKonfirmasi")}</span>
                            </li>
                          ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : canSend && !composerOpen ? (
        <button type="button" className="lp-att-empty" onClick={() => onComposerOpenChange(true)}>
          <Megaphone aria-hidden="true" />
          <span>
            <b>{t("chat.belumAdaAtensi")}</b> {t("chat.ketukKirimAtensi")}
          </span>
          <Plus aria-hidden="true" />
        </button>
      ) : null}

      {canSend && attentions.length && !composerOpen ? (
        <button type="button" className="lp-att-new" onClick={() => onComposerOpenChange(true)}>
          <Plus aria-hidden="true" /> {t("chat.atensiBaru")}
        </button>
      ) : null}

      {composerOpen && canSend ? (
        <AttentionComposer
          sites={data?.sites ?? []}
          scope={scope}
          onClose={() => onComposerOpenChange(false)}
          onSent={() => {
            onComposerOpenChange(false);
            void qc.invalidateQueries({ queryKey: ["chat-attentions"] });
            void qc.invalidateQueries({ queryKey: ["chat-rooms"] });
          }}
        />
      ) : null}
    </section>
  );
}

function AttentionComposer({
  sites,
  scope,
  onClose,
  onSent,
}: {
  sites: Array<{ id: number; name: string }>;
  scope: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const [body, setBody] = useState("");
  const [siteId, setSiteId] = useState<string>("");
  const [duration, setDuration] = useState<ChatAttention["duration"]>("24h");
  const [urgent, setUrgent] = useState(false);
  const { t } = useBahasa();
  const send = useMutation({
    mutationFn: () =>
      apiFetch<{ id: number; notified: number }>(`/api/chat/attentions${scope}`, {
        method: "POST",
        body: JSON.stringify({ body, siteId: siteId ? Number(siteId) : null, duration, urgent }),
      }),
    onSuccess: onSent,
  });

  return (
    <form
      className="lp-att-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim().length >= 3) send.mutate();
      }}
    >
      <div className="lp-att-composer-head">
        <strong>
          <Megaphone aria-hidden="true" /> {t("chat.kirimAtensi")}
        </strong>
        <button type="button" onClick={onClose} aria-label={t("chat.batal")}>
          <X aria-hidden="true" />
        </button>
      </div>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={500}
        rows={3}
        placeholder={t("chat.contohAtensi")}
        aria-label={t("chat.isiAtensi")}
        autoFocus
      />
      <span className="lp-att-count">{body.length}/500</span>

      <label className="lp-att-field">
        <span>{t("chat.sasaran")}</span>
        <select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">{t("chat.semuaSitePt")}</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>

      <div className="lp-att-field">
        <span>{t("chat.masaBerlaku")}</span>
        <div className="lp-att-chips" role="radiogroup" aria-label={t("chat.masaBerlaku")}>
          {DURATION_OPTIONS.map((d) => (
            <button
              key={d.key}
              type="button"
              role="radio"
              aria-checked={duration === d.key}
              className={duration === d.key ? "is-active" : ""}
              onClick={() => setDuration(d.key)}
            >
              {t(d.labelKey)}
            </button>
          ))}
        </div>
      </div>

      <label className="lp-att-urgent">
        <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
        <span>{t("chat.tandaiPenting")}</span>
      </label>

      {send.isError ? (
        <p className="lp-att-error" role="alert">
          {send.error instanceof Error ? send.error.message : t("chat.gagalKirimAtensi")}
        </p>
      ) : null}

      <button type="submit" className="lp-att-submit" disabled={send.isPending || body.trim().length < 3}>
        <Send aria-hidden="true" /> {send.isPending ? t("chat.mengirim") : t("chat.kirimSematkan")}
      </button>
    </form>
  );
}
