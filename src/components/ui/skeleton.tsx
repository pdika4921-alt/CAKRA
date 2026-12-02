import { cn } from "@/lib/utils";

/** Placeholder statis: tidak beranimasi, mengikuti palet kertas hangat. */
export function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded-md bg-[var(--lp-line-soft)]", className)}
      {...props}
    />
  );
}
