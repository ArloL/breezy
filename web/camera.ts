import { decay, coastOffset, eased, easedOffset, rubber, unrubber } from "./physics.ts";
import { planted } from "./sync/plant.ts";
import type { Cam, Point, Rect } from "./types.ts";
import type { Area } from "./view.ts";

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

// A critically damped spring with a 0.4 s response, per millisecond.
const STIFFNESS = (2 * Math.PI / 400) ** 2;
const DAMPING = 2 * Math.sqrt(STIFFNESS);
/** The same spring for Motion, in seconds, for what moves with the camera: a card turning as the board pans to show it. */
export const CAMERA_SPRING = { type: "spring", stiffness: STIFFNESS * 1e6, damping: DAMPING * 1e3, mass: 1 };
const STEP = 4;
const STOP_V = 0.02; // pt/ms, where UIKit lets a coast end
// A stretch rebounds as Chromium's Mac rubber band does, after AppKit's: (x0 + 0.31·v·t)·e^(−12.5·t), t in seconds
// (content/renderer/input/input_scroll_elasticity_controller.cc, BSD). It sets off at once, where a spring eases in.
const REBOUND_AMPLITUDE = 0.31;
const REBOUND_RATE = 20 / 1.6;
// AppKit's scroll view springs back critically damped, easing out of the stretch: (x0 + (v + ω·x0)·t)·e^(−ω·t) at 19/s
// fits the owner's held pushes lifted with no momentum within 1.9 pt, Chromium's curve above within 3.8
export const APPKIT_REBOUND = 19;
/** A zoom's band past a limit, in natural-log units: the most it stretches, what it shows for a pull and the pull it shows
 * as that, and its spring back, AppKit's at a rate in 1/s or UIKit's in ms. */
export interface ZoomBand { reach: number; shown: (pull: number) => number; pull: (shown: number) => number; back: { w: number } | { ms: number } }
/** AppKit's: `rubber` at stiffness `c`, sprung back at `w`. */
export const trackpadBand = (reach: number, c: number, w: number): ZoomBand => ({ reach, shown: (x) => rubber(x, reach, c), pull: (y) => unrubber(y, reach, c), back: { w } });
// fits AppKit's replays of the owner's 29 pinches past a limit (scripts/fit-zoom-band.ts): their peaks within 0.0097 in
// natural-log units on average, 0.034 at worst, and the spring back within 23 ms; AppKit's own springs at once, where
// a ⌃-wheel stream waits WHEEL_REST to rest
export const TRACKPAD_ZOOM_BAND = trackpadBand(0.26, 0.053, 24);
// UIKit shows 2 − 1/r times a limit for r times it, and the inverse below: 566 frames of 20 pinches, within 0.0003 in log units
// it springs back by easing the zoom over 215 ms: fitted on 10 of those pinches, within 2 % of the stretch on the other 10
export const TOUCH_ZOOM_BAND: ZoomBand = {
  reach: Math.LN2,
  shown: (x) => Math.sign(x) * Math.log(2 - Math.exp(-Math.abs(x))),
  pull: (y) => -Math.sign(y) * Math.log(2 - Math.exp(Math.min(Math.abs(y), Math.LN2 * 0.999))),
  back: { ms: 215 },
};

/** How far the board reaches past its outermost card or lane, in board points whatever the zoom, as Freeform's does. */
export const MARGIN = 1194;
// Freeform's pan stretches a little softer than UIKit's 0.55: past an edge, 0.5 fits its stretch on either axis.
const PAN_BAND = 0.5;
// AppKit's scroll view stretches by the same formula, far stiffer: 0.07 fits 4,238 frames of the owner's trackpad
// pushes within 3 pt (web/test/appkit-edge.json), 1,200 pt pushed stretching 78 on a 1,158 pt board.
export const TRACKPAD_BAND = 0.07;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const limitOf = (z: number) => (z > MAX_ZOOM ? MAX_ZOOM : z < MIN_ZOOM ? MIN_ZOOM : 0);

/** The zoom shown for `raw`: past a limit, stretched by `band`. */
export function bandZoom(raw: number, band: ZoomBand): number {
  const l = limitOf(raw);
  return l ? l * Math.exp(band.shown(Math.log(raw / l))) : raw;
}

/** The raw zoom `bandZoom` shows as `shown`: a stretch taken up again does not jump. */
export function unbandZoom(shown: number, band: ZoomBand): number {
  const l = limitOf(shown);
  return l ? l * Math.exp(band.pull(Math.log(shown / l))) : shown;
}

