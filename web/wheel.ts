import { planted } from "./sync/plant.ts";
import { APPKIT_REBOUND, TOUCH_ZOOM_BAND, TRACKPAD_BAND, TRACKPAD_ZOOM_BAND, bandZoom, banded, clampZoom, inside, unbandZoom, unbanded } from "./camera.ts";
import { onMac } from "./keys.ts";
import { appkitCoastMs } from "./physics.ts";
import type { Camera, Limits } from "./camera.ts";
import type { Area } from "./view.ts";
import type { Cam, Point } from "./types.ts";
import type { Value } from "./flight.ts";

export const LINE = 16;
const PAGE = 800;
// A pinch's deltas are a few points each; a mouse wheel's notch can be 100. One notch zooms about 1.25×, as ⌘+ does.
export const ZOOM_PER_PT = 0.01;
const MAX_ZOOM_DELTA = 25;

export type Wheel = Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "metaKey"> & { shiftKey?: boolean };

/** What a wheel event does: a pinch (⌃, as browsers send it) or ⌘-scroll zooms about the pointer; any other scroll pans.
 * A mouse's notch, a step in lines or pages or as large as one zoom step takes, zooms without a stretch. A ⇧-wheel pans
 * sideways: macOS and Chrome turn its deltas themselves, Firefox elsewhere scrolls sideways with them unturned. */
export function wheelAction({ deltaX, deltaY, deltaMode, ctrlKey, metaKey, shiftKey }: Wheel, mac = onMac(navigator.userAgent)) {
  const unit = [1, LINE, PAGE][deltaMode] ?? 1;
  if (ctrlKey || metaKey) {
    const d = Math.max(-MAX_ZOOM_DELTA, Math.min(MAX_ZOOM_DELTA, deltaY * unit));
    return { zoom: Math.exp(-d * ZOOM_PER_PT), notch: deltaMode !== 0 || Math.abs(deltaY * unit) >= MAX_ZOOM_DELTA };
  }
  if (shiftKey && !deltaX && !mac) return { pan: { x: -deltaY * unit, y: 0 } };
  return { pan: { x: -deltaX * unit, y: -deltaY * unit } };
}

// A trackpad's momentum, which browsers do not mark, is a run of deltas that never grow: this many, about 50 ms, from
// 10 pt or more. A slow drag moves 1 to 8 pt an event, slowing in runs as long; taken for momentum, it sprang back
// under the finger.
const MOMENTUM_RUN = 6;
const MOMENTUM_FROM = 10;
// A finger stopping leaves deltas of a point or two, ever further apart; one 15 ms after another is the finger at rest.
// Mid-drag a finger's deltas come every 8 ms.
const STOPPED_GAP = 15;
const STOPPED_BELOW = 2;
// a drag's first events start as slowly, 15 ms apart
const STOPPED_AFTER = 100;
// macOS hands a straight stroke to momentum on one axis alone, where the finger's events had a point or two on the
// other: three events of 8 pt or more in a row on one axis, after a finger that moved on both in two of its last five,
// are the momentum, told 10 to 27 ms after the lift on 21 of the owner's 35 strokes at the edge, where the run below
// took 44 to 120 (web/test/appkit-edge.json). A mouse's wheel, on one axis only, never is.
const HANDED_FROM = 8;
const HANDED_RUN = 3;
const WOBBLE_OF = 5;
const WOBBLED = 2;
// Momentum rises for its first 0.1 s, past the finger's last deltas, before it dies away.
const HANDED_RISING = 120;
// The finger's speed, which AppKit springs back and coasts from: AppKit's spring back on the owner's 12 strokes whose
// momentum began past the edge is Chromium's curve (camera.ts), within 0.5 to 4.3 pt rms, from the finger's speed,
// where the momentum's own deltas are up to 6 pt/ms off. It is taken over a time, not a count of events, as browsers
// group them: Firefox handed a page pan-flick-2's first 169 pt within one frame, which over its last five events read
// 12.6 pt/ms, and one event a frame 0.4 (web/test/feel-levels.test.ts); over 50 ms both read 3.5.
const FINGER_MS = 50;
// how often a trackpad's events come
const EVENT_MS = 8.3;
// A coast's start is read over longer: of 25 to 100 ms, 75 to 85 came nearest the speed AppKit's coasts began at on the
// owner's flicks, 13 % off, where AppKit's own replays of them began up to 20 % off.
const COAST_MS = 80;
// WebKit's copy of AppKit's scroller lets a stretched board stretch on its other axis too only for an event this large
const LOCK_BREAK = 10;
// what a stream keeps for the flight recorder: about 12 s of a trackpad's events
const KEEP = 1500;

