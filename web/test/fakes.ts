// The app's ports without a DOM, for running the app's core in Node: what the board shows is its scene.
import { History, type Way } from "../history.ts";
import { Camera, clampZoom, revealing } from "../camera.ts";
import * as R from "../rules.ts";
import { sceneOf } from "../scene.ts";
import { planted } from "../sync/plant.ts";
import type { App } from "../app.ts";
import type { Area, Shown } from "../view.ts";
import type { Field, FieldEvents, Ports, PresencePort, UIPort, ViewPort } from "../ports.ts";
import type { Board, Cam, Card, Point, Rect } from "../types.ts";

/** Card heights as both device kinds measure them in tests: 24 + 24 per line, as the Mac and browsers draw text too
 * short to wrap. */
export const fakeHeight = (text: string | undefined) => 24 + 24 * Math.max(1, String(text ?? "").split("\n").length);

/** A device's page in points, as the app and a case's taps see it: on an iPhone from below its status bar, which takes a
 * touch above it, to the screen's bottom, or to Safari's toolbar in a tab. The board shows between `top` and `bottom` at
 * rest, and a phone's keyboard, `keyboard` tall, comes `keyboardMs` after an editor takes focus and goes as long after
 * it lets go; while it is up, the board shows from `keyboardTop`, as iOS scrolls the page up a little. */
export interface Screen {
  w: number;
  h: number;
  top: number;
  bottom: number;
  keyboard: number;
  keyboardMs: number;
  keyboardTop?: number;
  /** The phone's text size, as a factor of its default, 1 without. */
  text?: number;
}

export const DESKTOP: Screen = { w: 1200, h: 800, top: 0, bottom: 800, keyboard: 0, keyboardMs: 0 };
/** The iPhone 17's in the app added to its Home Screen, on iOS 27 in the simulator: its page below the 62 pt status bar;
 * at rest, the board between the top bar and the bottom bar, read off a screenshot; editing, where
 * scenarios/phone-contract.e2e.ts measured it. */
export const PHONE: Screen = { w: 402, h: 812, top: 58, bottom: 712, keyboard: 396, keyboardMs: 165, keyboardTop: 58 };
/** The owner's iPhone 13 mini, the app on its Home Screen, measured by scenarios/phone-contract.e2e.ts: shorter, below a
 * 50 pt status bar, its board shows 282 pt above the keyboard where the iPhone 17's shows 314. */
export const MINI: Screen = { w: 375, h: 762, top: 58, bottom: 652, keyboard: 378, keyboardMs: 165, keyboardTop: 58 };
/** The iPhone 17's in a Safari tab, as the nightly's recorded it (run 40843908664): 714 pt of page above Safari's
 * toolbar, the board to 628 at rest and to 367 above the keyboard. */
export const SAFARI: Screen = { w: 402, h: 714, top: 58, bottom: 628, keyboard: 303, keyboardMs: 165, keyboardTop: 58 };
/** The iPhone 13 mini's in a Safari tab, recorded as SAFARI's: 664 pt of page, the board to 578 at rest and 308 editing. */
export const SAFARI_MINI: Screen = { w: 375, h: 664, top: 58, bottom: 578, keyboard: 312, keyboardMs: 165, keyboardTop: 58 };
/** Chrome's page on the Pixel 8a emulator, as the partner's Android phone, measured by scenarios/phone-contract.e2e.ts:
 * its keyboard came in 670 to 1010 ms. */
export const ANDROID: Screen = { w: 411, h: 812, top: 58, bottom: 712, keyboard: 336, keyboardMs: 800, keyboardTop: 58 };
/** The keys bar a phone shows on its keyboard while editing, as ui.ts's. */
const KEYS_H = 44;

import type { Sight } from "../sight.ts";
export type { Sight };

/** A field as a string with the caret at its end, or where the app moved it; typing goes to the one the view says has the keyboard. */
export class FakeField implements Field {
  view: FakeView;
  value = "";
  history = new History("");
  on: FieldEvents | null = null;
  /** Whether all of it is selected, so that typing replaces it. */
  selected = false;
  /** How much of it is after the caret. */
  private after = 0;

  constructor(view: FakeView) {
    this.view = view;
  }

  open(text: string, on: FieldEvents) {
    this.value = text;
    this.history = new History(text);
    this.after = 0;
    this.selected = false;
    this.on = on;
    this.view.focus(this);
  }

