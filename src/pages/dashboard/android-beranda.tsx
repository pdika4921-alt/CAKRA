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
import { daftarMenuBeranda } from "@/lib/menu-beranda";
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

  // Kartu menu dari sumber bersama (juga dipakai Beranda web): src/lib/menu-beranda.ts.
  const menus: BerandaMenuItem[] = daftarMenuBeranda(role, can);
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
