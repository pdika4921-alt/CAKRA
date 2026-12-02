import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-sm font-medium transition-colors",
  {
    variants: {
      variant: {
        default:
          "border-[var(--lp-navy)] bg-[var(--lp-navy)] text-[var(--lp-surface)]",
        secondary:
          "border-[var(--lp-line)] bg-[var(--lp-line-soft)] text-[var(--lp-ink)]",
        outline:
          "border-[var(--lp-line)] bg-[var(--lp-surface)] text-[var(--lp-navy)]",
        warning:
          "border-[var(--lp-amber)] bg-[var(--lp-amber)] text-[var(--lp-ink)]",
        destructive:
          "border-[var(--lp-alert)] bg-[var(--lp-alert)] text-[var(--lp-surface)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
