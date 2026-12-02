import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lp-navy)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--lp-paper)] disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--lp-navy)] text-[var(--lp-surface)] hover:bg-[var(--lp-navy-hover)]",
        secondary:
          "bg-[var(--lp-line-soft)] text-[var(--lp-ink)] hover:bg-[var(--lp-line)]",
        outline:
          "border border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-navy)] hover:bg-[var(--lp-paper)]",
        ghost:
          "text-[var(--lp-navy)] hover:bg-[var(--lp-line-soft)]",
        destructive:
          "bg-[var(--lp-alert)] text-[var(--lp-surface)] hover:bg-[var(--lp-alert-ink)]",
        amber:
          "bg-[var(--lp-amber)] text-[var(--lp-ink)] hover:bg-[var(--lp-amber-hover)]",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 px-3 text-sm",
        lg: "h-11 px-6 text-sm",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  ),
);
Button.displayName = "Button";
