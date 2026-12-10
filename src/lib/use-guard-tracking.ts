import { useEffect, useRef } from "react";
import { apiFetch } from "./api";
import { useAuth } from "./auth-context";
import { findMyAttendance } from "./format";
import {
  hentikanLayananTugas,
  layananTugasBerjalan,
  mulaiLayananTugas,
} from "./layanan-tugas";
import { IS_ANDROID_BUILD } from "./platform";

interface AttendanceLog {
  user_id: number;
  attendance_date: string;
  check_in_at?: string | null;
  check_out_at?: string | null;
  site_name?: string | null;
  shift_name?: string | null;
  shift_start_time?: string | null;
  shift_end_time?: string | null;
}

interface AttendanceSessionResponse {
  logs: AttendanceLog[];
}

/** "08:00:00" → "08:00"; jam kosong tidak ditampilkan. */
function jamSingkat(nilai: string | null | undefined): string {
  const cocok = String(nilai || "").match(/^(\d{1,2}):(\d{2})/);
  return cocok ? `${cocok[1].padStart(2, "0")}:${cocok[2]}` : "";
}

function rentangJamShift(log: AttendanceLog | undefined): string {
  const mulai = jamSingkat(log?.shift_start_time);
  const selesai = jamSingkat(log?.shift_end_time);
  if (mulai && selesai) return `${mulai} – ${selesai}`;
  return mulai || selesai || "";
}

const SEND_INTERVAL_MS = 12_000;
const SESSION_REFRESH_MS = 30_000;

/**
 * Mengirim posisi perangkat selama sesi absensi aktif.
 *
 * Siklus hidup:
 * - Setelah absen masuk, server sudah menyimpan posisi awal sehingga petugas
 *   langsung muncul di peta.
 * - Hook ini memantau sesi absensi dan mengirim pembaruan lokasi secara
 *   berkala sampai absen pulang.
 * - Saat absen pulang, server menghapus posisi petugas dan hook berhenti
 *   mengirim lokasi (semua tracking terputus).
 */
export function useGuardTracking() {
  const { user, selectedCompanyId, selectedSiteId } = useAuth();
  const watchIdRef = useRef<number | null>(null);
  const sendTimerRef = useRef<number | null>(null);
  const lastPositionRef = useRef<GeolocationPosition | null>(null);
  const lastSentAtRef = useRef(0);
  const trackingRef = useRef(false);
  const userId = user?.id;

  useEffect(() => {
    if (!IS_ANDROID_BUILD || !userId || user?.role === "client") return;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    let cancelled = false;
    let refreshTimer: number | null = null;

    const sendPosition = (position: GeolocationPosition) => {
      if (!trackingRef.current || cancelled) return;
      const now = Date.now();
      if (now - lastSentAtRef.current < SEND_INTERVAL_MS - 500) return;
      lastSentAtRef.current = now;
      void apiFetch("/api/monitoring/position", {
        method: "POST",
        body: JSON.stringify({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyM: Number.isFinite(position.coords.accuracy)
            ? Math.round(position.coords.accuracy)
            : null,
          siteId: selectedSiteId ?? undefined,
          lastActivity: "Tracking absensi aktif",
        }),
      }).catch(() => {
        // Jaringan sedang buruk: pembaruan berikutnya akan mencoba lagi.
      });
    };

    const stopTracking = () => {
      trackingRef.current = false;
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (sendTimerRef.current !== null) {
        window.clearInterval(sendTimerRef.current);
        sendTimerRef.current = null;
      }
      lastPositionRef.current = null;
      lastSentAtRef.current = 0;
    };

    const startTracking = () => {
      if (trackingRef.current || cancelled) return;
      trackingRef.current = true;
      watchIdRef.current = navigator.geolocation.watchPosition(
        (position) => {
          lastPositionRef.current = position;
          sendPosition(position);
        },
        () => {
          // Izin/lokasi gagal: tracking tetap menunggu posisi berikutnya.
        },
        {
          enableHighAccuracy: true,
          maximumAge: 10_000,
          timeout: 30_000,
        },
      );
      sendTimerRef.current = window.setInterval(() => {
        if (lastPositionRef.current) sendPosition(lastPositionRef.current);
      }, SEND_INTERVAL_MS);
    };

    /**
     * Modul 1.4 — menyelaraskan foreground service dengan sesi absensi.
     *
     * Service-nya native dan hidup di luar WebView, jadi ia TIDAK dimatikan
     * saat komponen dilepas (unmount bukan absen pulang). Ia hanya dinyalakan
     * saat sesi aktif dan dimatikan saat server bilang sesi sudah selesai.
     */
    const selaraskanLayananTugas = async (
      aktif: boolean,
      log: AttendanceLog | undefined,
    ) => {
      try {
        const berjalan = await layananTugasBerjalan();
        if (cancelled) return;
        if (aktif && !berjalan) {
          const hasil = await mulaiLayananTugas({
            namaShift: log?.shift_name || "Tugas",
            namaLokasi: log?.site_name || "lokasi tugas",
            jamShift: rentangJamShift(log),
          });
          if (!hasil.berjalan && hasil.galat) {
            // Android 12+ bisa menolak start dari latar belakang. Beri tahu
            // lewat event supaya UI bisa memunculkan peringatan, bukan gagal
            // diam-diam.
            window.dispatchEvent(
              new CustomEvent("tugas:layanan-gagal", { detail: hasil.galat }),
            );
          }
        } else if (!aktif && berjalan) {
          await hentikanLayananTugas();
        }
      } catch {
        // Plugin tidak tersedia / APK versi lama: tracking WebView tetap jalan.
      }
    };

    const syncSession = async () => {
      try {
        const params = new URLSearchParams();
        if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
        if (selectedSiteId) params.set("siteId", String(selectedSiteId));
        const data = await apiFetch<AttendanceSessionResponse>(
          `/api/attendance?${params.toString()}`,
        );
        if (cancelled) return;
        const milikSaya = findMyAttendance(data.logs, userId);
        const active = milikSaya.hasActiveSession;
        if (active) {
          startTracking();
        } else {
          stopTracking();
        }
        void selaraskanLayananTugas(active, milikSaya.log);
      } catch {
        // Biarkan tracking berjalan bila pengecekan sesi gagal sementara.
        // Layanan tugas juga TIDAK dimatikan: jaringan putus bukan absen
        // pulang (sejalan dengan aturan "offline jangan logout").
      }
    };

    void syncSession();
    refreshTimer = window.setInterval(() => void syncSession(), SESSION_REFRESH_MS);

    const handleAttendanceChanged = () => void syncSession();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void syncSession();
    };
    window.addEventListener("attendance:changed", handleAttendanceChanged);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelled = true;
      stopTracking();
      if (refreshTimer !== null) window.clearInterval(refreshTimer);
      window.removeEventListener("attendance:changed", handleAttendanceChanged);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [userId, user?.role, selectedCompanyId, selectedSiteId]);
}
