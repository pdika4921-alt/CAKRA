import React from "react";
import { Cell, Pie, PieChart, Tooltip, ResponsiveContainer } from "recharts";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  type ChartConfig,
} from "@/components/ui/chart";

/*
 * ============================================================================
 * LAMPIRAN A — c-chart-19.tsx  (REKONSTRUKSI, disimpan sebagai referensi asli)
 * ============================================================================
 * Kode asli lampiran tidak tertempel dalam brief (placeholder), sehingga file
 * ini direkonstruksi dari analisis yang dijelaskan: donut dengan gradient per
 * irisan, drop shadow 3D, cornerRadius 8, paddingAngle 4, dan label total di
 * tengah. File ini TIDAK dipakai di halaman mana pun — hanya sebagai pembanding.
 *
 * Sengaja MEMPERTAHANKAN kelemahan versi asli agar kontras dengan versi
 * generik (distribution-donut.tsx) yang memperbaikinya:
 *   1. ID SVG statis ("chart19-3d", "chart19-gradient-1"…) — bentrok bila dua
 *      instance chart berada di satu halaman.
 *   2. Persis 5 slice dengan gradient manual; absensi butuh 6 status.
 *   3. Label total hardcoded "Total Visits", memakai toLocaleString().
 *   4. Tidak ada props, tidak ada state loading/kosong, tanpa onSliceClick.
 *
 * Perbaikan atas keempat poin di atas ada di:
 *   src/components/dashboard/distribution-donut.tsx
 * ============================================================================
 */

type TrafficSource = {
  name: string;
  value: number;
  fill: string;
};

/* Satu contoh cukup satu entri (sesuai permintaan data contoh minimal). */
const chartData: TrafficSource[] = [
  { name: "Direct", value: 4230, fill: "hsl(var(--chart-hadir))" },
];

const chartConfig = {
  Direct: { label: "Direct", color: "hsl(var(--chart-hadir))" },
} satisfies ChartConfig;

const totalVisits = chartData.reduce((sum, entry) => sum + entry.value, 0);

export default function CChart19() {
  return (
    <Card className="max-w-xs">
      <CardHeader>
        <CardTitle>Traffic Sources</CardTitle>
        <CardDescription>January – June 2026</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="relative">
          <ChartContainer config={chartConfig} className="aspect-square max-h-[280px]">
          {/* ResponsiveContainer wajib agar PieChart menggambar (lihat distribution-donut). */}
          <ResponsiveContainer width="100%" height="100%">
          <PieChart accessibilityLayer>
            {/*
              Kelemahan referensi: filter & gradient memakai ID statis.
              Dua chart di halaman yang sama akan saling menimpa ID ini.
            */}
            <defs>
              <filter id="chart19-3d" x="-20%" y="-20%" width="140%" height="140%">
                <feDropShadow
                  dx="0"
                  dy="3"
                  stdDeviation="3"
                  floodColor="#000000"
                  floodOpacity="0.35"
                />
              </filter>
              <linearGradient id="chart19-gradient-1" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--chart-hadir))" stopOpacity={1} />
                <stop offset="100%" stopColor="hsl(var(--chart-hadir))" stopOpacity={0.55} />
              </linearGradient>
              <linearGradient id="chart19-gradient-2" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--chart-terlambat))" stopOpacity={1} />
                <stop offset="100%" stopColor="hsl(var(--chart-terlambat))" stopOpacity={0.55} />
              </linearGradient>
              <linearGradient id="chart19-gradient-3" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--chart-izin))" stopOpacity={1} />
                <stop offset="100%" stopColor="hsl(var(--chart-izin))" stopOpacity={0.55} />
              </linearGradient>
              <linearGradient id="chart19-gradient-4" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--chart-sakit))" stopOpacity={1} />
                <stop offset="100%" stopColor="hsl(var(--chart-sakit))" stopOpacity={0.55} />
              </linearGradient>
              <linearGradient id="chart19-gradient-5" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--chart-alpa))" stopOpacity={1} />
                <stop offset="100%" stopColor="hsl(var(--chart-alpa))" stopOpacity={0.55} />
              </linearGradient>
            </defs>

            <Pie
              data={chartData}
              dataKey="value"
              nameKey="name"
              innerRadius="58%"
              outerRadius="88%"
              cornerRadius={8}
              paddingAngle={4}
              stroke="none"
              isAnimationActive
            >
              {chartData.map((entry, index) => (
                <Cell
                  key={entry.name}
                  fill={`url(#chart19-gradient-${index + 1})`}
                  filter="url(#chart19-3d)"
                />
              ))}
            </Pie>
            <Tooltip
              cursor={false}
              contentStyle={{
                backgroundColor: "#0f172a",
                border: "1px solid #334155",
                borderRadius: "8px",
                fontSize: "12px",
                color: "#e2e8f0",
              }}
              formatter={(value, name) => [
                new Intl.NumberFormat("id-ID").format(Number(value ?? 0)),
                String(name ?? ""),
              ]}
            />
          </PieChart>
          </ResponsiveContainer>
          </ChartContainer>

          {/* Label total di tengah donut (overlay absolut) */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Total Visits
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {totalVisits.toLocaleString("id-ID")}
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export { chartData as cChart19Data, chartConfig as cChart19Config };
