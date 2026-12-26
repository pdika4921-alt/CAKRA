import { useRef, useState, type ChangeEvent } from "react";
import { APP_VERSION_LABEL } from "@/lib/app-version";
import { EVENT_CEK_MANUAL, pembaruanTersedia } from "@/lib/pembaruan";
import { BiometricAuth } from "@aparajita/capacitor-biometric-auth";
import {
  BadgeCheck,
  Building2,
  Camera,
  ChevronRight,
  Clock3,
  Fingerprint,
  IdCard,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  RefreshCw,
  Languages,
  RotateCw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ROLE_LABELS } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { useBahasa } from "@/lib/bahasa";
import PemilihBahasa from "@/components/pemilih-bahasa";
import { FotoPengguna } from "@/components/foto-pengguna";
import { siapkanFotoProfil } from "@/lib/foto-profil";

const BIOMETRIC_KEY = "cakra-guard.biometric-enabled";

export default function ProfilePage() {
  const { user, companies, sites, selectedCompanyId, selectedSiteId, timezone, refreshProfile, logout } =
    useAuth();
  const navigate = useNavigate();
  const { t } = useBahasa();
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  // Sandi lama wajib untuk ganti sandi dari Profil (server memintanya).
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [biometricReady, setBiometricReady] = useState(() => {
    try {
      return window.localStorage.getItem(BIOMETRIC_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [securityBusy, setSecurityBusy] = useState(false);
  const [fotoBusy, setFotoBusy] = useState(false);
  const inputFotoRef = useRef<HTMLInputElement>(null);
  if (!user) return null;

  const pilihFoto = () => inputFotoRef.current?.click();

  const gantiFoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // pilih foto yang sama lagi tetap memicu onChange
    if (!file) return;
    setFotoBusy(true);
    setMessage(null);
    try {
      const blob = await siapkanFotoProfil(file);
      const form = new FormData();
      form.append("photo", blob, "profil.jpg");
      await apiFetch("/api/me/photo", { method: "POST", body: form });
      await refreshProfile();
      setMessage({ tone: "success", text: t("profil.fotoTersimpan") });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : t("profil.fotoGagal") });
    } finally {
      setFotoBusy(false);
    }
  };

  const hapusFoto = async () => {
    setFotoBusy(true);
    setMessage(null);
    try {
      await apiFetch("/api/me/photo", { method: "DELETE" });
      await refreshProfile();
      setMessage({ tone: "success", text: t("profil.fotoDihapus") });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : t("profil.fotoGagal") });
    } finally {
      setFotoBusy(false);
    }
  };

  const inputFoto = (
    <input
      ref={inputFotoRef}
      type="file"
      accept="image/*"
      hidden
      onChange={(event) => void gantiFoto(event)}
    />
  );

  const companyName =
    companies.find((company) => company.id === (selectedCompanyId ?? user.company_id))?.name || "—";
  const siteName = selectedSiteId
    ? sites.find((site) => site.id === selectedSiteId)?.name || "—"
    : t("profil.semuaSite", { jumlah: sites.length });
  const roleName = user.role_label || user.role_display_name || ROLE_LABELS[user.role] || user.role;

  const handleRefresh = async () => {
    setRefreshing(true);
    setMessage(null);
    try {
      await refreshProfile();
      setMessage({ tone: "success", text: t("profil.sinkronBerhasil") });
    } catch {
      setMessage({ tone: "error", text: t("profil.sinkronGagal") });
    } finally {
      setRefreshing(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const enableBiometric = async () => {
    setMessage(null);
    try {
      await BiometricAuth.authenticate({
        reason: t("profil.bioAlasan"),
        androidTitle: t("profil.bioJudul"),
        androidSubtitle: t("profil.bioSub"),
        allowDeviceCredential: false,
      });
      window.localStorage.setItem(BIOMETRIC_KEY, "1");
      setBiometricReady(true);
      setMessage({ tone: "success", text: t("profil.bioAktif") });
    } catch {
      setMessage({ tone: "error", text: t("profil.bioGagal") });
    }
  };

  const saveSecurity = async () => {
    setSecurityBusy(true);
    setMessage(null);
    try {
      if (!newPassword && !newPin) throw new Error(t("profil.isiSandiAtauPin"));
      if (newPassword) {
        if (!currentPassword) throw new Error(t("profil.isiSandiLama"));
        if (newPassword.length < 8) throw new Error(t("profil.sandiMin8"));
        await apiFetch("/api/auth/change-password", {
          method: "POST",
          body: JSON.stringify({ currentPassword, newPassword }),
        });
      }
      if (newPin) {
        if (!/^\d{6}$/.test(newPin)) throw new Error(t("profil.pin6"));
        await apiFetch("/api/auth/change-pin", {
          method: "POST",
          body: JSON.stringify({ pin: newPin }),
        });
      }
      setCurrentPassword("");
      setNewPassword("");
      setNewPin("");
      setSecurityOpen(false);
      setMessage({ tone: "success", text: t("profil.keamananTersimpan") });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : t("profil.keamananGagal") });
    } finally {
      setSecurityBusy(false);
    }
  };

  const accountRows: Array<{ label: string; value: string; Icon: typeof IdCard }> = [
    { label: t("profil.nik"), value: user.nik || "—", Icon: IdCard },
    { label: t("profil.peran"), value: roleName, Icon: ShieldCheck },
    { label: t("profil.site"), value: siteName, Icon: MapPin },
    { label: t("profil.zonaWaktu"), value: timezone, Icon: Clock3 },
  ];

  if (IS_ANDROID_BUILD) {
    return (
      <div className="pf-page pf-page--topbar">
        <AndroidTopBar
          title={t("profil.judul")}
          backLabel={t("umum.kembali")}
          actions={<span className="pf-head-id">ID #{user.id}</span>}
        />

        {/* Kartu identitas: merah doff dengan aksen halus */}
        <section className="pf-hero" aria-label={t("profil.identitas")}>
          <span className="pf-hero-glow" aria-hidden="true" />
          <div className="pf-hero-top">
            <button
              type="button"
              className="pf-avatar-tombol"
              aria-label={t("profil.gantiFotoAria")}
              onClick={pilihFoto}
              disabled={fotoBusy}
            >
              <FotoPengguna className="pf-avatar" nama={user.full_name} foto={user.profile_photo_url} />
              <span className="pf-avatar-kamera" aria-hidden="true">
                {fotoBusy ? <RefreshCw className="lp-spin" /> : <Camera />}
              </span>
            </button>
            {inputFoto}
            <div className="pf-hero-copy">
              <p className="pf-hero-eyebrow">Cakra Guard</p>
              <h2>{user.full_name}</h2>
              <span className="pf-role">
                <BadgeCheck aria-hidden="true" />
                {roleName}
              </span>
            </div>
          </div>
          <div className="pf-hero-meta">
            <span>
              <Mail aria-hidden="true" />
              <span className="pf-ellipsis">{user.email || "—"}</span>
            </span>
            <span>
              <Building2 aria-hidden="true" />
              <span className="pf-ellipsis">{companyName}</span>
            </span>
          </div>
          <div className="pf-foto-aksi">
            <button type="button" onClick={pilihFoto} disabled={fotoBusy}>
              <Camera aria-hidden="true" />
              {fotoBusy ? t("profil.fotoMengunggah") : t("profil.gantiFoto")}
            </button>
            {user.profile_photo_url ? (
              <button type="button" onClick={() => void hapusFoto()} disabled={fotoBusy}>
                <Trash2 aria-hidden="true" />
                {t("profil.hapusFoto")}
              </button>
            ) : null}
          </div>
        </section>

        <section className="pf-card" aria-labelledby="pf-account-title">
          <h2 id="pf-account-title" className="pf-card-title">
            {t("profil.infoAkun")}
          </h2>
          <ul className="pf-list">
            {accountRows.map(({ label, value, Icon }) => (
              <li key={label} className="pf-row">
                <span className="pf-icon" aria-hidden="true">
                  <Icon />
                </span>
                <span className="pf-row-label">{label}</span>
                <strong className="pf-row-value">{value}</strong>
              </li>
            ))}
          </ul>
        </section>

        <section className="pf-card" aria-labelledby="pf-security-title">
          <h2 id="pf-security-title" className="pf-card-title">
            {t("profil.keamananAplikasi")}
          </h2>
          <div className="pf-list">
            <button
              className="pf-row pf-row--action"
              type="button"
              aria-expanded={securityOpen}
              onClick={() => setSecurityOpen((value) => !value)}
            >
              <span className="pf-icon" aria-hidden="true">
                <KeyRound />
              </span>
              <span className="pf-row-label">{t("profil.ubahSandiPin")}</span>
              <ChevronRight className={`pf-chevron ${securityOpen ? "is-open" : ""}`} aria-hidden="true" />
            </button>
            {securityOpen ? (
              <div className="pf-security">
                <label>
                  <span>{t("profil.sandiLama")}</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    placeholder={t("profil.sandiLamaPh")}
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                  />
                </label>
                <label>
                  <span>{t("profil.sandiBaru")}</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder={t("profil.min8Karakter")}
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                  />
                </label>
                <label>
                  <span>{t("profil.pinBaru")}</span>
                  <input
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={6}
                    placeholder={t("profil.enamDigit")}
                    value={newPin}
                    onChange={(event) => setNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  />
                </label>
                <button
                  type="button"
                  className="pf-primary"
                  onClick={() => void saveSecurity()}
                  disabled={securityBusy}
                >
                  {securityBusy ? t("umum.menyimpan") : t("profil.simpanPerubahan")}
                </button>
              </div>
            ) : null}
            <button className="pf-row pf-row--action" type="button" onClick={() => void enableBiometric()}>
              <span className="pf-icon" aria-hidden="true">
                <Fingerprint />
              </span>
              <span className="pf-row-label">
                {biometricReady ? t("profil.loginSidik") : t("profil.aktifkanSidik")}
              </span>
              <b className={`pf-badge ${biometricReady ? "is-on" : ""}`}>
                {biometricReady ? t("profil.aktif") : t("profil.atur")}
              </b>
            </button>
            <div className="pf-row pf-row--bahasa">
              <span className="pf-icon" aria-hidden="true">
                <Languages />
              </span>
              <span className="pf-row-label" id="pf-bahasa-label">{t("bahasa.judul")}</span>
              <PemilihBahasa />
            </div>
            {/* Kesiapan HP (1.5) & SOS tanpa buka aplikasi (1.6) ada di halaman sendiri. */}
            <button
              className="pf-row pf-row--action"
              type="button"
              onClick={() => navigate("/dashboard/profile/pengaturan-hp")}
            >
              <span className="pf-icon" aria-hidden="true">
                <Smartphone />
              </span>
              <span className="pf-row-label">
                {t("profil.pengaturanHp")}
                <small className="pf-row-sub">{t("profil.pengaturanHpSub")}</small>
              </span>
              <ChevronRight className="pf-chevron" aria-hidden="true" />
            </button>
            <button
              className="pf-row pf-row--action"
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
            >
              <span className="pf-icon" aria-hidden="true">
                <RotateCw className={refreshing ? "lp-spin" : ""} />
              </span>
              <span className="pf-row-label">
                {refreshing ? t("profil.menyinkronkan") : t("profil.sinkronData")}
              </span>
              <ChevronRight className="pf-chevron" aria-hidden="true" />
            </button>
          </div>
        </section>


        {message ? (
          <p
            className={`pf-message is-${message.tone}`}
            role={message.tone === "error" ? "alert" : "status"}
          >
            {message.text}
          </p>
        ) : null}

        <button className="pf-logout" type="button" onClick={() => void handleLogout()}>
          <LogOut aria-hidden="true" /> {t("profil.keluar")}
        </button>
        <footer className="pf-footer">
          Cakra Guard™ · {APP_VERSION_LABEL}
          {pembaruanTersedia() ? (
            <>
              {" · "}
              <button
                type="button"
                className="pf-cek-pembaruan"
                onClick={() => window.dispatchEvent(new Event(EVENT_CEK_MANUAL))}
              >
                {t("pembaruan.cekTombol")}
              </button>
            </>
          ) : null}
        </footer>
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profil pengguna</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex items-center gap-3">
          <FotoPengguna
            className="pf-avatar-web"
            nama={user.full_name}
            foto={user.profile_photo_url}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={pilihFoto} disabled={fotoBusy}>
              <Camera /> {fotoBusy ? t("profil.fotoMengunggah") : t("profil.gantiFoto")}
            </Button>
            {user.profile_photo_url ? (
              <Button variant="outline" size="sm" onClick={() => void hapusFoto()} disabled={fotoBusy}>
                <Trash2 /> {t("profil.hapusFoto")}
              </Button>
            ) : null}
          </div>
          {inputFoto}
        </div>
        {message ? (
          <p className={message.tone === "error" ? "text-red-700" : "text-green-700"} role={message.tone === "error" ? "alert" : "status"}>
            {message.text}
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {accountRows.map(({ label, value }) => (
            <div key={label}>
              <p className="text-[var(--lp-ink-soft)]">{label}</p>
              <p className="font-semibold text-[var(--lp-ink)]">{value}</p>
            </div>
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
          <RefreshCw /> Segarkan profil
        </Button>
        <Button variant="destructive" size="sm" onClick={handleLogout}>
          <LogOut /> Keluar sesi
        </Button>
      </CardContent>
    </Card>
  );
}
