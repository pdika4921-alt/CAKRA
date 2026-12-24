import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { BellRing, ChevronRight, Footprints, X } from "lucide-react";
import {
  currentRound,
  hhmm,
  markNotificationsRead,
  roundTitle,
  showNowNotification,
  syncPatrolNotifications,
  useAppNotifications,
  useMyPatrolRounds,
  usePatrolNotificationTap,
  type AppNotification,
} from "@/lib/patrol-rounds";
import { IS_NATIVE_APP } from "@/lib/platform";
import { useBahasa } from "@/lib/bahasa";

/** Bunyi pendek 3x + getar saat ronde dimulai / ada perintah patroli. */
function playPatrolChime() {
  try {
    const Ctor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) {
      const ctx = new Ctor();
      [0, 0.35, 0.7].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.value = 1180;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.5, ctx.currentTime + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + offset + 0.25);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.27);
      });
      window.setTimeout(() => void ctx.close(), 1500);
    }
  } catch {
    // audio tidak tersedia
  }
  if (typeof navigator.vibrate === "function") navigator.vibrate([250, 120, 250, 120, 250]);
}

const ESCALATION_KINDS = new Set(["patrol_escalation", "patrol_reminder", "patrol_command"]);
/** Atensi dari Danru/Admin/Pemantau: tampil sebagai live pill + bunyi + notifikasi Android. */
const ATENSI_KIND = "chat_attention";
const TAMPIL_KINDS = new Set([...ESCALATION_KINDS, ATENSI_KIND]);
/** Batas umur notifikasi lama yang masih ditampilkan saat aplikasi baru dibuka. */
const umurMaksMenit = (kind: string) => (kind === ATENSI_KIND ? 12 * 60 : 30);

/**
 * Dipasang sekali di layout dashboard:
 *  - Petugas: banner "Waktunya Patroli" + bunyi, dan jadwal notifikasi Android.
 *  - Danru/Owner/Super Admin: kartu notifikasi pengingat & eskalasi ronde.
 */
