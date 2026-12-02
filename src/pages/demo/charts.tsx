import React from "react";

import AttendanceIncidentDistribution from "@/components/dashboard/attendance-incident-distribution";
import DistributionDonut, {
  type DistributionItem,
} from "@/components/dashboard/distribution-donut";
import CChart19 from "@/components/demo/c-chart-19";

/*
 * Demo chart yang sudah ada dipindah ke sini agar halaman demo.tsx bisa
 * menambahkan uji visual AnimatedGradient tanpa menghilangkan fungsi lama.
 * Buka http://localhost:3001/demo untuk melihat seluruh demo.
 */

/* Setiap contoh cukup satu item — tidak perlu banyak data statis. */
const attendanceItems: DistributionItem[] = [
  { key: "hadir", label: "Hadir", value: 980, color: "hsl(var(--chart-hadir))" },
];

const incidentStatusItems: DistributionItem[] = [
  { key: "dilaporkan", label: "Dilaporkan", value: 12, color: "hsl(var(--chart-dilaporkan))" },
];

const incidentSeverityItems: DistributionItem[] = [
  { key: "low", label: "Rendah", value: 21, color: "hsl(var(--chart-severity-low))" },
];

const emptyItems: DistributionItem[] = attendanceItems.map((item) => ({
  ...item,
  value: 0,
}));

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
      {children}
    </h2>
  );
}

export default function DemoChartsPage() {
  const [lastClick, setLastClick] = React.useState<string | null>(null);

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Demo c-chart-19 / DistributionDonut
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Halaman uji visual — klik irisan/legend untuk menguji{" "}
          <code className="font-mono">onSliceClick</code>. Klik terakhir:{" "}
          <span className="font-mono text-emerald-600 dark:text-emerald-400">
            {lastClick ?? "-"}
          </span>
        </p>
      </header>

      <section className="space-y-3">
        <SectionTitle>1. Dua chart berdampingan (uji bentrok ID SVG)</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-2">
          <DistributionDonut
            title="Distribusi Status Absensi"
            description="Contoh data statis — 1 status"
            items={attendanceItems}
            totalLabel="Total Catatan"
            onSliceClick={setLastClick}
          />
          <DistributionDonut
            title="Distribusi Insiden per Status"
            description="Contoh data statis — 1 status"
            items={incidentStatusItems}
            totalLabel="Total Insiden"
            onSliceClick={setLastClick}
          />
        </div>
      </section>

      <section className="space-y-3">
        <SectionTitle>2. Satu irisan (keparahan) + state loading</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-2">
          <DistributionDonut
            title="Distribusi Insiden per Keparahan"
            items={incidentSeverityItems}
            totalLabel="Total Insiden"
            onSliceClick={setLastClick}
          />
          <DistributionDonut
            title="State Loading"
            items={[]}
            totalLabel="Total Catatan"
            isLoading
          />
        </div>
      </section>

      <section className="space-y-3">
        <SectionTitle>3. State kosong (total 0)</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-2">
          <DistributionDonut
            title="Distribusi Status Absensi"
            description="Periode tanpa kejadian"
            items={emptyItems}
            totalLabel="Total Catatan"
          />
        </div>
      </section>

      <section className="space-y-3">
        <SectionTitle>4. Section penuh (sumber data API)</SectionTitle>
        <AttendanceIncidentDistribution />
      </section>

      <section className="space-y-3">
        <SectionTitle>5. Referensi asli LAMPIRAN A (c-chart-19)</SectionTitle>
        <div className="flex justify-center">
          <CChart19 />
        </div>
      </section>
    </div>
  );
}
