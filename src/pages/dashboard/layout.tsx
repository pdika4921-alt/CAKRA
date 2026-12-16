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
import { dengarkanSosDariNotifikasi } from "@/lib/layanan-tugas";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { pasangPendaftaranUlangPush } from "@/lib/push";
import { SosHoldButton } from "@/components/sos/SosHoldButton";
import { sendSosLocationUpdate } from "@/lib/sos";
import {
  unlockApprovalAudio,
  useApprovalAlerts,
  useApprovalSummary,
} from "@/lib/use-approval-summary";
import { useGuardTracking } from "@/lib/use-guard-tracking";
import { useHeartbeat } from "@/lib/use-heartbeat";
import { PatrolRoundCenter } from "@/components/patrol/patrol-round-center";
import { useSosAlarmSound } from "@/lib/use-sos-alarm";
import { useWs } from "@/lib/ws-context";
import { t as terjemah, localeAktif, useBahasa, type KunciTeks } from "@/lib/bahasa";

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
  if (hour >= 5 && hour < 11) return terjemah("salam.pagi");
  if (hour >= 11 && hour < 15) return terjemah("salam.siang");
  if (hour >= 15 && hour < 18) return terjemah("salam.sore");
  return terjemah("salam.malam");
}

function formatHeaderDate(date: Date, tz: IndonesiaTimezone) {
  return new Intl.DateTimeFormat(localeAktif(), {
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
  { to: "/dashboard", label: "Peta", kunci: "tab.peta", icon: MapIcon, image: "/gambar/ICONMENU/tab_peta.png" },
  { to: "/dashboard/beranda", label: "Beranda", kunci: "tab.beranda", icon: LayoutGrid, image: "/gambar/ICONMENU/tab_beranda.png" },
  { to: "/dashboard/chat", label: "Chat", kunci: "tab.chat", icon: MessageSquare, image: "/gambar/ICONMENU/tab_chat.png" },
  { to: "/dashboard/profile", label: "Profil", kunci: "tab.profil", icon: User, image: "/gambar/ICONMENU/tab_profil.png" },
] as const;

export default function DashboardLayout() {
  // Berlangganan perubahan bahasa supaya rangka (salam, tanggal, menu bawah) ikut berganti.
  const { t } = useBahasa();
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
    pulihkanAlarmTertunda,
  } = useWs();
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  // Modul 1.4: heartbeat berkala selagi pengguna masuk, agar dashboard tidak
  // salah menandai petugas sebagai "Tidak terhubung". Jeda diatur admin.
  useHeartbeat(Boolean(user));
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
  /**
   * Halaman Bantuan/Customer Service (/dashboard/cs) menggambar bar judulnya
   * sendiri (.lp-topbar). Tanpa baris ini header bawaan layout ikut tampil,
   * sehingga muncul DUA header bertumpuk dan bar "Bantuan" menindih gelembung
   * percakapan — persis keluhan "dashboard CS" pada APK vc13.
   */
  const isCsPage = IS_ANDROID_BUILD && location.pathname === "/dashboard/cs";
  /**
   * Halaman yang menggambar bar judulnya sendiri (AndroidTopBar atau bar
   * sejenis). Bar itu position: fixed, jadi tidak lagi memakan ruang di
   * aliran halaman — <main> yang harus memberi jarak setinggi bar
   * (64px + inset status bar) lewat kelas .lp-android-main--punya-topbar.
   * Inset dipasang SATU KALI: di bar, dan angkanya diulang di sini.
   */
  const ROUTE_BER_TOPBAR = [
    "/dashboard/attendance",
    "/dashboard/patrols",
    "/dashboard/incidents",
    "/dashboard/approval",
    "/dashboard/shifts",
    "/dashboard/kasbon",
    "/dashboard/reports",
    "/dashboard/summary",
    "/dashboard/cs",
    "/dashboard/chat",
    "/dashboard/settings",
    "/dashboard/team",
    "/dashboard/patrol-control",
    "/dashboard/subscription",
    "/dashboard/personel",
  ];
  const punyaTopbar = IS_ANDROID_BUILD && ROUTE_BER_TOPBAR.includes(location.pathname);
  /**
   * Bayangan bar judul hanya muncul setelah isi digulir. Dibaca dari <main>
   * karena itulah wadah yang menggulir, bukan window.
   */
  const [isiDigulir, setIsiDigulir] = useState(false);
  useEffect(() => {
    setIsiDigulir(false);
  }, [location.pathname]);
  /**
   * Halaman APK yang menyembunyikan header bawaan.
   *
   * Android 15+ (targetSdk 36) SELALU menggambar di balik status bar, jadi
   * halaman tanpa header wajib diberi padding setinggi inset sistem. Tanpa itu
   * judul dan menu tertutup jam/ikon sinyal — inilah sebab tampilan "terlalu
   * naik" di Peta, Chat, dan Payroll.
   *
   * Peta dan beranda-peta dikecualikan: keduanya memang penuh ke tepi dan
   * mengatur insetnya sendiri lewat --map-safe-top.
   */
  const headerTersembunyi =
    isSosMapPage ||
    isChatPage ||
    isAttendancePage ||
    isPatrolPage ||
    isPayrollPage ||
    isKasbonPage ||
    isIncidentPage ||
    isApprovalPage ||
    isShiftPage ||
    isDashboardPage ||
    isBerandaPage ||
    isCsPage ||
    isReportsPage ||
    isSummaryPage ||
    (IS_ANDROID_BUILD &&
      (location.pathname === "/dashboard/profile" ||
        location.pathname === "/dashboard/team" ||
        location.pathname === "/dashboard/personel" ||
        location.pathname === "/dashboard/settings" ||
        location.pathname === "/dashboard/patrol-control" ||
        location.pathname === "/dashboard/subscription"));
  const kontenPenuhKeTepi = isDashboardPage || isSosMapPage || isChatPage;

  /**
   * Tinggi nyata bilah menu bawah, diukur saat berjalan.
   *
   * Kartu "Personel Hari Ini" di halaman peta sebelumnya dipasang dengan angka
   * tetap (88px, lalu 96px) yang ditebak dari min-height bilah. Dua-duanya
   * meleset karena tinggi nyata bilah bergantung pada ukuran ikon, label, dan
   * inset sistem perangkat. Diukur begini, kartu selalu berada di atas bilah
   * berapa pun tingginya.
   */
  const tabbarRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!IS_ANDROID_BUILD) return;

    /*
     * Batas waras. Bilah menu bawah tidak pernah setinggi separuh layar; nilai
     * sebesar itu artinya bilah BELUM terpasang position: fixed saat diukur —
     * ia masih mengalir di bawah isi halaman, sehingga rect.top terbaca di
     * tengah layar dan "jarak dari dasar" jadi ratusan piksel.
     *
     * Ini bukan kemungkinan teoretis: pada 14 Des 2026 layar Absensi mengukur
     * --tabbar-atas ~617px (seharusnya ~135px), dan semua yang bergantung
     * padanya ikut salah — bilah tombol kamera melayang di tengah daftar shift,
     * dan padding bawah halaman membengkak ratusan piksel. ResizeObserver tidak
     * menolong karena ia hanya terpicu bila UKURAN bilah berubah, sedangkan
     * yang berubah adalah POSISI-nya.
     */
    const BATAS_WARAS = 0.4;

    const ukur = () => {
      const el = tabbarRef.current;
      if (!el) return;
      const kotak = el.getBoundingClientRect();
      const dariBawah = Math.max(0, Math.round(window.innerHeight - kotak.top));
      if (dariBawah > window.innerHeight * BATAS_WARAS) return;
      document.documentElement.style.setProperty("--tabbar-atas", `${dariBawah}px`);
    };

    /*
     * Diukur ulang beberapa bingkai setelah pasang. Pengukuran pertama bisa
     * jatuh sebelum tata letak benar-benar selesai (kelas .lp-android-dashboard
     * baru dipasang, font belum termuat, isi halaman masih memuat), dan nilai
     * yang telanjur salah tidak pernah diperbaiki sendiri.
     */
    let bingkai = 0;
    let idFrame = 0;
    const ukurBerulang = () => {
      ukur();
      if (++bingkai < 6) idFrame = requestAnimationFrame(ukurBerulang);
    };
    ukurBerulang();

    const amati = new ResizeObserver(ukur);
    if (tabbarRef.current) amati.observe(tabbarRef.current);
    window.addEventListener("resize", ukur);
    window.addEventListener("orientationchange", ukur);
    /* Posisi bilah bisa bergeser saat halaman digulir di WebView yang
       menyembunyikan bilah alamat; ukur ulang tanpa memblokir guliran. */
    window.addEventListener("scroll", ukur, { passive: true });
    return () => {
      cancelAnimationFrame(idFrame);
      amati.disconnect();
      window.removeEventListener("resize", ukur);
      window.removeEventListener("orientationchange", ukur);
      window.removeEventListener("scroll", ukur);
    };
  }, [location.pathname]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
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

  /**
   * Alarm SOS yang belum direspon harus tetap berbunyi walau APK baru saja
   * dibuka atau koneksi WebSocket sempat terputus — pada keadaan itu event
   * "sos:triggered" sudah terlewat dan perangkat akan diam begitu saja.
   *
   * Hanya dijalankan untuk pengguna yang memang bertugas merespon, supaya HP
   * petugas yang MEMICU SOS tidak ikut berbunyi sendiri.
   */
  useEffect(() => {
    if (!canRespondSos || sosAlarm) return;
    let batal = false;
    void apiFetch<{ items?: Array<{ id: number; escalation_level?: number }> }>(
      "/api/sos/alerts?status=active&page_size=1",
    )
      .then((data) => {
        const aktif = data.items?.[0];
        if (batal || !aktif) return;
        pulihkanAlarmTertunda({
          id: aktif.id,
          status: "active",
          escalation_level: aktif.escalation_level || 1,
        });
      })
      .catch(() => {
        // Jaringan bermasalah: biarkan event WebSocket yang menyalakan alarm.
      });
    return () => {
      batal = true;
    };
  }, [canRespondSos, sosAlarm, connected, pulihkanAlarmTertunda]);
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

  const [sosDialogOpen, setSosDialogOpen] = useState(false);
  const [activeSenderSos, setActiveSenderSos] = useState<{ id: number; ticket_no?: string; recipient_count?: number; status?: string; gpsIntervalSeconds?: number } | null>(null);

  // Modul 6: jika user ini pengirim SOS, simpan status aktif dan kirim GPS berkala.
  useEffect(() => {
    if (!lastEvent || !user) return;
    if (lastEvent.event === "sos:triggered") {
      const p = lastEvent.payload as any;
      if (Number(p?.user_id) === Number(user.id)) {
        setActiveSenderSos({ id: Number(p.id), ticket_no: p.ticket_no, recipient_count: p.recipient_count, status: p.status || "active", gpsIntervalSeconds: p.dispatchSettings?.gpsIntervalSeconds });
      }
    }
    if (lastEvent.event === "sos:updated") {
      const p = lastEvent.payload as any;
      if (p?.id && activeSenderSos && Number(p.id) === Number(activeSenderSos.id)) {
        if (p.status === "resolved") setActiveSenderSos(null);
        else setActiveSenderSos((prev) => prev ? { ...prev, status: p.status || prev.status, recipient_count: p.recipient_count ?? prev.recipient_count } : prev);
      }
    }
  }, [lastEvent, user, activeSenderSos?.id]);

  useEffect(() => {
    if (!activeSenderSos?.id || activeSenderSos.status === "resolved") return;
    const ms = Math.max(5, Number(activeSenderSos.gpsIntervalSeconds || 15)) * 1000;
    let stopped = false;
    const send = async () => { try { await sendSosLocationUpdate({ sosId: activeSenderSos.id }); } catch {} };
    void send();
    const timer = window.setInterval(() => { if (!stopped) void send(); }, ms);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [activeSenderSos?.id, activeSenderSos?.status, activeSenderSos?.gpsIntervalSeconds]);

  const handleQuickSos = async () => {
    // Modul 6: buka dialog SOS (tahan 3 detik + tipe darurat), bukan trigger langsung.
    setQuickSosError(null);
    setSosDialogOpen(true);
  };

  useEffect(() => {
    const open = () => setSosDialogOpen(true);
    window.addEventListener('sos:open-dialog', open as EventListener);
    return () => window.removeEventListener('sos:open-dialog', open as EventListener);
  }, []);

  const quickSosRef = useRef(handleQuickSos);
  quickSosRef.current = handleQuickSos;
  useEffect(() => {
    return dengarkanSosDariNotifikasi(() => {
      void quickSosRef.current();
    });
  }, []);

  // Modul 1.4 — token notifikasi didaftarkan ulang saat aplikasi dibuka,
  // saat login, dan berkala (FCM dapat memutar token tanpa pemberitahuan).
  useEffect(() => {
    if (!user) return;
    return pasangPendaftaranUlangPush();
  }, [user?.id]);

  // Peringatan bila foreground service gagal dinyalakan (Android 12+ dapat
  // menolak start dari latar belakang) — jangan gagal diam-diam.
  useEffect(() => {
    const tangani = (event: Event) => {
      const pesan = (event as CustomEvent<string>).detail;
      setQuickSosError(
        terjemah("akun.layananGagal", { pesan }),
      );
    };
    window.addEventListener("tugas:layanan-gagal", tangani);
    return () => window.removeEventListener("tugas:layanan-gagal", tangani);
  }, []);

  const handleRespondSos = async (action: "menuju" | "melihat" = "menuju") => {
    if (!activeSosBanner || !canRespondSos) return;
    setSosRespondLoading(true);
    setSosRespondError(null);
    try {
      await apiFetch(`/api/sos/${activeSosBanner.id}/respond`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      setSosAlarmStatus(activeSosBanner.id, action === "menuju" ? "en_route" : "acknowledged");
      try { sessionStorage.setItem("lp-sos-focus", String(activeSosBanner.id)); } catch {}
      navigate("/dashboard/monitoring");
    } catch (error) {
      setSosRespondError(error instanceof Error ? error.message : t("akun.sosResponGagal"));
    } finally {
      setSosRespondLoading(false);
    }
  };

  const callSosSender = () => {
    const phone = (activeSosBanner as any)?.guard_phone;
    if (phone) window.location.href = `tel:${String(phone).replace(/[^+0-9]/g, "")}`;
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
      data-scrolled={isiDigulir ? "1" : "0"}
    >
      <a href="#konten-dashboard" className="lp-skip">
        {t("akun.lewatiKonten")}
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

          <nav className="space-y-1 p-3" aria-label={t("akun.menuDashboard")}>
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
            <span>{t("header.keluarSesi")}</span>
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
            aria-label={t("akun.menuDashboard")}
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
                  aria-label={t("akun.tutupMenu")}
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <p className="mt-3 text-sm text-[var(--lp-ink-soft)]">
                {t("akun.masukSebagai")} <span className="font-semibold">{roleLabel}</span>
              </p>
              <nav className="mt-3 space-y-1" aria-label={t("akun.menuDashboardSeluler")}>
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
              <span>{t("header.keluarSesi")}</span>
            </Button>
          </aside>
        </div>
      )}

      {/* Konten utama */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={`no-print sticky top-0 z-30 border-b border-[var(--lp-line)] bg-[var(--lp-surface)] px-4 py-3 lg:px-6 ${
            IS_ANDROID_BUILD ? "lp-android-header" : ""
          } ${headerTersembunyi ? "lp-android-header--hidden" : ""}`}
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
                    {dashboardGreeting(androidNow)}, {user?.full_name?.trim().split(/\s+/)[0] || t("beranda.petugas")}
                  </p>
                  <select
                    aria-label={t("header.filterSite")}
                    className="lp-android-site-select"
                    value={selectedSiteId ?? ""}
                    onChange={(e) => {
                      const v = e.target.value ? Number(e.target.value) : null;
                      setSelectedSiteId(v);
                      const found = sites.find((s) => s.id === v);
                      if (found) setTimezone(found.timezone);
                    }}
                  >
                    <option value="">{t("profil.semuaSite", { jumlah: visibleSites.length })}</option>
                    {visibleSites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.timezone})
                      </option>
                    ))}
                  </select>
                  {companies.length > 1 ? (
                    <select
                      aria-label={t("header.pilihPerusahaan")}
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
                <div className="lp-android-clock" aria-label={t("header.waktuSetempat")}>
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
                  aria-label={t("header.keluarSesi")}
                  className="lp-android-logout"
                >
                  <LogOut aria-hidden="true" />
                </button>
              </div>

              <SosHoldButton
          companyId={selectedCompanyId}
          siteId={selectedSiteId || visibleSites[0]?.id || 1}
          hideTrigger
          immediate
          open={sosDialogOpen}
          onOpenChange={setSosDialogOpen}
          onTriggered={() => navigate("/dashboard/monitoring")}
        />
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
                  aria-label={t("akun.bukaNavigasi")}
                  aria-expanded={mobileNavOpen}
                  aria-controls="menu-dashboard-seluler"
                >
                  <Menu className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm text-[var(--lp-ink-soft)]">
                    <span>{t("akun.dashboard")}</span>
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
                    aria-label={t("header.pilihPerusahaan")}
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
                  aria-label={t("header.filterSite")}
                  className="w-full sm:w-44"
                  value={selectedSiteId ?? ""}
                  onChange={(e) => {
                    const v = e.target.value ? Number(e.target.value) : null;
                    setSelectedSiteId(v);
                    const found = sites.find((s) => s.id === v);
                    if (found) setTimezone(found.timezone);
                  }}
                >
                  <option value="">{t("profil.semuaSite", { jumlah: visibleSites.length })}</option>
                  {visibleSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.timezone})
                    </option>
                  ))}
                </Select>

                <Select
                  aria-label={t("akun.zonaWaktu")}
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
                  <span>{connected ? t("akun.tersambung") : t("akun.menyambung")}</span>
                </span>

                {can("sos.trigger") && (
                  <div className="flex flex-col items-end">
                    <Button
                      variant="destructive"
                      size="sm"
                      className="px-3"
                      onClick={handleQuickSos}
                     
                    >
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>SOS</span>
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

        {/* Pengingat ronde patroli & notifikasi eskalasi. */}
        <PatrolRoundCenter />

        {/* Popup SOS aktif dari WebSocket — wajib direspons untuk peran yang
            berwenang. Tidak bisa ditutup dengan klik latar atau tombol silang:
            satu-satunya jalan keluar adalah menekan tombol Respon. */}
        {activeSenderSos && !sosNeedsResponse ? (
          <div className="no-print mx-4 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold">{t("akun.sosAndaAktif")} {activeSenderSos.ticket_no ? `(${activeSenderSos.ticket_no})` : ""}</p>
                <p className="text-xs">{t("akun.sosStatusPengirim", { status: activeSenderSos.status || "active", penerima: activeSenderSos.recipient_count ?? "-" })}</p>
              </div>
              <button type="button" className="lp-btn-secondary" onClick={() => { try { sessionStorage.setItem("lp-sos-focus", String(activeSenderSos.id)); } catch {} navigate("/dashboard/monitoring"); }}>{t("akun.lihatStatus")}</button>
            </div>
          </div>
        ) : null}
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
              <p className="lp-sos-modal-eyebrow">{t("akun.alarmDarurat")}</p>
              <h2 id="lp-sos-modal-title" className="lp-sos-modal-title">{t("akun.sosButuhRespons")}</h2>
              <p className="lp-sos-modal-meta">
                {activeSosBanner.ticket_no ? `${activeSosBanner.ticket_no} • ` : ""}
                {(activeSosBanner as any).emergency_type || t("akun.daruratUmum")} • Lv {activeSosBanner.escalation_level || 1}
              </p>
              <dl className="lp-sos-modal-info">
                <div><dt>{t("akun.petugas")}</dt><dd>{activeSosBanner.guard_name || "-"}</dd></div>
                <div><dt>{t("akun.lokasi")}</dt><dd>{activeSosBanner.site_name || "-"}</dd></div>
                {activeSosBanner.note ? <div><dt>{t("akun.catatan")}</dt><dd>{activeSosBanner.note}</dd></div> : null}
                <div><dt>{t("akun.penerima")}</dt><dd>{t("akun.petugasDitargetkan", { n: (activeSosBanner as any).recipient_count ?? (activeSosBanner as any).recipients?.length ?? 0 })}</dd></div>
              </dl>
              {(activeSosBanner as any).responders?.length ? (
                <p className="lp-sos-modal-hint">
                  {(() => {
                    const responders = (activeSosBanner as any).responders || [];
                    const enRoute = responders.filter((r: any) => r.action === "menuju").slice(-1)[0];
                    return enRoute ? t("akun.sedangMenuju", { nama: enRoute.user_name }) : "";
                  })()}
                  {t("akun.responder")} {(activeSosBanner as any).responders.slice(-2).map((r: any) => `${r.user_name} (${r.action})`).join(", ")}
                </p>
              ) : (
                <p className="lp-sos-modal-hint">{t("akun.belumAdaRespons")}</p>
              )}
              <p className="lp-sos-modal-hint" style={{ marginTop: 8, fontSize: 12, opacity: 0.85 }}>
                {t("akun.catatanPlatform")}
              </p>
              {sosRespondError ? <p className="lp-sos-modal-error" role="alert">{sosRespondError}</p> : null}
              <div className="lp-sos-modal-actions" style={{ display: "grid", gap: 8 }}>
                <button type="button" className="lp-sos-modal-primary" onClick={() => void handleRespondSos("menuju")} disabled={sosRespondLoading}>
                  <AlertTriangle aria-hidden="true" />
                  <span>{sosRespondLoading ? t("akun.mengirimTitik") : t("akun.sayaMerespons")}</span>
                </button>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <button type="button" className="lp-btn-secondary" onClick={() => { try { sessionStorage.setItem("lp-sos-focus", String(activeSosBanner.id)); } catch {} navigate("/dashboard/monitoring"); }} disabled={sosRespondLoading}>{t("akun.lihatPeta")}</button>
                  <button type="button" className="lp-btn-secondary" onClick={callSosSender} disabled={sosRespondLoading || !(activeSosBanner as any)?.guard_phone}>{t("akun.teleponPengirim")}</button>
                </div>
                <button type="button" className="lp-btn-ghost" onClick={() => void handleRespondSos("melihat")} disabled={sosRespondLoading}>{t("akun.tandaiMelihat")}</button>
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
                    ? t("akun.sosAktifLv", { lv: activeSosBanner.escalation_level ?? "" })
                    : t("akun.alarmSosAktif", {
                        tiket: activeSosBanner.ticket_no ? ` ${activeSosBanner.ticket_no}` : "",
                        lv: activeSosBanner.escalation_level ?? "",
                      })}
                </strong>{" "}
                — {t("akun.petugasDiSite", { nama: activeSosBanner.guard_name ?? "", site: activeSosBanner.site_name ?? "" })}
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
                  ? t("akun.lihatLokasiSos")
                  : IS_ANDROID_BUILD
                    ? t("akun.bukaPeta")
                    : t("akun.tanganiPetaLive")}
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
          } ${
            headerTersembunyi && !kontenPenuhKeTepi ? "lp-android-main--tanpa-header" : ""
          } ${
            isChatPage || isSosMapPage ? "lp-android-main--penuh" : ""
          } ${
            punyaTopbar ? "lp-android-main--punya-topbar" : ""
          }`}
          onScroll={(e) => {
            const atas = (e.target as HTMLElement).scrollTop > 4;
            setIsiDigulir((sebelumnya) => (sebelumnya === atas ? sebelumnya : atas));
          }}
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
            ref={tabbarRef}
            className={`lp-android-tabbar ${isLightTabBackground ? "lp-android-tabbar--light" : ""} ${
              location.pathname === "/dashboard" ? "lp-android-tabbar--map" : ""
            }`}
            aria-label={t("akun.navigasiUtama")}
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
                  aria-label={t(tab.kunci as KunciTeks)}
                  className={`lp-android-tab ${active ? "lp-android-tab--active" : ""}`}
                >
                  <span className="lp-android-tab-circle" aria-hidden="true">
                    {tab.image ? (
                      <img className="lp-android-tab-img" src={tab.image} alt="" />
                    ) : (
                      <Icon aria-hidden="true" />
                    )}
                  </span>
                  <span className="lp-android-tab-label">{t(tab.kunci as KunciTeks)}</span>
                  {tab.to === "/dashboard/beranda" && approvalQuery.summary.total > 0 ? (
                    <span
                      className="lp-android-tab-badge"
                      aria-label={t("header.approvalMenunggu", { jumlah: approvalQuery.summary.total })}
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

