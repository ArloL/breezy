import { TOUCH_ZOOM_BAND, clampZoom } from "../camera.ts";
import { planted } from "../sync/plant.ts";
import { camOf, isEcho, layoutOf, pinchCamera, pinchTransform, px, scrollOf } from "./geometry.ts";
import type { Flight } from "../flight.ts";
import type { Grid } from "../grid.ts";
import type { Surface } from "../surface.ts";
import type { Area, View } from "../view.ts";
import type { Cam, Point, Rect } from "../types.ts";

const r = Math.round;
const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** What the content was laid out for: the scroll position counts from its board. */
interface Shown {
  board: Rect;
  zoom: number;
  w: number;
  h: number;
}

/** A pinch under way, or its zoom springing back: the content as laid out at `z0`, scaled on the compositor. */
interface Pinch {
  /** The world point under the fingers. */
  anchor: Point;
  z0: number;
  board: Rect;
  /** The content moved out of the scroll container, from a pan the browser would not let go of. */
  overlaid: boolean;
  /** The camera as last drawn. */
  cam: Cam;
  /** The fingers have lifted past a zoom limit: the camera springs back, drawn as the pinch was. */
  springing: boolean;
}

/**
 * The board as a real scroll container: the browser pans, coasts and rubber-bands it, and the camera is read from the
 * scroll position. The content is the board at the zoom, the grid a pattern in it; the app's own moves, a zoom, find's
 * glide, write the scroll position.
 *
 * Firefox's own axis lock keeps a pan to the axis it began on, as any Firefox page scrolls: of the owner's 16 recorded
 * pans, 11 lost some of their minor axis here, where camera mode takes every delta (#331). No page can turn it off; the
 * owner chose to keep it (2026-11-30), though the Mac app frees AppKit's (#327).
 */
export class NativeSurface implements Surface {
  board: HTMLElement;
  view: View;
  flight: Flight;
  /** The grid's canvas, which draws it while a pinch scales the content. */
  grid: Grid;
  content: HTMLElement;
  /** The grid's pattern, behind the cards. */
  dots: HTMLElement;
  world: HTMLElement;
  shown: Shown | null = null;
  /** Where the app last put the scroll position: a scroll event there is its own echo, not a pan. */
  written: Point = { x: NaN, y: NaN };
  /** A pinch has the camera: the scroll position is not a pan. */
  pinching = false;
  /** Set while the camera follows the scroll position, which it must not write back. */
  private following = false;
  private pinch: Pinch | null = null;
  private overlay: HTMLElement | null = null;
  /** Where the content goes back to from the overlay. */
  private readonly home = document.createComment("native-content");
  private userScrolled = false;
  private scrolledAt = 0;
  /** When the page heard that the user's last pan had ended. */
  private endedAt = -Infinity;
  private scrolling = false;
  private readonly resize: ResizeObserver;
  private readonly off = new AbortController();

  constructor(board: HTMLElement, view: View, flight: Flight, grid: Grid) {
    this.board = board;
    this.view = view;
    this.flight = flight;
    this.grid = grid;
    this.world = board.querySelector<HTMLElement>(".world")!;
    this.content = document.createElement("div");
    this.content.className = "native-content";
    board.insertBefore(this.content, this.world);
    this.dots = Object.assign(document.createElement("div"), { className: "native-dots" });
    this.content.append(this.dots, this.world);
    board.classList.add("native");
    const signal = this.off.signal;
    board.addEventListener("scroll", () => this.scrolled(), { passive: true, signal });
    board.addEventListener("scrollend", () => this.scrollEnded(), { signal });
    this.resize = new ResizeObserver(() => this.resized());
    this.resize.observe(board);
  }

  /** Whether the zoom springs back from a pinch past a limit: the browser pans nothing until it rests. */
  get springing() {
    return !!this.pinch?.springing;
  }

  /** Whether the browser still scrolled the board from a pan of the user's, as after a flick, when a finger came down at
   * `t`: a busy page may hear of the scroll's end before it hears of the finger that ended it. Not for ever where the
   * browser tells no `scrollend`, as each tap would then only stop it. */
  coasting(t: number) {
    return (this.userScrolled || t < this.endedAt) && t - this.scrolledAt < 250;
  }