/** A wheel stream as the flight recorder keeps it: times from its first event, in ms; deltas and cameras in points. */
/** A wheel event on a camera board, as the page takes it: a ⌃-wheel zooms about the pointer, any other pans; one function
 * for the page and for Node's replays of the owner's strokes (web/test/helpers/stroke-replay.ts). */
export function wheelOnCamera(view: { wheelZoom(c: Point, factor: number, notch: boolean): void; wheelPan(by: Point): void },
  e: Wheel & Pick<WheelEvent, "clientX" | "clientY">) {
  const a = wheelAction(e);
  if (a.zoom) view.wheelZoom({ x: e.clientX, y: e.clientY }, planted("zoom-slow") ? 1 + (a.zoom - 1) * 0.9 : a.zoom, a.notch!);
  else view.wheelPan(a.pan!);
}

// the one such step of the owner's 41 recorded pinches came 38 ms after a step and 33 before the next
const LONE_MS = 50;

/** Tells a trackpad's two-finger double tap, which Chromium hands a page as one cancelable ⌃-wheel of no delta: a
 * pinch's step can be one too, but others come around it, and its end cannot be cancelled. `tapped` is called once no
 * other wheel came for `LONE_MS`. */
export class DoubleTap {
  private timer: number | undefined;
  private last = -Infinity;
  private readonly tapped: (at: Point) => void;
  private readonly clock: { now: () => number; set: (f: () => void, ms: number) => number; clear: (id: number | undefined) => void };

  constructor(tapped: (at: Point) => void, clock = { now: () => performance.now(), set: (f: () => void, ms: number) => setTimeout(f, ms) as unknown as number, clear: (id: number | undefined) => clearTimeout(id) }) {
    this.tapped = tapped;
    this.clock = clock;
  }

  /** Every wheel, as it comes; whether it may be a double tap, which then zooms nothing itself. */
  take(e: Pick<WheelEvent, "deltaX" | "deltaY" | "ctrlKey" | "cancelable" | "clientX" | "clientY">): boolean {
    const t = this.clock.now(), alone = t - this.last > LONE_MS;
    this.last = t;
    this.clock.clear(this.timer);
    if (!alone || !e.ctrlKey || !e.cancelable || e.deltaX || e.deltaY) return false;
    const at = { x: e.clientX, y: e.clientY };
    this.timer = this.clock.set(() => this.tapped(at), LONE_MS);
    return true;
  }
}

/** Where a double tap zooms from `zoom`, as AppKit's smart magnify: from 100 % to 150 %, from anywhere else to 100 %. */
export const doubleTapZoom = (zoom: number) => (Math.abs(zoom - 1) < 0.005 ? 1.5 : 1);

export interface Stream {
  [k: string]: Value;
  /** When its first event came, on the page's clock. */
  at: number;
  from: number[];
  limits: number[];
  stage: number[];
  /** Each event: [t, dx, dy, camera x, camera y]. */
  events: number[][];
  /** When momentum was taken from its deltas: by the spring, or by AppKit's coast. */
  bounced: number[];
}

const tenth = (n: number) => Math.round(n * 10) / 10;

/**
 * A wheel's pan, which has no end to wait for: past the board's edge it stretches. Momentum handed to one axis is
 * AppKit's: a stretch springs back at once, and otherwise the board coasts on its own, its deltas ignored. Other
 * momentum that carries the board past the edge bounces back at once, as a coast does, and so does a stretch once the
 * finger stops; what is left is ignored; a push, a delta larger than the momentum's or the other way, takes the stretch
 * up again where the spring has it. `idle()` ends the stream.
 */
export class WheelPan {
  camera: Camera;
  limitsAt: (zoom: number) => Limits;
  stage: () => Area;
  /** Where the deltas ask the camera to be, before the band; null between streams. */
  raw: Cam | null = null;
  limits: Limits | null = null;
  prev: Point = { x: 0, y: 0 };
  run = 0;
  runFrom = 0;
  last = 0;
  /** The least delta since momentum went to the spring; 0 while the deltas move the camera. */
  bounced = 0;
  /** Whether the momentum being ignored was told by its one axis. */
  handed = false;
  /** How many events in a row have moved on one axis alone, as momentum does, and when the first came. */
  oneAxis = 0;
  oneAxisFrom = 0;
  /** Where the camera was before the first of them. */
  handedAt: Point = { x: 0, y: 0 };
  /** Whether each of the last few events moved on both axes, latest last. */
  wobble: boolean[] = [];
  /** The events of the last 2 FINGER_MS, [t, x, y], for the finger's speed. */
  recent: number[][] = [];
  /** A rise over handed momentum waits an event, as two of its events merged into one carry twice a delta. */
  rose = false;
  stream: Stream | null = null;
  t0 = 0;
  /** Given each stream as it ends, for the flight recorder. */
  onStream: (s: Stream) => void = () => {};

