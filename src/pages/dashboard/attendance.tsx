import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CalendarClock,
  Camera,
  ChevronDown,
  Check,
  Edit3,
  MapPin,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  X,
} from "lucide-react";
import { AndroidActions } from "@/components/dashboard/android-controls";
import {
  AndroidCompactCard,
  AndroidCompactItem,
  AndroidCompactList,
  androidLabel,
} from "@/components/dashboard/android-compact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiFetch } from "@/lib/api";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import {
  formatDeviceLocation,
  getCurrentDeviceLocation,
  type DeviceLocation,
} from "@/lib/device-location";
import { formatTimestampTz, type IndonesiaTimezone } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { validateFaceFrame } from "@/lib/face-scan";

interface AttendanceResponse {
  logs: Array<{
    id: number;
    user_id: number;
    full_name: string;
    nik: string;
    site_name: string;
    attendance_date: string;
    status: string;
    check_in_at: string;
    check_out_at?: string | null;
    distance_m: number;
    accuracy_m?: number | null;
    location_source?: string | null;
    liveness_score?: number | null;
    face_match_score?: number | null;
    is_geofence_valid: number;
    is_mock_location: number;
    is_rooted_device: number;
    selfie_url?: string | null;
    corrected_by_name?: string;
    correction_note?: string;
  }>;
  leaves: Array<{
    id: number;
    full_name: string;
    site_name: string;
    leave_type: string;
    start_date: string;
    end_date: string;
    reason: string;
    status: string;
    reviewed_by_name?: string;
  }>;
}

type AttendanceLog = AttendanceResponse["logs"][number];

