import * as React from "react";
import { cn } from "@/lib/utils";

export function StatusText({
  tone = "neutral",
  children,
  className,
}: {
  tone?: "emerald" | "amber" | "red" | "neutral";
  children: React.ReactNode;
  className?: string;
}) {
  const colors = {
    emerald: "text-[var(--lp-safe-ink)]",
    amber: "text-[var(--lp-amber-ink)]",
    red: "text-[var(--lp-alert-ink)]",
    neutral: "text-[var(--lp-ink-soft)]",
  };
  return (
    <span
      className={cn("whitespace-nowrap text-sm font-medium", colors[tone], className)}
    >
      {children}
    </span>
  );
}
