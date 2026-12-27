// Where the board was before one wrote in a card, and its way back there: writing brings it to 100 % and above the
// keyboard, and it stayed so.
import * as R from "./rules.ts";
import { revealing, seenFrom } from "./camera.ts";
import type { App } from "./app.ts";
import type { Area } from "./view.ts";
import type { Cam, Rect } from "./types.ts";

/** How long after the writing the board goes back, in ms: longer than the second tap of a double tap takes to come, or a
 * mouse's second click, as the card it is for must not move away from under it. */
const PAUSE = { finger: 400, mouse: 600 };
/** And after a press, which may be the first of two, or be held. */
export const PRESSED = 650;
/** How many of those a finger or a button may stay down: the board is then under it for longer than it was to stay. */
const HELD = 4;

/** As far apart as a spring's end, or its frames' rounding, puts two cameras that are one place. */
const same = (a: Cam, b: Cam) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.zoom - b.zoom) < 1e-6;

/** One writing after another has one way back, from the last to where the board was before the first. It holds only while
 * the board is where the app itself took it: whoever moves or zooms it meanwhile leaves it there. */
export class WayBack {
  private readonly app: App;
  /** `to`: where the app took the board, last; `area`: what showed it before the keyboard came; `line`: where in the card,
   * from its top, the caret was, of one too tall to show whole; `gone`: the board is on its way back, or there. */
  private at: { id: string; from: Cam; to: Cam; area: Area; line: { y: number; h: number } | null; gone: boolean } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private held = 0;

  constructor(app: App) {
    this.app = app;
  }

  private get holds() {
    return !!this.at && same(this.app.view.camera.goal(), this.at.to);
  }

  /** Whether the board is moving back. */
  get going() {
    return this.holds && this.at!.gone && this.app.view.camera.moving;
  }

  /** Whether it is moving back or still to. */
  get due() {
    return this.going || (this.timer !== undefined && this.holds && !this.at!.gone && !same(this.at!.to, this.target()));
  }

  /** Card `id` is about to be written in, or, only after a card, lane `id` named. */
  begin(id: string, lane = false) {
    this.wait();
    if (this.holds && (!this.at!.gone || this.going)) return void Object.assign(this.at!, { id, line: null, gone: false });
    const { view } = this.app, goal = view.camera.goal();
    this.at = lane ? null : { id, from: { ...goal }, to: { ...goal }, area: view.area(), line: null, gone: false };
  }

  /** Has `move` move the board for the writing, from where the way back still holds. */
  within<T>(move: () => T): T {
    const { holds } = this, r = move();
    if (holds) this.at!.to = { ...this.app.view.camera.goal() };
    return r;
  }

  /** The caret's line, `y` from its card's top. */
  wrote(line: { y: number; h: number } | null) {
    if (this.at) this.at.line = line;
  }

  /** A press stops the board where it is by `stop`: that alone moves it nowhere else. */
  pressed(stop: () => void) {
    if (this.going) this.at!.gone = false;
    this.within(stop);
    this.held = 0;
    if (this.at && !this.at.gone) this.wait(PRESSED);
  }

  /** The writing ended: the board goes back soon. */
  soon() {
    this.held = 0;
    if (this.at) this.wait(this.app.touching ? PAUSE.finger : PAUSE.mouse);
  }

  /** Card `id`, written on, turns back: where its turn had scrolled the board, `to`, the board goes back from there too. */
  further({ id, from, to }: { id: string; from: Cam; to: Cam }) {
    const { view } = this.app, goal = view.camera.goal();
    if (this.holds && same(this.at!.from, to)) Object.assign(this.at!, { from, gone: false });
    else if (same(goal, to)) this.at = { id, from, to: { ...goal }, area: view.area(), line: null, gone: false };
    else return;
    this.soon();
  }

  /** The board stays where it is. */
  stay() {
    this.wait();
    this.at = null;
  }

  /** Where the board is, or will be once it has gone back, for it to open there again. */
  place(): Cam {
    return !this.holds ? this.app.view.cam : this.at!.gone ? this.at!.to : this.target();
  }

  private wait(ms?: number) {
    clearTimeout(this.timer);
    this.timer = ms === undefined ? undefined : setTimeout(() => this.go(), ms);
  }

  private go() {
    this.timer = undefined;
    const { app, at } = this, { view, input, state } = app;
    if (!at || at.gone || state.editing || state.renaming) return;
    if (!this.holds) return this.stay();
    if (input.pressed || input.holdHit || input.drag || input.pinchBase || view.wheeling()) return ++this.held < HELD ? this.wait(PRESSED) : this.stay();
    const to = this.target(), { x, y, zoom } = view.camera.goal(), by = to.zoom / zoom;
    at.gone = true;
    app.wentBack(at.from, to);
    if (same(at.to, to)) return;
    app.flight.note("decision", "reveal", { path: "way back", pan: [Math.round(to.x - x), Math.round(to.y - y)], zoom: Math.round(to.zoom * 100) / 100 });
    // about the one point that stands still, as it zoomed in
    if (Math.abs(by - 1) < 1e-3) view.setCamera(to, true);
    else view.zoomAround({ x: (to.x - by * x) / (1 - by), y: (to.y - by * y) / (1 - by) }, to.zoom, true);
    at.to = { ...view.camera.goal() };
  }

  /** Where the board was, moved the least that shows what is selected and what was written, if it doesn't. */
  private target(): Cam {
    const { app } = this, { view, state } = app, { id, from, line } = this.at!, { zoom } = from;
    const now = view.area(), was = this.at!.area;
    // the keyboard is still to go, but not where the phone was turned
    const area = app.touching && was.left === now.left && was.right === now.right ? { ...was, bottom: Math.max(was.bottom, now.bottom) } : now;
    const rect = (id: string) => {
      const c = app.placed(id), l = !c && R.lane(app.model.board, id);
      return c ? view.rectOf(c, zoom) : l ? { ...R.laneRect(l), h: R.LANE_HEADER } : null;
    };
    const tall = (r: Rect) => r.h * zoom + 32 > area.bottom - area.top;
    let cam = { ...from };
    const show = (r: Rect) => {
      const s = seenFrom(cam, area);
      // what fills the screen and is in sight shows all it can
      const along = (at: number, size: number, lo: number, room: number) => (size * zoom + 32 > room * zoom && at < lo + room && lo < at + size ? [lo + room / 2, 0] as const : [at, size] as const);
      const [x, w] = along(r.x, r.w, s.x, s.w), [y, h] = along(r.y, r.h, s.y, s.h), it = { x, y, w, h };
      if (revealing(cam, it, area, "top", 0)) cam = revealing(cam, it, area) ?? cam;
    };
    for (const i of state.selection) if (i !== id) {
      const r = rect(i);
      if (r) show(r);
    }
    const r = rect(id);
    if (r) show(line && tall(r) ? { ...r, y: r.y + line.y, h: line.h } : r);
    return cam;
  }
}
