import React from "react";

import { Button } from "@/components/ui/button";
import { IS_ANDROID_BUILD } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { useBahasa } from "@/lib/bahasa";

type ActionTone = "primary" | "secondary" | "alert" | "amber" | "safe";

export interface AndroidActionItem {
  id: string;
  label: string;
  ariaLabel?: string;
  icon?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: ActionTone;
  fullWidth?: boolean;
}

const toneClass: Record<ActionTone, string> = {
  primary:
    "border-[var(--lp-navy)] bg-[var(--lp-navy)] text-[var(--lp-surface)] hover:bg-[var(--lp-navy-hover)]",
  secondary:
    "border-[var(--lp-line)] bg-[var(--lp-navy-soft)] text-[var(--lp-navy)] hover:bg-[var(--lp-line-soft)]",
  alert:
    "border-[var(--lp-alert)] bg-[var(--lp-alert-soft)] text-[var(--lp-alert-ink)] hover:bg-[var(--lp-surface)]",
  amber:
    "border-[var(--lp-amber)] bg-[var(--lp-amber-soft)] text-[var(--lp-amber-ink)] hover:bg-[var(--lp-surface)]",
  safe: "border-[var(--lp-safe)] bg-[var(--lp-safe-soft)] text-[var(--lp-safe-ink)] hover:bg-[var(--lp-surface)]",
};

const gridClass: Record<1 | 2 | 3, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
};

const spanClass: Record<1 | 2 | 3, string> = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-3",
};

/**
 * Baris aksi untuk layar HP: kolom sama lebar, tidak ber-wrap, dan
 * memakai sudut serta palet warna yang sama di seluruh halaman Android.
 */
export function AndroidActions({
  actions,
  className,
  compact = false,
  columns = 2,
}: {
  actions: AndroidActionItem[];
  className?: string;
  compact?: boolean;
  columns?: 1 | 2 | 3;
}) {
  const { t } = useBahasa();
  if (!IS_ANDROID_BUILD) return null;

  return (
    <div
      className={cn("grid gap-1.5", gridClass[columns], compact && "gap-1", className)}
      role="group"
      aria-label={t("akun.aksiHalaman")}
    >
      {actions.map((action) => (
        <Button
          key={action.id}
          type="button"
          aria-label={action.ariaLabel}
          variant="outline"
          size="default"
          className={cn(
            "lp-android-action w-full rounded-[var(--lp-radius-control)] text-[11.5px] font-medium transition-none",
            compact ? "h-8 px-2" : "h-9 px-2.5",
            toneClass[action.tone ?? "secondary"],
            action.fullWidth && spanClass[columns],
          )}
          onClick={action.onClick}
          disabled={action.disabled}
        >
          {action.icon ? (
            <span
              aria-hidden="true"
              className={cn("inline-flex shrink-0", compact && "[&_svg]:h-3.5 [&_svg]:w-3.5")}
            >
              {action.icon}
            </span>
          ) : null}
          <span className="truncate">{action.label}</span>
        </Button>
      ))}
    </div>
  );
}

export interface AndroidToggleOption {
  id: string;
  label: string;
  active: boolean;
  icon?: React.ReactNode;
}

/**
 * Toggle filter Android: satu baris yang bisa digeser, bukan tombol yang
 * bertumpuk dan memaksa konten turun ke bawah.
 */
export function AndroidToggleRow({
  label,
  options,
  onToggle,
  className,
  compact = false,
  iconOnly = false,
}: {
  label: string;
  options: AndroidToggleOption[];
  onToggle: (id: string) => void;
  className?: string;
  compact?: boolean;
  iconOnly?: boolean;
}) {
  if (!IS_ANDROID_BUILD) return null;

  return (
    <div
      role="group"
      aria-label={label}
      className={cn("flex gap-1.5 overflow-x-auto pb-0.5", compact && "gap-1 pb-0", className)}
    >
      {options.map((option) => {
        const showIconOnly = iconOnly && Boolean(option.icon);
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.active}
            aria-label={showIconOnly ? option.label : undefined}
            title={showIconOnly ? option.label : undefined}
            onClick={() => onToggle(option.id)}
            className={cn(
              "inline-flex shrink-0 items-center justify-center rounded-[var(--lp-radius-control)] border text-[11.5px] font-medium transition-none",
              showIconOnly
                ? compact
                  ? "h-8 w-8 p-0"
                  : "h-8 w-8 p-0"
                : compact
                  ? "h-8 px-2"
                  : "h-8 px-2.5",
              option.active
                ? "border-[var(--lp-navy)] bg-[var(--lp-line-soft)] text-[var(--lp-ink)]"
                : "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink-soft)]",
            )}
          >
            {option.icon ? (
              <span
                aria-hidden="true"
                className={cn(
                  "inline-flex shrink-0",
                  showIconOnly ? "[&_svg]:h-4 [&_svg]:w-4" : "[&_svg]:h-3.5 [&_svg]:w-3.5",
                )}
              >
                {option.icon}
              </span>
            ) : null}
            {showIconOnly ? null : <span className="truncate">{option.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