  text() {
    return this.value;
  }

  caret() {
    return this.view.focused === this ? this.value.length - this.after : null;
  }

  /** The start of the line of the card being edited that `p` is on. */
  offsetAt(p: Point) {
    const e = this.view.app.state.editing, top = e && this.view.topOf(e.id);
    if (top == null) return null;
    const line = Math.max(0, Math.floor(((p.y - top) / this.view.cam.zoom - 12) / 24) - (e!.back ? 1 : 0));
    return Math.min(this.value.length, this.value.split("\n").slice(0, line).join("\n").length + (line ? 1 : 0));
  }

  moveTo(at: number) {
    this.after = this.value.length - at;
  }

  detach() {
    this.on = null;
  }

  close() {
    this.detach();
    if (this.view.focused === this) this.view.focus(null);
  }

  /** Keys typed at the caret, over the text when it is all selected; Return ends a field that Return ends. */
  type(keys: string) {
    for (const k of keys) {
      if (k === "\n" && this.on?.enter) {
        this.on.enter();
        continue;
      }
      if (this.selected) this.after = 0;
      const at = this.value.length - this.after;
      this.put((this.selected ? "" : this.value.slice(0, at)) + k + this.value.slice(at), "insertText");
    }
  }

  private put(value: string, type: string) {
    this.value = value;
    this.history.note(value, value.length - this.after, type, this.selected ? 0 : undefined);
    this.selected = false;
    this.on?.input();
  }

  depth() {
    return this.history.undo.length;
  }

  can(way: Way) {
    return this.history[way].length > 0;
  }

  step(way: Way) {
    const range = this.history.step(way);
    if (!range) return;
    this.value = this.history.text;
    this.after = this.value.length - range[1];
    this.selected = range[0] === 0 && range[1] === this.value.length && range[1] > 0;
    this.on?.input(true);
  }

  /** What ⌘C copies, or with `cut` ⌘X: the text when all of it is selected, as ⌘A is the only selection here; else null. */
  copy(cut: boolean) {
    if (!this.selected) return null;
    const text = this.value;
    if (cut) {
      this.after = 0;
      this.put("", "deleteByCut");
    }
    return text;
  }

  /** A key the field takes before the board, as a browser gives the focused element its keys first; false if not. */
  key(key: string, meta: boolean) {
    if (meta && key === "a") return (this.selected = true);
    if (!meta && key === "Backspace") {
      this.put(this.selected ? "" : this.value.slice(0, -1), "deleteContentBackward");
      return true;
    }
    if (!meta && key === "Enter" && this.on?.enter) {
      this.type("\n");
      return true;
    }
    return false;
  }
}

export class FakeView implements ViewPort {
  app: App;
  camera: Camera;
  els = new Map<string, Shown>();
  ready = false;
  screen: Screen = DESKTOP;
  /** Whether a phone's keyboard is up. */
  keyboard = false;
  private keyboardTimer: ReturnType<typeof setTimeout> | undefined;
  area = () => this.screenArea();
  onCamera = () => {};
  onRender = () => {};
  onMagnify = (_by: number, _phase: "began" | "changed" | "ended") => {};
  shown: () => Board;
  // what someone else holds is drawn over the others too, as view.ts's (#647)
  raised = () => [...[...this.els].filter(([, e]) => e.above).map(([id]) => id), ...this.app.state.taken.keys()];
  // planted, a fake that measures each card 60 lines taller than a browser draws it, for scripts/parity.ts to name
  private drawnHeight = (text: string) => fakeHeight(text) + (planted("tall-fake-cards") ? 60 * 24 : 0);
  /** Of the model's card, as view.ts's: `shown` may copy the whole board. */
  heightOf = (id: string) => {
    const c = R.card(this.app.model.board, id);
    return c ? this.drawnHeight(c.text) : 0;
  };

  constructor(app: App) {
    this.app = app;
    this.shown = () => app.model.board;
    // a camera's frames on the device's clock, which the hub may make virtual
    this.camera = new Camera(() => this.onCamera(), {
      now: () => performance.now(),
      raf: (f) => setTimeout(() => f(performance.now()), 16) as unknown as number,
      caf: (id) => clearTimeout(id),
    });
  }

  get cam(): Cam {
    return this.camera.cam;
  }

  frontHeight(text: string) {
    return fakeHeight(text);
  }