  constructor(camera: Camera, limitsAt: (zoom: number) => Limits, stage: () => Area) {
    this.camera = camera;
    this.limitsAt = limitsAt;
    this.stage = stage;
  }

  get active() {
    return this.raw !== null;
  }

  scroll(by: Point, t: number) {
    this.scrolled(by, t);
    const st = this.stream, c = this.camera.cam;
    if (st && st.events.length < KEEP) st.events.push([tenth(t - this.t0), tenth(by.x), tenth(by.y), tenth(c.x), tenth(c.y)]);
  }

  scrolled(by: Point, t: number) {
    const mag = Math.hypot(by.x, by.y), prev = Math.hypot(this.prev.x, this.prev.y);
    const same = by.x * this.prev.x + by.y * this.prev.y > 0;
    if (same && mag <= prev) this.run++;
    else [this.run, this.runFrom] = [1, mag];
    this.prev = by;
    const minor = Math.min(Math.abs(by.x), Math.abs(by.y)), major = Math.max(Math.abs(by.x), Math.abs(by.y));
    if (minor === 0 && major >= HANDED_FROM && same && (this.oneAxis || this.wobble.filter(Boolean).length >= WOBBLED)) {
      if (!this.oneAxis++) [this.oneAxisFrom, this.handedAt] = [t, { x: this.camera.cam.x, y: this.camera.cam.y }];
    } else this.oneAxis = 0;
    this.wobble = [...this.wobble.slice(1 - WOBBLE_OF), minor !== 0];
    this.recent = [...this.recent.filter(([u]) => u >= t - 2 * FINGER_MS), [t, by.x, by.y]];
    if (this.bounced) {
      // momentum only dies away, by whole points that wobble by one: a rise of two over its lowest, or a turn, is a
      // finger, however much slower than the momentum was
      this.bounced = Math.min(this.bounced, mag);
      const dying = same && mag < this.bounced + 2;
      let momentum = dying;
      if (this.handed) {
        // momentum told by its one axis is over once both axes move again; it rises as it begins, and a rise later waits
        // an event, as two of its events merged into one carry twice a delta
        const rising = same && t - this.oneAxisFrom < HANDED_RISING;
        const onPace = same && this.onPace(t);
        momentum = minor === 0 && (dying || rising || onPace || !this.rose);
        this.rose = momentum && !dying && !rising && !onPace;
      }
      if (momentum) return;
      this.bounced = 0;
      this.handed = false;
      this.rose = false;
      this.raw = null;
    }
    const s = this.stage(), cam = this.camera.cam;
    if (!this.raw) {
      this.limits = this.limitsAt(cam.zoom);
      this.raw = unbanded(cam, this.limits, s, TRACKPAD_BAND);
      this.last = t;
    }
    if (!this.stream) {
      const l = this.limits!;
      this.t0 = t;
      this.stream = { at: tenth(t), from: [tenth(cam.x), tenth(cam.y), cam.zoom], limits: [l.x0, l.x1, l.y0, l.y1].map(tenth), stage: [s.right - s.left, s.bottom - s.top], events: [], bounced: [] };
    }
    // no cap past the edge: one stopped a slow drag dead at a third of the window, and momentum, which would wind the
    // band up, goes to the spring instead
    const l = this.limits!;
    this.raw = this.pulled(this.raw, by, l);
    const gap = t - this.last;
    const to = banded(this.raw, l, s, TRACKPAD_BAND), dt = Math.max(8, gap);
    const v = { x: (to.x - cam.x) / dt, y: (to.y - cam.y) / dt, zoom: 0 };
    this.last = t;
    this.camera.set(to);
    const back = inside(to, l);
    const stretched = back.x !== to.x || back.y !== to.y;
    if (this.oneAxis >= HANDED_RUN) {
      // AppKit moves by none of momentum's deltas: from the finger's speed, a stretch springs back at once on Chromium's
      // curve, which is AppKit's, and otherwise the board coasts on as AppKit's does, bouncing where it meets the edge
      const f = this.fingerSpeed(this.oneAxisFrom);
      this.bounced = mag;
      this.handed = true;
      this.rose = false;
      this.stream?.bounced.push(Math.round(t - this.t0));
      this.coastOn(this.coastSpeed(this.oneAxisFrom), t, stretched ? { to: back, v: f } : undefined);
      return;
    }
    const momentum = this.run >= MOMENTUM_RUN && this.runFrom >= MOMENTUM_FROM && mag < this.runFrom;
    const stopped = gap >= STOPPED_GAP && mag <= STOPPED_BELOW && prev <= STOPPED_BELOW && t - this.t0 >= STOPPED_AFTER;
    if (stretched && (momentum || stopped)) {
      this.bounced = mag;
      this.stream?.bounced.push(Math.round(t - this.t0));
      this.camera.rebound(back, stopped ? { x: 0, y: 0 } : v, APPKIT_REBOUND);
    }
  }

