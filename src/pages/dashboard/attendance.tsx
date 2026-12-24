import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import "@/absen-offline.css";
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
import { apakahGalatJaringan, apiFetch } from "@/lib/api";
import {
  hapusGalatAntrean,
  simpanFotoLokal,
  simpanStatusAbsen,
  sinkronkanAntrean,
  statusAbsenEfektif,
  tambahAbsenTertunda,
  useAntreanOffline,
} from "@/lib/antrean-offline";
import { kompresFoto, namaFotoJpg } from "@/lib/kompres-foto";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import {
  formatDeviceLocation,
  getCurrentDeviceLocation,
  type DeviceLocation,
} from "@/lib/device-location";
import {
  findMyAttendance,
  formatTimestampTz,
  jakartaDateIso,
  type IndonesiaTimezone,
} from "@/lib/format";
import { labelTanggalDenganHari, tambahHari } from "@/lib/tanggal-id";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { useBahasa, type KunciTeks } from "@/lib/bahasa";
import { detectFacePresence, preloadFaceModels, validateFaceFrame } from "@/lib/face-scan";
import { bolehBukaKameraOtomatis } from "@/lib/absen-kamera";
import PilihShift, { type ShiftPilihan } from "@/components/absensi/pilih-shift";
import JadwalAbsenSaya, { useJadwalSaya } from "@/components/absensi/jadwal-absen-saya";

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
    work_duration_minutes?: number | null;
    minutes_late?: number | null;
    early_leave_minutes?: number | null;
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
    // Modul 3 — shift yang dipilih saat absen masuk, beserta salinan jamnya.
    shift_id?: number | null;
    shift_code?: string | null;
    shift_name?: string | null;
    shift_start_time?: string | null;
    shift_end_time?: string | null;
    late_tolerance_minutes?: number | null;
    shift_source?: string | null;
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
type FaceStatus = "idle" | "loading" | "detected" | "no-face" | "multiple" | "error";

/** Label status kehadiran (nilai mentah dari server tetap dipakai untuk logika). */
const LABEL_STATUS_HADIR: Record<string, KunciTeks> = {
  hadir: "kehadiran.statusHadir",
  terlambat: "kehadiran.statusTerlambat",
  izin: "kehadiran.statusIzin",
  sakit: "kehadiran.statusSakit",
  alpa: "kehadiran.statusAlpa",
  lembur: "kehadiran.statusLembur",
};

/** Label jenis pengajuan izin/cuti. */
const LABEL_JENIS_IZIN: Record<string, KunciTeks> = {
  izin: "kehadiran.jenisIzin",
  sakit: "kehadiran.statusSakit",
  cuti: "kehadiran.jenisCuti",
};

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
  const { t } = useBahasa();
  const kunciStatus = LABEL_STATUS_HADIR[row.status];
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
      status={
        <StatusText tone={statusTone}>
          {kunciStatus ? t(kunciStatus) : androidLabel(row.status)}
        </StatusText>
      }
      summary={
        <>
          <span className="tabular-nums">
            {t("kehadiran.logMasuk", { jam: formatTimestampTz(row.check_in_at, timezone) })}
            {row.check_out_at
              ? ` · ${t("kehadiran.logKeluar", { jam: formatTimestampTz(row.check_out_at, timezone) })}`
              : ""}
            {typeof row.work_duration_minutes === "number"
              ? ` · ${t("kehadiran.durasi", {
                  jam: Math.floor(row.work_duration_minutes / 60),
                  menit: row.work_duration_minutes % 60,
                })}`
              : ""}
            {typeof row.minutes_late === "number" && row.minutes_late > 0
              ? ` · ${t("kehadiran.telat", { menit: row.minutes_late })}`
              : ""}
            {typeof row.early_leave_minutes === "number" && row.early_leave_minutes > 0
              ? ` · ${t("kehadiran.pulangCepat", { menit: row.early_leave_minutes })}`
              : ""}
          </span>
          <StatusText tone={row.is_geofence_valid ? "emerald" : "red"}>
            {row.distance_m}m ·{" "}
            {row.is_geofence_valid ? t("kehadiran.dalamRadius") : t("kehadiran.luarRadius")}
          </StatusText>
        </>
      }
    >
      <p>
        {t("kehadiran.akurasiGps")}{" "}
        {row.accuracy_m !== null && row.accuracy_m !== undefined
          ? `±${row.accuracy_m} m`
          : t("kehadiran.tidakTersedia")}
      </p>
      <p>
        {t("kehadiran.sumberLokasi")}{" "}
        {row.location_source === "device_gps"
          ? t("kehadiran.gpsPerangkat")
          : t("kehadiran.lokasiTidakTersedia")}
      </p>
      {row.selfie_url ? (
        <a
          href={mediaUrl(row.selfie_url)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 text-[var(--lp-navy)]"
          aria-label={t("kehadiran.lihatFotoWajah", { nama: row.full_name })}
        >
          <img
            src={mediaUrl(row.selfie_url)}
            alt={t("kehadiran.fotoWajahNama", { nama: row.full_name })}
            className="h-10 w-10 rounded-[var(--lp-radius-control)] border border-[var(--lp-line)] object-cover"
          />
          <span className="underline">{t("kehadiran.fotoWajah")}</span>
        </a>
      ) : (
        <p>{t("kehadiran.tanpaFotoWajah")}</p>
      )}
      {row.corrected_by_name ? (
        <p>
          {t("kehadiran.koreksiOleh", {
            nama: row.corrected_by_name,
            catatan: row.correction_note ?? "",
          })}
        </p>
      ) : null}
      {canApprove ? (
        IS_ANDROID_BUILD ? (
          <AndroidActions
            actions={[
              {
                id: `correct-${row.id}`,
                label: t("kehadiran.koreksi"),
                icon: <Edit3 className="h-4 w-4" />,
                tone: "secondary",
                fullWidth: true,
                onClick: onCorrect,
              },
            ]}
          />
        ) : (
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={onCorrect}>
            <Edit3 className="h-3.5 w-3.5" />
            <span>{t("kehadiran.koreksi")}</span>
          </Button>
        )
      ) : null}
    </AndroidCompactItem>
  );
}

