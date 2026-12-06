import React, { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  LayoutGrid,
  LogOut,
  Map as MapIcon,
  Menu,
  MessageSquare,
  User,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ANDROID_DASHBOARD_OPEN_KEY, NAV_ITEMS, canSeeNavItem } from "@/lib/dashboard-nav";
import { SubscriptionBanner, SubscriptionLockScreen } from "@/components/subscription/subscription-gate";
import { BILLING_ROLES, SUBSCRIPTION_PATH } from "@/lib/subscription";
import { ROLE_LABELS, type IndonesiaTimezone } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { triggerSosFromDevice } from "@/lib/sos";
import {
  unlockApprovalAudio,
  useApprovalAlerts,
  useApprovalSummary,
} from "@/lib/use-approval-summary";
import { useGuardTracking } from "@/lib/use-guard-tracking";
import { PatrolRoundCenter } from "@/components/patrol/patrol-round-center";
import { useSosAlarmSound } from "@/lib/use-sos-alarm";
import { useWs } from "@/lib/ws-context";

function BrandMark() {
  return (
    <span className="lp-brand-mark" aria-hidden="true">
      <img src="/gambar/logo111.png" alt="" className="lp-brand-mark-img" />
    </span>
  );
}

const ANDROID_TZ: Record<IndonesiaTimezone, string> = {
  WIB: "Asia/Jakarta",
  WITA: "Asia/Makassar",
  WIT: "Asia/Jayapura",
};

function dashboardGreeting(date: Date) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) return "Selamat Pagi";
  if (hour >= 11 && hour < 15) return "Selamat Siang";
  if (hour >= 15 && hour < 18) return "Selamat Sore";
  return "Selamat Malam";
}

