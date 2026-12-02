import * as React from "react";
import { Tooltip, type TooltipProps } from "recharts";

import { cn } from "@/lib/utils";

/*
 * chart.tsx — versi shadcn/ui "new-york" dengan dua penyesuaian eksplisit:
 *
 * 1. RECHARTS v3 (project memakai recharts ^3.11): tipe payload memakai
 *    `TooltipProps<number, NameType>` yang masih di-export publik di v3.
 * 2. TANPA RADIX: proyek ini tidak memakai `@/components/ui/tooltip`
 *    (Radix) sama sekali, jadi `ChartTooltip` membungkus `<Tooltip>` Recharts
 *    langsung alih-alih Radix Tooltip. Fungsi visualnya identik: tooltip
 *    muncul saat hover/focus irisan chart.
 *
 * File ini TIDAK dimodifikasi pada bagian lain — kustomisasi chart donut
 * dilakukan di src/components/dashboard/distribution-donut.tsx.
 */

export type ChartConfig = Record<
  string,
  {
    label?: React.ReactNode;
    icon?: React.ComponentType<{ className?: string }>;
    color?: string;
  }
>;

type ChartContextType = {
  config: ChartConfig;
};

const ChartContext = React.createContext<ChartContextType | null>(null);

function useChartContext() {
  const context = React.useContext(ChartContext);
  if (!context) {
    throw new Error("useChartContext must be used within a <ChartContainer />");
  }
  return context;
}

const ChartStyle = ({
  id,
  config,
}: {
  id: string;
  config: ChartConfig;
}) => {
  const colorConfig = Object.entries(config).filter(
    ([, entryConfig]) => entryConfig.color,
  );

  if (!colorConfig.length) {
    return null;
  }

  return (
    <style
      dangerouslySetInnerHTML={{
        __html: colorConfig
          .map(
            ([key, entryConfig]) => `.${id}-item-${key} { --color-${key}: ${entryConfig.color}; }`,
          )
          .join(" "),
      }}
    />
  );
};

type ChartContainerProps = React.HTMLAttributes<HTMLDivElement> & {
  config: ChartConfig;
  children: React.ComponentProps<typeof Tooltip>["content"];
};

const ChartContainer = React.forwardRef<
  HTMLDivElement,
  ChartContainerProps
>(({ id, className, children, config, ...props }, ref) => {
  const uniqueId = React.useId();
  const chartId = `chart-${id ?? uniqueId.replace(/:/g, "")}`;

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-chart={chartId}
        ref={ref}
        className={cn(
          "flex aspect-square justify-center text-sm [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border/50 [&_.recharts-categorical-axis_[domain='auto,auto']_recharts-cartesian-axis-line]:stroke-border [&_.recharts-categorical-axis_[domain='auto,auto']_recharts-cartesian-axis-tick-line]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-radial-bar-background-sector[fill='#fff']]:fill-muted [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-border [&_.recharts-polar-radius-axis-tick]:fill-muted-foreground [&_.recharts-polar-radius-axis-line]:stroke-border [&_.recharts-slice-label]:fill-foreground [&_.recharts-sector]:outline-none [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border [&_.recharts-chart-tooltip]:border-border [&_.recharts-chart-tooltip]:bg-background [&_.recharts-chart-tooltip]:text-foreground [&_.recharts-chart-tooltip_box]:border-border [&_.recharts-tooltip-label]:mb-1.5 [&_.recharts-tooltip-label]:font-medium [&_.recharts-tooltip-label]:text-foreground",
          className,
        )}
        {...props}
      >
        <ChartStyle id={chartId} config={config} />
        <div className="flex h-full w-full flex-col">{children}</div>
      </div>
    </ChartContext.Provider>
  );
});
ChartContainer.displayName = "ChartContainer";

/*
 * Catatan Recharts v3: `payload` dan `label` TIDAK termasuk dalam tipe
 * `TooltipProps` (di-omit oleh `PropertiesReadFromContext`), padahal keduanya
 * tetap dikirim React saat tooltip aktif. Karena itu props-nya didefinisikan
 * eksplisit di bawah sesuai bentuk data yang benar-benar diterima.
 */
type ChartTooltipPayloadEntry = {
  dataKey?: string | number;
  value?: number | string | null;
  name?: string | number;
  color?: string;
  payload?: Record<string, unknown>;
};

