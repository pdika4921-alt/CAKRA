import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Fingerprint,
  Headset,
  KeyRound,
  Loader2,
  Mail,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from "lucide-react";
import {
  FieldIcon,
  ProSignInAnimation,
} from "@/components/login/pro-sign-in-animation";
import { ApiError, apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { getDeviceIdentity } from "@/lib/device";
import { getCurrentDeviceLocation } from "@/lib/device-location";
import { IS_ANDROID_BUILD, IS_NATIVE_APP } from "@/lib/platform";
import { validateFaceFrame } from "@/lib/face-scan";
import { BiometricAuth } from "@aparajita/capacitor-biometric-auth";
import { APP_VERSION_LABEL } from "@/lib/app-version";

interface RequestOtpResponse {
  ok: boolean;
  email: string;
  expiresIn: number;
  resendAfter: number;
  message?: string;
  devCode?: string;
}

interface VerifyOtpResponse {
  token: string;
  refreshToken?: string;
}

const TRIAL_ACCOUNTS: Array<{ email: string; role: string; label: string }> = [
  { email: "owner@cakra.id", role: "owner", label: "Owner" },
  { email: "admin@cakra.id", role: "company_admin", label: "Admin Perusahaan" },
  { email: "komandan@cakra.id", role: "supervisor", label: "Kepala Regu" },
  { email: "petugas@cakra.id", role: "guard", label: "Petugas" },
];

export default function LoginPage() {
  const navigate = useNavigate();
  const { user, loginWithToken } = useAuth();

  const [mode, setMode] = useState<"login" | "register" | "claim" | "company">("login");
  const [trialOpen, setTrialOpen] = useState(false);
  const [loginMethod, setLoginMethod] = useState<"password" | "fingerprint" | "otp">("password");
  const [needsAdminClaim, setNeedsAdminClaim] = useState(false);
  const [adminEmail, setAdminEmail] = useState("admin@aplikasipatroli.id");

  const [identifier, setIdentifier] = useState("admin@aplikasipatroli.id");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [csOpen, setCsOpen] = useState(false);
  const [csInput, setCsInput] = useState("");
  const [csSending, setCsSending] = useState(false);
  const [csMessages, setCsMessages] = useState<Array<{from:"ai"|"user"; text:string}>>([
    { from: "ai", text: "Halo, saya Asisten Cakra Guard. Ada kendala login? Ketik masalah Anda (contoh: lupa sandi, OTP tidak masuk, akun terkunci)." }
  ]);
  const csBodyRef = useRef<HTMLDivElement | null>(null);
  const csInputRef = useRef<HTMLInputElement | null>(null);

  /**
   * Bantuan CS dibuka sebagai layar penuh tersendiri, bukan panel yang
   * menempel di bawah tombol.
   *
   * Pada bentuk lama kolom ketik berada di bawah form masuk, jadi pengguna
   * harus menggulir halaman login dulu baru bisa mengetik - persis keluhan
   * yang sama dengan kamera Face ID di layar absensi. Karena sekarang layarnya
   * menutup seluruh viewport, gulir latar dikunci supaya tidak ada dua area
   * gulir yang saling berebut, dan Escape dipakai sebagai jalan keluar kedua
   * selain tombol kembali.
   */
  useEffect(() => {
    if (!csOpen) return;
    const gulirSebelumnya = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const tutupDenganEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setCsOpen(false);
    };
    window.addEventListener("keydown", tutupDenganEsc);
    const fokus = window.setTimeout(() => csInputRef.current?.focus(), 60);
    return () => {
      document.body.style.overflow = gulirSebelumnya;
      window.removeEventListener("keydown", tutupDenganEsc);
      window.clearTimeout(fokus);
    };
  }, [csOpen]);

  // Pesan terbaru selalu terlihat tanpa pengguna menggulir sendiri.
  useEffect(() => {
    const el = csBodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [csMessages, csSending, csOpen]);

  /**
   * Jawaban cadangan yang dihitung di HP, dipakai HANYA bila server tidak
   * dapat dijangkau.
   *
   * Sebelumnya enam pola ini adalah satu-satunya "asisten" di halaman login:
   * pertanyaan di luar polanya selalu dijawab satu kalimat umum yang sama.
   * Sekarang jawaban sebenarnya datang dari server (/api/cs/publik/pesan) yang
   * memegang pengetahuan aplikasi. Pola ini tetap dipertahankan karena layar
   * login justru sering dibuka ketika koneksi sedang bermasalah — dan saat itu
   * jawaban kasar masih lebih berguna daripada pesan galat.
   */
  const balasanCadanganLokal = (t: string): string => {
    const lower = t.toLowerCase();
    if (/(lupa|reset|sandi|password|kata sandi)/.test(lower)) return "Untuk lupa kata sandi: gunakan menu reset/lupa sandi jika tersedia, atau minta admin perusahaan/super admin reset akses Anda. Siapkan NIK/email terdaftar untuk verifikasi.";
    if (/(otp|kode|verifikasi)/.test(lower)) return "Jika OTP/kode verifikasi tidak masuk: pastikan nomor/email benar, cek koneksi internet, tunggu sebentar lalu minta kode ulang. Jika masih gagal, hubungi admin perusahaan.";
    if (/(terkunci|blokir|salah sandi|gagal login)/.test(lower)) return "Jika akun terkunci/gagal login: pastikan NIK/email dan kata sandi benar, lalu coba lagi. Bila tetap terkunci, minta admin perusahaan/super admin untuk membuka/reset akses.";
    if (/(daftar|registrasi|persetujuan)/.test(lower)) return "Untuk pendaftaran petugas baru: akun perlu verifikasi dan persetujuan Admin Perusahaan sebelum aktif. Jika sudah mendaftar, konfirmasi ke admin perusahaan Anda.";
    if (/(perangkat|device|hp|imei)/.test(lower)) return "Sesi menerapkan ikatan satu perangkat aktif. Jika ganti perangkat, minta admin perusahaan/super admin melakukan reset perangkat/akses.";
    return "Baik, saya catat kendalanya. Untuk bantuan lebih lanjut, hubungi admin perusahaan/super admin Anda agar akun bisa dicek dan direset dengan aman.";
  };

  /**
   * Mengirim pertanyaan ke asisten dan menampilkan jawabannya (dua arah).
   *
   * Riwayat ikut dikirim agar asisten memahami pertanyaan susulan seperti
   * "kalau yang tadi gagal, lalu bagaimana?" — tanpa riwayat, setiap pesan
   * terbaca sebagai percakapan yang baru dimulai. Server memotong riwayat ini
   * dan tetap memakai instruksinya sendiri, jadi riwayat dari HP tidak dapat
   * dipakai memperluas kewenangan asisten.
   */
  const sendCsChat = async () => {
    const t = csInput.trim();
    if (!t || csSending) return;

    // Riwayat diambil SEBELUM pesan ini ditambahkan, supaya pertanyaan
    // sekarang tidak terkirim dua kali (server menaruhnya sendiri di akhir).
    const riwayat = csMessages.slice(-8).map((m) => ({
      peran: m.from === "user" ? "pengguna" : "asisten",
      isi: m.text,
    }));

    setCsMessages((m) => [...m, { from: "user", text: t }]);
    setCsInput("");
    setCsSending(true);
    try {
      const res = await apiFetch<{ balasan?: string }>("/api/cs/publik/pesan", {
        method: "POST",
        body: JSON.stringify({ pesan: t, riwayat }),
      });
      setCsMessages((m) => [
        ...m,
        { from: "ai", text: res.balasan || balasanCadanganLokal(t) },
      ]);
    } catch (error) {
      // Batas laju dijawab apa adanya: itu pesan yang perlu dibaca pengguna.
      // Kegagalan lain (server mati, offline) jatuh ke jawaban lokal supaya
      // layar bantuan tidak menjadi jalan buntu saat koneksi buruk.
      const pesanGalat =
        error instanceof ApiError && error.status === 429
          ? error.message
          : balasanCadanganLokal(t);
      setCsMessages((m) => [...m, { from: "ai", text: pesanGalat }]);
    } finally {
      setCsSending(false);
    }
  };
  const [claimPassword, setClaimPassword] = useState("");
  const [claimConfirm, setClaimConfirm] = useState("");

  // Registrasi perusahaan baru (trial)
  const [coName, setCoName] = useState("");
  const [coSite, setCoSite] = useState("");
  const [coAddress, setCoAddress] = useState("");
  const [coOwner, setCoOwner] = useState("");
  const [coEmail, setCoEmail] = useState("");
  const [coPhone, setCoPhone] = useState("");
  const [coPassword, setCoPassword] = useState("");
  const [coAgree, setCoAgree] = useState(false);

  // Self-register fields
  const [regNik, setRegNik] = useState("");
  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regCompanyId, setRegCompanyId] = useState("1");
  const [regSiteId, setRegSiteId] = useState("1");
  const [biometricConsent, setBiometricConsent] = useState(false);
  const [faceEnrollmentUrl, setFaceEnrollmentUrl] = useState<string | null>(null);
  const [faceEmbedding, setFaceEmbedding] = useState<number[] | null>(null);
  const [faceScanning, setFaceScanning] = useState(false);
  const [faceCameraOpen, setFaceCameraOpen] = useState(false);
  const faceVideoRef = useRef<HTMLVideoElement>(null);
  const faceStreamRef = useRef<MediaStream | null>(null);

  // Login email OTP: hanya untuk email yang sudah terdaftar saat pendaftaran.
  const [otpStep, setOtpStep] = useState<"email" | "otp">("email");
  const [otpEmail, setOtpEmail] = useState("");
  const [otpDigits, setOtpDigits] = useState<string[]>(Array(6).fill(""));
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [otpDevCode, setOtpDevCode] = useState<string | null>(null);
  const [otpExpiresIn, setOtpExpiresIn] = useState(0);
  const [otpResendIn, setOtpResendIn] = useState(0);
  const otpInputsRef = useRef<Array<HTMLInputElement | null>>([]);

  const [publicSites, setPublicSites] = useState<
    Array<{ id: number; company_id: number; name: string; timezone: string }>
  >([]);
  const [publicCompanies, setPublicCompanies] = useState<
    Array<{ id: number; name: string }>
  >([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const { fingerprint: deviceFingerprint, model: deviceModel } = getDeviceIdentity();

  useEffect(() => {
    // Modul 1.2 & 1.3: sesi yang masih berlaku TIDAK boleh dipaksa login
    // ulang, termasuk di APK setelah aplikasi dimatikan sistem atau HP
    // restart. Pengguna langsung masuk dashboard; bila perlu verifikasi
    // ulang, PenjagaIdle yang menampilkan kunci PIN/biometrik — bukan form
    // login penuh.
    if (user) {
      navigate("/dashboard", { replace: true });
    }
  }, [user, navigate]);

  // Hitung mundur OTP dan jeda kirim ulang.
  useEffect(() => {
    if (loginMethod !== "otp" || otpStep !== "otp") return;
    const timer = window.setInterval(() => {
      setOtpExpiresIn((v) => (v > 0 ? v - 1 : 0));
      setOtpResendIn((v) => (v > 0 ? v - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loginMethod, otpStep]);

  useEffect(() => {
    if (loginMethod === "otp" && otpStep === "otp") {
      otpInputsRef.current[0]?.focus();
    }
  }, [loginMethod, otpStep]);

  useEffect(() => {
    apiFetch<{
      needsAdminClaim: boolean;
      hasEnvBootstrap: boolean;
      adminEmail: string;
    }>("/api/auth/bootstrap-status")
      .then((res) => {
        setNeedsAdminClaim(res.needsAdminClaim);
        setAdminEmail(res.adminEmail);
        if (res.needsAdminClaim) {
          setMode("claim");
        }
      })
      .catch(() => {});

    apiFetch<{
      companies: Array<{ id: number; name: string }>;
      sites: Array<{ id: number; company_id: number; name: string; timezone: string }>;
    }>("/api/public/sites")
      .then((res) => {
        setPublicCompanies(res.companies);
        setPublicSites(res.sites);

        /*
         * Samakan pilihan dengan data yang BARU datang.
         *
         * regCompanyId dan regSiteId dimulai dari "1" karena dulu PT dan site
         * pertama memang ber-id 1. Setelah basis data dibersihkan (7 Des 2026)
         * id-nya tidak lagi 1: di server hanya tersisa site id=5. Nilai "1"
         * tidak cocok dengan satu pun <option>, dan pada keadaan itu browser
         * MENAMPILKAN opsi pertama sementara state tetap "1" — tampilan dan
         * data yang terkirim berbeda tanpa tanda apa pun.
         *
         * Akibatnya pendaftaran petugas mengirim siteId: 1 yang tidak ada,
         * INSERT melanggar FOREIGN KEY, dan pengguna hanya melihat "Terjadi
         * kesalahan di server". Karena itu pilihan selalu ditarik ke data
         * nyata begitu daftarnya tiba.
         */
        const ptPertama = res.companies[0];
        if (ptPertama) {
          const adaPt = res.companies.some((c) => String(c.id) === regCompanyId);
          const ptDipakai = adaPt ? regCompanyId : String(ptPertama.id);
          setRegCompanyId(ptDipakai);
          const siteMilikPt = res.sites.filter((s) => String(s.company_id) === ptDipakai);
          const adaSite = siteMilikPt.some((s) => String(s.id) === regSiteId);
          if (!adaSite) setRegSiteId(siteMilikPt[0] ? String(siteMilikPt[0].id) : "");
        }
      })
      .catch(() => {});
    // Dijalankan sekali saat layar masuk dibuka; nilai awal regCompanyId /
    // regSiteId sengaja dibaca apa adanya di dalam .then().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleClaimAdmin = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (claimPassword.length < 8) {
      setError("Kata sandi Admin minimal 8 karakter.");
      return;
    }
    if (claimPassword !== claimConfirm) {
      setError("Konfirmasi kata sandi tidak cocok.");
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string }>("/api/auth/claim-admin", {
        method: "POST",
        body: JSON.stringify({
          password: claimPassword,
          deviceFingerprint,
          deviceModel,
        }),
      });
      await loginWithToken(res.token);
      navigate("/dashboard", { replace: IS_NATIVE_APP });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengklaim akun Admin.");
    } finally {
      setLoading(false);
    }
  };

  const handleBiometricLogin = async () => {
    setError(null);
    try {
      const savedIdentifier = window.localStorage.getItem("cakra-guard.biometric-identifier");
      if (!savedIdentifier) throw new Error("Login biometrik belum diaktifkan. Masuk dengan kata sandi sekali terlebih dahulu.");
      await BiometricAuth.authenticate({ reason: "Verifikasi untuk masuk ke Cakra Guard", androidTitle: "Login Cakra Guard", androidSubtitle: "Gunakan sidik jari atau biometrik perangkat", allowDeviceCredential: false, androidConfirmationRequired: true });
      const savedPassword = window.localStorage.getItem("cakra-guard.biometric-secret");
      if (!savedPassword) throw new Error("Data login biometrik belum tersedia. Silakan login dengan kata sandi.");
      const res = await apiFetch<{ token: string }>("/api/auth/login", { method: "POST", body: JSON.stringify({ identifier: savedIdentifier, password: savedPassword, deviceFingerprint, deviceModel }) });
      await loginWithToken(res.token);
      navigate("/dashboard", { replace: IS_NATIVE_APP });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verifikasi biometrik gagal.");
    }
  };

  const handleTrialLogin = async (email: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string }>("/api/auth/trial-login", { method: "POST", body: JSON.stringify({ email, deviceFingerprint, deviceModel }) });
      await loginWithToken(res.token);
      navigate("/dashboard", { replace: IS_NATIVE_APP });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login trial gagal.");
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          identifier,
          password,
          deviceFingerprint,
          deviceModel,
        }),
      });
      await loginWithToken(res.token);
      if (IS_ANDROID_BUILD) {
        window.localStorage.setItem("cakra-guard.biometric-identifier", identifier.trim());
        window.localStorage.setItem("cakra-guard.biometric-secret", password);
      }
      navigate("/dashboard", { replace: IS_NATIVE_APP });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal masuk ke sistem.");
    } finally {
      setLoading(false);
    }
  };

  const formatOtpCountdown = (total: number) => {
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  const handleRequestOtp = async (event?: FormEvent) => {
    event?.preventDefault();
    const clean = otpEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setOtpError("Masukkan alamat email yang valid.");
      return;
    }
    setOtpBusy(true);
    setOtpError(null);
    setOtpNotice(null);
    try {
      const result = await apiFetch<RequestOtpResponse>("/api/auth/request-otp", {
        method: "POST",
        body: JSON.stringify({
          email: clean,
          deviceFingerprint,
          deviceModel,
        }),
      });
      setOtpEmail(clean);
      setOtpStep("otp");
      setOtpDigits(Array(6).fill(""));
      setOtpExpiresIn(result.expiresIn || 300);
      setOtpResendIn(result.resendAfter || 60);
      setOtpDevCode(result.devCode ?? null);
      setOtpNotice(
        result.devCode
          ? "Mode uji lokal: kode OTP ditampilkan di bawah."
          : result.message || "Kode OTP telah dikirim ke email Anda.",
      );
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : "Gagal mengirim OTP.");
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (code: string) => {
    if (otpBusy) return;
    setOtpBusy(true);
    setOtpError(null);
    try {
      const result = await apiFetch<VerifyOtpResponse>("/api/auth/verify-otp", {
        method: "POST",
        body: JSON.stringify({
          email: otpEmail,
          code,
          deviceFingerprint,
          deviceModel,
        }),
      });
      await loginWithToken(result.token, result.refreshToken);
      navigate("/dashboard", { replace: IS_NATIVE_APP });
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : "Kode OTP tidak valid.");
      setOtpDigits(Array(6).fill(""));
      otpInputsRef.current[0]?.focus();
    } finally {
      setOtpBusy(false);
    }
  };

  const applyOtpDigits = (next: string[]) => {
    setOtpDigits(next);
    const joined = next.join("");
    if (joined.length === 6 && next.every((digit) => digit !== "")) {
      void handleVerifyOtp(joined);
    }
  };

  const handleOtpDigitChange = (index: number, raw: string) => {
    const only = raw.replace(/\D/g, "");
    if (!only) {
      const next = [...otpDigits];
      next[index] = "";
      setOtpDigits(next);
      return;
    }
    const next = [...otpDigits];
    // Mendukung paste/tempel beberapa digit sekaligus.
    for (let i = 0; i < only.length && index + i < 6; i += 1) {
      next[index + i] = only[i];
    }
    applyOtpDigits(next);
    const focusIndex = Math.min(index + only.length, 5);
    otpInputsRef.current[focusIndex]?.focus();
  };

  const handleOtpKeyDown = (
    index: number,
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === "Backspace" && !otpDigits[index] && index > 0) {
      otpInputsRef.current[index - 1]?.focus();
    }
    if (event.key === "ArrowLeft" && index > 0) otpInputsRef.current[index - 1]?.focus();
    if (event.key === "ArrowRight" && index < 5) otpInputsRef.current[index + 1]?.focus();
  };

  const switchLoginMethod = (next: "password" | "fingerprint" | "otp") => {
    setLoginMethod(next);
    setError(null);
    setSuccessMsg(null);
    setOtpError(null);
  };

  const closeFaceCamera = () => {
    faceStreamRef.current?.getTracks().forEach((track) => track.stop());
    faceStreamRef.current = null;
    setFaceCameraOpen(false);
  };

  const openFaceCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } }, audio: false });
      faceStreamRef.current = stream;
      setFaceCameraOpen(true);
      requestAnimationFrame(() => {
        if (faceVideoRef.current) {
          faceVideoRef.current.srcObject = stream;
          void faceVideoRef.current.play();
        }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kamera tidak dapat dibuka. Izinkan akses kamera.");
    }
  };

  const scanRegistrationFace = async () => {
    setError(null);
    setFaceScanning(true);
    try {
      const stream = faceStreamRef.current || await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      const video = faceVideoRef.current || document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      await new Promise((resolve) => setTimeout(resolve, 700));
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
      closeFaceCamera();
      const embedding = await validateFaceFrame(canvas);
       setFaceEmbedding(embedding);
       const blob = await (await fetch(canvas.toDataURL("image/jpeg", 0.9))).blob();
      const formData = new FormData();
      formData.append("photos", blob, "face-enrollment.jpg");
      const uploaded = await apiFetch<{ url: string }>("/api/public/face-enrollment", { method: "POST", body: formData });
      if (!uploaded.url) throw new Error("Scan wajah gagal diunggah.");
      setFaceEnrollmentUrl(uploaded.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scan wajah gagal. Izinkan akses kamera.");
    } finally {
      setFaceScanning(false);
    }
  };

  const handleRegister = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          companyId: Number(regCompanyId),
          siteId: Number(regSiteId),
          nik: regNik,
          fullName: regName,
          email: regEmail,
          phone: regPhone,
          password: regPassword,
          biometricConsent,
          faceEnrollmentUrl,
          faceEmbedding,
        }),
      });
      setSuccessMsg(res.message);
      setRegNik("");
      setRegName("");
      setRegEmail("");
      setRegPhone("");
      setRegPassword("");
      setFaceEnrollmentUrl(null);
      setMode("login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registrasi gagal.");
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterCompany = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      // Lokasi site pertama diambil dari GPS bila diizinkan (bisa diubah nanti).
      let location: { lat: number; lng: number } | null = null;
      try {
        location = await getCurrentDeviceLocation();
      } catch {
        location = null;
      }
      const res = await apiFetch<{ message: string; email: string }>("/api/auth/register-company", {
        method: "POST",
        body: JSON.stringify({
          companyName: coName,
          siteName: coSite,
          siteAddress: coAddress,
          ownerName: coOwner,
          email: coEmail,
          phone: coPhone,
          password: coPassword,
          lat: location?.lat,
          lng: location?.lng,
        }),
      });
      setIdentifier(res.email);
      setPassword("");
      setCoPassword("");
      setMode("login");
      setSuccessMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registrasi perusahaan gagal.");
    } finally {
      setLoading(false);
    }
  };

  const switchMode = (next: "login" | "register" | "claim" | "company") => {
    setMode(next);
    setError(null);
    setSuccessMsg(null);
  };

  return (
    <ProSignInAnimation
      brand="Cakra Guard"
      compact={IS_ANDROID_BUILD}
      title={
        IS_ANDROID_BUILD
          ? "Cakra Guard"
          : mode === "claim"
            ? "Aktivasi awal Super Admin"
            : mode === "company"
              ? "Daftarkan perusahaan Anda"
              : mode === "register"
              ? "Registrasi petugas baru"
              : "Selamat datang kembali."
      }
      subtitle={
        IS_ANDROID_BUILD
          ? "Sistem Patroli & Pengamanan"
          : mode === "claim"
            ? `Tetapkan kata sandi pertama untuk akun ${adminEmail} guna mengamankan portal multi-tenant.`
            : mode === "company"
              ? "Coba gratis selama masa trial. Setelah trial berakhir, perpanjang langganan dari menu Langganan."
              : mode === "register"
              ? "Pengajuan akun petugas memerlukan verifikasi dan persetujuan Admin Perusahaan sebelum aktif."
              : "Gunakan NIK atau email terdaftar. Sesi menerapkan ikatan satu perangkat aktif."
      }
      join={
        IS_ANDROID_BUILD ? (
          <div className="lp-login-cs">
            <button
              type="button"
              className="lp-login-cs-pill"
              aria-expanded={csOpen}
              aria-haspopup="dialog"
              onClick={() => setCsOpen(true)}
            >
              <span className="lp-login-cs-icon" aria-hidden="true">
                <Headset />
              </span>
              Bantuan CS
            </button>
            {csOpen ? (
              <div
                className="lp-login-cs-chat is-layar"
                role="dialog"
                aria-modal="true"
                aria-label="Bantuan CS Cakra Guard"
              >
                <div className="lp-login-cs-chat-head">
                  <button
                    type="button"
                    className="lp-login-cs-kembali"
                    onClick={() => setCsOpen(false)}
                    aria-label="Kembali ke layar masuk"
                  >
                    <ArrowLeft aria-hidden="true" />
                  </button>
                  <span className="lp-login-cs-chat-dot" aria-hidden="true" />
                  <strong>Asisten Cakra Guard</strong>
                  <span className="lp-login-cs-chat-tag">AI aktif</span>
                </div>
                <div
                  className="lp-login-cs-chat-body"
                  ref={csBodyRef}
                  role="log"
                  aria-live="polite"
                  aria-label="Riwayat percakapan bantuan"
                >
                  {csMessages.map((m, i) => (
                    <div key={i} className={m.from === "user" ? "lp-login-cs-msg is-user" : "lp-login-cs-msg is-ai"}>
                      <span className="lp-login-cs-msg-name">{m.from === "user" ? "Anda" : "AI"}</span>
                      <p>{m.text}</p>
                    </div>
                  ))}
                  {csSending ? (
                    <div className="lp-login-cs-msg is-ai">
                      <span className="lp-login-cs-msg-name">AI</span>
                      <p>Sedang mengetik...</p>
                    </div>
                  ) : null}
                </div>
                <div className="lp-login-cs-chat-input">
                  <input
                    ref={csInputRef}
                    value={csInput}
                    maxLength={500}
                    disabled={csSending}
                    onChange={(e) => setCsInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void sendCsChat(); } }}
                    placeholder="Ketik kendala login Anda..."
                    aria-label="Ketik kendala login"
                  />
                  <button
                    type="button"
                    onClick={() => void sendCsChat()}
                    disabled={csSending || !csInput.trim()}
                    aria-label={csSending ? "Mengirim pertanyaan" : "Kirim"}
                  >
                    <ArrowRight aria-hidden="true" />
                  </button>
                </div>
                <p className="lp-login-cs-chat-note">Untuk reset akses/verifikasi akun, admin perusahaan/super admin tetap diperlukan.</p>
              </div>
            ) : null}
          </div>
        ) : IS_NATIVE_APP ? null : (
          <Link to="/" className="lp-login-back">
            <ArrowLeft aria-hidden="true" />
            Kembali ke Beranda
          </Link>
        )
      }
      footer={
        IS_ANDROID_BUILD
          ? APP_VERSION_LABEL
          : "Catatan keamanan: token sesi disimpan di memori aplikasi dan seluruh perubahan penting tercatat di log aktivitas."
      }
    >
      <>
        {!trialOpen && !(IS_ANDROID_BUILD && mode === "login") ? (
          <div className="lp-login-mode">
            {needsAdminClaim ? (
              <button
                type="button"
                className={mode === "claim" ? "active" : ""}
                onClick={() => switchMode("claim")}
              >
                Aktivasi Admin
              </button>
            ) : null}
            <button
              type="button"
              className={mode === "login" ? "active" : ""}
              onClick={() => switchMode("login")}
            >
              Masuk
            </button>
            <button type="button" className={trialOpen ? "active" : ""} onClick={() => { setTrialOpen((value) => !value); if (mode !== "login") switchMode("login"); }}>Trial</button>
            <button
              type="button"
              className={mode === "register" ? "active" : ""}
              onClick={() => { setTrialOpen(false); switchMode("register"); }}
            >
              Daftar Baru
            </button>
            <button
              type="button"
              className={mode === "company" ? "active" : ""}
              onClick={() => { setTrialOpen(false); switchMode("company"); }}
            >
              Daftar Perusahaan
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="lp-login-alert lp-login-alert-error lp-login-rise" role="alert">
            {error}
          </div>
        ) : null}

        {successMsg ? (
          <div className="lp-login-alert lp-login-alert-success lp-login-rise" role="status">
            {successMsg}
          </div>
        ) : null}

        {trialOpen ? <div className="lp-trial-panel"><button type="button" className="lp-trial-back" onClick={() => { setTrialOpen(false); setError(null); setSuccessMsg(null); }}><ArrowLeft aria-hidden="true" />Kembali ke Masuk</button><strong>Coba akses berdasarkan peran</strong><p>Mode simulasi tanpa kata sandi. Tidak untuk data produksi.</p>{TRIAL_ACCOUNTS.map((account) => <button type="button" key={account.email} onClick={() => void handleTrialLogin(account.email)} disabled={loading}><span>{account.email}</span><small>{account.label}</small></button>)}</div> : null}

        {mode === "claim" ? (
          <form onSubmit={handleClaimAdmin}>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-claim-email">
                Akun Super Admin
              </label>
              <div className="lp-login-field">
                <FieldIcon name="mail" className="lp-login-icon" />
                <input
                  id="lp-claim-email"
                  className="lp-login-input"
                  value={adminEmail}
                  disabled
                  readOnly
                />
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-claim-password">
                Kata sandi baru, minimal 8 karakter
              </label>
              <div className="lp-login-field">
                <FieldIcon name="lock" className="lp-login-icon" />
                <input
                  id="lp-claim-password"
                  className="lp-login-input"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Masukkan kata sandi aman"
                  value={claimPassword}
                  onChange={(event) => setClaimPassword(event.target.value)}
                />
                <button
                  type="button"
                  className="lp-login-eye"
                  aria-label={
                    showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"
                  }
                  onClick={() => setShowPassword((value) => !value)}
                >
                  <FieldIcon name="eye" className="lp-login-icon" />
                </button>
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-claim-confirm">
                Ulangi kata sandi
              </label>
              <div className="lp-login-field">
                <FieldIcon name="lock" className="lp-login-icon" />
                <input
                  id="lp-claim-confirm"
                  className="lp-login-input"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Konfirmasi kata sandi"
                  value={claimConfirm}
                  onChange={(event) => setClaimConfirm(event.target.value)}
                />
              </div>
            </div>
            <button type="submit" className="lp-login-submit lp-login-rise" disabled={loading}>
              <KeyRound aria-hidden="true" />
              <span>{loading ? "Mengaktifkan..." : "Klaim akun & masuk dashboard"}</span>
            </button>
          </form>
        ) : null}

        {mode === "login" && !trialOpen ? (
          <>
          {IS_ANDROID_BUILD ? <div className="lp-login-method-toggle" role="tablist" aria-label="Metode login"><button type="button" className={loginMethod === "password" ? "active" : ""} onClick={() => switchLoginMethod("password")}><KeyRound /> Password</button><button type="button" className={loginMethod === "fingerprint" ? "active" : ""} onClick={() => switchLoginMethod("fingerprint")}><Fingerprint /> Fingerprint</button><button type="button" className={loginMethod === "otp" ? "active" : ""} onClick={() => switchLoginMethod("otp")}><Mail /> Email OTP</button></div> : null}
          {loginMethod === "password" ? <form onSubmit={handleLogin}>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-login-identifier">
                Email atau NIK
              </label>
              <div className="lp-login-field">
                <FieldIcon name="mail" className="lp-login-icon" />
                <input
                  id="lp-login-identifier"
                  className="lp-login-input"
                  required
                  autoComplete="username"
                  placeholder={
                    IS_ANDROID_BUILD
                      ? "admin@aplikasipatroli.id"
                      : "admin@aplikasipatroli.id atau 16 digit NIK"
                  }
                  value={identifier}
                  onChange={(event) => setIdentifier(event.target.value)}
                />
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-login-password">
                Kata sandi
              </label>
              <div className="lp-login-field">
                <FieldIcon name="lock" className="lp-login-icon" />
                <input
                  id="lp-login-password"
                  className="lp-login-input"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  placeholder={IS_ANDROID_BUILD ? "••••••••" : "Masukkan kata sandi"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  className="lp-login-eye"
                  aria-label={
                    showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"
                  }
                  onClick={() => setShowPassword((value) => !value)}
                >
                  <FieldIcon name="eye" className="lp-login-icon" />
                </button>
              </div>
            </div>

            {IS_ANDROID_BUILD ? (
              <>
                <div className="lp-login-links lp-login-rise">
                  <button
                    type="button"
                    className="lp-login-forgot"
                    aria-expanded={forgotOpen}
                    onClick={() => setForgotOpen((value) => !value)}
                  >
                    Lupa kata sandi?
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="lp-login-register-link"
                    onClick={() => switchMode("register")}
                  >
                    Daftar Baru
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="lp-login-register-link"
                    onClick={() => switchMode("company")}
                  >
                    Daftar Perusahaan
                  </button>
                </div>
                {forgotOpen ? (
                  <div className="lp-login-alert lp-login-alert-success lp-login-rise" role="status">
                    Hubungi admin perusahaan atau super admin untuk mendapatkan kata sandi baru.
                  </div>
                ) : null}
              </>
            ) : null}

            <div className="lp-login-device lp-login-rise">
              <span className="lp-login-fingerprint">
                <Smartphone aria-hidden="true" />
                <code>{deviceFingerprint}</code>
              </span>
              <span>Ikatan perangkat aktif</span>
            </div>

            <button type="submit" className="lp-login-submit lp-login-rise" disabled={loading}>
              <ShieldCheck aria-hidden="true" />
              <span>{loading ? "Memverifikasi..." : "Masuk ke sistem"}</span>
            </button>

          </form> : loginMethod === "fingerprint" ? <div className="lp-login-fingerprint-panel"><Fingerprint /><strong>Login biometrik</strong><p>Gunakan fingerprint atau biometrik perangkat untuk masuk.</p><button type="button" className="lp-login-submit" onClick={() => void handleBiometricLogin()} disabled={loading}>{loading ? "Memverifikasi..." : "Verifikasi Fingerprint"}</button></div> : (
            <div className="lp-otp-form">
              {otpStep === "email" ? (
                <form onSubmit={handleRequestOtp} className="lp-otp-form">
                  <p className="lp-otp-sub">
                    Masuk dengan email yang terdaftar saat pendaftaran akun.
                    Kami akan mengirim kode verifikasi 6 digit.
                  </p>
                  <label className="lp-otp-label" htmlFor="lp-otp-email">
                    Email terdaftar
                  </label>
                  <div className="lp-otp-input-wrap">
                    <Mail className="lp-otp-input-icon" aria-hidden="true" />
                    <input
                      id="lp-otp-email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      placeholder="nama@perusahaan.com"
                      className="lp-otp-input"
                      value={otpEmail}
                      onChange={(event) => setOtpEmail(event.target.value)}
                      disabled={otpBusy}
                    />
                  </div>
                  {otpError ? (
                    <p className="lp-otp-error" role="alert">
                      {otpError}
                    </p>
                  ) : null}
                  <button type="submit" className="lp-otp-primary" disabled={otpBusy}>
                    {otpBusy ? <Loader2 className="lp-otp-spin" aria-hidden="true" /> : null}
                    {otpBusy ? "Mengirim OTP…" : "Kirim OTP"}
                  </button>
                  <p className="lp-otp-hint">
                    <ShieldCheck aria-hidden="true" /> Kode berlaku 5 menit dan hanya
                    dapat dipakai sekali.
                  </p>
                  {IS_ANDROID_BUILD ? (
                    <div className="lp-login-links lp-login-rise" style={{ marginTop: 12 }}>
                      <span>Belum punya akun?</span>
                      <button
                        type="button"
                        className="lp-login-register-link"
                        onClick={() => switchMode("register")}
                      >
                        Daftar Baru
                      </button>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        className="lp-login-register-link"
                        onClick={() => switchMode("company")}
                      >
                        Daftar Perusahaan
                      </button>
                    </div>
                  ) : null}
                </form>
              ) : (
                <div className="lp-otp-form">
                  <button
                    type="button"
                    className="lp-otp-back"
                    onClick={() => {
                      setOtpStep("email");
                      setOtpError(null);
                      setOtpNotice(null);
                      setOtpDevCode(null);
                    }}
                  >
                    <ArrowLeft aria-hidden="true" /> Ubah email
                  </button>
                  <p className="lp-otp-sub">
                    Kode dikirim ke <strong>{otpEmail}</strong>
                  </p>

                  <div className="lp-otp-digits" role="group" aria-label="Kode OTP 6 digit">
                    {otpDigits.map((digit, index) => (
                      <input
                        key={index}
                        ref={(el) => {
                          otpInputsRef.current[index] = el;
                        }}
                        className="lp-otp-digit"
                        inputMode="numeric"
                        autoComplete={index === 0 ? "one-time-code" : "off"}
                        maxLength={6}
                        value={digit}
                        onChange={(event) => handleOtpDigitChange(index, event.target.value)}
                        onKeyDown={(event) => handleOtpKeyDown(index, event)}
                        onPaste={(event) => {
                          event.preventDefault();
                          handleOtpDigitChange(index, event.clipboardData.getData("text"));
                        }}
                        aria-label={`Digit ${index + 1}`}
                        disabled={otpBusy}
                      />
                    ))}
                  </div>

                  <div className="lp-otp-meta">
                    <span>Berlaku {formatOtpCountdown(otpExpiresIn)}</span>
                    <button
                      type="button"
                      className="lp-otp-resend"
                      onClick={() => void handleRequestOtp()}
                      disabled={otpBusy || otpResendIn > 0}
                    >
                      <RotateCcw aria-hidden="true" />
                      {otpResendIn > 0 ? `Kirim ulang (${otpResendIn}s)` : "Kirim ulang OTP"}
                    </button>
                  </div>

                  {otpDevCode ? (
                    <p className="lp-otp-dev" role="status">
                      Mode uji lokal · kode: <strong>{otpDevCode}</strong>
                    </p>
                  ) : null}
                  {otpNotice && !otpDevCode ? (
                    <p className="lp-otp-notice" role="status">
                      {otpNotice}
                    </p>
                  ) : null}
                  {otpError ? (
                    <p className="lp-otp-error" role="alert">
                      {otpError}
                    </p>
                  ) : null}

                  <button
                    type="button"
                    className="lp-otp-primary"
                    disabled={otpBusy || otpDigits.join("").length !== 6}
                    onClick={() => void handleVerifyOtp(otpDigits.join(""))}
                  >
                    {otpBusy ? <Loader2 className="lp-otp-spin" aria-hidden="true" /> : null}
                    {otpBusy ? "Memverifikasi…" : "Verifikasi & Masuk"}
                  </button>
                </div>
              )}
            </div>
          )}
          </>
        ) : null}

        {mode === "company" ? (
          <form onSubmit={handleRegisterCompany}>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-co-name">
                Nama perusahaan
              </label>
              <div className="lp-login-field">
                <input
                  id="lp-co-name"
                  className="lp-login-input"
                  value={coName}
                  onChange={(event) => setCoName(event.target.value)}
                  required
                  minLength={3}
                  placeholder="PT Keamanan Sejahtera"
                />
              </div>
            </div>
            <div className="lp-login-grid-2">
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-co-site">
                Nama site pertama
              </label>
              <div className="lp-login-field">
                <input
                  id="lp-co-site"
                  className="lp-login-input"
                  value={coSite}
                  onChange={(event) => setCoSite(event.target.value)}
                  placeholder="Kantor Pusat"
                />
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-co-phone">
                No. HP / WhatsApp
              </label>
              <div className="lp-login-field">
                <input
                  id="lp-co-phone"
                  className="lp-login-input"
                  value={coPhone}
                  onChange={(event) => setCoPhone(event.target.value)}
                  placeholder="0812..."
                />
              </div>
            </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-co-address">
                Alamat site
              </label>
              <div className="lp-login-field">
                <input
                  id="lp-co-address"
                  className="lp-login-input"
                  value={coAddress}
                  onChange={(event) => setCoAddress(event.target.value)}
                  placeholder="Jl. ..."
                />
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-co-owner">
                Nama pemilik / penanggung jawab
              </label>
              <div className="lp-login-field">
                <input
                  id="lp-co-owner"
                  className="lp-login-input"
                  value={coOwner}
                  onChange={(event) => setCoOwner(event.target.value)}
                  required
                  minLength={3}
                  placeholder="Nama lengkap"
                />
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-co-email">
                Email (untuk masuk)
              </label>
              <div className="lp-login-field">
                <input
                  id="lp-co-email"
                  className="lp-login-input"
                  value={coEmail}
                  onChange={(event) => setCoEmail(event.target.value)}
                  type="email"
                  required
                  placeholder="owner@perusahaan.co.id"
                />
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-co-password">
                Kata sandi, minimal 8 karakter
              </label>
              <div className="lp-login-field">
                <input
                  id="lp-co-password"
                  className="lp-login-input"
                  value={coPassword}
                  onChange={(event) => setCoPassword(event.target.value)}
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Minimal 8 karakter"
                />
              </div>
            </div>
            <label className="lp-login-consent lp-login-rise">
              <input type="checkbox" checked={coAgree} onChange={(event) => setCoAgree(event.target.checked)} />
              <span>
                Saya setuju aplikasi dipakai dengan sistem langganan: gratis selama masa trial, lalu dibayar per
                petugas per bulan. Aplikasi terkunci otomatis bila langganan tidak diperpanjang.
              </span>
            </label>
            <button type="submit" className="lp-login-submit lp-login-rise" disabled={loading || !coAgree}>
              <Building2 aria-hidden="true" />
              <span>{loading ? "Mendaftarkan..." : "Daftar & Mulai Trial"}</span>
            </button>
            <div className="lp-login-links lp-login-rise" style={{ marginTop: 12 }}>
              <span>Sudah punya akun?</span>
              <button type="button" className="lp-login-register-link" onClick={() => switchMode("login")}>
                Masuk
              </button>
            </div>
          </form>
        ) : null}

        {mode === "register" ? (
          <form onSubmit={handleRegister}>
            <div className="lp-login-grid-2">
              <div className="lp-login-field-group lp-login-rise">
                <label className="lp-login-label" htmlFor="lp-reg-company">
                  Perusahaan
                </label>
                <div className="lp-login-field">
                  <select
                    id="lp-reg-company"
                    className="lp-login-select"
                    value={regCompanyId}
                    onChange={(event) => {
                      /* Ganti PT harus ikut mengganti site. Tanpa ini site
                         milik PT lama tetap terkirim, dan server menolaknya
                         karena site itu bukan milik PT yang dipilih. */
                      const ptBaru = event.target.value;
                      setRegCompanyId(ptBaru);
                      const siteMilikPt = publicSites.filter(
                        (s) => String(s.company_id) === ptBaru,
                      );
                      setRegSiteId(siteMilikPt[0] ? String(siteMilikPt[0].id) : "");
                    }}
                  >
                    {publicCompanies.map((company) => (
                      <option key={company.id} value={company.id}>
                        {company.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="lp-login-field-group lp-login-rise">
                <label className="lp-login-label" htmlFor="lp-reg-site">
                  Site penugasan
                </label>
                <div className="lp-login-field">
                  <select
                    id="lp-reg-site"
                    className="lp-login-select"
                    value={regSiteId}
                    onChange={(event) => setRegSiteId(event.target.value)}
                  >
                    {publicSites
                      .filter((site) => String(site.company_id) === regCompanyId)
                      .map((site) => (
                        <option key={site.id} value={site.id}>
                          {site.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            </div>
            <div className="lp-login-grid-2">
              <div className="lp-login-field-group lp-login-rise">
                <label className="lp-login-label" htmlFor="lp-reg-nik">
                  NIK, 16 digit
                </label>
                <div className="lp-login-field">
                  <input
                    id="lp-reg-nik"
                    className="lp-login-input"
                    required
                    placeholder="327501..."
                    value={regNik}
                    onChange={(event) => setRegNik(event.target.value)}
                  />
                </div>
              </div>
              <div className="lp-login-field-group lp-login-rise">
                <label className="lp-login-label" htmlFor="lp-reg-phone">
                  No. HP / WhatsApp
                </label>
                <div className="lp-login-field">
                  <input
                    id="lp-reg-phone"
                    className="lp-login-input"
                    placeholder="0812..."
                    value={regPhone}
                    onChange={(event) => setRegPhone(event.target.value)}
                  />
                </div>
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-reg-name">
                Nama lengkap
              </label>
              <div className="lp-login-field">
                <input
                  id="lp-reg-name"
                  className="lp-login-input"
                  required
                  placeholder="Nama sesuai KTP"
                  value={regName}
                  onChange={(event) => setRegName(event.target.value)}
                />
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-reg-email">
                Email
              </label>
              <div className="lp-login-field">
                <FieldIcon name="mail" className="lp-login-icon" />
                <input
                  id="lp-reg-email"
                  className="lp-login-input"
                  type="email"
                  required
                  placeholder="petugas@perusahaan.co.id"
                  value={regEmail}
                  onChange={(event) => setRegEmail(event.target.value)}
                />
              </div>
            </div>
            <div className="lp-login-field-group lp-login-rise">
              <label className="lp-login-label" htmlFor="lp-reg-password">
                Kata sandi, minimal 8 karakter
              </label>
              <div className="lp-login-field">
                <FieldIcon name="lock" className="lp-login-icon" />
                <input
                  id="lp-reg-password"
                  className="lp-login-input"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="Minimal 8 karakter"
                  value={regPassword}
                  onChange={(event) => setRegPassword(event.target.value)}
                />
                <button
                  type="button"
                  className="lp-login-eye"
                  aria-label={
                    showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"
                  }
                  onClick={() => setShowPassword((value) => !value)}
                >
                  <FieldIcon name="eye" className="lp-login-icon" />
                </button>
              </div>
            </div>
            <div className={`lp-face-enrollment ${faceCameraOpen ? "is-open" : ""}`}>
              {faceCameraOpen ? <>
                <div className="lp-face-camera-frame"><video ref={faceVideoRef} autoPlay muted playsInline /><span className="lp-face-camera-guide" /></div>
                <div className="lp-face-camera-actions"><span>{faceScanning ? "Mendeteksi wajah..." : "Posisikan satu wajah di dalam bingkai"}</span><button type="button" onClick={() => void scanRegistrationFace()} disabled={faceScanning}>{faceScanning ? "Memindai..." : "Ambil & Scan"}</button><button type="button" className="lp-face-camera-cancel" onClick={closeFaceCamera}>Tutup</button></div>
              </> : <button type="button" className="lp-login-server-toggle lp-login-rise" onClick={() => void openFaceCamera()} disabled={faceScanning}><ShieldCheck aria-hidden="true" /><span>{faceEnrollmentUrl ? "Scan wajah berhasil ✓ · Ulangi" : "Buka kamera untuk scan wajah"}</span></button>}
            </div>
            <label className="lp-login-consent lp-login-rise">
              <input
                type="checkbox"
                checked={biometricConsent}
                onChange={(event) => setBiometricConsent(event.target.checked)}
              />
              <span>
                Saya menyetujui pemrosesan data lokasi GPS dan pengenalan wajah
                untuk absensi dan patroli sesuai kebijakan privasi UU PDP.
              </span>
            </label>
            <button type="submit" className="lp-login-submit lp-login-rise" disabled={loading || !faceEnrollmentUrl || !biometricConsent}>
              <UserPlus aria-hidden="true" />
              <span>{loading ? "Mengirim..." : "Ajukan registrasi"}</span>
            </button>
          </form>
        ) : null}
      </>
    </ProSignInAnimation>
  );
}
