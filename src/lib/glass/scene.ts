import { createPace } from "./pace";
import {
  BLUR_FRAG,
  FIELD_FRAG,
  FULL_VERT,
  MAX_DROPS,
  PANE_FRAG,
  PANE_VERT,
} from "./shaders";

/**
 * The moving background and every pane of glass on the page, drawn in WebGL.
 *
 * Browsers can only blur what is behind an element. Chromium can also bend
 * it (an SVG filter as a backdrop-filter), but Safari and Firefox can't, so
 * glass made with CSS is flat frost there. Here the glass is a shader over a
 * background the scene draws itself, so it bends, splits and catches the
 * light the same way in every browser, on a phone too, and no element on
 * the page needs a backdrop-filter that the browser redraws each frame.
 *
 * Two canvases, two contexts:
 *
 *  - `backdrop` is fixed to the viewport and shows the background.
 *  - `panes` lies in the page, scrolls with it, and draws the glass under
 *    each `.glass-pane` element. Browsers scroll ahead of scripts; as this
 *    canvas moves with the page by itself, a pane never slides off its text.
 *    It is taller than the viewport and moves along when the view nears its
 *    end. It draws the background again, small, to have something to bend.
 *
 * A page element is glass by having the class; nothing is registered. Each
 * frame reads where the panes are, so hovers, drifts, reveals and layout
 * changes need no wiring either.
 */

const PANE_CLASS = "glass-pane";

/** Extra canvas above and below the viewport, as a share of its height. */
const MARGIN = 0.3;

/** The background moves up by this share of the scroll. */
const PARALLAX = 0.12;

/**
 * The background's own time, in seconds: where it starts (a moment with a
 * good composition), how fast it runs, and how much faster at most while
 * the page is being scrolled, which stirs it.
 */
const START = 10;
const SPEED = 1.3;
const STIR = 1.6;

/** Quiet time after which a paused scene stops looking for changes, in ms. */
const REST = 1200;

const FRAME_MS = 1000 / 60;

/**
 * Frames closer together than this are skipped: a 120 Hz display draws every
 * other one, while 75 and 90 Hz ones, which have no such half, draw them all.
 */
const MIN_GAP_MS = 9.5;

/** Ring speed (px/s) and life (s) of a ripple. */
const RING_SPEED = 230;
const RING_LIFE = 2.4;

/**
 * Drawing resolution, best first: buffer pixels per CSS pixel for the
 * background, for the glass (both also capped by the display's own) and for
 * the copy of the background that the glass bends.
 */
const TIERS = [
  { field: 1.25, pane: 2, bend: 0.6 },
  { field: 0.8, pane: 1.5, bend: 0.5 },
  { field: 0.5, pane: 1, bend: 0.35 },
  { field: 0.3, pane: 1, bend: 0.25 },
] as const;

/**
 * Where the processor draws, for want of a GPU, the page needs it too: a
 * softer picture, and fewer frames of it.
 */
const SOFTWARE = { field: 0.3, pane: 0.6, bend: 0.25 } as const;
const SOFTWARE_GAP_MS = 45;

/** Largest drawing buffers, in pixels: a 4K screen gets a softer picture. */
const MAX_FIELD_PIXELS = 2_600_000;
const MAX_PANE_PIXELS = 7_000_000;

/** Radius of the frost, as a standard deviation in CSS pixels. */
const FROST = 9;

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

interface Program {
  /** Whether it can be used without waiting for the compiler. */
  ready: () => boolean;
  /** Throws if it didn't compile. */
  check: () => void;
  use: () => void;
  loc: (name: string) => WebGLUniformLocation | null;
}

function createContext(canvas: HTMLCanvasElement, alpha: boolean) {
  const gl = canvas.getContext("webgl2", {
    alpha,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: "low-power",
  });
  if (!gl) throw new Error("WebGL 2 is not available");
  // One quad, 0 to 1 on both axes, for every pass.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return gl;
}