export function PatrolRoundCenter() {
  const navigate = useNavigate();
  const { t } = useBahasa();
  const location = useLocation();
  const qc = useQueryClient();
  const roundsQuery = useMyPatrolRounds();
  const notificationsQuery = useAppNotifications();
  const [now, setNow] = useState(() => Date.now());
  const [collapsedId, setCollapsedId] = useState<number | null>(null);
  const chimedRef = useRef<Set<number>>(new Set());
  const seenNotifRef = useRef<Set<number> | null>(null);
  const [toasts, setToasts] = useState<AppNotification[]>([]);
  // Live pill yang sedang dibuka (diketuk) untuk menampilkan isi lengkap.
  const [pillTerbuka, setPillTerbuka] = useState<number | null>(null);

  usePatrolNotificationTap((to) => navigate(to));

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Jadwalkan ulang notifikasi Android tiap data ronde berubah.
  const rounds = roundsQuery.data?.rounds;
  useEffect(() => {
    if (!IS_NATIVE_APP || !roundsQuery.isSuccess) return;
    void syncPatrolNotifications(rounds ?? []);
  }, [rounds, roundsQuery.isSuccess]);

  const active = currentRound(rounds ?? [], now);
  useEffect(() => {
    if (!active || chimedRef.current.has(active.id)) return;
    chimedRef.current.add(active.id);
    playPatrolChime();
  }, [active]);

  // Notifikasi baru → kartu di layar (+ notifikasi Android bila aplikasi di latar).
  const notifications = notificationsQuery.data?.notifications;
  useEffect(() => {
    if (!notifications) return;
    if (!seenNotifRef.current) {
      // Muat awal: hanya tampilkan yang belum dibaca dan masih baru (≤ 30 menit).
      seenNotifRef.current = new Set(notifications.map((n) => n.id));
      const fresh = notifications.filter(
        (n) =>
          !n.read && TAMPIL_KINDS.has(n.kind) && Date.now() - Date.parse(n.createdAt) < umurMaksMenit(n.kind) * 60_000,
      );
      setToasts(fresh.slice(0, 3));
      // Atensi yang belum dibaca saat aplikasi dibuka tetap dibunyikan sekali.
      if (fresh.some((n) => n.kind === ATENSI_KIND)) playPatrolChime();
      return;
    }
    const incoming = notifications.filter((n) => !seenNotifRef.current!.has(n.id));
    incoming.forEach((n) => seenNotifRef.current!.add(n.id));
    const relevant = incoming.filter((n) => !n.read && TAMPIL_KINDS.has(n.kind));
    if (!relevant.length) return;
    setToasts((prev) => [...relevant, ...prev].slice(0, 3));
    if (relevant.some((n) => n.kind === "patrol_command" || n.kind === "patrol_escalation" || n.kind === ATENSI_KIND)) {
      playPatrolChime();
    }
    if (IS_NATIVE_APP) {
      relevant.forEach((n) => {
        // Atensi SELALU masuk ke bilah notifikasi Android (berbunyi lewat
        // kanal notifikasi), juga saat aplikasi sedang dibuka; notifikasi
        // patroli lain hanya bila aplikasi di latar.
        if (n.kind === ATENSI_KIND || document.visibilityState !== "visible") {
          void showNowNotification(n.id, n.title, n.body, n.link);
        }
      });
    }
  }, [notifications]);

  const closeToast = (n: AppNotification, open: boolean) => {
    setToasts((prev) => prev.filter((item) => item.id !== n.id));
    void markNotificationsRead([n.id]).then(() => qc.invalidateQueries({ queryKey: ["app-notifications"] }));
    if (open && n.link) navigate(n.link);
  };

  const onPatrolPage = location.pathname.startsWith("/dashboard/patrols");
  const showRound = active && !onPatrolPage;
  if (!showRound && !toasts.length) return null;

  return (
    <div className="lp-round-center" aria-live="assertive">
      {showRound && active ? (
        collapsedId === active.id ? (
          <button type="button" className="lp-round-chip lp-live-pill-masuk" onClick={() => navigate("/dashboard/patrols")}>
            <span className="lp-live-dot" aria-hidden="true" />
            <Footprints aria-hidden="true" />
            {t("patroli.rondeChip", { judul: roundTitle(active), jam: hhmm(active.windowEnd) })}
          </button>
        ) : (
          <section className="lp-round-alert lp-live-pill-masuk" role="alert">
            <span className="lp-round-alert-icon" aria-hidden="true">
              <Footprints />
            </span>
            <div className="lp-round-alert-copy">
              <small>{active.kind === "command"
                  ? t("patroli.perintahDari", { nama: active.createdByName || t("patroli.atasan") })
                  : t("patroli.waktunyaPatroli")}</small>
              <strong>{roundTitle(active)}</strong>
              <span>
                {t("patroli.selesaiSebelum", {
                  jam: hhmm(active.windowEnd),
                  scan: active.scannedCount,
                  total: active.totalCount,
                })}
              </span>
              <span className="lp-round-alert-route">
                {active.checkpoints.map((c) => (c.scanned ? `✓${c.code}` : c.code)).join(" → ")}
              </span>
            </div>
            <div className="lp-round-alert-actions">
              <button type="button" className="lp-round-go" onClick={() => navigate("/dashboard/patrols")}>
                {t("patroli.mulai")} <ChevronRight aria-hidden="true" />
              </button>
              <button type="button" className="lp-round-later" onClick={() => setCollapsedId(active.id)}>
                {t("patroli.nanti")}
              </button>
            </div>
          </section>
        )
      ) : null}

      {/* Notifikasi = "live pill": kapsul yang mekar dari bulatan kecil.
          Ketuk kapsul untuk membuka isi lengkap & tombol aksinya. */}
      {toasts.map((n) => {
        const terbuka = pillTerbuka === n.id;
        return (
          <section
            key={n.id}
            className={`lp-live-pill lp-live-pill-masuk ${
              n.kind === "patrol_escalation" || (n.kind === ATENSI_KIND && /PENTING/i.test(n.title)) ? "is-danger" : ""
            } ${
              terbuka ? "is-terbuka" : ""
            }`}
            role="status"
          >
            <button
              type="button"
              className="lp-live-pill-isi"
              aria-expanded={terbuka}
              data-tanpa-morph
              onClick={() => setPillTerbuka(terbuka ? null : n.id)}
            >
              <span className="lp-live-pill-ikon" aria-hidden="true">
                <BellRing />
                <span className="lp-live-dot" />
              </span>
              <span className="lp-live-pill-teks">
                <strong>{n.title}</strong>
                <span>{n.body}</span>
              </span>
            </button>
            {terbuka && n.link ? (
              <button type="button" className="lp-live-pill-aksi" onClick={() => closeToast(n, true)}>
                {t("patroli.lihatDetail")}
                <ChevronRight aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              className="lp-live-pill-tutup"
              aria-label={t("patroli.tutup")}
              onClick={() => closeToast(n, false)}
            >
              <X aria-hidden="true" />
            </button>
          </section>
        );
      })}
    </div>
  );
}
