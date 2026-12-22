import type { Point } from "./types.ts";

export const HOLD_MS = 300;
export const SLOP = 8;
/** UIKit zooms from where two fingers have gone this much closer or apart: 40 of 40 pinches, begun 70 to 330 pt apart. */
export const PINCH_SLOP = 8;
export const DOUBLE_MS = 300;
export const DOUBLE_SLOP = 32;
const VELOCITY_MS = 80;
/** The time between two samples of a finger, at 60 Hz. */
const SAMPLE_MS = 17;

const ZERO = Object.freeze({ x: 0, y: 0 });
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

interface Sample extends Point {
  t: number;
}

function velocity(track: Sample[], t: number): Point {
  const i = track.findIndex((s) => t - s.t <= VELOCITY_MS), n = track.length;
  if (i < 0 || i === n - 1) return { ...ZERO };
  // by the last three at least: of two, as a busy page gets, the first can be ahead of the finger, and the speed backwards
  const a = track[Math.max(0, Math.min(i, n - 3))]!, b = track[n - 1]!;
  const dt = b.t - a.t;
  return dt > 0 ? { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt } : { ...ZERO };
}

/**
 * Turns pointer events into taps, holds, drags and two-finger pinches for `h`; times in ms. A tap
 * followed by a touch that moves zooms with one finger, as in Maps.
 */
export interface GestureHandler {
  tap(p: Point): void;
  doubleTap(p: Point): void;
  hold(p: Point): void;
  holdEnd(p: Point): void;
  holdCancel(): void;
  /** `held` and `now`: whether after a hold, and where the finger is on the board now, which its page may have scrolled
   * under since `p0`; `p` counts from the same place as `p0`. */
  dragStart(p0: Point, p: Point, held: boolean, now: Point): void;
  dragMove(p: Point, now: Point): void;
  dragEnd(p: Point, v: Point): void;
  dragCancel(): void;
  pinchStart(c: Point): void;
  pinch(c: Point, scale: number): void;
  pinchEnd(v: Point): void;
  pinchCancel(): void;
  zoomDragStart(p: Point): void;
  zoomDrag(dy: number): void;
  zoomDragEnd(): void;
  zoomDragCancel(): void;
}

interface One {
  id: number;
  start: Point;
  last: Point;
  t: number;
  state: "pending" | "held" | "drag" | "zoom";
  double: boolean;
  track: Sample[];
}

/** The spread a pinch zooms from: where its fingers, `down` apart as they came down, passed PINCH_SLOP; null until they have.
 * That is their first sample past it, `p`, unless it came late after `q`, as a busy page gets a whole pinch in one: then
 * no more than a sample's travel past. */
export function zoomsFrom(down: number, q: { d: number; t: number }, p: { d: number; t: number }): number | null {
  const gone = p.d - down, most = PINCH_SLOP + (Math.abs(p.d - q.d) / (p.t - q.t)) * SAMPLE_MS;
  if (Math.abs(gone) < PINCH_SLOP) return null;
  return Math.abs(gone) <= most ? p.d : down + Math.sign(gone) * most;
}

/**
 * Calls `tick` once a hold's time `at` has come, on `now`'s clock. A timer late by more than a frame or two found the page
 * busy, and Chrome may hand over the moves it held back meanwhile only after it: a finger that moved in time would lift
 * the card it meant to pan. It asks again once the page has kept up for a moment, but only a few times: a page whose
 * every timer runs late is slow, not busy for a moment, as Firefox on a busy runner was for seconds, and a card held
 * there never lifted. A move from before the hold's time that comes after it still undoes it.
 */
export function holdCheck(at: number, tick: (t: number) => void, now = () => performance.now(), later: (f: () => void, ms: number) => unknown = setTimeout, asked = 0) {
  later(() => {
    if (now() - at > 40 && asked < 3) return holdCheck(now() + 50, tick, now, later, asked + 1);
    tick(now());
  }, at - now());
}

export class Gestures {
  h: GestureHandler;
  /** Where the board's top is on the page: iOS scrolls both up under its keyboard. */
  private readonly top: () => number;
  /** That as the first finger came down, or a pinch's second: what a touch is counts from there, as the edit it ends
   * brings the page back under it, and a hold would be a drag. */
  private from = 0;
  points: Map<number, Point>;
  one: One | null;
  two: { d: number; zooms: boolean; track: (Sample & { d: number })[] } | null;
  lastTap: Sample | null;

  constructor(h: GestureHandler, top = () => 0) {
    this.h = h;
    this.top = top;
    this.points = new Map<number, Point>();
    this.one = null;
    this.two = null;
    this.lastTap = null;
  }