/** Hands a program to the compiler. Asking how it went would wait for it. */
function createProgram(
  gl: WebGL2RenderingContext,
  vert: string,
  frag: string,
): Program {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const program = gl.createProgram();
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vert],
    [gl.FRAGMENT_SHADER, frag],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("createShader failed");
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  const locations = new Map<string, WebGLUniformLocation | null>();
  return {
    ready: () =>
      !parallel ||
      gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR) !== false,
    check: () => {
      if (gl.getProgramParameter(program, gl.LINK_STATUS)) return;
      const logs = (gl.getAttachedShaders(program) ?? [])
        .map((s) => gl.getShaderInfoLog(s))
        .join("\n");
      throw new Error(`${gl.getProgramInfoLog(program)}\n${logs}`);
    },
    use: () => gl.useProgram(program),
    loc: (name) => {
      let l = locations.get(name);
      if (l === undefined) {
        l = gl.getUniformLocation(program, name);
        locations.set(name, l);
      }
      return l;
    },
  };
}

function createTarget(gl: WebGL2RenderingContext): Target {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
  const fbo = gl.createFramebuffer();
  return { tex, fbo, w: 0, h: 0 };
}

function sizeTarget(
  gl: WebGL2RenderingContext,
  target: Target,
  w: number,
  h: number,
) {
  if (target.w === w && target.h === h) return;
  target.w = w;
  target.h = h;
  gl.bindTexture(gl.TEXTURE_2D, target.tex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    w,
    h,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    null,
  );
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    target.tex,
    0,
  );
}

/** Whether a GPU draws this, or the processor pretending to be one. */
function isSoftware(gl: WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(
    gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
  );
  return /swiftshader|llvmpipe|softpipe|basic render|software/i.test(name);
}

export interface SceneOptions {
  backdrop: HTMLCanvasElement;
  panes: HTMLCanvasElement;
}

/**
 * Sets the scene up and sends its shaders to the compiler. Throws where
 * WebGL 2 is missing. Once `ready` (compiling can take a slow machine a
 * second, off the main thread if nobody asks for the result), `start` draws
 * the first frame, runs the scene, and returns its undo.
 */
export function prepareScene({ backdrop, panes: paneCanvas }: SceneOptions): {
  ready: () => boolean;
  start: () => () => void;
} {
  const back = createContext(backdrop, false);
  const front = createContext(paneCanvas, true);

  const backField = createProgram(back, FULL_VERT, FIELD_FRAG);
  const frontField = createProgram(front, FULL_VERT, FIELD_FRAG);
  const blur = createProgram(front, FULL_VERT, BLUR_FRAG);
  const pane = createProgram(front, PANE_VERT, PANE_FRAG);
  const programs = [backField, frontField, blur, pane];
  return {
    ready: () => programs.every((p) => p.ready()),
    start: () => {
      for (const p of programs) p.check();
      return runScene({
        backdrop,
        paneCanvas,
        back,
        front,
        backField,
        frontField,
        blur,
        pane,
      });
    },
  };
}

