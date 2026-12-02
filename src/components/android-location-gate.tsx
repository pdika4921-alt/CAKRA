import React, { useCallback, useEffect, useState } from "react";
import { MapPin, ShieldCheck } from "lucide-react";
import { getCurrentDeviceLocation } from "@/lib/device-location";

type GateStatus = "checking" | "intro" | "requesting" | "ready" | "denied";

/**
 * Ditelakkan sebelum router. Hanya dipakai oleh build APK: pengguna diminta
 * mengizinkan lokasi sekali, lalu masuk ke halaman login.
 */
export function AndroidLocationGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<GateStatus>("checking");
  const [message, setMessage] = useState("");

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
          setMessage(
            "Akses lokasi sebelumnya ditolak. Aktifkan izin Lokasi untuk Cakra Guard di Pengaturan Android, lalu ketuk Coba lagi.",
          );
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
        setMessage(
          "Izin lokasi ditolak. Aktifkan izin Lokasi untuk Cakra Guard di Pengaturan Android, lalu ketuk Coba lagi.",
        );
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
          <p>Memeriksa akses lokasi…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="lp-location-gate">
      <a href="#lp-location-content" className="lp-skip">
        Lewati ke pengajuan akses lokasi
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
          <h1>Akses lokasi diperlukan</h1>
          <p>
            Cakra Guard memerlukan akses lokasi untuk memastikan posisi Anda saat absensi,
            patroli, dan SOS. Ketuk Lanjut lalu izinkan akses lokasi di perangkat.
          </p>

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
              ? "Meminta akses..."
              : status === "denied"
                ? "Coba lagi"
                : "Lanjut"}
          </button>

          <p className="lp-location-note">
            Tanpa izin lokasi, absensi dan SOS tidak dapat diverifikasi.
          </p>
        </section>
      </main>
    </div>
  );
}
