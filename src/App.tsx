import { FITUR_KASBON } from "@/lib/fitur";
import React, { Suspense } from "react";
import {
  BrowserRouter,
  HashRouter,
  Navigate,
  Route,
  Routes,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { IS_ANDROID_BUILD, IS_NATIVE_APP, MENU_HOME_PATH } from "@/lib/platform";
import { WsProvider } from "@/lib/ws-context";
import { applyDisplayScale, readDisplayScale } from "@/lib/display-prefs";
import PenjagaIdle from "@/components/auth/penjaga-idle";
import PenjagaWajah from "@/components/auth/penjaga-wajah";
import PenjagaGantiSandi from "@/components/auth/penjaga-ganti-sandi";
import { LayarMuat } from "@/components/ui/morph-loader";
import PembaruanAplikasi from "@/components/pembaruan/pembaruan-aplikasi";

// Judul WebView APK mengikuti nama aplikasi; web tetap memakai judul index.html.
if (IS_ANDROID_BUILD && typeof document !== "undefined") {
  document.title = "Cakra Guard";
}

// Terapkan ukuran tampilan tersimpan sebelum render pertama agar tidak berkedip.
if (IS_ANDROID_BUILD && typeof document !== "undefined") {
  applyDisplayScale(readDisplayScale());
}

// Setiap halaman di-load terpisah (lazy) agar bundle awal tidak memuat
// seluruh aplikasi sekaligus — modul berat seperti recharts/leaflet/motion
// hanya diunduh saat rutenya dibuka.
// Landing page tidak dimuat di build APK; APK langsung ke Login.
const LandingPage = IS_ANDROID_BUILD
  ? null
  : React.lazy(() => import("@/pages/landing"));
const LoginPage = React.lazy(() => import("@/pages/login"));
const DashboardLayout = React.lazy(() => import("@/pages/dashboard/layout"));
const OverviewPage = React.lazy(() => import("@/pages/dashboard/overview"));
const AndroidMapHomePage = React.lazy(() => import("@/pages/dashboard/android-map-home"));
const AndroidBerandaPage = React.lazy(() => import("@/pages/dashboard/android-beranda"));
const OperationalSummaryPage = React.lazy(() => import("@/pages/dashboard/operational-summary"));
const MonitoringPage = React.lazy(() => import("@/pages/dashboard/monitoring"));
const AttendancePage = React.lazy(() => import("@/pages/dashboard/attendance"));
const PatrolsPage = React.lazy(() => import("@/pages/dashboard/patrols"));
const IncidentsPage = React.lazy(() => import("@/pages/dashboard/incidents"));
const ApprovalPage = React.lazy(() => import("@/pages/dashboard/approval"));
const BantuanPage = React.lazy(() => import("@/pages/dashboard/bantuan"));
const ReportsPage = React.lazy(() => import("@/pages/dashboard/reports"));
const SubscriptionPage = React.lazy(() => import("@/pages/dashboard/subscription"));
const ChatPage = React.lazy(() => import("@/pages/dashboard/chat"));
const ShiftsPage = React.lazy(() => import("@/pages/dashboard/shifts"));
const PayrollPage = React.lazy(() => import("@/pages/dashboard/payroll"));
const PayrollV2Page = React.lazy(() => import("@/pages/dashboard/payroll-v2"));
const KasbonPage = React.lazy(() => import("@/pages/dashboard/kasbon"));
const ProfilePage = React.lazy(() => import("@/pages/dashboard/profile"));
const SettingsPage = React.lazy(() => import("@/pages/dashboard/settings"));
const PengaturanHpPage = React.lazy(() => import("@/pages/dashboard/pengaturan-hp"));
const TeamMapPage = React.lazy(() => import("@/pages/dashboard/team/team-map"));
const PersonelTerdaftarPage = React.lazy(() => import("@/pages/dashboard/personel"));
const PatrolControlPage = React.lazy(() => import("@/pages/dashboard/patrol-control"));
// Halaman uji visual (bukan bagian modul dashboard)
const DemoPage = React.lazy(() => import("@/pages/demo"));
const DemoSignInPage = React.lazy(() => import("@/pages/demo/signin"));

// APK memuat berkas lokal sehingga tidak ada rewrite URL dari server.
// HashRouter menjaga semua rute tetap berada di dalam satu berkas index.html.
const isNativeApp = IS_NATIVE_APP;
const AppRouter = isNativeApp ? HashRouter : BrowserRouter;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
    },
  },
});

