import type { Page } from "@playwright/test";

/** The contrast of one run of text, against what is really behind it. */
export interface Reading {
  text: string;
  /** All but the worst 1% of the pixels around its glyphs do better. */
  ratio: number;
  /** What WCAG AAA (1.4.6) asks of its size and weight. */
  need: number;
}

interface Run {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  size: number;
  weight: number;
  /** Its own opacity and that of everything it is in. */
  opacity: number;
}

/** WCAG AAA: 7:1, or 4.5:1 for large text (24px, or 18.66px bold). */
function requiredRatio(size: number, weight: number): number {
  return size >= 24 || (size >= 18.66 && weight >= 700) ? 4.5 : 7;
}

/**
 * Measures every run of text in view inside an element. The background puts a
 * different colour under every glyph, so this takes a picture with the glyphs
 * and one without: where the two differ is where the glyphs are, and there the
 * text colour is compared with the picture that lacks them.
 */
export async function contrastInView(
  page: Page,
  selector = "body",
): Promise<Reading[]> {
  const el = page.locator(selector).first();
  const { runs, clip } = await el.evaluate((root) => {
    const bar = document.querySelector('nav[aria-label="Primary"]');
    const over = bar?.getBoundingClientRect();
    // 0 for what isn't shown.
    const opacityOf = (e: Element) => {
      let opacity = 1;
      for (let n: Element | null = e; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.visibility === "hidden") return 0;
        // Tailwind's sr-only.
        if (s.position === "absolute" && n.clientWidth <= 1) return 0;
        opacity *= Number(s.opacity);
      }
      return opacity < 0.05 ? 0 : opacity;
    };
    const runs: Run[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.textContent?.trim();
      const parent = node.parentElement;
      if (!text || !parent || parent.closest("script, style, noscript"))
        continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const boxes = [...range.getClientRects()].filter(
        (r) =>
          r.width > 1 &&
          r.height > 1 &&
          r.top >= 0 &&
          r.left >= 0 &&
          r.bottom <= innerHeight &&
          r.right <= innerWidth &&
          // Passing under the navbar, which has text of its own.
          !(
            over &&
            !bar!.contains(parent) &&
            r.top < over.bottom + 4 &&
            r.bottom > over.top - 4
          ),
      );
      const opacity = boxes.length ? opacityOf(parent) : 0;
      if (!opacity) continue;
      const s = getComputedStyle(parent);
      for (const r of boxes)
        runs.push({
          text,
          x: r.left,
          y: r.top,
          w: r.width,
          h: r.height,
          color: s.color,
          size: parseFloat(s.fontSize),
          weight: Number(s.fontWeight),
          opacity,
        });
    }
    const left = Math.floor(Math.min(...runs.map((r) => r.x)));
    const top = Math.floor(Math.min(...runs.map((r) => r.y)));
    return {
      runs,
      clip: {
        x: left,
        y: top,
        width: Math.ceil(Math.max(...runs.map((r) => r.x + r.w))) - left,
        height: Math.ceil(Math.max(...runs.map((r) => r.y + r.h))) - top,
      },
    };
  });
  if (runs.length === 0) return [];

  const shoot = async () =>
    (await page.screenshot({ clip, type: "png" })).toString("base64");
  const withText = await shoot();
  // Hides the glyphs but not what is behind them, their own halo included.
  const hide = await page.addStyleTag({
    content:
      "body, body * { color: transparent !important; -webkit-text-fill-color: transparent !important; transition: none !important }",
  });
  const without = await shoot();
  await hide.evaluate((style) => (style as Element).remove());

  const ratios = await page.evaluate(
    async ({ pngs, runs, clip }) => {
      const read = async (png: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height);
      };
      const [seen, behind] = await Promise.all(pngs.map(read));
      const { width, height, data } = behind!;
      const lin = (v: number) => {
        v /= 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      const lum = (r: number, g: number, b: number) =>
        0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const dot = document.createElement("canvas");
      dot.width = dot.height = 1;
      const ink = dot.getContext("2d", { willReadFrequently: true })!;
      const toRgba = (color: string) => {
        ink.clearRect(0, 0, 1, 1);
        ink.fillStyle = color;
        ink.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
        return [r!, g!, b!, a! / 255] as const;
      };
      // The pictures are device pixels; runs are CSS pixels.
      const scale = width / clip.width;
      return runs.map((run) => {
        const x0 = Math.max(0, Math.floor((run.x - clip.x) * scale));
        const y0 = Math.max(0, Math.floor((run.y - clip.y) * scale));
        const x1 = Math.min(width, Math.ceil((run.x + run.w - clip.x) * scale));
        const y1 = Math.min(
          height,
          Math.ceil((run.y + run.h - clip.y) * scale),
        );
        const w = x1 - x0;
        const h = y1 - y0;
        const change = new Uint8Array(w * h);
        let most = 0;
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const i = ((y + y0) * width + x + x0) * 4;
            const d = Math.max(
              Math.abs(seen!.data[i]! - data[i]!),
              Math.abs(seen!.data[i + 1]! - data[i + 1]!),
              Math.abs(seen!.data[i + 2]! - data[i + 2]!),
            );
            change[y * w + x] = d;
            most = Math.max(most, d);
          }
        // Nothing to tell it from its background by.
        if (most < 12) return 1;
        const [tr, tg, tb, alpha] = toRgba(run.color);
        const a = alpha * run.opacity;
        const found: number[] = [];
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            // A glyph's own pixels and the ones that touch it.
            let near = false;
            for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
              for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++)
                near ||= change[v * w + u]! > most * 0.4;
            if (!near) continue;
            const i = ((y + y0) * width + x + x0) * 4;
            const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
            const back = lum(r, g, b);
            const text = lum(
              a * tr + (1 - a) * r,
              a * tg + (1 - a) * g,
              a * tb + (1 - a) * b,
            );
            found.push(
              (Math.max(back, text) + 0.05) / (Math.min(back, text) + 0.05),
            );
          }
        found.sort((p, q) => p - q);
        return found[Math.floor(0.01 * (found.length - 1))]!;
      });
    },
    { pngs: [withText, without], runs, clip },
  );
  return runs.map(({ text, size, weight }, i) => ({
    text,
    ratio: ratios[i]!,
    need: requiredRatio(size, weight),
  }));
}

/** Brings an element into view and returns its text nearest to failing. */
export async function worstContrast(
  page: Page,
  selector: string,
): Promise<Reading | null> {
  const el = await page.$(selector);
  if (!el) return null;
  await el.evaluate((e) =>
    e.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  // It slides into place once it is in view, however soon that is noticed.
  await page.waitForFunction((e) => !e.closest('[data-reveal="pending"]'), el);
  await page.waitForTimeout(150);
  const readings = await contrastInView(page, selector);
  return readings.reduce<Reading | null>(
    (worst, r) =>
      !worst || r.ratio / r.need < worst.ratio / worst.need ? r : worst,
    null,
  );
}
