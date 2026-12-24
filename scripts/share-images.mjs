/**
 * Makes the pictures of the site that show elsewhere, all in src/app:
 *
 *   favicon.ico, apple-icon.png               from icon.svg
 *   opengraph-image.jpg, twitter-image.jpg    the link preview
 *
 *   npm run build && npm run start   (in another terminal)
 *   npm run share-images [-- http://localhost:3000]
 *
 * The preview is photographed from the built site, in its dark theme: its
 * background, glass, type and colours, with a card of its own. Run it again
 * after changing any of those, or icon.svg.
 * PLAYWRIGHT_CHROMIUM_PATH points at a Chromium to use, as in the tests.
 */
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const url = process.argv[2] ?? "http://localhost:3000";
const app = new URL("../src/app/", import.meta.url);

const icon = await readFile(new URL("icon.svg", app), "utf8");
const draw = (svg, size) =>
  sharp(Buffer.from(svg), { density: (72 * size * 4) / 64 })
    .resize(size, size)
    .png({ compressionLevel: 9 });

/** An .ico is a list of sizes followed by a PNG of each. */
async function ico(sizes) {
  const pngs = await Promise.all(sizes.map((s) => draw(icon, s).toBuffer()));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(pngs[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += pngs[i].length;
  });
  return Buffer.concat([head, ...pngs]);
}
await writeFile(new URL("favicon.ico", app), await ico([16, 32, 48]));

// iOS cuts the corners itself, so the tile runs to the edge without its
// outline.
const full = icon
  .replace('viewBox="0 0 64 64"', 'viewBox="2 2 60 60"')
  .replace(/<rect x="2\.5".*?\/>/, "")
  .replaceAll(' rx="16"', "");
await writeFile(
  new URL("apple-icon.png", app),
  await draw(full, 180).flatten({ background: "#14234f" }).toBuffer(),
);

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH ?? undefined,
  args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({
  viewport: { width: 1200, height: 630 },
  deviceScaleFactor: 2,
});
await page.addInitScript(() => {
  localStorage.setItem("theme", "dark");
  // Paused from the start, the scene holds its first frame.
  localStorage.setItem("effects", "reduced");
});
// Any address that isn't a page: a single glass card on the background.
await page.goto(new URL("/share-image", url).href, {
  waitUntil: "networkidle",
});
await page.waitForSelector("[data-ready] canvas", { state: "attached" });
await page.addStyleTag({
  content: `
    main { padding: 0 !important; min-height: 630px !important }
    main > .glass-card { width: 1060px; max-width: none; height: 458px }
    main .glass { padding: 0 60px !important; text-align: left;
      display: flex; flex-direction: column; justify-content: center }
    main .glass > * { margin: 0 }
    .tile { display: flex; align-items: center; gap: 18px; font-size: 26px;
      font-weight: 600; color: var(--primary-strong) }
    .name { margin: 34px 0 30px -4px !important; font-size: 122px;
      line-height: 1; font-weight: 600; letter-spacing: -0.025em }
    .name span { color: var(--primary) }
    .study { font-size: 36px; line-height: 1.3; font-weight: 500 }
    .focus { margin-top: 6px !important; font-size: 28px; line-height: 1.4;
      color: var(--muted-foreground) }
    .site { margin-top: 6px !important; font-size: 23px; line-height: 1.4;
      color: var(--primary-strong) }`,
});
await page.evaluate((icon) => {
  document.querySelector("main .glass").innerHTML = `
    <div class="tile">${icon.replace('width="64" height="64"', 'width="66" height="66"')}Portfolio</div>
    <h1 class="name">Jeremy <span>Friesen</span></h1>
    <p class="study">Computer Science @ Carleton University</p>
    <p class="focus">Security · Cloud &amp; DevOps · AI / ML · Data Science</p>
    <p class="site">jeremy-friesen.com</p>`;
}, icon);
await page.waitForTimeout(1500);
const preview = await sharp(await page.screenshot({ type: "png" }))
  .resize(1200, 630)
  // Some apps skip a preview of more than a few hundred KB.
  .jpeg({ quality: 90, chromaSubsampling: "4:4:4", mozjpeg: true })
  .toBuffer();
await browser.close();
for (const name of ["opengraph-image.jpg", "twitter-image.jpg"])
  await writeFile(new URL(name, app), preview);
console.log(`preview ${(preview.length / 1024).toFixed(0)} KB`);
