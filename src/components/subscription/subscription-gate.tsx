import { Link } from "react-router-dom";
import { AlertTriangle, Lock, LogOut, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useBahasa } from "@/lib/bahasa";
import {
  BILLING_ROLES,
  SUBSCRIPTION_PATH,
  type SubscriptionState,
} from "@/lib/subscription";

type Terjemah = ReturnType<typeof useBahasa>["t"];

/** Tanggal langganan mengikuti bahasa aktif (setara formatSubDate di lib/subscription). */
function tanggalSub(iso: string | null, locale: string): string {
  if (!iso) return "-";
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));
}

/** Versi terjemahan dari subscriptionBannerText (logika sama, teks dari kamus). */
function teksBanner(state: SubscriptionState, t: Terjemah, locale: string): string | null {
  if (!state.warning) return null;
  if (state.status === "expired") return t("keuangan.gate.bannerExpired");
  if (state.status === "grace") return t("keuangan.gate.bannerGrace", { tanggal: tanggalSub(state.graceEndsAt, locale) });
  const days = state.daysLeft ?? 0;
  const tanggal = tanggalSub(state.expiresAt, locale);
  if (state.status === "trial") {
    return days <= 0
      ? t("keuangan.gate.bannerTrialHariIni", { tanggal })
      : t("keuangan.gate.bannerTrialHari", { n: days, tanggal });
  }
  return days <= 0
    ? t("keuangan.gate.bannerHariIni", { tanggal })
    : t("keuangan.gate.bannerHari", { n: days, tanggal });
}

/** Banner peringatan di atas konten: trial/langganan hampir habis atau masa tenggang. */
export function SubscriptionBanner() {
  const { user, subscription } = useAuth();
  const { t, locale } = useBahasa();
  if (!user || !subscription || subscription.locked) return null;
  const text = teksBanner(subscription, t, locale);
  if (!text) return null;
  const canBill = BILLING_ROLES.includes(user.role);
  return (
    <div className={`lp-sub-banner ${subscription.status === "grace" ? "is-danger" : ""}`} role="status">
      <AlertTriangle aria-hidden="true" />
      <span>
        {text}
        {subscription.hasPendingInvoice ? ` ${t("keuangan.gate.sedangDiverifikasi")}` : ""}
        {!canBill ? ` ${t("keuangan.gate.hubungiOwner")}` : ""}
      </span>
      {canBill ? (
        <Link to={SUBSCRIPTION_PATH} className="lp-sub-banner-btn">
          {t("keuangan.gate.perpanjang")}
        </Link>
      ) : null}
    </div>
  );
}

/** Layar kunci penuh saat langganan berakhir dan masa tenggang sudah lewat. */
export function SubscriptionLockScreen() {
  const { user, subscription, logout, refreshProfile } = useAuth();
  const { t, locale } = useBahasa();
  if (!user || !subscription) return null;
  const canBill = BILLING_ROLES.includes(user.role);
  return (
    <div className="lp-sub-lock" role="alertdialog" aria-labelledby="lp-sub-lock-title">
      <div className="lp-sub-lock-card">
        <span className="lp-sub-lock-icon" aria-hidden="true">
          <Lock />
        </span>
        <h1 id="lp-sub-lock-title">{t("keuangan.gate.berakhir")}</h1>
        <p>
          {t("keuangan.gate.kunci1")} <strong>{tanggalSub(subscription.expiresAt, locale)}</strong>{" "}
          {t("keuangan.gate.kunci2")}
        </p>
        {subscription.hasPendingInvoice ? (
          <p className="lp-sub-lock-pending">
            {t("keuangan.gate.buktiDikirim")}
          </p>
        ) : null}
        {canBill ? (
          <Link to={SUBSCRIPTION_PATH} className="lp-sub-lock-primary">
            {t("keuangan.gate.upgrade")}
          </Link>
        ) : (
          <p className="lp-sub-lock-note">
            {t("keuangan.gate.catatanNonBilling")}
          </p>
        )}
        <div className="lp-sub-lock-actions">
          <button type="button" onClick={() => void refreshProfile().catch(() => undefined)}>
            <RefreshCw aria-hidden="true" /> {t("keuangan.gate.cekUlang")}
          </button>
          <button type="button" onClick={() => void logout()}>
            <LogOut aria-hidden="true" /> {t("keuangan.gate.keluar")}
          </button>
        </div>
      </div>
    </div>
  );
}
