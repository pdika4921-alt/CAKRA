import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Fingerprint,
  Headset,
  KeyRound,
  RotateCcw,
  Server,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from "lucide-react";
import {
  FieldIcon,
  ProSignInAnimation,
} from "@/components/login/pro-sign-in-animation";
import { apiFetch } from "@/lib/api";
import {
  getApiBaseOverride,
  setApiBaseOverride,
} from "@/lib/api-base";
import { useAuth } from "@/lib/auth-context";
import { getDeviceIdentity } from "@/lib/device";
import { IS_ANDROID_BUILD, IS_NATIVE_APP } from "@/lib/platform";
import { validateFaceFrame } from "@/lib/face-scan";
import { BiometricAuth } from "@aparajita/capacitor-biometric-auth";

export default function LoginPage() {
  const navigate = useNavigate();
  const { user, loginWithToken } = useAuth();

  const [mode, setMode] = useState<"login" | "register" | "claim">("login");
  const [trialOpen, setTrialOpen] = useState(false);
  const [loginMethod, setLoginMethod] = useState<"password" | "fingerprint">("password");
  const [needsAdminClaim, setNeedsAdminClaim] = useState(false);
  const [adminEmail, setAdminEmail] = useState("admin@aplikasipatroli.id");

  const [identifier, setIdentifier] = useState("admin@aplikasipatroli.id");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [csOpen, setCsOpen] = useState(false);
  const [claimPassword, setClaimPassword] = useState("");
  const [claimConfirm, setClaimConfirm] = useState("");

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

  const [publicSites, setPublicSites] = useState<
    Array<{ id: number; company_id: number; name: string; timezone: string }>
  >([]);
  const [publicCompanies, setPublicCompanies] = useState<
    Array<{ id: number; name: string }>
  >([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Pengaturan alamat server khusus APK: berguna saat IP komputer berubah,
  // memakai tunnel, atau menghubungkan HP lewat USB (adb reverse).
  const [serverOpen, setServerOpen] = useState(false);
  const [serverAddress, setServerAddress] = useState(() => getApiBaseOverride());
  const [serverDraft, setServerDraft] = useState(() => getApiBaseOverride());
  const [serverNote, setServerNote] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const { fingerprint: deviceFingerprint, model: deviceModel } = getDeviceIdentity();

  useEffect(() => {
    if (user) {
      navigate("/dashboard", { replace: true });
    }
  }, [user, navigate]);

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
      })
      .catch(() => {});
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
      navigate("/dashboard");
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
      navigate("/dashboard");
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
      navigate("/dashboard");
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
      navigate("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal masuk ke sistem.");
    } finally {
      setLoading(false);
    }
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

  const handleSaveServer = async () => {
    const rawValue = serverDraft.trim();
    const value = (rawValue && !/^https?:\/\//i.test(rawValue) ? `http://${rawValue}` : rawValue).replace(/\/+$/, "");
    let valid = false;
    try {
      const parsed = new URL(value);
      valid =
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.hostname.length > 0;
    } catch {
      valid = false;
    }
    if (!valid) {
      setServerNote({
        tone: "error",
        text: "Alamat harus diawali http:// atau https://, contoh: http://192.168.1.10:3001",
      });
      return;
    }
    setApiBaseOverride(value);
    setServerAddress(value);
    setServerDraft(value);
    setServerNote({
      tone: "ok",
      text: "Alamat server disimpan. Silakan coba masuk.",
    });
  };

  const handleResetServer = () => {
    setApiBaseOverride("");
    setServerAddress("");
    setServerDraft("");
    setServerNote({
      tone: "ok",
      text: "Alamat bawaan aplikasi dipakai kembali.",
    });
  };

  const switchMode = (next: "login" | "register" | "claim") => {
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
            : mode === "register"
              ? "Registrasi petugas baru"
              : "Selamat datang kembali."
      }
      subtitle={
        IS_ANDROID_BUILD
          ? "Sistem Patroli & Pengamanan"
          : mode === "claim"
            ? `Tetapkan kata sandi pertama untuk akun ${adminEmail} guna mengamankan portal multi-tenant.`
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
              onClick={() => setCsOpen((value) => !value)}
            >
              <Headset aria-hidden="true" />
              Contact CS
            </button>
            {csOpen ? (
              <div className="lp-login-cs-note" role="status">
                Untuk bantuan akses, hubungi admin perusahaan atau super admin Anda.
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
          ? "Versi 1.0.0-Alpha"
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

        {trialOpen ? <div className="lp-trial-panel"><strong>Coba akses berdasarkan role</strong><p>Mode simulasi tanpa kata sandi. Tidak untuk data produksi.</p>{[["owner@cakra.id", "super_admin"], ["admin@cakra.id", "company_admin"], ["komandan@cakra.id", "supervisor"], ["petugas@cakra.id", "guard"]].map(([email, role]) => <button type="button" key={email} onClick={() => void handleTrialLogin(email)} disabled={loading}><span>{email}</span><small>{role}</small></button>)}</div> : null}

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
          {IS_ANDROID_BUILD ? <div className="lp-login-method-toggle" role="tablist" aria-label="Metode login"><button type="button" className={loginMethod === "password" ? "active" : ""} onClick={() => setLoginMethod("password")}><KeyRound /> Password</button><button type="button" className={loginMethod === "fingerprint" ? "active" : ""} onClick={() => setLoginMethod("fingerprint")}><Fingerprint /> Fingerprint</button></div> : null}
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

            {IS_ANDROID_BUILD ? (
              <div className="lp-login-server lp-login-rise">
                <button
                  type="button"
                  className="lp-login-server-toggle"
                  aria-expanded={serverOpen}
                  onClick={() => setServerOpen((value) => !value)}
                >
                  <Server aria-hidden="true" />
                  <span>Alamat server</span>
                  <span className="lp-login-server-current">
                    {serverAddress || "Bawaan"}
                  </span>
                </button>
                {serverOpen ? (
                  <div className="lp-login-server-body">
                    <p className="lp-login-server-hint">
                      Isi alamat komputer server bila login gagal terhubung. Contoh:
                      http://192.168.1.10:3001
                    </p>
                    <div className="lp-login-server-row">
                      <div className="lp-login-field lp-login-server-field">
                        <input
                          id="lp-login-server"
                          className="lp-login-input"
                          type="url"
                          inputMode="url"
                          autoComplete="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder="http://192.168.1.10:3001"
                          value={serverDraft}
                          onChange={(event) => setServerDraft(event.target.value)}
                        />
                      </div>
                      <button
                        type="button"
                        className="lp-login-server-save"
                        onClick={handleSaveServer}
                      >
                        Simpan
                      </button>
                    </div>
                    {serverNote ? (
                      <p
                        className={
                          serverNote.tone === "ok"
                            ? "lp-login-server-note lp-login-server-note-ok"
                            : "lp-login-server-note lp-login-server-note-error"
                        }
                        role="status"
                      >
                        {serverNote.text}
                      </p>
                    ) : null}
                    {serverAddress ? (
                      <button
                        type="button"
                        className="lp-login-server-reset"
                        onClick={handleResetServer}
                      >
                        <RotateCcw aria-hidden="true" />
                        <span>Pakai alamat bawaan</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </form> : <div className="lp-login-fingerprint-panel"><Fingerprint /><strong>Login biometrik</strong><p>Gunakan fingerprint atau biometrik perangkat untuk masuk.</p><button type="button" className="lp-login-submit" onClick={() => void handleBiometricLogin()} disabled={loading}>{loading ? "Memverifikasi..." : "Verifikasi Fingerprint"}</button></div>}
          </>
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
                    onChange={(event) => setRegCompanyId(event.target.value)}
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
