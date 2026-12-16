import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { ArrowLeft, MapPin, Plus, Printer, QrCode, RefreshCw, Share2, SwitchCamera, Wifi, WifiOff } from "lucide-react";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { saveAndShareFile } from "@/lib/file-export";
import { currentRound, hhmm, nextRound, roundTitle, useMyPatrolRounds } from "@/lib/patrol-rounds";
import { AndroidActions, type AndroidActionItem } from "@/components/dashboard/android-controls";
import {
  AndroidCompactCard,
  AndroidCompactItem,
  AndroidCompactList,
  AndroidPageHeader,
  androidLabel,
} from "@/components/dashboard/android-compact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { StatusText } from "@/components/ui/status-text";
import { apiFetch } from "@/lib/api";
import { kompresFoto, namaFotoJpg } from "@/lib/kompres-foto";
import { mediaUrl } from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import {
  formatDeviceLocation,
  getCurrentDeviceLocation,
  type DeviceLocation,
} from "@/lib/device-location";
import { formatTimestampTz } from "@/lib/format";
import { IS_ANDROID_BUILD, MENU_HOME_PATH } from "@/lib/platform";
import { useBahasa } from "@/lib/bahasa";

interface PatrolResponse {
  checkpoints: Array<{
    id: number;
    site_id: number;
    site_name: string;
    code: string;
    name: string;
    qr_secret: string;
    lat: number;
    lng: number;
    radius_m: number;
    sequence_order: number;
  }>;
  routes: Array<{
    id: number;
    name: string;
    site_name: string;
    interval_minutes: number;
    tolerance_minutes: number;
    checkpoint_ids: string;
  }>;
  logs: Array<{
    id: number;
    user_id?: number;
    checkpoint_id?: number;
    checkpoint_name: string;
    checkpoint_code: string;
    guard_name: string;
    site_name: string;
    idempotency_key: string;
    scanned_at: string;
    distance_m: number;
    notes: string;
    status: string;
  }>;
}

  // Penyimpanan lokal antrean scan offline (bertahan setelah restart APK).
  const OFFLINE_QUEUE_KEY = "lp-patrol-offline-queue";

/**
 * Modul 8 — pemindai barcode banyak format.
 *
 * jsQR HANYA bisa membaca QR code. Karena itu barcode satu dimensi
 * (code_128, code_39, ean_13) dibaca memakai BarcodeDetector bawaan
 * browser/WebView bila tersedia, dengan jsQR sebagai cadangan untuk QR.
 *
 * Kejujuran yang perlu dicatat: BarcodeDetector TIDAK ada di semua perangkat.
 * Di Android biasanya tersedia lewat Google Play Services, tetapi di WebView
 * lama atau HP tanpa Play Services tidak ada sama sekali. Pada perangkat
 * seperti itu hanya QR yang bisa dipindai, dan layar scan mengatakannya
 * terang-terangan alih-alih gagal diam-diam.
 */
type HasilPindai = { data: string } | null;

async function buatPendeteksi(format: string[]): Promise<{
  pindai: (kanvas: HTMLCanvasElement, data: ImageData) => Promise<HasilPindai>;
  satuDimensiDidukung: boolean;
}> {
  const satuDimensi = format.filter((f) => f !== "qr_code");
  const BD = (window as any).BarcodeDetector;

  if (satuDimensi.length > 0 && typeof BD === "function") {
    try {
      const didukung: string[] = await BD.getSupportedFormats();
      const dipakai = format.filter((f) => didukung.includes(f));
      if (dipakai.length > 0) {
        const detektor = new BD({ formats: dipakai });
        const adaSatuDimensi = dipakai.some((f) => f !== "qr_code");
        return {
          satuDimensiDidukung: adaSatuDimensi,
          pindai: async (kanvas, data) => {
            try {
              const hasil = await detektor.detect(kanvas);
              if (hasil?.length && hasil[0]?.rawValue) return { data: String(hasil[0].rawValue) };
            } catch {
              /* lanjut ke cadangan jsQR di bawah */
            }
            const qr = jsQR(data.data, data.width, data.height, { inversionAttempts: "dontInvert" });
            return qr?.data ? { data: qr.data } : null;
          },
        };
      }
    } catch {
      /* turun ke jsQR */
    }
  }

  return {
    satuDimensiDidukung: false,
    pindai: async (_kanvas, data) => {
      const qr = jsQR(data.data, data.width, data.height, { inversionAttempts: "dontInvert" });
      return qr?.data ? { data: qr.data } : null;
    },
  };
}

