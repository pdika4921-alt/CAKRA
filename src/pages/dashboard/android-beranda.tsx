import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import "@/beranda-avatar.css";
import {
  ArrowRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  FileText,
  HandCoins,
  Headset,
  LayoutDashboard,
  LogIn,
  LogOut,
  Map as MapIcon,
  QrCode,
  Footprints,
  Settings,
  Siren,
  UserCheck,
  Users,
  Wallet,
  MessageSquare,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { menuTersembunyi } from "@/lib/dashboard-nav";
import { findMyAttendance } from "@/lib/format";
import { useApprovalSummary } from "@/lib/use-approval-summary";
import { currentRound, hhmm, nextRound, roundTitle, useMyPatrolRounds } from "@/lib/patrol-rounds";
import { useBahasa } from "@/lib/bahasa";
import { FotoPengguna } from "@/components/foto-pengguna";

interface OverviewResponse {
  kpis: {
    guardCount: number;
    onlineGuards: number;
    patrolCompliancePct: number;
    activeSos: number;
  };
}

interface AttendanceResponse {
  logs: Array<{
    id: number;
    user_id: number;
    attendance_date: string;
    check_in_at: string;
    check_out_at?: string | null;
  }>;
}

interface BerandaMenuItem {
  to: string;
  label: string;
  hint: string;
  Icon: typeof MapIcon;
  image?: string;
  roles: string[];
  accent?: "sos";
}

const ALL_ROLES = ["super_admin", "owner", "company_admin", "supervisor", "guard", "client", "pemantau"];

/** Izin yang membuka tiap kartu menu di Beranda (salah satu cukup). */
const MENU_PERMISSIONS: Record<string, string[]> = {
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

export default function AndroidBerandaPage() {
  const navigate = useNavigate();
  const { user, sites, selectedCompanyId, selectedSiteId, can } = useAuth();
  const approval = useApprovalSummary();
  const { t } = useBahasa();

  const overviewQuery = useQuery({
    queryKey: ["android-beranda-overview", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<OverviewResponse>(`/api/dashboard/overview?${params.toString()}`);
    },
    refetchInterval: 30_000,
  });

  const attendanceQuery = useQuery({
    queryKey: ["android-beranda-attendance", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<AttendanceResponse>(`/api/attendance?${params.toString()}`);
    },
  });

  const myAttendance = useMemo(
    () => findMyAttendance(attendanceQuery.data?.logs, user?.id),
    [attendanceQuery.data, user?.id],
  );
  const todayLog = myAttendance.log ?? null;

  const canCheckIn = !myAttendance.hasActiveSession && !myAttendance.hasCheckedOutToday;
  const canCheckOut = myAttendance.hasActiveSession;

  const firstName = user?.full_name?.trim().split(/\s+/)[0] || t("beranda.petugas");
  const role = user?.role ?? "guard";

  const menus: BerandaMenuItem[] = [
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
  ].filter((item) => {
    // Izin yang sama dengan penjaga rute di App.tsx, sehingga menu yang
    // tampil selalu bisa dibuka (tidak dialihkan kembali ke Peta).
    const key = item.to.split("?")[0];
    if (menuTersembunyi(role, key)) return false;
    const required = MENU_PERMISSIONS[key];
    if (!required) return item.roles.includes(role);
    return required.some((permission) => can(permission));
  });
  const canPatrol = ["patrols.self", "patrols.view_all", "patrols.manage"].some((p) => can(p));
  const myRounds = useMyPatrolRounds().data?.rounds ?? [];
  const roundNow = currentRound(myRounds);
  const roundNext = nextRound(myRounds);
  const patrolHint = roundNow
    ? t("beranda.rondeSekarang", { ronde: roundTitle(roundNow), jam: hhmm(roundNow.windowEnd) })
    : roundNext
      ? t("beranda.rondeBerikut", { ronde: roundTitle(roundNext), jam: hhmm(roundNext.plannedStart) })
      : t("beranda.scanCheckpoint");

  const online = overviewQuery.data
    ? `${overviewQuery.data.kpis.onlineGuards}/${overviewQuery.data.kpis.guardCount}`
    : "–/–";
  const compliance = overviewQuery.data
    ? `${overviewQuery.data.kpis.patrolCompliancePct}%`
    : "–";

  return (
    <div className="lp-beranda">
      <header className="lp-beranda-head">
        <div>
          <p className="lp-beranda-eyebrow">{t("tab.beranda")}</p>
          <h1 className="lp-beranda-title">{t("beranda.halo", { nama: firstName })}</h1>
          <p className="lp-beranda-sub">{t("beranda.sub")}</p>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); navigate("/dashboard/cs"); }}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "40px",
              height: "40px",
              borderRadius: "50%",
              border: "1px solid #e0e0e0",
              background: "#f9f9f9",
              cursor: "pointer",
              color: "#666",
            }}
            aria-label={t("beranda.cs")}
            title={t("beranda.cs")}
          >
            <img className="lp-beranda-cs-img" src="/gambar/ICONMENU/menu_cs.png" alt="" />
          </button>
          {/* Foto ditekan → langsung ke halaman Profil. */}
          <button
            type="button"
            className="lp-beranda-avatar-tombol"
            onClick={(e) => { e.stopPropagation(); navigate("/dashboard/profile"); }}
            aria-label={t("beranda.bukaProfil")}
            title={t("beranda.bukaProfil")}
          >
            <FotoPengguna
              className="lp-beranda-avatar"
              nama={user?.full_name || firstName}
              foto={user?.profile_photo_url}
              inisial={firstName.slice(0, 1).toUpperCase()}
            />
          </button>
        </div>
      </header>

      <section className="lp-beranda-notice" aria-label={t("beranda.pengumuman")}>
        <span className="lp-beranda-notice-icon" aria-hidden="true">
          <img className="lp-ikon-gambar" src="/gambar/ICONMENU/menu_apel_sore.png" alt="" />
        </span>
        <div>
          <strong>{t("beranda.apelSore")}</strong>
          <p>{t("beranda.onlineKepatuhan", { online, kepatuhan: compliance })}</p>
        </div>
      </section>

      <section className="lp-beranda-sos-row" aria-label={t("beranda.aksiDarurat")}>
        <button
          type="button"
          className="lp-beranda-sos"
          onClick={() => navigate("/dashboard/monitoring")}
        >
          <span className="lp-beranda-sos-icon" aria-hidden="true">
            <img className="lp-ikon-gambar" src="/gambar/ICONMENU/menu_sos.png" alt="" />
          </span>
          <span>
            <strong>SOS</strong>
            <small>{t("beranda.bukaPetaDarurat")}</small>
          </span>
          <ArrowRight aria-hidden="true" />
        </button>
        <button
          type="button"
          className="lp-beranda-map"
          onClick={() => navigate("/dashboard")}
        >
          <MapIcon aria-hidden="true" />
          <span>{t("tab.peta")}</span>
        </button>
      </section>

      <section className="lp-beranda-attendance" aria-label={t("beranda.absensiLabel")}>
        <div className="lp-beranda-attendance-head">
          <div>
            <p className="lp-beranda-eyebrow">{t("beranda.absensi")}</p>
            <h2>{t("beranda.masukKeluar")}</h2>
          </div>
          <button type="button" onClick={() => navigate("/dashboard/attendance")}>
            {t("beranda.riwayat")} <ArrowRight aria-hidden="true" />
          </button>
        </div>
        <div className="lp-beranda-attendance-grid">
          <button
            type="button"
            className="lp-beranda-attendance-btn is-in"
            disabled={!canCheckIn}
            onClick={() => navigate("/dashboard/attendance?absen=in")}
          >
            <img className="lp-ikon-absen" src="/gambar/ICONMENU/menu_absen_masuk.png" alt="" aria-hidden="true" />
            <span>
              <strong>{t("beranda.absenMasuk")}</strong>
              <small>{canCheckIn ? t("beranda.siapAbsen") : t("beranda.sudahMasuk")}</small>
            </span>
            {canCheckIn ? <CheckCircle2 aria-hidden="true" /> : null}
          </button>
          <button
            type="button"
            className="lp-beranda-attendance-btn is-out"
            disabled={!canCheckOut}
            onClick={() => navigate("/dashboard/attendance?absen=out")}
          >
            <img className="lp-ikon-absen" src="/gambar/ICONMENU/menu_absen_pulang.png" alt="" aria-hidden="true" />
            <span>
              <strong>{t("beranda.absenKeluar")}</strong>
              <small>{canCheckOut ? t("beranda.siapPulang") : t("beranda.belumMasuk")}</small>
            </span>
            {canCheckOut ? <CheckCircle2 aria-hidden="true" /> : null}
          </button>
        </div>
        <p className="lp-beranda-attendance-note">
          {attendanceQuery.isLoading
            ? t("beranda.memeriksaAbsen")
            : todayLog?.check_out_at
              ? t("beranda.absenLengkap")
              : todayLog
                ? t("beranda.sudahMasukIngat")
                : t("beranda.belumAbsen")}
        </p>
      </section>

      <section className="lp-beranda-section" aria-label={t("beranda.menuAplikasi")}>
        <h2 className="lp-beranda-section-title">{t("beranda.menuAplikasi")}</h2>
        <div className="lp-beranda-grid">
          {canPatrol ? (
          <Link to="/dashboard/patrols" className={`lp-beranda-card lp-beranda-card--wide ${roundNow ? "is-round-due" : ""}`}>
            <span className="lp-beranda-card-icon" aria-hidden="true">
              <img src="/gambar/ICONMENU/menu_laporan_patroli.png" alt="" />
            </span>
            <span className="lp-beranda-card-copy">
              <strong>{t("beranda.buatLaporanPatroli")}</strong>
              <small>{patrolHint}</small>
            </span>
            <ArrowRight aria-hidden="true" />
          </Link>
          ) : null}
          {menus.map((item) => {
            const Icon = item.Icon;
            const pending = item.to === "/dashboard/approval" ? approval.summary.total : 0;
            return (
              <Link key={item.to} to={item.to} className="lp-beranda-card">
                <span className="lp-beranda-card-icon" aria-hidden="true">
                  {item.image ? <img src={item.image} alt="" /> : <Icon />}
                </span>
                <span className="lp-beranda-card-copy">
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
                {pending > 0 ? (
                  <span className="lp-beranda-badge" aria-label={t("beranda.menunggu", { jumlah: pending })}>
                    {pending}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
