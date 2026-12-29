import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CincinMuat, ProgressRing } from "@/components/ui/progress-ring";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import L from "leaflet";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BatteryLow,
  BatteryMedium,
  Camera,
  Clock,
  Flame,
  LogIn,
  LogOut,
  MapPin,
  MapPinOff,
  MessageCircle,
  MessageSquare,
  Phone,
  RefreshCw,
  Route,
  ScanLine,
  Search,
  Send,
  ShieldAlert,
  Siren,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { mediaUrl } from "@/lib/api-base";
import { SaringPtSite, useSaringPtSite } from "@/components/saring-pt-site";
import { useAuth } from "@/lib/auth-context";
import { getCurrentDeviceLocation } from "@/lib/device-location";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { localeAktif, t as tr, useBahasa, type KunciTeks } from "@/lib/bahasa";
import "@/team-activity.css";

type MemberStatus = "online" | "away" | "offline";

interface TeamMember {
  id: number;
  name: string;
  role: string;
  site: string;
  status: MemberStatus;
  on_duty: boolean;
  last_seen: string | null;
  last_activity: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  battery_level: number | null;
  distance_m: number | null;
}

interface TeamResponse {
  members: TeamMember[];
  viewerLocated: boolean;
}

interface MemberAlert {
  code: "battery" | "outside" | "idle" | "no_scan";
  label: string;
  level: "warn" | "danger";
}

interface MemberInsight {
  siteId: number | null;
  phone: string | null;
  onDuty: boolean;
  checkInAt: string | null;
  lastActionAt: string | null;
  idleMinutes: number | null;
  distanceToSiteM: number | null;
  outsideArea: boolean;
  alerts: MemberAlert[];
  round: { id: number; label: string; scanned: number; total: number; windowEnd: string | null; mine: boolean } | null;
  weekScore: { done: number; late: number; missed: number; total: number; pct: number } | null;
}

interface ActiveRound {
  id: number;
  siteId: number;
  siteName: string;
  label: string;
  kind: string;
  scanned: number;
  total: number;
  windowEnd: string | null;
  participants: number;
}

interface InsightsResponse {
  members: Record<string, MemberInsight>;
  rounds: ActiveRound[];
  champion: { userId: number; name: string; pct: number; done: number; total: number } | null;
  roundsEnabled: boolean;
}

interface TimelineItem {
  at: string;
  type: "check_in" | "check_out" | "patrol" | "incident" | "sos";
  title: string;
  detail: string | null;
  photo: string | null;
  photos?: string[];
  tone: "ok" | "warn" | "danger" | "info";
}

interface TimelineResponse {
  user: { id: number; name: string };
  day: string;
  summary: { scans: number; uniquePos: number; incidents: number; sos: number };
  items: TimelineItem[];
}

interface HeatmapResponse {
  sites: Array<{ id: number; name: string }>;
  site: { id: number; name: string; lat: number | null; lng: number | null; radius: number | null } | null;
  days: number;
  checkpoints: Array<{
    id: number;
    code: string;
    name: string;
    lat: number | null;
    lng: number | null;
    scans: number;
    last_scan: string | null;
  }>;
  points: Array<[number, number]>;
}

type FilterKey = "all" | "duty" | "offline" | "attention" | "outside";

/** label berisi kunci kamus, atau teks apa adanya bila tidak perlu diterjemahkan ("Offline"). */
const FILTERS: Array<{ key: FilterKey; label: KunciTeks | null; teks?: string }> = [
  { key: "all", label: "peta.semua" },
  { key: "duty", label: "peta.bertugas" },
  { key: "offline", label: null, teks: "Offline" },
  { key: "attention", label: "peta.perluPerhatian" },
  { key: "outside", label: "peta.diLuarArea" },
];

function statusLabel(status: MemberStatus): string {
  if (status === "away") return tr("peta.tidakAktif");
  return status === "online" ? "Online" : "Offline";
}

const CONTROL_ROLES = ["super_admin", "owner", "company_admin", "supervisor"];

const ALERT_ICON: Record<MemberAlert["code"], typeof BatteryLow> = {
  battery: BatteryLow,
  outside: MapPinOff,
  idle: Clock,
  no_scan: Siren,
};

