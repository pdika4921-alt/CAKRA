import type { ReactNode } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";

/*
 * DistributionDonut — donut datar tanpa gradient, bayangan 3D, atau glow.
 * Warna irisan berasal dari token --chart-* yang memakai palet beranda/login.
 * Legend tetap bisa dipakai lewat keyboard untuk membuka daftar terfilter.
 */

export type DistributionItem = {
  /** Kunci Inggris/kode data, mis. "hadir", "diproses", "critical". */
  key: string;
  /** Label tampilan Bahasa Indonesia. */
  label: string;
  value: number;
  /** Warna token, mis. `hsl(var(--chart-hadir))`. */
  color: string;
};

export type DistributionDonutProps = {
  title: string;
  description?: string;
  items: DistributionItem[];
  totalLabel?: string;
  isLoading?: boolean;
  onSliceClick?: (key: string) => void;
  className?: string;
  footer?: ReactNode;
};

const numberFormatter = new Intl.NumberFormat("id-ID");
const percentFormatter = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 1,
});

function formatValue(value: number): string {
  return numberFormatter.format(value);
}

/*
 * Catatan Recharts v3: `payload` tidak ada pada tipe `TooltipProps` (di-omit),
 * padahal tetap dikirim saat tooltip aktif — jadi props-nya didefinisikan
 * eksplisit sesuai bentuk data yang benar-benar diterima.
 */
type DonutTooltipProps = {
  active?: boolean;
  payload?: Array<{ payload?: DistributionItem }>;
  total: number;
};

/** Tooltip Recharts yang membaca langsung objek data irisan (payload). */
function DonutTooltip({ active, payload, total }: DonutTooltipProps) {
  if (!active || !payload?.length) return null;
  const entry = payload[0]?.payload as DistributionItem | undefined;
  if (!entry) return null;

  const percent = total > 0 ? (entry.value / total) * 100 : 0;

  return (
    <div className="grid min-w-[9rem] gap-1 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] px-2.5 py-1.5 text-sm">
      <p className="font-medium text-[var(--lp-ink)]">{entry.label}</p>
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: entry.color }}
        />
        <span className="font-mono tabular-nums text-[var(--lp-navy)]">
          {formatValue(entry.value)}
          <span className="text-[var(--lp-ink-soft)]"> · </span>
          {percentFormatter.format(percent)}%
        </span>
      </div>
    </div>
  );
}

/** State loading: lingkaran skeleton seukuran donut. */
function DonutSkeleton() {
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[280px]">
      <Skeleton className="absolute inset-0 rounded-full" />
      <Skeleton className="absolute inset-[26%] rounded-full" />
    </div>
  );
}

export default function DistributionDonut({
  title,
  description,
  items,
  totalLabel = "Total",
  isLoading = false,
  onSliceClick,
  className,
  footer,
}: DistributionDonutProps) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  // Slice dengan value 0 tidak dirender sebagai irisan (Recharts mengabaikannya),
  // tetapi tetap tampil di legend agar status tanpa kejadian tetap terlihat.
  const sliceItems = items.filter((item) => item.value > 0);

  const chartConfig: ChartConfig = Object.fromEntries(
    items.map((item) => [item.key, { label: item.label, color: item.color }]),
  );

  if (isLoading) {
    return (
      <Card className={className} aria-busy="true" aria-label={`Memuat ${title}`}>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">{title}</CardTitle>
          {description ? (
            <CardDescription>{description}</CardDescription>
          ) : null}
        </CardHeader>
        <CardContent>
          <DonutSkeleton />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card
      className={className}
      aria-label={`${title}, total ${formatValue(total)} catatan`}
    >
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="space-y-3">
        {total === 0 ? (
          <div className="flex min-h-[200px] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--lp-line)] px-4 py-8 text-center">
            <p className="text-sm font-medium text-[var(--lp-ink)]">
              Belum ada data pada periode ini
            </p>
            <p className="text-sm text-[var(--lp-ink-soft)]">
              Ubah periode atau filter site untuk melihat distribusi.
            </p>
          </div>
        ) : (
          <>
            <div className="relative">
              <ChartContainer
                config={chartConfig}
                className="aspect-square max-h-[280px] w-full"
              >
                {/* ResponsiveContainer wajib: tanpanya PieChart tidak pernah
                    menggambar (width/height statik Recharts di DOM 0px pada
                    render pertama) — donut kosong, hanya label total yang tampil. */}
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart accessibilityLayer>
                    <Pie
                      data={sliceItems}
                      dataKey="value"
                      nameKey="label"
                      innerRadius="58%"
                      outerRadius="88%"
                      cornerRadius={6}
                      paddingAngle={3}
                      stroke="var(--lp-surface)"
                      strokeWidth={2}
                      onClick={(entry) => {
                        const record = entry as {
                          key?: string;
                          payload?: DistributionItem;
                        };
                        const key = record?.payload?.key ?? record?.key;
                        if (key) onSliceClick?.(key);
                      }}
                    >
                      {sliceItems.map((item) => (
                        <Cell key={item.key} fill={item.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      cursor={false}
                      content={<DonutTooltip total={total} />}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </ChartContainer>

              {/* Label total di tengah donut */}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-sm text-[var(--lp-ink-soft)]">
                  {totalLabel}
                </span>
                <span className="font-mono text-2xl font-semibold tabular-nums text-[var(--lp-ink)]">
                  {formatValue(total)}
                </span>
              </div>
            </div>

            {/* Legend: nilai + persen, sekaligus jalur keyboard ke onSliceClick */}
            <ul className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2">
              {items.map((item) => {
                const percent = total > 0 ? (item.value / total) * 100 : 0;
                const content = (
                  <>
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="truncate text-[var(--lp-ink-soft)]">
                      {item.label}
                    </span>
                    <span className="ml-auto font-mono tabular-nums text-[var(--lp-navy)]">
                      {formatValue(item.value)} · {percentFormatter.format(percent)}%
                    </span>
                  </>
                );

                return (
                  <li key={item.key}>
                    {onSliceClick ? (
                      <button
                        type="button"
                        onClick={() => onSliceClick(item.key)}
                        className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm transition-colors hover:bg-[var(--lp-line-soft)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--lp-navy)]"
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex w-full items-center gap-2 px-1.5 py-1 text-sm">
                        {content}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {footer}
      </CardContent>
    </Card>
  );
}
