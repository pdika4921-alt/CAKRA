import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, Clock, Megaphone, Plus, Send, Siren, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useWs } from "@/lib/ws-context";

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

const DURATION_OPTIONS: Array<{ key: ChatAttention["duration"]; label: string }> = [
  { key: "shift", label: "1 shift (12 jam)" },
  { key: "24h", label: "24 jam" },
  { key: "manual", label: "Sampai dicabut" },
];

const ROLE_LABEL: Record<string, string> = {
  super_admin: "Super Admin",
  owner: "Owner",
  company_admin: "Admin",
  supervisor: "Danru",
};

function formatTime(iso: string | null) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function remaining(iso: string | null, now: number) {
  if (!iso) return "Sampai dicabut";
  const min = Math.max(0, Math.round((new Date(iso).getTime() - now) / 60000));
  if (min < 60) return `Berlaku ${min} menit lagi`;
  return `Berlaku ${Math.floor(min / 60)} jam lagi`;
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
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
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
    <section className="lp-att" aria-label="Atensi tersemat">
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
                      {a.urgent ? "Atensi Penting" : "Atensi Tersemat"} · {a.siteName ?? "Semua site"}
                    </span>
                    <span className="lp-att-from">
                      {a.createdByName} ({ROLE_LABEL[a.createdByRole] ?? a.createdByRole}) · {formatTime(a.createdAt)}
                    </span>
                  </div>
                  {a.canRevoke ? (
                    <button
                      type="button"
                      className="lp-att-revoke"
                      disabled={revoke.isPending}
                      onClick={() => {
                        if (window.confirm("Cabut atensi ini? Atensi tidak akan tampil lagi untuk petugas.")) {
                          revoke.mutate(a.id);
                        }
                      }}
                    >
                      Cabut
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
                        <CheckCircle2 aria-hidden="true" /> Anda sudah konfirmasi
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="lp-att-ack"
                        disabled={ack.isPending}
                        onClick={() => ack.mutate(a.id)}
                      >
                        <CheckCircle2 aria-hidden="true" /> Siap, dimengerti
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
                        Dibaca <b>{a.stats.acked}</b>/{a.stats.total} petugas
                      </span>
                      <span className="lp-att-bar" aria-hidden="true">
                        <span style={{ width: `${pct}%` }} />
                      </span>
                      <ChevronDown className={open ? "is-open" : ""} aria-hidden="true" />
                    </button>
                    {open ? (
                      <ul className="lp-att-reader-list">
                        {a.readers.length === 0 ? <li>Belum ada petugas di sasaran ini.</li> : null}
                        {[...a.readers]
                          .sort((x, y) => Number(x.acked) - Number(y.acked))
                          .map((r) => (
                            <li key={r.id} className={r.acked ? "is-acked" : "is-pending"}>
                              <span>{r.name}</span>
                              <span>{r.acked ? `✓ ${formatTime(r.ackedAt)}` : "Belum konfirmasi"}</span>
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
            <b>Belum ada atensi aktif.</b> Ketuk untuk mengirim atensi ke petugas.
          </span>
          <Plus aria-hidden="true" />
        </button>
      ) : null}

      {canSend && attentions.length && !composerOpen ? (
        <button type="button" className="lp-att-new" onClick={() => onComposerOpenChange(true)}>
          <Plus aria-hidden="true" /> Atensi baru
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
          <Megaphone aria-hidden="true" /> Kirim Atensi
        </strong>
        <button type="button" onClick={onClose} aria-label="Batal">
          <X aria-hidden="true" />
        </button>
      </div>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={500}
        rows={3}
        placeholder="Contoh: Seluruh regu malam wajib cek gembok gudang B setiap ronde."
        aria-label="Isi atensi"
        autoFocus
      />
      <span className="lp-att-count">{body.length}/500</span>

      <label className="lp-att-field">
        <span>Sasaran</span>
        <select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">Semua site PT ini</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>

      <div className="lp-att-field">
        <span>Masa berlaku</span>
        <div className="lp-att-chips" role="radiogroup" aria-label="Masa berlaku">
          {DURATION_OPTIONS.map((d) => (
            <button
              key={d.key}
              type="button"
              role="radio"
              aria-checked={duration === d.key}
              className={duration === d.key ? "is-active" : ""}
              onClick={() => setDuration(d.key)}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      <label className="lp-att-urgent">
        <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
        <span>Tandai PENTING (tampil merah & paling atas)</span>
      </label>

      {send.isError ? (
        <p className="lp-att-error" role="alert">
          {send.error instanceof Error ? send.error.message : "Gagal mengirim atensi."}
        </p>
      ) : null}

      <button type="submit" className="lp-att-submit" disabled={send.isPending || body.trim().length < 3}>
        <Send aria-hidden="true" /> {send.isPending ? "Mengirim…" : "Kirim & sematkan"}
      </button>
    </form>
  );
}
