"use client";

import type { CSSProperties } from "react";
import { usePointerGlow } from "~/hooks/use-pointer-glow";
import { cn } from "~/lib/utils";

interface GlassCardProps {
  children: React.ReactNode;
  /** Classes for the glass itself: layout, padding, `group`. */
  className?: string;
  /**
   * Classes for the box around the glass, which is what sits in the parent:
   * width, margins, alignment.
   */
  outerClassName?: string;
  /** Per-card accent colour, exposed to children as `--item-accent`. */
  accent?: { dark: string; light: string };
  /**
   * Lift and drift toward the pointer on hover, with a glow and a glint on
   * the rim that follow it.
   */
  interactive?: boolean;
  /**
   * Sink a little while pressed. For cards that are a link as a whole (or
   * small enough to read as one); a press on a wide panel of links would
   * shrink the whole panel.
   */
  press?: boolean;
  style?: CSSProperties;
}

/** Pixels a card drifts toward the pointer at its edge. */
const SHIFT = 5;

export function GlassCard({
  children,
  className,
  outerClassName,
  accent,
  interactive = true,
  press = true,
  style,
}: GlassCardProps) {
  const { ref, onPointerMove, onPointerLeave } = usePointerGlow<HTMLDivElement>(
    { shift: interactive ? SHIFT : 0 },
  );
  const accentVars = accent
    ? ({
        "--accent-dark": accent.dark,
        "--accent-light": accent.light,
      } as CSSProperties)
    : undefined;

  // Two boxes (see `glass-card` in globals.css): the outer one carries the
  // lift and the drift and casts the drop shadow beside the glass, the inner
  // one is the glass. They move as one, and the pointer position set on the
  // outer box reaches the glass's glow and glint (and a screenshot's pan)
  // by inheritance.
  return (
    <div
      ref={ref}
      onPointerMove={interactive ? onPointerMove : undefined}
      onPointerLeave={interactive ? onPointerLeave : undefined}
      className={cn(
        "glass-card h-full rounded-3xl",
        interactive &&
          "glass-follow hover:-translate-y-1 hover:[--glass-drop:0_36px_76px_-30px_var(--glass-shadow)]",
        interactive && press && "pointer-fine:active:scale-[0.985]",
        outerClassName,
      )}
    >
      <div
        style={{ ...accentVars, ...style }}
        className={cn(
          "accent-scope glass-pane glass h-full rounded-3xl",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
