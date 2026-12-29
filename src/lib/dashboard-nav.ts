import { FITUR_KASBON } from "@/lib/fitur";
import {
  CalendarClock,
  ClipboardCheck,
  LayoutDashboard,
  Map as MapIcon,
  Headset,
  MessageSquare,
  QrCode,
  Settings,
  ShieldAlert,
  UserCheck,
  Wallet,
  HandCoins,
  CreditCard,
  FileText,
  BarChart3,
  Users,
  Contact,
  Footprints,
  ScanLine,
  User,
  type LucideIcon,
} from "lucide-react";
import { t, type KunciTeks } from "./bahasa";

export const ALL_ROLES = [
  "super_admin",
  "owner",
  "company_admin",
  "supervisor",
  "guard",
  "client",
  "pemantau",
];

/** Flag sesi APK: ringkasan Dashboard dibuka setelah kartu Dashboard diketuk. */
export const ANDROID_DASHBOARD_OPEN_KEY = "lp-android-dashboard-open";

export interface DashboardNavItem {
  to: string;
  label: string;
  mobileLabel: string;
  androidLabel: string;
  icon: LucideIcon;
  exact?: boolean;
  /** Daftar izin yang membuka menu ini (salah satu cukup). */
  permissions: string[];
  /** Cadangan bila data izin belum termuat (mis. sesi lama). */
  roles: string[];
}

/**
 * Daftar menu sidebar/drawer WEB. Isi, urutan, dan NAMA mengikuti APK
 * (tab Peta/Beranda/Profil + kartu menu Beranda di android-beranda.tsx),
 * supaya Super Admin menemukan fungsi yang sama dengan nama yang sama di
 * web dan APK. Visibilitas mengikuti checklist izin; `roles` hanya cadangan
 * bila izin belum termuat.
 */
