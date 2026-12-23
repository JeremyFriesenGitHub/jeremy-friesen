import { createPace, RECHECK_MS } from "./pace";
import {
  BEAD_REACH,
  BLUR_FRAG,
  COPY_FRAG,
  REFINE_FRAG,
  FIELD_FRAG,
  FULL_VERT,
  MAX_DROPS,
  PANE_FRAG,
  PANE_VERT,
  SHADOW_FRAG,
  SHADOW_REACH,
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
 * Smooth scrolling is what shapes the rest. Browsers scroll by themselves,
 * ahead of scripts and often at twice their rate (an iPhone scrolls at 120 Hz
 * and runs scripts at 60). Whatever a script moves to follow the scroll
 * trembles against the page. So nothing here follows it: background and glass
 * are one picture on a canvas that lies in the page, longer than the view,
 * and the browser scrolls it along like any image. What moves in the picture
 * moves by the clock.
 *
 * There are two such canvases, or sheets. When the view nears the end of the
 * live one, the other is hidden, laid around the view and drawn, and on the
 * next frame it shows and is the live one. Moving a sheet on show instead
 * would flash wherever a browser presents the move and the new picture a
 * frame apart. The old one stays where it was, and stays shown: a reserve
 * for a flick back.
 *
 * The picture is as fine as the screen, always. What gives way when a device
 * can't keep up is how often it is drawn (see `PACES`), as drawing also has
 * to leave the GPU to the browser, whose scrolling waits behind it without
 * any script noticing. For the same reason the soft part of the background,
 * which is most of it, is drawn small and enlarged (REFINE_FRAG), and a phone
 * that is being flicked along gets next to nothing drawn.
 *
 * A page element is glass by having the class; nothing is registered. Each
 * frame reads where the panes are, so hovers, drifts, reveals and layout
 * changes need no wiring either.
 */

const PANE_CLASS = "glass-pane";
const PANES = `.${PANE_CLASS}`;

/** On <html> while the scene stands still for the page's sake (globals.css). */
const STILL_CLASS = "still-scene";

/**
 * How far a sheet reaches past the view, above and below, as a share of the
 * view's height. A very large screen, whose sheets would outgrow
 * `MAX_SHEET_PIXELS`, gives up reach before sharpness, down to `least`.
 */
const MARGIN = { mouse: 0.4, touch: 0.8, least: 0.12 } as const;

/**
 * A hard flick covers most of a view in the time it takes to lay a sheet.
 * So the next one is laid while there is still room for the scroll of the
 * frames it takes and this much more, in seconds, and lies further ahead the
 * faster the page moves. It is drawn in one go if less than `SPARE` is left.
 */
const NOTICE = 0.1;
const SPARE = 0.06;
const LEAD = 0.25;

/**
 * Each frame repaints the view and this much more on either side, as a
 * share of its height, and `RUSH` seconds of the scroll on the side it moves
 * to. What waits further off takes turns, the part above and the part below
 * once in `TURNS` frames each: too short a wait for the picture to drift
 * apart, and nearly half the work saved.
 */
const EDGE = 0.12;
const RUSH = 0.06;
const TURNS = 4;

/**
 * A whole sheet is a lot at once. In a scene that holds still, as while a
 * phone scrolls, the next one is drawn in steps, a frame each: the small
 * background, the full-size one in this many bands, and so the glass.
 */
const BANDS = { gpu: 2, software: 5 } as const;

/**
 * The background's own time, in seconds: where it starts (a moment with a
 * good composition) and how fast it runs.
 */
const START = 10;
const SPEED = 1.3;

/** Quiet time after which a paused scene stops looking for changes, in ms. */
const REST = 1200;

/**
 * The shortest wait between two frames, in ms: about 60 a second, or half of
 * that. While the page scrolls, which needs the GPU itself and hides the
 * difference, each wait is twice as long. Glass that moves, as under the
 * mouse, is drawn at the full rate all the same, or it would trail its label.
 */
const FULL_GAP_MS = 10.5;
const HALF_GAP_MS = 24;

/**
 * Above this speed, in views per second, the background of a phone holds
 * still while the page scrolls: nobody can see it flow then, and the whole
 * GPU goes to the scroll.
 */
const FLING = 0.8;

/** A page is still being scrolled this long after its last scroll event. */
const SCROLL_MS = 140;

/** Ring speed (px/s) and life (s) of a ripple. */
const RING_SPEED = 230;
const RING_LIFE = 2.4;

/**
 * The picture is always as fine as the screen, buffer pixel for screen pixel.
 * A device that can't keep up gets fewer frames, never a softer picture:
 * these are the waits between two frames of the background, best first. Past
 * the last one it holds still.
 */
const PACES = [FULL_GAP_MS, HALF_GAP_MS] as const;

/** Resolution of the small background, in buffer pixels per CSS pixel. */
const FIELD_SCALE = 0.4;

/**
 * Largest drawing buffers, in pixels. The first is what Safari allows a
 * canvas; a phone's memory holds two sheets of the second.
 */
const MAX_SHEET_PIXELS = { mouse: 16_700_000, touch: 10_000_000 } as const;

/**
 * The small background is good up to this many of its pixels from an edge;
 * nearer ones are worked out anew at the sheet's resolution.
 */
const EDGE_REACH = 1.8;

/** Radius of the frost, as a standard deviation in CSS pixels. */
const FROST = 9;
/** Buffer pixels per CSS pixel of the frosted copy, against the sharp one. */
const FROST_SCALE = 0.2;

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

function createContext(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    // Most frames repaint only part of the sheet (see `rowsFor`).
    preserveDrawingBuffer: true,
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
  /** The box both sheets are placed in, over the whole page. */
  bed: HTMLElement;
  sheets: readonly [HTMLCanvasElement, HTMLCanvasElement];
  /** As large as the view: 100lvh, so a phone's address bar can't resize it. */
  frame: HTMLElement;
}

/** Part of a sheet, from one height to another, in px from its top. */
type Rows = [from: number, to: number];

/** What a frame paints: all, some rows, or the view and by turns the rest. */
type Part = "all" | "turns" | Rows;

/** The background that a sheet's buffers hold, and in which rows. */
interface Kept {
  picture: string;
  rows: Rows;
  frosted: boolean;
}

interface Sheet {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  field: Program;
  refine: Program;
  blur: Program;
  copy: Program;
  shadow: Program;
  pane: Program;
  /** The background: small, full size, and frosted, by way of `half`. */
  soft: Target;
  sharp: Target;
  half: Target;
  frost: Target;
  /** Page y of its top edge. */
  top: number;
  /** The `size.version` it was last sized for. */
  version: number;
  /**
   * How many of the steps to a whole new picture are done. At 0 all of it
   * is out of date, not just what the next frame would paint.
   */
  step: number;
  kept: Kept | null;
}

function createSheet(canvas: HTMLCanvasElement): Sheet {
  const gl = createContext(canvas);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.SCISSOR_TEST);
  return {
    canvas,
    gl,
    field: createProgram(gl, FULL_VERT, FIELD_FRAG),
    refine: createProgram(gl, FULL_VERT, REFINE_FRAG),
    blur: createProgram(gl, FULL_VERT, BLUR_FRAG),
    copy: createProgram(gl, FULL_VERT, COPY_FRAG),
    shadow: createProgram(gl, PANE_VERT, SHADOW_FRAG),
    pane: createProgram(gl, PANE_VERT, PANE_FRAG),
    soft: createTarget(gl),
    sharp: createTarget(gl),
    half: createTarget(gl),
    frost: createTarget(gl),
    top: 0,
    version: -1,
    step: 0,
    kept: null,
  };
}

