/**
 * Kartu menu Beranda — SATU sumber untuk Beranda APK (android-beranda.tsx) dan
 * Beranda web (overview.tsx), supaya fungsi, urutan, dan namanya sama persis.
 */
import {
  CalendarClock,
  ClipboardList,
  FileText,
  Footprints,
  HandCoins,
  LayoutDashboard,
  MessageSquare,
  QrCode,
  Settings,
  UserCheck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { ALL_ROLES, menuTersembunyi } from "@/lib/dashboard-nav";
import { t } from "@/lib/bahasa";

export interface MenuBerandaItem {
  to: string;
  label: string;
  hint: string;
  Icon: LucideIcon;
  image?: string;
  roles: string[];
}

/** Izin yang membuka tiap kartu menu (salah satu cukup) — sama dengan penjaga rute. */
export const MENU_PERMISSIONS: Record<string, string[]> = {
  "/dashboard/approval": ["approval.view"],
  "/dashboard/chat": ["chat.use"],
  "/dashboard/incidents": ["incidents.report", "incidents.view_all", "incidents.manage"],
  "/dashboard/shifts": ["shifts.view", "shifts.manage", "shifts.swap", "shifts.approve"],
  "/dashboard/payroll": ["payroll.self", "payroll.view_all", "payroll.manage"],
  "/dashboard/kasbon": ["kasbon.self", "kasbon.view_all", "kasbon.approve", "kasbon.approve_final"],
  "/dashboard/reports": ["reports.view"],
  "/dashboard/summary": ["dashboard.view"],
  "/dashboard/team": ["monitoring.view"],
  "/dashboard/personel": ["monitoring.view"],
  "/dashboard/patrols": ["patrols.manage"],
  "/dashboard/settings": ["users.manage", "settings.view", "settings.manage", "rbac.manage"],
};

/** Daftar kartu menu yang boleh dilihat akun ini (label mengikuti bahasa aktif). */
export function daftarMenuBeranda(role: string, can: (izin: string) => boolean): MenuBerandaItem[] {
  const semua: MenuBerandaItem[] = [] = [
    {
      to: "/dashboard/approval",
      label: t("menu.approval"),
      hint: t("menu.approvalSub"),
      Icon: UserCheck,
      image: "/gambar/ICONMENU/menu_approval.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor"],
    },
    {
      to: "/dashboard/chat",
      label: t("menu.chat"),
      hint: t("menu.chatSub"),
      Icon: MessageSquare,
      image: "/gambar/ICONMENU/menu_chat_interaktif.png",
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/incidents",
      label: t("menu.insiden"),
      hint: t("menu.insidenSub"),
      Icon: ClipboardList,
      image: "/gambar/ICONMENU/menu_laporan_insiden.png",
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/shifts",
      label: t("menu.shift"),
      hint: t("menu.shiftSub"),
      Icon: CalendarClock,
      image: "/gambar/ICONMENU/menu_jadwal_shift.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "client", "pemantau"],
    },
    {
      to: "/dashboard/payroll",
      label: t("menu.payroll"),
      hint: t("menu.payrollSub"),
      Icon: Wallet,
      image: "/gambar/ICONMENU/menu_payroll.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
    },
    {
      to: "/dashboard/kasbon",
      label: t("menu.kasbon"),
      hint: t("menu.kasbonSub"),
      Icon: HandCoins,
      image: "/gambar/ICONMENU/menu_kasbon.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
    },
    {
      to: "/dashboard/reports",
      label: t("menu.laporan"),
      hint: t("menu.laporanSub"),
      Icon: FileText,
      image: "/gambar/ICONMENU/menu_laporan.png",
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/summary",
      label: t("menu.statistik"),
      hint: t("menu.statistikSub"),
      Icon: LayoutDashboard,
      image: "/gambar/ICONMENU/menu_statistik.png",
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/team",
      label: t("menu.tim"),
      hint: t("menu.timSub"),
      Icon: Users,
      image: "/gambar/ICONMENU/menu_aktivitas_tim.png",
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/personel",
      label: t("menu.personel"),
      hint: t("menu.personelSub"),
      Icon: Users,
      image: "/gambar/ICONMENU/menu_personel.png",
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/patrol-control",
      label: t("menu.kendali"),
      hint: t("menu.kendaliSub"),
      Icon: Footprints,
      image: "/gambar/ICONMENU/menu_kendali_patroli.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "pemantau"],
    },
    {
      to: "/dashboard/patrols?barcode=1",
      label: t("menu.barcode"),
      hint: t("menu.barcodeSub"),
      Icon: QrCode,
      image: "/gambar/ICONMENU/menu_buat_barcode.png",
      roles: ["super_admin", "owner", "company_admin"],
    },
    {
      to: "/dashboard/settings",
      label: t("menu.pengaturan"),
      hint: t("menu.pengaturanSub"),
      Icon: Settings,
      image: "/gambar/ICONMENU/menu_pengaturan.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor"],
    },
  ];
  return semua.filter((item) => {
    // Izin yang sama dengan penjaga rute di App.tsx, sehingga menu yang
    // tampil selalu bisa dibuka (tidak dialihkan kembali ke Peta).
    const key = item.to.split("?")[0];
    if (menuTersembunyi(role, key)) return false;
    const required = MENU_PERMISSIONS[key];
    if (!required) return item.roles.includes(role);
    return required.some((permission) => can(permission));
  });
}
