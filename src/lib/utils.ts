import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Tailwind v4: a font size without a `/line-height` modifier doesn't undo an
// earlier `leading-*`, so `cn("text-[11px] leading-none", "text-xs")` keeps
// `leading-none` (so a section can set a Chip's text size). tailwind-merge 3.7.2+ treats the two
// as conflicting again for v3 compatibility; the empty list opts out of that.
const twMerge = extendTailwindMerge({
  override: { conflictingClassGroups: { "font-size": [] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
