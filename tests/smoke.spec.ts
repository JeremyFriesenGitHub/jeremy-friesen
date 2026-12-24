import { existsSync, readdirSync } from "node:fs";
import {
  devices,
  expect,
  test,
  type Locator,
  type Page,
} from "@playwright/test";
import { createPace } from "../src/lib/glass/pace";
import { cn } from "../src/lib/utils";
import { contrastInView, worstContrast } from "./contrast";

type Theme = "light" | "dark";

async function openHome(
  page: Page,
  theme: Theme,
  { paused = false }: { paused?: boolean } = {},
) {
  await page.addInitScript(
    ({ theme, paused }: { theme: Theme; paused: boolean }) => {
      try {
        localStorage.setItem("theme", theme);
        // What the navbar's effects toggle stores (hooks/use-effects.ts).
        if (paused) localStorage.setItem("effects", "reduced");
      } catch {
        /* storage blocked: the OS theme applies */
      }
    },
    { theme, paused },
  );
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
}

/**
 * Makes the scene run as on a device with a GPU, which it moves on: where the
 * processor draws, as here, it stands still. Nothing is painted, so that it
 * finds the machine fast enough. Counts its frames too.
 */
async function withGPU(page: Page) {
  await countDraws(page);
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype;
    const get = Reflect.get(proto, "getParameter") as (n: number) => unknown;
    proto.getParameter = function (name: number) {
      return name === 0x9246 ? "GPU" : get.call(this, name);
    };
    proto.drawArrays = () => undefined;
  });
}

/**
 * Counts in `window.draws` how often the scene draws its background, and in
 * `window.bands` the parts it draws the full-size one in.
 */
async function countDraws(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { draws: number; bands: number };
    w.draws = w.bands = 0;
    const proto = WebGL2RenderingContext.prototype;
    // Set once each time: the background's clock.
    const set = Reflect.get(proto, "uniform1f") as (
      ...args: [WebGLUniformLocation | null, number]
    ) => void;
    const find = Reflect.get(proto, "getUniformLocation") as (
      ...args: [WebGLProgram, string]
    ) => WebGLUniformLocation | null;
    const clocks = new Set<WebGLUniformLocation | null>();
    const nears = new Set<WebGLUniformLocation | null>();
    // Two programs have it, the small background's and the full-size one's.
    const first = new Map<WebGL2RenderingContext, WebGLProgram>();
    proto.getUniformLocation = function (program, name) {
      const at = find.call(this, program, name);
      if (name === "u_near") nears.add(at);
      if (name !== "u_t") return at;
      if (!first.has(this)) first.set(this, program);
      if (first.get(this) === program) clocks.add(at);
      return at;
    };
    proto.uniform1f = function (at, value) {
      if (at && clocks.has(at)) w.draws++;
      if (at && nears.has(at)) w.bands++;
      set.call(this, at, value);
    };
  });
}

/** Frames the scene has drawn (see countDraws). */
const draws = (page: Page) =>
  page.evaluate(() => (window as unknown as { draws: number }).draws);

/** Standard deviation of the pixels in a clip: a flat canvas is near zero. */
async function pixelSpread(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
) {
  const png = (await page.screenshot({ clip, type: "png" })).toString("base64");
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    let sq = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) {
      const v = (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
      sum += v;
      sq += v * v;
      n++;
    }
    const mean = sum / n;
    return Math.sqrt(sq / n - mean * mean);
  }, png);
}

test("the home page renders the hero and draws the background", async ({
  page,
}) => {
  await openHome(page, "dark");
  await expect(page).toHaveTitle(/Jeremy Friesen/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Jeremy Friesen",
  );
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();

  // The background with the glass on it: the sheet on show and the spare.
  await expect(page.locator("[data-ready] canvas")).toHaveCount(2);
  // The rest hidden: what is left is the background, which must not be flat.
  await page.addStyleTag({
    content: "main, header, .backdrop-still { visibility: hidden !important }",
  });
  const spread = await pixelSpread(page, {
    x: 0,
    y: 0,
    width: 1280,
    height: 720,
  });
  expect(spread).toBeGreaterThan(8);
});

test("the projects grid shows eight cards, then all of them", async ({
  page,
}) => {
  await openHome(page, "dark");
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important }",
  });
  const grid = page.locator("#projects .grid");
  const visible = () =>
    grid
      .locator(":scope > *")
      .evaluateAll(
        (els) =>
          els.filter((e) => getComputedStyle(e).display !== "none").length,
      );
  await grid.scrollIntoViewIfNeeded();
  expect(await visible()).toBe(8);

  const button = page.getByRole("button", { name: /Show \d+ more projects/ });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveCount(0);
  expect(await visible()).toBeGreaterThan(8);
  // Focus moved to the first revealed card, on screen.
  const focused = page.locator(":focus");
  await expect(focused).toBeInViewport();

  // Every card is one column wide and shows one picture at most.
  const cards = await grid.locator(":scope > *").evaluateAll((els) =>
    els.map((e) => ({
      width: Math.round(e.getBoundingClientRect().width),
      images: e.querySelectorAll("img").length,
    })),
  );
  expect(new Set(cards.map((c) => c.width)).size).toBe(1);
  expect(Math.max(...cards.map((c) => c.images))).toBeLessThanOrEqual(1);
});

test("the navbar frosts when the grid grows under it without a scroll", async ({
  page,
}) => {
  // Two columns: the first revealed card lands in view, so nothing scrolls.
  await page.setViewportSize({ width: 800, height: 900 });
  await openHome(page, "dark");
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important }",
  });
  const frost = page.locator(
    'nav[aria-label="Primary"] > span[aria-hidden="true"]',
  );
  const button = page.getByRole("button", { name: /Show \d+ more projects/ });
  // Park the grid's end just above the bar, which puts the button behind it.
  await page.evaluate(() => {
    const grid = document.querySelector("#projects .grid")!;
    scrollTo(0, scrollY + grid.getBoundingClientRect().bottom + 20);
  });
  await expect(frost).toHaveCSS("opacity", "0");
  const before = await page.evaluate(() => scrollY);

  // Tabbing to it would bring it out from under the bar first.
  await button.evaluate((b) => b.focus({ preventScroll: true }));
  await page.keyboard.press("Enter");
  await expect(button).toHaveCount(0);
  expect(await page.evaluate(() => scrollY)).toBe(before);
  await expect(frost).toHaveCSS("opacity", "1");
});

