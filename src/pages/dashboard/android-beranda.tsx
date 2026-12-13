import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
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
import { findMyAttendance } from "@/lib/format";
import { useApprovalSummary } from "@/lib/use-approval-summary";
import { currentRound, hhmm, nextRound, roundTitle, useMyPatrolRounds } from "@/lib/patrol-rounds";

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

const ALL_ROLES = ["super_admin", "owner", "company_admin", "supervisor", "guard", "client"];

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

  const firstName = user?.full_name?.trim().split(/\s+/)[0] || "Petugas";
  const role = user?.role ?? "guard";

  const menus: BerandaMenuItem[] = [
    {
      to: "/dashboard/approval",
      label: "Approval",
      hint: "Persetujuan pengajuan",
      Icon: UserCheck,
      roles: ["super_admin", "owner", "company_admin", "supervisor"],
    },
    {
      to: "/dashboard/chat",
      label: "Chat Interaktif",
      hint: "Komunikasi & atensi regu",
      Icon: MessageSquare,
      image: "/gambar/ICONMENU/ikon_chat.png",
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/incidents",
      label: "Laporan Insiden",
      hint: "Catat kejadian",
      Icon: ClipboardList,
      image: "/gambar/ICONMENU/ikon_laporan_insiden.png",
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/shifts",
      label: "Jadwal Shift",
      hint: "Roster & jadwal",
      Icon: CalendarClock,
      image: "/gambar/ICONMENU/ikon_jadwal_shift.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "client"],
    },
    {
      to: "/dashboard/payroll",
      label: "Payroll",
      hint: "Penggajian",
      Icon: Wallet,
      image: "/gambar/ICONMENU/ikon_payroll.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
    },
    {
      to: "/dashboard/kasbon",
      label: "Kasbon",
      hint: "Pinjaman karyawan",
      Icon: HandCoins,
      image: "/gambar/ICONMENU/ikon_payroll.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor", "guard"],
    },
    {
      to: "/dashboard/reports",
      label: "Laporan",
      hint: "Rekap & ekspor",
      Icon: FileText,
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/summary",
      label: "Statistik",
      hint: "Ringkasan operasional",
      Icon: LayoutDashboard,
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/team",
      label: "Aktivitas Tim",
      hint: "Peta personel",
      Icon: Users,
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/personel",
      label: "Personel Terdaftar",
      hint: "Daftar anggota PT",
      Icon: Users,
      roles: ALL_ROLES,
    },
    {
      to: "/dashboard/patrol-control",
      label: "Kendali Patroli",
      hint: "Ronde & kepatuhan",
      Icon: Footprints,
      roles: ["super_admin", "owner", "company_admin", "supervisor"],
    },
    {
      to: "/dashboard/patrols?barcode=1",
      label: "Buat Barcode",
      hint: "QR checkpoint patroli",
      Icon: QrCode,
      roles: ["super_admin", "owner", "company_admin"],
    },
    {
      to: "/dashboard/settings",
      label: "Pengaturan",
      hint: "Preferensi akun",
      Icon: Settings,
      image: "/gambar/ICONMENU/ikon_pengaturan.png",
      roles: ["super_admin", "owner", "company_admin", "supervisor"],
    },
  ].filter((item) => {
    // Izin yang sama dengan penjaga rute di App.tsx, sehingga menu yang
    // tampil selalu bisa dibuka (tidak dialihkan kembali ke Peta).
    const key = item.to.split("?")[0];
    const required = MENU_PERMISSIONS[key];
    if (!required) return item.roles.includes(role);
    return required.some((permission) => can(permission));
  });
  const canPatrol = ["patrols.self", "patrols.view_all", "patrols.manage"].some((p) => can(p));
  const myRounds = useMyPatrolRounds().data?.rounds ?? [];
  const roundNow = currentRound(myRounds);
  const roundNext = nextRound(myRounds);
  const patrolHint = roundNow
    ? `${roundTitle(roundNow)} sekarang · selesai sebelum ${hhmm(roundNow.windowEnd)}`
    : roundNext
      ? `${roundTitle(roundNext)} pukul ${hhmm(roundNext.plannedStart)}`
      : "Scan checkpoint dan kirim laporan";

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
          <p className="lp-beranda-eyebrow">Beranda</p>
          <h1 className="lp-beranda-title">Halo, {firstName}</h1>
          <p className="lp-beranda-sub">Semua menu operasional ada di sini.</p>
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
            aria-label="Customer Service"
            title="Customer Service"
          >
            <Headset size={20} />
          </button>
          <span className="lp-beranda-avatar" aria-hidden="true">
            {firstName.slice(0, 1).toUpperCase()}
          </span>
        </div>
      </header>

      <section className="lp-beranda-notice" aria-label="Pengumuman">
        <span className="lp-beranda-notice-icon" aria-hidden="true">
          <Bell />
        </span>
        <div>
          <strong>Apel Sore · 16.00 WIB</strong>
          <p>Online {online} · Kepatuhan patroli {compliance}</p>
        </div>
      </section>

      <section className="lp-beranda-sos-row" aria-label="Aksi darurat dan peta">
        <button
          type="button"
          className="lp-beranda-sos"
          onClick={() => navigate("/dashboard/monitoring")}
        >
          <span className="lp-beranda-sos-icon" aria-hidden="true">
            <Siren />
          </span>
          <span>
            <strong>SOS</strong>
            <small>Buka peta darurat</small>
          </span>
          <ArrowRight aria-hidden="true" />
        </button>
        <button
          type="button"
          className="lp-beranda-map"
          onClick={() => navigate("/dashboard")}
        >
          <MapIcon aria-hidden="true" />
          <span>Peta</span>
        </button>
      </section>

      <section className="lp-beranda-attendance" aria-label="Absensi masuk dan keluar">
        <div className="lp-beranda-attendance-head">
          <div>
            <p className="lp-beranda-eyebrow">Absensi</p>
            <h2>Masuk / Keluar</h2>
          </div>
          <button type="button" onClick={() => navigate("/dashboard/attendance")}>
            Riwayat <ArrowRight aria-hidden="true" />
          </button>
        </div>
        <div className="lp-beranda-attendance-grid">
          <button
            type="button"
            className="lp-beranda-attendance-btn is-in"
            disabled={!canCheckIn}
            onClick={() => navigate("/dashboard/attendance?absen=in")}
          >
            <LogIn aria-hidden="true" />
            <span>
              <strong>Absen Masuk</strong>
              <small>{canCheckIn ? "Siap absen" : "Sudah absen masuk"}</small>
            </span>
            {canCheckIn ? <CheckCircle2 aria-hidden="true" /> : null}
          </button>
          <button
            type="button"
            className="lp-beranda-attendance-btn is-out"
            disabled={!canCheckOut}
            onClick={() => navigate("/dashboard/attendance?absen=out")}
          >
            <LogOut aria-hidden="true" />
            <span>
              <strong>Absen Keluar</strong>
              <small>{canCheckOut ? "Siap absen pulang" : "Belum absen masuk"}</small>
            </span>
            {canCheckOut ? <CheckCircle2 aria-hidden="true" /> : null}
          </button>
        </div>
        <p className="lp-beranda-attendance-note">
          {attendanceQuery.isLoading
            ? "Memeriksa status absensi…"
            : todayLog?.check_out_at
              ? "Absensi hari ini sudah lengkap. Terima kasih."
              : todayLog
                ? "Anda sudah absen masuk. Jangan lupa absen keluar saat shift selesai."
                : "Belum ada absensi hari ini. Mulai dengan Absen Masuk."}
        </p>
      </section>

      <section className="lp-beranda-section" aria-label="Menu aplikasi">
        <h2 className="lp-beranda-section-title">Menu Aplikasi</h2>
        <div className="lp-beranda-grid">
          {canPatrol ? (
          <Link to="/dashboard/patrols" className={`lp-beranda-card lp-beranda-card--wide ${roundNow ? "is-round-due" : ""}`}>
            <span className="lp-beranda-card-icon" aria-hidden="true">
              <QrCode />
            </span>
            <span className="lp-beranda-card-copy">
              <strong>Buat Laporan Patroli</strong>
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
                  <span className="lp-beranda-badge" aria-label={`${pending} menunggu`}>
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
