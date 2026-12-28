import * as R from "./rules.ts";
import { pressAction } from "./policy.ts";
import type { DragAction, Hit } from "./policy.ts";
import type { Flight } from "./flight.ts";
import { planted } from "./sync/plant.ts";
import type { Board, HeightOf, Point } from "./types.ts";

export const SLOP = 3;
export const DOUBLE_MS = 500;
const DOUBLE_SLOP = 4;

/** What `Mouse` uses of the app. */
export interface MouseApp {
  state: { selection: ReadonlySet<string>; turned: string | null };
  model: { board: Board };
  heightOf: HeightOf;
  flight: Pick<Flight, "note">;
  input: {
    hit(p: Point, touch?: boolean): Hit;
    linkAt(p: Point): string | null;
    openLink(url: string): void;
    doubleClick(p: Point, h: Hit): void;
    beginDrag(action: DragAction, h: Hit, p0: Point, p: Point): void;
    dragMove(p: Point): void;
    endDrag(p: Point, v: Point): void;
    dragCancel(): void;
    stopCoast(): void;
    pressed?: boolean;
  };
  losing: string | null;
  byKey: boolean;
  ui: { closeMenu(): void };
  endEditing(): void;
  turn(id: string | null): void;
  select(ids: string[]): void;
  toggle(id: string): void;
  clickAt(w: Point, id?: string): R.Click | null;
  clicked(k: R.Click | null): void;
  view: { toWorld(p: Point): Point };
}

interface Press {
  p0: Point;
  h: Hit;
  action: Exclude<DragAction, "pan">;
  collapse?: boolean;
  /** What its click opens. */
  link: string | null;
  /** What it is on, for cards cut before it. */
  click: R.Click | null;
  dragging: boolean;
}

const isCard = (h: Hit): h is Hit & { id: string } => h.kind === "card" || h.kind === "fold";

/** A mouse or trackpad pointer, with the Mac's rules: a press selects, a drag past 3 pt acts, a double-click edits or creates. Times in ms. */
export class Mouse {
  app: MouseApp;
  press: Press | null;
  last: (Point & { t: number }) | null;
  pointer: Point | null;

  constructor(app: MouseApp) {
    this.app = app;
    this.press = null;
    this.last = null;
    this.pointer = null;
  }

  down(e: Point & { shiftKey: boolean; altKey: boolean }, t: number) {
    this.pressed(e, t);
    this.app.byKey = false;
  }

  private pressed({ x, y, shiftKey, altKey }: Point & { shiftKey: boolean; altKey: boolean }, t: number) {
    const app = this.app;
    const s = app.state;
    const p = { x, y };
    const double = !!this.last && t - this.last.t <= DOUBLE_MS && Math.hypot(x - this.last.x, y - this.last.y) <= DOUBLE_SLOP;
    this.last = double ? null : { ...p, t };
    this.pointer = p;
    app.flight.note("input", "press", { x: Math.round(x), y: Math.round(y), clicks: double ? 2 : 1 });
    // a release lost to the system leaves its drag open
    if (this.press?.dragging && !planted("lost-release")) app.input.endDrag(p, { x: 0, y: 0 });
    this.press = null;
    app.input.pressed = false;
    app.input.stopCoast();
    app.ui.closeMenu();
    app.losing = null;
    // what one sees there, before the edit's end moves it; a card that goes with the end, as a new one left blank, is not pressed
    const seen = app.input.hit(p, false), link = shiftKey || altKey ? null : app.input.linkAt(p), w = app.view.toWorld(p);
    app.endEditing();
    const { cards, lanes } = app.model.board;
    const h = !seen.id || [...cards, ...lanes].some((x) => x.id === seen.id) ? seen : app.input.hit(p, false);
    if (s.turned && h.id !== s.turned) app.turn(null);
    if (double) return app.input.doubleClick(p, h);
    const click = app.clickAt(w, h.id);
    const a = pressAction(h, { shift: shiftKey, alt: altKey }, s.selection);
    // a press that adds or takes starts no double-click, or a grab right after it would open the card
    if (a.select === "toggle") this.last = null;
    // only an empty hit, which has no id, leaves the selection or turns nothing
    if (a.select === "only") app.select([h.id!]);
    if (a.select === "toggle") app.toggle(h.id!);
    if (a.select === "pile") app.select(R.pile(app.model.board, h.id!, app.heightOf));
    if (a.select === "none") app.select([]);
    this.press = a.drag && { p0: p, h, action: a.drag, collapse: a.collapse, link, click, dragging: false };
    app.input.pressed = !!this.press;
    if (!this.press) app.clicked(click);
  }

  /** `buttons` as the event has them: a press whose button is up lost its release, as to a right-click or a window switch. */
  move(e: Point & { buttons?: number }) {
    // browsers send one to a still pointer too, as what lies under it changes
    const still = !this.press && this.pointer?.x === e.x && this.pointer.y === e.y;
    this.moved(e);
    if (!still) this.app.byKey = false;
  }

  private moved({ x, y, buttons }: Point & { buttons?: number }) {
    const p = { x, y };
    this.pointer = p;
    const d = this.press;
    if (!d) return;
    if (buttons !== undefined && !(buttons & 1)) {
      d.link = null;
      return this.up(p);
    }
    if (d.dragging) return this.app.input.dragMove(p);
    const slop = d.action === "marquee" ? 0 : SLOP;
    if (Math.hypot(x - d.p0.x, y - d.p0.y) <= slop) return;
    d.dragging = true;
    this.app.input.beginDrag(d.action, d.h, d.p0, p);
  }

  up(p: Point) {
    const pressed = !!this.press;
    this.released(p);
    if (pressed) this.app.byKey = false;
  }

  private released({ x, y }: Point) {
    const d = this.press;
    this.press = null;
    this.app.input.pressed = false;
    if (!d) return;
    const p = { x, y };
    // where it was let go, as a busy page may get the moves before it late or not at all: a lane's resize on a busy
    // runner ended as a click, and the lane kept its size
    if (!d.dragging && Math.hypot(x - d.p0.x, y - d.p0.y) > (d.action === "marquee" ? 0 : SLOP)) {
      d.dragging = true;
      this.app.input.beginDrag(d.action, d.h, d.p0, p);
    }
    this.app.flight.note("input", "release");
    if (d.dragging) {
      if (this.pointer?.x !== x || this.pointer?.y !== y) this.app.input.dragMove(p);
      this.app.input.endDrag(p, { x: 0, y: 0 });
      // a box that only slipped was a click too
      if (d.action === "marquee" && Math.hypot(x - d.p0.x, y - d.p0.y) <= SLOP) this.app.clicked(d.click);
      return;
    }
    this.app.clicked(d.click);
    if (d.collapse) this.app.select([d.h.id!]);
    if (d.link) this.app.input.openLink(d.link);
  }

  cancel() {
    const d = this.press;
    this.press = null;
    this.app.input.pressed = false;
    if (d?.dragging) this.app.input.dragCancel();
  }

  /** A right-click, or ⌃-click on a Mac, asks for a menu and opens nothing. */
  menu() {
    if (this.press) this.press.link = null;
  }

  /** Whether the pointer is over a link its click opens, which a hand shows. */
  overLink() {
    return !!this.pointer && !this.press?.dragging && !!this.app.input.linkAt(this.pointer);
  }

  leave() {
    this.pointer = null;
  }

  /** The card under the pointer, for Space; found afresh, as the board may have scrolled under a still pointer. */
  hoveredCard() {
    if (!this.pointer) return null;
    const h = this.app.input.hit(this.pointer, false);
    return isCard(h) ? h.id : null;
  }
}