type NavSumber = Omit<DashboardNavItem, "label" | "mobileLabel" | "androidLabel"> & { kunci: KunciTeks };
const NAV_SUMBER: NavSumber[] = [
  {
    to: "/dashboard",
    kunci: "tab.beranda",
    icon: LayoutDashboard,
    exact: true,
    permissions: ["dashboard.view"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/monitoring",
    kunci: "tab.peta",
    icon: MapIcon,
    permissions: ["monitoring.view"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/attendance",
    kunci: "umum.nav.absensi",
    icon: ClipboardCheck,
    permissions: ["attendance.self", "attendance.view_all", "attendance.approve"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/patrols",
    kunci: "umum.nav.patroli",
    icon: QrCode,
    permissions: ["patrols.self", "patrols.view_all", "patrols.manage"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/approval",
    kunci: "menu.approval",
    icon: UserCheck,
    permissions: ["approval.view"],
    roles: ["super_admin", "owner", "company_admin", "supervisor"],
  },
  {
    to: "/dashboard/chat",
    kunci: "menu.chat",
    icon: MessageSquare,
    permissions: ["chat.use"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/incidents",
    kunci: "menu.insiden",
    icon: ShieldAlert,
    permissions: ["incidents.report", "incidents.view_all", "incidents.manage"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/shifts",
    kunci: "menu.shift",
    icon: CalendarClock,
    permissions: ["shifts.view", "shifts.manage", "shifts.swap", "shifts.approve"],
    roles: ["super_admin", "owner", "company_admin", "supervisor", "client", "pemantau"],
  },
  {
    to: "/dashboard/payroll",
    kunci: "menu.payroll",
    icon: Wallet,
    permissions: ["payroll.self", "payroll.view_all", "payroll.manage"],
    roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
  },
  {
    to: "/dashboard/kasbon",
    kunci: "menu.kasbon",
    icon: HandCoins,
    permissions: ["kasbon.self", "kasbon.view_all", "kasbon.approve", "kasbon.approve_final"],
    roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
  },
  {
    to: "/dashboard/reports",
    kunci: "menu.laporan",
    icon: FileText,
    permissions: ["reports.view"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/summary",
    kunci: "menu.statistik",
    icon: BarChart3,
    permissions: ["dashboard.view"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/team",
    kunci: "menu.tim",
    icon: Users,
    permissions: ["monitoring.view"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/personel",
    kunci: "menu.personel",
    icon: Contact,
    permissions: ["monitoring.view"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/patrol-control",
    kunci: "menu.kendali",
    icon: Footprints,
    permissions: ["monitoring.view", "patrols.manage"],
    roles: ["super_admin", "owner", "company_admin", "supervisor", "pemantau"],
  },
  {
    to: "/dashboard/patrols?barcode=1",
    kunci: "menu.barcode",
    icon: ScanLine,
    permissions: ["patrols.manage"],
    roles: ["super_admin", "owner", "company_admin"],
  },
  {
    to: "/dashboard/settings",
    kunci: "menu.pengaturan",
    icon: Settings,
    permissions: ["users.manage", "settings.view", "settings.manage", "rbac.manage"],
    roles: ["super_admin", "owner", "company_admin", "supervisor"],
  },
  {
    to: "/dashboard/cs",
    kunci: "umum.nav.bantuan",
    icon: Headset,
    exact: true,
    permissions: ["cs.use", "cs.manage", "cs.view_all"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/profile",
    kunci: "tab.profil",
    icon: User,
    permissions: [],
    roles: ALL_ROLES,
  },
  {
    // Tanpa izin RBAC: hanya berdasarkan peran (Super Admin & penanggung jawab tagihan).
    to: "/dashboard/subscription",
    kunci: "umum.nav.langganan",
    icon: CreditCard,
    permissions: [],
    roles: ["super_admin", "owner", "company_admin"],
  },
];

/** Label mengikuti bahasa aktif (getter: diterjemahkan saat dirender). */
export const NAV_ITEMS: DashboardNavItem[] = NAV_SUMBER.map(({ kunci, ...item }) => {
  const hasil = { ...item } as DashboardNavItem;
  for (const field of ["label", "mobileLabel", "androidLabel"] as const) {
    Object.defineProperty(hasil, field, { enumerable: true, configurable: true, get: () => t(kunci) });
  }
  return hasil;
});

/**
 * Menu yang DISEMBUNYIKAN dari akun petugas/karyawan (guard), walau izinnya
 * ada: Statistik, Laporan, Kasbon, Payroll. Permintaan PT: tampilan akun
 * karyawan dibuat ringkas.
 */
export const MENU_TERSEMBUNYI_PETUGAS = new Set([
  "/dashboard/summary",
  "/dashboard/reports",
  "/dashboard/kasbon",
  "/dashboard/payroll",
]);

export function menuTersembunyi(role: string | null | undefined, to: string): boolean {
  const jalur = to.split("?")[0];
  // Kasbon disembunyikan untuk SEMUA peran (lihat src/lib/fitur.ts).
  if (!FITUR_KASBON && jalur === "/dashboard/kasbon") return true;
  return role === "guard" && MENU_TERSEMBUNYI_PETUGAS.has(jalur);
}

/** Cek apakah pengguna boleh melihat sebuah menu. */
export function canSeeNavItem(
  item: DashboardNavItem,
  role: string,
  permissions?: Record<string, boolean> | null,
): boolean {
  if (menuTersembunyi(role, item.to)) return false;
  if (!item.permissions.length) return item.roles.includes(role);
  if (permissions) {
    if (item.to === "/dashboard") return permissions["dashboard.view"] !== false;
    return item.permissions.some((permission) => permissions[permission] === true);
  }
  return item.roles.includes(role);
}

/**
 * Menu aktif untuk lokasi sekarang. Menu ber-query (mis. Buat Barcode =
 * /dashboard/patrols?barcode=1) hanya aktif bila query-nya cocok, dan menu
 * tanpa query tidak ikut aktif saat query menu lain sedang dibuka.
 */
export function navAktif(item: { to: string; exact?: boolean }, pathname: string, search: string): boolean {
  const [jalur, kueri] = item.to.split("?");
  const cocokJalur = item.exact ? pathname === jalur : pathname === jalur || pathname.startsWith(`${jalur}/`);
  if (!cocokJalur) return false;
  const sekarang = new URLSearchParams(search);
  if (kueri) {
    return [...new URLSearchParams(kueri)].every(([k, v]) => sekarang.get(k) === v);
  }
  return !NAV_ITEMS.some(
    (lain) => lain !== item && lain.to.startsWith(`${jalur}?`) && navAktif(lain, pathname, search),
  );
}
