// The board's camera, as View shows it but without a page: the camera and its springs, a wheel's pan with its stretch
// past the edge, and the board's reach, its cards and lanes, the margin and what the camera showed when it last rested.
// View draws it; Node replays the owner's strokes through it (docs/superpowers/plans/2026-11-26-breezy-feel-levels.md).
import { Camera, TRACKPAD_ZOOM_BAND, boardOf, clampZoom, extent, panLimits, seenFrom, takeIn } from "./camera.ts";
import { WheelPan, WheelZoom } from "./wheel.ts";
import type { Limits } from "./camera.ts";
import type { Area } from "./view.ts";
import type { Board, Cam, Card, Point, Rect } from "./types.ts";

/** How long a wheel's stream waits for its next event before it rests, as no browser marks a stream's end. A known limit:
 * a ⌃-wheel pinch held still past a zoom limit springs back then, where AppKit holds the stretch until the fingers
 * lift, as Firefox and Chrome mark no pinch's end, so fingers held cannot be told from fingers lifted; Safari's gesture
 * events do, and its pinch holds the stretch until `pinchEnd`. */
export const WHEEL_REST = 120;
/** Whether `z` is past a zoom limit. */
const stretched = (z: number) => Math.abs(Math.log(z / clampZoom(z))) > 1e-9;

export interface BoardCameraPorts {
  /** The board as drawn. */
  board(): Board;
  /** A card as drawn, which only the view can measure. */
  rectOf(c: Card): Rect;
  /** The view's area on screen, which the board's edge stops at. */
  stage(): Area;
  /** Shows the camera. */
  apply(cam: Cam): void;
  /** The board has taken in what shows. */
  rested(): void;
  /** Whether springs are off, as the reader asked for less motion. */
  reducedMotion?: () => boolean;
  clock?: {
    now?: () => number;
    raf?: (f: (t: number) => void) => number;
    caf?: (id: number) => void;
    setTimer?: (f: () => void, ms: number) => unknown;
    clearTimer?: (id: unknown) => void;
  };
}

export class BoardCamera {
  readonly camera: Camera;
  readonly wheel: WheelPan;
  readonly zoom: WheelZoom;
  /** What the camera showed when it last rested, and while zooming since. */
  seen: Rect | null = null;
  private readonly ports: BoardCameraPorts;
  private readonly now: () => number;
  private readonly setTimer: (f: () => void, ms: number) => unknown;
  private readonly clearTimer: (id: unknown) => void;
  private wheelRest: unknown;

  constructor(ports: BoardCameraPorts) {
    this.ports = ports;
    const k = ports.clock ?? {};
    this.now = k.now ?? (() => performance.now());
    this.setTimer = k.setTimer ?? ((f, ms) => setTimeout(f, ms));
    this.clearTimer = k.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
    this.camera = new Camera((c) => {
      // back within the limits, a pinch's stretch is over: a later one, as a touch's, is not about its pointer
      if (!stretched(c.zoom)) this.zoom.focus = null;
      ports.apply(c);
    }, { now: this.now, raf: k.raf, caf: k.caf });
    this.camera.limits = (z) => this.limits(z);
    this.wheel = new WheelPan(this.camera, (z) => this.limits(z), () => ports.stage());
    this.zoom = new WheelZoom(this.camera);
    this.camera.onRest = () => {
      if (!this.wheel.active && !this.zoom.active) this.rest();
    };
  }

  get cam(): Cam {
    return this.camera.cam;
  }

  toWorld(p: Point): Point {
    const { x, y, zoom } = this.cam;
    return { x: (p.x - x) / zoom, y: (p.y - y) / zoom };
  }

  toScreen(p: Point): Point {
    const { x, y, zoom } = this.cam;
    return { x: p.x * zoom + x, y: p.y * zoom + y };
  }

  /** Moves the camera at once, or with a spring that a touch can catch. Gestures pass zooms past the limits on purpose. */
  setCamera(cam: Cam, animate = false) {
    this.move(cam, animate, (to) => this.camera.springTo(to));
  }

  private move(cam: Cam, animate: boolean, spring: (to: Cam) => void) {
    if (animate && !this.ports.reducedMotion?.()) spring({ ...cam, zoom: clampZoom(cam.zoom) });
    else this.camera.set(animate ? { ...cam, zoom: clampZoom(cam.zoom) } : cam);
    // what the app moves to is where the camera rests; a gesture's moves are not
    if (animate && !this.camera.moving) this.rest();
  }