test("the navbar fits its links from tablet width up", async ({ page }) => {
  // The narrowest width of each layout: links alone (md), with the socials
  // and the resume (lg), and with the name as well (xl).
  for (const width of [768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/", { waitUntil: "networkidle" });
    const fit = await page
      .locator('nav[aria-label="Primary"]')
      .evaluate((nav) => {
        const links = [...nav.querySelectorAll("ul a")];
        return {
          links: links.length,
          tallest: Math.max(
            ...links.map((a) => {
              const text = document.createRange();
              text.selectNodeContents(a);
              return text.getBoundingClientRect().height;
            }),
          ),
          // The pill hugs its content up to the viewport less its margins.
          spare: innerWidth - 24 - nav.getBoundingClientRect().width,
          clipped: nav.scrollWidth - nav.clientWidth,
        };
      });
    expect(fit.links, `links shown at ${width}px`).toBeGreaterThan(0);
    expect(fit.tallest, `no link wraps at ${width}px`).toBeLessThan(30);
    expect(fit.clipped, `nothing is clipped at ${width}px`).toBeLessThanOrEqual(
      0,
    );
    // Room to spare, so a slightly wider font rendering still fits.
    expect(fit.spare, `spare room at ${width}px`).toBeGreaterThanOrEqual(24);
  }
});

test("each certification links to its credential and the navbar reaches the section", async ({
  page,
}) => {
  await openHome(page, "dark");
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important }",
  });
  const links = page.locator("#certifications h3 a");
  expect(await links.count()).toBeGreaterThan(0);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute("href", /^https:\/\//);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
  }

  const navLink = page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "Certifications" });
  await navLink.click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Certifications" }),
  ).toBeInViewport();
  await expect(navLink).toHaveAttribute("aria-current", "location");

  // On a very tall screen the page ends before this short last section
  // reaches the middle of the viewport; at the bottom it is still the current
  // one. Back to the top first, so the click's "location" cannot stand in.
  await page.setViewportSize({ width: 1280, height: 2400 });
  await page.evaluate(() => scrollTo(0, 0));
  await expect(navLink).not.toHaveAttribute("aria-current", "location");
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(navLink).toHaveAttribute("aria-current", "location");
  const sectionTop = await page
    .locator("#certifications")
    .evaluate((el) => el.getBoundingClientRect().top / innerHeight);
  expect(sectionTop, "the section sits below the band").toBeGreaterThan(0.45);

  // On a short screen the footer fills the view at the bottom of the page and
  // the section is behind the bar, so nothing is current.
  await page.setViewportSize({ width: 932, height: 430 });
  await page
    .locator("#certifications")
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(navLink).toHaveAttribute("aria-current", "location");
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(
    page
      .getByRole("navigation", { name: "Primary" })
      .locator('[aria-current="location"]'),
  ).toHaveCount(0);
});

test("the navbar keeps its logo under a content blocker and has no divider", async ({
  page,
}) => {
  await openHome(page, "dark");
  // Generic rules from EasyList's annoyance list: they hide "back to top"
  // widgets, and once hid this logo because of its label.
  await page.addStyleTag({
    content:
      '[aria-label="Back to top"], [title="Back to Top"], a[title="Back to top"], a[title="Back To Top"] { display: none !important }',
  });
  const nav = page.getByRole("navigation", { name: "Primary" });
  const logo = nav.locator('a[href="#top"]');
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAccessibleName(/Jeremy Friesen/);

  const borders = await nav.locator("ul").evaluate((list) => {
    const cs = getComputedStyle(list);
    return [cs.borderLeftWidth, cs.borderRightWidth];
  });
  expect(borders).toEqual(["0px", "0px"]);
});

for (const theme of ["dark", "light"] as const) {
  test(`the JF logo's letters hold AAA contrast in the bar and the footer (${theme})`, async ({
    page,
  }) => {
    await openHome(page, theme, { paused: true });
    for (const where of ['nav[aria-label="Primary"]', "footer"]) {
      const result = await worstContrast(
        page,
        `${where} a[href="#top"] > span:first-child`,
      );
      expect(result, `the logo in ${where} was measured`).not.toBeNull();
      expect(result!.ratio, `the logo in ${where}`).toBeGreaterThanOrEqual(
        result!.need,
      );
    }
  });
}

test("the effects toggle pauses the background and the choice persists", async ({
  page,
}) => {
  await openHome(page, "dark");
  const html = page.locator("html");
  await page.getByRole("button", { name: "Pause background effects" }).click();
  await expect(html).toHaveClass(/reduce-effects/);
  expect(await page.evaluate(() => localStorage.getItem("effects"))).toBe(
    "reduced",
  );
  // The hero's loops hold still with it.
  for (const loop of ["#top .animate-float", "#top .animate-nudge"])
    await expect
      .poll(() =>
        page
          .locator(loop)
          .first()
          .evaluate((e) => getComputedStyle(e).animationPlayState),
      )
      .toBe("paused");
  await expect(
    page.getByRole("button", { name: "Resume background effects" }),
  ).toBeVisible();

  await page.reload({ waitUntil: "networkidle" });
  await expect(html).toHaveClass(/reduce-effects/);
  // The background holds a still frame rather than disappearing.
  await expect(page.locator("[data-ready] canvas")).toHaveCount(2);
  // Past the picture's fade-in.
  await page.waitForTimeout(900);
  const region = { x: 0, y: 100, width: 300, height: 600 };
  const a = await page.screenshot({ clip: region });
  await page.waitForTimeout(700);
  const b = await page.screenshot({ clip: region });
  expect(a.equals(b), "the paused background is still").toBe(true);
});

