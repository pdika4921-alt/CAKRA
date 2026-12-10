import { useState } from "react";
import { APP_VERSION_LABEL } from "@/lib/app-version";
import { BiometricAuth } from "@aparajita/capacitor-biometric-auth";
import {
  BadgeCheck,
  Building2,
  ChevronRight,
  Clock3,
  Fingerprint,
  IdCard,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  RefreshCw,
  RotateCw,
  ShieldCheck,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ROLE_LABELS } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import PanelAksesSos from "@/components/auth/panel-akses-sos";
import PanelKesiapanHp from "@/components/auth/panel-kesiapan-hp";

const BIOMETRIC_KEY = "cakra-guard.biometric-enabled";

function initials(fullName: string) {
  return fullName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export default function ProfilePage() {
  const { user, companies, sites, selectedCompanyId, selectedSiteId, timezone, refreshProfile, logout } =
    useAuth();
  const navigate = useNavigate();
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [biometricReady, setBiometricReady] = useState(() => {
    try {
      return window.localStorage.getItem(BIOMETRIC_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [securityBusy, setSecurityBusy] = useState(false);
  if (!user) return null;

  const companyName =
    companies.find((company) => company.id === (selectedCompanyId ?? user.company_id))?.name || "—";
  const siteName = selectedSiteId
    ? sites.find((site) => site.id === selectedSiteId)?.name || "—"
    : `Semua site (${sites.length})`;
  const roleName = user.role_label || user.role_display_name || ROLE_LABELS[user.role] || user.role;

  const handleRefresh = async () => {
    setRefreshing(true);
    setMessage(null);
    try {
      await refreshProfile();
      setMessage({ tone: "success", text: "Data profil berhasil disinkronkan." });
    } catch {
      setMessage({ tone: "error", text: "Gagal menyegarkan profil. Periksa koneksi server." });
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
        reason: "Aktifkan login biometrik Cakra Guard",
        androidTitle: "Aktifkan Login Biometrik",
        androidSubtitle: "Konfirmasi sidik jari atau biometrik perangkat",
        allowDeviceCredential: false,
      });
      window.localStorage.setItem(BIOMETRIC_KEY, "1");
      setBiometricReady(true);
      setMessage({ tone: "success", text: "Login sidik jari aktif." });
    } catch {
      setMessage({ tone: "error", text: "Biometrik belum diaktifkan atau verifikasi dibatalkan." });
    }
  };

  const saveSecurity = async () => {
    setSecurityBusy(true);
    setMessage(null);
    try {
      if (!newPassword && !newPin) throw new Error("Isi kata sandi baru atau PIN baru.");
      if (newPassword) {
        if (newPassword.length < 8) throw new Error("Kata sandi minimal 8 karakter.");
        await apiFetch("/api/auth/change-password", {
          method: "POST",
          body: JSON.stringify({ newPassword }),
        });
      }
      if (newPin) {
        if (!/^\d{6}$/.test(newPin)) throw new Error("PIN harus 6 digit angka.");
        await apiFetch("/api/auth/change-pin", {
          method: "POST",
          body: JSON.stringify({ pin: newPin }),
        });
      }
      setNewPassword("");
      setNewPin("");
      setSecurityOpen(false);
      setMessage({ tone: "success", text: "Pengaturan keamanan berhasil disimpan." });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Gagal menyimpan keamanan." });
    } finally {
      setSecurityBusy(false);
    }
  };

  const accountRows: Array<{ label: string; value: string; Icon: typeof IdCard }> = [
    { label: "NIK", value: user.nik || "—", Icon: IdCard },
    { label: "Peran Akses", value: roleName, Icon: ShieldCheck },
    { label: "Site Penugasan", value: siteName, Icon: MapPin },
    { label: "Zona Waktu", value: timezone, Icon: Clock3 },
  ];

  if (IS_ANDROID_BUILD) {
    return (
      <div className="pf-page">
        <header className="pf-head">
          <h1>Profil &amp; Akun</h1>
          <span className="pf-head-id">ID #{user.id}</span>
        </header>

        {/* Kartu identitas: merah doff dengan aksen halus */}
        <section className="pf-hero" aria-label="Identitas pengguna">
          <span className="pf-hero-glow" aria-hidden="true" />
          <div className="pf-hero-top">
            <span className="pf-avatar" aria-hidden="true">
              {initials(user.full_name)}
            </span>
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
        </section>

        <section className="pf-card" aria-labelledby="pf-account-title">
          <h2 id="pf-account-title" className="pf-card-title">
            Informasi Akun &amp; Penugasan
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
            Keamanan &amp; Aplikasi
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
              <span className="pf-row-label">Ubah Kata Sandi / PIN</span>
              <ChevronRight className={`pf-chevron ${securityOpen ? "is-open" : ""}`} aria-hidden="true" />
            </button>
            {securityOpen ? (
              <div className="pf-security">
                <label>
                  <span>Kata sandi baru</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder="Minimal 8 karakter"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                  />
                </label>
                <label>
                  <span>PIN baru</span>
                  <input
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={6}
                    placeholder="6 digit angka"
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
                  {securityBusy ? "Menyimpan…" : "Simpan perubahan"}
                </button>
              </div>
            ) : null}
            <button className="pf-row pf-row--action" type="button" onClick={() => void enableBiometric()}>
              <span className="pf-icon" aria-hidden="true">
                <Fingerprint />
              </span>
              <span className="pf-row-label">
                {biometricReady ? "Login Sidik Jari" : "Aktifkan Login Sidik Jari"}
              </span>
              <b className={`pf-badge ${biometricReady ? "is-on" : ""}`}>
                {biometricReady ? "Aktif" : "Atur"}
              </b>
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
                {refreshing ? "Menyinkronkan…" : "Sinkronisasi & Segarkan Data"}
              </span>
              <ChevronRight className="pf-chevron" aria-hidden="true" />
            </button>
          </div>
        </section>

        {/* Modul 1.5 — Pemeriksaan Kesiapan HP, dibuka dari Profil/Pengaturan. */}
        <PanelKesiapanHp />

        {/* Modul 1.6 — jalur SOS cepat tanpa membuka aplikasi. */}
        <PanelAksesSos />

        {message ? (
          <p
            className={`pf-message is-${message.tone}`}
            role={message.tone === "error" ? "alert" : "status"}
          >
            {message.text}
          </p>
        ) : null}

        <button className="pf-logout" type="button" onClick={() => void handleLogout()}>
          <LogOut aria-hidden="true" /> Keluar dari Akun
        </button>
        <footer className="pf-footer">Cakra Guard™ · {APP_VERSION_LABEL}</footer>
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profil pengguna</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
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