function formatHeaderDate(date: Date, tz: IndonesiaTimezone) {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: ANDROID_TZ[tz],
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function formatHeaderClock(date: Date, tz: IndonesiaTimezone) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: ANDROID_TZ[tz],
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

const ANDROID_TABS = [
  { to: "/dashboard", label: "Peta", icon: MapIcon },
  { to: "/dashboard/beranda", label: "Beranda", icon: LayoutGrid },
  { to: "/dashboard/chat", label: "Chat", icon: MessageSquare },
  { to: "/dashboard/profile", label: "Profil", icon: User },
] as const;

export default function DashboardLayout() {
  const {
    user,
    companies,
    sites,
    selectedCompanyId,
    setSelectedCompanyId,
    selectedSiteId,
    setSelectedSiteId,
    timezone,
    setTimezone,
    logout,
    can,
    subscription,
  } = useAuth();
  const {
    connected,
    lastEvent,
    activeSosBanner,
    sosAlarm,
    setSosAlarmStatus,
  } = useWs();
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const isSosMapPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/monitoring";
  // Langganan habis (lewat masa tenggang): seluruh konten diganti layar kunci,
  // kecuali halaman langganan untuk Owner/Admin perusahaan.
  const subscriptionLocked = Boolean(subscription?.locked) && user?.role !== "super_admin";
  const canBillSubscription = Boolean(user && BILLING_ROLES.includes(user.role));
  const isChatPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/chat";
  const isAttendancePage = IS_ANDROID_BUILD && location.pathname === "/dashboard/attendance";
  const isPatrolPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/patrols";
  const isPayrollPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/payroll";
  const isKasbonPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/kasbon";
  const isIncidentPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/incidents";
  const isApprovalPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/approval";
  const isShiftPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/shifts";
  const isDashboardPage = IS_ANDROID_BUILD && location.pathname === "/dashboard";
  const isBerandaPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/beranda";
  const isLightTabBackground = isBerandaPage;
  const isReportsPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/reports";
  const isSummaryPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/summary";
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sosLoading, setSosLoading] = useState(false);
  const [sosRespondLoading, setSosRespondLoading] = useState(false);
  const [sosRespondError, setSosRespondError] = useState<string | null>(null);
  const [quickSosError, setQuickSosError] = useState<string | null>(null);
  const [androidNow, setAndroidNow] = useState(() => new Date());

  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;
    const timer = window.setInterval(() => setAndroidNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const canRespondSos = can("sos.respond");
  // Popup wajib respons hanya untuk peran yang berwenang merespon dan saat SOS
  // masih aktif. Peran lain (mis. petugas) tetap melihat banner agar tidak
  // terhalang saat harus melaporkan keadaan darurat lain.
  const sosNeedsResponse = Boolean(
    canRespondSos && activeSosBanner && activeSosBanner.status === "active",
  );
  // Bersihkan pesan gagal saat SOS berganti atau sudah tidak aktif.
  useEffect(() => {
    setSosRespondError(null);
  }, [activeSosBanner?.id, activeSosBanner?.status]);
  // Kunci gulir latar selama popup wajib-respons tampil agar isi halaman di
  // belakangnya tidak ikut bergeser.
  useEffect(() => {
    if (!sosNeedsResponse) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [sosNeedsResponse]);
  useSosAlarmSound(Boolean(sosAlarm && sosAlarm.status === "active"), sosAlarm?.id);
  // Tracking lokasi hanya hidup selama sesi absensi aktif (setelah absen
  // masuk sampai absen pulang). Hook ini dipasang di shell agar tetap
  // berjalan meskipun pengguna berpindah halaman.
  useGuardTracking();
  const approvalQuery = useApprovalSummary();
  useApprovalAlerts(
    approvalQuery.summary,
    approvalQuery.isSuccess,
    approvalQuery.isApprover,
  );

  // Autoplay browser/WebView butuh gesture pengguna sebelum audio diizinkan.
  useEffect(() => {
    if (!approvalQuery.isApprover) return;
    const unlock = () => unlockApprovalAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("touchstart", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("touchstart", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [approvalQuery.isApprover]);

  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);

  const visibleNavItems = NAV_ITEMS.filter((item) =>
    canSeeNavItem(item, user?.role ?? "", user?.permissions),
  );
  const roleLabel =
    user?.role_label || user?.role_display_name || ROLE_LABELS[user?.role || ""] || user?.role || "Pengguna";

  const visibleSites = sites.filter(
    (s) => !selectedCompanyId || s.company_id === selectedCompanyId,
  );

  const activeNavItem = NAV_ITEMS.find((item) =>
    item.exact
      ? location.pathname === item.to
      : location.pathname.startsWith(item.to),
  );
  const currentTitle = IS_ANDROID_BUILD
    ? activeNavItem?.androidLabel || "Dashboard"
    : activeNavItem?.mobileLabel || "Dashboard";

  // Begitu ada pengajuan baru (lewat WebSocket), badge & nada notifikasi
  // langsung diperbarui tanpa menunggu polling 30 detik.
  useEffect(() => {
    if (!lastEvent) return;
    if (
      ["approval:new", "incident:created", "sos:triggered", "sos:updated"].includes(
        lastEvent.event,
      )
    ) {
      qc.invalidateQueries({ queryKey: ["approval-summary"] });
    }
  }, [lastEvent, qc]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    drawerCloseRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
        mobileTriggerRef.current?.focus();
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusables = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [mobileNavOpen]);

  const handleQuickSos = async () => {
    setSosLoading(true);
    setQuickSosError(null);
    try {
      await triggerSosFromDevice({
        companyId: selectedCompanyId,
        siteId: selectedSiteId || visibleSites[0]?.id || 1,
      });
      navigate("/dashboard/monitoring");
    } catch (error) {
      setQuickSosError(error instanceof Error ? error.message : "Gagal memicu SOS.");
    } finally {
      setSosLoading(false);
    }
  };

  const handleRespondSos = async () => {
    if (!activeSosBanner || !canRespondSos) return;
    setSosRespondLoading(true);
    setSosRespondError(null);
    try {
      await apiFetch(`/api/sos/${activeSosBanner.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "acknowledged" }),
      });
      setSosAlarmStatus(activeSosBanner.id, "acknowledged");
      navigate("/dashboard/monitoring");
    } catch (error) {
      // Popup tetap terbuka dan alarm tetap berbunyi; tampilkan alasannya agar
      // pengguna bisa mencoba lagi atau memeriksa koneksi.
      setSosRespondError(
        error instanceof Error
          ? error.message
          : "Respons SOS gagal dikirim. Periksa koneksi lalu coba lagi.",
      );
    } finally {
      setSosRespondLoading(false);
    }
  };

  const handleLogout = async () => {
    if (IS_ANDROID_BUILD) {
      try {
        sessionStorage.removeItem(ANDROID_DASHBOARD_OPEN_KEY);
      } catch {
        // Tidak ada status yang perlu dibersihkan bila storage diblokir.
      }
    }
    await logout();
    navigate("/login");
  };

  const closeMobileNav = () => {
    setMobileNavOpen(false);
    mobileTriggerRef.current?.focus();
  };

  return (
    <div
      className={`lp-dashboard flex min-h-screen bg-[var(--lp-paper)] text-[var(--lp-ink)] ${
        IS_ANDROID_BUILD ? "lp-android-dashboard" : ""
      } ${isBerandaPage ? "lp-android-beranda" : ""}`}
    >
      <a href="#konten-dashboard" className="lp-skip">
        Lewati ke konten dashboard
      </a>

      {/* Sidebar desktop — tidak dipakai di APK */}
      {!IS_ANDROID_BUILD && (
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col justify-between border-r border-[var(--lp-line)] bg-[var(--lp-surface)] lg:flex">
        <div className="min-h-0 overflow-y-auto">
          <div className="flex items-center gap-3 border-b border-[var(--lp-line)] px-5 py-4">
            <BrandMark />
            <Link
              to="/"
              className="font-display text-base font-bold tracking-tight text-[var(--lp-navy)] whitespace-nowrap"
            >
              Cakra Guard
            </Link>
          </div>

          <nav className="space-y-1 p-3" aria-label="Menu dashboard">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = item.exact
                ? location.pathname === item.to
                : location.pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? "page" : undefined}
                  className={`lp-dashboard-nav-link flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                    active
                      ? "bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                      : "text-[var(--lp-ink-soft)] hover:bg-[var(--lp-line-soft)] hover:text-[var(--lp-ink)]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                  {item.to === "/dashboard/approval" && approvalQuery.summary.total > 0 ? (
                    <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white">
                      {approvalQuery.summary.total}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="shrink-0 space-y-3 border-t border-[var(--lp-line)] p-4">
          <div className="text-sm">
            <p className="truncate font-semibold text-[var(--lp-ink)]">
              {user?.full_name}
            </p>
            <p className="truncate text-[var(--lp-ink-soft)]">
              {roleLabel}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-start"
            onClick={handleLogout}
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Keluar sesi</span>
          </Button>
        </div>
      </aside>
      )}

      {/* Menu seluler — tidak dipakai di APK */}
      {!IS_ANDROID_BUILD && mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[var(--lp-ink)]/60"
            onClick={closeMobileNav}
            aria-hidden="true"
          />
          <aside
            ref={drawerRef}
            id="menu-dashboard-seluler"
            role="dialog"
            aria-modal="true"
            aria-label="Menu dashboard"
            className="relative z-10 flex w-72 flex-col justify-between border-r border-[var(--lp-line)] bg-[var(--lp-surface)] p-4"
          >
            <div>
              <div className="flex items-center justify-between border-b border-[var(--lp-line)] pb-4">
                <div className="flex items-center gap-2">
                  <BrandMark />
                  <span className="font-display font-bold text-[var(--lp-navy)]">
                    Cakra Guard
                  </span>
                </div>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  onClick={closeMobileNav}
                  className="cursor-pointer p-1 text-[var(--lp-ink-soft)] hover:text-[var(--lp-ink)]"
                  aria-label="Tutup menu"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <p className="mt-3 text-sm text-[var(--lp-ink-soft)]">
                Masuk sebagai <span className="font-semibold">{roleLabel}</span>
              </p>
              <nav className="mt-3 space-y-1" aria-label="Menu dashboard seluler">
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = item.exact
                    ? location.pathname === item.to
                    : location.pathname.startsWith(item.to);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={closeMobileNav}
                      aria-current={active ? "page" : undefined}
                      className={`lp-dashboard-nav-link flex items-center gap-3 rounded-lg px-3 py-3 text-base font-medium ${
                        active
                          ? "bg-[var(--lp-navy)] text-[var(--lp-surface)]"
                          : "text-[var(--lp-ink-soft)] hover:bg-[var(--lp-line-soft)] hover:text-[var(--lp-ink)]"
                      }`}
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.mobileLabel}</span>
                      {item.to === "/dashboard/approval" && approvalQuery.summary.total > 0 ? (
                        <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white">
                          {approvalQuery.summary.total}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </nav>
            </div>
            <Button variant="outline" size="sm" onClick={handleLogout}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Keluar sesi</span>
            </Button>
          </aside>
        </div>
      )}

      {/* Konten utama */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={`no-print sticky top-0 z-30 border-b border-[var(--lp-line)] bg-[var(--lp-surface)] px-4 py-3 lg:px-6 ${
            IS_ANDROID_BUILD ? "lp-android-header" : ""
          } ${isSosMapPage || isChatPage || isAttendancePage || isPatrolPage || isPayrollPage || isKasbonPage || isIncidentPage || isApprovalPage || isShiftPage || isDashboardPage || isBerandaPage || isReportsPage || isSummaryPage || (IS_ANDROID_BUILD && (location.pathname === "/dashboard/profile" || location.pathname === "/dashboard/team" || location.pathname === "/dashboard/settings" || location.pathname === "/dashboard/patrol-control" || location.pathname === "/dashboard/subscription")) ? "lp-android-header--hidden" : ""}`}
        >
          {IS_ANDROID_BUILD ? (
            <div className="lp-android-header-row">
              <div className="lp-android-header-brand">
                <img
                  src="/gambar/logo111.png"
                  alt=""
                  className="lp-android-header-logo"
                />
                <div className="lp-android-header-identity">
                  <p className="lp-android-greeting">
                    {dashboardGreeting(androidNow)}, {user?.full_name?.trim().split(/\s+/)[0] || "Budi"}
                  </p>
                  <select
                    aria-label="Filter site"
                    className="lp-android-site-select"
                    value={selectedSiteId ?? ""}
                    onChange={(e) => {
                      const v = e.target.value ? Number(e.target.value) : null;
                      setSelectedSiteId(v);
                      const found = sites.find((s) => s.id === v);
                      if (found) setTimezone(found.timezone);
                    }}
                  >
                    <option value="">Semua site ({visibleSites.length})</option>
                    {visibleSites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.timezone})
                      </option>
                    ))}
                  </select>
                  {companies.length > 1 ? (
                    <select
                      aria-label="Pilih perusahaan"
                      className="lp-android-site-select lp-android-company-select"
                      value={selectedCompanyId ?? ""}
                      onChange={(e) => {
                        setSelectedCompanyId(Number(e.target.value));
                        setSelectedSiteId(null);
                      }}
                    >
                      {companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
              </div>

              <div className="lp-android-header-right">
                <div className="lp-android-clock" aria-label="Waktu setempat">
                  <span className="lp-android-date">
                    {formatHeaderDate(androidNow, timezone)}
                  </span>
                  <span className="lp-android-time">
                    {formatHeaderClock(androidNow, timezone)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Keluar sesi"
                  className="lp-android-logout"
                >
                  <LogOut aria-hidden="true" />
                </button>
              </div>

              {quickSosError && (
                <p className="lp-android-header-error" role="alert">
                  {quickSosError}
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  ref={mobileTriggerRef}
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  className="cursor-pointer rounded-lg border border-[var(--lp-line)] p-2 text-[var(--lp-navy)] lg:hidden"
                  aria-label="Buka navigasi dashboard"
                  aria-expanded={mobileNavOpen}
                  aria-controls="menu-dashboard-seluler"
                >
                  <Menu className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm text-[var(--lp-ink-soft)]">
                    <span>Dashboard</span>
                    <span aria-hidden="true">/</span>
                    <span className="truncate font-medium text-[var(--lp-ink)]">
                      {currentTitle}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {companies.length > 1 && (
                  <Select
                    aria-label="Pilih perusahaan"
                    className="w-full sm:w-48"
                    value={selectedCompanyId ?? ""}
                    onChange={(e) => {
                      setSelectedCompanyId(Number(e.target.value));
                      setSelectedSiteId(null);
                    }}
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                )}

                <Select
                  aria-label="Filter site"
                  className="w-full sm:w-44"
                  value={selectedSiteId ?? ""}
                  onChange={(e) => {
                    const v = e.target.value ? Number(e.target.value) : null;
                    setSelectedSiteId(v);
                    const found = sites.find((s) => s.id === v);
                    if (found) setTimezone(found.timezone);
                  }}
                >
                  <option value="">Semua site ({visibleSites.length})</option>
                  {visibleSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.timezone})
                    </option>
                  ))}
                </Select>

                <Select
                  aria-label="Zona waktu"
                  className="hidden w-20 sm:block"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value as IndonesiaTimezone)}
                >
                  <option value="WIB">WIB</option>
                  <option value="WITA">WITA</option>
                  <option value="WIT">WIT</option>
                </Select>

                <span
                  className={`hidden items-center gap-1.5 text-sm font-medium sm:inline-flex ${
                    connected
                      ? "text-[var(--lp-safe-ink)]"
                      : "text-[var(--lp-amber-ink)]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      connected ? "bg-[var(--lp-safe)]" : "bg-[var(--lp-amber)]"
                    }`}
                  />
                  <span>{connected ? "Tersambung" : "Menyambung"}</span>
                </span>

                {can("sos.trigger") && (
                  <div className="flex flex-col items-end">
                    <Button
                      variant="destructive"
                      size="sm"
                      className="px-3"
                      onClick={handleQuickSos}
                      disabled={sosLoading}
                    >
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{sosLoading ? "SOS..." : "SOS"}</span>
                    </Button>
                    {quickSosError && (
                      <span className="mt-1 text-sm text-[var(--lp-alert-ink)]" role="alert">
                        {quickSosError}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </header>

        {IS_ANDROID_BUILD && isSummaryPage && (
          <div className="lp-android-simple-head">
            <h1>Statistik</h1>
          </div>
        )}

        {/* Pengingat ronde patroli & notifikasi eskalasi. */}
        <PatrolRoundCenter />

        {/* Popup SOS aktif dari WebSocket — wajib direspons untuk peran yang
            berwenang. Tidak bisa ditutup dengan klik latar atau tombol silang:
            satu-satunya jalan keluar adalah menekan tombol Respon. */}
        {sosNeedsResponse && activeSosBanner ? (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="lp-sos-modal-title"
            className={`no-print lp-sos-modal ${IS_ANDROID_BUILD ? "is-android" : ""}`}
          >
            <div className="lp-sos-modal-card">
              <span className="lp-sos-modal-icon" aria-hidden="true">
                <AlertTriangle />
              </span>
              <p className="lp-sos-modal-eyebrow">ALARM DARURAT</p>
              <h2 id="lp-sos-modal-title" className="lp-sos-modal-title">
                SOS Belum Direspon
              </h2>
              <p className="lp-sos-modal-meta">
                {activeSosBanner.ticket_no ? `${activeSosBanner.ticket_no} · ` : ""}
                Lv {activeSosBanner.escalation_level}
              </p>
              <dl className="lp-sos-modal-info">
                <div>
                  <dt>Petugas</dt>
                  <dd>{activeSosBanner.guard_name}</dd>
                </div>
                <div>
                  <dt>Lokasi</dt>
                  <dd>{activeSosBanner.site_name}</dd>
                </div>
                {activeSosBanner.note ? (
                  <div>
                    <dt>Catatan</dt>
                    <dd>{activeSosBanner.note}</dd>
                  </div>
                ) : null}
              </dl>
              <p className="lp-sos-modal-hint">
                Alarm akan terus berbunyi sampai Anda menekan tombol Respon.
              </p>
              {sosRespondError ? (
                <p className="lp-sos-modal-error" role="alert">
                  {sosRespondError}
                </p>
              ) : null}
              <div className="lp-sos-modal-actions">
                <button
                  type="button"
                  className="lp-sos-modal-primary"
                  onClick={handleRespondSos}
                  disabled={sosRespondLoading}
                >
                  <AlertTriangle aria-hidden="true" />
                  <span>{sosRespondLoading ? "Merespon…" : "Respon"}</span>
                </button>
              </div>
            </div>
          </div>
        ) : activeSosBanner ? (
          <div
            role="alert"
            className={`no-print flex flex-wrap items-center justify-between gap-3 border-b border-[var(--lp-alert)] bg-[var(--lp-alert)] text-[var(--lp-surface)] ${
              IS_ANDROID_BUILD ? "lp-android-sos-banner" : "px-6 py-3 text-sm"
            }`}
          >
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <strong className="font-semibold">
                  {IS_ANDROID_BUILD
                    ? `SOS aktif · Lv ${activeSosBanner.escalation_level}`
                    : `Alarm SOS${
                        activeSosBanner.ticket_no ? ` ${activeSosBanner.ticket_no}` : ""
                      } aktif (eskalasi level ${activeSosBanner.escalation_level})`}
                </strong>{" "}
                — {activeSosBanner.guard_name} di {activeSosBanner.site_name}
                {activeSosBanner.note ? ` · ${activeSosBanner.note}` : ""}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {/* Tombol nyata (bukan <a><button>) agar selalu bisa diketuk.
                  Jika sudah di peta SOS, tombol memfokuskan lokasi SOS
                  alih-alih navigasi ke halaman yang sama (dulu tidak bereaksi). */}
              <Button
                size="sm"
                variant="secondary"
                className="lp-sos-banner-action"
                onClick={() => {
                  const id = activeSosBanner.id;
                  if (location.pathname === "/dashboard/monitoring") {
                    window.dispatchEvent(new CustomEvent("sos:focus", { detail: { id } }));
                    return;
                  }
                  try {
                    sessionStorage.setItem("lp-sos-focus", String(id));
                  } catch {
                    // Tanpa storage: peta tetap terbuka, hanya tanpa fokus otomatis.
                  }
                  navigate("/dashboard/monitoring");
                }}
              >
                {location.pathname === "/dashboard/monitoring"
                  ? "Lihat Lokasi SOS"
                  : IS_ANDROID_BUILD
                    ? "Buka Peta"
                    : "Tangani di peta live"}
              </Button>
            </div>
          </div>
        ) : null}

        <main
          key={location.pathname}
          id="konten-dashboard"
          tabIndex={-1}
          className={`flex-1 ${IS_ANDROID_BUILD ? "lp-android-main" : "p-4 lg:p-6"} ${
            IS_ANDROID_BUILD && location.pathname === "/dashboard" ? "lp-android-main--home lp-android-main--map" : ""
          } ${
            isBerandaPage ? "lp-android-main--beranda" : ""
          } ${
            IS_ANDROID_BUILD && (location.pathname === "/dashboard/monitoring" || location.pathname === "/dashboard/chat" || location.pathname === "/dashboard/attendance" || location.pathname === "/dashboard/patrols" || location.pathname === "/dashboard/payroll" || location.pathname === "/dashboard/kasbon" || location.pathname === "/dashboard/incidents")
              ? `lp-android-main--sos ${location.pathname === "/dashboard/attendance" || location.pathname === "/dashboard/incidents" || location.pathname === "/dashboard/patrols" || location.pathname === "/dashboard/payroll" || location.pathname === "/dashboard/kasbon" ? "lp-android-main--scroll" : ""}`
              : ""
          }`}
        >
          {subscriptionLocked && !(location.pathname === SUBSCRIPTION_PATH && canBillSubscription) ? (
            <SubscriptionLockScreen />
          ) : (
            <>
              <SubscriptionBanner />
              <Outlet />
            </>
          )}
        </main>

        {IS_ANDROID_BUILD && !subscriptionLocked ? (
          <nav
            className={`lp-android-tabbar ${isLightTabBackground ? "lp-android-tabbar--light" : ""} ${
              location.pathname === "/dashboard" ? "lp-android-tabbar--map" : ""
            }`}
            aria-label="Navigasi utama APK"
          >
            {ANDROID_TABS.filter((tab) => tab.to !== "/dashboard/chat" || can("chat.use")).map((tab) => {
              const Icon = tab.icon;
              const berandaSubpages = [
                "beranda",
                "attendance",
                "patrols",
                "incidents",
                "approval",
                "reports",
                "shifts",
                "payroll",
                "kasbon",
                "settings",
                "summary",
                "team",
              ];
              const active =
                tab.to === "/dashboard"
                  ? location.pathname === "/dashboard" ||
                    location.pathname === "/dashboard/monitoring"
                  : tab.to === "/dashboard/beranda"
                    ? berandaSubpages.some((page) =>
                        location.pathname.startsWith(`/dashboard/${page}`),
                      )
                    : location.pathname === tab.to;
              return (
                <Link
                  key={tab.to}
                  to={tab.to}
                  aria-current={active ? "page" : undefined}
                  aria-label={tab.label}
                  className={`lp-android-tab ${active ? "lp-android-tab--active" : ""}`}
                >
                  <span className="lp-android-tab-circle" aria-hidden="true">
                    <Icon aria-hidden="true" />
                  </span>
                  <span className="lp-android-tab-label">{tab.label}</span>
                  {tab.to === "/dashboard/beranda" && approvalQuery.summary.total > 0 ? (
                    <span
                      className="lp-android-tab-badge"
                      aria-label={`${approvalQuery.summary.total} approval menunggu`}
                    >
                      {approvalQuery.summary.total}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
        ) : null}
      </div>
    </div>
  );
}