test("the navbar bends the page at its rim, follows the theme, and drops the lens when effects pause", async ({
  page,
}) => {
  await withGPU(page);
  await openHome(page, "light");
  const nav = page.getByRole("navigation", { name: "Primary" });
  const filter = () => nav.evaluate((e) => getComputedStyle(e).backdropFilter);
  await expect.poll(filter).toMatch(/^url\("#lens-/);
  // The filter was drawn for the bar's own box.
  const id = /#(lens-[^"]+)/.exec(await filter())![1]!;
  const [w, h] = await nav.evaluate((e) => [
    (e as HTMLElement).offsetWidth,
    (e as HTMLElement).offsetHeight,
  ]);
  expect(id).toContain(`${w}x${h}`);
  await expect(page.locator(`filter#${id} feDisplacementMap`)).toHaveCount(1);

  await nav.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect.poll(filter).toMatch(/^url\("#lens-/);

  await page.getByRole("button", { name: "Pause background effects" }).click();
  await expect.poll(filter).toMatch(/^blur\(/);
});

/** Brightness of a line of pixels: a clip one pixel wide or high. */
async function pixelLine(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
) {
  const png = (await page.screenshot({ clip, type: "png" })).toString("base64");
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    return Array.from({ length: c.width * c.height }, (_, i) =>
      Math.round((d[i * 4]! + d[i * 4 + 1]! + d[i * 4 + 2]!) / 3),
    );
  }, png);
}

test("the CSS glass stays until the drawn glass has faded in", async ({
  page,
}) => {
  await page.addInitScript(() => {
    // Watched from the document: <html> itself isn't there yet.
    new MutationObserver((_, observer) => {
      const root = document.documentElement;
      if (!root?.classList.contains("gl-glass")) return;
      observer.disconnect();
      const bed = document.querySelector("[data-ready]");
      root.dataset.bed = bed ? getComputedStyle(bed).opacity : "gone";
    }).observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  });
  await openHome(page, "dark");
  await expect(page.locator("html")).toHaveAttribute("data-bed", "1");
});

test("cards are panes drawn in WebGL, which stay under their card as the page scrolls", async ({
  page,
}) => {
  await openHome(page, "dark", { paused: true });
  await expect(page.locator("html")).toHaveClass(/gl-glass/);
  // No card asks the browser for a backdrop to redraw.
  const filters = await page
    .locator("main .glass-card > .glass")
    .evaluateAll((els) => els.map((e) => getComputedStyle(e).backdropFilter));
  expect(filters.length).toBeGreaterThan(10);
  expect(new Set(filters)).toEqual(new Set(["none"]));

  await page.addStyleTag({
    content:
      "html { scroll-behavior: auto !important } *, *::before, *::after { transition: none !important } main { opacity: 0 }",
  });
  // The picture moves with the page by itself, before any script has run.
  const [scrolled, moved] = await page.evaluate(() => {
    const sheet = document.querySelector("[data-ready] canvas")!;
    const at = [window.scrollY, sheet.getBoundingClientRect().top] as const;
    window.scrollBy(0, 120);
    return [
      window.scrollY - at[0],
      at[1] - sheet.getBoundingClientRect().top,
    ] as const;
  });
  expect(scrolled).toBe(120);
  expect(moved, "the glass scrolls with the page").toBeCloseTo(120, 0);

  // With the page's own paint hidden, the light on a card's rim is the
  // glass's. It comes from the top left and turns a little with the scroll,
  // so one of those two edges is always lit.
  for (const id of ["experience", "hackathons", "certifications"]) {
    await page.evaluate(
      (id) => document.getElementById(id)!.scrollIntoView(),
      id,
    );
    const card = page.locator(`#${id} .glass-card > .glass`).first();
    await page.waitForTimeout(900);
    const box = (await card.boundingBox())!;
    const x = Math.round(box.x);
    const y = Math.round(box.y);
    const lines = [
      { x: x - 12, y: y + 50, width: 24, height: 1 },
      { x: x + 90, y: y - 12, width: 1, height: 24 },
    ];
    const jumps: number[] = [];
    for (const clip of lines) {
      const line = await pixelLine(page, clip);
      // The rim against the background just outside it and the face inside.
      const beside = Math.max(line[8]!, line[18]!);
      jumps.push(Math.max(...line.slice(11, 15)) - beside);
    }
    expect(
      Math.max(...jumps),
      `${id}: a lit rim at the card's edge (left, top: ${jumps.join(", ")})`,
    ).toBeGreaterThan(30);
  }
});

/** Makes the page believe the browser has no WebGL 2. */
async function withoutWebGL2(page: Page) {
  await page.addInitScript(() => {
    type Get = (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) => RenderingContext | null;
    const proto = HTMLCanvasElement.prototype as unknown as {
      getContext: Get;
    };
    const get = Object.getOwnPropertyDescriptor(proto, "getContext")!
      .value as Get;
    proto.getContext = function (this: HTMLCanvasElement, type, ...rest) {
      return type === "webgl2" ? null : get.call(this, type, ...rest);
    };
  });
}

for (const theme of ["dark", "light"] as const) {
  test(`without WebGL 2 the glass is CSS over a still background, and readable (${theme})`, async ({
    page,
  }) => {
    await withoutWebGL2(page);
    await openHome(page, theme);
    await expect(page.locator("html")).not.toHaveClass(/gl-glass/);
    const card = page.locator("#experience .glass-card > .glass").first();
    expect(
      await card.evaluate((e) => getComputedStyle(e).backdropFilter),
    ).toMatch(/^blur\(/);
    const still = await page
      .locator(".backdrop-still")
      .evaluate((e) => getComputedStyle(e).backgroundImage);
    const picture = /url\("(.+?)"\)/.exec(still)?.[1] ?? "";
    const response = await page.request.get(picture);
    expect(response.headers()["content-type"]).toBe("image/webp");
    await page.addStyleTag({
      content:
        "html { scroll-behavior: auto !important } * { animation: none !important; transition: none !important }",
    });
    for (const selector of [
      "#top > div.relative > p",
      "#experience p.text-muted-foreground",
      "#experience h3 + p",
      "#hackathons p.text-muted-foreground",
      "#certifications p.text-muted-foreground",
    ]) {
      const result = await worstContrast(page, selector);
      expect(result, `probe ${selector} found text`).not.toBeNull();
      expect(result!.ratio, `${selector} (${theme})`).toBeGreaterThanOrEqual(
        result!.need,
      );
    }
  });
}

test("the background keeps moving while the page scrolls", async ({ page }) => {
  await withGPU(page);
  await openHome(page, "dark");
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important }",
  });
  await page.mouse.move(640, 400);
  const before = await draws(page);
  // Two seconds of steady wheel scrolling, down past the hero and on.
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, 90);
    await page.waitForTimeout(50);
  }
  // About thirty a second; a background held still while scrolling would
  // draw only in the odd gap between wheel turns.
  expect(
    (await draws(page)) - before,
    "frames drawn while scrolling",
  ).toBeGreaterThan(25);
});