// Pemuatan awal (halaman login/dasbor belum terunduh) & pemulihan sesi
// memakai layar yang sama persis dengan splash: logo + loader shape morph.
// Jadi splash -> layar muat -> halaman terasa satu alur yang lembut, bukan
// layar gelap/spinner yang muncul tiba-tiba.
function RouteFallback() {
  return <LayarMuat label="Memuat halaman…" />;
}

function AuthGate() {
  return <LayarMuat label="Memulihkan sesi…" />;
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, isBootstrapping } = useAuth();
  if (isBootstrapping) return <AuthGate />;
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

/** Jaga rute agar tidak dapat diakses langsung tanpa izin yang sesuai. */
function RequirePermission({
  permissions,
  children,
}: {
  permissions: string[];
  children: React.ReactNode;
}) {
  const { user, isBootstrapping, can } = useAuth();
  if (isBootstrapping) return <AuthGate />;
  if (!user) return <Navigate to="/login" replace />;
  const allowed = permissions.some((permission) => can(permission));
  // Tanpa izin: kembali ke menu utama (Beranda di APK), bukan ke Peta.
  if (!allowed) return <Navigate to={MENU_HOME_PATH} replace />;
  return <>{children}</>;
}

/**
 * Titik masuk APK.
 *
 * Modul 1.2: tunggu pemulihan sesi selesai dulu. Jika refresh token masih
 * berlaku, pengguna langsung masuk dashboard — tidak login ulang walau
 * aplikasi sempat dimatikan sistem atau HP baru restart. Form login hanya
 * tampil bila memang tidak ada sesi yang bisa dipulihkan.
 */
function NativeEntry() {
  const { user, isBootstrapping } = useAuth();
  if (isBootstrapping) return <AuthGate />;
  return <Navigate to={user ? "/dashboard" : "/login"} replace />;
}