/** The camera positions a pan may reach, on each axis. */
export interface Limits {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** What `rects` span; an empty board spans its origin. */
export function extent(rects: Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** The board: `content` and the margin, and what last showed at rest, `seen`, so that its edge shows only when pulled. */
export function boardOf(content: Rect, seen: Rect | null): Rect {
  const b = { x: content.x - MARGIN, y: content.y - MARGIN, w: content.w + 2 * MARGIN, h: content.h + 2 * MARGIN };
  return seen ? union(b, seen) : b;
}

/** The world `s` shows through camera `c`. */
export const seenFrom = (c: Cam, s: Area): Rect =>
  ({ x: (s.left - c.x) / c.zoom, y: (s.top - c.y) / c.zoom, w: (s.right - s.left) / c.zoom, h: (s.bottom - s.top) / c.zoom });

export const takeIn = (a: Rect | null, b: Rect): Rect => (a ? union(a, b) : b);

/** Keeps `board` over all of screen `s`; when it is smaller, within it. */
export function panLimits(board: Rect, zoom: number, s: Area): Limits {
  const axis = (at: number, size: number, lo: number, hi: number) => {
    const gap = Math.max(0, hi - lo - size * zoom);
    return [hi - gap - (at + size) * zoom, lo + gap - at * zoom];
  };
  const [x0, x1] = axis(board.x, board.w, s.left, s.right);
  const [y0, y1] = axis(board.y, board.h, s.top, s.bottom);
  return { x0, x1, y0, y1 };
}

export const inside = (c: Cam, l: Limits): Cam => ({ ...c, x: clamp(c.x, l.x0, l.x1), y: clamp(c.y, l.y0, l.y1) });

/** `l` stretched to take in `c`, so that a gesture begun outside the limits does not jump. */
export const widened = (l: Limits, c: Cam): Limits => ({ x0: Math.min(l.x0, c.x), x1: Math.max(l.x1, c.x), y0: Math.min(l.y0, c.y), y1: Math.max(l.y1, c.y) });

/** Camera `c`, rubber-banded where it is past `l`, over the size of screen `s`, as stiff as `k`. */
export function banded(c: Cam, l: Limits, s: Area, k = PAN_BAND): Cam {
  const band = (v: number, lo: number, hi: number, d: number) => clamp(v, lo, hi) + rubber(v - clamp(v, lo, hi), d, k);
  return { ...c, x: band(c.x, l.x0, l.x1, s.right - s.left), y: band(c.y, l.y0, l.y1, s.bottom - s.top) };
}

/** The camera that `banded` would draw as `c`: a stretch picked up again does not jump. */
export function unbanded(c: Cam, l: Limits, s: Area, k = PAN_BAND): Cam {
  const band = (v: number, lo: number, hi: number, d: number) => clamp(v, lo, hi) + unrubber(v - clamp(v, lo, hi), d, k);
  return { ...c, x: band(c.x, l.x0, l.x1, s.right - s.left), y: band(c.y, l.y0, l.y1, s.bottom - s.top) };
}

type AxisKey = "x" | "y" | "z";

interface Axis {
  coast?: { from: number; v: number; t0: number; over?: number };
  spring?: { value: number; v: number; to: number };
  /** `w`: AppKit's critically damped spring at that rate, 1/s; Chromium's curve without. */
  rebound?: { from: number; v: number; to: number; t0: number; w?: number };
  /** From one zoom to another, eased in and out over `ms`. */
  ease?: { from: number; to: number; t0: number; ms: number };
}

type Axes = Partial<Record<AxisKey, Axis>>;

export interface Clock {
  now?: () => number;
  raf?: (f: (t: number) => void) => number;
  caf?: (id: number) => void;
}

/**
 * Moves the camera as UIScrollView does: coasting after a flick, rubber-banding past the zoom limits and
 * springing to where the app sends it. Zoom moves in log space, so zooming in and out feel alike.
 * `apply(cam)` draws a camera.
 */
export class Camera {
  apply: (cam: Cam) => void;
  now: () => number;
  raf: (f: (t: number) => void) => number;
  caf: (id: number) => void;
  cam: Cam;
  axes: Axes | null;
  frame: number;
  last: number;
  /** Where a coast must stop at a given zoom; none, by default, leaves the camera free. */
  limits: ((zoom: number) => Limits) | null;
  /** Called when a coast or spring ends. */
  onRest: () => void;
  /** A zoom's rebound keeps `world` under `focus`, moving by `shift` as it goes, to end within the limits; a `flick`
   * coasts on under it. */
  around: { focus: Point; world: Point; shift: Point; from: number; to: number; flick?: { v: Point; t0: number } } | null = null;

  /** An animated zoom's pan goes by its zoom, so that the point it is about holds still all the way. */
  private along: { from: Cam; to: Cam } | null = null;

  constructor(
    apply: (cam: Cam) => void,
    { now = () => performance.now(), raf = (f) => requestAnimationFrame(f), caf = (id) => cancelAnimationFrame(id) }: Clock = {},
  ) {
    this.apply = apply;
    this.now = now;
    this.raf = raf;
    this.caf = caf;
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.axes = null;
    this.frame = 0;
    this.last = 0;
    this.limits = null;
    this.onRest = () => {};
  }

  get moving() {
    return this.axes !== null;
  }

  /** Where the camera is going: a spring's end on each axis it springs, else where it is. */
  goal(): Cam {
    const a = this.axes;
    if (!a || planted("reveal-current")) return { ...this.cam };
    const to = (k: AxisKey, now: number) => a[k]?.spring?.to ?? a[k]?.rebound?.to ?? now;
    if (this.along) return { ...this.along.to };
    const r = this.around;
    if (r) return { x: r.focus.x - r.world.x * Math.exp(r.to) + r.shift.x, y: r.focus.y - r.world.y * Math.exp(r.to) + r.shift.y, zoom: Math.exp(r.to) };
    return { x: to("x", this.cam.x), y: to("y", this.cam.y), zoom: a.z?.spring ? Math.exp(a.z.spring.to) : this.cam.zoom };
  }

  set(cam: Cam) {
    this.stop();
    this.cam = { x: cam.x, y: cam.y, zoom: cam.zoom };
    this.apply(this.cam);
  }

  stop() {
    if (this.frame) this.caf(this.frame);
    this.frame = 0;
    this.axes = null;
    this.around = null;
    this.along = null;
  }

  /** Coasts the pan from velocity `v` in pt/ms, as Freeform's; given how long it takes to rest, `over` ms, as AppKit's. */
  coast(v: Point, over?: number) {
    const l = this.limits?.(this.cam.zoom);
    const to = l ? inside(this.cam, l) : this.cam;
    if (Math.hypot(v.x, v.y) < STOP_V && to.x === this.cam.x && to.y === this.cam.y) {
      this.stop();
      return this.onRest();
    }
    const t0 = this.now();
    this.run({
      x: { coast: { from: this.cam.x, v: v.x, t0, over } },
      y: { coast: { from: this.cam.y, v: v.y, t0, over } },
    });
  }

  /** A finger's pan by `by`: a zoom's spring back runs on under it. */
  panBy(by: Point) {
    const { x, y, zoom } = this.cam, a = this.around;
    if (a) a.focus = { x: a.focus.x + by.x, y: a.focus.y + by.y };
    else this.set({ x: x + by.x, y: y + by.y, zoom });
  }

  /** Coasts from `panBy`'s pan, let go at `v` in pt/ms. */
  flick(v: Point) {
    if (this.around) this.around.flick = { v, t0: this.now() };
    else this.coast(v);
  }

  /** Springs to `target`, starting from velocity `v` (pt/ms, and zoom as a fraction per ms). */
  springTo(target: Cam, v: Cam = { x: 0, y: 0, zoom: 0 }) {
    this.run({
      x: { spring: { value: this.cam.x, v: v.x, to: target.x } },
      y: { spring: { value: this.cam.y, v: v.y, to: target.y } },
      z: { spring: { value: Math.log(this.cam.zoom), v: v.zoom, to: Math.log(target.zoom) } },
    });
  }

  /** Springs the zoom to `to`'s, about the one point that has the same place on screen in both cameras. */
  zoomTo(to: Cam) {
    const from = { ...this.cam }, z = Math.log(from.zoom);
    // as good as a pan: the point is too far off
    if (Math.abs(Math.log(to.zoom) - z) < 1e-3) return this.springTo(to);
    this.run({ z: { spring: { value: z, v: 0, to: Math.log(to.zoom) } } });
    this.along = { from, to: { ...to } };
  }

  /** Back from past the board's edge to `target`, from velocity `v` in pt/ms; with `w`, as AppKit's spring at that rate. */
  rebound(target: Cam, v: Point = { x: 0, y: 0 }, w?: number) {
    const t0 = this.now();
    this.run({
      x: { rebound: { from: this.cam.x, v: v.x, to: target.x, t0, w } },
      y: { rebound: { from: this.cam.y, v: v.y, to: target.y, t0, w } },
    });
  }

  /** Back to `to` from velocity `v` on each axis past the board's edge; the other coasts from `free`, resting after `over` ms. */
  bounce(to: Point, v: Point, free: Point, over: number) {
    const t0 = this.now();
    const axis = (k: "x" | "y"): Axis => (to[k] === this.cam[k] ? { coast: { from: this.cam[k], v: free[k], t0, over } } : { rebound: { from: this.cam[k], v: v[k], to: to[k], t0 } });
    this.run({ x: axis("x"), y: axis("y") });
  }

  /** Ends a touch: a zoom past a limit springs back to it around screen point `focus`; otherwise the pan coasts on from `v`. */
  settle(focus: Point, v: Point = { x: 0, y: 0 }) {
    if (clampZoom(this.cam.zoom) === this.cam.zoom) return this.coast(v);
    this.reboundZoom(focus, TOUCH_ZOOM_BAND);
  }

  /** A press catches a coast or a spring where it is; a zoom's spring back runs on, as a stretch is never left behind. */
  catch() {
    if (!this.around) this.stop();
  }

  /** Back from past a zoom limit to it, or to zoom `z`, the world point under `focus` kept there, as `band` springs back. */
  reboundZoom(focus: Point, { back }: ZoomBand, z = clampZoom(this.cam.zoom)) {
    const { x, y, zoom } = this.cam;
    if (z === zoom) return;
    const world = { x: (focus.x - x) / zoom, y: (focus.y - y) / zoom };
    const at = { x: focus.x - world.x * z, y: focus.y - world.y * z, zoom: z }, l = this.limits?.(z), to = l ? inside(at, l) : at;
    const t0 = this.now();
    this.run({ z: "ms" in back ? { ease: { from: zoom, to: z, t0, ms: back.ms } } : { rebound: { from: Math.log(zoom), v: 0, to: Math.log(z), t0, w: back.w } } });
    this.around = { focus, world, shift: { x: to.x - at.x, y: to.y - at.y }, from: Math.log(zoom), to: Math.log(z) };
  }

  run(axes: Axes) {
    this.stop();
    this.axes = axes;
    this.last = this.now();
    this.frame = this.raf((t) => this.step(t));
  }

  /** Takes frame `t`'s step now, for whoever reads the camera in that frame before its own callback, which then won't. */
  stepNow(t: number) {
    if (!this.frame || t <= this.last) return;
    this.caf(this.frame);
    this.step(t);
  }

  step(t: number) {
    this.frame = 0;
    const axes = this.axes;
    if (!axes) return;
    const dt = Math.min(64, Math.max(0, t - this.last));
    // a frame can be from before a motion began, 490 ms on a busy phone, and a coast run backwards grows without end
    const since = (t0: number) => Math.max(0, t - t0);
    this.last = t;
    let busy = false;
    for (const [k, a] of Object.entries(axes) as [AxisKey, Axis][]) {
      if (a.coast) {
        const c = a.coast;
        const elapsed = since(c.t0);
        this.put(k, c.from + (c.over ? easedOffset(c.v, elapsed, c.over) : coastOffset(c.v, elapsed)));
        const l = this.limits?.(this.cam.zoom);
        const to = l ? inside(this.cam, l)[k as "x" | "y"] : this.cam[k as "x" | "y"];
        if (to !== this.cam[k as "x" | "y"]) {
          // past the edge: what is left of the coast carries into the rebound, which is the bounce
          a.coast = undefined;
          a.rebound = { from: this.cam[k as "x" | "y"], v: c.over ? eased(c.v, elapsed, c.over) : decay(c.v, elapsed), to, t0: t };
          busy = true;
        } else if (Math.abs(c.over ? eased(c.v, elapsed, c.over) : decay(c.v, elapsed)) >= STOP_V) busy = true;
      } else if (a.rebound) {
        const r = a.rebound, sec = since(r.t0) / 1000;
        const x0 = r.from - r.to, v = r.v * 1000;
        const at = (s: number) => (r.w ? (x0 + (v + r.w * x0) * s) * Math.exp(-r.w * s) : (x0 + REBOUND_AMPLITUDE * v * s) * Math.exp(-REBOUND_RATE * s));
        const off = at(sec);
        // done within a point of the edge, unless its speed is still carrying it out, as from right at the edge
        if (Math.abs(off) < (k === "z" ? 1e-4 : 1) && Math.abs(at(sec + 0.008)) <= Math.abs(off)) this.put(k, r.to);
        else {
          this.put(k, r.to + off);
          busy = true;
        }
      } else if (a.ease) {
        const e = a.ease, u = Math.min(1, since(e.t0) / e.ms);
        this.put(k, Math.log(e.to + ((e.from - e.to) * (1 + Math.cos(Math.PI * u))) / 2));
        if (u < 1) busy = true;
      } else if (a.spring) {
        const s = a.spring;
        for (let left = dt; left > 0; left -= STEP) {
          const h = Math.min(STEP, left);
          s.v += (-STIFFNESS * (s.value - s.to) - DAMPING * s.v) * h;
          s.value += s.v * h;
        }
        const settled = k === "z" ? Math.abs(s.value - s.to) < 1e-5 && Math.abs(s.v) < 1e-7 : Math.abs(s.value - s.to) < 0.01 && Math.abs(s.v) < 1e-4;
        if (settled) s.value = s.to;
        else busy = true;
        this.put(k, s.value);
      }
    }
    const { along } = this;
    if (along) {
      const { from, to } = along, p = (this.cam.zoom - from.zoom) / (to.zoom - from.zoom);
      Object.assign(this.cam, busy ? { x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p } : to);
    }
    const a = this.around, f = a?.flick;
    if (a) {
      const p = (Math.log(this.cam.zoom) - a.from) / (a.to - a.from);
      const gone = (v = 0) => (f ? coastOffset(v, since(f.t0)) : 0);
      this.cam.x = a.focus.x + gone(f?.v.x) - a.world.x * this.cam.zoom + a.shift.x * p;
      this.cam.y = a.focus.y + gone(f?.v.y) - a.world.y * this.cam.zoom + a.shift.y * p;
      // exactly at the limit, which exp(log(limit)) may miss by a bit
      if (!busy) this.cam.zoom = clampZoom(this.cam.zoom);
    }
    this.apply(this.cam);
    if (busy) this.frame = this.raf((t2) => this.step(t2));
    else {
      this.axes = null;
      this.around = null;
      this.along = null;
      if (f) this.coast({ x: decay(f.v.x, since(f.t0)), y: decay(f.v.y, since(f.t0)) });
      else this.onRest();
    }
  }

  put(k: AxisKey, value: number) {
    if (k === "z") this.cam.zoom = Math.exp(value);
    else this.cam[k] = value;
  }
}

/** The camera that pans the least from `cam` to show world rect `r` in screen area `a`, `pad` in from its edges, less
 * where `a` is too small for that, 16 at least; or null when it shows. A rect too big to fit shows its left edge and its
 * `prefer` one. As BreezyKit's Rect.revealShift, held to BreezyKit/Tests/Fixtures/reveal.json. */
export function revealing(cam: Cam, r: Rect, a: Area, prefer: "top" | "bottom" = "top", pad = 16): Cam | null {
  const { zoom } = cam;
  let { x, y } = cam;
  const s = { x: r.x * zoom + cam.x, y: r.y * zoom + cam.y };
  const w = r.w * zoom;
  const h = r.h * zoom;
  const px = Math.min(pad, Math.max(16, (a.right - a.left - w) / 2)), py = Math.min(pad, Math.max(16, (a.bottom - a.top - h) / 2));
  if (w + 2 * px > a.right - a.left || s.x < a.left + px) x += a.left + px - s.x;
  else if (s.x + w > a.right - px) x += a.right - px - (s.x + w);
  if (h + 2 * py > a.bottom - a.top) y += prefer === "bottom" ? a.bottom - py - (s.y + h) : a.top + py - s.y;
  else if (s.y < a.top + py) y += a.top + py - s.y;
  else if (s.y + h > a.bottom - py) y += a.bottom - py - (s.y + h);
  return x === cam.x && y === cam.y ? null : { x, y, zoom };
}

/** Where a zoom by factor `by`, asked for by a key or a menu, holds still in view `a` with `selected` selected: the
 * middle of those at least partly in view, or on the view's edge nearest it; moved so far that what fits ends wholly in
 * view. Null with none in view. As BreezyKit's Rect.zoomPoint, held to BreezyKit/Tests/Fixtures/zoom-point.json. */
export function zoomPoint(selected: Rect[], a: Area, by: number): Point | null {
  const seen = selected.filter((r) => r.x < a.right && r.x + r.w > a.left && r.y < a.bottom && r.y + r.h > a.top);
  if (!seen.length) return null;
  const axis = (at: number, size: number, lo: number, hi: number) => {
    const c = clamp(at + size / 2, lo, hi), end = c + (at - c) * by;
    if (by === 1 || size * by > hi - lo) return c;
    return c + (clamp(end, lo, hi - size * by) - end) / (1 - by);
  };
  const r = extent(seen);
  return { x: axis(r.x, r.w, a.left, a.right), y: axis(r.y, r.h, a.top, a.bottom) };
}