test("a phone's background holds still while it is flicked along, and moves on when it slows", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    ...devices["iPhone 14"],
  });
  const page = await context.newPage();
  await withGPU(page);
  await openHome(page, "dark");
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important }",
  });
  /** Scrolls at this many px a second for a second, and counts the frames. */
  const scroll = (speed: number) =>
    page.evaluate(async (speed) => {
      const w = window as unknown as { draws: number };
      const from = window.scrollY;
      const start = performance.now();
      let before = 0;
      let t = 0;
      while (t < 1300) {
        t = performance.now() - start;
        // From when it is up to speed.
        if (t < 300) before = w.draws;
        window.scrollTo(0, from + (speed * t) / 1000);
        await new Promise((r) => requestAnimationFrame(r));
      }
      return w.draws - before;
    }, speed);
  // The sheets it turned on the way, and no more.
  expect(await scroll(2500), "frames drawn in a flick").toBeLessThan(8);
  await page.waitForTimeout(400);
  expect(await scroll(200), "in a slow scroll").toBeGreaterThan(8);
  const before = await draws(page);
  await page.waitForTimeout(1200);
  expect((await draws(page)) - before, "at rest").toBeGreaterThan(12);
  await context.close();
});

test("without a GPU the scene is a still picture, and costs nothing at rest", async ({
  page,
}) => {
  await countDraws(page);
  await openHome(page, "dark");
  await expect(page.locator("html")).toHaveClass(/gl-glass/);
  await expect(page.locator("html")).toHaveClass(/still-scene/);
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important }",
  });
  const card = page.locator("#experience .glass-card").first();
  await card.scrollIntoViewIfNeeded();
  // Past the picture's fade-in and the cards'.
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    const w = window as unknown as { painted: number };
    w.painted = 0;
    const proto = WebGL2RenderingContext.prototype;
    const draw = Reflect.get(proto, "drawArrays") as (
      ...args: number[]
    ) => void;
    proto.drawArrays = function (...args) {
      w.painted++;
      draw.apply(this, args);
    };
  });
  const painted = () =>
    page.evaluate(() => (window as unknown as { painted: number }).painted);
  await page.waitForTimeout(1500);
  expect(await painted(), "drawn at rest").toBe(0);

  // A card under the mouse moves its glass, over the background that is there.
  const before = await draws(page);
  await card.hover();
  await page.waitForTimeout(600);
  expect(await painted(), "glass drawn as the card moves").toBeGreaterThan(0);
  expect((await draws(page)) - before, "backgrounds drawn for it").toBe(0);
});

test("the scene draws less while frames come late, and stops if that is what it takes", () => {
  /**
   * Feeds it frames that take `ms(tier, frame)`, and says where it ends up.
   * A verdict is looked at again after a while.
   */
  const settle = (ms: (tier: number, frame: number) => number) => {
    const pace = createPace(2);
    let tier = 0;
    for (let i = 0; i < 1200; i++) {
      tier = pace.feed(ms(tier, i));
      if (i % 400 === 399) tier = pace.again();
    }
    return tier;
  };
  expect(
    settle(() => 16.7),
    "a fast device draws every frame",
  ).toBe(0);
  expect(
    settle((tier) => (tier === 0 ? 30 : 17)),
    "half the frames where that is enough",
  ).toBe(1);
  expect(
    settle((tier) => (tier < 2 ? 40 : 17)),
    "a still one where any drawing is too much",
  ).toBe(2);
  expect(
    settle((tier) => (tier < 2 ? 350 : 17)),
    "a still one where a frame takes ages",
  ).toBe(2);
  expect(
    settle(() => 33.3),
    "a phone saving power runs at 30 whatever is drawn, and keeps moving",
  ).toBeLessThan(2);
  expect(
    settle((_, frame) => (frame > 40 && frame < 65 ? 60 : 16.7)),
    "a fast one that was busy for a moment moves again",
  ).toBeLessThan(2);
  const pace = createPace(2);
  let tier = 0;
  for (let i = 0; i < 400; i++) tier = pace.feed(50, true);
  expect(tier, "a scroll that stutters only slows it").toBe(1);
});

test("every card follows the mouse, the stats, judging and footer cards too", async ({
  page,
}) => {
  await openHome(page, "dark");
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important }",
  });
  // Every card-shaped glass on the page sits in a box that drifts.
  const loose = await page
    .locator("main .glass.rounded-3xl, footer .glass.rounded-3xl")
    .evaluateAll(
      (els) =>
        els.filter((e) => !e.parentElement?.matches(".glass-card.glass-follow"))
          .length,
    );
  expect(loose, "cards that do not follow the mouse").toBe(0);

  const cards = {
    "a hackathon stat": page
      .locator("#hackathons ul.grid-cols-3 .glass-card")
      .first(),
    "judging and mentoring": page.locator("#hackathons .glass-card", {
      has: page.getByRole("heading", { name: "Judging & mentoring" }),
    }),
    "the footer": page.locator("footer .glass-card"),
  };
  for (const [name, card] of Object.entries(cards)) {
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeInViewport();
    const c = (await card.boundingBox())!;
    await page.mouse.move(c.x + 20, c.y + 20);
    await page.mouse.move(c.x + c.width - 40, c.y + 30, { steps: 3 });
    await expect
      .poll(
        () =>
          card.evaluate(
            (e) => new DOMMatrixReadOnly(getComputedStyle(e).transform).m41,
          ),
        { message: `${name} drifted toward the pointer` },
      )
      .toBeGreaterThan(1);
    await page.mouse.move(0, 0);
  }
});