  /** A card's front, or its back once turned, as view.ts sizes it: as wide as the screen lets it, up to BACK_W, and
   * a title and its notes tall, 12 lines at least, which an iPhone 13 mini's board above its keyboard cannot show. */
  rectOf(c: Card): Rect {
    if (c.id !== this.app.state.turned) return R.cardRect(c, this.drawnHeight(c.text));
    const w = Math.max(R.CARD_W, Math.min(R.BACK_W, (this.screen.w - 32) / this.cam.zoom));
    const lines = 1 + String(c.notes ?? "").split("\n").length;
    return { x: c.x, y: c.y, w, h: Math.max(R.BACK_MIN_H, (lines + 2) * R.GRID) };
  }

  toWorld(p: Point): Point {
    const { x, y, zoom } = this.cam;
    return { x: (p.x - x) / zoom, y: (p.y - y) / zoom };
  }

  toScreen(p: Point): Point {
    const { x, y, zoom } = this.cam;
    return { x: p.x * zoom + x, y: p.y * zoom + y };
  }

  setCamera(cam: Cam, animate = false) {
    if (animate) this.camera.springTo({ ...cam, zoom: clampZoom(cam.zoom) });
    else this.camera.set(cam);
  }

  /** Opens the board at `cam`, as View does; the fake's board has no edge for it to take in. */
  openAt(cam: Cam) {
    this.setCamera(cam);
  }

  /** What the board shows through: between the bars, and above a phone's keyboard and its keys bar while it is up. */
  screenArea(): Area {
    const s = this.screen;
    return this.keyboard
      ? { top: s.keyboardTop ?? s.top, bottom: s.h - s.keyboard - KEYS_H, left: 0, right: s.w }
      : { top: s.top, bottom: s.bottom, left: 0, right: s.w };
  }

  /** Whether the camera has stopped and no keyboard is on its way. */
  still() {
    return !this.camera.moving && this.keyboardTimer === undefined;
  }

  limits() {
    return { x0: -Infinity, x1: Infinity, y0: -Infinity, y1: Infinity };
  }

  hold() {
    return this.limits();
  }

  takeIn() {}

  board(): Rect {
    return { x: -1194, y: -1194, w: 4000, h: 4000 };
  }

  shownCam(): Cam {
    return this.cam;
  }

  coverTop() {
    return false;
  }

  gridShort() {
    return 0;
  }

  stage() {
    return this.area();
  }

  wheelPan(by: Point) {
    this.setCamera({ ...this.cam, x: this.cam.x + by.x, y: this.cam.y + by.y });
  }

  wheeling = () => false;

  wheelZoom(c: Point, factor: number) {
    this.zoomAround(c, this.cam.zoom * factor);
  }

  pinchZoom(c: Point, factor: number) {
    this.zoomAround(c, this.cam.zoom * factor);
  }

  pinchEnd() {}

  zoomAround(c: Point, zoom: number, animate = false) {
    const z = clampZoom(zoom);
    const from = animate ? this.camera.goal() : this.cam, w = { x: (c.x - from.x) / from.zoom, y: (c.y - from.y) / from.zoom };
    const to = { x: c.x - w.x * z, y: c.y - w.y * z, zoom: z };
    if (animate) this.camera.zoomTo(to);
    else this.setCamera(to);
  }

  centre(): Point {
    const a = this.area();
    return { x: (a.left + a.right) / 2, y: (a.top + a.bottom) / 2 };
  }

  centreOn(r: Rect) {
    const c = this.centre();
    const { zoom } = this.cam;
    this.setCamera({ zoom, x: c.x - (r.x + r.w / 2) * zoom, y: c.y - (r.y + r.h / 2) * zoom });
  }

  reveal(r: Rect, prefer: "top" | "bottom" = "top", pad = 16) {
    const from = this.camera.goal(), to = revealing(from, r, this.area(), prefer, pad);
    if (to) this.setCamera(to, true);
    return to && { x: to.x - from.x, y: to.y - from.y };
  }

  /** Where offset `at` of card `id`'s side falls on screen: its line, 24 pt each below a 12 pt margin. */
  caretRect(id: string, back: boolean, at: number, _char = false) {
    const c = R.card(this.shown(), id);
    if (!c) return null;
    // a back's notes start below its title
    const lines = String((back ? c.notes : c.text) ?? "").slice(0, at).split("\n").length + (back ? 1 : 0);
    const { zoom } = this.cam, s = this.toScreen({ x: c.x, y: c.y });
    return { x: s.x + 12 * zoom, y: s.y + (12 + 24 * (lines - 1)) * zoom, h: 24 * zoom };
  }