  apply(cam: Cam) {
    if (this.following) return;
    if (this.springing && clampZoom(cam.zoom) !== cam.zoom) this.draw(cam);
    else this.lay(cam);
  }

  stage(): Area {
    return { top: 0, left: 0, right: this.board.clientWidth, bottom: this.board.clientHeight };
  }

  /** The grid is a pattern in the content, and scrolls with it. */
  drawGrid() {}

  shownCam(cam: Cam): Cam {
    return this.pinch?.cam ?? cam;
  }

  /** Whether the content, lifted to the overlay for a pinch, paints over the top bar: only from after it in the page. */
  coverTop(): boolean {
    const top = document.getElementById("top");
    if (!this.pinch?.overlaid || !this.overlay || !top) return false;
    return !(this.overlay.compareDocumentPosition(top) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  /** The grid's canvas shows only while pinching, standing in for the content's pattern. */
  gridShort(): number {
    return this.pinch ? this.grid.short() : 0;
  }

  rested() {
    this.lay(this.view.cam);
  }

  dispose() {
    if (this.pinch && !this.springing) this.view.onMagnify(0, "ended");
    this.land();
    this.overlay?.remove();
    this.off.abort();
    this.resize.disconnect();
    this.board.classList.remove("native");
    this.content.replaceWith(this.world);
    this.world.style.transform = "";
  }

  /** The board takes in what shows once a pan of the user's has ended, and the content is laid out for it. */
  settle() {
    this.view.rest();
  }

  /**
   * A pinch begins, its fingers' middle at screen point `mid`. The browser's scrolling stops for it: going on under it, at
   * a position script reads late, it threw the scaled board about. A pinch on a pan the browser has `taken` goes on
   * panning whatever the page does, `overflow: hidden` included, so the content leaves for an overlay that does not
   * scroll, where it shows the same, and the browser's pan has nothing left to move. A pinch begun in the last one's
   * spring back goes on from what is drawn.
   */
  pinchStart(mid: Point, kind: "own" | "taken") {
    const s = this.shown ?? this.layout(this.view.cam.zoom), at = this.at(), cam = { ...this.view.cam };
    this.pinching = true;
    this.pinch = { anchor: this.view.toWorld(mid), z0: s.zoom, board: s.board, overlaid: !!this.pinch?.overlaid, cam, springing: false };
    this.view.onMagnify(0, "began");
    this.board.classList.add("pinching");
    this.flight.note("input", "native pinch start", { scroll: [r(at.x), r(at.y)], zoom: cam.zoom, kind });
    if (kind === "taken" && !this.pinch.overlaid) this.lift(at);
  }

  pinchTo(zoom: number, mid: Point) {
    const p = this.pinch;
    if (!p) return;
    const by = zoom / p.cam.zoom - 1;
    this.draw(pinchCamera(p.anchor, zoom, mid));
    this.view.onMagnify(by, "changed");
  }

  /** The content as laid out, scaled to show `cam`; laid out each step, iOS showed grey where it had not painted the new
   * size. The grid's canvas, drawn for the window, stands in for the pattern. */
  private draw(cam: Cam) {
    const p = this.pinch!, b = p.board, corner = { x: cam.x + b.x * cam.zoom, y: cam.y + b.y * cam.zoom };
    this.content.style.transform = pinchTransform(b, b, p.z0, cam.zoom, corner, p.overlaid ? { x: 0, y: 0 } : this.at());
    this.grid.draw(cam);
    p.cam = { ...cam };
  }

  /** The pinch ends at `zoom`, its fingers' middle last at `mid`: laid out once, and the board takes in what shows; past
   * a limit, only once the zoom has sprung back around `mid`. */
  pinchEnd(zoom: number, mid: Point, how: string) {
    const p = this.pinch;
    if (!p || p.springing) return;
    const cam = pinchCamera(p.anchor, zoom, mid);
    this.userScrolled = false;
    p.springing = clampZoom(zoom) !== zoom;
    if (p.springing) this.view.takeIn(cam);
    else this.land();
    this.view.setCamera(cam);
    this.view.onMagnify(0, "ended");
    if (p.springing) this.view.camera.reboundZoom(mid, TOUCH_ZOOM_BAND);
    else this.settle();
    const at = this.at();
    this.flight.note("input", "native pinch end", { how, zoom, scroll: [r(at.x), r(at.y)] });
  }

  /** The content back in the scroll container, unscaled, to be laid out. */
  private land() {
    if (this.pinch?.overlaid) this.home.replaceWith(this.content);
    this.pinch = null;
    this.pinching = false;
    this.board.classList.remove("pinching");
    this.content.style.transform = "";
  }

  private lift(at: Point) {
    if (!this.overlay) {
      this.overlay = Object.assign(document.createElement("div"), { className: "native-overlay" });
      // beside the board, under the bars after it, as the board's content is
      if (planted("overlay-last")) document.body.append(this.overlay);
      else this.board.after(this.overlay);
    }
    this.content.replaceWith(this.home);
    this.overlay.append(this.content);
    this.pinch!.overlaid = true;
    this.draw(this.pinch!.cam);
    this.flight.note("input", "native pinch overlay", { scroll: [r(at.x), r(at.y)] });
  }

  private at(): Point {
    return { x: this.board.scrollLeft, y: this.board.scrollTop };
  }

  private scrolled() {
    const at = this.at();
    if (!this.scrolling) {
      this.scrolling = true;
      this.flight.note("input", "native scroll start", { at: [r(at.x), r(at.y)] });
    }
    if (this.pinching || !this.shown) return;
    // the browser held the scroll position inside content that a larger window outgrew, before the observer heard of
    // it: as when the pointer over the page made it lay out early
    if (this.board.clientWidth !== this.shown.w || this.board.clientHeight !== this.shown.h) return this.resized();
    // the app's own move, as a spring's: setting the camera from it would stop the spring
    if (isEcho(at, this.written)) return;
    this.userScrolled = true;
    this.scrolledAt = performance.now();
    this.written = { x: NaN, y: NaN };
    this.following = true;
    try {
      this.view.camera.set(camOf(planted("native-scroll-scale") ? { x: at.x * 0.95, y: at.y * 0.95 } : at, this.shown.board, this.shown.zoom));
    } finally {
      this.following = false;
    }
  }

  // not after the app's own moves, which end on every frame of a spring
  private scrollEnded() {
    const at = this.at();
    this.scrolling = false;
    this.flight.note("input", "native scroll end", { at: [r(at.x), r(at.y)] });
    if (!this.userScrolled || this.pinching || planted("native-no-settle")) return;
    this.userScrolled = false;
    this.endedAt = performance.now();
    this.settle();
  }

  /** A larger window, or one turned, shows more: the content stays larger than the window, the camera where it was. */
  private resized() {
    this.lay(this.view.cam);
  }

  /** The board takes in what `cam` shows first: past it, as find's glide to an outermost card far out, the browser held
   * the scroll position short of where the camera asked, and clicks went to what was not under them. */
  private lay(cam: Cam) {
    if (this.springing) this.land();
    this.view.takeIn(cam);
    this.write(scrollOf(cam, this.layout(cam.zoom).board));
  }

  private layout(zoom: number): Shown {
    const board = this.view.board(), w = this.board.clientWidth, h = this.board.clientHeight, s = this.shown;
    if (s && s.zoom === zoom && s.w === w && s.h === h && same(s.board, board)) return s;
    const l = layoutOf(board, zoom, { w, h });
    Object.assign(this.content.style, { width: px(l.width), height: px(l.height) });
    Object.assign(this.dots.style, {
      width: px(l.width / l.gridScale),
      height: px(l.height / l.gridScale),
      transform: `scale(${l.gridScale})`,
      backgroundSize: `${px(l.gridSize)} ${px(l.gridSize)}`,
      backgroundPosition: `${px(l.gridOffset[0])} ${px(l.gridOffset[1])}`,
    });
    this.world.style.transform = l.world;
    return (this.shown = { board, zoom, w, h });
  }

  private write(to: Point) {
    this.board.scrollTo({ left: to.x, top: to.y, behavior: "instant" });
    const got = (this.written = this.at());
    // a position the browser did not take, as past the content's end
    if (Math.abs(got.x - to.x) > 2 || Math.abs(got.y - to.y) > 2) this.flight.note("input", "native scroll refused", { asked: [r(to.x), r(to.y)], got: [r(got.x), r(got.y)] });
  }
}