for (const device of ["phone", "desktop"] as const) {
  test(`scrolling up and down fast never outruns the glass or moves what is on show (${device})`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      ...(device === "phone"
        ? { ...devices["iPhone 14"], defaultBrowserType: undefined }
        : { viewport: { width: 1440, height: 900 } }),
    });
    const page = await context.newPage();
    // The frames are counted out by hand below, 60 a second, and nothing is
    // painted, so the pace of the machine that runs the test is no matter.
    await withGPU(page);
    await openHome(page, "dark");
    await page.addStyleTag({
      content: "html { scroll-behavior: auto !important }",
    });
    const results = await page.evaluate(async () => {
      const real = window.requestAnimationFrame.bind(window);
      let queue: FrameRequestCallback[] = [];
      window.requestAnimationFrame = (f) => queue.push(f);
      await new Promise((r) => real(r));
      const sheets = [
        ...document.querySelectorAll<HTMLCanvasElement>("[data-ready] canvas"),
      ];
      const w = window as unknown as { bands: number };
      const out = [];
      let now = performance.now();
      for (const peak of [1500, 4000, 7000]) {
        // Swings of three views and back, `peak` px/s at their fastest.
        const swing = innerHeight * 1.5;
        const at = (ms: number) =>
          3000 + swing * Math.sin(((ms / 1000) * peak) / swing);
        const seen = sheets.map(() => "");
        const start = now;
        let bare = 0;
        let jumped = 0;
        let turns = -1;
        let heavy = 0;
        for (let i = 0; i < 360; i++) {
          now += 1000 / 60;
          window.scrollTo(0, at(now - start));
          const due = queue;
          queue = [];
          const { bands } = w;
          for (const f of due) f(now);
          if (i > 10 && w.bands - bands > 1) heavy++;
          // By the time this frame is seen, the browser has scrolled on.
          const past = at(now - start + 50) - window.scrollY;
          const shown = sheets
            .filter((c) => c.style.opacity === "1")
            .map((c) => c.getBoundingClientRect());
          // The first frames follow a jump from the last swing's end.
          const top = Math.max(past, -window.scrollY);
          let reach = top;
          for (const r of shown.sort((a, b) => a.top - b.top))
            if (r.top <= reach) reach = Math.max(reach, r.bottom);
          if (i > 10 && reach < top + innerHeight) bare++;
          sheets.forEach((c, k) => {
            const place = c.style.opacity === "1" ? c.style.transform : "";
            if (i > 10 && place && seen[k] && place !== seen[k]) jumped++;
            if (place && !seen[k]) turns++;
            seen[k] = place;
          });
        }
        // At an ordinary speed a new sheet is spread over several frames.
        const smooth = peak > 2000 || heavy < 2;
        out.push({ peak, bare, jumped, smooth, turned: turns > 2 });
      }
      return out;
    });
    for (const result of results)
      expect(result).toEqual({
        peak: result.peak,
        bare: 0,
        jumped: 0,
        smooth: true,
        turned: true,
      });
    await context.close();
  });
}

test("a card casts its drop shadow beside its glass, not from it", async ({
  page,
}) => {
  // In WebGL the scene draws the shadow; this is the CSS glass's.
  await withoutWebGL2(page);
  await openHome(page, "light");
  const card = page.locator("#experience .glass-card").first();
  const glass = card.locator(":scope > .glass");
  const own = await glass.evaluate((e) => getComputedStyle(e).boxShadow);
  expect(own).toContain("rgba(0, 0, 0, 0) 0px 0px 0px 0px");
  expect(own).not.toContain("28px 64px -28px");
  const cast = await card.evaluate(
    (e) => getComputedStyle(e, "::before").boxShadow,
  );
  expect(cast).toContain("28px 64px -28px");
});

test("glass fades in frosted: the reveal slides it, the glass fades itself", async ({
  page,
}) => {
  await openHome(page, "dark");
  // Slowed down, so the middle of the fade can be read.
  await page.addStyleTag({
    content:
      "html { scroll-behavior: auto !important } .reveal, .reveal *, .reveal *::before { transition-duration: 12s !important }",
  });
  const opacity = (el: Locator) =>
    el.evaluate((e) => Number(getComputedStyle(e).opacity));
  const midFade = async (el: Locator) => {
    const o = await opacity(el);
    expect(o).toBeGreaterThan(0);
    expect(o).toBeLessThan(1);
  };

  // A card: an ancestor below full opacity would cut its glass off from
  // the page behind it, so the reveal itself stays opaque.
  const card = page
    .locator("#community .reveal", { has: page.locator(".glass-card") })
    .first();
  await expect(card).toHaveAttribute("data-reveal", "pending");
  await card.scrollIntoViewIfNeeded();
  await expect(card).toHaveAttribute("data-reveal", "shown");
  await page.waitForTimeout(1500);
  expect(await opacity(card)).toBe(1);
  await midFade(card.locator(".glass-card > .glass"));
  // A heading with no glass in it still fades as a whole.
  const plain = page.locator("#community .reveal").filter({
    hasNot: page.locator(".glass"),
  });
  await expect(plain).toHaveAttribute("data-reveal", "shown");
  await midFade(plain);

  // A heading with a glass button: the text fades, and so does the button
  // by itself.
  const heading = page
    .locator("#projects .reveal", {
      has: page.getByRole("link", { name: "All repositories" }),
    })
    .first();
  await heading.scrollIntoViewIfNeeded();
  await expect(heading).toHaveAttribute("data-reveal", "shown");
  await page.waitForTimeout(1500);
  expect(await opacity(heading)).toBe(1);
  await midFade(heading.getByRole("heading", { level: 2 }).locator(".."));
  await midFade(heading.getByRole("link", { name: "All repositories" }));
});