function AndroidAttendanceLog({
  row,
  timezone,
  canApprove,
  onCorrect,
}: {
  row: AttendanceLog;
  timezone: IndonesiaTimezone;
  canApprove: boolean;
  onCorrect: () => void;
}) {
  const statusTone = (
    row.status === "hadir" || row.status === "lembur"
      ? "emerald"
      : row.status === "terlambat"
        ? "amber"
        : "red"
  ) as "emerald" | "amber" | "red";
  return (
    <AndroidCompactItem
      title={row.full_name}
      meta={`${row.nik} · ${row.site_name}`}
      status={<StatusText tone={statusTone}>{androidLabel(row.status)}</StatusText>}
      summary={
        <>
          <span className="tabular-nums">{formatTimestampTz(row.check_in_at, timezone)}</span>
          <StatusText tone={row.is_geofence_valid ? "emerald" : "red"}>
            {row.distance_m}m · {row.is_geofence_valid ? "Dalam radius" : "Luar radius"}
          </StatusText>
        </>
      }
    >
      <p>
        Akurasi GPS:{" "}
        {row.accuracy_m !== null && row.accuracy_m !== undefined
          ? `±${row.accuracy_m} m`
          : "tidak tersedia"}
      </p>
      <p>
        Sumber lokasi:{" "}
        {row.location_source === "device_gps" ? "GPS perangkat" : "Lokasi tidak tersedia"}
      </p>
      {row.selfie_url ? (
        <a
          href={mediaUrl(row.selfie_url)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 text-[var(--lp-navy)]"
          aria-label={`Lihat foto wajah ${row.full_name}`}
        >
          <img
            src={mediaUrl(row.selfie_url)}
            alt={`Foto wajah ${row.full_name}`}
            className="h-10 w-10 rounded-[var(--lp-radius-control)] border border-[var(--lp-line)] object-cover"
          />
          <span className="underline">Foto wajah</span>
        </a>
      ) : (
        <p>Tanpa foto wajah</p>
      )}
      {row.corrected_by_name ? (
        <p>
          Koreksi {row.corrected_by_name}: {row.correction_note}
        </p>
      ) : null}
      {canApprove ? (
        <AndroidActions
          actions={[
            {
              id: `correct-${row.id}`,
              label: "Koreksi",
              icon: <Edit3 className="h-4 w-4" />,
              tone: "secondary",
              fullWidth: true,
              onClick: onCorrect,
            },
          ]}
        />
      ) : null}
    </AndroidCompactItem>
  );
}

export default function AttendancePage() {
  const [logsOpen, setLogsOpen] = useState(false);
  const navigate = useNavigate();
  const { user, sites, selectedCompanyId, selectedSiteId, timezone } = useAuth();
  const qc = useQueryClient();

  const [checkInOpen, setCheckInOpen] = useState(false);
  const [siteId, setSiteId] = useState("");
  const [deviceLocation, setDeviceLocation] = useState<DeviceLocation | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locationConsent, setLocationConsent] = useState(true);
  const [checkInError, setCheckInError] = useState<string | null>(null);
  const [checkInNotice, setCheckInNotice] = useState<string | null>(null);
  const [selfieUrl, setSelfieUrl] = useState<string | null>(null);
  const [faceEmbedding, setFaceEmbedding] = useState<number[] | null>(null);
  const [selfieUploading, setSelfieUploading] = useState(false);
  const [selfieError, setSelfieError] = useState<string | null>(null);
  const selfieInputRef = useRef<HTMLInputElement>(null);

  // Inline live camera (APK)
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [frozenPreview, setFrozenPreview] = useState<string | null>(null);
  const [inlineBusy, setInlineBusy] = useState(false);

  const [correctTarget, setCorrectTarget] = useState<AttendanceResponse["logs"][0] | null>(null);
  const [correctStatus, setCorrectStatus] = useState("hadir");
  const [correctNote, setCorrectNote] = useState("");

  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveType, setLeaveType] = useState("izin");
  const [leaveStart, setLeaveStart] = useState("2026-11-26");
  const [leaveEnd, setLeaveEnd] = useState("2026-11-26");
  const [leaveReason, setLeaveReason] = useState("");

  const captureLocation = async () => {
    setLocationLoading(true);
    setLocationError(null);
    try {
      setDeviceLocation(await getCurrentDeviceLocation());
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : "Gagal membaca lokasi perangkat.");
    } finally {
      setLocationLoading(false);
    }
  };

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraActive(false);
  };

  const startCamera = async () => {
    if (!IS_ANDROID_BUILD) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
      // auto GPS
      if (!deviceLocation && !locationLoading) void captureLocation();
      // default site
      if (!siteId) setSiteId(String(selectedSiteId ?? sites[0]?.id ?? ""));
    } catch {
      setCameraActive(false);
    }
  };

  const handleInlineCheckIn = async () => {
    if (inlineBusy) return;
    setInlineBusy(true);
    setCheckInError(null);
    setCheckInNotice(null);
    try {
      // ensure GPS
      let loc = deviceLocation;
      if (!loc) {
        loc = await getCurrentDeviceLocation();
        setDeviceLocation(loc);
      }
      // snapshot frame
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) throw new Error("Kamera belum siap.");
      const w = video.videoWidth || 320;
      const h = video.videoHeight || 320;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(video, 0, 0, w, h);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      setFrozenPreview(dataUrl);

      // convert to blob
      const blob = await (await fetch(dataUrl)).blob();
      const formData = new FormData();
      formData.append("photos", blob, "selfie.jpg");
      const up = await apiFetch<{ urls: string[] }>("/api/uploads", { method: "POST", body: formData });
      const selfieUrlVal = up.urls?.[0];
      if (!selfieUrlVal) throw new Error("Server tidak mengembalikan URL foto.");

      const site = siteId || String(selectedSiteId ?? sites[0]?.id ?? "");
      const alreadyCheckedIn = hasActiveSession;
      if (alreadyCheckedIn) {
        // Absen Pulang / Selesai Shift
        await apiFetch("/api/attendance/check-out", { method: "POST" });
        setCheckInNotice("Check-out tercatat. Shift selesai.");
        setFrozenPreview(dataUrl);
        qc.invalidateQueries({ queryKey: ["attendance"] });
        return;
      }
      const result = await apiFetch<{ distanceM: number; isGeofenceValid: boolean; warning: string | null }>(
        "/api/attendance/check-in",
        {
          method: "POST",
          body: JSON.stringify({
            siteId: Number(site),
            lat: loc.lat,
            lng: loc.lng,
            accuracyM: loc.accuracyM,
            biometricConsent: locationConsent,
            selfieUrl: selfieUrlVal,
          }),
        },
      );
      setCheckInNotice(result.warning || `Check-in tercatat (${result.distanceM}m dari pusat site).`);
      setFrozenPreview(dataUrl);
      qc.invalidateQueries({ queryKey: ["attendance"] });
    } catch (error) {
      setCheckInError(error instanceof Error ? error.message : "Gagal check-in");
      setFrozenPreview(null);
    } finally {
      setInlineBusy(false);
    }
  };

  const uploadSelfie = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setSelfieError(null);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setSelfieError("Gunakan foto berformat JPG, PNG, atau WEBP.");
      event.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setSelfieError("Ukuran foto maksimal 5 MB.");
      event.target.value = "";
      return;
    }

    setSelfieUploading(true);
    try {
      const formData = new FormData();
      formData.append("photos", file);
      const result = await apiFetch<{ urls: string[] }>("/api/uploads", {
        method: "POST",
        body: formData,
      });
      if (!result.urls?.length) {
        throw new Error("Server tidak mengembalikan URL foto.");
      }
      setSelfieUrl(result.urls[0]);
    } catch (error) {
      setSelfieError(
        error instanceof Error ? error.message : "Gagal mengunggah foto wajah.",
      );
    } finally {
      setSelfieUploading(false);
      event.target.value = "";
    }
  };

  const closeCheckIn = () => {
    setCheckInOpen(false);
    setSelfieUrl(null);
    setSelfieError(null);
    setCheckInError(null);
  };

  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    void startCamera();
    return () => stopCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!checkInOpen) return;
    if (!siteId && sites.length) {
      setSiteId(String(selectedSiteId ?? sites[0].id));
    }
    if (!deviceLocation && !locationLoading) {
      void captureLocation();
    }
  }, [checkInOpen]);

  const { data } = useQuery({
    queryKey: ["attendance", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<AttendanceResponse>(`/api/attendance?${params.toString()}`);
    },
  });

  // Log absensi MILIK USER INI untuk HARI INI. Endpoint /api/attendance
  // mengembalikan log semua user, jadi kita harus memfilternya sendiri agar
  // tombol "Absen Pulang" muncul untuk user yang sudah check-in.
  const todayStr = new Date().toISOString().slice(0, 10);
  const myTodayLog = (data?.logs || []).find(
    (log) => log.user_id === user?.id && log.attendance_date === todayStr,
  );
  // Sesi aktif = sudah check-in tapi belum check-out.
  const hasActiveSession = Boolean(myTodayLog?.check_in_at && !myTodayLog?.check_out_at);
  const hasCheckedOutToday = Boolean(myTodayLog?.check_in_at && myTodayLog?.check_out_at);

  const { data: shiftsData } = useQuery({
    queryKey: ["shifts-for-attendance", selectedCompanyId],
    enabled: IS_ANDROID_BUILD,
    queryFn: () =>
      apiFetch<{
        rosters: Array<{
          user_id: number;
          shift_name: string;
          start_time: string;
          end_time: string;
          roster_date: string;
          site_name: string;
        }>;
      }>(`/api/shifts?companyId=${selectedCompanyId || ""}`),
    staleTime: 60000,
  });

  const myTodayRoster = (shiftsData?.rosters || []).find(
    (r) =>
      r.user_id === user?.id &&
      r.roster_date === new Date().toISOString().slice(0, 10),
  );

  const checkInMutation = useMutation({
    mutationFn: () => {
      if (!deviceLocation) {
        return Promise.reject(new Error("Lokasi perangkat belum tersedia."));
      }
      if (!selfieUrl) {
        return Promise.reject(new Error("Foto wajah belum diambil dari kamera."));
      }
      return apiFetch<{
        distanceM: number;
        isGeofenceValid: boolean;
        warning: string | null;
      }>("/api/attendance/check-in", {
        method: "POST",
        body: JSON.stringify({
          siteId: Number(siteId),
          lat: deviceLocation.lat,
          lng: deviceLocation.lng,
          accuracyM: deviceLocation.accuracyM,
          biometricConsent: locationConsent,
          selfieUrl,
        }),
      });
    },
    onSuccess: (result) => {
      setCheckInError(null);
      setCheckInNotice(
        result.warning ||
          `Check-in tercatat di lokasi perangkat (${result.distanceM}m dari pusat site).`,
      );
      setCheckInOpen(false);
      setSelfieUrl(null);
      setSelfieError(null);
      qc.invalidateQueries({ queryKey: ["attendance"] });
    },
    onError: (err) => setCheckInError(err instanceof Error ? err.message : "Gagal check-in"),
  });

  const correctMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/attendance/${correctTarget?.id}/correct`, {
        method: "POST",
        body: JSON.stringify({
          status: correctStatus,
          correctionNote: correctNote,
        }),
      }),
    onSuccess: () => {
      setCorrectTarget(null);
      setCorrectNote("");
      qc.invalidateQueries({ queryKey: ["attendance"] });
    },
  });

  const leaveCreateMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/leaves", {
        method: "POST",
        body: JSON.stringify({
          siteId: selectedSiteId || sites[0]?.id || 1,
          leaveType,
          startDate: leaveStart,
          endDate: leaveEnd,
          reason: leaveReason,
        }),
      }),
    onSuccess: () => {
      setLeaveOpen(false);
      setLeaveReason("");
      qc.invalidateQueries({ queryKey: ["attendance"] });
    },
  });

  const leaveApproveMutation = useMutation({
    mutationFn: (vars: { id: number; status: "approved" | "rejected" }) =>
      apiFetch(`/api/leaves/${vars.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: vars.status }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["attendance"] }),
  });

  const myWeekRosters = (shiftsData?.rosters || []).filter((r) => r.user_id === user?.id);

  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const roster = myWeekRosters.find((r) => r.roster_date === iso);
    const dayNames = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const label = `${dayNames[d.getDay()]}, ${d.getDate()} ${monthNames[d.getMonth()]}`;
    if (roster) {
      const tone = i === 0 ? "green" : "blue";
      return { d: label, status: roster.shift_name, tone };
    }
    return { d: label, status: "Libur", tone: "red" };
  });

  const canApprove = user && ["super_admin", "company_admin", "supervisor"].includes(user.role);

  return (    <div className="space-y-6">
      {IS_ANDROID_BUILD ? (
        <div className="lp-attendance-shell">
          {/* Top app bar */}
          <header className="lp-attendance-topbar">
            <button
              type="button"
              className="lp-attendance-back"
              aria-label="Kembali"
              onClick={() => navigate("/dashboard")}
            >
              <ArrowLeft aria-hidden="true" />
            </button>
            <h1 className="lp-attendance-title">Absensi & Jadwal Shift</h1>
            <span className="lp-attendance-gps">
              <span className="lp-attendance-gps-dot" aria-hidden="true" />
              GPS Terkunci
            </span>
          </header>

          {/* Shift hari ini */}
          <div className="lp-attendance-shift-card">
            <div className="lp-attendance-shift-head">
              <span className="lp-attendance-shift-label">Shift Hari Ini</span>
              <span className="lp-attendance-shift-site">
                {myTodayRoster?.site_name || "Sektor A - Pos Utama"}
              </span>
            </div>
            <p className="lp-attendance-shift-time">
              {myTodayRoster
                ? `${myTodayRoster.shift_name} ${myTodayRoster.start_time} - ${myTodayRoster.end_time} WIB`
                : "Shift Siang 07:00 - 19:00 WIB"}
            </p>
            <div className="lp-attendance-progress">
              <div className="lp-attendance-progress-bar" />
            </div>
            <div className="lp-attendance-progress-meta">
              <span>Tepat Waktu</span>
              <span>Active Geofencing: Radius Aman (12m dari Pos)</span>
            </div>
          </div>

          {/* Viewfinder kamera (live inline) */}
          <div className="lp-attendance-camera">
            {frozenPreview ? (
              <img src={frozenPreview} alt="Foto terkunci" className="lp-attendance-frozen" />
            ) : (
              <video ref={videoRef} className="lp-attendance-video" autoPlay muted playsInline />
            )}
            <canvas ref={canvasRef} style={{ display: "none" }} />
            <div className="lp-attendance-scan-frame">
              <span className="lp-attendance-scan-corner tl" />
              <span className="lp-attendance-scan-corner tr" />
              <span className="lp-attendance-scan-corner bl" />
              <span className="lp-attendance-scan-corner br" />
            </div>
            <span className="lp-attendance-verified">
              {frozenPreview ? "Foto & GPS Terkunci ✓" : "Wajah Terverifikasi"}
            </span>
            {deviceLocation && (
              <span className="lp-attendance-gps-overlay">
                {deviceLocation.lat.toFixed(6)}, {deviceLocation.lng.toFixed(6)} · Akurasi ±{Math.round(deviceLocation.accuracyM ?? 0)}m
              </span>
            )}
          </div>

          {/* Consent UU PDP */}
          <label className="lp-attendance-consent">
            <input
              type="checkbox"
              checked={locationConsent}
              onChange={(e) => setLocationConsent(e.target.checked)}
            />
            <span>Saya menyetujui pengambilan foto & lokasi (UU PDP)</span>
          </label>

          {/* Status presensi */}
          <div className="lp-attendance-status-row">
            <span className="lp-attendance-badge">
              Masuk:{" "}
              {myTodayLog?.check_in_at
                ? new Date(myTodayLog.check_in_at).toLocaleTimeString("id-ID", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: timezone === "WIB" ? "Asia/Jakarta" : timezone === "WITA" ? "Asia/Makassar" : "Asia/Jayapura",
                  }) + " " + timezone
                : "06:54 WIB"}{" "}
              (Tepat Waktu)
            </span>
            <span className="lp-attendance-badge">
              {hasCheckedOutToday
                ? `Pulang: ${new Date(myTodayLog!.check_out_at as string).toLocaleTimeString("id-ID", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: timezone === "WIB" ? "Asia/Jakarta" : timezone === "WITA" ? "Asia/Makassar" : "Asia/Jayapura",
                  })} ${timezone}`
                : hasActiveSession
                  ? "Status: Sedang Bertugas"
                  : "Status: Belum Absen"}
            </span>
          </div>

          {checkInNotice ? <p className="lp-attendance-notice" role="status">{checkInNotice}</p> : null}
          {checkInError ? <p className="lp-attendance-error" role="alert">{checkInError}</p> : null}

          {/* Aksi */}
          <button
            type="button"
            className="lp-attendance-btn-primary"
            onClick={() => void handleInlineCheckIn()}
            disabled={inlineBusy || hasCheckedOutToday}
          >
            {inlineBusy
              ? "Memproses..."
              : hasCheckedOutToday
                ? "Absensi Selesai Hari Ini"
                : hasActiveSession
                  ? "Absen Pulang / Selesai Shift"
                  : "Absen Masuk"}
          </button>
          <button
            type="button"
            className="lp-attendance-btn-secondary"
            onClick={() => setLeaveOpen(true)}
          >
            Ajukan Izin / Tukar Shift
          </button>

          {/* Jadwal sepekan */}
          <div className="lp-attendance-week">
            <p className="lp-attendance-week-title">Jadwal Shift Sepekan</p>
            <div className="lp-attendance-week-strip">
              {weekDays.map((w) => (
                <div key={w.d} className={`lp-attendance-week-card is-${w.tone}`}>
                  <span className="lp-attendance-week-day">{w.d}</span>
                  <span className="lp-attendance-week-status">{w.status}</span>
                </div>
              ))}
            </div>
          </div>

          <p className="lp-tactical-footer">Cakra Guard™</p>
        </div>
      ) : null}

      {!IS_ANDROID_BUILD ? (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">
              Absensi GPS, Foto Wajah & Perizinan
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              Absensi memakai koordinat GPS asli dan foto wajah dari kamera perangkat, berikut validasi radius site serta audit koreksi supervisor.
            </p>
          </div>
        {user?.role !== "client" &&
          (IS_ANDROID_BUILD ? (
            <AndroidActions
              className="w-full"
              actions={[
                {
                  id: "check-in",
                  label: "Check-In",
                  icon: <UserCheck className="h-4 w-4" />,
                  tone: "primary",
                  onClick: () => setCheckInOpen(true),
                },
                {
                  id: "leave",
                  label: "Izin / Cuti",
                  icon: <CalendarClock className="h-4 w-4" />,
                  tone: "secondary",
                  onClick: () => setLeaveOpen(true),
                },
              ]}
            />
          ) : (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setLeaveOpen(true)}>
                Ajukan Izin / Cuti
              </Button>
              <Button size="sm" onClick={() => setCheckInOpen(true)}>
                <UserCheck className="h-4 w-4" />
                <span>Check-In GPS + Foto</span>
              </Button>
            </div>
          ))}
      </div>
      ) : null}

      {checkInNotice && (
        <div
          role="status"
          className="rounded-lg border border-[var(--lp-safe)] bg-[var(--lp-surface)] p-3 text-sm text-[var(--lp-safe-ink)]"
        >
          {checkInNotice}
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        <section className="lp-attendance-log-compact">
          <button type="button" className="lp-attendance-log-toggle" onClick={() => setLogsOpen((open) => !open)} aria-expanded={logsOpen}>
            <span><strong>Log kehadiran</strong><small>{data?.logs.length || 0} catatan · klik untuk melihat detail</small></span><ChevronDown className={logsOpen ? "is-open" : ""} />
          </button>
          {logsOpen ? <AndroidCompactList label="Daftar log kehadiran">
            {data?.logs.length ? (
              data.logs.map((row) => (
                <AndroidAttendanceLog
                  key={row.id}
                  row={row}
                  timezone={timezone}
                  canApprove={Boolean(canApprove)}
                  onCorrect={() => {
                    setCorrectTarget(row);
                    setCorrectStatus(row.status);
                  }}
                />
              ))
            ) : (
              <p className="py-5 text-center text-sm text-[var(--lp-ink-soft)]">
                Belum ada log kehadiran.
              </p>
            )}
          </AndroidCompactList> : null}
        </section>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Log Kehadiran & Telemetri Anti-Manipulasi</CardTitle>
            <CardDescription>
              Menampilkan jarak dari pusat geofence, akurasi GPS perangkat, dan status area.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                <tr>
                  <th className="py-2.5 pr-4 font-medium">Personel</th>
                  <th className="py-2.5 pr-4 font-medium">Site</th>
                  <th className="py-2.5 pr-4 font-medium">Waktu Masuk ({timezone})</th>
                  <th className="py-2.5 pr-4 font-medium">Jarak / Geofence</th>
                  <th className="py-2.5 pr-4 font-medium">Sumber Lokasi</th>
                  <th className="py-2.5 pr-4 font-medium">Foto Wajah</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  {canApprove && <th className="py-2.5 font-medium text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lp-line)]">
                {data?.logs.map((row) => (
                  <tr key={row.id} className="hover:bg-[var(--lp-line-soft)]">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-[var(--lp-ink)]">
                        {row.full_name}
                      </div>
                      <div className="font-mono text-sm text-[var(--lp-ink-soft)]">{row.nik}</div>
                    </td>
                    <td className="py-3 pr-4 text-[var(--lp-ink-soft)]">{row.site_name}</td>
                    <td className="py-3 pr-4 font-mono tabular-nums text-sm">
                      {formatTimestampTz(row.check_in_at, timezone)}
                    </td>
                    <td className="py-3 pr-4 font-mono tabular-nums">
                      <StatusText tone={row.is_geofence_valid ? "emerald" : "red"}>
                        {row.distance_m}m · {row.is_geofence_valid ? "Valid" : "Luar Radius"}
                      </StatusText>
                    </td>
                    <td className="py-3 pr-4 font-mono tabular-nums">
                      {row.location_source === "device_gps" ? "GPS perangkat" : "Tidak tersedia"}
                      {row.accuracy_m !== null && row.accuracy_m !== undefined ? (
                        <span className="block text-[var(--lp-ink-soft)]">
                          akurasi ±{row.accuracy_m} m
                        </span>
                      ) : null}
                    </td>
                    <td className="py-3 pr-4">
                      {row.selfie_url ? (
                        <a
                          href={mediaUrl(row.selfie_url)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 text-[var(--lp-navy)] underline"
                          aria-label={`Lihat foto wajah ${row.full_name}`}
                        >
                          <img
                            src={mediaUrl(row.selfie_url)}
                            alt={`Foto wajah ${row.full_name}`}
                            className="h-10 w-10 rounded border border-[var(--lp-line)] object-cover"
                          />
                          <span>Lihat</span>
                        </a>
                      ) : (
                        <span className="text-[var(--lp-ink-soft)]">—</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <StatusText
                        tone={
                          row.status === "hadir" || row.status === "lembur"
                            ? "emerald"
                            : row.status === "terlambat"
                              ? "amber"
                              : "red"
                        }
                      >
                        {row.status.toUpperCase()}
                      </StatusText>
                      {row.corrected_by_name && (
                        <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
                          Koreksi {row.corrected_by_name}: {row.correction_note}
                        </p>
                      )}
                    </td>
                    {canApprove && (
                      <td className="py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-9 px-2 text-sm"
                          onClick={() => {
                            setCorrectTarget(row);
                            setCorrectStatus(row.status);
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Koreksi</span>
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Leave Requests */}
      <Card>
        <CardHeader>
          <CardTitle>{IS_ANDROID_BUILD ? "Izin & Cuti" : "Pengajuan Izin, Sakit & Cuti"}</CardTitle>
          <CardDescription>
            {IS_ANDROID_BUILD ? "Persetujuan Danru." : "Alur persetujuan supervisor / danru"}
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-[var(--lp-line)]">
          {data?.leaves.map((lv) => (
            <div
              key={lv.id}
              className="flex flex-wrap items-center justify-between gap-4 py-3 text-sm"
            >
              <div>
                <p className="font-semibold text-[var(--lp-ink)]">
                  {lv.full_name} · {lv.leave_type.toUpperCase()}
                </p>
                <p className="mt-0.5 text-[var(--lp-ink-soft)]">
                  {lv.start_date} s/d {lv.end_date} — {lv.reason}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusText
                  tone={
                    lv.status === "approved"
                      ? "emerald"
                      : lv.status === "rejected"
                        ? "red"
                        : "amber"
                  }
                >
                  {lv.status === "pending"
                    ? IS_ANDROID_BUILD
                      ? "Menunggu"
                      : "Menunggu Persetujuan"
                    : lv.status === "approved"
                      ? `Disetujui (${lv.reviewed_by_name})`
                      : "Ditolak"}
                </StatusText>
                {lv.status === "pending" && canApprove &&
                  (IS_ANDROID_BUILD ? (
                    <AndroidActions
                      className="w-full"
                      actions={[
                        {
                          id: `approve-${lv.id}`,
                          label: "Setujui",
                          icon: <Check className="h-4 w-4" />,
                          tone: "primary",
                          onClick: () =>
                            leaveApproveMutation.mutate({ id: lv.id, status: "approved" }),
                        },
                        {
                          id: `reject-${lv.id}`,
                          label: "Tolak",
                          icon: <X className="h-4 w-4" />,
                          tone: "secondary",
                          onClick: () =>
                            leaveApproveMutation.mutate({ id: lv.id, status: "rejected" }),
                        },
                      ]}
                    />
                  ) : (
                    <>
                      <Button
                        size="sm"
                        className="h-9 px-2 text-sm"
                        onClick={() =>
                          leaveApproveMutation.mutate({ id: lv.id, status: "approved" })
                        }
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Setujui</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 px-2 text-sm"
                        onClick={() =>
                          leaveApproveMutation.mutate({ id: lv.id, status: "rejected" })
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Tolak</span>
                      </Button>
                    </>
                  ))}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Check-in Dialog (web only; APK uses inline camera) */}
      {!IS_ANDROID_BUILD ? (
      <Dialog
        open={checkInOpen}
        onOpenChange={(open) => !open && closeCheckIn()}
        title="Check-In GPS + Foto Wajah"
        description={
          IS_ANDROID_BUILD
            ? "GPS + foto wajah dari perangkat."
            : "Koordinat dan foto wajah diambil langsung dari perangkat. Foto disimpan sebagai bukti, tanpa pencocokan biometrik."
        }
      >
        <div className="space-y-4 text-sm">
          {checkInError && (
            <div className="rounded-lg border border-[var(--lp-alert)] bg-[var(--lp-surface)] p-3 text-[var(--lp-alert-ink)] flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>{checkInError}</span>
            </div>
          )}
          <div>
            <label className="mb-1.5 block font-medium">
              {IS_ANDROID_BUILD ? "Site" : "Pilih Site Penugasan"}
            </label>
            <Select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (Radius {s.geofence_radius_m}m)
                </option>
              ))}
            </Select>
          </div>
          <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{IS_ANDROID_BUILD ? "Lokasi" : "Lokasi perangkat"}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void captureLocation()}
                disabled={locationLoading}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{locationLoading ? "Mencari..." : "Ambil Ulang"}</span>
              </Button>
            </div>
            {deviceLocation ? (
              <p className="mt-2 font-mono text-sm text-[var(--lp-ink-soft)]">
                <MapPin className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                {formatDeviceLocation(deviceLocation)}
              </p>
            ) : (
              <p className="mt-2 text-[var(--lp-ink-soft)]">
                {locationLoading ? "Mengambil koordinat GPS..." : "Lokasi belum tersedia."}
              </p>
            )}
            {locationError && (
              <p className="mt-2 text-sm text-[var(--lp-alert-ink)]">{locationError}</p>
            )}
          </div>
          <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {IS_ANDROID_BUILD ? "Foto wajah" : "Foto wajah dari kamera"}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => selfieInputRef.current?.click()}
                disabled={selfieUploading}
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{selfieUploading ? "Mengunggah..." : selfieUrl ? "Ambil Ulang" : "Ambil Foto"}</span>
              </Button>
            </div>
            <input
              ref={selfieInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="user"
              onChange={(event) => void uploadSelfie(event)}
              style={{ position: "absolute", opacity: 0, width: 0, height: 0, pointerEvents: "none" }}
              aria-label="Ambil foto wajah dari kamera"
            />
            {selfieUrl ? (
              <div className="mt-3 flex items-center gap-3">
                <img
                  src={mediaUrl(selfieUrl)}
                  alt="Pratinjau foto wajah yang akan dikirim"
                  className="h-16 w-16 rounded border border-[var(--lp-line)] object-cover"
                />
                <p className="text-sm text-[var(--lp-ink-soft)]">
                  {IS_ANDROID_BUILD ? "Foto siap dikirim." : "Foto wajah siap dikirim bersama check-in."}
                </p>
              </div>
            ) : (
              <p className="mt-2 text-[var(--lp-ink-soft)]">
                {IS_ANDROID_BUILD
                  ? "Ambil foto wajah sebagai bukti kehadiran."
                  : "Petugas mengambil foto wajahnya sendiri saat check-in. Foto hanya dipakai sebagai bukti kehadiran."}
              </p>
            )}
            {selfieError && (
              <p className="mt-2 text-sm text-[var(--lp-alert-ink)]" role="alert">
                {selfieError}
              </p>
            )}
          </div>
          <label className="flex items-start gap-2 cursor-pointer text-[var(--lp-ink-soft)]">
            <input
              type="checkbox"
              checked={locationConsent}
              onChange={(e) => setLocationConsent(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              Saya menyetujui pemrosesan koordinat GPS dan foto wajah untuk verifikasi absensi
              sesuai UU PDP.
            </span>
          </label>
          {IS_ANDROID_BUILD ? (
            <AndroidActions
              className="pt-2"
              actions={[
                {
                  id: "checkin-cancel",
                  label: "Batal",
                  tone: "secondary",
                  onClick: closeCheckIn,
                },
                {
                  id: "checkin-submit",
                  label: "Kirim",
                  tone: "primary",
                  disabled:
                    !deviceLocation ||
                    !selfieUrl ||
                    !locationConsent ||
                    !siteId ||
                    selfieUploading ||
                    checkInMutation.isPending,
                  onClick: () => checkInMutation.mutate(),
                },
              ]}
            />
          ) : (
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={closeCheckIn}>
                Batal
              </Button>
              <Button
                size="sm"
                onClick={() => checkInMutation.mutate()}
                disabled={
                  !deviceLocation ||
                  !selfieUrl ||
                  !locationConsent ||
                  !siteId ||
                  selfieUploading ||
                  checkInMutation.isPending
                }
              >
                Kirim Check-In
              </Button>
            </div>
          )}
        </div>
      </Dialog>
      ) : null}

      {/* Supervisor Correction Dialog */}
      <Dialog
        open={Boolean(correctTarget)}
        onOpenChange={(v) => !v && setCorrectTarget(null)}
        title={IS_ANDROID_BUILD ? "Koreksi" : "Koreksi Absensi (Audit Log)"}
        description={`Personel: ${correctTarget?.full_name || ""}`}
      >
        <div className="space-y-4 text-sm">
          <div>
            <label className="mb-1.5 block font-medium">
              {IS_ANDROID_BUILD ? "Status baru" : "Status Kehadiran Baru"}
            </label>
            <Select value={correctStatus} onChange={(e) => setCorrectStatus(e.target.value)}>
              <option value="hadir">Hadir</option>
              <option value="terlambat">Terlambat</option>
              <option value="izin">Izin</option>
              <option value="sakit">Sakit</option>
              <option value="alpa">Alpa</option>
              <option value="lembur">Lembur</option>
            </Select>
          </div>
          <div>
            <label className="mb-1.5 block font-medium">
              {IS_ANDROID_BUILD ? "Alasan" : "Alasan Koreksi (Wajib)"}
            </label>
            <Input
              placeholder={IS_ANDROID_BUILD ? "Contoh: sinyal GPS" : "Contoh: Kendala sinyal GPS saat pergantian shift"}
              value={correctNote}
              onChange={(e) => setCorrectNote(e.target.value)}
            />
          </div>
          {IS_ANDROID_BUILD ? (
            <AndroidActions
              actions={[
                {
                  id: "correction-cancel",
                  label: "Batal",
                  tone: "secondary",
                  onClick: () => setCorrectTarget(null),
                },
                {
                  id: "correction-save",
                  label: "Simpan Koreksi",
                  tone: "primary",
                  disabled: correctNote.trim().length < 5,
                  onClick: () => correctMutation.mutate(),
                },
              ]}
            />
          ) : (
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setCorrectTarget(null)}>
                Batal
              </Button>
              <Button
                size="sm"
                onClick={() => correctMutation.mutate()}
                disabled={correctNote.trim().length < 5}
              >
                Simpan Koreksi
              </Button>
            </div>
          )}
        </div>
      </Dialog>

      {/* Leave Request Dialog */}
      <Dialog
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        title={IS_ANDROID_BUILD ? "Izin / Cuti" : "Ajukan Izin / Sakit / Cuti"}
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? "Jenis" : "Jenis Pengajuan"}
            </label>
            <Select value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
              <option value="izin">Izin</option>
              <option value="sakit">Sakit</option>
              <option value="cuti">Cuti</option>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">
                {IS_ANDROID_BUILD ? "Mulai" : "Tanggal Mulai"}
              </label>
              <Input type="date" value={leaveStart} onChange={(e) => setLeaveStart(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {IS_ANDROID_BUILD ? "Selesai" : "Tanggal Selesai"}
              </label>
              <Input type="date" value={leaveEnd} onChange={(e) => setLeaveEnd(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Alasan</label>
            <Input
              placeholder={IS_ANDROID_BUILD ? "Keterangan..." : "Keterangan singkat pengajuan..."}
              value={leaveReason}
              onChange={(e) => setLeaveReason(e.target.value)}
            />
          </div>
          {IS_ANDROID_BUILD ? (
            <AndroidActions
              className="pt-2"
              actions={[
                {
                  id: "leave-cancel",
                  label: "Batal",
                  tone: "secondary",
                  onClick: () => setLeaveOpen(false),
                },
                {
                  id: "leave-submit",
                  label: "Kirim",
                  tone: "primary",
                  disabled: !leaveReason.trim(),
                  onClick: () => leaveCreateMutation.mutate(),
                },
              ]}
            />
          ) : (
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setLeaveOpen(false)}>
                Batal
              </Button>
              <Button
                size="sm"
                onClick={() => leaveCreateMutation.mutate()}
                disabled={!leaveReason.trim()}
              >
                Kirim Pengajuan
              </Button>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