function runScene({
  backdrop,
  paneCanvas,
  back,
  front,
  backField,
  frontField,
  blur,
  pane,
}: {
  backdrop: HTMLCanvasElement;
  paneCanvas: HTMLCanvasElement;
  back: WebGL2RenderingContext;
  front: WebGL2RenderingContext;
  backField: Program;
  frontField: Program;
  blur: Program;
  pane: Program;
}): () => void {
  const root = document.documentElement;
  const sharp = createTarget(front);
  const frost = createTarget(front);
  const half = createTarget(front);
  front.blendFunc(front.ONE, front.ONE_MINUS_SRC_ALPHA);

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  /** Asked for by the visitor: glass that lets hardly anything through. */
  const wantSolid = matchMedia(
    "(prefers-reduced-transparency: reduce), (prefers-contrast: more)",
  );
  /** Still: the background holds a frame. The glass still tracks the page. */
  const isStill = () =>
    reduceMotion.matches || root.classList.contains("reduce-effects");

  // Live: elements that gain or lose the class are picked up by themselves.
  const elements = document.getElementsByClassName(
    PANE_CLASS,
  ) as HTMLCollectionOf<HTMLElement>;

  // --- Size -----------------------------------------------------------

  const software = isSoftware(back);
  let tier = 0;
  const view = { w: 0, h: 0, dpr: 0, margin: 0, tall: 1 };
  /** What each canvas shows, to leave out draws that would change nothing. */
  let shown = "";
  let shownBack = "";
  let fieldScale = 1;
  let paneScale = 1;
  let bendScale = 1;

  /**
   * Sizes both canvases for the window and the tier. The caller must draw:
   * resizing clears them.
   */
  const resize = () => {
    const quality = software ? SOFTWARE : TIERS[tier]!;
    const dpr = window.devicePixelRatio || 1;
    view.w = backdrop.clientWidth || 1;
    view.h = backdrop.clientHeight || 1;
    view.dpr = dpr;
    shownBack = shown = "";
    view.margin = Math.round(view.h * MARGIN);
    view.tall = view.h + view.margin * 2;

    fieldScale = Math.min(
      quality.field,
      dpr,
      Math.sqrt(MAX_FIELD_PIXELS / (view.w * view.h)),
    );
    const bw = Math.max(1, Math.round(view.w * fieldScale));
    const bh = Math.max(1, Math.round(view.h * fieldScale));
    if (backdrop.width !== bw || backdrop.height !== bh) {
      backdrop.width = bw;
      backdrop.height = bh;
    }

    paneScale = Math.min(
      quality.pane,
      dpr,
      Math.sqrt(MAX_PANE_PIXELS / (view.w * view.tall)),
    );
    const pw = Math.max(1, Math.round(view.w * paneScale));
    const ph = Math.max(1, Math.round(view.tall * paneScale));
    if (paneCanvas.width !== pw || paneCanvas.height !== ph) {
      paneCanvas.width = pw;
      paneCanvas.height = ph;
    }
    paneCanvas.style.height = `${view.tall}px`;

    bendScale = quality.bend;
    const sw = Math.max(1, Math.round(view.w * bendScale));
    const sh = Math.max(1, Math.round(view.tall * bendScale));
    sizeTarget(front, sharp, sw, sh);
    const fw = Math.max(1, Math.round(sw / 2));
    const fh = Math.max(1, Math.round(sh / 2));
    sizeTarget(front, half, fw, fh);
    sizeTarget(front, frost, fw, fh);
  };
  // The backdrop is 100lvh, so a phone's address bar doesn't resize it.
  const resized = () =>
    view.w !== backdrop.clientWidth ||
    view.h !== backdrop.clientHeight ||
    view.dpr !== (window.devicePixelRatio || 1);

  // --- Input ----------------------------------------------------------

  /** Viewport px. `on` eases toward `to`, so the light arrives and leaves. */
  const mouse = { x: 0, y: 0, tx: 0, ty: 0, on: 0, to: 0 };
  const drops: { x: number; y: number; age: number; push: number }[] = [];
  const lastDrop = { x: -1e4, y: -1e4 };

  const drip = (x: number, y: number, push: number) => {
    if (isStill()) return;
    if (drops.length >= MAX_DROPS) drops.shift();
    drops.push({ x, y, age: 0, push });
    lastDrop.x = x;
    lastDrop.y = y;
  };
  const trail = (x: number, y: number) => {
    if (Math.hypot(x - lastDrop.x, y - lastDrop.y) > 110) drip(x, y, 7);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || isStill()) return;
    if (mouse.to === 0 && mouse.on < 0.02) {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    }
    mouse.tx = e.clientX;
    mouse.ty = e.clientY;
    mouse.to = 1;
    trail(e.clientX, e.clientY);
  };
  const onPointerOut = (e: PointerEvent) => {
    if (!e.relatedTarget) mouse.to = 0;
  };
  const onPointerDown = (e: PointerEvent) => drip(e.clientX, e.clientY, 16);
  // A finger that scrolls stops sending pointer events, but not touch ones.
  const onTouchMove = (e: TouchEvent) => {
    const touch = e.touches[0];
    if (touch) trail(touch.clientX, touch.clientY);
  };

  // --- Drawing --------------------------------------------------------

  let clock = START;
  /** 0 to 1: how stirred up the background is by scrolling. */
  let stir = 0;
  /** Page y of the glass canvas's top edge. */
  let top = Number.NaN;
  let lastScroll = window.scrollY;

  const drift = (scroll: number) =>
    reduceMotion.matches ? 0 : scroll * PARALLAX;

  const dropData = new Float32Array(MAX_DROPS * 4);
  const packDrops = () => {
    drops.forEach((d, i) => {
      const life = d.age / RING_LIFE;
      dropData[i * 4] = d.x;
      dropData[i * 4 + 1] = d.y;
      dropData[i * 4 + 2] = d.age * RING_SPEED;
      // Swells in over the first instant, then dies away.
      dropData[i * 4 + 3] =
        d.push * Math.min(d.age * 8, 1) * (1 - life) * (1 - life);
    });
  };

  const drawField = (
    gl: WebGL2RenderingContext,
    program: Program,
    dark: boolean,
    scroll: number,
    at: { top: number; height: number; scale: number },
  ) => {
    program.use();
    gl.uniform2f(program.loc("u_res"), view.w, view.h);
    gl.uniform1f(program.loc("u_t"), clock);
    gl.uniform1f(program.loc("u_dark"), dark ? 1 : 0);
    gl.uniform1f(program.loc("u_scale"), at.scale);
    gl.uniform1f(program.loc("u_scroll"), drift(scroll));
    gl.uniform1f(program.loc("u_top"), at.top);
    gl.uniform1f(program.loc("u_height"), at.height);
    gl.uniform1i(program.loc("u_count"), drops.length);
    if (drops.length) gl.uniform4fv(program.loc("u_drops"), dropData);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const drawBlur = (from: Target, to: Target, x: number, y: number) => {
    front.bindFramebuffer(front.FRAMEBUFFER, to.fbo);
    front.viewport(0, 0, to.w, to.h);
    front.bindTexture(front.TEXTURE_2D, from.tex);
    front.uniform2f(blur.loc("u_out"), to.w, to.h);
    front.uniform2f(blur.loc("u_step"), x, y);
    front.drawArrays(front.TRIANGLE_STRIP, 0, 4);
  };

  interface Pane {
    x: number;
    y: number;
    w: number;
    h: number;
    cos: number;
    sin: number;
    radius: number;
    alpha: number;
    small: boolean;
    /** Holds the keyboard's focus. */
    focus: boolean;
  }

  /** The panes on the glass canvas now, in viewport px. */
  const readPanes = (scroll: number) => {
    const list: Pane[] = [];
    const from = top - scroll;
    const active = document.activeElement;
    const focused = active?.matches(":focus-visible") ? active : null;
    for (const el of elements) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.bottom < from || r.top > from + view.tall) continue;
      const style = getComputedStyle(el);
      // Its own fade (a card's reveal), or its wrapper's (the hero's button).
      const wrapper = el.parentElement;
      const alpha =
        Number(style.opacity) *
        (wrapper ? Number(getComputedStyle(wrapper).opacity) : 1);
      if (alpha <= 0.002 || style.visibility === "hidden") continue;
      const p: Pane = {
        x: r.left + r.width / 2,
        y: r.top + r.height / 2,
        w: r.width,
        h: r.height,
        cos: 1,
        sin: 0,
        radius: 0,
        alpha,
        small: false,
        focus: focused !== null && el.contains(focused),
      };
      // A turned element (the hero's tiles) reports the box around it.
      if (el.dataset.turned !== undefined && style.transform !== "none") {
        const m = new DOMMatrixReadOnly(style.transform);
        const scale = Math.hypot(m.a, m.b) || 1;
        p.cos = m.a / scale;
        p.sin = m.b / scale;
        p.w = el.offsetWidth * scale;
        p.h = el.offsetHeight * scale;
      }
      p.small = Math.min(p.w, p.h) < 90;
      p.radius = Math.min(
        parseFloat(style.borderTopLeftRadius) || 0,
        p.w / 2,
        p.h / 2,
      );
      list.push(p);
    }
    return list;
  };

  let blank = true;
  const drawPanes = (list: Pane[], dark: boolean, scroll: number) => {
    if (list.length === 0 && blank) return;
    const y0 = top - scroll;
    if (list.length) {
      front.disable(front.BLEND);
      front.bindFramebuffer(front.FRAMEBUFFER, sharp.fbo);
      front.viewport(0, 0, sharp.w, sharp.h);
      drawField(front, frontField, dark, scroll, {
        top: y0,
        height: view.tall,
        scale: bendScale,
      });
      blur.use();
      front.uniform1i(blur.loc("u_tex"), 0);
      front.activeTexture(front.TEXTURE0);
      // The shader's weights are a Gaussian of two steps' deviation.
      const step = FROST / 2;
      drawBlur(sharp, half, step / view.w, 0);
      drawBlur(half, frost, 0, step / view.tall);
    }

    front.bindFramebuffer(front.FRAMEBUFFER, null);
    front.viewport(0, 0, paneCanvas.width, paneCanvas.height);
    front.clearColor(0, 0, 0, 0);
    front.clear(front.COLOR_BUFFER_BIT);
    blank = list.length === 0;
    if (blank) return;

    front.enable(front.BLEND);
    pane.use();
    front.activeTexture(front.TEXTURE1);
    front.bindTexture(front.TEXTURE_2D, frost.tex);
    front.activeTexture(front.TEXTURE0);
    front.bindTexture(front.TEXTURE_2D, sharp.tex);
    front.uniform1i(pane.loc("u_sharp"), 0);
    front.uniform1i(pane.loc("u_frost"), 1);
    front.uniform2f(pane.loc("u_size"), view.w, view.tall);
    front.uniform1f(pane.loc("u_dark"), dark ? 1 : 0);
    front.uniform1f(pane.loc("u_px"), 1 / paneScale);
    front.uniform1f(pane.loc("u_solid"), wantSolid.matches ? 1 : 0);
    front.uniform1f(
      pane.loc("u_sun"),
      reduceMotion.matches ? 0 : Math.sin(scroll / 520) * 0.7,
    );
    front.uniform3f(pane.loc("u_mouse"), mouse.x, mouse.y - y0, mouse.on);
    for (const p of list) {
      front.uniform4f(pane.loc("u_box"), p.x, p.y - y0, p.w / 2, p.h / 2);
      front.uniform2f(pane.loc("u_rot"), p.cos, p.sin);
      front.uniform1f(pane.loc("u_radius"), p.radius);
      front.uniform1f(pane.loc("u_alpha"), p.alpha);
      front.uniform1f(pane.loc("u_frosty"), p.small ? 0.55 : 0.84);
      front.uniform1f(pane.loc("u_focus"), p.focus ? 1 : 0);
      front.drawArrays(front.TRIANGLE_STRIP, 0, 4);
    }
  };

  /** Keeps the glass canvas around the view, ahead of it while scrolling. */
  const place = (scroll: number) => {
    const above = scroll - top;
    if (above > view.margin * 0.4 && above < view.margin * 1.6) return;
    const lead = Math.sign(scroll - lastScroll) * view.margin * 0.5;
    top = Math.round(scroll - view.margin + lead);
    paneCanvas.style.transform = `translate3d(0, ${top}px, 0)`;
  };

  /** Draws what could have changed. Says whether that was anything. */
  const draw = (still: boolean) => {
    // At once, not when a window drag ends: the page has already laid itself
    // out anew, and the glass has to stay under it.
    if (resized()) resize();
    const scroll = window.scrollY;
    const dark = root.classList.contains("dark");
    place(scroll);
    const list = readPanes(scroll);
    lastScroll = scroll;
    if (still) {
      const now = JSON.stringify([scroll, top, dark, clock, list]);
      if (now === shown) return false;
      shown = now;
    } else shown = "";
    packDrops();
    const backNow = [drift(scroll), dark, clock].join();
    if (!still || backNow !== shownBack) {
      back.viewport(0, 0, backdrop.width, backdrop.height);
      drawField(back, backField, dark, scroll, {
        top: 0,
        height: view.h,
        scale: fieldScale,
      });
    }
    shownBack = backNow;
    drawPanes(list, dark, scroll);
    return true;
  };

  // --- Loop -----------------------------------------------------------

  let raf = 0;
  let last = 0;
  let awakeUntil = 0;
  /** Whether the last frame drew, so that this one's delay is its cost. */
  let drew = false;
  // The first moments belong to the page loading.
  const loaded = performance.now() + 2000;
  const pace = createPace(TIERS.length - 1);

  const frame = (now: number) => {
    const still = isStill();
    raf = still && now > awakeUntil ? 0 : requestAnimationFrame(frame);
    const gap = last ? now - last : FRAME_MS;
    // A steady share of the frames on faster displays; every one of them
    // while the page scrolls, since the glass is passing over the scene.
    const early = software
      ? gap < SOFTWARE_GAP_MS
      : gap < MIN_GAP_MS && window.scrollY === lastScroll;
    if (last && early) return;
    last = now;
    const dt = Math.min(gap, 60) / 1000;
    if (still) {
      drops.length = 0;
      mouse.to = 0;
      mouse.on = 0;
    } else {
      const speed = Math.abs(window.scrollY - lastScroll) / dt;
      stir += (Math.min(speed / 2400, 1) - stir) * (1 - Math.exp(-dt * 3.5));
      clock += dt * (SPEED + STIR * stir);
      const ease = 1 - Math.exp(-dt * 11);
      mouse.x += (mouse.tx - mouse.x) * ease;
      mouse.y += (mouse.ty - mouse.y) * ease;
      mouse.on += (mouse.to - mouse.on) * (1 - Math.exp(-dt * 6));
      for (const d of drops) d.age += dt;
      while (drops[0] && drops[0].age > RING_LIFE) drops.shift();
    }
    if (drew && !software && now > loaded) {
      const next = pace(gap);
      if (next !== tier) {
        tier = next;
        resize();
      }
    }
    drew = draw(still);
  };
  /** Runs the loop; a paused scene drops out again once nothing moves. */
  const wake = () => {
    awakeUntil = performance.now() + REST;
    if (raf || document.hidden) return;
    last = 0;
    drew = false;
    raf = requestAnimationFrame(frame);
  };
  const sleep = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const redraw = () => {
    shown = shownBack = "";
    draw(isStill());
    wake();
  };

  const onVisibility = () => (document.hidden ? sleep() : wake());
  // The class carries the theme and the paused-effects choice. Drawn at
  // once, so a theme sweep's snapshot already has the new colours.
  const classes = new MutationObserver(redraw);
  // Content that grows or arrives moves the panes below it.
  const layout = new ResizeObserver(wake);

  draw(isStill());
  wake();

  classes.observe(root, { attributes: true, attributeFilter: ["class"] });
  layout.observe(document.body);
  document.addEventListener("visibilitychange", onVisibility);
  // Anything on the page that moves glass: a reveal, a lift, the drift.
  document.addEventListener("transitionrun", wake);
  // The keyboard's focus lights the card that holds it.
  document.addEventListener("focusin", wake);
  document.addEventListener("focusout", wake);
  window.addEventListener("resize", wake);
  window.addEventListener("scroll", wake, { passive: true });
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  document.addEventListener("pointerout", onPointerOut, { passive: true });
  reduceMotion.addEventListener("change", redraw);
  wantSolid.addEventListener("change", redraw);

  return () => {
    sleep();
    classes.disconnect();
    layout.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("transitionrun", wake);
    document.removeEventListener("focusin", wake);
    document.removeEventListener("focusout", wake);
    window.removeEventListener("resize", wake);
    window.removeEventListener("scroll", wake);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("touchmove", onTouchMove);
    document.removeEventListener("pointerout", onPointerOut);
    reduceMotion.removeEventListener("change", redraw);
    wantSolid.removeEventListener("change", redraw);
    // The contexts go with their canvases. Not loseContext(): in
    // development React starts this twice on the same canvases, and a
    // context that was given up can't be had again.
  };
}
