import React, { useCallback, useEffect, useState } from "react";
import { MapPin, ShieldCheck } from "lucide-react";
import { getCurrentDeviceLocation } from "@/lib/device-location";
import { useBahasa } from "@/lib/bahasa";

type GateStatus = "checking" | "intro" | "requesting" | "ready" | "denied";

/**
 * Ditelakkan sebelum router. Hanya dipakai oleh build APK: pengguna diminta
 * mengizinkan lokasi sekali, lalu masuk ke halaman login.
 */
export function AndroidLocationGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<GateStatus>("checking");
  const [message, setMessage] = useState("");
  const { t } = useBahasa();

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const result = await navigator.permissions?.query?.({ name: "geolocation" });
        if (!active) return;
        if (result?.state === "granted") {
          setStatus("ready");
          return;
        }
        if (result?.state === "denied") {
          setMessage(t("monitoring.gerbangDitolakSebelumnya"));
          setStatus("denied");
          return;
        }
        setStatus("intro");
      } catch {
        if (active) setStatus("intro");
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, []);

  const requestLocation = useCallback(async () => {
    setStatus("requesting");
    setMessage("");
    try {
      await getCurrentDeviceLocation(12000);
      setStatus("ready");
    } catch (error) {
      const text = error instanceof Error ? error.message : "Gagal membaca lokasi.";
      if (text.includes("Izin lokasi ditolak")) {
        setMessage(t("monitoring.gerbangDitolak"));
        setStatus("denied");
        return;
      }
      // Izin sudah diberikan; GPS bisa saja belum stabil. Jangan halangi login.
      setStatus("ready");
    }
  }, []);

  if (status === "ready") return <>{children}</>;

  if (status === "checking") {
    return (
      <div className="lp-location-gate">
        <div className="lp-location-checking">
          <span className="lp-location-brand-mark" aria-hidden="true">
            <ShieldCheck />
          </span>
          <p>{t("monitoring.gerbangMemeriksa")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="lp-location-gate">
      <a href="#lp-location-content" className="lp-skip">
        {t("monitoring.gerbangLewati")}
      </a>

      <header className="lp-location-header">
        <div className="lp-location-header-inner">
          <span className="lp-location-brand">
            <span className="lp-location-brand-mark" aria-hidden="true">
              <ShieldCheck />
            </span>
            Cakra Guard
          </span>
        </div>
      </header>

      <main id="lp-location-content" className="lp-location-main">
        <section className="lp-location-card">
          <span className="lp-location-icon" aria-hidden="true">
            <MapPin />
          </span>
          <h1>{t("monitoring.gerbangJudul")}</h1>
          <p>{t("monitoring.gerbangDeskripsi")}</p>

          {message ? (
            <p className="lp-location-error" role="alert">
              {message}
            </p>
          ) : null}

          <button
            type="button"
            className="lp-location-continue"
            onClick={() => void requestLocation()}
            disabled={status === "requesting"}
          >
            {status === "requesting"
              ? t("monitoring.gerbangMeminta")
              : status === "denied"
                ? t("monitoring.gerbangCobaLagi")
                : t("monitoring.gerbangLanjut")}
          </button>

          <p className="lp-location-note">
            {t("monitoring.gerbangCatatan")}
          </p>
        </section>
      </main>
    </div>
  );
}