  /** The fake draws no links; a test says where one is. */
  linkAt = (_id: string, _p: Point): string | null => null;

  /** Where card `id`'s top is drawn, as caretRect counts. */
  topOf(id: string): number | null {
    const c = R.card(this.shown(), id);
    return c ? this.toScreen({ x: c.x, y: c.y }).y : null;
  }

  invalidate() {}

  render() {
    this.ready = true;
    this.onRender();
  }

  animateTurn(_ids: string[], change: () => void) {
    change();
  }

  fields = new Map<string, FakeField>();
  /** The field with the keyboard. */
  focused: FakeField | null = null;

  /** Gives `f` the keyboard, or takes it away; the one that had it loses it, as a blur in a browser. On a phone touched,
   * the keyboard comes or goes a moment later, and the app keeps what it edits in sight of it, as on a resize of the
   * visual viewport. */
  focus(f: FakeField | null) {
    const was = this.focused;
    this.focused = f;
    if (was && was !== f) was.on?.done();
    const up = f !== null && this.app.touching && this.screen.keyboard > 0;
    clearTimeout(this.keyboardTimer);
    this.keyboardTimer = undefined;
    if (up === this.keyboard) return;
    this.keyboardTimer = setTimeout(() => {
      this.keyboardTimer = undefined;
      this.keyboard = up;
      this.app.revealEditing();
    }, this.screen.keyboardMs);
  }

  /** The card being edited and its caret's line, the search match and the selected items, and what of the screen the
   * board shows. */
  sight(): Sight {
    const st = this.app.state, b = this.shown(), e = st.editing;
    const c = e && R.card(b, e.id);
    const visible = this.area(), v = { x: visible.left, y: visible.top, w: visible.right - visible.left, h: visible.bottom - visible.top };
    const onScreen = (id: string) => {
      const card = R.card(b, id), lane = !card && R.lane(b, id), r = card ? this.rectOf(card) : lane ? R.laneRect(lane) : null;
      if (!r) return null;
      const { zoom } = this.cam, s = this.toScreen(r);
      return { x: s.x, y: s.y, w: r.w * zoom, h: r.h * zoom };
    };
    const found = st.found ? onScreen(st.found) : null;
    const selected = Object.fromEntries([...st.selection].map((id) => [id, onScreen(id)]).filter(([, r]) => r));
    if (!e || !c) return { focus: null, caret: null, visible: v, found, selected };
    const caret = this.caretRect(e.id, e.back, this.editorOf(e.id, e.back)?.caret() ?? 0);
    return { focus: onScreen(c.id), caret: caret && { x: caret.x, y: caret.y, w: 0, h: caret.h }, visible: v, found, selected };
  }

  private field(key: string) {
    let f = this.fields.get(key);
    if (!f) this.fields.set(key, (f = new FakeField(this)));
    return f;
  }

  editorOf(id: string, back: boolean) {
    return R.card(this.shown(), id) ? this.field(`${id} ${back}`) : null;
  }

  titleOf(id: string) {
    return R.lane(this.shown(), id) ? this.field(`${id} title`) : null;
  }

  scene() {
    return sceneOf(this.shown(), this.app.state, (c) => this.rectOf(c), this.cam);
  }
}

export class FakeUI implements UIPort {
  app: App;
  menus = { attach() {} };
  haptics = 0;
  haptic() {
    this.haptics++;
  }
  update() {}
  updateSync() {}
  updateZoom() {}
  textSize() {
    return (this.app.view as FakeView).screen.text ?? 1;
  }
  constructor(app: App) {
    this.app = app;
  }

  area() {
    return (this.app.view as FakeView).screenArea();
  }
  phone() {
    return (this.app.view as FakeView).screen.keyboard > 0;
  }
  menuOpen() {
    return false;
  }
  closeMenu() {}
  openFind() {}
  findStep() {}
  closeFind() {}
  find() {}
  refind() {}
  act() {}
}

export class FakePresence implements PresencePort {
  place() {}
  show() {}
}

export const fakePorts: Ports = {
  view: (app) => new FakeView(app),
  presence: () => new FakePresence(),
  ui: (app) => new FakeUI(app),
};