export default function PatrolsPage() {
  const navigate = useNavigate();
  const { t } = useBahasa();
  const [searchParams] = useSearchParams();
  const { user, sites, selectedCompanyId, selectedSiteId, timezone, can } = useAuth();
  const qc = useQueryClient();

  const [qrImages, setQrImages] = useState<Record<number, string>>({});
  const [printQrModal, setPrintQrModal] = useState(false);
  const [newCpOpen, setNewCpOpen] = useState(false);
  const [cpSiteId, setCpSiteId] = useState("1");
  const [cpCode, setCpCode] = useState("");
  const [cpName, setCpName] = useState("");
  const [cpRadius, setCpRadius] = useState("35");
  const [cpLocation, setCpLocation] = useState<DeviceLocation | null>(null);
  const [cpLocationLoading, setCpLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const [offlineQueue, setOfflineQueue] = useState<
    Array<{
      checkpointId: number;
      checkpointName: string;
      idempotencyKey: string;
      notes: string;
      scannedAt: string;
      lat: number;
      lng: number;
      accuracyM: number | null;
      qrPayload: string;
      photoUrl?: string | null;
      offline?: boolean;
    }>
  >([]);

  // Mode offline patrol: saat aktif (atau perangkat offline), hasil scan
  // disimpan ke antrean lokal lalu tersinkron ke server saat online kembali.
  const [offlineMode, setOfflineMode] = useState(false);
  const [isOnlineNow, setIsOnlineNow] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : Boolean(navigator.onLine),
  );

  useEffect(() => {
    const handleOnline = () => setIsOnlineNow(true);
    const handleOffline = () => setIsOnlineNow(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const patrolOffline = offlineMode || !isOnlineNow;

  // APK-only report state
  const [reportStatus, setReportStatus] = useState<"safe" | "attention" | "incident">("safe");
  const [reportNotes, setReportNotes] = useState("");
  const [reportPhoto, setReportPhoto] = useState<string | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [detectedCp, setDetectedCp] = useState<{ id: number; code: string; name: string } | null>(null);
  const [detectedQrPayload, setDetectedQrPayload] = useState<string | null>(null);
  const [qrWarning, setQrWarning] = useState<string | null>(null);
  const lastRejectedQrRef = useRef<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  // Checkpoint yang baru saja dikirim di sesi ini: langsung dihitung sebagai
  // pos selesai sambil menunggu data server tersegarkan.
  const [justSubmittedIds, setJustSubmittedIds] = useState<number[]>([]);

  // QR live scanner (APK)
  const qrVideoRef = useRef<HTMLVideoElement>(null);
  const qrCanvasRef = useRef<HTMLCanvasElement>(null);
  const qrStreamRef = useRef<MediaStream | null>(null);
  const [qrActive, setQrActive] = useState(false);

  /*
    Modul 8 — perpindahan kamera.

    Kamera yang dipakai ditentukan tiga hal, berurutan:
      1. pilihan terakhir petugas di HP ini (localStorage),
      2. pengaturan "Kamera default layar scan" dari server (per lokasi/PT),
      3. kamera belakang.

    Pilihan petugas disimpan di HP, bukan di server, karena ini preferensi
    perangkat: satu HP bisa dipakai bergiliran dan kamera depannya bisa rusak
    pada unit tertentu. Yang WAJIB dari server adalah apakah berpindah kamera
    diizinkan sama sekali (checkpoint.izinkan_ganti_kamera).
  */
  const KAMERA_KEY = "lp-patrol-kamera";
  const [kamera, setKamera] = useState<"belakang" | "depan">(() => {
    try {
      const simpan = window.localStorage.getItem(KAMERA_KEY);
      return simpan === "depan" ? "depan" : "belakang";
    } catch {
      return "belakang";
    }
  });
  const [kameraSiap, setKameraSiap] = useState(false);
  /*
    Apakah barcode satu dimensi benar-benar bisa dipindai di perangkat ini.
    Dipisah dari pengaturan admin dengan sengaja: admin boleh menyalakan
    code_128, tetapi bila BarcodeDetector tidak ada di HP itu kemampuannya
    memang tidak ada — dan petugas harus diberi tahu, bukan dibiarkan
    mengarahkan kamera ke barcode yang tidak akan pernah terbaca.
  */
  const [satuDimensiDidukung, setSatuDimensiDidukung] = useState(false);
  const [adaDuaKamera, setAdaDuaKamera] = useState(false);
  const [galatKamera, setGalatKamera] = useState<string | null>(null);
  const kameraDisetPengguna = useRef(false);

  /*
    Pengaturan checkpoint dari server. Dibaca lewat endpoint khusus petugas
    (/api/checkpoints/config) karena /api/settings/values butuh izin admin.
    Nilai di sini TIDAK boleh dihitung ulang di aplikasi — radius, jeda, dan
    kewajiban foto tetap ditegakkan server saat scan dikirim.
  */
  const { data: cpConfig } = useQuery<{
    kameraDefault: "belakang" | "depan";
    izinkanGantiKamera: boolean;
    formatBarcode: string[];
    radiusMeter: number;
    jedaScanUlangDetik: number;
    wajibSelfie: boolean;
    wajibFotoArea: boolean;
    wajibCatatan: boolean;
    izinkanOffline: boolean;
  }>({
    queryKey: ["checkpoints-config", selectedSiteId ?? user?.site_id ?? null],
    queryFn: () =>
      apiFetch("/api/checkpoints/config" + (selectedSiteId ? `?siteId=${selectedSiteId}` : "")),
    enabled: Boolean(user),
    staleTime: 60_000,
  });

  // Kamera default dari server dipakai HANYA bila petugas belum pernah
  // memilih sendiri di HP ini. Pilihan petugas tidak boleh ditimpa tiap
  // kali pengaturan tersegarkan.
  useEffect(() => {
    if (!cpConfig?.kameraDefault) return;
    if (kameraDisetPengguna.current) return;
    try {
      if (window.localStorage.getItem(KAMERA_KEY)) return;
    } catch {
      /* penyimpanan tidak tersedia; pakai nilai server */
    }
    setKamera(cpConfig.kameraDefault === "depan" ? "depan" : "belakang");
  }, [cpConfig?.kameraDefault]);

  const bolehGantiKamera = cpConfig?.izinkanGantiKamera !== false;

  /*
    Format yang dipindai berasal dari pengaturan admin. QR selalu disertakan
    sebagai jaring pengaman: seluruh checkpoint yang sudah dibuat memakai QR,
    jadi mematikan qr_code di pengaturan tidak boleh membuat semua pos lama
    mendadak tidak bisa dipindai.
  */
  const formatAktif = React.useMemo(() => {
    const dari = cpConfig?.formatBarcode?.length ? cpConfig.formatBarcode : ["qr_code"];
    return Array.from(new Set(["qr_code", ...dari]));
  }, [cpConfig?.formatBarcode]);

  const gantiKamera = () => {
    if (!bolehGantiKamera) return;
    const berikut = kamera === "belakang" ? "depan" : "belakang";
    kameraDisetPengguna.current = true;
    setKamera(berikut);
    try {
      window.localStorage.setItem(KAMERA_KEY, berikut);
    } catch {
      /* mode privat: pilihan tetap berlaku untuk sesi ini */
    }
  };

  const captureCheckpointLocation = async () => {
    setCpLocationLoading(true);
    setLocationError(null);
    try {
      setCpLocation(await getCurrentDeviceLocation());
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : t("patroli.gagalBacaLokasi"));
    } finally {
      setCpLocationLoading(false);
    }
  };

  useEffect(() => {
    if (newCpOpen && !cpLocation && !cpLocationLoading) void captureCheckpointLocation();
    if (newCpOpen) setCpSiteId(String(selectedSiteId ?? sites[0]?.id ?? 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newCpOpen]);

  const { data } = useQuery({
    queryKey: ["patrols", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<PatrolResponse>(`/api/patrols?${params.toString()}`);
    },
  });

  useEffect(() => {
    if (!data?.checkpoints) return;
    let active = true;
    Promise.all(
      data.checkpoints.map(async (cp) => {
        const url = await QRCode.toDataURL(
          JSON.stringify({ code: cp.code, secret: cp.qr_secret, id: cp.id }),
          { width: 220, margin: 1 },
        );
        return [cp.id, url] as const;
      }),
    ).then((entries) => {
      if (active) setQrImages(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [data?.checkpoints]);

  const createCpMutation = useMutation({
    mutationFn: () => {
      if (!cpLocation) return Promise.reject(new Error(t("patroli.lokasiCheckpointWajib")));
      return apiFetch("/api/checkpoints", {
        method: "POST",
        body: JSON.stringify({
          siteId: Number(cpSiteId),
          code: cpCode,
          name: cpName,
          radiusM: Number(cpRadius),
          lat: cpLocation.lat,
          lng: cpLocation.lng,
          accuracyM: cpLocation.accuracyM,
        }),
      });
    },
    onSuccess: () => {
      setNewCpOpen(false);
      setCpCode("");
      setCpName("");
      setCpLocation(null);
      qc.invalidateQueries({ queryKey: ["patrols"] });
    },
    onError: (error) =>
      setLocationError(error instanceof Error ? error.message : t("patroli.gagalSimpanCheckpoint")),
  });

  const syncOfflineMutation = useMutation({
    mutationFn: (logs: typeof offlineQueue) =>
      apiFetch("/api/patrols/sync", {
        method: "POST",
        body: JSON.stringify({ logs }),
      }),
    onSuccess: () => {
      setOfflineQueue([]);
      qc.invalidateQueries({ queryKey: ["patrols"] });
    },
  });

  // Simpan antrean offline ke penyimpanan lokal supaya scan saat offline
  // (atau mode offline) bertahan setelah restart aplikasi.
  useEffect(() => {
    try {
      window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(offlineQueue));
    } catch {
      // abaikan bila storage lokal tidak tersedia
    }
  }, [offlineQueue]);

  // Offline-first: bila tidak sedang offline, antrean scan lokal
  // (jika ada) dikirim otomatis ke server.
  useEffect(() => {
    if (patrolOffline) return;
    if (offlineQueue.length === 0) return;
    if (syncOfflineMutation.isPending) return;
    void syncOfflineMutation.mutate(offlineQueue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patrolOffline, offlineQueue.length, isOnlineNow]);

  const queueOfflineScan = async () => {
    const cp = data?.checkpoints[0];
    if (!cp) return;
    setLocationError(null);
    try {
      const location = await getCurrentDeviceLocation();
      setOfflineQueue((prev) => [
        ...prev,
        {
          checkpointId: cp.id,
          checkpointName: cp.name,
          idempotencyKey: `offline-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          notes: "Scan tersimpan lokal dengan koordinat GPS perangkat",
          scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
          lat: location.lat,
          lng: location.lng,
          accuracyM: location.accuracyM,
          qrPayload: JSON.stringify({ id: cp.id, code: cp.code, secret: cp.qr_secret }),
        },
      ]);
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : t("patroli.gagalBacaLokasi"));
    }
  };

  const canCreateBarcode = Boolean(user && can("patrols.manage"));
  const myRoundsQuery = useMyPatrolRounds();
  const myRounds = myRoundsQuery.data?.rounds ?? [];
  const activeRound = currentRound(myRounds);
  const upcomingRound = nextRound(myRounds);
  const barcodeShortcutOpenedRef = useRef(false);

  // Pintasan dari Beranda admin: /dashboard/patrols?barcode=1 langsung
  // membuka form pembuatan barcode/QR checkpoint (sekali per kunjungan).
  // APK: menu "Buat Barcode" membuka halaman kelola barcode (bukan laporan patroli).
  const barcodeMode = IS_ANDROID_BUILD && canCreateBarcode && searchParams.get("barcode") === "1";
  const [sharingQrId, setSharingQrId] = useState<number | null>(null);

  useEffect(() => {
    if (IS_ANDROID_BUILD) return;
    if (!canCreateBarcode || searchParams.get("barcode") !== "1") return;
    if (barcodeShortcutOpenedRef.current) return;
    barcodeShortcutOpenedRef.current = true;
    setNewCpOpen(true);
  }, [canCreateBarcode, searchParams]);

  // QR live scanning for APK
  useEffect(() => {
    if (!IS_ANDROID_BUILD || barcodeMode) return;
    let raf = 0;
    let stopped = false;
    const cps = () => (data?.checkpoints || []);
    const start = async () => {
      try {
        /*
          Modul 8 — membuka kamera sesuai pilihan, dengan mundur bertahap.

          "exact" dipakai lebih dulu supaya kamera yang diminta benar-benar
          yang terpakai; beberapa HP mengabaikan facingMode tanpa "exact" dan
          selalu memberi kamera depan. Bila kamera itu tidak ada (mis. tablet
          tanpa kamera depan), permintaan diulang tanpa "exact", lalu terakhir
          tanpa facingMode sama sekali — lebih baik memindai dengan kamera apa
          pun daripada layar scan yang gelap.
        */
        const arah = kamera === "depan" ? "user" : "environment";
        const urutanCoba: MediaStreamConstraints[] = [
          { video: { facingMode: { exact: arah } }, audio: false },
          { video: { facingMode: arah }, audio: false },
          { video: true, audio: false },
        ];
        let stream: MediaStream | null = null;
        let galatTerakhir: unknown = null;
        for (const syarat of urutanCoba) {
          try {
            stream = await navigator.mediaDevices.getUserMedia(syarat);
            break;
          } catch (e) {
            galatTerakhir = e;
          }
        }
        if (!stream) throw galatTerakhir ?? new Error("Kamera tidak dapat dibuka");

        qrStreamRef.current = stream;
        if (qrVideoRef.current) {
          qrVideoRef.current.srcObject = stream;
          await qrVideoRef.current.play().catch(() => {});
        }
        setQrActive(true);
        setKameraSiap(true);
        setGalatKamera(null);

        /*
          Daftar kamera baru bisa dibaca SETELAH izin diberikan — sebelum itu
          enumerateDevices menyembunyikan labelnya dan kadang jumlahnya. Karena
          itu tombol "balik kamera" baru ditampilkan di sini, bukan di awal:
          menampilkan tombol yang tidak berfungsi lebih buruk daripada
          tombol yang muncul sedetik kemudian.
        */
        try {
          const perangkat = await navigator.mediaDevices.enumerateDevices();
          setAdaDuaKamera(perangkat.filter((d) => d.kind === "videoinput").length > 1);
        } catch {
          setAdaDuaKamera(false);
        }
        /*
          Pendeteksi dibuat sekali per sesi kamera, bukan setiap frame:
          membuat BarcodeDetector baru 30x per detik membuat layar scan tersendat.
        */
        const pendeteksi = await buatPendeteksi(formatAktif);
        setSatuDimensiDidukung(pendeteksi.satuDimensiDidukung);

        // Mencegah dua pemindaian berjalan bersamaan: detect() asinkron, dan
        // tanpa penanda ini frame berikutnya sudah masuk sebelum yang
        // sebelumnya selesai, sehingga antreannya menumpuk.
        let sedangPindai = false;

        const tick = () => {
          if (stopped) return;
          const video = qrVideoRef.current;
          const canvas = qrCanvasRef.current;
          if (video && canvas && video.readyState >= 2 && !sedangPindai) {
            const w = video.videoWidth;
            const h = video.videoHeight;
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, w, h);
              const img = ctx.getImageData(0, 0, w, h);
              sedangPindai = true;
              void pendeteksi
                .pindai(canvas, img)
                .then((code) => {
                  if (stopped || !code?.data) return;
                  const raw = code.data.trim();
                  let parsed: { id?: number; code?: string; secret?: string; name?: string } | null =
                    null;
                  try {
                    parsed = JSON.parse(raw);
                  } catch {
                    parsed = { code: raw };
                  }
                  const list = cps();
                  // Checkpoint hanya valid jika payload hasil pindai cocok dengan
                  // secret atau kode checkpoint. ID saja tidak cukup: foto / teks
                  // biasa tidak boleh dianggap sebagai hasil scan.
                  const match = list.find((cp) => {
                    if (parsed?.secret) {
                      return (
                        cp.qr_secret === parsed.secret &&
                        (parsed.id === undefined || cp.id === parsed.id)
                      );
                    }
                    if (parsed?.code) return cp.code === parsed.code;
                    return cp.code === raw || cp.qr_secret === raw;
                  });
                  if (match) {
                    lastRejectedQrRef.current = null;
                    setDetectedCp({ id: match.id, code: match.code, name: match.name });
                    setDetectedQrPayload(raw);
                    setQrWarning(null);
                    setLocationError(null);
                  } else if (lastRejectedQrRef.current !== raw) {
                    // Tampilkan peringatan sekali per payload agar frame kamera
                    // yang berulang tidak membanjiri layar.
                    lastRejectedQrRef.current = raw;
                    setQrWarning(
                      t("patroli.kodeTidakDikenali"),
                    );
                  }
                })
                .finally(() => {
                  sedangPindai = false;
                });
            }
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch (e) {
        setQrActive(false);
        setKameraSiap(false);
        /*
          Pesan dibedakan karena tindakan petugas berbeda: izin ditolak harus
          dibuka di pengaturan HP, sedangkan kamera dipakai aplikasi lain cukup
          ditutup aplikasinya. Pesan "gagal" tanpa penjelasan membuat petugas
          mengira aplikasinya rusak.
        */
        const nama = e instanceof Error ? e.name : "";
        setGalatKamera(
          nama === "NotAllowedError"
            ? t("patroli.kameraIzin")
            : nama === "NotFoundError"
              ? t("patroli.kameraTidakAda")
              : nama === "NotReadableError"
                ? t("patroli.kameraDipakai")
                : t("patroli.kameraGagal"),
        );
      }
    };
    void start();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      /*
        WAJIB menghentikan track lama sebelum kamera baru dibuka. Bila tidak,
        banyak HP menolak permintaan kedua ("NotReadableError") karena kamera
        masih dipegang stream sebelumnya, dan lampu kamera tetap menyala.
      */
      qrStreamRef.current?.getTracks().forEach((t) => t.stop());
      qrStreamRef.current = null;
      setKameraSiap(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [IS_ANDROID_BUILD, barcodeMode, data?.checkpoints, kamera, formatAktif]);

  const patrolStatusLabel = (status: string) =>
    status === "on_time"
      ? t("patroli.statusTepatWaktu")
      : status === "late"
        ? t("patroli.terlambat")
        : status === "location_invalid"
          ? t("patroli.statusGpsTidakValid")
          : androidLabel(status);

  const androidOfflineAction: AndroidActionItem = {
    id: "toggle-offline",
    label: patrolOffline ? t("patroli.modeOfflineOn") : t("patroli.modeOfflineOff"),
    icon: patrolOffline ? <WifiOff className="h-4 w-4" /> : <Wifi className="h-4 w-4" />,
    tone: patrolOffline ? "primary" : "secondary",
    onClick: () => setOfflineMode((v) => !v),
  };

  const androidHeaderActions: AndroidActionItem[] = [
    androidOfflineAction,
    ...(canCreateBarcode
      ? [
          {
            id: "print-qr",
            label: t("patroli.cetakQr"),
            icon: <Printer className="h-4 w-4" />,
            tone: "secondary" as const,
            onClick: () => setPrintQrModal(true),
          },
        ]
      : []),
    ...(canCreateBarcode
      ? [
          {
            id: "add-checkpoint",
            label: t("patroli.buatBarcodeJudul"),
            icon: <Plus className="h-4 w-4" />,
            tone: "primary" as const,
            onClick: () => setNewCpOpen(true),
          },
        ]
      : []),
  ];

  const checkpointDialogs = (
    <>
      {/* Print QR Sheet Dialog */}
      <Dialog
        open={printQrModal}
        onOpenChange={setPrintQrModal}
        title={t("patroli.lembarCetakQr")}
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="no-print flex justify-end">
            <Button size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              <span>{t("patroli.cetakSimpanPdf")}</span>
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-4">
            {data?.checkpoints.map((cp) => (
              <div
                key={cp.id}
                className="flex items-center gap-4 rounded-lg border border-[var(--lp-line)] p-4 text-[var(--lp-ink)] bg-[var(--lp-surface)]"
              >
                {qrImages[cp.id] && (
                  <img src={qrImages[cp.id]} alt={cp.code} className="h-24 w-24 shrink-0" />
                )}
                <div className="text-sm">
                  <p className="font-mono font-bold text-sm">{cp.code}</p>
                  <p className="font-semibold mt-0.5">{cp.name}</p>
                  <p className="text-[var(--lp-ink-soft)] mt-1">{cp.site_name}</p>
                  <p className="text-sm text-[var(--lp-ink-soft)] mt-1">
                    {t("patroli.pindaiDenganCakra")}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Dialog>

      {/* New Checkpoint Dialog */}
      <Dialog
        open={newCpOpen}
        onOpenChange={setNewCpOpen}
        title={IS_ANDROID_BUILD ? t("patroli.buatBarcodeJudul") : t("patroli.buatBarcodeQr")}
      >
        <div className="space-y-3 text-sm">
          <div>
            <label className="mb-1 block font-medium">Site</label>
            <Select value={cpSiteId} onChange={(e) => setCpSiteId(e.target.value)}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">
                {IS_ANDROID_BUILD ? t("patroli.kode") : t("patroli.kodeCheckpoint")}
              </label>
              <Input
                placeholder="CP-SCBD-05"
                value={cpCode}
                onChange={(e) => setCpCode(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">
                {IS_ANDROID_BUILD ? t("patroli.radiusM") : t("patroli.radiusValidasi")}
              </label>
              <Input
                type="number"
                value={cpRadius}
                onChange={(e) => setCpRadius(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">
              {IS_ANDROID_BUILD ? t("patroli.nama") : t("patroli.namaLokasiCheckpoint")}
            </label>
            <Input
              placeholder={IS_ANDROID_BUILD ? t("patroli.contohNama") : t("patroli.contohNamaWeb")}
              value={cpName}
              onChange={(e) => setCpName(e.target.value)}
            />
          </div>
          <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-paper)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {IS_ANDROID_BUILD ? "GPS" : t("patroli.koordinatCheckpoint")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void captureCheckpointLocation()}
                disabled={cpLocationLoading}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {cpLocationLoading ? t("patroli.mencari") : IS_ANDROID_BUILD ? t("patroli.ambil") : t("patroli.ambilUlang")}
                </span>
              </Button>
            </div>
            {cpLocation ? (
              <p className="mt-2 font-mono text-sm text-[var(--lp-ink-soft)]">
                <MapPin className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                {formatDeviceLocation(cpLocation)}
              </p>
            ) : (
              <p className="mt-2 text-[var(--lp-ink-soft)]">
                {cpLocationLoading ? t("patroli.mengambilGps") : t("patroli.lokasiBelumTersedia")}
              </p>
            )}
            {locationError && (
              <p className="mt-2 text-sm text-[var(--lp-alert-ink)]" role="alert">
                {locationError}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setNewCpOpen(false)}>
              {t("patroli.batal")}
            </Button>
            <Button
              size="sm"
              onClick={() => createCpMutation.mutate()}
              disabled={!cpCode || !cpName || !cpLocation || createCpMutation.isPending}
            >
              {t("patroli.buatBarcodeSimpan")}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );

  const shareCheckpointQr = async (cp: PatrolResponse["checkpoints"][number]) => {
    setSharingQrId(cp.id);
    setLocationError(null);
    try {
      const dataUrl = await QRCode.toDataURL(
        JSON.stringify({ code: cp.code, secret: cp.qr_secret, id: cp.id }),
        { width: 720, margin: 2 },
      );
      const blob = await (await fetch(dataUrl)).blob();
      await saveAndShareFile({
        filename: `QR-${cp.code}.png`,
        data: blob,
        mime: "image/png",
        title: t("patroli.qrCheckpointJudul", { nama: cp.name }),
      });
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : t("patroli.gagalBagikanQr"));
    } finally {
      setSharingQrId(null);
    }
  };

  if (barcodeMode) {
    const checkpoints = data?.checkpoints || [];
    return (
      <div className="lp-barcode-page">
        <AndroidTopBar
          title={t("patroli.barcodeCheckpoint")}
          subtitle={t("patroli.barcodeSub")}
          actions={
            <button type="button" className="lp-topbar-action" onClick={() => setNewCpOpen(true)}>
              <Plus aria-hidden="true" />
              <span>{t("patroli.buat")}</span>
            </button>
          }
        />

        <section className="lp-barcode-summary">
          <span className="lp-barcode-summary-icon" aria-hidden="true">
            <QrCode />
          </span>
          <div>
            <strong>{t("patroli.nCheckpoint", { jumlah: checkpoints.length })}</strong>
            <small>{t("patroli.tempelQr")}</small>
          </div>
        </section>

        {locationError && !newCpOpen ? (
          <p className="lp-barcode-error" role="alert">{locationError}</p>
        ) : null}

        {checkpoints.length === 0 ? (
          <div className="lp-barcode-empty">
            <QrCode aria-hidden="true" />
            <p>{t("patroli.belumAdaBarcode")}</p>
            <button type="button" className="lp-topbar-action" onClick={() => setNewCpOpen(true)}>
              <Plus aria-hidden="true" /> {t("patroli.buatBarcodePertama")}
            </button>
          </div>
        ) : (
          <ul className="lp-barcode-list" aria-label={t("patroli.daftarBarcode")}>
            {checkpoints.map((cp) => (
              <li key={cp.id} className="lp-barcode-card">
                <div className="lp-barcode-qr">
                  {qrImages[cp.id] ? <img src={qrImages[cp.id]} alt={`QR ${cp.code}`} /> : <span>{t("patroli.memuat")}</span>}
                </div>
                <div className="lp-barcode-info">
                  <span className="lp-barcode-code">{cp.code}</span>
                  <strong>{cp.name}</strong>
                  <small>
                    <MapPin aria-hidden="true" /> {cp.site_name} · {t("patroli.radiusNilai", { m: cp.radius_m })}
                  </small>
                  <button
                    type="button"
                    className="lp-barcode-share"
                    onClick={() => void shareCheckpointQr(cp)}
                    disabled={sharingQrId === cp.id}
                  >
                    <Share2 aria-hidden="true" />
                    {sharingQrId === cp.id ? t("patroli.menyiapkan") : t("patroli.simpanBagikanQr")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {checkpointDialogs}
      </div>
    );
  }

  if (IS_ANDROID_BUILD) {
    const checkpoints = data?.checkpoints || [];
    const logs = data?.logs || [];
    // Pos selesai dihitung per checkpoint unik:
    //  - saat ada ronde aktif: checkpoint ronde yang sudah discan (server),
    //  - selain itu: checkpoint yang discan petugas ini HARI INI,
    // ditambah scan di antrean offline & kiriman terbaru sesi ini.
    const todayKey = new Date().toDateString();
    const isToday = (sqlUtc: string) => {
      const d = new Date(`${sqlUtc.replace(" ", "T")}${/Z|[+-]\d\d:?\d\d$/.test(sqlUtc) ? "" : "Z"}`);
      return !Number.isNaN(d.getTime()) && d.toDateString() === todayKey;
    };
    const cpIdByCode = new Map(checkpoints.map((c) => [c.code, c.id]));
    const doneIds = new Set<number>(justSubmittedIds);
    offlineQueue.forEach((q) => doneIds.add(q.checkpointId));
    let totalCount = checkpoints.length;
    if (activeRound) {
      const roundIds = new Set(activeRound.checkpoints.map((c) => c.id));
      activeRound.checkpoints.forEach((c) => c.scanned && doneIds.add(c.id));
      for (const id of [...doneIds]) if (!roundIds.has(id)) doneIds.delete(id);
      totalCount = activeRound.checkpoints.length;
    } else {
      logs
        .filter((l) => (l.user_id === undefined || l.user_id === user?.id) && isToday(l.scanned_at))
        .forEach((l) => {
          const id = l.checkpoint_id ?? cpIdByCode.get(l.checkpoint_code);
          if (id) doneIds.add(id);
        });
    }
    const completedCount = Math.min(doneIds.size, totalCount || doneIds.size);
    const roundDoneIds = doneIds;

    const handlePhotoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;
      setPhotoUploading(true);
      try {
        const formData = new FormData();
        // Foto kamera dikompres dulu: foto mentah 3–8 MB ditolak server (> 5 MB)
        // atau melewati batas waktu, dan tampil sebagai "Tidak dapat menjangkau server".
        formData.append("photos", await kompresFoto(file), namaFotoJpg(file, "foto-patroli.jpg"));
        const result = await apiFetch<{ urls: string[] }>("/api/uploads", {
          method: "POST",
          body: formData,
        });
        if (result.urls?.length) setReportPhoto(result.urls[0]);
      } catch (error) {
        setLocationError(error instanceof Error ? error.message : t("patroli.gagalUnggahFoto"));
      } finally {
        setPhotoUploading(false);
        event.target.value = "";
      }
    };

    const handleSubmit = async () => {
      const cp = detectedCp;
      if (!cp || !detectedQrPayload) {
        setLocationError(t("patroli.wajibScanQr"));
        return;
      }
      /*
        Kewajiban foto & catatan mengikuti pengaturan admin. Pemeriksaan di
        sini hanya agar petugas tahu lebih awal; yang menentukan tetap server
        (aplikasi versi lama tidak boleh bisa melewatinya).
      */
      if ((cpConfig?.wajibFotoArea ?? true) && !reportPhoto) {
        setLocationError(t("patroli.wajibFoto"));
        return;
      }
      if (cpConfig?.wajibCatatan && !reportNotes.trim()) {
        setLocationError(t("patroli.wajibCatatan"));
        return;
      }
      if (patrolOffline && cpConfig?.izinkanOffline === false) {
        setLocationError(t("patroli.offlineDimatikan"));
        return;
      }
      setSubmitting(true);
      setLocationError(null);
      setSubmitSuccess(null);
      try {
        if (patrolOffline) {
          const location = await getCurrentDeviceLocation();
          const key = `offline-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
          const notes =
            reportStatus === "safe"
              ? `Aman. ${reportNotes}`.trim()
              : reportStatus === "attention"
                ? `Perhatian. ${reportNotes}`.trim()
                : `Insiden. ${reportNotes}`.trim();
          setOfflineQueue((prev) => [
            ...prev,
            {
              checkpointId: cp.id,
              checkpointName: cp.name,
              idempotencyKey: key,
              notes,
              scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
              lat: location.lat,
              lng: location.lng,
              accuracyM: location.accuracyM,
              qrPayload: detectedQrPayload,
              photoUrl: reportPhoto,
              // Penanda jujur bahwa scan ini dibuat saat offline. Server
              // memakainya untuk menolak bila admin mematikan scan offline.
              offline: true,
            },
          ]);
          setDetectedCp(null);
          setDetectedQrPayload(null);
          setReportNotes("");
          setReportPhoto(null);
          setJustSubmittedIds((prev) => [...prev, cp.id]);
          setSubmitSuccess(t("patroli.tersimpanOffline", { kode: cp.code, nama: cp.name }));
          qc.invalidateQueries({ queryKey: ["patrols"] });
          qc.invalidateQueries({ queryKey: ["patrol-rounds-mine"] });
          return;
        }
        const location = await getCurrentDeviceLocation();
        const key = `patrol-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const response = await apiFetch<{
          results?: Array<{ status?: string; inserted?: boolean; tungguDetik?: number }>;
        }>("/api/patrols/sync", {
          method: "POST",
          body: JSON.stringify({
            checkpointId: cp.id,
            idempotencyKey: key,
            qrPayload: detectedQrPayload,
            notes:
              reportStatus === "safe"
                ? `Aman. ${reportNotes}`.trim()
                : reportStatus === "attention"
                  ? `Perhatian. ${reportNotes}`.trim()
                  : `Insiden. ${reportNotes}`.trim(),
            scannedAt: new Date().toISOString().replace("T", " ").slice(0, 19),
            lat: location.lat,
            lng: location.lng,
            accuracyM: location.accuracyM,
            photoUrl: reportPhoto,
          }),
        });
        /*
          Pesan penolakan dari server diterjemahkan ke bahasa yang bisa
          ditindaklanjuti petugas. Daftar ini harus mengikuti status yang
          dikirim /api/patrols/sync; status yang tidak dikenali tetap
          memunculkan pesan, bukan diam-diam dianggap berhasil.
        */
        const PESAN_TOLAK: Record<string, string> = {
          qr_required: t("patroli.tolakQrRequired"),
          qr_invalid: t("patroli.tolakQrInvalid"),
          location_invalid: t("patroli.tolakLokasi"),
          photo_required: t("patroli.tolakFoto"),
          selfie_required: t("patroli.tolakSelfie"),
          notes_required: t("patroli.tolakCatatan"),
          offline_disabled: t("patroli.tolakOffline"),
        };
        const rejected = response.results?.find(
          (result) => result.status && result.status !== "on_time" && result.status !== "late" &&
            result.status !== "out_of_radius",
        );
        if (rejected) {
          const kode = String(rejected.status);
          if (kode === "too_soon") {
            const menit = Math.ceil(Number(rejected.tungguDetik || 0) / 60);
            throw new Error(t("patroli.terlaluCepat", { menit }));
          }
          throw new Error(
            PESAN_TOLAK[kode] || t("patroli.ditolakServer", { kode }),
          );
        }
        const savedStatus = response.results?.[0]?.status;
        setDetectedCp(null);
        setDetectedQrPayload(null);
        setReportNotes("");
        setReportPhoto(null);
        setJustSubmittedIds((prev) => [...prev, cp.id]);
        setSubmitSuccess(
          savedStatus === "out_of_radius"
            ? t("patroli.tersimpanLuarRadius", { kode: cp.code, nama: cp.name })
            : t("patroli.tersimpan", { kode: cp.code, nama: cp.name }),
        );
        qc.invalidateQueries({ queryKey: ["patrols"] });
        qc.invalidateQueries({ queryKey: ["patrol-rounds-mine"] });
      } catch (error) {
        setLocationError(error instanceof Error ? error.message : t("patroli.gagalKirimLaporan"));
      } finally {
        setSubmitting(false);
      }
    };

    return (
      <div className="lp-patrol-shell">
        <header className="lp-patrol-topbar">
          <button
            type="button"
            className="lp-patrol-back"
            aria-label={t("patroli.kembali")}
            onClick={() => navigate(MENU_HOME_PATH)}
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <h1 className="lp-patrol-title">{t("patroli.buatLaporan")}</h1>
          <span className="lp-patrol-progress-badge">
            {t("patroli.posSelesai", { selesai: completedCount, total: totalCount })}
          </span>
        </header>

        {activeRound ? (
          <section className={`lp-patrol-round ${activeRound.kind === "command" ? "is-command" : ""}`} aria-label={t("patroli.rondeAktif")}>
            <div className="lp-patrol-round-head">
              <strong>{roundTitle(activeRound)}</strong>
              <span>{t("patroli.selesaiSebelumJam", { jam: hhmm(activeRound.windowEnd) })}</span>
            </div>
            {activeRound.note ? <p className="lp-patrol-round-note">{activeRound.note}</p> : null}
            <ol className="lp-patrol-round-steps">
              {activeRound.checkpoints.map((c) => (
                <li key={c.id} className={roundDoneIds.has(c.id) ? "is-done" : ""}>
                  <b>{roundDoneIds.has(c.id) ? "✓" : c.code}</b>
                  <span>{c.name}</span>
                </li>
              ))}
            </ol>
          </section>
        ) : upcomingRound ? (
          <p className="lp-patrol-round-next">
            {t("patroli.rondeBerikutnya", { judul: roundTitle(upcomingRound), jam: hhmm(upcomingRound.plannedStart) })}
          </p>
        ) : null}

        {/* Viewfinder QR */}
        <div className="lp-patrol-viewfinder">
          {/*
            Kamera depan DICERMINKAN (is-depan) supaya gerakan tangan petugas
            terasa benar, seperti bercermin. Kamera belakang tidak dicerminkan.
            Pencerminan hanya di tampilan — gambar yang dibaca pemindai diambil
            dari video asli, jadi QR tetap terbaca.
          */}
          <video
            ref={qrVideoRef}
            className={`lp-patrol-video ${kamera === "depan" ? "is-depan" : ""}`}
            autoPlay
            muted
            playsInline
          />
          <canvas ref={qrCanvasRef} style={{ display: "none" }} />

          {bolehGantiKamera && (adaDuaKamera || kamera === "depan") ? (
            <button
              type="button"
              className="lp-patrol-kamera-btn"
              onClick={gantiKamera}
              aria-label={
                kamera === "belakang"
                  ? t("patroli.gantiKameraDepan")
                  : t("patroli.gantiKameraBelakang")
              }
            >
              <SwitchCamera aria-hidden="true" />
              <span>{kamera === "belakang" ? t("patroli.kameraDepan") : t("patroli.kameraBelakang")}</span>
            </button>
          ) : null}
          <div className="lp-patrol-scan-frame">
            <span className="lp-patrol-corner tl" />
            <span className="lp-patrol-corner tr" />
            <span className="lp-patrol-corner bl" />
            <span className="lp-patrol-corner br" />
            <span className="lp-patrol-laser" />
          </div>
          {detectedCp ? (
            <button
              type="button"
              className="lp-patrol-manual-btn"
              onClick={() => {
                setDetectedCp(null);
                setDetectedQrPayload(null);
                setQrWarning(null);
                lastRejectedQrRef.current = null;
              }}
            >
              {t("patroli.scanUlang")}
            </button>
          ) : null}
          <span className={`lp-patrol-detected ${detectedCp ? "is-found" : ""}`}>
            {detectedCp
              ? t("patroli.posTerdeteksi", { kode: detectedCp.code, nama: detectedCp.name })
              : t("patroli.arahkanKamera")}
          </span>
          <p className="lp-patrol-qr-note">
            {t("patroli.catatanQr")}
          </p>
          <p className="lp-patrol-kamera-info">
            {galatKamera
              ? galatKamera
              : kameraSiap
                ? `${kamera === "depan" ? t("patroli.kameraDepanAktif") : t("patroli.kameraBelakangAktif")}${
                    bolehGantiKamera ? "" : t("patroli.gantiKameraDimatikan")
                  }${
                    // Kejujuran soal kemampuan perangkat: bila admin menyalakan
                    // barcode 1D tetapi HP ini tidak mendukungnya, katakan
                    // apa adanya daripada membiarkan petugas mencoba terus.
                    formatAktif.length > 1 && !satuDimensiDidukung
                      ? t("patroli.hanyaQr")
                      : ""
                  }`
                : t("patroli.menyiapkanKamera")}
          </p>
        </div>

        {qrWarning ? (
          <p className="lp-patrol-error" role="alert">
            {qrWarning}
          </p>
        ) : null}

        {/* Form Laporan Cepat */}
        <div className="lp-patrol-form-card">
          <p className="lp-patrol-form-label">{t("patroli.statusKondisi")}</p>
          <div className="lp-patrol-status-pills">
            <button
              type="button"
              className={`lp-patrol-pill is-green ${reportStatus === "safe" ? "is-active" : ""}`}
              onClick={() => setReportStatus("safe")}
            >
              {t("patroli.aman")}
            </button>
            <button
              type="button"
              className={`lp-patrol-pill is-yellow ${reportStatus === "attention" ? "is-active" : ""}`}
              onClick={() => setReportStatus("attention")}
            >
              {t("patroli.perhatian")}
            </button>
            <button
              type="button"
              className={`lp-patrol-pill is-red ${reportStatus === "incident" ? "is-active" : ""}`}
              onClick={() => setReportStatus("incident")}
            >
              {t("patroli.insiden")}
            </button>
          </div>

          <p className="lp-patrol-form-label">{t("patroli.catatanLapangan")}</p>
          <textarea
            className="lp-patrol-notes"
            placeholder={t("patroli.contohCatatan")}
            value={reportNotes}
            onChange={(e) => setReportNotes(e.target.value)}
            rows={3}
          />

          <button
            type="button"
            className="lp-patrol-photo-btn"
            onClick={() => photoInputRef.current?.click()}
            disabled={photoUploading}
          >
            {photoUploading ? t("patroli.mengunggah") : reportPhoto ? t("patroli.fotoTerlampir") : t("patroli.ambilFoto")}
          </button>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handlePhotoUpload(e)}
            style={{ position: "absolute", opacity: 0, width: 0, height: 0, pointerEvents: "none" }}
            aria-label={t("patroli.ambilFotoAria")}
          />
          <p className="lp-patrol-photo-help">
            {t("patroli.bantuanFoto")}
          </p>
          {reportPhoto && (
            <div style={{ position: "relative", width: 80, height: 80, marginTop: 4 }}>
              <img
                src={mediaUrl(reportPhoto)}
                alt={t("patroli.fotoLapang")}
                style={{ width: 80, height: 80, objectFit: "cover", borderRadius: 8 }}
              />
              <button
                type="button"
                aria-label={t("patroli.hapusFoto")}
                onClick={() => setReportPhoto(null)}
                style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: "50%", border: 0, background: "#dc2626", color: "#fff", cursor: "pointer" }}
              >
                ×
              </button>
            </div>
          )}
        </div>

        {locationError ? (
          <p className="lp-patrol-error" role="alert">
            {locationError}
          </p>
        ) : null}
        {submitSuccess ? (
          <p className="lp-patrol-success" role="status">
            ✓ {submitSuccess} {t("patroli.progres", { selesai: completedCount, total: totalCount })}
          </p>
        ) : null}

        <button
          type="button"
          className="lp-patrol-submit"
          onClick={() => void handleSubmit()}
          disabled={submitting || photoUploading || !detectedCp || !reportPhoto}
        >
          {submitting ? t("patroli.mengirimTitik") : t("patroli.kirimLaporan")}
        </button>
        {!reportPhoto ? (
          <p className="lp-patrol-photo-help" role="note">
            {t("patroli.tombolKirimAktif")}
          </p>
        ) : null}

        <p className="lp-tactical-footer">Cakra Guard™</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {IS_ANDROID_BUILD ? (
        <AndroidPageHeader
          title={t("patroli.patroli")}
          description={t("patroli.patroliSub")}
          actions={<AndroidActions className="no-print" actions={androidHeaderActions} />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[var(--lp-ink)]">
              {t("patroli.judulWeb")}
            </h1>
            <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
              {t("patroli.subWeb")}
            </p>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setOfflineMode((v) => !v)}>
              {patrolOffline ? <WifiOff className="h-4 w-4" /> : <Wifi className="h-4 w-4" />}
              <span>{patrolOffline ? t("patroli.modeOfflineOn") : t("patroli.modeOfflineOff")}</span>
            </Button>
            {canCreateBarcode && (
              <Button variant="outline" size="sm" onClick={() => setPrintQrModal(true)}>
                <Printer className="h-4 w-4" />
                <span>{t("patroli.cetakQrPdf")}</span>
              </Button>
            )}
            {canCreateBarcode && (
              <Button size="sm" onClick={() => setNewCpOpen(true)}>
                <Plus className="h-4 w-4" />
                <span>{t("patroli.buatBarcodeJudul")}</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {patrolOffline ? (
        <div className="rounded-lg border border-[var(--lp-line)] bg-[var(--lp-navy-soft)] p-3 text-sm text-[var(--lp-navy)]" role="status">
          {t("patroli.modeOfflineAktif")}
        </div>
      ) : null}

      {/* Antrean offline */}
      {can("patrols.self") &&
        (IS_ANDROID_BUILD ? (
          <AndroidCompactCard
            title={t("patroli.antreanOffline")}
            description={t("patroli.siapSinkron", { jumlah: offlineQueue.length })}
            actions={
              <AndroidActions
                actions={[
                  {
                    id: "add-scan",
                    label: `Scan (${offlineQueue.length})`,
                    icon: <MapPin className="h-4 w-4" />,
                    tone: "secondary",
                    onClick: () => void queueOfflineScan(),
                  },
                  {
                    id: "sync",
                    label: syncOfflineMutation.isPending ? t("patroli.sinkronProses") : t("patroli.sinkronkan"),
                    icon: <RefreshCw className="h-4 w-4" />,
                    tone: "primary",
                    disabled: offlineQueue.length === 0 || syncOfflineMutation.isPending,
                    onClick: () => syncOfflineMutation.mutate(offlineQueue),
                  },
                ]}
              />
            }
          >
            {locationError ? (
              <p className="text-sm text-[var(--lp-alert-ink)]" role="alert">
                {locationError}
              </p>
            ) : null}
            {offlineQueue.length ? (
              <AndroidCompactList label={t("patroli.antreanScanOffline")}>
                {offlineQueue.map((item) => (
                  <AndroidCompactItem
                    key={item.idempotencyKey}
                    title={item.checkpointName}
                    meta={item.scannedAt}
                    summary={t("patroli.lokalGps")}
                  >
                    <p>{t("patroli.kunci", { kunci: item.idempotencyKey })}</p>
                    <p>
                      GPS: {item.lat.toFixed(5)}, {item.lng.toFixed(5)} · ±{item.accuracyM ?? "-"} m
                    </p>
                    <p>{t("patroli.catatanNilai", { catatan: item.notes })}</p>
                  </AndroidCompactItem>
                ))}
              </AndroidCompactList>
            ) : (
              <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("patroli.belumAdaAntrean")}</p>
            )}
          </AndroidCompactCard>
        ) : (
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <WifiOff className="h-4 w-4 text-[var(--lp-amber-ink)]" />
                  <span>{t("patroli.antreanJudulWeb")}</span>
                </CardTitle>
                <CardDescription>
                  {t("patroli.antreanSubWeb")}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => void queueOfflineScan()}>
                  {t("patroli.tambahScan", { jumlah: offlineQueue.length })}
                </Button>
                <Button
                  size="sm"
                  disabled={offlineQueue.length === 0 || syncOfflineMutation.isPending}
                  onClick={() => syncOfflineMutation.mutate(offlineQueue)}
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>{t("patroli.sinkronkanSekarang")}</span>
                </Button>
              </div>
            </CardHeader>
            {locationError && (
              <p className="border-t border-[var(--lp-line)] px-4 py-2 text-sm text-[var(--lp-alert-ink)]" role="alert">
                {locationError}
              </p>
            )}
          </Card>
        ))}

      {IS_ANDROID_BUILD ? (
        <>
          <AndroidCompactCard title="Checkpoint" description={t("patroli.detailQr")}>
            {data?.checkpoints.length ? (
              <AndroidCompactList label={t("patroli.daftarCheckpoint")}>
                {data.checkpoints.map((cp) => (
                  <AndroidCompactItem
                    key={cp.id}
                    title={`${cp.code} · ${cp.name}`}
                    meta={`${cp.site_name} · ${t("patroli.radiusSingkat", { m: cp.radius_m })}`}
                    leading={
                      qrImages[cp.id] ? (
                        <img
                          src={qrImages[cp.id]}
                          alt=""
                          className="h-10 w-10 rounded-[var(--lp-radius-control)] border border-[var(--lp-line)] object-cover"
                        />
                      ) : null
                    }
                  >
                    {qrImages[cp.id] ? (
                      <img
                        src={qrImages[cp.id]}
                        alt={`QR Code ${cp.code}`}
                        className="h-28 w-28 rounded-[var(--lp-radius-control)] border border-[var(--lp-line)] bg-[var(--lp-surface)] p-1"
                      />
                    ) : null}
                    <p>{t("patroli.kodeQr", { kode: cp.qr_secret })}</p>
                  </AndroidCompactItem>
                ))}
              </AndroidCompactList>
            ) : (
              <p className="py-2 text-sm text-[var(--lp-ink-soft)]">{t("patroli.belumAdaCheckpoint")}</p>
            )}
          </AndroidCompactCard>

          {data?.routes.length ? (
            <AndroidCompactCard title={t("patroli.rutePatroli")} description={t("patroli.intervalToleransi")}>
              <AndroidCompactList label={t("patroli.daftarRute")}>
                {data.routes.map((route) => (
                  <AndroidCompactItem
                    key={route.id}
                    title={route.name}
                    meta={`${route.site_name} · ${t("patroli.tiapMenit", { menit: route.interval_minutes })}`}
                    summary={t("patroli.nCheckpoint", { jumlah: route.checkpoint_ids.split(",").filter(Boolean).length })}
                  >
                    <p>{t("patroli.toleransi", { menit: route.tolerance_minutes })}</p>
                  </AndroidCompactItem>
                ))}
              </AndroidCompactList>
            </AndroidCompactCard>
          ) : null}
        </>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {data?.checkpoints.map((cp) => (
            <Card key={cp.id} className="flex flex-col justify-between">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between text-sm text-[var(--lp-ink-soft)]">
                  <span className="font-mono font-semibold text-[var(--lp-safe-ink)]">
                    {cp.code}
                  </span>
                  <span>{t("patroli.radiusSingkat", { m: cp.radius_m })}</span>
                </div>
                <CardTitle className="text-sm">{cp.name}</CardTitle>
                <CardDescription>{cp.site_name}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col items-center gap-3">
                {qrImages[cp.id] ? (
                  <img
                    src={qrImages[cp.id]}
                    alt={`QR Code ${cp.code}`}
                    className="h-32 w-32 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] p-1.5"
                  />
                ) : (
                  <div className="h-32 w-32 rounded-lg bg-[var(--lp-line)] " />
                )}
                <span className="font-mono text-sm text-[var(--lp-ink-soft)]">{cp.qr_secret}</span>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {IS_ANDROID_BUILD ? (
        data?.logs.length ? (
          <AndroidCompactCard
            title={t("patroli.logAktivitas")}
            description={t("patroli.detailCatatanKunci")}
          >
            <AndroidCompactList label={t("patroli.daftarAktivitas")}>
              {data.logs.map((log) => {
                const tone = (
                  log.status === "on_time"
                    ? "emerald"
                    : log.status === "late"
                      ? "amber"
                      : "red"
                ) as "emerald" | "amber" | "red";
                return (
                  <AndroidCompactItem
                    key={log.id}
                    title={`${log.checkpoint_code} · ${log.checkpoint_name}`}
                    meta={`${log.guard_name} · ${formatTimestampTz(log.scanned_at, timezone)}`}
                    summary={<span className="tabular-nums">{t("patroli.dariCp", { m: log.distance_m })}</span>}
                    status={<StatusText tone={tone}>{patrolStatusLabel(log.status)}</StatusText>}
                  >
                    <p>Site: {log.site_name}</p>
                    <p>{t("patroli.catatanNilai", { catatan: log.notes || "-" })}</p>
                    <p>{t("patroli.kunci", { kunci: log.idempotency_key })}</p>
                  </AndroidCompactItem>
                );
              })}
            </AndroidCompactList>
          </AndroidCompactCard>
        ) : null
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t("patroli.logAktivitasJudul")}</CardTitle>
            <CardDescription>{t("patroli.logAktivitasSub")}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--lp-line)] text-[var(--lp-ink-soft)]">
                <tr>
                  <th className="py-2 pr-4 font-medium">{t("patroli.waktuScan", { zona: timezone })}</th>
                  <th className="py-2 pr-4 font-medium">{t("patroli.petugas")}</th>
                  <th className="py-2 pr-4 font-medium">Checkpoint</th>
                  <th className="py-2 pr-4 font-medium">{t("patroli.jarakGps")}</th>
                  <th className="py-2 pr-4 font-medium">{t("patroli.catatan")}</th>
                  <th className="py-2 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lp-line)]">
                {data?.logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-4 font-mono text-sm tabular-nums">
                      {formatTimestampTz(log.scanned_at, timezone)}
                    </td>
                    <td className="py-2.5 pr-4 font-medium">{log.guard_name}</td>
                    <td className="py-2.5 pr-4">
                      <span className="font-mono text-[var(--lp-safe-ink)]">
                        {log.checkpoint_code}
                      </span>{" "}
                      · {log.checkpoint_name}
                    </td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums">{log.distance_m}m</td>
                    <td className="py-2.5 pr-4 text-[var(--lp-ink-soft)] max-w-xs truncate">{log.notes}</td>
                    <td className="py-2.5 text-right">
                      <StatusText
                        tone={
                          log.status === "on_time"
                            ? "emerald"
                            : log.status === "late"
                              ? "amber"
                              : "red"
                        }
                      >
                        {log.status === "on_time"
                          ? t("patroli.tepatWaktu")
                          : log.status === "late"
                            ? t("patroli.terlambat")
                            : log.status === "location_invalid"
                              ? t("patroli.gpsTidakValid")
                              : t("patroli.luarRadius")}
                      </StatusText>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {checkpointDialogs}
    </div>
  );
}