  /** Where `by` takes `raw`: a board stretched past one edge stops at the other axis's, as AppKit's does, but for an event
   * of LOCK_BREAK pt or more that goes further along that axis. */
  pulled(raw: Cam, by: Point, l: Limits): Cam {
    const to = { ...raw, x: raw.x + by.x, y: raw.y + by.y };
    const past = (k: "x" | "y") => raw[k] < l[`${k}0`] || raw[k] > l[`${k}1`];
    const stop = (k: "x" | "y", other: "x" | "y") => {
      if (!past(k) && past(other) && (Math.abs(by[k]) < LOCK_BREAK || Math.abs(by[k]) < Math.abs(by[other]))) to[k] = Math.max(l[`${k}0`], Math.min(l[`${k}1`], to[k]));
    };
    stop("x", "y");
    stop("y", "x");
    return to;
  }

  /** Whether the last three events, at `t`, went no faster together than the momentum's slowest: a browser held up hands
   * over several as one, and two such in a row, taken for a finger, stopped a coast dead. */
  onPace(t: number) {
    const last = this.recent.slice(-4);
    if (last.length < 4) return false;
    const moved = last.slice(1).reduce((m, [, x, y]) => m + Math.hypot(x!, y!), 0);
    return moved <= ((this.bounced + 2) * (t - last[0]![0]!)) / EVENT_MS;
  }

  /** Coasts on from the finger's speed `f` as AppKit does from the lift, to where its coast ends and when: the events that
   * told the lift, at `t`, have gone part of the way. An axis past the edge springs `back` instead, at once, and the other
   * coasts by its own speed alone. */
  coastOn(f: Point, t: number, back?: { to: Point; v: Point }) {
    const cam = this.camera.cam, stretched = (k: "x" | "y") => back && back.to[k] !== cam[k];
    if (back) f = { x: stretched("x") ? 0 : f.x, y: stretched("y") ? 0 : f.y };
    const over = appkitCoastMs(Math.hypot(f.x, f.y)), left = Math.max(8, over - (t - this.oneAxisFrom));
    const to = (k: "x" | "y") => (stretched(k) ? 0 : ((this.handedAt[k] + (f[k] * over) / 4 - cam[k]) * 4) / left);
    let v = { x: to("x"), y: to("y") };
    // never back against the finger, where they went further than AppKit's whole coast
    if (v.x * f.x + v.y * f.y <= 0) v = { x: 0, y: 0 };
    if (back) this.camera.bounce(back.to, back.v, v, left);
    else this.camera.coast(v, left);
  }

  /** The finger's speed in pt/ms over the FINGER_MS before `before`, when momentum took over, or since the stream
   * began, an event's worth before its first. */
  fingerSpeed(before: number): Point {
    const w = Math.max(8, Math.min(FINGER_MS, before - this.t0 + 8));
    const moved = this.recent.slice(0, -this.oneAxis).filter(([t]) => t >= before - w).reduce((m, [, x, y]) => ({ x: m.x + x, y: m.y + y }), { x: 0, y: 0 });
    return { x: moved.x / w, y: moved.y / w };
  }

  /** The speed AppKit's coast starts at: the finger's over the COAST_MS before `before`. An event's delta is the way since
   * the event before, so one that reaches back out of them counts by its share. */
  coastSpeed(before: number): Point {
    const w = Math.max(8, Math.min(COAST_MS, before - this.t0 + 8)), moved = { x: 0, y: 0 };
    // by their order: the finger's last event can come with the momentum's first, in the same ms
    this.recent.slice(0, -this.oneAxis).forEach(([t, x, y], i) => {
      const since = t - (this.recent[i - 1]?.[0] ?? t - 8), share = Math.max(0, Math.min(1, (t - (before - w)) / Math.max(1, since)));
      moved.x += x * share;
      moved.y += y * share;
    });
    return { x: moved.x / w, y: moved.y / w };
  }

