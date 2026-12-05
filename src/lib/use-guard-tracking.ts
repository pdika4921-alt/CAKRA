import { useEffect, useRef } from "react";
import { apiFetch } from "./api";
import { useAuth } from "./auth-context";
import { findMyAttendance } from "./format";
import { IS_ANDROID_BUILD } from "./platform";

interface AttendanceSessionResponse {
  logs: Array<{
    user_id: number;
    attendance_date: string;
    check_in_at?: string | null;
    check_out_at?: string | null;
  }>;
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

    const syncSession = async () => {
      try {
        const params = new URLSearchParams();
        if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
        if (selectedSiteId) params.set("siteId", String(selectedSiteId));
        const data = await apiFetch<AttendanceSessionResponse>(
          `/api/attendance?${params.toString()}`,
        );
        if (cancelled) return;
        const active = findMyAttendance(data.logs, userId).hasActiveSession;
        if (active) {
          startTracking();
        } else {
          stopTracking();
        }
      } catch {
        // Biarkan tracking berjalan bila pengecekan sesi gagal sementara.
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
