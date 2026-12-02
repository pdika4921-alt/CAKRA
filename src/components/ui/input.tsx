import * as React from "react";
import { cn } from "@/lib/utils";

const fieldClass =
  "flex w-full rounded-lg border border-[var(--lp-line)] bg-[var(--lp-surface)] px-3 py-2 text-sm text-[var(--lp-ink)] placeholder:text-[var(--lp-ink-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lp-navy)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--lp-paper)] disabled:cursor-not-allowed disabled:opacity-50";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(fieldClass, "h-10", className)}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(fieldClass, "min-h-[88px]", className)}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(fieldClass, "h-10", className)}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = "Select";
