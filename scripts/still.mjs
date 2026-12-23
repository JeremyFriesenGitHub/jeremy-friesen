/**
 * Makes public/backdrop/{dark,light}.webp, the still that shows before the
 * moving background starts and where WebGL 2 is missing: the scene's own
 * first frame, photographed from the built site.
 *
 *   npm run build && npm run start   (in another terminal)
 *   npm run still [-- http://localhost:3000]
 *
 * Run it again after changing the background (src/lib/glass/field.ts).
 * PLAYWRIGHT_CHROMIUM_PATH points at a Chromium to use, as in the tests.
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const url = process.argv[2] ?? "http://localhost:3000";
const out = new URL("../public/backdrop/", import.meta.url).pathname;
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH ?? undefined,
  args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});
for (const theme of ["dark", "light"]) {
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 2,
  });
  await page.addInitScript((theme) => {
    localStorage.setItem("theme", theme);
    // Paused from the start, the scene holds its first frame.
    localStorage.setItem("effects", "reduced");
    // And drawn at full resolution, whatever is drawing it.
    const proto = WebGL2RenderingContext.prototype;
    const get = proto.getParameter;
    proto.getParameter = function (name) {
      return name === 0x9246 ? "GPU" : get.call(this, name);
    };
  }, theme);
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector("[data-ready] canvas", { state: "attached" });
  await page.addStyleTag({
    content: "header, main, footer { visibility: hidden !important }",
  });
  await page.waitForTimeout(1500);
  const png = await page.screenshot({ type: "png" });
  const { size } = await sharp(png)
    .webp({ quality: 82, effort: 6 })
    .toFile(`${out}${theme}.webp`);
  console.log(`${theme}.webp ${(size / 1024).toFixed(0)} KB`);
  await page.close();
}
await browser.close();
