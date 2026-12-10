/**
 * Modul 1.4 — heartbeat berkala selama shift.
 *
 * Mengirim tanda "aplikasi masih hidup" ke server dengan jeda yang diatur
 * admin (sesi.heartbeat_detik). Bila heartbeat hilang lebih lama dari
 * sesi.batas_tidak_terhubung_menit, dashboard menandai petugas
 * "Tidak terhubung" dan komandan diberi tahu.
 *
 * Heartbeat hanya berjalan saat aplikasi terlihat, karena WebView dihentikan
 * oleh sistem saat di latar belakang — kelangsungan selama shift ditangani
 * oleh foreground service Android (lihat PLUGIN-ANDROID.md).
 */
import { useEffect, useRef } from "react";
import { apiFetch } from "./api";
import { APP_VERSION_LABEL } from "./app-version";

interface JawabanHeartbeat {
  ok: boolean;
  heartbeatDetik: number;
  intervalLokasiDetik: number;
  batasTidakTerhubungMenit: number;
}

export function useHeartbeat(aktif: boolean) {
  const jedaRef = useRef<number>(120);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!aktif) return;

    let dibatalkan = false;

    const kirim = async () => {
      if (dibatalkan) return;
      try {
        const hasil = await apiFetch<JawabanHeartbeat>("/api/auth/heartbeat", {
          method: "POST",
          body: JSON.stringify({ appVersion: APP_VERSION_LABEL }),
        });
        // Jeda berikutnya mengikuti nilai dari Pengaturan, bukan angka tetap.
        if (hasil?.heartbeatDetik > 0) jedaRef.current = hasil.heartbeatDetik;
      } catch {
        // Gagal kirim (offline) bukan alasan untuk berhenti: coba lagi nanti.
      }
      if (dibatalkan) return;
      timerRef.current = window.setTimeout(() => void kirim(), jedaRef.current * 1000);
    };

    // Kirim segera saat shift dimulai / aplikasi dibuka.
    void kirim();

    // Kembali dari latar belakang: segera perbarui agar tidak salah ditandai
    // "Tidak terhubung".
    const saatTerlihat = () => {
      if (document.visibilityState === "visible") void kirim();
    };
    document.addEventListener("visibilitychange", saatTerlihat);

    return () => {
      dibatalkan = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      document.removeEventListener("visibilitychange", saatTerlihat);
    };
  }, [aktif]);
}
