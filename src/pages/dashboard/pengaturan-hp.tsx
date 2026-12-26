/**
 * Pengaturan HP — dibuka dari baris "Pengaturan HP" di Profil.
 *
 * Berisi Pemeriksaan Kesiapan HP (Modul 1.5) dan SOS tanpa buka aplikasi
 * (Modul 1.6). Dulu kedua panel ini menumpuk langsung di halaman Profil
 * sehingga Profil jadi panjang; kini Profil cukup satu baris menuju sini.
 *
 * Sengaja TIDAK memakai /dashboard/settings: halaman itu khusus admin,
 * sedangkan ini dibutuhkan setiap petugas di HP-nya sendiri.
 */
import { useNavigate } from "react-router-dom";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import PanelAksesSos from "@/components/auth/panel-akses-sos";
import PanelKesiapanHp from "@/components/auth/panel-kesiapan-hp";
import { useBahasa } from "@/lib/bahasa";
import { IS_ANDROID_BUILD } from "@/lib/platform";

export default function PengaturanHpPage() {
  const { t } = useBahasa();
  const navigate = useNavigate();
  const kembali = () => navigate("/dashboard/profile");

  return (
    <div className={`pf-page${IS_ANDROID_BUILD ? " pf-page--topbar" : ""}`}>
      {IS_ANDROID_BUILD ? (
        <AndroidTopBar
          title={t("profil.pengaturanHp")}
          subtitle={t("profil.pengaturanHpSub")}
          backLabel={t("profil.kembaliProfil")}
          onBack={kembali}
        />
      ) : (
        <header className="pf-head">
          <h1>{t("profil.pengaturanHp")}</h1>
        </header>
      )}
      <PanelKesiapanHp />
      <PanelAksesSos />
    </div>
  );
}
