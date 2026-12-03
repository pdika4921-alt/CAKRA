import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
  panelClassName?: string;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  maxWidthClass = "max-w-xl",
  panelClassName,
}: DialogProps) {
  if (!open) return null;
  return (
    <div
      className="lp-dialog-overlay fixed inset-0 z-50 bg-[var(--lp-ink)]/60"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="lp-dialog-center flex min-h-full items-center justify-center p-4">
        <div
          className={cn(
            "lp-dialog-panel flex w-full flex-col rounded-xl border border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-ink)]",
            maxWidthClass,
            panelClassName,
          )}
        >
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--lp-line)] px-5 py-4">
            <div>
              <h3 className="font-display text-base font-semibold">{title}</h3>
              {description && (
                <p className="mt-0.5 text-sm text-[var(--lp-ink-soft)]">
                  {description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="cursor-pointer rounded-lg p-1.5 text-[var(--lp-ink-soft)] hover:bg-[var(--lp-line-soft)] hover:text-[var(--lp-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lp-navy)]"
              aria-label="Tutup dialog"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="lp-dialog-body min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        </div>
      </div>
    </div>
  );
}
