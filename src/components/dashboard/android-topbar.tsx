import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { MENU_HOME_PATH } from "@/lib/platform";

/**
 * Bar judul standar sub-halaman APK: tombol kembali, judul, subjudul, dan
 * slot aksi di kanan. Gaya ada di src/topbar.css (jarak aman status bar,
 * menempel di atas saat digulir).
 */
export function AndroidTopBar({
  title,
  subtitle,
  actions,
  onBack,
  backLabel = "Kembali",
}: {
  title: string;
  /** Teks biasa, atau markup kecil seperti titik status pada halaman Chat. */
  subtitle?: ReactNode;
  actions?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
}) {
  const navigate = useNavigate();
  return (
    <header className="lp-topbar">
      <button
        type="button"
        className="lp-topbar-back"
        aria-label={backLabel}
        onClick={onBack ?? (() => navigate(MENU_HOME_PATH))}
      >
        <ArrowLeft aria-hidden="true" />
      </button>
      <div className="lp-topbar-titlewrap">
        <h1 className="lp-topbar-title">{title}</h1>
        {subtitle ? <p className="lp-topbar-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="lp-topbar-actions">{actions}</div> : null}
    </header>
  );
}