  /** The stream has rested: a stretch springs back. */
  idle() {
    this.end();
    if (this.camera.moving) return;
    const cam = this.camera.cam, back = inside(cam, this.limitsAt(cam.zoom));
    if (back.x !== cam.x || back.y !== cam.y) this.camera.rebound(back, { x: 0, y: 0 }, APPKIT_REBOUND);
    else this.camera.coast({ x: 0, y: 0 });
  }

  /** Forgets the stream, as a zoom does. */
  end() {
    if (this.stream) this.onStream(this.stream);
    this.stream = null;
    this.raw = null;
    this.bounced = 0;
    this.handed = false;
    this.rose = false;
    this.run = 0;
    this.oneAxis = 0;
    this.wobble = [];
    this.recent = [];
    this.prev = { x: 0, y: 0 };
  }
}

// AppKit's hold at 100 %, measured with made-up pinches (web/test/appkit-hold.json, #385): a step that lands past 100 %
// from the side the pinch came from, and no further than this, zooms by this share of itself
const HOLD_WITHIN = 0.05;
const HOLD_SHARE = 0.05;

/** Which side of 100 % a zoom is, from its natural log. */
const sideOf = (log: number) => (Math.abs(log) < 1e-6 ? 0 : Math.sign(log));

/** A ⌃-wheel pinch, which has no end to wait for: past a zoom limit it stretches as AppKit's does, and `idle()`, once
 * the stream rests, springs it back around the pointer. */
export class WheelZoom {
  camera: Camera;
  /** The zoom the steps ask for, before the band, in natural-log units; null between streams. */
  raw: number | null = null;
  /** Where the pointer last was, which a spring back keeps its world point under; null once the zoom is back within the
   * limits, as the board's camera clears it. */
  focus: Point | null = null;
  /** The band the stream stretches by. */
  band = TRACKPAD_ZOOM_BAND;
  /** The side of 100 % the pinch came from, which it is held leaving. */
  from = 0;
  /** A zoom held past 100 %, and the pointer: it springs back to 100 % once the pinch is over. */
  held: { zoom: number; at: Point } | null = null;

  constructor(camera: Camera) {
    this.camera = camera;
  }

  get active() {
    return this.raw !== null;
  }

  /** The camera to show for a step zooming by `factor` about `c`. */
  step(c: Point, factor: number): Cam {
    const cam = this.camera.cam;
    if (this.raw === null) {
      // a touch pinch's settle, caught stretched further than a trackpad's band reaches, is taken up by the band that
      // made it
      this.band = Math.abs(Math.log(cam.zoom / clampZoom(cam.zoom))) < TRACKPAD_ZOOM_BAND.reach ? TRACKPAD_ZOOM_BAND : TOUCH_ZOOM_BAND;
      this.raw = Math.log(unbandZoom(cam.zoom, this.band));
      this.from = sideOf(this.raw);
    }
    const to = this.raw + Math.log(factor);
    const holds = this.from !== 0 && sideOf(to) === -this.from && Math.abs(Math.exp(to) - 1) <= HOLD_WITHIN;
    this.raw = holds ? this.raw + Math.log1p((factor - 1) * HOLD_SHARE) : to;
    if (!holds) this.from = sideOf(to);
    const zoom = bandZoom(Math.exp(this.raw), this.band);
    this.held = holds && sideOf(this.raw) === -this.from ? { zoom, at: c } : null;
    this.focus = c;
    return { x: c.x - ((c.x - cam.x) / cam.zoom) * zoom, y: c.y - ((c.y - cam.y) / cam.zoom) * zoom, zoom };
  }

  /** The stream has rested: a stretch springs back, and a zoom held past 100 % to it. */
  idle() {
    this.end();
    // an animation begun since, as ⌘− or find's glide, keeps its own zoom within the limits
    if (this.camera.moving || this.unhold()) return;
    if (this.focus) this.camera.reboundZoom(this.focus, TRACKPAD_ZOOM_BAND);
  }

  /** Springs a zoom still held past 100 % to it; whether it was. */
  unhold() {
    const h = this.held;
    this.held = null;
    if (h?.zoom !== this.camera.cam.zoom) return false;
    this.camera.reboundZoom(h.at, TRACKPAD_ZOOM_BAND, 1);
    return true;
  }

  end() {
    this.raw = null;
  }
}
