/**
 * Modul 7 - halaman "Bantuan / Customer Service".
 *
 * Halaman ini tipis dengan sengaja: seluruh isi dan aturannya ada di komponen
 * LayarBantuan, sehingga tampilan APK dan web memakai kode yang sama dan tidak
 * bisa berbeda perilaku.
 *
 * Pemilik izin cs.view_all (Owner/Admin/Danru) mendapat tab kedua "Kotak masuk
 * CS" untuk membalas tiket langsung dari aplikasi — jalur kedua selain Telegram.
 */
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import LayarBantuan from "@/components/bantuan/layar-bantuan";
import KotakMasukCs from "@/components/bantuan/kotak-masuk-cs";
import { useAuth } from "@/lib/auth-context";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { useBahasa } from "@/lib/bahasa";

export default function BantuanPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { t } = useBahasa();
  const bisaKotakMasuk = can("cs.view_all") || can("cs.manage");
  const [tab, setTab] = useState<"saya" | "masuk">("saya");

  return (
    <div className={IS_ANDROID_BUILD ? "lp-bantuan-shell" : "space-y-4 pb-28"}>
      {IS_ANDROID_BUILD ? (
        <header className="lp-topbar">
          <button
            type="button"
            className="lp-topbar-back"
            aria-label={t("bantuan.kembaliBeranda")}
            onClick={() => navigate(MENU_HOME_PATH)}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <div className="lp-topbar-titlewrap">
            <h1 className="lp-topbar-title">{t("bantuan.judul")}</h1>
            <p className="lp-topbar-subtitle">{t("bantuan.subApk")}</p>
          </div>
        </header>
      ) : (
        <div>
          <h1 className="text-lg font-bold text-[var(--pf-ink)]">{t("bantuan.judul")}</h1>
          <p className="text-xs text-[var(--pf-ink-soft)]">
            {t("bantuan.subWeb")}
          </p>
        </div>
      )}

      {bisaKotakMasuk ? (
        <div className="lp-bantuan-tabs" role="tablist" aria-label={t("bantuan.modeHalaman")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "saya"}
            className={tab === "saya" ? "is-active" : ""}
            onClick={() => setTab("saya")}
          >
            {t("bantuan.tabSaya")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "masuk"}
            className={tab === "masuk" ? "is-active" : ""}
            onClick={() => setTab("masuk")}
          >
            {t("bantuan.tabMasuk")}
          </button>
        </div>
      ) : null}

      {tab === "masuk" && bisaKotakMasuk ? <KotakMasukCs /> : <LayarBantuan />}
    </div>
  );
}
