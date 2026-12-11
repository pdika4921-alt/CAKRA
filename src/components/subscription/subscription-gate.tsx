import { Link } from "react-router-dom";
import { AlertTriangle, Lock, LogOut, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  BILLING_ROLES,
  SUBSCRIPTION_PATH,
  formatSubDate,
  subscriptionBannerText,
} from "@/lib/subscription";

/** Banner peringatan di atas konten: trial/langganan hampir habis atau masa tenggang. */
export function SubscriptionBanner() {
  const { user, subscription } = useAuth();
  if (!user || !subscription || subscription.locked) return null;
  const text = subscriptionBannerText(subscription);
  if (!text) return null;
  const canBill = BILLING_ROLES.includes(user.role);
  return (
    <div className={`lp-sub-banner ${subscription.status === "grace" ? "is-danger" : ""}`} role="status">
      <AlertTriangle aria-hidden="true" />
      <span>
        {text}
        {subscription.hasPendingInvoice ? " Pembayaran sedang diverifikasi." : ""}
        {!canBill ? " Hubungi Owner/Admin perusahaan Anda." : ""}
      </span>
      {canBill ? (
        <Link to={SUBSCRIPTION_PATH} className="lp-sub-banner-btn">
          Perpanjang
        </Link>
      ) : null}
    </div>
  );
}

/** Layar kunci penuh saat langganan berakhir dan masa tenggang sudah lewat. */
export function SubscriptionLockScreen() {
  const { user, subscription, logout, refreshProfile } = useAuth();
  if (!user || !subscription) return null;
  const canBill = BILLING_ROLES.includes(user.role);
  return (
    <div className="lp-sub-lock" role="alertdialog" aria-labelledby="lp-sub-lock-title">
      <div className="lp-sub-lock-card">
        <span className="lp-sub-lock-icon" aria-hidden="true">
          <Lock />
        </span>
        <h1 id="lp-sub-lock-title">Langganan Berakhir</h1>
        <p>
          Masa langganan perusahaan Anda berakhir pada <strong>{formatSubDate(subscription.expiresAt)}</strong> dan
          masa tenggang sudah lewat. Semua fitur (absensi, patroli, laporan, chat) dikunci sementara.
        </p>
        {subscription.hasPendingInvoice ? (
          <p className="lp-sub-lock-pending">
            Bukti pembayaran sudah dikirim dan sedang diverifikasi. Aplikasi terbuka otomatis setelah disetujui.
          </p>
        ) : null}
        {canBill ? (
          <Link to={SUBSCRIPTION_PATH} className="lp-sub-lock-primary">
            Upgrade / Perpanjang Langganan
          </Link>
        ) : (
          <p className="lp-sub-lock-note">
            Menu Langganan tidak lagi ada di beranda aplikasi. Untuk memperpanjang,
            hubungi CS, Owner/Admin perusahaan Anda, atau Super Admin.
          </p>
        )}
        <div className="lp-sub-lock-actions">
          <button type="button" onClick={() => void refreshProfile().catch(() => undefined)}>
            <RefreshCw aria-hidden="true" /> Cek ulang status
          </button>
          <button type="button" onClick={() => void logout()}>
            <LogOut aria-hidden="true" /> Keluar
          </button>
        </div>
      </div>
    </div>
  );
}
