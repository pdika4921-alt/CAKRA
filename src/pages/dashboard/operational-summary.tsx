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
import { Siren, Users, Wallet } from "lucide-react";
import { AndroidCompactCard } from "@/components/dashboard/android-compact";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { formatRupiah } from "@/lib/format";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { AndroidTopBar } from "@/components/dashboard/android-topbar";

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
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.max(0, Math.min(100, value));
  return (
    <div className="lp-dashboard-ring" aria-label={`Kepatuhan patroli ${progress}%`}>
      <svg viewBox="0 0 84 84" aria-hidden="true">
        <circle className="lp-dashboard-ring-track" cx="42" cy="42" r={radius} />
        <circle className="lp-dashboard-ring-value" cx="42" cy="42" r={radius} strokeDasharray={circumference} strokeDashoffset={circumference * (1 - progress / 100)} />
      </svg>
      <strong>{progress}%</strong>
    </div>
  );
}

export default function OperationalSummaryPage() {
  const { selectedCompanyId, selectedSiteId } = useAuth();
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
  if (error || !data) return <Card><CardContent className="p-4 text-sm text-[var(--lp-alert-ink)]">Gagal memuat rangkuman operasional.</CardContent></Card>;

  const { kpis, weeklyTrend } = data;
  const online = `${kpis.onlineGuards}/${kpis.guardCount}`;
  const selected = weeklyTrend[weeklyTrend.length - 1];
  const safeTrend = weeklyTrend.length ? weeklyTrend : [
    { day: "Sen", kepatuhan: 0, kehadiran: 0 }, { day: "Sel", kepatuhan: 0, kehadiran: 0 }, { day: "Rab", kepatuhan: 0, kehadiran: 0 },
    { day: "Kam", kepatuhan: 0, kehadiran: 0 }, { day: "Jum", kepatuhan: 0, kehadiran: 0 }, { day: "Sab", kepatuhan: 0, kehadiran: 0 }, { day: "Min", kepatuhan: 0, kehadiran: 0 },
  ];

  if (!IS_ANDROID_BUILD) return <div className="space-y-4 pb-28"><h1 className="font-display text-lg font-bold text-[var(--lp-ink)]">Dashboard Operasional Pengamanan</h1><p className="text-sm text-[var(--lp-ink-soft)]">Statistik kepatuhan patroli, kehadiran, insiden, dan saldo kasbon aktif.</p><div className="grid grid-cols-2 gap-3"><Card><CardHeader><CardDescription>Petugas Online</CardDescription><CardTitle>{online}</CardTitle></CardHeader></Card><Card><CardHeader><CardDescription>Kepatuhan Patroli</CardDescription><CardTitle>{kpis.patrolCompliancePct}%</CardTitle></CardHeader></Card></div></div>;

  return (
    <>
    <AndroidTopBar title="Statistik Operasional" subtitle="Ringkasan patroli, kehadiran, insiden & kasbon" />
    <div className="lp-operational-dashboard lp-operational-dashboard--topbar pb-28">
      <section className="lp-dashboard-hero-kpi">
        <ProgressRing value={kpis.patrolCompliancePct} />
        <div className="lp-dashboard-hero-copy"><small>Kepatuhan Patroli</small><strong>{kpis.patrolCompliancePct >= 100 ? "Semua tepat waktu" : "Perlu perhatian"}</strong><span>{kpis.patrolTotal} checkpoint tercatat</span></div>
      </section>

      <div className="lp-dashboard-kpi-grid">
        <section className="lp-dashboard-kpi-card"><div className="lp-kpi-icon"><Users /></div><div><small>Petugas Online</small><strong>{online}</strong><span className="lp-kpi-status lp-kpi-status--green">● Aktif shift</span></div></section>
        <section className="lp-dashboard-kpi-card"><div className="lp-kpi-icon lp-kpi-icon--red"><Siren /></div><div><small>Insiden &amp; SOS</small><strong>{kpis.openIncidents} / {kpis.activeSos}</strong><span className={`lp-kpi-status ${kpis.openIncidents || kpis.activeSos ? "lp-kpi-status--red" : "lp-kpi-status--green"}`}>● {kpis.openIncidents || kpis.activeSos ? "Perlu perhatian" : "Situasi aman"}</span></div></section>
      </div>

      <section className="lp-dashboard-kasbon-card"><div className="lp-kpi-icon"><Wallet /></div><div><small>Kasbon Berjalan</small><strong>{formatRupiah(kpis.kasbonTotal)}</strong></div><span>Batas 40% gaji pokok</span></section>

      <section className="lp-dashboard-post-card"><div><strong>Pos Utama · Shift Malam</strong><span>{kpis.onlineGuards} petugas aktif · Gerbang Timur</span></div><div className="lp-dashboard-countdown"><small>Checkpoint berikutnya</small><strong>00:24:18</strong></div></section>

      <section className="lp-dashboard-chart-card" aria-label="Grafik tren kepatuhan dan kehadiran tujuh hari">
        <div className="lp-dashboard-chart-heading"><div><h2>Tren Kepatuhan &amp; Kehadiran (7 Hari)</h2><p>Persentase pemindaian tepat waktu dan absensi valid</p></div></div>
        <div className="lp-dashboard-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={safeTrend} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}><CartesianGrid stroke="#F3E4E4" strokeOpacity={0.8} vertical={false} /><XAxis dataKey="day" stroke="#7A6262" fontSize={10} tickLine={false} axisLine={false} /><YAxis domain={[0, 100]} stroke="#7A6262" fontSize={10} tickLine={false} axisLine={false} /><Tooltip cursor={{ stroke: "#EFDCDC", strokeWidth: 1 }} wrapperStyle={{ pointerEvents: "none", outline: "none" }} contentStyle={{ border: "1px solid #EFDCDC", borderRadius: 10, background: "#fff", fontSize: 11, boxShadow: "0 4px 14px rgba(20,35,75,.1)" }} /><Area type="monotone" dataKey="kepatuhan" name="Kepatuhan" stroke="#8E1C1C" fill="#8E1C1C" fillOpacity={0.1} strokeWidth={2} dot={{ r: 3, fill: "#8E1C1C", stroke: "#fff", strokeWidth: 1 }} activeDot={{ r: 4 }} /><Area type="monotone" dataKey="kehadiran" name="Kehadiran" stroke="#D97706" fill="none" strokeWidth={2} dot={{ r: 3, fill: "#D97706", stroke: "#fff", strokeWidth: 1 }} activeDot={{ r: 4 }} /></AreaChart></ResponsiveContainer></div>
        <div className="lp-dashboard-legend"><span><i className="lp-legend-dot lp-legend-dot--orange" /> Kehadiran ({selected ? `${selected.day} ${selected.kehadiran}%` : "—"})</span><span><i className="lp-legend-dot lp-legend-dot--blue" /> Kepatuhan ({selected ? `${selected.day} ${selected.kepatuhan}%` : "—"})</span></div>
      </section>

      {data.incidentsByCategory.length > 0 && <AndroidCompactCard title="Insiden per Kategori" description="Jumlah insiden terbuka."><div className="space-y-1.5">{data.incidentsByCategory.map((item) => <div key={item.category} className="flex items-center justify-between text-xs"><span className="truncate text-[var(--lp-ink-soft)]">{item.category}</span><span className="font-mono font-semibold tabular-nums">{item.count}</span></div>)}</div></AndroidCompactCard>}
      <div className="lp-dashboard-brand">Cakra Guard™</div><div className="lp-dashboard-waves" aria-hidden="true"><i /><i /><i /></div>
    </div>
    </>
  );
}
