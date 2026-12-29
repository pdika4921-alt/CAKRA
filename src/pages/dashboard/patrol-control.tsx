import { CincinMuat } from "@/components/ui/progress-ring";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Megaphone,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { ApiError, apiFetch } from "@/lib/api";
import { SaringPtSite, useSaringPtSite } from "@/components/saring-pt-site";
import { useAuth } from "@/lib/auth-context";
import { jakartaDateIso } from "@/lib/format";
import { hhmm, labelStatusRonde, roundTitle, type PatrolRound } from "@/lib/patrol-rounds";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { addDaysIso } from "@/lib/shift-patterns";
import { useWs } from "@/lib/ws-context";
import { localeAktif, useBahasa, type KunciTeks } from "@/lib/bahasa";

interface PlanInfo {
  siteId: number;
  siteName: string;
  pattern: "fixed" | "random" | "night";
  intervalMinutes: number;
  windowMinutes: number;
  orderMode: "alternate" | "forward" | "random";
  assignment: "rotate" | "all";
  isActive: boolean;
  isDefault: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
  checkpointCount: number;
}

interface RoundsResponse {
  /** null = gabungan semua site (saringan "Semua site"). */
  site: { id: number; name: string } | null;
  siteCount?: number;
  day: string;
  rounds: Array<PatrolRound & { siteName?: string }>;
  history: Array<{ day: string; total: number; done: number; late: number; pct: number | null }>;
}

/* Label di bawah berupa kunci kamus; diterjemahkan saat render dengan t(). */
const PATTERNS: Array<{ id: PlanInfo["pattern"]; name: KunciTeks; desc: KunciTeks }> = [
  { id: "fixed", name: "patroli.polaTetap", desc: "patroli.polaTetapDesc" },
  { id: "random", name: "patroli.polaAcak", desc: "patroli.polaAcakDesc" },
  { id: "night", name: "patroli.polaMalam", desc: "patroli.polaMalamDesc" },
];
const INTERVALS: Array<{ v: number; label: KunciTeks }> = [
  { v: 60, label: "patroli.interval1" },
  { v: 90, label: "patroli.interval15" },
  { v: 120, label: "patroli.interval2" },
  { v: 180, label: "patroli.interval3" },
  { v: 240, label: "patroli.interval4" },
];
const WINDOWS = [30, 45, 60];
const ORDERS: Array<{ id: PlanInfo["orderMode"]; label: KunciTeks }> = [
  { id: "alternate", label: "patroli.urutanBergantian" },
  { id: "forward", label: "patroli.urutanSama" },
  { id: "random", label: "patroli.urutanAcak" },
];
const ASSIGNMENTS: Array<{ id: PlanInfo["assignment"]; label: KunciTeks }> = [
  { id: "rotate", label: "patroli.bagiBergilir" },
  { id: "all", label: "patroli.bagiSemua" },
];

const STATUS_TONE: Record<string, string> = {
  done: "ok",
  late: "warn",
  partial: "orange",
  missed: "danger",
  active: "live",
  in_progress: "live",
  scheduled: "muted",
  no_checkpoint: "muted",
};