test("the hero's looping animations hold still while it is out of view", async ({
  page,
}) => {
  await withGPU(page);
  await openHome(page, "dark");
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important }",
  });
  const hero = page.locator("#top");
  const tile = page.locator("#top .animate-float").first();
  const state = () =>
    tile.evaluate((e) => getComputedStyle(e).animationPlayState);
  await expect.poll(state).toBe("running");
  await page.evaluate(() =>
    document.querySelector("#projects")!.scrollIntoView(),
  );
  await expect(hero).toHaveAttribute("data-offscreen", "");
  await expect.poll(state).toBe("paused");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(hero).not.toHaveAttribute("data-offscreen", "");
  await expect.poll(state).toBe("running");
});

test("no lens is built while effects are paused, and one is once they resume", async ({
  page,
}) => {
  await withGPU(page);
  await openHome(page, "dark", { paused: true });
  const lenses = page.locator('svg filter[id^="lens-"]');
  await page.waitForTimeout(800);
  await expect(lenses).toHaveCount(0);
  await page.getByRole("button", { name: "Resume background effects" }).click();
  await expect.poll(() => lenses.count()).toBeGreaterThan(0);
});

test("a clicked nav link keeps the pill while the page scrolls to its section", async ({
  page,
}) => {
  await openHome(page, "dark");
  // Smooth scrolling stays on; only the pill's own glide is switched off,
  // so its position can be read at any moment.
  await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important }",
  });
  const nav = page.getByRole("navigation", { name: "Primary" });
  const pill = nav.locator('ul > li[aria-hidden="true"]');
  const link = nav.locator('ul a[href="#skills"]');
  const under = async () => {
    const a = (await link.boundingBox())!;
    const p = (await pill.boundingBox())!;
    return Math.abs(a.x - p.x) < 1.5 && Math.abs(a.width - p.width) < 1.5;
  };
  await link.hover();
  await expect.poll(under).toBe(true);
  await link.click();
  // The pointer leaves while the page is still on its way down.
  await page.mouse.move(640, 500);
  for (let i = 0; i < 8; i++) {
    expect(await under(), `pill under Skills, sample ${i}`).toBe(true);
    await page.waitForTimeout(60);
  }
  await expect(nav.locator('ul a[aria-current="location"]')).toHaveAttribute(
    "href",
    "#skills",
  );
  await expect.poll(under).toBe(true);
});

test("a chip keeps its tight line height when a section sets its text size", () => {
  expect(cn("text-xs leading-none", "text-[11px]")).toBe(
    "leading-none text-[11px]",
  );
});

test("every logo has a ghost mask", () => {
  const missing = readdirSync("public/logos")
    .filter((f) => /\.(webp|png|jpe?g)$/i.test(f))
    .filter(
      (f) =>
        !existsSync(`public/logos/ghost/${f.replace(/\.[^.]+$/, ".webp")}`),
    );
  expect(missing, "logos without a mask: run `npm run ghost-logos`").toEqual(
    [],
  );
});

