import { FITUR_KASBON } from "@/lib/fitur";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { SaringPtSite, useSaringPtSite } from "@/components/saring-pt-site";
import { useAuth } from "@/lib/auth-context";
import { formatRupiah } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";
import { useBahasa } from "@/lib/bahasa";
import "@/statistik-operasional.css";

interface OverviewResponse {
  kpis: {
    guardCount: number;
    onlineGuards: number;
    patrolCompliancePct: number;
    patrolTotal: number;
    openIncidents: number;
    activeSos: number;
    kasbonTotal: number;
  };
  incidentsByCategory: Array<{ category: string; count: number }>;
  weeklyTrend: Array<{ day: string; kepatuhan: number; kehadiran: number }>;
}

function ProgressRing({ value }: { value: number }) {
  const { t } = useBahasa();
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.max(0, Math.min(100, value));
  return (
    <div className="lp-so-ring" aria-label={t("dasbor.kepatuhanPatroliPersen", { pct: progress })}>
      <svg viewBox="0 0 84 84" aria-hidden="true">
        <circle className="lp-so-ring-track" cx="42" cy="42" r={radius} />
        <circle className="lp-so-ring-value" cx="42" cy="42" r={radius} strokeDasharray={circumference} strokeDashoffset={circumference * (1 - progress / 100)} />
      </svg>
      <strong>{progress}%</strong>
    </div>
  );
}