export default function App() {
  React.useEffect(() => {
    const splash = document.getElementById("initial-splash");
    if (!splash) return;
    // Splash tidak lagi memuat pemberitahuan (GPS dsb.), cukup logo + loader.
    // Ia memudar pelan setelah logo sempat tampil, sehingga perpindahan ke
    // layar berikutnya (identik/halaman yang ikut memudar masuk) tidak kaget.
    const sisa = Math.max(0, 1200 - performance.now());
    let hapus = 0;
    const timer = window.setTimeout(() => {
      splash.classList.add("is-hidden");
      hapus = window.setTimeout(() => splash.remove(), 1150);
    }, sisa);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(hapus);
    };
  }, []);

  React.useEffect(() => {
    if (!isNativeApp) return;
    // HashRouter memakai "#/..." untuk rute. Anchor biasa ("#harga",
    // "#konten-utama") harus tetap menggulir, bukan mengubah rute.
    const handleAnchorClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest("a[href^='#']");
      const href = anchor?.getAttribute("href");
      if (!href || href.startsWith("#/")) return;
      const id = decodeURIComponent(href.slice(1));
      if (!id) return;
      const target = document.getElementById(id);
      if (!target) return;
      event.preventDefault();
      target.scrollIntoView({ block: "start" });
      target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    };
    document.addEventListener("click", handleAnchorClick);
    return () => document.removeEventListener("click", handleAnchorClick);
  }, []);

  const app = (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <WsProvider>
          <AppRouter>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                {isNativeApp ? (
                  <Route path="/" element={<NativeEntry />} />
                ) : (
                  LandingPage && <Route path="/" element={<LandingPage />} />
                )}
                <Route path="/login" element={<LoginPage />} />
                <Route path="/demo" element={<DemoPage />} />
                <Route path="/demo-signin" element={<DemoSignInPage />} />
                <Route
                  path="/dashboard"
                  element={
                    <RequireAuth>
                      {/*
                        Modul 1.3: setelah idle, cukup PIN/biometrik untuk
                        melanjutkan (bukan login penuh). Tombol SOS pada layar
                        kunci tetap dapat ditekan tanpa memasukkan PIN.
                      */}
                      <PenjagaIdle>
                        {/* Akun baru (dibuat admin) wajib scan wajah saat pertama masuk. */}
                        <PenjagaWajah>
                          {/* Lalu sandi awal dari admin (mis. "1234") wajib diganti. */}
                          <PenjagaGantiSandi>
                            <DashboardLayout />
                          </PenjagaGantiSandi>
                        </PenjagaWajah>
                      </PenjagaIdle>
                    </RequireAuth>
                  }
                >
                  <Route
                    index
                    element={IS_ANDROID_BUILD ? <AndroidMapHomePage /> : <OverviewPage />}
                  />
                  <Route path="beranda" element={<AndroidBerandaPage />} />
                  <Route path="summary" element={<OperationalSummaryPage />} />
                  <Route path="monitoring" element={<RequirePermission permissions={["monitoring.view"]}><MonitoringPage /></RequirePermission>} />
                  <Route path="attendance" element={<RequirePermission permissions={["attendance.self", "attendance.view_all", "attendance.approve"]}><AttendancePage /></RequirePermission>} />
                  <Route path="patrols" element={<RequirePermission permissions={["patrols.self", "patrols.view_all", "patrols.manage"]}><PatrolsPage /></RequirePermission>} />
                  <Route path="incidents" element={<RequirePermission permissions={["incidents.report", "incidents.view_all", "incidents.manage"]}><IncidentsPage /></RequirePermission>} />
                  <Route path="approval" element={<RequirePermission permissions={["approval.view"]}><ApprovalPage /></RequirePermission>} />
                  <Route path="reports" element={<ReportsPage />} />
                  <Route path="subscription" element={<SubscriptionPage />} />
                  <Route path="chat" element={<RequirePermission permissions={["chat.use"]}><ChatPage /></RequirePermission>} />
                  <Route path="cs" element={<RequirePermission permissions={["cs.use", "cs.manage", "cs.view_all"]}><BantuanPage /></RequirePermission>} />
                  <Route path="shifts" element={<RequirePermission permissions={["shifts.view", "shifts.manage", "shifts.swap", "shifts.approve"]}><ShiftsPage /></RequirePermission>} />
                  <Route path="payroll" element={<RequirePermission permissions={["payroll.self", "payroll.view_all", "payroll.manage"]}><PayrollV2Page /></RequirePermission>} />
                  <Route path="kasbon" element={FITUR_KASBON ? <RequirePermission permissions={["kasbon.self", "kasbon.view_all", "kasbon.approve", "kasbon.approve_final"]}><KasbonPage /></RequirePermission> : <Navigate to={MENU_HOME_PATH} replace />} />
                  <Route path="profile" element={<ProfilePage />} />
                  <Route path="profile/pengaturan-hp" element={<PengaturanHpPage />} />
                  <Route path="settings" element={<RequirePermission permissions={["users.manage", "settings.view", "settings.manage", "rbac.manage"]}><SettingsPage /></RequirePermission>} />
                <Route path="team" element={<RequirePermission permissions={["monitoring.view"]}><TeamMapPage /></RequirePermission>} />
                <Route path="personel" element={<RequirePermission permissions={["monitoring.view"]}><PersonelTerdaftarPage /></RequirePermission>} />
                <Route path="patrol-control" element={<RequirePermission permissions={["monitoring.view", "patrols.manage"]}><PatrolControlPage /></RequirePermission>} />
                </Route>
                <Route
                  path="*"
                  element={
                    <Navigate to={isNativeApp ? "/login" : "/"} replace />
                  }
                />
              </Routes>
            </Suspense>
          </AppRouter>
          {/* APK: tombol Update & pembaruan tampilan otomatis dari VPS. */}
          {isNativeApp ? <PembaruanAplikasi /> : null}
        </WsProvider>
      </AuthProvider>
    </QueryClientProvider>
  );

  // APK langsung menuju Login. Izin lokasi diminta Android saat fitur yang
  // membutuhkannya dipakai (peta, absensi, patroli, SOS).
  return app;
}
