import {
  CalendarClock,
  ClipboardCheck,
  LayoutDashboard,
  Map as MapIcon,
  MessageSquare,
  QrCode,
  Settings,
  ShieldAlert,
  UserCheck,
  Wallet,
  HandCoins,
  type LucideIcon,
} from "lucide-react";

export const ALL_ROLES = ["super_admin", "company_admin", "supervisor", "guard", "client"];

/** Flag sesi APK: ringkasan Dashboard dibuka setelah kartu Dashboard diketuk. */
export const ANDROID_DASHBOARD_OPEN_KEY = "lp-android-dashboard-open";

export interface DashboardNavItem {
  to: string;
  label: string;
  mobileLabel: string;
  androidLabel: string;
  icon: LucideIcon;
  exact?: boolean;
  roles: string[];
}

/** Daftar menu dashboard dipakai sidebar web, drawer seluler, dan grid APK. */
export const NAV_ITEMS: DashboardNavItem[] = [
  {
    to: "/dashboard",
    label: "Dashboard",
    mobileLabel: "Dashboard",
    androidLabel: "Dashboard",
    icon: LayoutDashboard,
    exact: true,
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/monitoring",
    label: "Peta & SOS",
    mobileLabel: "Peta & SOS",
    androidLabel: "Peta & SOS",
    icon: MapIcon,
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/attendance",
    label: "Absensi",
    mobileLabel: "Absensi",
    androidLabel: "Absensi",
    icon: ClipboardCheck,
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/patrols",
    label: "Patroli",
    mobileLabel: "Patroli",
    androidLabel: "Patroli",
    icon: QrCode,
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/approval",
    label: "Approval",
    mobileLabel: "Approval",
    androidLabel: "Approval",
    icon: UserCheck,
    roles: ["super_admin", "company_admin", "supervisor"],
  },
  {
    to: "/dashboard/incidents",
    label: "Insiden",
    mobileLabel: "Insiden",
    androidLabel: "Insiden",
    icon: ShieldAlert,
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/chat",
    label: "Chat",
    mobileLabel: "Chat",
    androidLabel: "Chat",
    icon: MessageSquare,
    roles: ALL_ROLES,
  },
  {
    to: "/dashboard/shifts",
    label: "Jadwal shift",
    mobileLabel: "Jadwal shift",
    androidLabel: "Jadwal shift",
    icon: CalendarClock,
    roles: ["super_admin", "company_admin", "supervisor", "client"],
  },
  {
    to: "/dashboard/payroll",
    label: "Payroll",
    mobileLabel: "Payroll",
    androidLabel: "Payroll",
    icon: Wallet,
    roles: ["super_admin", "company_admin", "supervisor", "guard"],
  },
  {
    to: "/dashboard/kasbon",
    label: "Kasbon",
    mobileLabel: "Kasbon",
    androidLabel: "Kasbon",
    icon: HandCoins,
    roles: ["super_admin", "company_admin", "supervisor", "guard"],
  },
  {
    to: "/dashboard/settings",
    label: "Pengaturan",
    mobileLabel: "Pengaturan",
    androidLabel: "Pengaturan",
    icon: Settings,
    roles: ["super_admin", "company_admin", "supervisor"],
  },
];