type ChartTooltipContentProps = {
  active?: boolean;
  payload?: ChartTooltipPayloadEntry[];
  label?: string | number;
  className?: string;
  /** Sembunyikan label (nama item) — hanya tampilkan nilai. */
  hideLabel?: boolean;
  /** Indikator warna: "dot" (default) atau "line". */
  indicator?: "dot" | "line";
  /** Format angka bawaan, mis. (value) => new Intl.NumberFormat("id-ID").format(value) */
  formatter?: (value: number) => string;
};

const ChartTooltipContent = React.forwardRef<
  HTMLDivElement,
  ChartTooltipContentProps
>(
  (
    {
      active,
      payload,
      className,
      indicator = "dot",
      hideLabel = false,
      formatter,
      label,
    },
    ref,
  ) => {
    const { config } = useChartContext();

    if (!active || !payload?.length) {
      return null;
    }

    const [entry] = payload;
    const entryConfig = config[String(entry.dataKey)];

    // Fallback bertingkat: config[dataKey] → field `name` pada data entry
    const entryLabel =
      entryConfig?.label ?? (label ?? entry.name ?? entry.dataKey);
    const entryColor =
      entryConfig?.color ??
      // Donut mengirim warna asli pada objek data irisan (bukan fill url(#...))
      (entry.payload?.color as string | undefined) ??
      entry.color;
    const numericValue = Number(entry.value ?? 0);
    const valueText = formatter
      ? formatter(numericValue)
      : new Intl.NumberFormat("id-ID").format(numericValue);

    return (
      <div
        ref={ref}
        className={cn(
          "grid min-w-[8rem] items-start gap-1.5 rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] px-2.5 py-1.5 text-sm",
          className,
        )}
      >
        {!hideLabel && (
          <p className="font-medium text-[var(--lp-ink)]">
            {entryLabel as React.ReactNode}
          </p>
        )}
        <div className="flex items-center gap-2">
          {indicator === "dot" && (
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: entryColor }}
            />
          )}
          {indicator === "line" && (
            <span
              aria-hidden="true"
              className="h-0.5 w-3 shrink-0 rounded-full"
              style={{ backgroundColor: entryColor }}
            />
          )}
          <span className="font-mono tabular-nums text-[var(--lp-navy)]">
            {valueText}
          </span>
        </div>
      </div>
    );
  },
);
ChartTooltipContent.displayName = "ChartTooltipContent";

const ChartTooltip = Tooltip;

type ChartLegendProps = React.ComponentProps<"div">;

/**
 * Wrapper untuk menempatkan legend (mis. `<ChartLegendContent />` di dalam
 * `<Legend content={<ChartLegendContent />} />` dari Recharts).
 */
const ChartLegend = React.forwardRef<HTMLDivElement, ChartLegendProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5",
        className,
      )}
      {...props}
    />
  ),
);
ChartLegend.displayName = "ChartLegend";

type ChartLegendContentProps = React.ComponentProps<"ul"> & {
  /** Indikator warna: "dot" (default) atau "line". */
  indicator?: "dot" | "line";
};

const ChartLegendContent = React.forwardRef<HTMLUListElement, ChartLegendContentProps>(
  ({ className, indicator = "dot", ...props }, ref) => {
    const { config } = useChartContext();

    if (!config || !Object.keys(config).length) {
      return null;
    }

    return (
      <ul
        ref={ref}
        className={cn(
          "flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-sm",
          className,
        )}
        {...props}
      >
        {Object.entries(config).map(([key, itemConfig]) => (
          <li key={key} className="flex items-center gap-1.5">
            {itemConfig.icon ? (
              <itemConfig.icon className="h-3 w-3" />
            ) : indicator === "dot" ? (
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: itemConfig.color }}
              />
            ) : (
              <span
                aria-hidden="true"
                className="h-0.5 w-3 shrink-0 rounded-full"
                style={{ backgroundColor: itemConfig.color }}
              />
            )}
            <span className="text-[var(--lp-ink-soft)]">
              {itemConfig.label ?? key}
            </span>
          </li>
        ))}
      </ul>
    );
  },
);
ChartLegendContent.displayName = "ChartLegendContent";

export {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  ChartStyle,
  useChartContext,
};