function formatDistance(meters: number | null): string | null {
  if (meters == null) return null;
  if (meters < 1000) return `${meters} m`;
  const km = (meters / 1000).toFixed(meters < 10_000 ? 1 : 0);
  return `${localeAktif() === "id-ID" ? km.replace(".", ",") : km} km`;
}

function formatAgo(iso: string | null, now: number): string {
  if (!iso) return tr("peta.belumAdaLokasi");
  const diffMin = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return tr("peta.baruSaja");
  if (diffMin < 60) return tr("peta.menitLalu", { menit: diffMin });
  const hours = Math.round(diffMin / 60);
  if (hours < 24) return tr("peta.jamLalu", { jam: hours });
  return tr("peta.hariLalu", { hari: Math.round(hours / 24) });
}

function formatClock(iso: string | null): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleTimeString(localeAktif(), { hour: "2-digit", minute: "2-digit" });
}

function whatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("8")) return `62${digits}`;
  return digits;
}

function photoSrc(url: string): string {
  return /^(https?:|data:|blob:)/.test(url) ? url : mediaUrl(url);
}

/** Angka yang bergerak halus ke nilai baru. */
function useAnimatedNumber(value: number, duration = 650): number {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    const from = fromRef.current;
    if (from === value) return;
    const start = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(from + (value - from) * eased));
      if (p < 1) frame = requestAnimationFrame(step);
      else fromRef.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      fromRef.current = value;
    };
  }, [value, duration]);
  return display;
}

function StatCard({
  icon,
  label,
  value,
  hint,
  tone,
  pulse,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  hint: string;
  tone: "maroon" | "green" | "gold";
  pulse?: boolean;
}) {
  const shown = useAnimatedNumber(value);
  const [bump, setBump] = useState(false);
  const prev = useRef(value);
  useEffect(() => {
    if (prev.current !== value) {
      prev.current = value;
      setBump(true);
      const t = window.setTimeout(() => setBump(false), 700);
      return () => window.clearTimeout(t);
    }
  }, [value]);
  return (
    <div className={`lp-ta-stat is-${tone}${bump ? " is-bump" : ""}`}>
      <span className="lp-ta-stat-icon" aria-hidden="true">
        {icon}
        {pulse ? <span className="lp-ta-pulse" /> : null}
      </span>
      <span className="lp-ta-stat-value" aria-live="polite">
        {shown}
      </span>
      <span className="lp-ta-stat-label">{label}</span>
      <span className="lp-ta-stat-hint">{hint}</span>
    </div>
  );
}