export default function OperationalSummaryPage() {
  const { t } = useBahasa();
  // Saringan PT & site halaman ini (Super Admin: PT+site, Supervisor: site).
  const saring = useSaringPtSite();
  // "semua" = Semua PT (server hanya menghormatinya untuk akun lintas PT).
  const selectedCompanyId = saring.ptParam;
  const selectedSiteId = saring.site;
  const saringan = <SaringPtSite saring={saring} label={t("umum.saringPtSite")} />;
  const { data, isLoading, error } = useQuery({
    queryKey: ["overview", selectedCompanyId, selectedSiteId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCompanyId) params.set("companyId", String(selectedCompanyId));
      if (selectedSiteId) params.set("siteId", String(selectedSiteId));
      return apiFetch<OverviewResponse>(`/api/dashboard/overview?${params.toString()}`);
    },
  });

  if (isLoading) return <div className="grid grid-cols-2 gap-3 pb-28">{[0, 1, 2, 3].map((i) => <div key={i} className="h-28 rounded-[22px] border border-slate-200/80 bg-white" />)}</div>;
  if (error || !data) return <Card><CardContent className="p-4 text-sm text-[var(--lp-alert-ink)]">{t("dasbor.gagalMemuatRangkuman")}</CardContent></Card>;

  const { kpis, weeklyTrend } = data;
  const online = `${kpis.onlineGuards}/${kpis.guardCount}`;
  const perluPerhatian = Boolean(kpis.openIncidents || kpis.activeSos);
  const selected = weeklyTrend[weeklyTrend.length - 1];
  const safeTrend = weeklyTrend.length ? weeklyTrend : [
    { day: t("dasbor.hariSen"), kepatuhan: 0, kehadiran: 0 }, { day: t("dasbor.hariSel"), kepatuhan: 0, kehadiran: 0 }, { day: t("dasbor.hariRab"), kepatuhan: 0, kehadiran: 0 },
    { day: t("dasbor.hariKam"), kepatuhan: 0, kehadiran: 0 }, { day: t("dasbor.hariJum"), kepatuhan: 0, kehadiran: 0 }, { day: t("dasbor.hariSab"), kepatuhan: 0, kehadiran: 0 }, { day: t("dasbor.hariMin"), kepatuhan: 0, kehadiran: 0 },
  ];

  if (!IS_ANDROID_BUILD) return <div className="space-y-4 pb-28"><h1 className="font-display text-lg font-bold text-[var(--lp-ink)]">{t("dasbor.judulOperasional")}</h1><p className="text-sm text-[var(--lp-ink-soft)]">{t("dasbor.subOperasional")}</p>{saringan}<div className="grid grid-cols-2 gap-3"><Card><CardHeader><CardDescription>{t("dasbor.petugasOnline")}</CardDescription><CardTitle>{online}</CardTitle></CardHeader></Card><Card><CardHeader><CardDescription>{t("dasbor.kepatuhanPatroli")}</CardDescription><CardTitle>{kpis.patrolCompliancePct}%</CardTitle></CardHeader></Card></div></div>;

  return (
    <>
    <AndroidTopBar title={t("dasbor.statistikOperasional")} subtitle={t("dasbor.subStatistik")} />
    <div className="lp-operational-dashboard lp-operational-dashboard--topbar lp-so pb-28">
      {saringan}
      <section className="lp-so-card lp-so-hero">
        <ProgressRing value={kpis.patrolCompliancePct} />
        <div className="lp-so-hero-copy">
          <small>{t("dasbor.kepatuhanPatroli")}</small>
          <strong>{kpis.patrolCompliancePct >= 100 ? t("dasbor.semuaTepatWaktu") : t("dasbor.perluPerhatian")}</strong>
          <span>{t("dasbor.checkpointTercatat", { jumlah: kpis.patrolTotal })}</span>
        </div>
      </section>

      <div className="lp-so-grid">
        <section className="lp-so-card lp-so-stat">
          <small>{t("dasbor.petugasOnline")}</small>
          <strong>{online}</strong>
          <span className="lp-so-status is-ok">{t("dasbor.aktifShift")}</span>
        </section>
        <section className="lp-so-card lp-so-stat">
          <small>{t("dasbor.insidenSos")}</small>
          <strong>{kpis.openIncidents} / {kpis.activeSos}</strong>
          <span className={`lp-so-status ${perluPerhatian ? "is-alert" : "is-ok"}`}>
            {perluPerhatian ? t("dasbor.perluPerhatian") : t("dasbor.situasiAman")}
          </span>
        </section>
      </div>

      {FITUR_KASBON ? (
        <section className="lp-so-card lp-so-stat">
          <small>{t("dasbor.kasbonBerjalan")}</small>
          <strong>{formatRupiah(kpis.kasbonTotal)}</strong>
          <span className="lp-so-status">{t("dasbor.batasKasbon")}</span>
        </section>
      ) : null}

      <section className="lp-so-card lp-so-chart-card" aria-label={t("dasbor.grafikTrenAria")}>
        <header className="lp-so-card-head">
          <h2>{t("dasbor.trenJudul")}</h2>
          <p>{t("dasbor.trenSub")}</p>
        </header>
        <div className="lp-so-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={safeTrend} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}><CartesianGrid stroke="#F3E4E4" strokeOpacity={0.8} vertical={false} /><XAxis dataKey="day" stroke="#7A6262" fontSize={10} tickLine={false} axisLine={false} /><YAxis domain={[0, 100]} stroke="#7A6262" fontSize={10} tickLine={false} axisLine={false} /><Tooltip cursor={{ stroke: "#EFDCDC", strokeWidth: 1 }} wrapperStyle={{ pointerEvents: "none", outline: "none" }} contentStyle={{ border: "1px solid #EFDCDC", borderRadius: 10, background: "#fff", fontSize: 11, boxShadow: "0 4px 14px rgba(61,9,9,.08)" }} /><Area type="monotone" dataKey="kepatuhan" name={t("dasbor.kepatuhan")} stroke="#8E1C1C" fill="#8E1C1C" fillOpacity={0.08} strokeWidth={2} dot={false} activeDot={{ r: 4 }} /><Area type="monotone" dataKey="kehadiran" name={t("dasbor.kehadiran")} stroke="#C27A12" fill="none" strokeWidth={2} dot={false} activeDot={{ r: 4 }} /></AreaChart></ResponsiveContainer></div>
        <div className="lp-so-legend">
          <span><i className="is-kepatuhan" /> {t("dasbor.kepatuhan")} <b>{selected ? `${selected.kepatuhan}%` : "—"}</b></span>
          <span><i className="is-kehadiran" /> {t("dasbor.kehadiran")} <b>{selected ? `${selected.kehadiran}%` : "—"}</b></span>
        </div>
      </section>

      {data.incidentsByCategory.length > 0 ? (
        <section className="lp-so-card">
          <header className="lp-so-card-head">
            <h2>{t("dasbor.insidenPerKategori")}</h2>
            <p>{t("dasbor.jumlahInsidenTerbuka")}</p>
          </header>
          <ul className="lp-so-list">
            {data.incidentsByCategory.map((item) => (
              <li key={item.category}>
                <span>{item.category}</span>
                <b>{item.count}</b>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
    </>
  );
}
