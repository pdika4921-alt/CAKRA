import { useState } from "react";
import { BiometricAuth } from "@aparajita/capacitor-biometric-auth";
import { apiFetch } from "@/lib/api";
import { ChevronRight, Fingerprint, KeyRound, LogOut, RefreshCw, RotateCw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/lib/auth-context";
import { ROLE_LABELS } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";

function initials(fullName: string) { return fullName.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join(""); }

export default function ProfilePage() {
  const { user, companies, sites, selectedCompanyId, selectedSiteId, timezone, refreshProfile, logout } = useAuth();
  const navigate = useNavigate();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [biometricReady, setBiometricReady] = useState(false);
  const [securityBusy, setSecurityBusy] = useState(false);
  if (!user) return null;
  const companyName = companies.find((company) => company.id === (selectedCompanyId ?? user.company_id))?.name || "—";
  const siteName = selectedSiteId ? sites.find((site) => site.id === selectedSiteId)?.name || "—" : `Semua site (${sites.length})`;
  const roleName = ROLE_LABELS[user.role] || user.role;
  const handleRefresh = async () => { setRefreshing(true); setError(null); try { await refreshProfile(); } catch { setError("Gagal menyegarkan profil. Periksa koneksi server."); } finally { setRefreshing(false); } };
  const handleLogout = async () => { await logout(); navigate("/login"); };
  const enableBiometric = async () => { setError(null); try { await BiometricAuth.authenticate({ reason: "Aktifkan login biometrik Cakra Guard", androidTitle: "Aktifkan Login Biometrik", androidSubtitle: "Konfirmasi sidik jari atau biometrik perangkat", allowDeviceCredential: false }); window.localStorage.setItem("cakra-guard.biometric-enabled", "1"); setBiometricReady(true); } catch { setError("Biometrik belum diaktifkan atau verifikasi dibatalkan."); } };
  const saveSecurity = async () => { setSecurityBusy(true); setError(null); try { if (newPassword) { if (newPassword.length < 8) throw new Error("Kata sandi minimal 8 karakter."); await apiFetch("/api/auth/change-password", { method: "POST", body: JSON.stringify({ newPassword }) }); } if (newPin) { if (!/^\\d{6}$/.test(newPin)) throw new Error("PIN harus 6 digit."); await apiFetch("/api/auth/change-pin", { method: "POST", body: JSON.stringify({ pin: newPin }) }); } setNewPassword(""); setNewPin(""); setError("Pengaturan keamanan berhasil disimpan."); } catch (err) { setError(err instanceof Error ? err.message : "Gagal menyimpan keamanan."); } finally { setSecurityBusy(false); } };
  const accountRows = [
    ["NIK", user.nik || "—"], ["Peran Akses", roleName], ["Site Penugasan", siteName], ["Zona Waktu / ID", `${timezone} · ID #${user.id}`],
  ];
  if (IS_ANDROID_BUILD) return <div className="lp-android-profile pb-28">
    <header className="lp-profile-page-head"><h1>Profil &amp; Akun</h1><span>{roleName}</span></header>
    <section className="lp-profile-hero"><span className="lp-profile-avatar">{initials(user.full_name)}</span><div><h2>{user.full_name}</h2><p>{user.email || "—"}</p><small>{companyName}</small></div></section>
    <section className="lp-profile-list-card"><h2>Informasi Akun &amp; Penugasan</h2><div>{accountRows.map(([label, value]) => <div className="lp-profile-row" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div></section>
    <section className="lp-profile-list-card"><h2>Keamanan &amp; Aplikasi</h2><button className="lp-profile-menu-row" type="button" onClick={() => setSecurityOpen((value) => !value)}><span><KeyRound /> Ubah Kata Sandi / PIN</span><ChevronRight /></button>{securityOpen ? <div className="lp-profile-security-form"><input type="password" placeholder="Kata sandi baru, minimal 8 karakter" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /><input inputMode="numeric" maxLength={6} placeholder="PIN baru 6 digit" value={newPin} onChange={(event) => setNewPin(event.target.value.replace(/\\D/g, ""))} /><button type="button" onClick={() => void saveSecurity()} disabled={securityBusy}>{securityBusy ? "Menyimpan..." : "Simpan perubahan"}</button></div> : null}<button className="lp-profile-menu-row" type="button" onClick={() => void enableBiometric()}><span><Fingerprint /> {biometricReady ? "Fingerprint Login Aktif" : "Tambah / Aktifkan Fingerprint Login"}</span><b className="lp-profile-active">{biometricReady ? "Aktif" : "Atur"}</b></button><button className="lp-profile-menu-row" type="button" onClick={handleRefresh} disabled={refreshing}><span><RotateCw className={refreshing ? "lp-spin" : ""} /> {refreshing ? "Menyinkronkan..." : "Sinkronisasi & Segarkan Data"}</span><ChevronRight /></button></section>
    {error ? <p className="lp-android-profile-error" role="alert">{error}</p> : null}
    <button className="lp-profile-logout" type="button" onClick={handleLogout}><LogOut /> Keluar dari Akun</button><footer className="lp-profile-footer">Cakra Guard™</footer>
  </div>;
  return <Card><CardHeader><CardTitle>Profil pengguna</CardTitle></CardHeader><CardContent className="space-y-3 text-sm"><div className="grid gap-3 sm:grid-cols-2">{accountRows.map(([label, value]) => <div key={label}><p className="text-[var(--lp-ink-soft)]">{label}</p><p className="font-semibold text-[var(--lp-ink)]">{value}</p></div>)}</div><Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}><RefreshCw /> Segarkan profil</Button><Button variant="destructive" size="sm" onClick={handleLogout}><LogOut /> Keluar sesi</Button></CardContent></Card>;
}