export default function TeamMapPage() {
  const navigate = useNavigate();
  const { t } = useBahasa();
  const { user, can } = useAuth();
  // Saringan PT & site halaman ini (Super Admin: PT+site, Supervisor: site).
  const saring = useSaringPtSite();
  // "semua" = Semua PT (server hanya menghormatinya untuk akun lintas PT).
  const selectedCompanyId = saring.ptParam;
  const selectedSiteId = saring.site;
  const [view, setView] = useState<"members" | "heatmap">("members");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [timelineFor, setTimelineFor] = useState<TeamMember | null>(null);
  const [toast, setToast] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const canCommand = Boolean(user && CONTROL_ROLES.includes(user.role));
  const canChat = can("chat.use");

  const locate = () => {
    setLocationError(null);
    void getCurrentDeviceLocation()
      .then((loc) => setMyLocation({ lat: loc.lat, lng: loc.lng }))
      .catch((error) =>
        setLocationError(error instanceof Error ? error.message : t("peta.lokasiTidakTersedia")),
      );
  };

  useEffect(() => {
    locate();
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const scopeParams = () => {
    const params = new URLSearchParams();
    if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
    if (selectedSiteId) params.set("siteId", String(selectedSiteId));
    return params;
  };

  const teamQuery = useQuery({
    queryKey: ["team-active", selectedCompanyId, selectedSiteId, myLocation?.lat, myLocation?.lng],
    queryFn: () => {
      const params = scopeParams();
      if (myLocation) {
        params.set("lat", String(myLocation.lat));
        params.set("lng", String(myLocation.lng));
      }
      return apiFetch<TeamResponse>(`/api/team/active?${params.toString()}`);
    },
    refetchInterval: 30_000,
  });

  const insightsQuery = useQuery({
    queryKey: ["team-insights", selectedCompanyId, selectedSiteId],
    queryFn: () => apiFetch<InsightsResponse>(`/api/team/insights?${scopeParams().toString()}`),
    refetchInterval: 30_000,
    retry: 1,
  });

  const commandMutation = useMutation({
    mutationFn: (siteId: number) =>
      apiFetch<{ id: number; notified: number }>("/api/patrol-rounds/command", {
        method: "POST",
        body: JSON.stringify({ siteId }),
      }),
    onSuccess: (data) => {
      setToast({ tone: "ok", text: t("peta.perintahTerkirim", { jumlah: data.notified }) });
      void insightsQuery.refetch();
    },
    onError: (e) => setToast({ tone: "error", text: e instanceof Error ? e.message : t("peta.gagalKirimPerintah") }),
  });

  const members = teamQuery.data?.members ?? [];
  const insights = insightsQuery.data?.members ?? {};
  const insightOf = (id: number): MemberInsight | undefined => insights[String(id)];
  const needsAttention = (m: TeamMember) => (insightOf(m.id)?.alerts.length ?? 0) > 0;
  const isOutside = (m: TeamMember) => Boolean(insightOf(m.id)?.outsideArea);

  const counts: Record<FilterKey, number> = {
    all: members.length,
    duty: members.filter((m) => m.on_duty).length,
    offline: members.filter((m) => m.status === "offline").length,
    attention: members.filter(needsAttention).length,
    outside: members.filter(isOutside).length,
  };

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = members.filter((m) => {
      if (filter === "duty" && !m.on_duty) return false;
      if (filter === "offline" && m.status !== "offline") return false;
      if (filter === "attention" && !needsAttention(m)) return false;
      if (filter === "outside" && !isOutside(m)) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.role.toLowerCase().includes(q) || m.site.toLowerCase().includes(q);
    });
    // Yang perlu perhatian (bahaya dulu) tampil paling atas.
    const weight = (m: TeamMember) => {
      const alerts = insightOf(m.id)?.alerts ?? [];
      return alerts.some((a) => a.level === "danger") ? 0 : alerts.length ? 1 : 2;
    };
    return list.sort((a, b) => weight(a) - weight(b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, search, filter, insightsQuery.data]);

  const onlineCount = members.filter((m) => m.status === "online").length;
  const rounds = insightsQuery.data?.rounds ?? [];
  const champion = insightsQuery.data?.champion ?? null;
  const roundsDone = rounds.reduce((s, r) => s + r.scanned, 0);
  const roundsTotal = rounds.reduce((s, r) => s + r.total, 0);

  const sendCommand = (member: TeamMember, siteId: number) => {
    if (commandMutation.isPending) return;
    const ok = window.confirm(t("peta.konfirmasiPerintah", { site: member.site }));
    if (ok) commandMutation.mutate(siteId);
  };

  return (
    <div className={`lp-ta ${IS_ANDROID_BUILD ? "lp-team-shell" : "p-4"}`}>
      {IS_ANDROID_BUILD ? (
        <header className="lp-attendance-topbar lp-team-topbar">
          <button
            type="button"
            className="lp-attendance-back"
            aria-label={t("peta.kembali")}
            onClick={() => navigate(MENU_HOME_PATH)}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <h1 className="lp-attendance-title">{t("peta.aktivitasTim")}</h1>
        </header>
      ) : (
        <div className="lp-ta-webhead">
          <h1>{t("peta.aktivitasTim")}</h1>
          <p>{t("peta.aktivitasTimSub")}</p>
        </div>
      )}

      <div className="lp-ta-body">
        <SaringPtSite saring={saring} label={t("umum.saringPtSite")} onUbah={() => setTimelineFor(null)} />
        <section className="lp-ta-stats" aria-label={t("peta.ringkasanTim")}>
          <StatCard
            icon={<ShieldAlert />}
            label={t("peta.bertugas")}
            value={counts.duty}
            hint={t("peta.dariPetugas", { jumlah: members.length })}
            tone="maroon"
          />
          <StatCard
            icon={<Activity />}
            label="Online"
            value={onlineCount}
            hint={onlineCount ? t("peta.lokasi5Menit") : t("peta.belumAda")}
            tone="green"
            pulse={onlineCount > 0}
          />
          <StatCard
            icon={<Route />}
            label={t("peta.patroliBerjalan")}
            value={rounds.length}
            hint={rounds.length ? t("peta.posTerscan", { scan: roundsDone, total: roundsTotal }) : t("peta.tidakAdaRonde")}
            tone="gold"
            pulse={rounds.length > 0}
          />
        </section>

        {rounds.length ? (
          <section className="lp-ta-rounds" aria-label={t("peta.rondeBerjalan")}>
            {rounds.map((r) => {
              const pct = r.total ? Math.round((r.scanned / r.total) * 100) : 0;
              return (
                <div key={r.id} className="lp-ta-round">
                  <div className="lp-ta-round-head">
                    <span className="lp-ta-round-title">
                      {r.kind === "command" ? <Send aria-hidden="true" /> : <Route aria-hidden="true" />}
                      {r.label}
                    </span>
                    <strong>{t("peta.jumlahPos", { scan: r.scanned, total: r.total })}</strong>
                  </div>
                  <div className="lp-ta-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                    <span style={{ width: `${pct}%` }} />
                  </div>
                  <div className="lp-ta-round-meta">
                    {t("peta.rondeMeta", { site: r.siteName, jam: formatClock(r.windowEnd), jumlah: r.participants })}
                  </div>
                </div>
              );
            })}
          </section>
        ) : null}

        {champion ? (
          <section className="lp-ta-champion" aria-label={t("peta.petugasTeladanAria")}>
            <span className="lp-ta-champion-icon" aria-hidden="true">
              <Trophy />
            </span>
            <div className="min-w-0">
              <span className="lp-ta-champion-kicker">{t("peta.petugasTeladan")}</span>
              <strong className="lp-ta-champion-name">{champion.name}</strong>
              <span className="lp-ta-champion-meta">
                {t("peta.kepatuhanJuara", { pct: champion.pct, selesai: champion.done, total: champion.total })}
              </span>
            </div>
          </section>
        ) : null}

        <div className="lp-ta-tabs" role="tablist" aria-label={t("peta.tampilanAktivitas")}>
          <button
            type="button"
            role="tab"
            aria-selected={view === "members"}
            className={view === "members" ? "is-active" : ""}
            onClick={() => setView("members")}
          >
            <Users aria-hidden="true" /> {t("peta.anggota")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "heatmap"}
            className={view === "heatmap" ? "is-active" : ""}
            onClick={() => setView("heatmap")}
          >
            <Flame aria-hidden="true" /> {t("peta.heatmapPatroli")}
          </button>
        </div>

        {view === "heatmap" ? (
          <HeatmapPanel companyId={selectedCompanyId} siteId={selectedSiteId} />
        ) : (
          <section className="lp-ta-panel">
            <div className="lp-ta-searchrow">
              <label className="lp-ta-search">
                <Search aria-hidden="true" />
                <input
                  placeholder={t("peta.cariAnggota")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label={t("peta.cariAnggotaAria")}
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  locate();
                  void teamQuery.refetch();
                  void insightsQuery.refetch();
                }}
                className="lp-ta-iconbtn"
                aria-label={t("peta.perbaruiTim")}
              >
                {teamQuery.isFetching || insightsQuery.isFetching ? (
                  <ProgressRing ukuran={18} warna="currentColor" />
                ) : (
                  <RefreshCw aria-hidden="true" />
                )}
              </button>
            </div>

            <div className="lp-ta-chips" role="radiogroup" aria-label={t("peta.filterAnggota")}>
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  role="radio"
                  aria-checked={filter === f.key}
                  className={`lp-ta-chip${filter === f.key ? " is-active" : ""}${
                    f.key === "attention" && counts.attention ? " is-alert" : ""
                  }`}
                  onClick={() => setFilter(f.key)}
                >
                  {f.label ? t(f.label) : f.teks}
                  <span className="lp-ta-chip-count">{counts[f.key]}</span>
                </button>
              ))}
            </div>

            {locationError || (teamQuery.isSuccess && !teamQuery.data?.viewerLocated) ? (
              <p className="lp-ta-note" role="status">
                {t("peta.catatanGps")}
              </p>
            ) : null}
            {insightsQuery.isError ? (
              <p className="lp-ta-note" role="status">
                {t("peta.catatanInsight")}
              </p>
            ) : null}

            {teamQuery.isLoading ? (
              <p className="lp-ta-empty lp-muat-baris" role="status">
                <CincinMuat ukuran={20} />
                {t("peta.memuatAnggota")}
              </p>
            ) : teamQuery.isError ? (
              <p className="lp-ta-empty is-error" role="alert">
                {teamQuery.error instanceof Error ? teamQuery.error.message : t("peta.gagalMemuatTim")}
              </p>
            ) : filteredMembers.length === 0 ? (
              <p className="lp-ta-empty">
                {members.length
                  ? filter !== "all"
                    ? t("peta.kosongFilter")
                    : t("peta.kosongCari")
                  : t("peta.kosongSite")}
              </p>
            ) : (
              <ul className="lp-ta-list" aria-label={t("peta.daftarAnggota")}>
                {filteredMembers.map((member) => (
                  <MemberCard
                    key={member.id}
                    member={member}
                    insight={insightOf(member.id)}
                    now={now}
                    isChampion={champion?.userId === member.id}
                    canChat={canChat}
                    canCommand={canCommand}
                    commandPending={commandMutation.isPending}
                    onOpen={() => setTimelineFor(member)}
                    onChat={() => navigate("/dashboard/chat")}
                    onCommand={(siteId) => sendCommand(member, siteId)}
                  />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {toast ? (
        <div className={`lp-ta-toast is-${toast.tone}`} role="status">
          {toast.text}
        </div>
      ) : null}

      {timelineFor ? (
        <TimelineSheet member={timelineFor} companyId={selectedCompanyId} onClose={() => setTimelineFor(null)} />
      ) : null}
    </div>
  );
}

function MemberCard({
  member,
  insight,
  now,
  isChampion,
  canChat,
  canCommand,
  commandPending,
  onOpen,
  onChat,
  onCommand,
}: {
  member: TeamMember;
  insight: MemberInsight | undefined;
  now: number;
  isChampion: boolean;
  canChat: boolean;
  canCommand: boolean;
  commandPending: boolean;
  onOpen: () => void;
  onChat: () => void;
  onCommand: (siteId: number) => void;
}) {
  const { t } = useBahasa();
  const distance = formatDistance(member.distance_m);
  const alerts = insight?.alerts ?? [];
  const danger = alerts.some((a) => a.level === "danger");
  const phone = insight?.phone ?? null;
  const round = insight?.round ?? null;
  const score = insight?.weekScore ?? null;
  const roundPct = round && round.total ? Math.round((round.scanned / round.total) * 100) : 0;
  const siteId = insight?.siteId ?? null;

  return (
    <li className={`lp-ta-card is-${member.status}${danger ? " is-danger" : alerts.length ? " is-warn" : ""}`}>
      <button
        type="button"
        className="lp-ta-card-main"
        onClick={onOpen}
        aria-label={t("peta.lihatRiwayat", { nama: member.name })}
      >
        <span className={`lp-ta-avatar is-${member.status}`} aria-hidden="true">
          {member.name.trim().slice(0, 1).toUpperCase()}
          <span className="lp-ta-avatar-dot" />
          {isChampion ? (
            <span className="lp-ta-avatar-crown">
              <Trophy />
            </span>
          ) : null}
        </span>
        <span className="lp-ta-card-info">
          <span className="lp-ta-card-name">{member.name}</span>
          <span className="lp-ta-card-sub">
            {member.role} · {member.site}
          </span>
          <span className="lp-ta-card-status">
            <b className={`is-${member.status}`}>{statusLabel(member.status)}</b>
            {" · "}
            {member.on_duty ? t("peta.bertugas") : t("peta.belumSelesaiAbsen")}
            {" · "}
            {formatAgo(member.last_seen, now)}
          </span>
        </span>
        <span className="lp-ta-card-side">
          {distance ? (
            <span className="lp-ta-distance" aria-label={t("peta.jarakDariAnda", { jarak: distance })}>
              <MapPin aria-hidden="true" />
              {distance}
            </span>
          ) : (
            <span className="lp-ta-muted">–</span>
          )}
          {member.battery_level != null ? (
            <span
              className={`lp-ta-battery${member.battery_level < 20 ? " is-low" : ""}`}
              aria-label={t("peta.bateraiPersen", { persen: member.battery_level })}
            >
              {member.battery_level < 20 ? <BatteryLow aria-hidden="true" /> : <BatteryMedium aria-hidden="true" />}
              {member.battery_level}%
            </span>
          ) : null}
        </span>
      </button>

      {alerts.length ? (
        <div className="lp-ta-alerts" aria-label={t("peta.peringatan")}>
          {alerts.map((a) => {
            const Icon = ALERT_ICON[a.code] ?? AlertTriangle;
            return (
              <span key={a.code} className={`lp-ta-alert is-${a.level}`}>
                <Icon aria-hidden="true" />
                {a.label}
              </span>
            );
          })}
        </div>
      ) : null}

      {round || score ? (
        <div className="lp-ta-metrics">
          {round ? (
            <div className="lp-ta-metric">
              <span className="lp-ta-metric-label">
                <Route aria-hidden="true" /> {round.label}
              </span>
              <div
                className="lp-ta-bar is-gold"
                role="progressbar"
                aria-label={t("peta.progresRonde")}
                aria-valuenow={roundPct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: `${roundPct}%` }} />
              </div>
              <span className="lp-ta-metric-value">
                {t("peta.jumlahPos", { scan: round.scanned, total: round.total })}
              </span>
            </div>
          ) : null}
          {score ? (
            <div className="lp-ta-metric">
              <span className="lp-ta-metric-label">
                <Trophy aria-hidden="true" /> {t("peta.kepatuhan7Hari")}
              </span>
              <div
                className={`lp-ta-bar ${score.pct >= 85 ? "is-green" : score.pct >= 60 ? "is-gold" : "is-red"}`}
                role="progressbar"
                aria-label={t("peta.skorKepatuhan7Hari")}
                aria-valuenow={score.pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: `${score.pct}%` }} />
              </div>
              <span className="lp-ta-metric-value">{score.pct}%</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {canChat || phone || (canCommand && siteId && member.on_duty) ? (
        <div className="lp-ta-actions">
          {canChat ? (
            <button type="button" onClick={onChat}>
              <MessageSquare aria-hidden="true" /> Chat
            </button>
          ) : null}
          {phone ? (
            <>
              <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>
                <Phone aria-hidden="true" /> {t("peta.telepon")}
              </a>
              <a href={`https://wa.me/${whatsappNumber(phone)}`} target="_blank" rel="noreferrer">
                <MessageCircle aria-hidden="true" /> WhatsApp
              </a>
            </>
          ) : null}
          {canCommand && siteId && member.on_duty ? (
            <button type="button" className="is-primary" disabled={commandPending} onClick={() => onCommand(siteId)}>
              <Send aria-hidden="true" /> {t("peta.perintahPatroli")}
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

const TIMELINE_ICON: Record<TimelineItem["type"], typeof LogIn> = {
  check_in: LogIn,
  check_out: LogOut,
  patrol: ScanLine,
  incident: AlertTriangle,
  sos: Siren,
};

function TimelineSheet({
  member,
  companyId,
  onClose,
}: {
  member: TeamMember;
  companyId: number | string | null;
  onClose: () => void;
}) {
  const { t } = useBahasa();
  const [photo, setPhoto] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["team-timeline", member.id, companyId],
    queryFn: () =>
      apiFetch<TimelineResponse>(`/api/team/${member.id}/timeline${companyId ? `?companyId=${companyId}` : ""}`),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (photo) setPhoto(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, photo]);

  const data = query.data;
  return (
    <div className="lp-ta-sheet-backdrop" onClick={onClose}>
      <div
        className="lp-ta-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t("peta.riwayatHariIniAria", { nama: member.name })}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lp-ta-sheet-grip" aria-hidden="true" />
        <header className="lp-ta-sheet-head">
          <div className="min-w-0">
            <span className="lp-ta-sheet-kicker">{t("peta.riwayatHariIni")}</span>
            <h2>{member.name}</h2>
            <span className="lp-ta-sheet-sub">
              {member.role} · {member.site}
            </span>
          </div>
          <button type="button" className="lp-ta-iconbtn" onClick={onClose} aria-label={t("peta.tutup")}>
            <X aria-hidden="true" />
          </button>
        </header>

        {data ? (
          <div className="lp-ta-sheet-summary">
            <span>
              <b>{data.summary.scans}</b> {t("peta.scan")}
            </span>
            <span>
              <b>{data.summary.uniquePos}</b> {t("peta.pos")}
            </span>
            <span>
              <b>{data.summary.incidents}</b> {t("peta.insiden")}
            </span>
            <span className={data.summary.sos ? "is-danger" : ""}>
              <b>{data.summary.sos}</b> SOS
            </span>
          </div>
        ) : null}

        <div className="lp-ta-sheet-body">
          {query.isLoading ? (
            <p className="lp-ta-empty"><CincinMuat />{t("peta.memuatRiwayat")}</p>
          ) : query.isError ? (
            <p className="lp-ta-empty is-error" role="alert">
              {query.error instanceof Error ? query.error.message : t("peta.gagalMemuatRiwayat")}
            </p>
          ) : !data?.items.length ? (
            <p className="lp-ta-empty">{t("peta.belumAdaAktivitas")}</p>
          ) : (
            <ol className="lp-ta-timeline">
              {data.items.map((item, idx) => {
                const Icon = TIMELINE_ICON[item.type];
                return (
                  <li key={`${item.at}-${idx}`} className={`is-${item.tone}`}>
                    <span className="lp-ta-tl-time">{formatClock(item.at)}</span>
                    <span className="lp-ta-tl-dot" aria-hidden="true">
                      <Icon />
                    </span>
                    <div className="lp-ta-tl-content">
                      <strong>{item.title}</strong>
                      {item.detail ? <span>{item.detail}</span> : null}
                      {item.photos && item.photos.length > 1 ? (
                        <div className="lp-ta-tl-photos">
                          {item.photos.map((url, i) => (
                            <button
                              key={url}
                              type="button"
                              className="lp-ta-tl-photo"
                              onClick={() => setPhoto(photoSrc(url))}
                              aria-label={t("peta.lihatFotoBukti", { judul: `${item.title} (${i + 1})` })}
                            >
                              <img src={photoSrc(url)} alt="" loading="lazy" />
                            </button>
                          ))}
                        </div>
                      ) : item.photo ? (
                        <button
                          type="button"
                          className="lp-ta-tl-photo"
                          onClick={() => setPhoto(photoSrc(item.photo!))}
                          aria-label={t("peta.lihatFotoBukti", { judul: item.title })}
                        >
                          <img src={photoSrc(item.photo)} alt="" loading="lazy" />
                          <span>
                            <Camera aria-hidden="true" /> {t("peta.bukti")}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>

      {photo ? (
        <div
          className="lp-ta-photo-view"
          role="dialog"
          aria-label={t("peta.fotoBukti")}
          onClick={(e) => {
            e.stopPropagation();
            setPhoto(null);
          }}
        >
          <img src={photo} alt={t("peta.fotoBukti")} />
          <button type="button" className="lp-ta-iconbtn" aria-label={t("peta.tutupFoto")}>
            <X aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

const HEAT_COLORS = ["#b91c1c", "#ea580c", "#ca8a04", "#16a34a"];

function heatColor(ratio: number): string {
  // 0 = jarang (merah) → 1 = sering (hijau).
  if (ratio <= 0) return HEAT_COLORS[0];
  if (ratio < 0.34) return HEAT_COLORS[1];
  if (ratio < 0.67) return HEAT_COLORS[2];
  return HEAT_COLORS[3];
}

function HeatmapPanel({ companyId, siteId }: { companyId: number | string | null; siteId: number | null }) {
  const { t, bahasa } = useBahasa();
  const [days, setDays] = useState(7);
  const [chosenSite, setChosenSite] = useState<number | null>(siteId);
  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => setChosenSite(siteId), [siteId]);

  const query = useQuery({
    queryKey: ["team-heatmap", companyId, chosenSite, days],
    queryFn: () => {
      const params = new URLSearchParams({ days: String(days) });
      if (companyId) params.set("companyId", String(companyId));
      if (chosenSite) params.set("siteId", String(chosenSite));
      return apiFetch<HeatmapResponse>(`/api/team/heatmap?${params.toString()}`);
    },
    retry: 1,
  });
  const data = query.data;
  const maxScans = Math.max(1, ...(data?.checkpoints.map((c) => c.scans) ?? [0]));
  const rarest = [...(data?.checkpoints ?? [])].sort((a, b) => a.scans - b.scans).slice(0, 3);

  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;
    const map = L.map(mapEl.current, { zoomControl: true, attributionControl: true, preferCanvas: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 19,
    }).addTo(map);
    map.setView([-6.2, 106.8], 15);
    mapRef.current = map;
    layerRef.current = L.layerGroup().addTo(map);
    const t = window.setTimeout(() => map.invalidateSize(), 150);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer || !data) return;
    layer.clearLayers();
    const bounds: L.LatLngExpression[] = [];
    const site = data.site;
    if (site?.lat != null && site?.lng != null) {
      bounds.push([site.lat, site.lng]);
      if (site.radius) {
        L.circle([site.lat, site.lng], {
          radius: site.radius,
          color: "#7b0d0d",
          weight: 1.5,
          dashArray: "6 6",
          fillOpacity: 0.04,
        }).addTo(layer);
      }
    }
    for (const [lat, lng] of data.points) {
      L.circleMarker([lat, lng], {
        radius: 9,
        stroke: false,
        fillColor: "#f97316",
        fillOpacity: 0.16,
        interactive: false,
      }).addTo(layer);
      bounds.push([lat, lng]);
    }
    for (const cp of data.checkpoints) {
      if (cp.lat == null || cp.lng == null) continue;
      const ratio = cp.scans / maxScans;
      L.circleMarker([cp.lat, cp.lng], {
        radius: 9 + Math.round(ratio * 9),
        color: "#ffffff",
        weight: 2,
        fillColor: heatColor(cp.scans ? ratio : 0),
        fillOpacity: 0.9,
      })
        .bindTooltip(`${cp.code} · ${cp.name}<br/>${t("peta.scanDalamHari", { jumlah: cp.scans, hari: data.days })}`, { direction: "top" })
        .addTo(layer);
      bounds.push([cp.lat, cp.lng]);
    }
    if (bounds.length) map.fitBounds(L.latLngBounds(bounds).pad(0.25), { maxZoom: 18 });
    window.setTimeout(() => map.invalidateSize(), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, maxScans, bahasa]);

  return (
    <section className="lp-ta-panel lp-ta-heat">
      <div className="lp-ta-heat-head">
        <div>
          <strong>{t("peta.heatmapJalur")}</strong>
          <span>{t("peta.heatmapKeterangan")}</span>
        </div>
        <div className="lp-ta-chips" role="radiogroup" aria-label={t("peta.rentangHari")}>
          {[7, 30].map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={days === d}
              className={`lp-ta-chip${days === d ? " is-active" : ""}`}
              onClick={() => setDays(d)}
            >
              {t("peta.nHari", { hari: d })}
            </button>
          ))}
        </div>
      </div>

      {data && data.sites.length > 1 ? (
        <div className="lp-ta-chips" role="radiogroup" aria-label={t("peta.pilihSite")}>
          {data.sites.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={data.site?.id === s.id}
              className={`lp-ta-chip${data.site?.id === s.id ? " is-active" : ""}`}
              onClick={() => setChosenSite(s.id)}
            >
              {s.name}
            </button>
          ))}
        </div>
      ) : null}

      <div className="lp-ta-heat-map" ref={mapEl} aria-label={t("peta.petaHeatmap")} />

      <div className="lp-ta-heat-legend" aria-hidden="true">
        <span>{t("peta.jarang")}</span>
        {HEAT_COLORS.map((c) => (
          <i key={c} style={{ background: c }} />
        ))}
        <span>{t("peta.sering")}</span>
      </div>

      {query.isError ? (
        <p className="lp-ta-empty is-error" role="alert">
          {t("peta.heatmapBelumTersedia")}
        </p>
      ) : query.isLoading ? (
        <p className="lp-ta-empty"><CincinMuat />{t("peta.memuatHeatmap")}</p>
      ) : !data?.checkpoints.length ? (
        <p className="lp-ta-empty">{t("peta.belumAdaCheckpoint")}</p>
      ) : (
        <div className="lp-ta-rare">
          <strong>{t("peta.posJarang")}</strong>
          <ul>
            {rarest.map((cp) => (
              <li key={cp.id}>
                <span
                  className="lp-ta-rare-dot"
                  style={{ background: heatColor(cp.scans ? cp.scans / maxScans : 0) }}
                />
                <span className="lp-ta-rare-name">
                  {cp.code} · {cp.name}
                </span>
                <span className="lp-ta-rare-count">
                  {cp.scans}×{" "}
                  {cp.last_scan
                    ? t("peta.terakhir", {
                        tanggal: new Date(cp.last_scan).toLocaleDateString(localeAktif(), { day: "numeric", month: "short" }),
                      })
                    : t("peta.belumPernah")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