  /** Opens the board with the camera at `cam`, where it rests: the board takes in what shows, as native panning's scroll
   * does once it is laid out. Set alone, the view an empty board opens with in a wide window stood past the board's edge,
   * drawn without its dots, and a first pan sprang it back by as much, or a first pinch took it in at once (#384). */
  openAt(cam: Cam) {
    this.setCamera(cam);
    this.rest();
  }

  /** As far as the cards and lanes, the margin, and what showed when the camera last rested. */
  board(): Rect {
    const b = this.ports.board();
    return boardOf(extent([...b.cards.map((c) => this.ports.rectOf(c)), ...b.lanes]), this.seen);
  }

  /** The board takes in what shows now, and only that, as Freeform's canvas does when a scroll ends. */
  rest() {
    // a zoom left past a limit, its spring back stopped by a pan or a scroll, springs back now, about the pointer that
    // stretched it, and rests after
    const s = this.ports.stage();
    if (!this.zoom.active && !this.camera.moving && this.zoom.unhold()) return;
    if (!this.zoom.active && !this.camera.moving && stretched(this.cam.zoom))
      return this.camera.reboundZoom(this.zoom.focus ?? { x: (s.left + s.right) / 2, y: (s.top + s.bottom) / 2 }, TRACKPAD_ZOOM_BAND);
    this.seen = seenFrom(this.cam, this.ports.stage());
    this.ports.rested();
  }

  /** Where a pan begun now may reach. A bounce it catches is not taken in: the pan picks the stretch up. */
  hold(): Limits {
    return this.limits(this.cam.zoom);
  }

  /** A zoom grows the board to what it shows, so zooming out never shows its edge. */
  takeIn(cam: Cam = this.cam) {
    this.seen = takeIn(this.seen, seenFrom(cam, this.ports.stage()));
  }

  /** Where a pan may reach at `zoom`: the board over the whole screen. */
  limits(zoom: number): Limits {
    return panLimits(this.board(), zoom, this.ports.stage());
  }

  /** Zooms keeping the world point under screen point `c` in place. */
  zoomAround(c: Point, zoom: number, animate = false) {
    const z = clampZoom(zoom);
    // animated, from where the camera is going: a second press would else lose what the first had still to do
    const from = animate ? this.camera.goal() : this.cam;
    const w = { x: (c.x - from.x) / from.zoom, y: (c.y - from.y) / from.zoom };
    this.wheel.end();
    this.zoom.end();
    const to = { x: c.x - w.x * z, y: c.y - w.y * z, zoom: z };
    this.takeIn(to);
    this.move(to, animate, (c) => this.camera.zoomTo(c));
  }

  /** A ⌃-wheel's zoom by `factor` about `c`: a trackpad's stretches past a limit until the stream rests, a mouse's
   * `notch` stops at it. */
  wheelZoom(c: Point, factor: number, notch: boolean) {
    // a step as large as a notch amid a pinch is a fast pinch's
    if (notch && !this.zoom.active) return this.zoomAround(c, this.cam.zoom * factor);
    this.wheel.end();
    const to = this.zoom.step(c, factor);
    this.takeIn(to);
    this.camera.set(to);
    this.restAfter();
  }

  /** A step of Safari's trackpad pinch, whose gesture events mark its end: it stretches as a ⌃-wheel's does, and holds
   * the stretch until `pinchEnd`. */
  pinchZoom(c: Point, factor: number) {
    this.clearTimer(this.wheelRest);
    this.wheel.end();
    const to = this.zoom.step(c, factor);
    this.takeIn(to);
    this.camera.set(to);
  }

  /** The fingers have lifted: a stretch springs back at once, as AppKit's does. */
  pinchEnd() {
    this.clearTimer(this.wheelRest);
    this.zoom.idle();
  }

  /** A wheel's pan: past the board's edge it stretches, and rebounds when momentum reaches it or the finger stops. */
  wheelPan(by: Point) {
    this.zoom.end();
    this.wheel.scroll(by, this.now());
    this.restAfter();
  }

  private restAfter() {
    this.clearTimer(this.wheelRest);
    this.wheelRest = this.setTimer(() => (this.zoom.active ? this.zoom.idle() : this.wheel.idle()), WHEEL_REST);
  }
}
