import { cn } from "~/lib/utils";

/**
 * The "JF" tile beside the name in the navbar and the footer: the ink blue of
 * the background's folds in both themes, deep enough for white letters at 7:1.
 */
export function Monogram({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-[#3056a8] to-[#14234f] text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,.45),0_0_0_1px_rgba(255,255,255,.08)]",
        className,
      )}
    >
      JF
    </span>
  );
}
