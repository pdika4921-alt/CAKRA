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
 * Daftar menu dashboard dipakai sidebar web, drawer seluler, dan grid APK.
 * Visibilitas utama mengikuti checklist izin dari Super Admin; daftar `roles`
 * hanya menjadi cadangan ketika izin belum tersedia.
 */
export const NAV_ITEMS: DashboardNavItem[] = [
  {
    to: "/dashboard",
    label: "Dashboard",
    mobileLabel: "Dashboard",
    androidLabel: "Dashboard",
    icon: LayoutDashboard,
    exact: true,
    permissions: ["dashboard.view"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/monitoring",
    label: "Peta & SOS",
    mobileLabel: "Peta & SOS",
    androidLabel: "Peta & SOS",
    icon: MapIcon,
    permissions: ["monitoring.view"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/attendance",
    label: "Absensi",
    mobileLabel: "Absensi",
    androidLabel: "Absensi",
    icon: ClipboardCheck,
    permissions: ["attendance.self", "attendance.view_all", "attendance.approve"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/patrols",
    label: "Patroli",
    mobileLabel: "Patroli",
    androidLabel: "Patroli",
    icon: QrCode,
    permissions: ["patrols.self", "patrols.view_all", "patrols.manage"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/approval",
    label: "Approval",
    mobileLabel: "Approval",
    androidLabel: "Approval",
    icon: UserCheck,
    permissions: ["approval.view"],
    roles: ["super_admin", "owner", "company_admin", "supervisor"],
  },
  {
    to: "/dashboard/incidents",
    label: "Insiden",
    mobileLabel: "Insiden",
    androidLabel: "Insiden",
    icon: ShieldAlert,
    permissions: ["incidents.report", "incidents.view_all", "incidents.manage"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/chat",
    label: "Chat",
    mobileLabel: "Chat",
    androidLabel: "Chat",
    icon: MessageSquare,
    permissions: ["chat.use"],
    roles: ALL_ROLES,
  },
  {
    // Modul 7: bantuan dijawab asisten AI lebih dulu, lalu diteruskan ke CS.
    to: "/dashboard/cs",
    label: "Bantuan / CS",
    mobileLabel: "Bantuan",
    androidLabel: "Bantuan",
    icon: Headset,
    permissions: ["cs.use", "cs.manage", "cs.view_all"],
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/shifts",
    label: "Jadwal shift",
    mobileLabel: "Jadwal shift",
    androidLabel: "Jadwal shift",
    icon: CalendarClock,
    permissions: ["shifts.view", "shifts.manage", "shifts.swap", "shifts.approve"],
    roles: ["super_admin", "owner", "company_admin", "supervisor", "client", "pemantau"],
  },
  {
    to: "/dashboard/payroll",
    label: "Payroll",
    mobileLabel: "Payroll",
    androidLabel: "Payroll",
    icon: Wallet,
    permissions: ["payroll.self", "payroll.view_all", "payroll.manage"],
    roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
  },
  {
    to: "/dashboard/kasbon",
    label: "Kasbon",
    mobileLabel: "Kasbon",
    androidLabel: "Kasbon",
    icon: HandCoins,
    permissions: ["kasbon.self", "kasbon.view_all", "kasbon.approve", "kasbon.approve_final"],
    roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
  },
  {
    to: "/dashboard/settings",
    label: "Pengaturan",
    mobileLabel: "Pengaturan",
    androidLabel: "Pengaturan",
    icon: Settings,
    permissions: ["users.manage", "settings.view", "settings.manage", "rbac.manage"],
    roles: ["super_admin", "owner", "company_admin", "supervisor"],
  },
  {
    // Tanpa izin RBAC: hanya berdasarkan peran (Super Admin & penanggung jawab tagihan).
    to: "/dashboard/subscription",
    label: "Langganan",
    mobileLabel: "Langganan",
    androidLabel: "Langganan",
    icon: CreditCard,
    permissions: [],
    roles: ["super_admin", "owner", "company_admin"],
  },
];

/**
 * Label menu mengikuti bahasa aktif. Teks Indonesia di atas tetap sumber
 * kebenaran; tiap label diganti getter yang menerjemahkan saat dirender.
 */
const KUNCI_NAV: Record<string, KunciTeks> = {
  "Dashboard": "umum.nav.dashboard",
  "Peta & SOS": "umum.nav.petaSos",
  "Absensi": "umum.nav.absensi",
  "Patroli": "umum.nav.patroli",
  "Approval": "umum.nav.approval",
  "Insiden": "umum.nav.insiden",
  "Chat": "umum.nav.chat",
  "Bantuan / CS": "umum.nav.bantuanCs",
  "Bantuan": "umum.nav.bantuan",
  "Jadwal shift": "umum.nav.jadwalShift",
  "Payroll": "umum.nav.payroll",
  "Kasbon": "umum.nav.kasbon",
  "Pengaturan": "umum.nav.pengaturan",
  "Langganan": "umum.nav.langganan",
};
for (const item of NAV_ITEMS) {
  for (const field of ["label", "mobileLabel", "androidLabel"] as const) {
    const asli = item[field];
    Object.defineProperty(item, field, {
      enumerable: true,
      configurable: true,
      get: () => (KUNCI_NAV[asli] ? t(KUNCI_NAV[asli]) : asli),
    });
  }
}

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
