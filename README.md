# jeremy-friesen.com

Personal portfolio of Jeremy Friesen, Computer Science student at Carleton University.
Live at [jeremy-friesen.com](https://jeremy-friesen.com).

## Stack

- **Next.js 16** (App Router, Turbopack) on **React 19** and **TypeScript**
- **Tailwind CSS v4** with a CSS-first design system (`src/app/globals.css`)
- No animation library: scroll reveals, the hero word rotation and magnetic hover are
  CSS transitions/keyframes driven by one `IntersectionObserver` and a few pointer handlers
- A **WebGL 2** scene for the moving background and the glass panels that bend it, with
  a still image and CSS glass as the fallback
- Hosted on **Vercel**; CI on GitHub Actions (`npm ci`, lint, typecheck, build, Playwright smoke tests, audit)

## Local development

```bash
npm install
npm run dev        # http://localhost:3000
```

Other scripts:

```bash
npm run check      # eslint + tsc --noEmit (CI runs this and then `npm run build`)
npm run build      # production build
npm run preview    # build, then serve the production build
npm run test:smoke # Playwright against the production build (run `npm run build` first)
npm run still      # redraw the fallback image after changing the background
npm run share-images # redraw the icons and the link preview after a change of look
npm run format:write
```

The smoke tests (`tests/`) start `next start` themselves and check that the
pages render, the background and the glass draw (and fall back without WebGL 2),
the projects grid expands, the old project page addresses redirect to the
projects section, and every piece of text holds WCAG AAA contrast in both themes. They need Chromium: `npx playwright install chromium`
once, or point `PLAYWRIGHT_CHROMIUM_PATH` at an existing one.

## Content

All copy and links live in `src/data/`:

| File                | What it drives                                             |
| ------------------- | ---------------------------------------------------------- |
| `social-links.ts`   | Profile, contact details, nav items, socials               |
| `experience.ts`     | Timeline entries                                           |
| `projects.ts`       | "Selected work" bento grid (images in `public/images`)     |
| `hackathons.ts`     | Hackathon submissions, awards, judging, mentoring, stats   |
| `community.ts`      | Club and team roles (CAIS, Blackbird UAV, cuHacking, CCSS) |
| `skills.ts`         | Skill categories and icon mapping                          |
| `certifications.ts` | Certifications and their credential links                  |
| `accents.ts`        | The colours the cards' icons and tints are picked from     |

## Design notes

- **Theme:** `html.dark` toggles dark mode; the choice is persisted in `localStorage`
  and otherwise follows the OS. An inline script in `layout.tsx` applies it before
  first paint, and the toggle uses the View Transitions API where available.
- **Type and colour:** one typeface, Source Sans 3 (`layout.tsx`), one text colour per
  theme with a softer second, and one accent, all in `globals.css`. Text of every size
  holds WCAG AAA contrast (7:1, or 4.5:1 for large type) in both themes. The cards'
  colours in `accents.ts` are for icons and tints, not for text.
- **Glass:** give an element the `glass-pane` class and the scene draws a slab of glass
  under it: rounded edges that bend and split the background, a frosted face, and a
  rim that catches the light. Small panes on a card (chips, logo tiles) are clear beads
  of it. It works in every browser with WebGL 2, Safari and phones included. Without it
  the element keeps its CSS look (`.glass` and friends in `globals.css`). The face is
  held to a brightness that text stays readable on (`readable` in
  `src/lib/glass/shaders.ts`), which is tuned together with the text colours. Change one
  and run the smoke tests, which measure every glyph. The navbar
  uses `backdrop-filter` instead, because page content passes under it.
- **Background:** folded satin, drawn by the GLSL in `src/lib/glass/field.ts`.
  `src/lib/glass/scene.ts` runs it. Background and glass are one picture on a canvas
  that lies in the page and is longer than the view, so the browser scrolls it like an
  image and nothing trembles on a phone. A second canvas takes over, already drawn,
  before the first runs out. The picture is always as fine as the screen: its soft parts
  are drawn small and enlarged, and everything near a crisp edge at full size. It moves
  60 times a second, 30 while the page scrolls, and holds while a phone is flicked along.
  When frames run late it is drawn less often, never softer, and holds still if that isn't
  enough, without a GPU, for reduced motion or the pause button. It stops when the tab is
  hidden.
- **Icons:** the sections draw their icons from one SVG sprite, served at
  `/icons.svg` by `src/app/icons.svg/route.ts` and placed with `<use>` by
  `components/ui/icon.tsx`. Add an icon to `src/lib/icons.ts` (it is still
  `react-icons` data) and use it by name. The hero, navbar and theme toggle
  inline theirs, so nothing above the fold waits for the sprite.
- **Security headers** (CSP, HSTS, COOP/CORP, Permissions-Policy) are set in
  `next.config.js`.
- **Search:** the title and description come from `meta` in `src/data/copy.ts`.
  `src/app/sitemap.ts` and `src/app/robots.ts` serve `/sitemap.xml` and
  `/robots.txt`, `src/app/page.tsx` carries the structured data (site, profile
  page, person), and `opengraph-image.jpg` in `src/app` is the link preview.

## Project structure

```
├── .github/workflows/ci.yml
├── public/images/               # optimised WebP assets
├── public/backdrop/             # the background as a still, made by `npm run still`
├── src/
│   ├── app/                     # layout, page, not-found, globals.css, metadata routes, icons, icons.svg
│   ├── components/
│   │   ├── background/          # the canvases for the background and the glass
│   │   ├── effects/             # magnetic hover
│   │   ├── sections/            # hero, experience, community, projects, hackathons, skills, certifications, footer, rotating-word
│   │   ├── ui/                  # glass-card, glass-button, chip, icon, reveal, section, section-heading, theme-toggle, year
│   │   └── navbar.tsx
│   ├── data/                    # all site content
│   ├── hooks/                   # use-theme, use-active-section, use-pointer-glow
│   ├── lib/                     # cn(), site constants, the icon registry and sprite, glass/ (shaders and scene)
│   └── env.js                   # validated environment variables
├── eslint.config.js
├── next.config.js
├── postcss.config.js
├── prettier.config.js
└── tsconfig.json
```

## Environment

| Variable               | Purpose                                      | Default                      |
| ---------------------- | -------------------------------------------- | ---------------------------- |
| `NEXT_PUBLIC_SITE_URL` | Canonical origin for metadata/sitemap/robots | `https://jeremy-friesen.com` |

## Contributing

Issues and pull requests are welcome. `main` is protected: open a PR and let the
CI workflow's `check` job run. After changing dependencies, regenerate the lockfile
with `npx npm@10 install --package-lock-only` so it stays compatible with the npm
that ships with Node 22 in CI.

## License

MIT, see [LICENSE](LICENSE).