  /** Takes the page's points, as `move` and `up` do, and gives `h` the board's. */
  down(id: number, x: number, y: number, t: number) {
    if (this.points.size < 2) {
      const was = this.from;
      this.from = this.top();
      for (const [i, q] of this.points) this.points.set(i, { x: q.x, y: q.y + was - this.from });
    }
    const p = { x, y: y - this.from };
    this.points.set(id, p);
    if (this.points.size === 1) {
      const double = !!this.lastTap && t - this.lastTap.t <= DOUBLE_MS && dist(this.lastTap, p) <= DOUBLE_SLOP;
      this.one = { id, start: p, last: p, t, state: "pending", double, track: [{ ...p, t }] };
    } else if (this.points.size === 2) {
      if (this.one?.state === "drag") this.h.dragEnd(this.one.last, { ...ZERO });
      else if (this.one?.state === "held") this.h.holdCancel();
      else if (this.one?.state === "zoom") this.h.zoomDragEnd();
      this.one = null;
      this.lastTap = null;
      const [a, b] = this.points.values();
      const c = mid(a, b);
      const d = Math.max(dist(a, b), 1);
      this.two = { d, zooms: false, track: [{ ...c, t, d }] };
      this.h.pinchStart(c);
    }
  }

  /**
   * Reports a hold once the finger has stayed put for `HOLD_MS`; the page calls it from a timer. The
   * second touch of a double tap waits instead to zoom.
   */
  tick(t: number) {
    const o = this.one;
    if (o?.state === "pending" && !o.double && t - o.t >= HOLD_MS) {
      o.state = "held";
      this.lastTap = null;
      this.h.hold(o.start);
    }
  }

  /** A hold reported before a move or lift from before its time, as a busy page hands them over late: it was not one. */
  unhold(o: One, t: number) {
    if (o.state !== "held" || t - o.t >= HOLD_MS) return;
    o.state = "pending";
    this.h.holdCancel();
  }

  /** Lets a pinch zoom once a whole frame has its fingers far enough: whether it does from now. */
  zoomStart() {
    const two = this.two!, [q, p] = two.track.slice(-2);
    const from = two.zooms || !p ? null : zoomsFrom(two.d, q!, p);
    if (from !== null) Object.assign(two, { d: from, zooms: true });
    return from !== null;
  }

  move(id: number, x: number, y: number, t: number) {
    if (!this.points.has(id)) return;
    const p = { x, y: y - this.from };
    this.points.set(id, p);
    if (this.two) {
      if (this.points.size < 2) return;
      const [a, b] = this.points.values();
      const c = mid(a, b);
      // a frame's moves come one finger at a time, with the frame's time: its last has every finger where it went
      const { track } = this.two, whole = track.length > 1 && track.at(-1)!.t === t;
      if (whole) track.pop();
      else this.zoomStart();
      const d = Math.max(dist(a, b), 1);
      track.push({ ...c, t, d });
      if (whole) this.zoomStart();
      this.h.pinch(c, this.two.zooms ? d / this.two.d : 1);
      return;
    }
    const o = this.one;
    if (o?.id !== id) return;
    o.last = p;
    o.track.push({ ...p, t });
    // what a finger holds stays under it, as a pan does not
    const now = { x, y: y - this.top() };
    if (o.state === "drag") return this.h.dragMove(p, now);
    if (o.state === "zoom") return this.h.zoomDrag(p.y - o.start.y);
    if (dist(o.start, p) < SLOP) return;
    this.unhold(o, t);
    if (o.double) {
      o.state = "zoom";
      this.lastTap = null;
      this.h.zoomDragStart(o.start);
      return this.h.zoomDrag(p.y - o.start.y);
    }
    this.tick(t);
    const held = o.state === "held";
    o.state = "drag";
    this.lastTap = null;
    this.h.dragStart(o.start, p, held, now);
  }

  up(id: number, x: number, y: number, t: number) {
    if (!this.points.has(id)) return;
    this.points.delete(id);
    if (this.two) {
      if (this.points.size < 2) {
        const { two } = this, c = two.track.at(-1)!;
        if (this.zoomStart() && c.d !== two.d) this.h.pinch({ x: c.x, y: c.y }, c.d / two.d);
        this.h.pinchEnd(velocity(two.track, t));
        this.two = null;
      }
      return;
    }
    const o = this.one;
    if (o?.id !== id) return;
    this.unhold(o, t);
    this.tick(t);
    this.one = null;
    const p = { x, y: y - this.from };
    o.track.push({ ...p, t });
    if (o.state === "drag") return this.h.dragEnd(p, velocity(o.track, t));
    if (o.state === "held") return this.h.holdEnd(o.start);
    if (o.state === "zoom") return this.h.zoomDragEnd();
    if (o.double) {
      this.lastTap = null;
      // held, it was waiting to zoom
      return t - o.t < HOLD_MS ? this.h.doubleTap(o.start) : undefined;
    }
    this.lastTap = { ...o.start, t };
    this.h.tap(o.start);
  }

  /** The system took the touch, as when swiping home: what it was doing is undone. */
  cancel(id: number) {
    if (!this.points.has(id)) return;
    this.points.delete(id);
    if (this.two) {
      if (this.points.size < 2) {
        this.h.pinchCancel();
        this.two = null;
      }
      return;
    }
    const o = this.one;
    if (o?.id !== id) return;
    this.one = null;
    if (o.state === "drag") this.h.dragCancel();
    else if (o.state === "held") this.h.holdCancel();
    else if (o.state === "zoom") this.h.zoomDragCancel();
  }

  cancelAll() {
    for (const id of [...this.points.keys()]) this.cancel(id);
  }
}