function dayLabel(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(localeAktif(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export default function PatrolControlPage() {
  const navigate = useNavigate();
  const { t } = useBahasa();
  const qc = useQueryClient();
  const { can } = useAuth();
  /*
    Saringan sama dengan halaman lain: PT (termasuk "Semua PT" untuk Super
    Admin/Pemantau) dan site (termasuk "Semua site"). Atur pola & perintah
    patroli butuh SATU site, jadi tombolnya meminta memilih site dulu.
  */
  const saring = useSaringPtSite({ siteUntukSemua: true, awalSemuaPt: true });
  const { lastEvent } = useWs();
  const canManage = can("patrols.manage");
  const today = jakartaDateIso();
  const siteId = saring.site;
  const [day, setDay] = useState(today);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<PlanInfo | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandNote, setCommandNote] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const ptQuery = saring.bolehPt && saring.ptParam ? `companyId=${saring.ptParam}` : "";
  const plansQuery = useQuery({
    queryKey: ["patrol-plans", saring.ptParam],
    queryFn: () => apiFetch<{ plans: PlanInfo[] }>(`/api/patrol-plans${ptQuery ? `?${ptQuery}` : ""}`),
  });
  const plans = plansQuery.data?.plans ?? [];
  const plan = plans.find((p) => p.siteId === siteId) ?? null;
  useEffect(() => {
    setDraft(plan);
  }, [plan?.siteId, plan?.updatedAt, plansQuery.dataUpdatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const roundsQuery = useQuery({
    queryKey: ["patrol-rounds", saring.ptParam, siteId, day],
    queryFn: () =>
      apiFetch<RoundsResponse>(
        `/api/patrol-rounds?siteId=${siteId ?? "semua"}&date=${day}${ptQuery ? `&${ptQuery}` : ""}`,
      ),
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (lastEvent?.event.startsWith("patrol:")) {
      void qc.invalidateQueries({ queryKey: ["patrol-rounds"] });
    }
  }, [lastEvent, qc]);

  const savePlan = useMutation({
    mutationFn: (p: PlanInfo) =>
      apiFetch(`/api/patrol-plans/${p.siteId}`, {
        method: "PUT",
        body: JSON.stringify({
          pattern: p.pattern,
          intervalMinutes: p.intervalMinutes,
          windowMinutes: p.windowMinutes,
          orderMode: p.orderMode,
          assignment: p.assignment,
          isActive: p.isActive,
        }),
      }),
    onSuccess: () => {
      setMessage({ tone: "ok", text: t("patroli.polaTersimpan") });
      setSettingsOpen(false);
      void qc.invalidateQueries({ queryKey: ["patrol-plans"] });
      void qc.invalidateQueries({ queryKey: ["patrol-rounds"] });
    },
    onError: (e) => setMessage({ tone: "error", text: e instanceof Error ? e.message : t("patroli.gagalSimpanPola") }),
  });

  const command = useMutation({
    mutationFn: () =>
      apiFetch<{ id: number; notified: number }>("/api/patrol-rounds/command", {
        method: "POST",
        body: JSON.stringify({ siteId, note: commandNote }),
      }),
    onSuccess: (r) => {
      setCommandOpen(false);
      setCommandNote("");
      setMessage({
        tone: r.notified ? "ok" : "error",
        text: r.notified
          ? t("patroli.perintahDikirim", { jumlah: r.notified })
          : t("patroli.perintahTanpaPetugas"),
      });
      void qc.invalidateQueries({ queryKey: ["patrol-rounds"] });
    },
    onError: (e) => setMessage({ tone: "error", text: e instanceof Error ? e.message : t("patroli.gagalKirimPerintah") }),
  });

  const rounds = roundsQuery.data?.rounds ?? [];
  const stats = useMemo(() => {
    const closed = rounds.filter((r) => ["done", "late", "partial", "missed"].includes(r.status));
    const count = (s: string) => rounds.filter((r) => r.status === s).length;
    const done = count("done");
    const late = count("late");
    return {
      done,
      late,
      partial: count("partial"),
      missed: count("missed"),
      pct: closed.length ? Math.round(((done + late * 0.5) / closed.length) * 100) : null,
      next: rounds.find((r) => Date.parse(r.plannedStart) > Date.now()),
    };
  }, [rounds]);

  const history = roundsQuery.data?.history ?? [];
  const loadError = (plansQuery.error ?? roundsQuery.error) as Error | null;

  return (
    <div className="lp-pc-page">
      {IS_ANDROID_BUILD ? (
        <AndroidTopBar title={t("patroli.kendaliPatroli")} subtitle={t("patroli.kendaliSubAndroid")} />
      ) : (
        <div>
          <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">{t("patroli.kendaliPatroli")}</h1>
          <p className="text-sm text-[var(--lp-ink-soft)]">{t("patroli.kendaliSubWeb")}</p>
        </div>
      )}

      <SaringPtSite
        saring={saring}
        label={t("umum.saringPtSite")}
        onUbah={() => {
          setSettingsOpen(false);
          setMessage(null);
        }}
      />

      {loadError ? (
        <p className="lp-pc-message is-error" role="alert">
          <AlertTriangle aria-hidden="true" />{" "}
          {loadError instanceof ApiError && loadError.status === 404
            ? t("patroli.fiturBelumAktif")
            : t("patroli.gagalMemuatKendali", { pesan: loadError.message || t("patroli.kesalahanServer") })}{" "}
          <button type="button" onClick={() => void Promise.all([plansQuery.refetch(), roundsQuery.refetch()])}>
            {t("patroli.cobaLagi")}
          </button>
        </p>
      ) : plansQuery.isSuccess && !plans.length ? (
        <p className="lp-pc-message is-error" role="status">
          {t("patroli.belumAdaSiteAktif")}
        </p>
      ) : null}

      {message ? (
        <p className={`lp-pc-message is-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          {message.text}
        </p>
      ) : null}

      {plan && plan.checkpointCount === 0 ? (
        <p className="lp-pc-message is-error" role="alert">
          <AlertTriangle aria-hidden="true" /> {t("patroli.siteTanpaCheckpoint")}{" "}
          {canManage ? (
            <button type="button" onClick={() => navigate("/dashboard/patrols?barcode=1")}>
              {t("patroli.buatBarcode")}
            </button>
          ) : null}
        </p>
      ) : null}

      {/* Ringkasan hari ini */}
      <section className="lp-pc-hero" aria-label={t("patroli.kepatuhanPatroli")}>
        <span className="lp-pc-hero-ring" aria-hidden="true" />
        <div className="lp-pc-hero-top">
          <div>
            <small>{t("patroli.kepatuhanHari", { hari: day === today ? t("patroli.hariIni") : dayLabel(day) })}</small>
            <strong>{stats.pct === null ? "–" : `${stats.pct}%`}</strong>
            <span>
              {plan
                ? t("patroli.ringkasPola", {
                    pola: (() => {
                      const pola = PATTERNS.find((p) => p.id === plan.pattern);
                      return pola ? t(pola.name) : "";
                    })(),
                    jam: plan.intervalMinutes / 60,
                    menit: plan.windowMinutes,
                  })
                : !siteId
                  ? t("patroli.semuaSiteRingkas", { n: roundsQuery.data?.siteCount ?? plans.length })
                  : t("patroli.memuatPola")}
            </span>
          </div>
          <ShieldCheck aria-hidden="true" />
        </div>
        <div className="lp-pc-hero-counts">
          <span className="is-ok"><b>{stats.done}</b>{t("patroli.tepat")}</span>
          <span className="is-warn"><b>{stats.late}</b>{t("patroli.terlambat")}</span>
          <span className="is-orange"><b>{stats.partial}</b>{t("patroli.kurang")}</span>
          <span className="is-danger"><b>{stats.missed}</b>{t("patroli.terlewat")}</span>
        </div>
        {stats.next ? (
          <p className="lp-pc-hero-next">
            {t("patroli.berikutnya", { judul: roundTitle(stats.next), jam: hhmm(stats.next.plannedStart) })}
            {stats.next.assignedName ? ` · ${stats.next.assignedName}` : ""}
          </p>
        ) : null}
        <div className="lp-pc-hero-actions">
          <button
            type="button"
            className="lp-pc-command"
            onClick={() => (siteId ? setCommandOpen(true) : setMessage({ tone: "error", text: t("patroli.pilihSiteDulu") }))}
          >
            <Megaphone aria-hidden="true" /> {t("patroli.perintahSekarang")}
          </button>
          {canManage ? (
            <button
              type="button"
              className="lp-pc-settings"
              onClick={() =>
                siteId ? setSettingsOpen((v) => !v) : setMessage({ tone: "error", text: t("patroli.pilihSiteDulu") })
              }
              aria-expanded={settingsOpen}
            >
              <Settings2 aria-hidden="true" /> {t("patroli.aturPola")}
            </button>
          ) : null}
        </div>
      </section>

      {commandOpen ? (
        <section className="lp-pc-card lp-pc-command-box">
          <h2>{t("patroli.perintahSekarang")}</h2>
          <p>{t("patroli.perintahPenjelasan")}</p>
          <input
            value={commandNote}
            maxLength={200}
            placeholder={t("patroli.catatanPerintah")}
            onChange={(e) => setCommandNote(e.target.value)}
          />
          <div className="lp-pc-row-actions">
            <button type="button" className="lp-pc-btn-ghost" onClick={() => setCommandOpen(false)}>{t("patroli.batal")}</button>
            <button type="button" className="lp-pc-btn" onClick={() => command.mutate()} disabled={command.isPending}>
              {command.isPending ? t("patroli.mengirim") : t("patroli.kirimPerintah")}
            </button>
          </div>
        </section>
      ) : null}

      {/* Pengaturan pola */}
      {settingsOpen && draft ? (
        <section className="lp-pc-card" aria-label={t("patroli.pengaturanPola")}>
          <h2>{t("patroli.polaPatroliSite", { site: draft.siteName })}</h2>
          <p className="lp-pc-hint">{t("patroli.polaHint")}</p>

          <div className="lp-pc-options">
            {PATTERNS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={draft.pattern === p.id ? "is-active" : ""}
                aria-pressed={draft.pattern === p.id}
                onClick={() => setDraft({ ...draft, pattern: p.id })}
              >
                <strong>{t(p.name)}</strong>
                <span>{t(p.desc)}</span>
              </button>
            ))}
          </div>

          <p className="lp-pc-label">{t("patroli.intervalRonde")}</p>
          <div className="lp-pc-seg">
            {INTERVALS.map((i) => (
              <button key={i.v} type="button" className={draft.intervalMinutes === i.v ? "is-active" : ""} onClick={() => setDraft({ ...draft, intervalMinutes: i.v })}>
                {t(i.label)}
              </button>
            ))}
          </div>

          <p className="lp-pc-label">{t("patroli.batasWaktuRonde")}</p>
          <div className="lp-pc-seg">
            {WINDOWS.map((w) => (
              <button key={w} type="button" className={draft.windowMinutes === w ? "is-active" : ""} onClick={() => setDraft({ ...draft, windowMinutes: w })}>
                {t("patroli.nMenit", { menit: w })}
              </button>
            ))}
          </div>

          <p className="lp-pc-label">{t("patroli.urutanCheckpoint")}</p>
          <div className="lp-pc-seg">
            {ORDERS.map((o) => (
              <button key={o.id} type="button" className={draft.orderMode === o.id ? "is-active" : ""} onClick={() => setDraft({ ...draft, orderMode: o.id })}>
                {t(o.label)}
              </button>
            ))}
          </div>

          <p className="lp-pc-label">{t("patroli.pembagianPetugas")}</p>
          <div className="lp-pc-seg">
            {ASSIGNMENTS.map((a) => (
              <button key={a.id} type="button" className={draft.assignment === a.id ? "is-active" : ""} onClick={() => setDraft({ ...draft, assignment: a.id })}>
                {t(a.label)}
              </button>
            ))}
          </div>

          <label className="lp-pc-switch">
            <input type="checkbox" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} />
            <span>{t("patroli.rondeAktifSite")}</span>
          </label>

          <div className="lp-pc-row-actions">
            <button type="button" className="lp-pc-btn-ghost" onClick={() => setSettingsOpen(false)}>{t("patroli.batal")}</button>
            <button type="button" className="lp-pc-btn" onClick={() => savePlan.mutate(draft)} disabled={savePlan.isPending || draft.windowMinutes >= draft.intervalMinutes}>
              {savePlan.isPending ? t("patroli.menyimpan") : t("patroli.simpanPola")}
            </button>
          </div>
          {draft.windowMinutes >= draft.intervalMinutes ? (
            <p className="lp-pc-hint">{t("patroli.batasHarusPendek")}</p>
          ) : null}
        </section>
      ) : null}

      {/* Kepatuhan 7 hari */}
      {history.length ? (
        <section className="lp-pc-card">
          <h2>{t("patroli.kepatuhan7Hari")}</h2>
          <div className="lp-pc-bars">
            {history.map((h) => (
              <button key={h.day} type="button" className={h.day === day ? "is-active" : ""} onClick={() => setDay(h.day)} aria-label={t("patroli.hariPersen", { hari: dayLabel(h.day), pct: h.pct ?? "-" })}>
                <span className="lp-pc-bar">
                  <i
                    className={h.pct === null ? "" : h.pct >= 90 ? "is-ok" : h.pct >= 70 ? "is-warn" : "is-danger"}
                    style={{ height: `${Math.max(4, h.pct ?? 0)}%` }}
                  />
                </span>
                <b>{h.pct === null ? "–" : `${h.pct}%`}</b>
                <small>{dayLabel(h.day).split(",")[0]}</small>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Daftar ronde */}
      <section className="lp-pc-card">
        <div className="lp-pc-dayhead">
          <button type="button" aria-label={t("patroli.hariSebelumnya")} onClick={() => setDay(addDaysIso(day, -1))}>
            <ChevronLeft aria-hidden="true" />
          </button>
          <h2>{t("patroli.rondeHari", { hari: dayLabel(day) })}</h2>
          <button type="button" aria-label={t("patroli.hariBerikutnya")} onClick={() => setDay(addDaysIso(day, 1))} disabled={day >= addDaysIso(today, 1)}>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
        {roundsQuery.isLoading ? (
          <p className="lp-pc-hint"><CincinMuat />{t("patroli.memuatRonde")}</p>
        ) : rounds.length === 0 ? (
          <p className="lp-pc-hint">
            {t("patroli.belumAdaRonde")}
          </p>
        ) : (
          <ul className="lp-pc-rounds">
            {rounds.map((r) => (
              <li key={r.id} className={`lp-pc-round is-${STATUS_TONE[r.status] ?? "muted"}`}>
                <div className="lp-pc-round-time">
                  <strong>{hhmm(r.plannedStart)}</strong>
                  <small>{t("patroli.sampai", { jam: hhmm(r.windowEnd) })}</small>
                </div>
                <div className="lp-pc-round-body">
                  {!siteId && r.siteName ? <small className="lp-pc-round-site">{r.siteName}</small> : null}
                  <div className="lp-pc-round-head">
                    <strong>{roundTitle(r)}</strong>
                    <em>{labelStatusRonde(r.status)}</em>
                  </div>
                  <span>
                    {r.kind === "command" ? t("patroli.oleh", { nama: r.createdByName ?? t("patroli.atasan") }) : r.shiftLabel} ·{" "}
                    {r.assignedName ?? (r.assignment === "all" ? t("patroli.semuaYangJaga") : t("patroli.dibagiSebelum"))}
                  </span>
                  <span className="lp-pc-route">
                    {r.checkpoints.map((c) => (
                      <i key={c.id} className={c.scanned ? "is-scanned" : ""} title={c.name}>
                        {c.code}
                      </i>
                    ))}
                    <b>{r.scannedCount}/{r.totalCount}</b>
                  </span>
                  {r.note ? <span className="lp-pc-note">“{r.note}”</span> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
