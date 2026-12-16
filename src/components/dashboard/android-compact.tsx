import React, { useId, useState } from "react";
import { ChevronDown } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useBahasa } from "@/lib/bahasa";

/** Ubah label backend seperti `on_time` menjadi "On time" untuk tampilan APK. */
export function androidLabel(value: string): string {
  const text = value.replace(/_/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

export function AndroidPageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <div>
        <h1 className="font-display text-[13px] font-semibold text-[var(--lp-ink)]">{title}</h1>
        <p className="mt-0.5 text-[11.5px] text-[var(--lp-ink-soft)]">{description}</p>
      </div>
      {actions}
    </div>
  );
}

export function AndroidCompactCard({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("overflow-hidden", className)}>
      <CardHeader className="gap-0.5 p-2.5 pb-1.5">
        <div>
          <CardTitle className="text-[13px] font-semibold">{title}</CardTitle>
          {description ? (
            <CardDescription className="text-[11.5px]">{description}</CardDescription>
          ) : null}
        </div>
        {actions ? <div className="pt-0.5">{actions}</div> : null}
      </CardHeader>
      <CardContent className="p-2.5 pt-0">{children}</CardContent>
    </Card>
  );
}

export function AndroidCompactList({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div role="list" aria-label={label} className={cn("space-y-1.5", className)}>
      {children}
    </div>
  );
}

/**
 * Satu baris log Android. Hanya judul, meta, dan ringkasan yang terlihat;
 * detail disembunyikan sampai tombol "Lihat detail" ditekan.
 */
export function AndroidCompactItem({
  title,
  meta,
  summary,
  status,
  leading,
  children,
  className,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  summary?: React.ReactNode;
  status?: React.ReactNode;
  leading?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  const { t } = useBahasa();
  const [open, setOpen] = useState(false);
  const generatedId = useId().replace(/:/g, "");
  const detailId = `android-detail-${generatedId}`;
  const titleText = typeof title === "string" ? title : t("akun.entri");
  const hasDetail = Boolean(children);

  return (
    <div
      role="listitem"
      className={cn(
        "rounded-[var(--lp-radius-control)] border border-[var(--lp-line)] bg-[var(--lp-paper)] p-2 transition-opacity duration-200 active:opacity-80 motion-reduce:transition-none",
        className,
      )}
    >
      <div className="flex items-start gap-2">
        {leading ? <div className="shrink-0">{leading}</div> : null}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate text-[12px] font-semibold text-[var(--lp-ink)]">{title}</p>
            {status ? (
              <span className="shrink-0 text-[11px] font-medium text-[var(--lp-ink-soft)]">
                {status}
              </span>
            ) : null}
          </div>
          {meta ? (
            <p className="mt-0.5 truncate text-[11px] text-[var(--lp-ink-soft)]">{meta}</p>
          ) : null}
          {summary ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--lp-ink-soft)]">
              {summary}
            </div>
          ) : null}
        </div>
        {hasDetail ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={detailId}
            aria-label={t(open ? "akun.tutupDetail" : "akun.lihatDetail", { judul: titleText })}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--lp-radius-control)] border border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-navy)] transition-none"
          >
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "h-4 w-4 transition-transform duration-200 motion-reduce:transition-none",
                open && "rotate-180",
              )}
            />
          </button>
        ) : null}
      </div>
      <div
        id={detailId}
        hidden={!open}
        className="mt-1.5 space-y-1 border-t border-[var(--lp-line)] pt-1.5 text-[11.5px] text-[var(--lp-ink-soft)]"
      >
        {children}
      </div>
    </div>
  );
}
