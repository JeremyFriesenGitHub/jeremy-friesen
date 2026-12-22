"use client";

import { useEffect, useRef } from "react";
import { prepareScene } from "~/lib/glass/scene";

/** On <html> while the scene draws the glass, which then drops its CSS look (globals.css). */
const CLASS = "gl-glass";

/**
 * The two canvases of the glass scene (see lib/glass/scene.ts), which lie in
 * the page and show the moving background with the panes of glass on it.
 * Until the first frame, and in a browser without WebGL 2, they stay
 * invisible, and the still background and the CSS glass show instead.
 */
export function LiquidBackground() {
  const bedRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bed = bedRef.current;
    const frame = frameRef.current;
    const [first, second] = bed?.querySelectorAll("canvas") ?? [];
    if (!bed || !frame || !first || !second) return;
    const sheets = [first, second] as const;
    const root = document.documentElement;
    /** High contrast modes hide both canvases (see below). */
    const plain = matchMedia("(forced-colors: active)");
    let scene: ReturnType<typeof prepareScene> | null = null;
    let stop: (() => void) | null = null;
    let waiting = 0;

    const end = () => {
      cancelAnimationFrame(waiting);
      stop?.();
      scene = stop = null;
      root.classList.remove(CLASS);
      delete bed.dataset.ready;
    };
    const show = () => {
      try {
        scene ??= prepareScene({ bed, sheets, frame });
        if (!scene.ready()) {
          waiting = requestAnimationFrame(show);
          return;
        }
        stop = scene.start();
      } catch (error) {
        console.warn("The WebGL glass is off:", error);
        return;
      }
      bed.dataset.ready = "";
      // The CSS glass stays until the scene has faded in under it, or the
      // copy would lie bare for a moment.
      const running = stop;
      const fades = bed.getAnimations().map((fade) => fade.finished);
      void Promise.allSettled(fades).then(() => {
        if (stop === running) root.classList.add(CLASS);
      });
    };
    const begin = () => {
      end();
      if (!plain.matches) show();
    };
    // Phones take contexts back from pages left in the background, and
    // hand them out again on return: preventDefault asks for that.
    const onLost = (e: Event) => {
      e.preventDefault();
      end();
    };

    begin();
    plain.addEventListener("change", begin);
    for (const canvas of sheets) {
      canvas.addEventListener("webglcontextlost", onLost);
      canvas.addEventListener("webglcontextrestored", begin);
    }
    return () => {
      plain.removeEventListener("change", begin);
      for (const canvas of sheets) {
        canvas.removeEventListener("webglcontextlost", onLost);
        canvas.removeEventListener("webglcontextrestored", begin);
      }
      end();
    };
  }, []);

  return (
    <>
      <div
        ref={frameRef}
        aria-hidden="true"
        className="pointer-events-none invisible fixed inset-x-0 top-0 h-lvh"
      />
      <div
        ref={bedRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-clip opacity-0 transition-opacity duration-500 data-ready:opacity-100 print:hidden forced-colors:hidden"
      >
        <canvas className="absolute inset-x-0 top-0 w-full" />
        <canvas className="absolute inset-x-0 top-0 w-full" />
      </div>
    </>
  );
}