/**
 * Sets the scene up and sends its shaders to the compiler. Throws where
 * WebGL 2 is missing. Once `ready` (compiling can take a slow machine a
 * second, off the main thread if nobody asks for the result), `start` draws
 * the first frame, runs the scene, and returns its undo.
 */
export function prepareScene({ bed, sheets: canvases, frame }: SceneOptions): {
  ready: () => boolean;
  start: () => () => void;
} {
  const sheets = [createSheet(canvases[0]), createSheet(canvases[1])] as const;
  const programs = sheets.flatMap((s) => [
    s.field,
    s.refine,
    s.blur,
    s.copy,
    s.shadow,
    s.pane,
  ]);
  return {
    ready: () => programs.every((p) => p.ready()),
    start: () => {
      for (const p of programs) p.check();
      return runScene(bed, sheets, frame);
    },
  };
}

function runScene(
  bed: HTMLElement,
  sheets: readonly [Sheet, Sheet],
  frameBox: HTMLElement,
): () => void {
  const root = document.documentElement;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  /** Asked for by the visitor: glass that lets hardly anything through. */
  const wantSolid = matchMedia(
    "(prefers-reduced-transparency: reduce), (prefers-contrast: more)",
  );
  const touch = matchMedia("(pointer: coarse)");
  const software = isSoftware(sheets[0].gl);
  const longest = sheets[0].gl.getParameter(
    sheets[0].gl.MAX_TEXTURE_SIZE,
  ) as number;
  /** Where in `PACES` the background is, or past it. */
  let tier: number = software ? PACES.length : 0;
  /** The visitor wants no motion. */
  const paused = () =>
    reduceMotion.matches || root.classList.contains("reduce-effects");
  /**
   * The background holds a frame: for such a visitor, and where the processor
   * draws for want of a GPU, or the GPU can't keep up. Smoothness first.
   */
  const isStill = () => tier === PACES.length || paused();

  // --- Size -----------------------------------------------------------

  /**
   * The view, the sheets' width, height and margins, and the scales, in CSS
   * px. A sheet covers whole pixels of the screen, which at a zoom like 125%
   * are not whole CSS ones, or the browser would have to resample it.
   */
  const size = {
    version: 0,
    w: 0,
    h: 0,
    wide: 1,
    dpr: 0,
    margin: 0,
    tall: 1,
    field: 1,
    sheet: 1,
  };

  /** Works the sizes out anew. Each sheet takes them on when next drawn. */
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    size.version++;
    size.w = frameBox.clientWidth || 1;
    size.h = frameBox.clientHeight || 1;
    size.dpr = dpr;
    const kind = touch.matches ? "touch" : "mouse";
    const most = MAX_SHEET_PIXELS[kind];
    const least = size.h * (1 + 2 * MARGIN.least);
    const scale = Math.min(
      dpr,
      Math.sqrt(most / (size.w * least)),
      longest / Math.max(size.w, least),
    );
    const tall = Math.min(
      size.h * (1 + 2 * MARGIN[kind]),
      most / (size.w * scale * scale),
      longest / scale,
    );
    // Even, so that half of it is whole pixels too (see `placeFor`).
    size.margin = (2 * Math.floor(((tall - size.h) * dpr) / 4)) / dpr;
    size.wide = Math.ceil(size.w * scale - 0.01) / scale;
    size.tall = Math.ceil((size.h + size.margin * 2) * scale - 0.01) / scale;
    size.field = Math.min(FIELD_SCALE, dpr);
    size.sheet = scale;
  };
  const resized = () =>
    size.w !== frameBox.clientWidth ||
    size.h !== frameBox.clientHeight ||
    size.dpr !== (window.devicePixelRatio || 1);

  /** Gives a sheet its buffers. The caller must draw: this clears them. */
  const fit = (sheet: Sheet) => {
    if (sheet.version === size.version) return;
    sheet.version = size.version;
    sheet.step = 0;
    const { canvas, gl } = sheet;
    const px = (css: number, scale: number) =>
      Math.max(1, Math.round(css * scale));
    const w = px(size.wide, size.sheet);
    const h = px(size.tall, size.sheet);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = `${size.wide}px`;
    canvas.style.height = `${size.tall}px`;
    const { field } = size;
    sizeTarget(gl, sheet.soft, px(size.wide, field), px(size.tall, field));
    sizeTarget(gl, sheet.sharp, w, h);
    const frost = Math.min(FROST_SCALE, field);
    for (const target of [sheet.half, sheet.frost])
      sizeTarget(gl, target, px(size.wide, frost), px(size.tall, frost));
  };

  // --- Input ----------------------------------------------------------

  /** Viewport px. `on` eases toward `to`, so the light arrives and leaves. */
  const mouse = { x: 0, y: 0, tx: 0, ty: 0, on: 0, to: 0 };
  /** Page px: a ripple stays where it was made while the page scrolls. */
  const drops: { x: number; y: number; age: number; push: number }[] = [];
  const lastDrop = { x: -1e4, y: -1e4 };

  /** Takes viewport px, as pointer events do. */
  const drip = (x: number, y: number, push: number) => {
    if (isStill()) return;
    if (drops.length >= MAX_DROPS) drops.shift();
    drops.push({ x, y: y + window.scrollY, age: 0, push });
    lastDrop.x = x;
    lastDrop.y = y;
  };
  /** Takes the visitor's marks off a picture that is to hold still. */
  const calm = () => {
    if (drops.length || mouse.on) moment++;
    drops.length = 0;
    mouse.to = 0;
    mouse.on = 0;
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
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse") drip(e.clientX, e.clientY, 16);
  };
  /** A tap: a finger that scrolls ends in a pointercancel instead. */
  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") drip(e.clientX, e.clientY, 16);
  };

  // --- Panes ----------------------------------------------------------

  // Live: elements that gain or lose the class are picked up by themselves.
  const elements = document.getElementsByClassName(
    PANE_CLASS,
  ) as HTMLCollectionOf<HTMLElement>;

  interface Pane {
    /** Centre, in page px. */
    x: number;
    y: number;
    w: number;
    h: number;
    cos: number;
    sin: number;
    radius: number;
    alpha: number;
    small: boolean;
    /** Carries no copy, only a mark. */
    clear: boolean;
    /** Holds the keyboard's focus. */
    focus: boolean;
  }
  type Panes = Map<Element, Pane>;

  /**
   * What computed styles say about a pane. Asking for them is the dear part
   * of a frame, so an opaque pane keeps its answer until something that could
   * change it happens: a transition, a resize, a class on <html>.
   */
  interface Look {
    epoch: number;
    radius: number;
    alpha: number;
  }
  const looks = new WeakMap<Element, Look>();
  let epoch = 0;
  /** Until when looks may be changing, by the clock of `performance.now`. */
  let restless = 0;

  const lookAt = (el: HTMLElement, now: number): Look => {
    const known = looks.get(el);
    if (known?.epoch === epoch && known.alpha === 1 && now > restless)
      return known;
    const style = getComputedStyle(el);
    // Its own fade (a card's reveal), its wrapper's (the hero's button), and
    // for a bead of glass on a card, the card's.
    const wrapper = el.parentElement;
    const host = wrapper?.closest<HTMLElement>(PANES);
    const look = {
      epoch,
      radius: parseFloat(style.borderTopLeftRadius) || 0,
      alpha:
        style.visibility === "hidden"
          ? 0
          : Number(style.opacity) *
            (host
              ? lookAt(host, now).alpha
              : wrapper
                ? Number(getComputedStyle(wrapper).opacity)
                : 1),
    };
    looks.set(el, look);
    return look;
  };

  /** The panes on a sheet. */
  const readPanes = (sheet: Sheet, scroll: number, now: number) => {
    const panes: Panes = new Map();
    const from = sheet.top - scroll;
    const active = document.activeElement;
    const focused = active?.matches(":focus-visible") ? active : null;
    for (const el of elements) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.bottom < from - SHADOW_REACH) continue;
      if (r.top > from + size.tall) continue;
      const look = lookAt(el, now);
      if (look.alpha <= 0.002) continue;
      const p: Pane = {
        x: r.left + r.width / 2,
        y: r.top + r.height / 2 + scroll,
        w: r.width,
        h: r.height,
        cos: 1,
        sin: 0,
        radius: 0,
        alpha: look.alpha,
        small: false,
        clear: false,
        focus: focused !== null && el.contains(focused),
      };
      // A turned element (the hero's tiles) reports the box around it.
      if (el.dataset.turned !== undefined) {
        p.clear = true;
        const { transform } = getComputedStyle(el);
        const m = new DOMMatrixReadOnly(transform === "none" ? "" : transform);
        const scale = Math.hypot(m.a, m.b) || 1;
        p.cos = m.a / scale;
        p.sin = m.b / scale;
        p.w = el.offsetWidth * scale;
        p.h = el.offsetHeight * scale;
      }
      p.small = Math.min(p.w, p.h) < 90;
      p.radius = Math.min(look.radius, p.w / 2, p.h / 2);
      panes.set(el, p);
    }
    return panes;
  };

  /** The rows of the page in which the glass is not as it was, if any. */
  const changed = (was: Panes, is: Panes): Rows | null => {
    let from = Infinity;
    let to = -Infinity;
    const add = (p: Pane) => {
      const reach =
        (Math.abs(p.sin) * p.w + Math.abs(p.cos) * p.h) / 2 +
        (p.small ? BEAD_REACH : SHADOW_REACH);
      from = Math.min(from, p.y - reach);
      to = Math.max(to, p.y + reach);
    };
    for (const [el, p] of is) {
      const old = was.get(el);
      const keys = Object.keys(p) as (keyof Pane)[];
      if (old && keys.every((k) => old[k] === p[k])) continue;
      add(p);
      if (old) add(old);
    }
    for (const [el, old] of was) if (!is.has(el)) add(old);
    return from < to ? [from, to] : null;
  };

  // --- Drawing --------------------------------------------------------

  let clock = START;
  /** Counts the changes of the background and of the light on the glass. */
  let moment = 0;
  /** 0 to 1: the background starts to flow again gently after a hold. */
  let flow = 1;
  let lastScroll = window.scrollY;
  /** Scroll speed, px/s, down is positive, and how it changes, px/s². */
  let speed = 0;
  let pull = 0;

  const dropData = new Float32Array(MAX_DROPS * 4);

  /** Sets where to draw: all of a buffer this size, but only `rows` of it. */
  const aim = (
    gl: WebGL2RenderingContext,
    fbo: WebGLFramebuffer | null,
    w: number,
    h: number,
    [from, to]: Rows,
  ) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    const bottom = Math.floor(h * (1 - to / size.tall));
    const top = Math.ceil(h * (1 - from / size.tall));
    gl.scissor(0, bottom, w, top - bottom);
  };

  /** The background, `small` or then from that at full size. */
  const drawField = (
    sheet: Sheet,
    small: boolean,
    dark: boolean,
    rows: Rows,
  ) => {
    const { gl, soft, sharp } = sheet;
    drops.forEach((d, i) => {
      const life = d.age / RING_LIFE;
      dropData[i * 4] = d.x;
      dropData[i * 4 + 1] = d.y;
      dropData[i * 4 + 2] = d.age * RING_SPEED;
      // Swells in over the first instant, then dies away.
      dropData[i * 4 + 3] =
        d.push * Math.min(d.age * 8, 1) * (1 - life) * (1 - life);
    });
    const program = small ? sheet.field : sheet.refine;
    const to = small ? soft : sharp;
    aim(gl, to.fbo, to.w, to.h, rows);
    program.use();
    gl.uniform2f(program.loc("u_res"), size.w, size.h);
    gl.uniform1f(program.loc("u_t"), clock);
    gl.uniform1f(program.loc("u_dark"), dark ? 1 : 0);
    gl.uniform1f(program.loc("u_scale"), small ? size.field : size.sheet);
    gl.uniform1f(program.loc("u_top"), sheet.top);
    gl.uniform2f(program.loc("u_size"), size.wide, size.tall);
    gl.uniform2f(program.loc("u_out"), to.w, to.h);
    gl.uniform1i(program.loc("u_count"), drops.length);
    if (drops.length) gl.uniform4fv(program.loc("u_drops"), dropData);
    if (!small) {
      gl.bindTexture(gl.TEXTURE_2D, soft.tex);
      gl.uniform1i(program.loc("u_tex"), 0);
      gl.uniform1f(program.loc("u_near"), EDGE_REACH / size.field);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  /** The frosted copy: the shader's weights are a Gaussian of two steps. */
  const drawFrost = (sheet: Sheet, rows: Rows) => {
    const { gl, blur, soft, half, frost } = sheet;
    const step = FROST / 2;
    blur.use();
    gl.uniform1i(blur.loc("u_tex"), 0);
    const pass = (from: Target, to: Target, x: number, y: number) => {
      aim(gl, to.fbo, to.w, to.h, rows);
      gl.bindTexture(gl.TEXTURE_2D, from.tex);
      gl.uniform2f(blur.loc("u_out"), to.w, to.h);
      gl.uniform2f(blur.loc("u_step"), x, y);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    pass(soft, half, step / size.wide, 0);
    pass(half, frost, 0, step / size.tall);
  };

  const bands = software ? BANDS.software : BANDS.gpu;
  const steps = 1 + 2 * bands;
  const whole = (sheet: Sheet) => sheet.step >= steps;

  let beat = 0;
  /** The part of a sheet that this frame paints. */
  const rowsFor = (sheet: Sheet, scroll: number, part: Part): Rows => {
    if (part === "all") return [0, size.tall];
    if (part !== "turns") return part;
    const turn = beat++ % TURNS;
    const edge = size.h * EDGE;
    const rush = speed * RUSH;
    const top = scroll - sheet.top;
    return [
      turn === 0 ? 0 : Math.max(top - edge + Math.min(rush, 0), 0),
      turn === TURNS / 2
        ? size.tall
        : Math.min(top + size.h + edge + Math.max(rush, 0), size.tall),
    ];
  };

  /** Puts the background on the sheet, and the glass on top. */
  const drawGlass = (
    sheet: Sheet,
    panes: Panes,
    dark: boolean,
    scroll: number,
    rows: Rows,
  ) => {
    const { gl, canvas, copy, shadow, pane, kept } = sheet;
    if (panes.size && kept && !kept.frosted) {
      drawFrost(sheet, kept.rows);
      kept.frosted = true;
    }
    aim(gl, null, canvas.width, canvas.height, rows);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sheet.frost.tex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sheet.sharp.tex);
    copy.use();
    gl.uniform1i(copy.loc("u_tex"), 0);
    gl.uniform2f(copy.loc("u_out"), canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (!panes.size) return;

    gl.enable(gl.BLEND);
    shadow.use();
    gl.uniform2f(shadow.loc("u_size"), size.wide, size.tall);
    gl.uniform2f(shadow.loc("u_rot"), 1, 0);
    gl.uniform1f(shadow.loc("u_pad"), SHADOW_REACH);
    gl.uniform1f(shadow.loc("u_dark"), dark ? 1 : 0);
    gl.uniform1i(shadow.loc("u_frost"), 1);
    for (const p of panes.values()) {
      if (p.small) continue;
      gl.uniform4f(shadow.loc("u_box"), p.x, p.y - sheet.top, p.w / 2, p.h / 2);
      gl.uniform1f(shadow.loc("u_alpha"), p.alpha);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    pane.use();
    gl.uniform1i(pane.loc("u_sharp"), 0);
    gl.uniform1i(pane.loc("u_frost"), 1);
    gl.uniform2f(pane.loc("u_size"), size.wide, size.tall);
    gl.uniform1f(pane.loc("u_dark"), dark ? 1 : 0);
    gl.uniform1f(pane.loc("u_px"), 1 / size.sheet);
    gl.uniform1f(pane.loc("u_solid"), wantSolid.matches ? 1 : 0);
    gl.uniform3f(
      pane.loc("u_mouse"),
      mouse.x,
      mouse.y + scroll - sheet.top,
      mouse.on,
    );
    for (const p of panes.values()) {
      gl.uniform4f(pane.loc("u_box"), p.x, p.y - sheet.top, p.w / 2, p.h / 2);
      gl.uniform2f(pane.loc("u_rot"), p.cos, p.sin);
      gl.uniform1f(pane.loc("u_radius"), p.radius);
      gl.uniform1f(pane.loc("u_alpha"), p.alpha);
      gl.uniform1f(pane.loc("u_pad"), p.small ? BEAD_REACH : 2);
      gl.uniform1f(pane.loc("u_frosty"), p.clear ? 0.2 : p.small ? 0.45 : 1);
      gl.uniform1f(pane.loc("u_clear"), p.clear ? 1 : 0);
      gl.uniform1f(pane.loc("u_focus"), p.focus ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  };

  const drawSheet = (
    sheet: Sheet,
    panes: Panes,
    picture: string,
    dark: boolean,
    scroll: number,
    part: Part,
    /** One step of a whole new picture now, and the others later. */
    gently: boolean,
  ) => {
    fit(sheet);
    const { gl } = sheet;
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);

    if (whole(sheet)) {
      const rows = rowsFor(sheet, scroll, part);
      const { kept } = sheet;
      // The background is the dear part. Where only glass moved, it is there.
      if (
        kept?.picture !== picture ||
        kept.rows[0] > rows[0] ||
        kept.rows[1] < rows[1]
      ) {
        drawField(sheet, true, dark, rows);
        drawField(sheet, false, dark, rows);
        sheet.kept = { picture, rows, frosted: false };
      }
      drawGlass(sheet, panes, dark, scroll, rows);
      return;
    }

    // Begun for another picture: once more from the start.
    if (sheet.kept?.picture !== picture) sheet.step = 0;
    const all: Rows = [0, size.tall];
    do {
      const step = sheet.step++;
      if (step === 0) {
        drawField(sheet, true, dark, all);
        sheet.kept = { picture, rows: all, frosted: panes.size > 0 };
        if (panes.size) drawFrost(sheet, all);
      } else {
        const band = (step - 1) % bands;
        const rows: Rows = [
          (size.tall * band) / bands,
          (size.tall * (band + 1)) / bands,
        ];
        if (step <= bands) drawField(sheet, false, dark, rows);
        else drawGlass(sheet, panes, dark, scroll, rows);
      }
    } while (!gently && !whole(sheet));
  };

  // --- Sheets ---------------------------------------------------------

  let live = sheets[0];
  let spare = sheets[1];
  /** The spare has been laid out and is being drawn. Once whole, it shows. */
  let turning = false;

  /** Where a sheet goes for the view at `scroll`, a little over the top. */
  const placeFor = (scroll: number) => {
    const reach = size.margin * 0.8;
    // For the scroll as it will be by then: it may be about to turn round.
    const soon = speed + pull * NOTICE;
    const lead = Math.max(-reach, Math.min(reach, soon * LEAD));
    const top = Math.max(scroll - size.margin + lead, -size.margin / 2);
    return Math.round(top * size.dpr) / size.dpr;
  };
  const show = (sheet: Sheet, on: boolean) => {
    sheet.canvas.style.opacity = on ? "1" : "0";
  };
  const lay = (sheet: Sheet, scroll: number) => {
    sheet.top = placeFor(scroll);
    sheet.step = 0;
    const y = sheet.top + size.margin;
    sheet.canvas.style.transform = `translate3d(0, ${y}px, 0)`;
  };
  const swap = () => {
    [live, spare] = [spare, live];
    show(live, true);
    live.canvas.style.zIndex = "1";
    spare.canvas.style.zIndex = "0";
    turning = false;
  };
  const above = (sheet: Sheet, scroll: number) => scroll - sheet.top;
  const below = (sheet: Sheet, scroll: number) =>
    sheet.top + size.tall - scroll - size.h;
  /** What is left of it on the side that the page moves to. */
  const room = (sheet: Sheet, scroll: number) =>
    speed < 0 ? above(sheet, scroll) : below(sheet, scroll);
  const covers = (sheet: Sheet, scroll: number) =>
    (above(sheet, scroll) >= 0 || sheet.top <= -size.margin / 2) &&
    below(sheet, scroll) >= 0;
  /** How long the frames take that draw the rest of it, a step each. */
  const work = (sheet: Sheet) => (steps - sheet.step) / 60;
  /** Whether it will do for a while yet, at this speed. */
  const lasts = (sheet: Sheet, scroll: number) => {
    const { margin } = size;
    const ahead = Math.max(
      margin * 0.35,
      Math.min(Math.abs(speed) * (steps / 60 + NOTICE), margin * 1.5),
    );
    const behind = margin * 0.15;
    return (
      sheet.version === size.version &&
      (above(sheet, scroll) >= (speed < 0 ? ahead : behind) ||
        sheet.top <= -margin / 2) &&
      below(sheet, scroll) >= (speed > 0 ? ahead : behind)
    );
  };

  /** Decides which sheet this frame draws. */
  const choose = (scroll: number): Sheet => {
    if (resized()) {
      // At once, not when a window drag ends: the page has already laid
      // itself out anew, and the glass has to stay under it.
      resize();
      bed.style.top = `${-size.margin}px`;
      lay(live, scroll);
      show(live, true);
      show(spare, false);
      turning = false;
      return live;
    }
    // The scroll turned round meanwhile: the next one lies the wrong way.
    if (
      turning &&
      covers(live, scroll) &&
      !lasts(spare, scroll) &&
      room(live, scroll) > room(spare, scroll)
    )
      turning = false;
    if (turning && covers(spare, scroll)) {
      if (!whole(spare) && covers(live, scroll)) return spare;
      swap();
      return live;
    }
    turning = false;
    // An old picture on show goes first.
    if (lasts(live, scroll) || (!whole(live) && covers(live, scroll)))
      return live;
    show(spare, false);
    lay(spare, scroll);
    if (covers(live, scroll)) {
      turning = true;
      return spare;
    }
    // A jump past the end of the sheet: there is nothing to keep showing.
    swap();
    return live;
  };

  /** Whether the live sheet needs no turn for now. */
  const settled = (scroll: number) =>
    !turning && !resized() && lasts(live, scroll);

  /** What the last frame showed. */
  let before: { picture: string; panes: Panes; scroll: number } | null = null;
  /**
   * Draws what could have changed and says whether that was anything. Unless
   * the background moved (`flow`), only glass can have: in a `still` scene,
   * while a scroll puts the background on `hold`, or `between` two frames.
   */
  const draw = (mode: "flow" | "still" | "hold" | "between") => {
    const now = performance.now();
    const scroll = window.scrollY;
    const dark = root.classList.contains("dark");
    const sheet = choose(scroll);
    if (mode === "hold" && whole(sheet) && now > restless) return false;
    const panes = readPanes(sheet, scroll, now);
    const picture = [
      sheets.indexOf(sheet),
      sheet.top,
      size.version,
      dark,
      moment,
    ].join();
    let part: Part = "turns";
    if (mode !== "flow") {
      const same = before?.picture === picture && whole(sheet);
      const rows = same ? changed(before!.panes, panes) : null;
      if (same && !rows) return false;
      part = "all";
      if (rows) {
        // In between, what is out of view can wait for its turn.
        const all: Rows = [0, size.tall];
        const [from, to] = mode === "between" ? (sheet.kept?.rows ?? all) : all;
        part = [
          Math.max(rows[0] - sheet.top, from),
          Math.min(rows[1] - sheet.top, to),
        ];
        if (part[0] >= part[1]) return false;
      }
    }
    // A picture drawn step by step shows the glass as it was at the first:
    // whatever moved since is mended when it is whole.
    if (before?.picture !== picture || whole(sheet))
      before = { picture, panes, scroll };
    // The background must not move meanwhile, as only `flow` lets it, and the
    // sheet on show has to last: a frame a step, and what the browser is
    // ahead. (Its glass waits, too: a blink that no one sees in a scroll.)
    const time = work(sheet) + SPARE;
    const gently =
      turning &&
      mode !== "flow" &&
      room(live, scroll) >
        (Math.abs(speed) + (Math.abs(pull) * time) / 2) * time;
    drawSheet(sheet, before.panes, picture, dark, before.scroll, part, gently);
    return true;
  };

  // --- Loop -----------------------------------------------------------

  let raf = 0;
  /** When the browser last asked for a frame. */
  let seen = 0;
  /** When the background last moved, and when glass was last drawn. */
  let last = 0;
  let polished = 0;
  let awakeUntil = 0;
  let scrolledAt = -Infinity;
  /** Whether anything was drawn since the last frame that was judged. */
  let drew = false;
  // The first moments belong to the page loading.
  const loaded = performance.now() + 1500;
  const pace = createPace(PACES.length);

  /** The longest wait for a frame since the last one that was judged. */
  let worst = 0;
  let judged = 0;
  let recheck = 0;
  const setTier = (next: number) => {
    if (next === tier) return;
    tier = next;
    root.classList.toggle(STILL_CLASS, tier === PACES.length);
  };
  /** Keeps an eye on how late the frames come, and draws fewer if need be. */
  const watch = (tick: number, now: number) => {
    if (software || now < loaded) return;
    // At the pace of the drawing: a slow one may hold up the frame after it.
    worst = Math.max(worst, tick);
    if (now - judged < HALF_GAP_MS) return;
    const wait = worst;
    worst = 0;
    judged = now;
    // Holding still is judged too, by the frames in which nothing is drawn.
    if (!drew && (tier < PACES.length || pace.settled())) return;
    drew = false;
    const known = pace.settled();
    setTier(pace.feed(wait, now - scrolledAt < SCROLL_MS));
    if (known || !pace.settled()) return;
    recheck = window.setTimeout(() => {
      setTier(pace.again());
      wake();
    }, RECHECK_MS);
  };

  const frame = (now: number) => {
    const { scrollY } = window;
    const tick = seen ? now - seen : 1000 / 60;
    seen = now;
    if (scrollY !== lastScroll) scrolledAt = now;
    const gain =
      ((scrollY - lastScroll) / (Math.max(tick, 1) / 1000) - speed) * 0.6;
    speed += gain;
    pull += (gain / (Math.max(tick, 1) / 1000) - pull) * 0.5;
    lastScroll = scrollY;
    if (!paused()) watch(tick, now);

    const still = isStill();
    const judging =
      tier === PACES.length && !software && !paused() && !pace.settled();
    const rest = still && !turning && !judging && now > awakeUntil;
    raf = rest ? 0 : requestAnimationFrame(frame);

    // In a hold nothing is drawn but the next sheet, step by step, and glass
    // that moves. The picture follows the scroll by itself.
    const scrolling = now - scrolledAt < SCROLL_MS;
    const fling =
      scrolling && touch.matches && Math.abs(speed) > size.h * FLING;
    const hold = !still && scrolling && (fling || !settled(scrollY));
    const pause = still ? HALF_GAP_MS : PACES[tier]! * (scrolling ? 2 : 1);
    const gap = last ? now - last : pause;
    if (gap < pause && settled(scrollY)) {
      if (still || hold || now > restless || now - polished < FULL_GAP_MS)
        return;
      polished = now;
      if (draw("between")) drew = true;
      return;
    }
    last = polished = now;
    if (still || hold) {
      if (still) calm();
      if (still || fling) flow = 0;
    } else {
      const dt = Math.min(gap, 60) / 1000;
      flow += (1 - flow) * (1 - Math.exp(-dt * 3));
      clock += dt * SPEED * flow;
      const ease = 1 - Math.exp(-dt * 11);
      mouse.x += (mouse.tx - mouse.x) * ease;
      mouse.y += (mouse.ty - mouse.y) * ease;
      mouse.on += (mouse.to - mouse.on) * (1 - Math.exp(-dt * 6));
      for (const d of drops) d.age += dt;
      while (drops[0] && drops[0].age > RING_LIFE) drops.shift();
      moment++;
    }
    if (draw(still ? "still" : hold ? "hold" : "flow")) drew = true;
  };
  /** Runs the loop; a paused scene drops out again once nothing moves. */
  const wake = () => {
    awakeUntil = performance.now() + REST;
    if (raf || document.hidden) return;
    last = seen = 0;
    drew = false;
    raf = requestAnimationFrame(frame);
  };
  const sleep = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  /** Something is changing, and may take panes along. */
  const stirPanes = (e: TransitionEvent) => {
    const { target } = e;
    if (e.pseudoElement || !(target instanceof Element)) return;
    if (/color|shadow|filter/.test(e.propertyName)) return;
    if (!target.matches(PANES) && !target.querySelector(PANES)) return;
    restless = performance.now() + REST;
    wake();
  };
  const redraw = () => {
    epoch++;
    if (turning) swap();
    live.step = spare.step = 0;
    // The reserve still has the old theme.
    show(spare, false);
    const still = isStill();
    if (still) calm();
    draw(still ? "still" : "flow");
    wake();
  };

  const onVisibility = () => {
    if (document.hidden) return sleep();
    // A phone may have taken the buffers' memory back.
    live.step = spare.step = 0;
    live.kept = spare.kept = null;
    wake();
  };
  const onResize = () => {
    epoch++;
    wake();
  };
  // The class carries the theme and the paused-effects choice. Drawn at
  // once, so a theme sweep's snapshot already has the new colours.
  const classes = new MutationObserver(redraw);
  // Content that grows or arrives moves the panes below it.
  const layout = new ResizeObserver(wake);

  root.classList.toggle(STILL_CLASS, software);
  draw(isStill() ? "still" : "flow");
  wake();

  classes.observe(root, { attributes: true, attributeFilter: ["class"] });
  layout.observe(document.body);
  const undo = new AbortController();
  const { signal } = undo;
  const passive = { passive: true, signal };
  document.addEventListener("visibilitychange", onVisibility, { signal });
  // Anything on the page that moves glass: a reveal, a lift, the drift.
  document.addEventListener("transitionrun", stirPanes, { signal });
  // The keyboard's focus lights the card that holds it.
  document.addEventListener("focusin", wake, { signal });
  document.addEventListener("focusout", wake, { signal });
  window.addEventListener("resize", onResize, { signal });
  window.addEventListener("scroll", wake, passive);
  window.addEventListener("pointermove", onPointerMove, passive);
  window.addEventListener("pointerdown", onPointerDown, passive);
  window.addEventListener("pointerup", onPointerUp, passive);
  document.addEventListener("pointerout", onPointerOut, passive);
  reduceMotion.addEventListener("change", redraw, { signal });
  wantSolid.addEventListener("change", redraw, { signal });

  return () => {
    sleep();
    clearTimeout(recheck);
    classes.disconnect();
    layout.disconnect();
    undo.abort();
    root.classList.remove(STILL_CLASS);
    // The contexts go with their canvases. Not loseContext(): in
    // development React starts this twice on the same canvases, and a
    // context that was given up can't be had again.
  };
}
