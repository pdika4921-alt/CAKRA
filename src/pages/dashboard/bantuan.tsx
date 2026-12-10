/**
 * Modul 7 — halaman "Bantuan / Customer Service".
 *
 * Halaman ini tipis dengan sengaja: seluruh isi dan aturannya ada di
 * komponen LayarBantuan, sehingga tampilan APK dan web memakai kode yang sama
 * dan tidak bisa berbeda perilaku.
 */
import React from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import LayarBantuan from "@/components/bantuan/layar-bantuan";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";

export default function BantuanPage() {
  const navigate = useNavigate();
  return (
    <div className={IS_ANDROID_BUILD ? "lp-bantuan-shell pb-28" : "space-y-4 pb-28"}>
      {IS_ANDROID_BUILD ? (
        <header className="lp-topbar">
          <button
            type="button"
            className="lp-topbar-back"
            aria-label="Kembali ke beranda"
            onClick={() => navigate(MENU_HOME_PATH)}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <div className="lp-topbar-titlewrap">
            <h1 className="lp-topbar-title">Bantuan</h1>
            <p className="lp-topbar-subtitle">Asisten AI & petugas Customer Service</p>
          </div>
        </header>
      ) : (
        <div>
          <h1 className="text-lg font-bold text-[var(--pf-ink)]">Bantuan</h1>
          <p className="text-xs text-[var(--pf-ink-soft)]">
            Tanya asisten AI; bila perlu, percakapan diteruskan ke petugas Customer Service.
          </p>
        </div>
      )}
      <LayarBantuan />
    </div>
  );
}
