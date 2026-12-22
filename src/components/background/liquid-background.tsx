"use client";

import { useEffect, useRef } from "react";
import { prepareScene } from "~/lib/glass/scene";

/** On <html> while the scene draws the glass, which then drops its CSS look (globals.css). */
const CLASS = "gl-glass";

/**
 * The two canvases of the glass scene (see lib/glass/scene.ts): the moving
 * background, and the panes of glass that lie in the page over it. Until the
 * first frame, and in a browser without WebGL 2, both stay invisible, and
 * the still background and the CSS glass show instead.
 */
export function LiquidBackground() {
  const backdropRef = useRef<HTMLCanvasElement>(null);
  const panesRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const backdrop = backdropRef.current;
    const panes = panesRef.current;
    if (!backdrop || !panes) return;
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
      delete backdrop.dataset.ready;
      delete panes.dataset.ready;
    };
    const show = () => {
      try {
        scene ??= prepareScene({ backdrop, panes });
        if (!scene.ready()) {
          waiting = requestAnimationFrame(show);
          return;
        }
        stop = scene.start();
      } catch (error) {
        console.warn("The WebGL glass is off:", error);
        return;
      }
      root.classList.add(CLASS);
      backdrop.dataset.ready = "";
      panes.dataset.ready = "";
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
    for (const canvas of [backdrop, panes]) {
      canvas.addEventListener("webglcontextlost", onLost);
      canvas.addEventListener("webglcontextrestored", begin);
    }
    return () => {
      plain.removeEventListener("change", begin);
      for (const canvas of [backdrop, panes]) {
        canvas.removeEventListener("webglcontextlost", onLost);
        canvas.removeEventListener("webglcontextrestored", begin);
      }
      end();
    };
  }, []);

  return (
    <>
      <canvas
        ref={backdropRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-lvh w-full opacity-0 transition-opacity duration-500 data-ready:opacity-100 print:hidden forced-colors:hidden"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-clip print:hidden forced-colors:hidden"
      >
        <canvas
          ref={panesRef}
          className="invisible absolute inset-x-0 top-0 w-full data-ready:visible"
        />
      </div>
    </>
  );
}