test("the nav pill follows the pointer and flows back to the current section", async ({
  page,
}) => {
  await openHome(page, "dark");
  await page.addStyleTag({
    content:
      "html { scroll-behavior: auto !important } *, *::before, *::after { transition: none !important }",
  });
  await page.evaluate(() =>
    document.querySelector("#projects")!.scrollIntoView(),
  );
  const nav = page.getByRole("navigation", { name: "Primary" });
  const current = nav.locator('ul a[aria-current="location"]');
  await expect(current).toHaveAttribute("href", "#projects");
  const pill = nav.locator('ul > li[aria-hidden="true"]');
  const under = async (link: string) => {
    const a = (await nav.locator(`ul a[href="${link}"]`).boundingBox())!;
    const p = (await pill.boundingBox())!;
    return Math.abs(a.x - p.x) < 1.5 && Math.abs(a.width - p.width) < 1.5;
  };
  await expect.poll(() => under("#projects")).toBe(true);

  await nav.locator('ul a[href="#skills"]').hover();
  await expect.poll(() => under("#skills")).toBe(true);
  await page.mouse.move(640, 500);
  await expect.poll(() => under("#projects")).toBe(true);
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`cards, buttons and the hero tiles follow the mouse only when motion is welcome (${reducedMotion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    // The tiles stay put where the scene stands still.
    await withGPU(page);
    await openHome(page, "dark");
    const moves = reducedMotion === "no-preference";

    // The hero's tiles drift against the pointer.
    const tile = page.locator("#top .glass-tile").first();
    await page.mouse.move(100, 100);
    await page.waitForTimeout(1200);
    const before = await tile.evaluate((e) => getComputedStyle(e).translate);
    await page.mouse.move(1180, 700);
    await page.waitForTimeout(1200);
    const after = await tile.evaluate((e) => getComputedStyle(e).translate);
    expect(after !== before, "the tile drifted").toBe(moves);

    // The hero button leans toward the pointer.
    const button = page.getByRole("link", { name: /View projects/ });
    const b = (await button.boundingBox())!;
    await page.mouse.move(b.x + b.width - 24, b.y + b.height / 2);
    await page.waitForTimeout(300);
    const pulled = await button.evaluate((e) => e.style.transform !== "");
    expect(pulled, "the button followed").toBe(moves);

    // A card drifts toward the pointer.
    await page.evaluate(() =>
      document
        .querySelector("#projects")!
        .scrollIntoView({ behavior: "instant" }),
    );
    // The drift is on the box around the glass (see GlassCard).
    const card = page.locator("#projects .glass-card").first();
    const c = (await card.boundingBox())!;
    await page.mouse.move(c.x + c.width - 40, c.y + 40, { steps: 3 });
    await page.waitForTimeout(500);
    const shift = await card.evaluate(
      (e) => new DOMMatrixReadOnly(getComputedStyle(e).transform).m41,
    );
    expect(Math.abs(shift) > 1, "the card drifted").toBe(moves);
  });
}

test("the old project pages are gone and their addresses lead to the projects section", async ({
  page,
  request,
}) => {
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.ok()).toBeTruthy();
  const locs = [...(await sitemap.text()).matchAll(/<loc>([^<]*)<\/loc>/g)];
  expect(locs).toHaveLength(1);
  expect(new URL(locs[0]![1]!).pathname).toBe("/");

  const old = await request.get("/projects/agent2", { maxRedirects: 0 });
  expect(old.status()).toBe(308);
  expect(old.headers().location).toBe("/#projects");

  await openHome(page, "dark");
  await expect(page.locator('a[href^="/projects"]')).toHaveCount(0);
});

test("the footer links the email address and the phone number", async ({
  page,
}) => {
  await openHome(page, "dark");
  const footer = page.locator("footer");
  const email = footer.locator('a[href^="mailto:"]');
  await expect(email).toHaveCount(1);
  expect(await email.getAttribute("href")).toBe(
    `mailto:${(await email.textContent())!.trim()}`,
  );
  const phone = footer.locator('a[href^="tel:"]');
  await expect(phone).toHaveCount(1);
  expect(await phone.getAttribute("href")).toMatch(/^tel:\+\d{11}$/);

  // The narrowest width at which the contact block sits beside the link
  // columns: every link stays on one line with its icon at full size.
  await page.setViewportSize({ width: 768, height: 800 });
  const squeezed = await footer.locator("ul a").evaluateAll((links) =>
    links
      .filter((a) => {
        const icon = a.querySelector("svg");
        const text = document.createRange();
        text.selectNodeContents(a);
        return (
          text.getBoundingClientRect().height > 30 ||
          (icon !== null && icon.getBoundingClientRect().width < 13.9)
        );
      })
      .map((a) => a.textContent),
  );
  expect(squeezed, "footer links that wrap or shrink at 768px").toEqual([]);
});

test("the footer carries the 613 Webring, which finds this site by its origin", async ({
  page,
}) => {
  await openHome(page, "dark");
  const ring = page.getByRole("navigation", { name: "613 Webring" });
  const hops = [
    ["Previous site in the ring", "prev"],
    ["Random site in the ring", "random"],
    ["Next site in the ring", "next"],
  ] as const;
  for (const [name, dir] of hops) {
    const href = await ring.getByRole("link", { name }).getAttribute("href");
    const url = new URL(href!);
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://www.613webring.ca/nav",
    );
    expect(url.searchParams.get("dir")).toBe(dir);
    // The ring matches members by origin, as its own widget sends it.
    expect(url.searchParams.get("site")).toBe("https://jeremy-friesen.com");
  }
  const home = ring.getByRole("link", { name: "613 Webring", exact: true });
  await expect(home).toHaveAttribute("href", "https://www.613webring.ca");
  await expect(home).toHaveAttribute("target", "_blank");
  await expect(home).toHaveAttribute("rel", /noopener/);

  // The ring's mark is a ghost until its link is hovered or focused.
  const mark = home.locator("img");
  await expect(mark).toHaveCSS("opacity", "0");
  await home.hover();
  await expect(mark).toHaveCSS("opacity", "1");
  await page.mouse.move(0, 0);
  await expect(mark).toHaveCSS("opacity", "0");
  await ring.getByRole("link", { name: "Previous site in the ring" }).focus();
  await page.keyboard.press("Tab");
  await expect(home).toBeFocused();
  await expect(mark).toHaveCSS("opacity", "1");
  await home.blur();

  // The bottom line of the footer: the ring between the copyright and the
  // source link once there is room (1024px), on a row of its own before
  // that, and never wrapped or spilling out of the footer.
  for (const width of [320, 768, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const layout = await ring.evaluate((nav) => {
      const bar = nav.parentElement!.getBoundingClientRect();
      const [copy, ringBox, source] = [...nav.parentElement!.children].map(
        (e) => e.getBoundingClientRect(),
      );
      return {
        copyLines: Math.round(copy!.height / 24),
        ringHeight: ringBox!.height,
        spill: ringBox!.right - bar.right,
        oneRow:
          Math.abs(
            ringBox!.top + ringBox!.height / 2 - (copy!.top + copy!.height / 2),
          ) < 2 &&
          Math.abs(
            source!.top + source!.height / 2 - (copy!.top + copy!.height / 2),
          ) < 2,
        gaps: [ringBox!.left - copy!.right, source!.left - ringBox!.right],
      };
    });
    expect(layout.copyLines, `copyright lines at ${width}px`).toBe(1);
    expect(layout.ringHeight, `ring height at ${width}px`).toBeLessThan(50);
    expect(layout.spill, `ring spill at ${width}px`).toBeLessThanOrEqual(0);
    expect(layout.oneRow, `one row at ${width}px`).toBe(width >= 1024);
    if (width >= 1024)
      for (const gap of layout.gaps)
        expect(
          gap,
          `room beside the ring at ${width}px`,
        ).toBeGreaterThanOrEqual(24);
  }
});

test("every profile is linked from the bar, the phone menu and the footer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openHome(page, "dark");
  // The profiles search engines are told about (Person.sameAs in the JSON-LD).
  const profiles = await page
    .locator('script[type="application/ld+json"]')
    .evaluate((script) => {
      const data = JSON.parse(script.textContent ?? "{}") as {
        "@graph": { "@type": string; sameAs?: string[] }[];
      };
      return data["@graph"].find((n) => n["@type"] === "Person")?.sameAs ?? [];
    });
  expect(profiles.some((url) => url.startsWith("https://x.com/"))).toBe(true);

  const nav = page.getByRole("navigation", { name: "Primary" });
  for (const url of profiles) {
    await expect(nav.locator(`a[href="${url}"]`)).toBeVisible();
    // Twice in the footer: the icon row and the "Elsewhere" column.
    await expect(page.locator(`footer a[href="${url}"]`).first()).toBeVisible();
  }

  // The narrowest phone: the menu's last row may wrap but must not spill.
  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.locator("#mobile-menu");
  for (const url of profiles) {
    await expect(menu.locator(`a[href="${url}"]`)).toBeVisible();
  }
  const spill = await menu.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return Math.max(
      ...[...el.querySelectorAll("a")].map(
        (a) => a.getBoundingClientRect().right - box.right,
      ),
    );
  });
  expect(spill, "menu links stay inside the menu").toBeLessThanOrEqual(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`every piece of text holds WCAG AAA contrast (${theme})`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await openHome(page, theme, { paused: true });
    await page.addStyleTag({
      content:
        "html { scroll-behavior: auto !important } *, *::before, *::after { animation: none !important; transition: none !important }",
    });
    await page.getByRole("button", { name: /Show \d+ more projects/ }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());

    const short = new Set<string>();
    let measured = 0;
    const { height } = page.viewportSize()!;
    const end = await page.evaluate(
      () => document.documentElement.scrollHeight - innerHeight,
    );
    // One link of the bar is always hovered: with its pill it is harder to read.
    const links = page.locator('nav[aria-label="Primary"] ul a');
    const count = await links.count();
    // A screen at a time, less what the navbar covers.
    for (let top = 0, n = 0; ; top += height - 120, n++) {
      await page.evaluate((y) => scrollTo(0, y), Math.min(top, end));
      await links.nth(n % count).hover();
      await page.waitForFunction(() =>
        [...document.querySelectorAll('[data-reveal="pending"]')].every((e) => {
          const r = e.getBoundingClientRect();
          return r.bottom < 0 || r.top > innerHeight * 0.8;
        }),
      );
      // The scene has followed.
      await page.waitForTimeout(250);
      for (const { text, ratio, need } of await contrastInView(page)) {
        measured++;
        if (ratio < need)
          short.add(`${text}: ${ratio.toFixed(2)}, needs ${need}`);
      }
      if (top >= end) break;
    }
    expect(measured, "text was found all the way down").toBeGreaterThan(200);
    expect([...short], `text short of AAA (${theme})`).toEqual([]);
  });

  test(`logos are ghosts until their card is hovered, and stay readable (${theme})`, async ({
    page,
  }) => {
    await openHome(page, theme);
    await page.addStyleTag({
      content:
        "html { scroll-behavior: auto !important } *, *::before, *::after { transition: none !important }",
    });
    const card = page.locator("#community .glass").first();
    await card.scrollIntoViewIfNeeded();
    const mark = card.locator(".ghost-tile > span").first();
    const logo = card.locator(".ghost-tile img").first();
    // At rest: only the mark, painted from its ghost mask.
    await expect(logo).toHaveCSS("opacity", "0");
    await expect(mark).toHaveCSS("opacity", "1");
    expect(await mark.evaluate((e) => getComputedStyle(e).maskImage)).toContain(
      "/logos/ghost/",
    );
    // Hovered: the logo in its own colours.
    await card.hover();
    await expect(logo).toHaveCSS("opacity", "1");
    await expect(mark).toHaveCSS("opacity", "0");
    await page.mouse.move(0, 0);
    await expect(logo).toHaveCSS("opacity", "0");

    // A ghost is decorative (the name is beside it), but a monogram is still
    // letters, and holds what other text does.
    // It keeps to that when its card is hovered.
    const monogram = "#certifications .ghost-tile:not(:has(svg))";
    for (const state of ["at rest", "hovered"]) {
      // Forced: the card's link lies over it.
      if (state === "hovered") await page.hover(monogram, { force: true });
      const result = await worstContrast(page, monogram);
      expect(result, "a monogram was measured").not.toBeNull();
      expect(
        result!.ratio,
        `ghost monogram ${state} (${theme})`,
      ).toBeGreaterThanOrEqual(result!.need);
    }
  });

  test(`nav links stay readable over the project screenshots (${theme})`, async ({
    page,
  }) => {
    // The background holds a still frame, as with the site's own toggle:
    // drawing it in software took this past its minute on a busy CI runner.
    // The links over the background itself are in the test above.
    await openHome(page, theme, { paused: true });
    await expect(page.locator("html")).toHaveClass(/reduce-effects/);
    await page.addStyleTag({
      content:
        "html { scroll-behavior: auto !important } *, *::before, *::after { animation: none !important; transition: none !important }",
    });
    // The bar loads clear and frosts over once screenshots are underneath.
    const frost = page.locator(
      'nav[aria-label="Primary"] > span[aria-hidden="true"]',
    );
    await expect(frost).toHaveCSS("opacity", "0");

    await page.getByRole("button", { name: /Show \d+ more projects/ }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());

    // One scroll position per row of cards: its screenshots centred behind the bar.
    const stops = await page.evaluate(() => {
      const bar = document
        .querySelector('nav[aria-label="Primary"]')!
        .getBoundingClientRect();
      const tops = new Set<number>();
      for (const img of document.querySelectorAll("#projects .grid img")) {
        const r = img.getBoundingClientRect();
        if (r.height === 0) continue;
        tops.add(
          Math.round(
            scrollY + r.top + r.height / 2 - (bar.top + bar.height / 2),
          ),
        );
      }
      return [...tops];
    });
    expect(stops.length).toBeGreaterThan(2);

    for (const top of stops) {
      await page.evaluate((y) => scrollTo(0, y), top);
      // Lazy screenshots: measure once the ones in view have arrived.
      await page.waitForFunction(() =>
        [...document.querySelectorAll("#projects .grid img")].every((img) => {
          const r = img.getBoundingClientRect();
          const inView = r.height > 0 && r.bottom > 0 && r.top < innerHeight;
          return !inView || (img as HTMLImageElement).complete;
        }),
      );
      await expect(frost).toHaveCSS("opacity", "1");
      const result = await worstContrast(page, 'nav[aria-label="Primary"] ul');
      expect(result, "the nav links were measured").not.toBeNull();
      expect(
        result!.ratio,
        `nav links at scrollY ${top} (${theme})`,
      ).toBeGreaterThanOrEqual(result!.need);
      // The probe must not have moved the page off the row being measured.
      expect(await page.evaluate(() => Math.round(scrollY))).toBe(top);

      // Hovered, the section's own link is the hardest case: its pill (and in
      // light the bar's glow) sits between the text and the glass.
      const link = 'nav[aria-label="Primary"] ul a[href="#projects"]';
      await page.hover(link);
      const hovered = await worstContrast(page, link);
      expect(hovered, "the hovered link was measured").not.toBeNull();
      expect(
        hovered!.ratio,
        `hovered Projects link at scrollY ${top} (${theme})`,
      ).toBeGreaterThanOrEqual(hovered!.need);
      await page.mouse.move(0, 700);
    }
  });
}