export default function AttendancePage() {
  const { t, locale } = useBahasa();
  const [logsOpen, setLogsOpen] = useState(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const absenParam = searchParams.get("absen");
  const [absenIntent, setAbsenIntent] = useState<"in" | "out" | null>(
    absenParam === "in" || absenParam === "out" ? absenParam : null,
  );
  const { user, sites, selectedCompanyId, selectedSiteId, timezone, can } = useAuth();
  const qc = useQueryClient();

  const [checkInOpen, setCheckInOpen] = useState(false);
  const [siteId, setSiteId] = useState("");
  const [deviceLocation, setDeviceLocation] = useState<DeviceLocation | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locationConsent, setLocationConsent] = useState(true);
  const [checkInError, setCheckInError] = useState<string | null>(null);
  const [checkInNotice, setCheckInNotice] = useState<string | null>(null);
  // Modul 3 — shift wajib dipilih sebelum absen masuk.
  const [shiftTerpilih, setShiftTerpilih] = useState<ShiftPilihan | null>(null);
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
  const [faceStatus, setFaceStatus] = useState<FaceStatus>("idle");
  const faceDetectBusyRef = useRef(false);
  /**
   * Kamera hanya dibuka sendiri SEKALI per kunjungan halaman.
   *
   * Tanpa penanda ini, menutup kamera akan langsung membukanya lagi dan
   * petugas terkurung — tidak bisa melihat riwayat atau mengganti shift.
   */
  const kameraOtomatisRef = useRef(false);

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
      setLocationError(error instanceof Error ? error.message : t("kehadiran.gagalLokasi"));
    } finally {
      setLocationLoading(false);
    }
  };

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraActive(false);
    setFaceStatus("idle");
  };

  const closeFaceOverlay = () => {
    stopCamera();
    setFrozenPreview(null);
  };

  const startCamera = async () => {
    if (!IS_ANDROID_BUILD) return;
    setFrozenPreview(null);
    setCheckInError(null);
    setFaceStatus("loading");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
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
      setFaceStatus("error");
      setCheckInError(t("kehadiran.kameraGagalBuka"));
    }
  };

  // Sembunyikan menu bawah (Peta, Beranda, Profil) selama kamera Face ID
  // terbuka agar tidak menutupi tombol ambil foto / pratinjau.
  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    const open = cameraActive || Boolean(frozenPreview);
    if (open) {
      document.body.dataset.faceCamera = "open";
    } else {
      delete document.body.dataset.faceCamera;
    }
    return () => {
      delete document.body.dataset.faceCamera;
    };
  }, [cameraActive, frozenPreview]);

  // Pasang stream ke elemen video setelah overlay full screen dirender.
  useEffect(() => {
    if (!cameraActive || frozenPreview) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    void video.play().catch(() => {});
  }, [cameraActive, frozenPreview]);

  // Deteksi wajah langsung pada frame kamera (overlay Face ID).
  useEffect(() => {
    if (!IS_ANDROID_BUILD || !cameraActive || frozenPreview) return;
    let stopped = false;

    const tick = async () => {
      if (stopped || faceDetectBusyRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      faceDetectBusyRef.current = true;
      try {
        const presence = await detectFacePresence(video);
        if (stopped) return;
        if (presence.count === 0) setFaceStatus("no-face");
        else if (presence.count > 1) setFaceStatus("multiple");
        else setFaceStatus("detected");
      } catch {
        if (!stopped) setFaceStatus("error");
      } finally {
        faceDetectBusyRef.current = false;
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 900);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [cameraActive, frozenPreview]);

  const handleInlineCheckIn = async (modeOverride?: "in" | "out") => {
    if (inlineBusy) return;
    setInlineBusy(true);
    setCheckInError(null);
    setCheckInNotice(null);
    try {
      const mode = modeOverride ?? absenIntent ?? (hasActiveSession ? "out" : "in");
      if (faceStatus !== "detected") {
        throw new Error(
          faceStatus === "multiple"
            ? t("absen.multiWajah")
            : faceStatus === "error"
              ? t("absen.faceBelumSiap")
              : t("absen.wajahBelum"),
        );
      }
      // ensure GPS
      let loc = deviceLocation;
      if (!loc) {
        loc = await getCurrentDeviceLocation();
        setDeviceLocation(loc);
      }
      // snapshot frame
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) throw new Error(t("kehadiran.kameraBelumSiap"));
      const w = video.videoWidth || 320;
      const h = video.videoHeight || 320;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(video, 0, 0, w, h);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.85);

      // Hitung embedding wajah SEBELUM unggah & sebelum kamera dibekukan,
      // agar kegagalan deteksi tidak meninggalkan foto yatim di server dan
      // pengguna bisa langsung mencoba lagi dengan kamera yang masih aktif.
      const embedding = mode === "in" ? await validateFaceFrame(canvas) : null;
      setFrozenPreview(dataUrl);

      // convert to blob
      const blob = await (await fetch(dataUrl)).blob();
      const site = siteId || String(selectedSiteId ?? sites[0]?.id ?? "");
      const waktuAbsen = new Date();

      /*
        Absen offline: tanpa sinyal, absen disimpan di HP beserta selfie,
        embedding wajah, GPS, dan WAKTU ASLI-nya, lalu dikirim otomatis saat
        online. Server tetap memverifikasi wajah, shift, dan umur absen.
      */
      const simpanOffline = async (selfieRef: string | null) => {
        if (mode === "out" && !hasActiveSession) throw new Error(t("kehadiran.keluarHanyaSetelahMasuk"));
        if (mode === "in") {
          if (hasActiveSession || hasCheckedOutToday) throw new Error(t("kehadiran.masukSudahTercatat"));
          if (!Number(site)) throw new Error(t("kehadiran.siteBelumTersedia"));
          if (!shiftTerpilih) throw new Error(t("kehadiran.pilihShiftSebelumMasuk"));
        }
        const ref = selfieRef ?? (await simpanFotoLokal(blob));
        tambahAbsenTertunda({
          id: `absen-${waktuAbsen.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
          userId: user!.id,
          jenis: mode === "in" ? "masuk" : "pulang",
          waktu: waktuAbsen.toISOString(),
          siteId: Number(site) || 0,
          shiftId: mode === "in" ? shiftTerpilih?.id ?? null : null,
          shiftNama: mode === "in" ? shiftTerpilih?.nama ?? null : null,
          lat: loc!.lat,
          lng: loc!.lng,
          accuracyM: loc!.accuracyM,
          biometricConsent: locationConsent,
          faceEmbedding: embedding,
          selfie: ref,
        });
        const jam = waktuAbsen.toLocaleTimeString(locale === "en" ? "en-GB" : "id-ID", {
          hour: "2-digit",
          minute: "2-digit",
        });
        setCheckInNotice(
          mode === "in"
            ? t("kehadiran.masukOffline", { shift: shiftTerpilih?.nama ?? "", jam })
            : t("kehadiran.pulangOffline", { jam }),
        );
        setAbsenIntent(null);
        setShiftTerpilih(null);
        stopCamera();
        window.dispatchEvent(new Event("attendance:changed"));
      };

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        await simpanOffline(null);
        return;
      }

      let selfieUrlVal: string | undefined;
      try {
        const formData = new FormData();
        formData.append("photos", blob, "selfie.jpg");
        const up = await apiFetch<{ urls: string[] }>("/api/uploads", { method: "POST", body: formData });
        selfieUrlVal = up.urls?.[0];
      } catch (error) {
        if (apakahGalatJaringan(error)) {
          await simpanOffline(null);
          return;
        }
        throw error;
      }
      if (!selfieUrlVal) throw new Error(t("kehadiran.tanpaUrlFoto"));

      if (mode === "out") {
        if (!hasActiveSession) {
          throw new Error(t("kehadiran.keluarHanyaSetelahMasuk"));
        }
        try {
          await apiFetch("/api/attendance/check-out", {
            method: "POST",
            body: JSON.stringify({
              lat: loc.lat,
              lng: loc.lng,
              accuracyM: loc.accuracyM,
              selfieUrl: selfieUrlVal,
            }),
          });
        } catch (error) {
          if (apakahGalatJaringan(error)) {
            await simpanOffline(selfieUrlVal);
            return;
          }
          throw error;
        }
        setCheckInNotice(
          t("absen.pulangTercatat"),
        );
        setFrozenPreview(dataUrl);
        setAbsenIntent(null);
        stopCamera();
        window.dispatchEvent(new Event("attendance:changed"));
        qc.invalidateQueries({ queryKey: ["attendance"] });
        return;
      }

      if (hasActiveSession || hasCheckedOutToday) {
        throw new Error(t("kehadiran.masukSudahTercatat"));
      }

      if (!Number(site)) throw new Error(t("kehadiran.siteBelumTersedia"));
      // Modul 3 — shift wajib dipilih. Server juga menolak bila tidak dikirim,
      // tapi dicegah di sini agar petugas tidak kehilangan foto selfie-nya.
      if (!shiftTerpilih) {
        throw new Error(t("kehadiran.pilihShiftSebelumMasuk"));
      }
      // Embedding dicocokkan dengan biometrik terdaftar di server.
      let result: {
        distanceM: number;
        isGeofenceValid: boolean;
        warning: string | null;
        status?: string;
        menitTerlambat?: number;
        shift?: { kode: string; nama: string; jamMulai: string; jamSelesai: string };
      };
      try {
        result = await apiFetch<typeof result>("/api/attendance/check-in", {
        method: "POST",
        body: JSON.stringify({
          siteId: Number(site),
          shiftId: shiftTerpilih.id,
          lat: loc.lat,
          lng: loc.lng,
          accuracyM: loc.accuracyM,
          biometricConsent: locationConsent,
          selfieUrl: selfieUrlVal,
          faceEmbedding: embedding,
        }),
        });
      } catch (error) {
        if (apakahGalatJaringan(error)) {
          await simpanOffline(selfieUrlVal);
          return;
        }
        throw error;
      }
      // Status terlambat/hadir dihitung SERVER terhadap jam shift; ditampilkan
      // apa adanya supaya petugas tahu sejak awal, bukan baru tahu di slip gaji.
      const labelShift = result.shift
        ? t("kehadiran.labelShift", {
            nama: result.shift.nama,
            mulai: result.shift.jamMulai,
            selesai: result.shift.jamSelesai,
          })
        : "";
      setCheckInNotice(
        result.warning ||
          t("kehadiran.masukTercatatDetail", { shift: labelShift, jarak: result.distanceM }),
      );
      setFrozenPreview(dataUrl);
      setAbsenIntent(null);
      setShiftTerpilih(null);
      stopCamera();
      // Sinkronkan hook tracking agar lokasi langsung dikirim selama shift.
      window.dispatchEvent(new Event("attendance:changed"));
      qc.invalidateQueries({ queryKey: ["attendance"] });
      qc.invalidateQueries({ queryKey: ["shift-pilihan"] });
    } catch (error) {
      setCheckInError(error instanceof Error ? error.message : t("kehadiran.gagalCheckIn"));
      setFrozenPreview(null);
      // Overlay kamera menutupi pesan error di halaman: tutup kamera supaya
      // pesan terlihat, pengguna bisa membuka kembali untuk mencoba lagi.
      stopCamera();
    } finally {
      setInlineBusy(false);
    }
  };

  const uploadSelfie = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setSelfieError(null);
    setFaceEmbedding(null);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setSelfieError(t("kehadiran.formatFoto"));
      event.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setSelfieError(t("kehadiran.ukuranFoto"));
      event.target.value = "";
      return;
    }

    setSelfieUploading(true);
    try {
      // Hitung embedding wajah dari foto untuk verifikasi server.
      const imageUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error(t("kehadiran.gagalBacaFoto")));
          el.src = imageUrl;
        });
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error(t("kehadiran.canvasTidakTersedia"));
        ctx.drawImage(img, 0, 0);
        const embedding = await validateFaceFrame(canvas);
        setFaceEmbedding(embedding);
      } finally {
        URL.revokeObjectURL(imageUrl);
      }

      const formData = new FormData();
      formData.append("photos", await kompresFoto(file), namaFotoJpg(file, "selfie.jpg"));
      const result = await apiFetch<{ urls: string[] }>("/api/uploads", {
        method: "POST",
        body: formData,
      });
      if (!result.urls?.length) {
        throw new Error(t("kehadiran.tanpaUrlFoto"));
      }
      setSelfieUrl(result.urls[0]);
    } catch (error) {
      setSelfieUrl(null);
      setFaceEmbedding(null);
      setSelfieError(
        error instanceof Error ? error.message : t("kehadiran.gagalProsesFoto"),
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
    setFaceEmbedding(null);
  };

  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    // Kamera tidak lagi dibuka otomatis penuh saat halaman dimuat; pengguna
    // menekan tombol Face ID agar tidak terkejut oleh overlay full screen.
    if (!deviceLocation && !locationLoading) void captureLocation();
    void preloadFaceModels();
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
  // Tanggal memakai WIB (bukan UTC) dan sesi shift malam kemarin ikut dihitung.
  const todayStr = jakartaDateIso();
  const {
    log: myTodayLog,
    hasActiveSession: sesiAktifServer,
    hasCheckedOutToday: sudahPulangServer,
  } = findMyAttendance(data?.logs, user?.id);

  /*
    Absen offline: status tombol masuk/pulang harus tetap benar walau server
    tidak terjangkau. Urutan sumber: absen yang masih di antrean HP → data
    server → status terakhir yang tersimpan di HP.
  */
  const antreanOffline = useAntreanOffline();
  const absenTertundaSaya = antreanOffline.absen.filter((a) => a.userId === user?.id);
  const statusLokal = statusAbsenEfektif(user?.id, todayStr);
  const pakaiLokal = absenTertundaSaya.length > 0 || (!data && statusLokal);
  const hasActiveSession = pakaiLokal && statusLokal ? statusLokal.aktif : sesiAktifServer;
  const hasCheckedOutToday = pakaiLokal && statusLokal ? statusLokal.pulang : sudahPulangServer;

  // Begitu absen tertunda terkirim (sinkron dari layout), muat ulang data
  // server supaya tombol & kartu shift menampilkan hasil sebenarnya.
  const jumlahTertunda = absenTertundaSaya.length;
  const jumlahTertundaSebelum = useRef(jumlahTertunda);
  useEffect(() => {
    if (jumlahTertunda < jumlahTertundaSebelum.current) {
      qc.invalidateQueries({ queryKey: ["attendance"] });
      qc.invalidateQueries({ queryKey: ["shift-pilihan"] });
    }
    jumlahTertundaSebelum.current = jumlahTertunda;
  }, [jumlahTertunda, qc]);

  // Simpan status terakhir dari server agar tetap tersedia saat offline.
  useEffect(() => {
    if (!data || !user?.id) return;
    simpanStatusAbsen({
      userId: user.id,
      aktif: sesiAktifServer,
      pulang: sudahPulangServer,
      tanggal: todayStr,
    });
  }, [data, user?.id, sesiAktifServer, sudahPulangServer, todayStr]);

  // Deep-link dari Beranda/Peta: /dashboard/attendance?absen=in|out.
  // Hanya menandai niat absen; kamera tetap dibuka lewat tombol Face ID
  // agar halaman tidak langsung memicu kamera penuh saat dimuat.
  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    if (absenParam !== "in" && absenParam !== "out") return;
    setAbsenIntent(absenParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absenParam]);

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

  const jadwalSaya = useJadwalSaya(user?.id);
  const jadwalSayaHariIni = (jadwalSaya.data?.jadwal ?? []).find((j) => j.roster_date === todayStr);
  const myTodayRoster =
    (shiftsData?.rosters || []).find((r) => r.user_id === user?.id && r.roster_date === todayStr) ??
    (jadwalSayaHariIni
      ? {
          user_id: user?.id ?? 0,
          shift_name: jadwalSayaHariIni.shift_name,
          start_time: jadwalSayaHariIni.start_time,
          end_time: jadwalSayaHariIni.end_time,
          roster_date: jadwalSayaHariIni.roster_date,
          site_name: jadwalSayaHariIni.site_name ?? "",
        }
      : undefined);

  const checkInMutation = useMutation({
    mutationFn: () => {
      if (!deviceLocation) {
        return Promise.reject(new Error(t("kehadiran.lokasiBelumTersedia")));
      }
      if (!selfieUrl) {
        return Promise.reject(new Error(t("kehadiran.fotoBelumDiambil")));
      }
      if (!faceEmbedding || faceEmbedding.length !== 128) {
        return Promise.reject(new Error(t("kehadiran.wajahTidakTerdeteksiFoto")));
      }
      // Modul 3 — shift wajib dipilih di jalur ini juga.
      if (!shiftTerpilih) {
        return Promise.reject(
          new Error(t("kehadiran.pilihShiftSebelumMasuk")),
        );
      }
      return apiFetch<{
        distanceM: number;
        isGeofenceValid: boolean;
        warning: string | null;
        shift?: { kode: string; nama: string; jamMulai: string; jamSelesai: string };
      }>("/api/attendance/check-in", {
        method: "POST",
        body: JSON.stringify({
          siteId: Number(siteId),
          shiftId: shiftTerpilih.id,
          lat: deviceLocation.lat,
          lng: deviceLocation.lng,
          accuracyM: deviceLocation.accuracyM,
          biometricConsent: locationConsent,
          selfieUrl,
          faceEmbedding,
        }),
      });
    },
    onSuccess: (result) => {
      setCheckInError(null);
      const labelShift = result.shift
        ? t("kehadiran.labelShift", {
            nama: result.shift.nama,
            mulai: result.shift.jamMulai,
            selesai: result.shift.jamSelesai,
          })
        : "";
      setCheckInNotice(
        result.warning ||
          t("kehadiran.masukTercatatDetail", { shift: labelShift, jarak: result.distanceM }),
      );
      setCheckInOpen(false);
      setSelfieUrl(null);
      setSelfieError(null);
      setShiftTerpilih(null);
      qc.invalidateQueries({ queryKey: ["attendance"] });
      qc.invalidateQueries({ queryKey: ["shift-pilihan"] });
    },
    onError: (err) => setCheckInError(err instanceof Error ? err.message : t("kehadiran.gagalCheckIn")),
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

  /**
   * Tujuh hari ke depan.
   *
   * Modul 4: hari tanpa roster ditandai "Belum dijadwalkan", BUKAN "Libur".
   * Keduanya berbeda arti — libur adalah keputusan, belum dijadwalkan adalah
   * pekerjaan admin yang belum selesai. Menyebutnya libur membuat satpam
   * merasa bebas padahal jadwalnya hanya belum dibuat.
   *
   * Modul 5: tanggal dihitung dari tanggal Jakarta (bukan jam HP yang bisa
   * bergeser zona) dan nama hari/bulan diambil dari tanggal-id.ts.
   */
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const iso = tambahHari(jakartaDateIso(), i);
    const roster = myWeekRosters.find((r) => r.roster_date === iso);
    // Bahasa Inggris: nama hari/bulan dari Intl; Bahasa Indonesia tetap dari tanggal-id.ts.
    const label =
      locale === "id-ID"
        ? labelTanggalDenganHari(iso).replace(/ \d{4}$/, "")
        : new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
    if (roster) {
      const tone = i === 0 ? "green" : "blue";
      return { d: label, status: roster.shift_name, tone };
    }
    return { d: label, status: t("absen.belumDijadwalkan"), tone: "neutral" };
  });

  const canApprove = Boolean(user && can("attendance.approve"));

  const faceMode = absenIntent ?? (hasActiveSession ? "out" : "in");
  const faceActionLabel = faceMode === "out" ? t("beranda.absenKeluar") : t("beranda.absenMasuk");
  const faceBlocked =
    faceMode === "out" ? !hasActiveSession : hasActiveSession || hasCheckedOutToday;
  /** Absen masuk tanpa shift pasti ditolak server, jadi rana dimatikan. */
  const shiftBelumDipilih = faceMode === "in" && !shiftTerpilih;
  const faceReady =
    faceStatus === "detected" && !inlineBusy && !faceBlocked && !shiftBelumDipilih;
  const faceHint =
    faceStatus === "loading"
      ? t("absen.menyiapkanFace")
      : faceStatus === "detected"
        ? t("absen.wajahTerdeteksi")
        : faceStatus === "multiple"
          ? t("absen.multiWajah")
          : faceStatus === "error"
            ? t("absen.faceGagal")
            : faceStatus === "no-face"
              ? t("absen.posisikanWajah")
              : t("absen.membukaKamera");
  const faceChipLabel =
    faceStatus === "detected"
      ? t("absen.chipAktif")
      : faceStatus === "loading"
        ? t("absen.chipMemuat")
        : faceStatus === "multiple"
          ? t("absen.chipMulti")
          : faceStatus === "error"
            ? t("absen.chipError")
            : faceStatus === "no-face"
              ? t("absen.chipMencari")
              : "Face ID";

  /**
   * Kamera Face ID dibuka SENDIRI saat layar absensi dibuka.
   *
   * Sebelumnya tombol "Buka Kamera Face ID" berada di bawah kartu shift dan
   * daftar pilih shift, jadi petugas harus menggulir dulu setiap kali absen.
   * Syaratnya dijaga agar tidak mengganggu:
   *  - hanya di APK;
   *  - hanya bila memang ada yang perlu diabsen (faceBlocked = false);
   *  - untuk absen masuk, shift harus sudah terpilih (Modul 3 tetap berlaku);
   *  - hanya sekali per kunjungan, sehingga menutup kamera tidak membukanya
   *    lagi dan riwayat tetap bisa dibaca.
   */
  useEffect(() => {
    const boleh = bolehBukaKameraOtomatis({
      apk: IS_ANDROID_BUILD,
      sudahOtomatis: kameraOtomatisRef.current,
      kameraTerbuka: cameraActive,
      adaPreview: Boolean(frozenPreview),
      terkunci: faceBlocked,
      mode: faceMode,
      adaShift: Boolean(shiftTerpilih),
    });
    if (!boleh) return;
    kameraOtomatisRef.current = true;
    void startCamera();
    // startCamera dibuat ulang tiap render; yang menentukan kapan efek ini
    // berjalan adalah keadaan absensi di bawah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [faceBlocked, faceMode, shiftTerpilih, cameraActive, frozenPreview]);

  return (    <div className="space-y-6">
      {IS_ANDROID_BUILD ? (
        <div className="lp-attendance-shell">
          {/* Top app bar */}
          <header className="lp-attendance-topbar">
            <button
              type="button"
              className="lp-attendance-back"
              aria-label={t("umum.kembali")}
              onClick={() => navigate(MENU_HOME_PATH)}
            >
              <ArrowLeft aria-hidden="true" />
            </button>
            <h1 className="lp-attendance-title">{t("absen.judul")}</h1>
            <span className="lp-attendance-gps">
              <span className="lp-attendance-gps-dot" aria-hidden="true" />
              {t("absen.gpsTerkunci")}
            </span>
          </header>

          {/*
            Shift hari ini.
            Sebelumnya kartu ini menampilkan nilai contoh yang ditulis di kode
            ("Shift Siang 07:00 - 19:00 WIB", "12m dari Pos") ketika jadwal
            tidak ditemukan — angka itu tidak pernah benar. Sekarang isinya
            hanya data nyata, dan bila belum ada jadwal dinyatakan apa adanya.
          */}
          <div className="lp-attendance-shift-card">
            <div className="lp-attendance-shift-head">
              <span className="lp-attendance-shift-label">
                {hasActiveSession ? t("absen.sedangBertugas") : t("absen.shiftHariIni")}
              </span>
              <span className="lp-attendance-shift-site">
                {myTodayLog?.site_name || myTodayRoster?.site_name || "-"}
              </span>
            </div>
            <p className="lp-attendance-shift-time">
              {myTodayLog?.shift_name
                ? `${myTodayLog.shift_name} ${myTodayLog.shift_start_time ?? ""}${
                    myTodayLog.shift_end_time ? ` - ${myTodayLog.shift_end_time}` : ""
                  } ${timezone}`
                : myTodayRoster
                  ? `${myTodayRoster.shift_name} ${myTodayRoster.start_time} - ${myTodayRoster.end_time} ${timezone}`
                  : t("absen.belumDijadwalkan")}
            </p>
            <div className="lp-attendance-progress-meta">
              <span>
                {myTodayLog?.status === "terlambat"
                  ? myTodayLog.minutes_late
                    ? t("absen.terlambatMenit", { menit: myTodayLog.minutes_late })
                    : t("absen.terlambat")
                  : myTodayLog?.check_in_at
                    ? t("absen.tepatWaktu")
                    : t("beranda.belumMasuk")}
              </span>
              {myTodayLog?.distance_m !== undefined && myTodayLog?.distance_m !== null ? (
                <span>
                  {myTodayLog.is_geofence_valid
                    ? t("absen.dalamRadius", { jarak: myTodayLog.distance_m })
                    : t("absen.luarRadius", { jarak: myTodayLog.distance_m })}
                </span>
              ) : null}
            </div>
          </div>

          {/* Jadwal absen saya: hasil import / jadwal + tukar shift yang disetujui. */}
          <JadwalAbsenSaya
            userId={user?.id}
            onLihatSemua={
              can("shifts.view") || can("shifts.swap") || can("shifts.manage")
                ? () => navigate("/dashboard/shifts")
                : undefined
            }
          />

          {/* Absen offline yang menunggu dikirim / ditolak server. */}
          {absenTertundaSaya.length > 0 && (
            <div className="lp-absen-antrean" role="status">
              <span>
                {t("kehadiran.antreanAbsen", { jumlah: absenTertundaSaya.length })}
              </span>
              <button
                type="button"
                disabled={antreanOffline.sedangSinkron}
                onClick={() =>
                  void sinkronkanAntrean(user?.id).then(() =>
                    qc.invalidateQueries({ queryKey: ["attendance"] }),
                  )
                }
              >
                {t("kehadiran.kirimSekarang")}
              </button>
            </div>
          )}
          {antreanOffline.galat.length > 0 && (
            <div className="lp-absen-antrean is-galat" role="alert">
              <div>
                <strong>{t("kehadiran.galatAntrean")}</strong>
                <ul>
                  {antreanOffline.galat.slice(0, 5).map((g) => (
                    <li key={g.waktu + g.judul}>
                      {g.judul}: {g.pesan}
                    </li>
                  ))}
                </ul>
              </div>
              <button type="button" onClick={hapusGalatAntrean}>
                {t("kehadiran.tutup")}
              </button>
            </div>
          )}

          {/* Modul 3 — shift WAJIB dipilih sebelum absen masuk. */}
          {!hasActiveSession && !hasCheckedOutToday && (
            <PilihShift
              siteId={Number(siteId) || selectedSiteId || sites[0]?.id || null}
              terpilih={shiftTerpilih?.id ?? null}
              onPilih={setShiftTerpilih}
            />
          )}

          {/*
            Face ID — KARTU KETERANGAN SAJA, tanpa tombol sendiri.

            Dulu kartu ini punya tombol "Buka Kamera Face ID", sementara ada
            tombol kedua melayang di bawah layar ("Buka Kamera Absen Masuk").
            Keduanya memanggil startCamera() yang sama persis, jadi di layar
            tampak dua tombol kamera dengan nama berbeda untuk satu pekerjaan.
            Tombol kartu ini berada di bawah kartu shift DAN daftar pilih
            shift, jadi untuk memakainya petugas harus menggulir dulu; tombol
            yang melayang memang terjangkau, tetapi karena posisinya mengambang
            di tengah layar ia menutupi kartu "Pilih Shift" di belakangnya.

            Sekarang tombolnya SATU, di bilah bawah layar: selalu terjangkau
            ibu jari tanpa menggulir, dan karena bilahnya menempel tepat di
            atas menu bawah (bukan mengambang di tengah), tidak ada kartu yang
            tertimpa.
          */}
          <div className="lp-attendance-faceid">
            <div className="lp-attendance-faceid-head">
              <span className="lp-attendance-faceid-icon" aria-hidden="true">
                <Camera />
              </span>
              <div>
                <strong>{t("absen.faceJudul")}</strong>
                <small>{t("absen.faceSub")}</small>
              </div>
              <span className="lp-attendance-faceid-badge">{t("absen.badgeAktif")}</span>
            </div>
            <p className="lp-attendance-faceid-note">
              {t("absen.faceCatatan")}
            </p>
          </div>

          {/*
            Satu-satunya tombol pembuka kamera. Kamera memang terbuka sendiri
            saat layar absensi dibuka, tetapi setelah ditutup petugas harus
            bisa membukanya lagi TANPA menggulir.
          */}
          {!cameraActive && !frozenPreview && !faceBlocked ? (
            <div className="lp-attendance-faceid-sticky">
              <button
                type="button"
                className="lp-attendance-faceid-btn"
                onClick={() => void startCamera()}
              >
                <Camera aria-hidden="true" />
                <span>
                  {faceMode === "out" ? t("absen.bukaKameraKeluar") : t("absen.bukaKameraMasuk")}
                </span>
              </button>
            </div>
          ) : null}

          {cameraActive || frozenPreview ? (
            <div
              className="lp-face-fullscreen"
              role="dialog"
              aria-modal="true"
              aria-label={t("absen.kameraLabel")}
            >
              {frozenPreview ? (
                <img
                  src={frozenPreview}
                  alt={t("absen.fotoTerkunciAlt")}
                  className="lp-face-fullscreen-media is-frozen"
                />
              ) : (
                <video
                  ref={videoRef}
                  className="lp-face-fullscreen-media"
                  autoPlay
                  muted
                  playsInline
                />
              )}
              <canvas ref={canvasRef} style={{ display: "none" }} />
              <div className="lp-face-overlay">
                <div className="lp-face-top">
                  <button
                    type="button"
                    className="lp-face-close"
                    onClick={closeFaceOverlay}
                    aria-label={t("absen.tutupKamera")}
                  >
                    <X aria-hidden="true" />
                  </button>
                  <span className={`lp-face-chip is-${faceStatus}`}>
                    <Camera aria-hidden="true" />
                    {frozenPreview ? t("absen.fotoTerkunci") : faceChipLabel}
                  </span>
                  {/* Shift yang akan tercatat ditampilkan di dalam kamera,
                      supaya petugas tahu persis apa yang sedang diabsen. */}
                  {shiftTerpilih && !frozenPreview ? (
                    <span className="lp-face-chip is-shift">
                      {shiftTerpilih.nama} {shiftTerpilih.jamMulai}-{shiftTerpilih.jamSelesai}
                    </span>
                  ) : null}
                </div>

                <div className="lp-face-guide-wrap">
                  {!frozenPreview ? (
                    <div className={`lp-face-oval is-${faceStatus}`} aria-hidden="true" />
                  ) : (
                    <div className="lp-face-verified-mark" aria-hidden="true">
                      <Check />
                    </div>
                  )}
                  <p className={`lp-face-hint is-${frozenPreview ? "detected" : faceStatus}`}>
                    {frozenPreview ? t("absen.berhasilDiproses") : faceHint}
                  </p>
                  {frozenPreview && checkInNotice ? (
                    <p className="lp-face-notice">{checkInNotice}</p>
                  ) : null}
                </div>

                <div className="lp-face-bottom">
                  <p className="lp-face-location">
                    {deviceLocation
                      ? `${deviceLocation.lat.toFixed(6)}, ${deviceLocation.lng.toFixed(6)} · ±${Math.round(deviceLocation.accuracyM ?? 0)}m`
                      : t("absen.mengambilGps")}
                  </p>
                  {frozenPreview ? (
                    <div className="lp-face-actions">
                      <button
                        type="button"
                        className="is-secondary"
                        onClick={() => void startCamera()}
                      >
                        {t("absen.ulangi")}
                      </button>
                      <button type="button" onClick={closeFaceOverlay}>
                        {t("absen.selesai")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="lp-face-shutter"
                      disabled={!faceReady}
                      onClick={() => void handleInlineCheckIn(faceMode)}
                    >
                      {inlineBusy
                        ? t("absen.memproses")
                        : faceBlocked
                          ? faceMode === "out"
                            ? t("absen.belumMasukKapital")
                            : t("absen.sudahHariIni")
                          : t("absen.ambilDan", { aksi: faceActionLabel })}
                    </button>
                  )}
                  {!frozenPreview && shiftBelumDipilih && !faceBlocked ? (
                    <p className="lp-face-blocked">
                      {t("absen.pilihShiftKamera")}
                    </p>
                  ) : null}
                  {!frozenPreview && faceBlocked ? (
                    <p className="lp-face-blocked">
                      {faceMode === "out"
                        ? t("absen.keluarSetelahMasuk")
                        : t("absen.masukTercatat")}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* Consent UU PDP */}
          <label className="lp-attendance-consent">
            <input
              type="checkbox"
              checked={locationConsent}
              onChange={(e) => setLocationConsent(e.target.checked)}
            />
            <span>{t("absen.persetujuan")}</span>
          </label>

          {/* Status presensi */}
          <div className="lp-attendance-status-row">
            <span className="lp-attendance-badge">
              {t("absen.masukLabel")}{" "}
              {myTodayLog?.check_in_at
                ? new Date(myTodayLog.check_in_at).toLocaleTimeString(locale, {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: timezone === "WIB" ? "Asia/Jakarta" : timezone === "WITA" ? "Asia/Makassar" : "Asia/Jayapura",
                  }) + " " + timezone + ` (${myTodayLog.status === "terlambat" ? t("absen.terlambat") : t("absen.tepatWaktu")})`
                : "-"}
            </span>
            <span className="lp-attendance-badge">
              {hasCheckedOutToday
                ? `${t("absen.pulangLabel")} ${new Date(myTodayLog!.check_out_at as string).toLocaleTimeString(locale, {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: timezone === "WIB" ? "Asia/Jakarta" : timezone === "WITA" ? "Asia/Makassar" : "Asia/Jayapura",
                  })} ${timezone}`
                : hasActiveSession
                  ? t("absen.statusBertugas")
                  : t("absen.statusBelum")}
            </span>
          </div>

          {checkInNotice ? <p className="lp-attendance-notice" role="status">{checkInNotice}</p> : null}
          {checkInError ? <p className="lp-attendance-error" role="alert">{checkInError}</p> : null}

          {/* Aksi: absen masuk dan keluar dipisah */}
          <div className="lp-attendance-dual">
            <button
              type="button"
              className="lp-attendance-btn-in"
              onClick={() => {
                setAbsenIntent("in");
                void startCamera();
              }}
              disabled={
                inlineBusy ||
                hasActiveSession ||
                hasCheckedOutToday ||
                // Modul 3 — kamera tidak dibuka sebelum shift dipilih, supaya
                // petugas tidak selfie dulu lalu ditolak server.
                !shiftTerpilih
              }
              aria-describedby="absen-masuk-hint"
            >
              <span className="lp-attendance-dual-title">
                {inlineBusy && absenIntent === "in" ? t("absen.memproses") : t("beranda.absenMasuk")}
              </span>
              <span id="absen-masuk-hint" className="lp-attendance-dual-hint">
                {hasActiveSession || hasCheckedOutToday
                  ? t("absen.sudahMasukHariIni")
                  : !shiftTerpilih
                    ? t("absen.pilihShiftAtas")
                    : t("absen.verifikasiWajah", { shift: shiftTerpilih.nama })}
              </span>
            </button>
            <button
              type="button"
              className="lp-attendance-btn-out"
              onClick={() => {
                setAbsenIntent("out");
                void startCamera();
              }}
              disabled={inlineBusy || !hasActiveSession}
              aria-describedby="absen-keluar-hint"
            >
              <span className="lp-attendance-dual-title">
                {inlineBusy && absenIntent === "out" ? t("absen.memproses") : t("beranda.absenKeluar")}
              </span>
              <span id="absen-keluar-hint" className="lp-attendance-dual-hint">
                {hasCheckedOutToday
                  ? t("absen.hariIniSelesai")
                  : hasActiveSession
                    ? t("absen.aktifDimana")
                    : t("beranda.belumMasuk")}
              </span>
            </button>
          </div>
          <button
            type="button"
            className="lp-attendance-btn-secondary"
            onClick={() => setLeaveOpen(true)}
          >
            {t("absen.ajukanIzin")}
          </button>

          {/* Jadwal sepekan */}
          <div className="lp-attendance-week">
            <p className="lp-attendance-week-title">{t("absen.jadwalSepekan")}</p>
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
              {t("kehadiran.judulWeb")}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              {t("kehadiran.subWeb")}
            </p>
          </div>
        {can("attendance.self") &&
          (IS_ANDROID_BUILD ? (
            <AndroidActions
              className="w-full"
              actions={[
                {
                  id: "check-in",
                  label: t("kehadiran.checkIn"),
                  icon: <UserCheck className="h-4 w-4" />,
                  tone: "primary",
                  onClick: () => setCheckInOpen(true),
                },
                {
                  id: "leave",
                  label: t("kehadiran.izinCuti"),
                  icon: <CalendarClock className="h-4 w-4" />,
                  tone: "secondary",
                  onClick: () => setLeaveOpen(true),
                },
              ]}
            />
          ) : (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setLeaveOpen(true)}>
                {t("kehadiran.ajukanIzinCuti")}
              </Button>
              <Button size="sm" onClick={() => setCheckInOpen(true)}>
                <UserCheck className="h-4 w-4" />
                <span>{t("kehadiran.checkInGpsFoto")}</span>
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
            <span><strong>{t("kehadiran.logKehadiran")}</strong><small>{t("kehadiran.jumlahCatatan", { jumlah: data?.logs.length || 0 })}</small></span><ChevronDown className={logsOpen ? "is-open" : ""} />
          </button>
          {logsOpen ? <AndroidCompactList label={t("kehadiran.daftarLog")}>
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
                {t("kehadiran.belumAdaLog")}
              </p>
            )}
          </AndroidCompactList> : null}
        </section>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t("kehadiran.logJudulWeb")}</CardTitle>
            <CardDescription>
              {t("kehadiran.logSubWeb")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {data?.logs?.length ? (
              <AndroidCompactList label={t("kehadiran.daftarLog")}>
                {data.logs.map((row) => (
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
                ))}
              </AndroidCompactList>
            ) : (
              <p className="py-5 text-center text-sm text-[var(--lp-ink-soft)]">
                {t("kehadiran.belumAdaLog")}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Leave Requests */}
      <Card>
        <CardHeader>
          <CardTitle>{IS_ANDROID_BUILD ? t("kehadiran.izinDanCuti") : t("kehadiran.pengajuanJudulWeb")}</CardTitle>
          <CardDescription>
            {IS_ANDROID_BUILD ? t("kehadiran.persetujuanDanru") : t("kehadiran.alurPersetujuan")}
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
                  {lv.full_name} ·{" "}
                  {(LABEL_JENIS_IZIN[lv.leave_type]
                    ? t(LABEL_JENIS_IZIN[lv.leave_type])
                    : lv.leave_type
                  ).toUpperCase()}
                </p>
                <p className="mt-0.5 text-[var(--lp-ink-soft)]">
                  {t("kehadiran.rentangIzin", { mulai: lv.start_date, selesai: lv.end_date })} — {lv.reason}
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
                      ? t("kehadiran.menunggu")
                      : t("kehadiran.menungguPersetujuan")
                    : lv.status === "approved"
                      ? t("kehadiran.disetujuiOleh", { nama: lv.reviewed_by_name ?? "" })
                      : t("kehadiran.ditolak")}
                </StatusText>
                {lv.status === "pending" && canApprove &&
                  (IS_ANDROID_BUILD ? (
                    <AndroidActions
                      className="w-full"
                      actions={[
                        {
                          id: `approve-${lv.id}`,
                          label: t("kehadiran.setujui"),
                          icon: <Check className="h-4 w-4" />,
                          tone: "primary",
                          onClick: () =>
                            leaveApproveMutation.mutate({ id: lv.id, status: "approved" }),
                        },
                        {
                          id: `reject-${lv.id}`,
                          label: t("kehadiran.tolak"),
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
                        <span>{t("kehadiran.setujui")}</span>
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
                        <span>{t("kehadiran.tolak")}</span>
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
        title={t("kehadiran.dialogCheckInJudul")}
        description={
          IS_ANDROID_BUILD
            ? t("kehadiran.dialogCheckInSubAndroid")
            : t("kehadiran.dialogCheckInSub")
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
              {IS_ANDROID_BUILD ? t("kehadiran.site") : t("kehadiran.pilihSite")}
            </label>
            <Select
              value={siteId}
              onChange={(e) => {
                setSiteId(e.target.value);
                // Shift berbeda per lokasi: pilihan lama tidak boleh ikut
                // terbawa saat lokasi diganti.
                setShiftTerpilih(null);
              }}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {t("kehadiran.opsiSite", { nama: s.name, radius: s.geofence_radius_m })}
                </option>
              ))}
            </Select>
          </div>

          {/* Modul 3 — shift WAJIB dipilih sebelum absen masuk. */}
          <PilihShift
            siteId={Number(siteId) || selectedSiteId || sites[0]?.id || null}
            terpilih={shiftTerpilih?.id ?? null}
            onPilih={setShiftTerpilih}
            aktif={checkInOpen}
          />

          <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{IS_ANDROID_BUILD ? t("kehadiran.lokasi") : t("kehadiran.lokasiPerangkat")}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void captureLocation()}
                disabled={locationLoading}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{locationLoading ? t("kehadiran.mencari") : t("kehadiran.ambilUlangLokasi")}</span>
              </Button>
            </div>
            {deviceLocation ? (
              <p className="mt-2 font-mono text-sm text-[var(--lp-ink-soft)]">
                <MapPin className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                {formatDeviceLocation(deviceLocation)}
              </p>
            ) : (
              <p className="mt-2 text-[var(--lp-ink-soft)]">
                {locationLoading ? t("kehadiran.mengambilKoordinat") : t("kehadiran.lokasiBelumAda")}
              </p>
            )}
            {locationError && (
              <p className="mt-2 text-sm text-[var(--lp-alert-ink)]">{locationError}</p>
            )}
          </div>
          <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {IS_ANDROID_BUILD ? t("kehadiran.fotoWajah") : t("kehadiran.fotoWajahKamera")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => selfieInputRef.current?.click()}
                disabled={selfieUploading}
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {selfieUploading
                    ? t("kehadiran.mengunggah")
                    : selfieUrl
                      ? t("kehadiran.ambilUlangFoto")
                      : t("kehadiran.ambilFoto")}
                </span>
              </Button>
            </div>
            <input
              ref={selfieInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="user"
              onChange={(event) => void uploadSelfie(event)}
              style={{ position: "absolute", opacity: 0, width: 0, height: 0, pointerEvents: "none" }}
              aria-label={t("kehadiran.ambilFotoAria")}
            />
            {selfieUrl ? (
              <div className="mt-3 flex items-center gap-3">
                <img
                  src={mediaUrl(selfieUrl)}
                  alt={t("kehadiran.pratinjauFotoAlt")}
                  className="h-16 w-16 rounded border border-[var(--lp-line)] object-cover"
                />
                <p className="text-sm text-[var(--lp-ink-soft)]">
                  {IS_ANDROID_BUILD ? t("kehadiran.fotoSiap") : t("kehadiran.fotoSiapWeb")}
                </p>
              </div>
            ) : (
              <p className="mt-2 text-[var(--lp-ink-soft)]">
                {IS_ANDROID_BUILD
                  ? t("kehadiran.ambilFotoBukti")
                  : t("kehadiran.ambilFotoBuktiWeb")}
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
              {t("kehadiran.persetujuanWeb")}
            </span>
          </label>
          {IS_ANDROID_BUILD ? (
            <AndroidActions
              className="pt-2"
              actions={[
                {
                  id: "checkin-cancel",
                  label: t("kehadiran.batal"),
                  tone: "secondary",
                  onClick: closeCheckIn,
                },
                {
                  id: "checkin-submit",
                  label: t("kehadiran.kirim"),
                  tone: "primary",
                  disabled:
                    !deviceLocation ||
                    !selfieUrl ||
                    !locationConsent ||
                    !siteId ||
                    // Modul 3 — shift wajib dipilih.
                    !shiftTerpilih ||
                    selfieUploading ||
                    checkInMutation.isPending,
                  onClick: () => checkInMutation.mutate(),
                },
              ]}
            />
          ) : (
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={closeCheckIn}>
                {t("kehadiran.batal")}
              </Button>
              <Button
                size="sm"
                onClick={() => checkInMutation.mutate()}
                disabled={
                  !deviceLocation ||
                  !selfieUrl ||
                  !locationConsent ||
                  !siteId ||
                  // Modul 3 — shift wajib dipilih.
                  !shiftTerpilih ||
                  selfieUploading ||
                  checkInMutation.isPending
                }
                title={!shiftTerpilih ? t("kehadiran.pilihShiftDulu") : undefined}
              >
                {t("kehadiran.kirimCheckIn")}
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
        title={IS_ANDROID_BUILD ? t("kehadiran.koreksiJudul") : t("kehadiran.koreksiJudulWeb")}
        description={t("kehadiran.personelNama", { nama: correctTarget?.full_name || "" })}
      >
        <div className="space-y-4 text-sm">
          <div>
            <label className="mb-1.5 block font-medium">
              {IS_ANDROID_BUILD ? t("kehadiran.statusBaru") : t("kehadiran.statusBaruWeb")}
            </label>
            <Select value={correctStatus} onChange={(e) => setCorrectStatus(e.target.value)}>
              <option value="hadir">{t("kehadiran.statusHadir")}</option>
              <option value="terlambat">{t("kehadiran.statusTerlambat")}</option>
              <option value="izin">{t("kehadiran.statusIzin")}</option>
              <option value="sakit">{t("kehadiran.statusSakit")}</option>
              <option value="alpa">{t("kehadiran.statusAlpa")}</option>
              <option value="lembur">{t("kehadiran.statusLembur")}</option>
            </Select>
          </div>
          <div>
            <label className="mb-1.5 block font-medium">
              {IS_ANDROID_BUILD ? t("kehadiran.alasan") : t("kehadiran.alasanKoreksiWeb")}
            </label>
            <Input
              placeholder={IS_ANDROID_BUILD ? t("kehadiran.contohKoreksi") : t("kehadiran.contohKoreksiWeb")}
              value={correctNote}
              onChange={(e) => setCorrectNote(e.target.value)}
            />
          </div>
          {IS_ANDROID_BUILD ? (
            <AndroidActions
              actions={[
                {
                  id: "correction-cancel",
                  label: t("kehadiran.batal"),
                  tone: "secondary",
                  onClick: () => setCorrectTarget(null),
                },
                {
                  id: "correction-save",
                  label: t("kehadiran.simpanKoreksi"),
                  tone: "primary",
                  disabled: correctNote.trim().length < 5,
                  onClick: () => correctMutation.mutate(),
                },
              ]}
            />
          ) : (
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setCorrectTarget(null)}>
                {t("kehadiran.batal")}
              </Button>
              <Button
                size="sm"
                onClick={() => correctMutation.mutate()}
                disabled={correctNote.trim().length < 5}
              >
                {t("kehadiran.simpanKoreksi")}
              </Button>
            </div>
          )}
        </div>
      </Dialog>

      {/* Leave Request Dialog */}
      <Dialog
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        title={IS_ANDROID_BUILD ? t("kehadiran.izinCuti") : t("kehadiran.ajukanIzinSakitCuti")}
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("kehadiran.jenis") : t("kehadiran.jenisPengajuan")}
            </label>
            <Select value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
              <option value="izin">{t("kehadiran.jenisIzin")}</option>
              <option value="sakit">{t("kehadiran.statusSakit")}</option>
              <option value="cuti">{t("kehadiran.jenisCuti")}</option>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">
                {IS_ANDROID_BUILD ? t("kehadiran.mulai") : t("kehadiran.tanggalMulai")}
              </label>
              <Input type="date" value={leaveStart} onChange={(e) => setLeaveStart(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {IS_ANDROID_BUILD ? t("kehadiran.selesai") : t("kehadiran.tanggalSelesai")}
              </label>
              <Input type="date" value={leaveEnd} onChange={(e) => setLeaveEnd(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">{t("kehadiran.alasan")}</label>
            <Input
              placeholder={IS_ANDROID_BUILD ? t("kehadiran.keteranganPh") : t("kehadiran.keteranganPhWeb")}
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
                  label: t("kehadiran.batal"),
                  tone: "secondary",
                  onClick: () => setLeaveOpen(false),
                },
                {
                  id: "leave-submit",
                  label: t("kehadiran.kirim"),
                  tone: "primary",
                  disabled: !leaveReason.trim(),
                  onClick: () => leaveCreateMutation.mutate(),
                },
              ]}
            />
          ) : (
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setLeaveOpen(false)}>
                {t("kehadiran.batal")}
              </Button>
              <Button
                size="sm"
                onClick={() => leaveCreateMutation.mutate()}
                disabled={!leaveReason.trim()}
              >
                {t("kehadiran.kirimPengajuan")}
              </Button>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
