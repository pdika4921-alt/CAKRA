import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Camera, LogOut, ScanFace, ShieldCheck, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth, type CurrentUser } from "@/lib/auth-context";
import { useBahasa } from "@/lib/bahasa";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { detectFacePresence, preloadFaceModels, validateFaceFrame } from "@/lib/face-scan";

/**
 * Validasi wajah saat akun PERTAMA KALI masuk (APK).
 *
 * Akun yang dibuat admin — satu per satu maupun lewat Tambah Banyak — belum
 * punya data wajah. Selama `face_enrolled === false`, petugas & supervisor
 * hanya melihat layar ini: scan wajah sendiri (sekali) atau keluar. Hasilnya
 * menjadi acuan verifikasi absensi. Server menolak bila wajah sudah dipakai
 * akun lain atau bila akun ini sudah punya data wajah.
 *
 * `face_enrolled` yang tidak ada (server lama) TIDAK memblokir siapa pun.
 */
const PERAN_WAJIB_WAJAH: ReadonlyArray<CurrentUser["role"]> = ["guard", "supervisor"];

export function perluDaftarWajah(user: CurrentUser | null | undefined): boolean {
  return Boolean(
    IS_ANDROID_BUILD && user && PERAN_WAJIB_WAJAH.includes(user.role) && user.face_enrolled === false,
  );
}

export default function PenjagaWajah({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!perluDaftarWajah(user)) return <>{children}</>;
  return <LayarDaftarWajah />;
}

type StatusWajah = "idle" | "memuat" | "tidak-ada" | "banyak" | "siap" | "galat";

function LayarDaftarWajah() {
  const { user, refreshProfile, logout } = useAuth();
  const { t } = useBahasa();
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sibukDeteksi = useRef(false);
  const [kamera, setKamera] = useState(false);
  const [status, setStatus] = useState<StatusWajah>("idle");
  const [setuju, setSetuju] = useState(false);
  const [proses, setProses] = useState<"memindai" | "menyimpan" | null>(null);
  const [galat, setGalat] = useState<string | null>(null);

  useEffect(() => {
    void preloadFaceModels();
    return () => streamRef.current?.getTracks().forEach((tr) => tr.stop());
  }, []);

  // Sembunyikan menu melayang/SOS selama layar ini tampil.
  useEffect(() => {
    document.body.dataset.faceCamera = "open";
    return () => {
      delete document.body.dataset.faceCamera;
    };
  }, []);

  const tutupKamera = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setKamera(false);
    setStatus("idle");
  };

  const bukaKamera = async () => {
    setGalat(null);
    setStatus("memuat");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setKamera(true);
    } catch {
      setStatus("galat");
      setGalat(t("wajah.kameraGagal"));
    }
  };

  // Pasang stream setelah <video> dirender.
  useEffect(() => {
    if (!kamera) return;
    const video = videoRef.current;
    if (!video || !streamRef.current) return;
    video.srcObject = streamRef.current;
    void video.play().catch(() => {});
  }, [kamera]);

  // Umpan balik langsung: wajah terdeteksi / tidak / lebih dari satu.
  useEffect(() => {
    if (!kamera) return;
    let berhenti = false;
    const tick = async () => {
      const video = videoRef.current;
      if (berhenti || sibukDeteksi.current || !video || video.readyState < 2 || !video.videoWidth) return;
      sibukDeteksi.current = true;
      try {
        const ada = await detectFacePresence(video);
        if (berhenti) return;
        setStatus(ada.count === 0 ? "tidak-ada" : ada.count > 1 ? "banyak" : "siap");
      } catch {
        if (!berhenti) setStatus("galat");
      } finally {
        sibukDeteksi.current = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 800);
    return () => {
      berhenti = true;
      window.clearInterval(timer);
    };
  }, [kamera]);

  const pindai = async () => {
    setGalat(null);
    if (!setuju) {
      setGalat(t("wajah.perluSetuju"));
      return;
    }
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    setProses("memindai");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
      const ada = await detectFacePresence(canvas);
      if (ada.count === 0) throw new Error(t("wajah.posisikan"));
      if (ada.count > 1) throw new Error(t("absen.multiWajah"));
      const embedding = await validateFaceFrame(canvas);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (!blob) throw new Error(t("akun.scanGagal"));
      setProses("menyimpan");
      const form = new FormData();
      form.append("photo", blob, "wajah.jpg");
      form.append("faceEmbedding", JSON.stringify(embedding));
      form.append("biometricConsent", "1");
      await apiFetch("/api/me/face-enrollment", { method: "POST", body: form });
      tutupKamera();
      await refreshProfile(); // face_enrolled = true → penjaga membuka dasbor
    } catch (err) {
      setGalat(err instanceof Error ? err.message : t("akun.scanGagal"));
    } finally {
      setProses(null);
    }
  };

  const keluar = async () => {
    tutupKamera();
    await logout();
    navigate("/login");
  };

  const petunjuk =
    status === "siap"
      ? t("wajah.terdeteksi")
      : status === "banyak"
        ? t("absen.multiWajah")
        : status === "tidak-ada"
          ? t("wajah.posisikan")
          : status === "memuat"
            ? t("akun.mendeteksiWajah")
            : t("wajah.posisikan");

  return (
    <main className="lp-wajib-wajah" role="main" aria-labelledby="lp-wajib-wajah-judul">
      <div className="lp-wajib-wajah-kartu">
        <span className="lp-wajib-wajah-ikon" aria-hidden="true">
          <ScanFace />
        </span>
        <h1 id="lp-wajib-wajah-judul">{t("wajah.judul")}</h1>
        <p className="lp-wajib-wajah-nama">{user?.full_name}</p>
        <p className="lp-wajib-wajah-sub">{t("wajah.sub")}</p>

        {kamera ? (
          <div className={`lp-wajib-wajah-bingkai is-${status}`}>
            <video ref={videoRef} autoPlay muted playsInline />
            <span className="lp-wajib-wajah-panduan" aria-hidden="true" />
            <button
              type="button"
              className="lp-wajib-wajah-tutup"
              aria-label={t("wajah.tutupKamera")}
              onClick={tutupKamera}
              disabled={proses !== null}
            >
              <X aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {kamera ? (
          <p className={`lp-wajib-wajah-status is-${status}`} role="status" aria-live="polite">
            {petunjuk}
          </p>
        ) : null}

        <label className="lp-wajib-wajah-setuju">
          <input type="checkbox" checked={setuju} onChange={(e) => setSetuju(e.target.checked)} />
          <span>{t("wajah.setuju")}</span>
        </label>

        {galat ? (
          <p className="lp-wajib-wajah-galat" role="alert">
            {galat}
          </p>
        ) : null}

        {kamera ? (
          <button
            type="button"
            className="lp-wajib-wajah-utama"
            onClick={() => void pindai()}
            disabled={proses !== null || status !== "siap"}
          >
            <ShieldCheck aria-hidden="true" />
            {proses === "memindai"
              ? t("wajah.memindai")
              : proses === "menyimpan"
                ? t("wajah.menyimpan")
                : t("wajah.ambil")}
          </button>
        ) : (
          <button
            type="button"
            className="lp-wajib-wajah-utama"
            onClick={() => void bukaKamera()}
            disabled={status === "memuat"}
          >
            <Camera aria-hidden="true" />
            {t("wajah.mulai")}
          </button>
        )}
        <button type="button" className="lp-wajib-wajah-keluar" onClick={() => void keluar()}>
          <LogOut aria-hidden="true" />
          {t("wajah.keluar")}
        </button>
      </div>
    </main>
  );
}
