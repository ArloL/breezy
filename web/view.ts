import { planted } from "./sync/plant.ts";
import * as R from "./rules.ts";
import { CAMERA_SPRING, Camera, revealing } from "./camera.ts";
import { BoardCamera } from "./board-camera.ts";
import { animate, motionValue } from "./motion.ts";
import { DomField, fillFront, frontPoint } from "./field.ts";
import { forgetMarks, markItem } from "./marks.ts";
import { drawLinks } from "./links.ts";
import { drawerWidth } from "./drawer.ts";
import { Grid } from "./grid.ts";
import { CameraSurface } from "./surface.ts";
import { WheelPan } from "./wheel.ts";
import { FOLD } from "./policy.ts";
import type { Field } from "./ports.ts";
import type { Limits } from "./camera.ts";
import type { MotionValue } from "./motion.ts";
import type { Model } from "./model.ts";
import type { State } from "./app.ts";
import type { Board, Cam, Card, HeightOf, Lane, Point, Rect } from "./types.ts";

export { MIN_ZOOM, MAX_ZOOM, clampZoom } from "./camera.ts";

const SHEET = '<div class="sheet"><div class="front"></div><div class="back"><div class="heading"></div><div class="notes"></div></div><div class="ear"></div></div>';
const placeholder = () => `Double-${matchMedia("(pointer: fine)").matches ? "click" : "tap"} to write on the back`;
// A wheel stream has no end to wait for: this long without an event ends it.
export { WHEEL_REST } from "./board-camera.ts";
// Layout moves settle like UIKit's default spring; a lift pops slightly, as a drag lift on iOS does.
const SETTLE = { type: "spring", visualDuration: 0.35, bounce: 0 };
const LIFT = { type: "spring", visualDuration: 0.25, bounce: 0.35 };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The part of the screen the board shows through, in screen points. */
export interface Area {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** A card or lane as drawn, and where it is going. */
export interface Shown {
  el: HTMLElement;
  key: string;
  mx?: MotionValue;
  my?: MotionValue;
  ms?: MotionValue;
  to?: { x: number; y: number; scale: number };
  /** Lifted, held by someone else, or let go and not at rest yet: drawn over the others. */
  above?: boolean;
}

const moving = (e: Shown) => [e.mx, e.my, e.ms].some((v) => v?.isAnimating());

/** Where offset `at` of `side`'s text falls, however many texts its links or an edit's lines split it into: before a link
 * rather than after the text before it, as the link may start a line, and in the text a newline is followed by rather
 * than after it, where a caret is measured a line higher. */
function textPoint(side: HTMLElement, at: number): [Text, number] {
  const walk = document.createTreeWalker(side, NodeFilter.SHOW_TEXT);
  let n = walk.nextNode() as Text;
  for (let next; (next = walk.nextNode() as Text | null); n = next) {
    if (at < n.length || at === n.length && !n.data.endsWith("\n") && !/^[^\n]/.test(next.data)) break;
    at -= n.length;
  }
  return [n, at];
}

/** Where the character at offset `at` of `side`'s text is drawn: on an empty line, the newline ending it, where a caret
 * draws nothing to measure. */
function charRect(side: HTMLElement, at: number) {
  const walk = document.createTreeWalker(side, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (at < n.length) {
      const r = document.createRange();
      r.setStart(n, at);
      r.setEnd(n, at + 1);
      return r.getClientRects()[0] ?? null;
    }
    at -= n.length;
  }
  return null;
}

/** Where the caret of an empty `side` is drawn: at the start of its content, a line high, at the board's zoom. */
function startRect(side: HTMLElement) {
  const b = side.getBoundingClientRect(), cs = getComputedStyle(side), z = side.offsetHeight ? b.height / side.offsetHeight : 1;
  const line = Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.2;
  return { left: b.left + Number.parseFloat(cs.paddingLeft) * z, top: b.top + Number.parseFloat(cs.paddingTop) * z, height: line * z };
}

/** Draws the board as DOM in a world layer moved by the camera; measures card heights with the same CSS. */
export class View {
  root: HTMLElement;
  model: Model;
  state: State;
  lanesEl: HTMLElement;
  cardsEl: HTMLElement;
  marqueeEl: HTMLElement;
  mFront: HTMLElement;
  mBack: HTMLElement;
  /** The camera, a wheel's pan and the board's reach, which Node replays without a page. */
  readonly core: BoardCamera;
  camera: Camera;
  wheel: WheelPan;
  /** What showed when the camera last rested, which the board takes in: Freeform's canvas grows to what it shows. */
  get seen(): Rect | null {
    return this.core.seen;
  }
  set seen(r: Rect | null) {
    this.core.seen = r;
  }
  surface: CameraSurface;
  els: Map<string, Shown>;
  /** Each card turning: how far it is from its front, 0, to its back, 1; with reduced motion only its faces fade. */
  turns: Map<string, { p: MotionValue<number>; fade: boolean }>;
  sizes: Map<string, number>;
  frame: number;
  ready: boolean;
  area: () => Area;
  onCamera: () => void;
  /** The marks of new cards, and the zoom they are drawn for: as large at any. */
  private readonly tags: HTMLCollectionOf<Element>;
  private tagZoom = 1;
  onRender: () => void;
  shown: () => Board;
  heightOf: HeightOf;

  constructor(root: HTMLElement, model: Model, state: State) {
    this.root = root;
    this.model = model;
    this.state = state;
    this.lanesEl = root.querySelector<HTMLElement>(".lanes")!;
    this.cardsEl = root.querySelector<HTMLElement>(".cards")!;
    this.tags = this.cardsEl.getElementsByClassName("new-tag");
    this.marqueeEl = root.querySelector<HTMLElement>(".marquee")!;
    const m = document.querySelector<HTMLElement>(".measure")!;
    m.innerHTML = `<div class="card">${SHEET}</div><div class="card turned">${SHEET}</div>`;
    [this.mFront, this.mBack] = m.children as HTMLCollectionOf<HTMLElement>;
    this.surface = new CameraSurface(root.querySelector<HTMLElement>(".world")!, new Grid(root.querySelector<HTMLCanvasElement>(".grid")!, () => this.sized()));
    this.core = new BoardCamera({
      board: () => this.model.board, rectOf: (c) => this.rectOf(c), stage: () => this.stage(), apply: (c) => this.apply(c),
      rested: () => this.drawGrid(),
      reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    this.camera = this.core.camera;
    this.wheel = this.core.wheel;
    this.els = new Map();
    this.turns = new Map();
    // a turned card's back reflows as its width eases wider, and its marks were measured before that
    this.cardsEl.addEventListener("transitionend", (ev) => {
      if (ev.propertyName !== "width") return;
      forgetMarks(ev.target as HTMLElement);
      this.invalidate();
    });
    this.sizes = new Map();
    this.frame = 0;
    this.ready = false;
    this.area = () => ({ top: 0, bottom: innerHeight, left: 0, right: innerWidth });
    this.onCamera = () => {};
    this.onRender = () => {};
    /** The board as drawn: the model's, with others' live edits over it. */
    this.shown = () => this.model.board;
    this.heightOf = (id) => {
      const c = R.card(this.model.board, id);
      return c ? this.frontHeight(c.text, c.w) : 0;
    };
    addEventListener("resize", () => this.invalidate());
  }

  /** A trailing newline counts as a line, as the editor shows it. */
  frontHeight(text: string, w: number) {
    return this.cached(`f|${w}|${text}`, () => {
      this.mFront.style.width = `${w}px`;
      const f = this.mFront.querySelector<HTMLElement>(".front")!;
      fillFront(f, !text || text.endsWith("\n") ? text + "\u200b" : text);
      return Math.max(1, Math.ceil((f.offsetHeight - R.GRID) / R.GRID)) * R.GRID + R.GRID;
    });
  }

  backHeight(c: Card, w: number) {
    const title = c.text.split("\n")[0];
    const notes = c.notes || placeholder();
    return this.cached(`b|${w}|${title}|${notes}`, () => {
      this.mBack.style.width = `${w}px`;
      const head = this.mBack.querySelector<HTMLElement>(".heading")!;
      const body = this.mBack.querySelector<HTMLElement>(".notes")!;
      head.textContent = title || "\u200b";
      body.textContent = notes.endsWith("\n") ? notes + "\u200b" : notes;
      return Math.max(R.BACK_MIN_H, Math.ceil((head.offsetHeight + body.offsetHeight) / R.GRID) * R.GRID + 2 * R.GRID);
    });
  }

  cached(key: string, measure: () => number) {
    let h = planted("uncached-heights") ? undefined : this.sizes.get(key);
    if (h === undefined) {
      if (this.sizes.size > 10000) this.sizes.clear();
      h = measure();
      this.sizes.set(key, h);
    }
    return h;
  }

  /** A turned card is 480 wide, or what of the screen the board has less 32 pt if that is narrower, but never narrower than its front. */
  backWidth(zoom = this.cam.zoom) {
    return Math.max(R.CARD_W, Math.min(R.BACK_W, (innerWidth - drawerWidth() - 32) / zoom));
  }

  /** Where card `c` is on the board; turned, as at `zoom`. */
  rectOf(c: Card, zoom?: number): Rect {
    if (c.id !== this.state.turned) return R.cardRect(c, this.frontHeight(c.text, c.w));
    const w = this.backWidth(zoom);
    return { x: c.x, y: c.y, w, h: this.backHeight(c, w) };
  }

  /** Card `c` drawn `p` of the way from its front, 0, to its back, 1, from its top left. */
  turningRect(c: Card, p: number): Rect {
    const w = this.backWidth(), h = this.frontHeight(c.text, c.w);
    return { x: c.x, y: c.y, w: c.w + (w - c.w) * p, h: h + (this.backHeight(c, w) - h) * p };
  }

  toWorld(p: Point): Point {
    return this.core.toWorld(p);
  }

  toScreen(p: Point): Point {
    return this.core.toScreen(p);
  }

  get cam(): Cam {
    return this.core.cam;
  }

  /** Moves the camera at once, or with a spring that a touch can catch. Gestures pass zooms past the limits on purpose. */
  setCamera(cam: Cam, animate = false) {
    this.core.setCamera(cam, animate);
  }

  /** Opens the board with the camera at `cam`, where it rests: the board takes in what shows. */
  openAt(cam: Cam) {
    this.core.openAt(cam);
  }

  apply(cam: Cam) {
    this.surface.apply(cam);
    if (cam.zoom !== this.tagZoom) this.sizeTags(cam.zoom);
    this.drawGrid();
    this.onCamera();
  }

  private sizeTags(zoom: number) {
    this.tagZoom = zoom;
    for (const t of this.tags) (t as HTMLElement).style.scale = String(1 / zoom);
  }

  /** The view's size came or changed: the board takes in what shows. A board opened from
   * the list rests before its size is known, so it had taken in nothing (#525). */
  private sized() {
    this.takeIn();
    this.drawGrid();
  }

  drawGrid() {
    this.surface.drawGrid(this.cam, this.board());
  }

  gridShort(): number {
    return this.surface.gridShort();
  }

  /** The board's element right of the drawer, under the bars too, which the board's edge stops at. */
  stage(): Area {
    return this.surface.stage();
  }

  /** As far as the cards and lanes, the margin, and what showed when the camera last rested. */
  board(): Rect {
    return this.core.board();
  }

  /** Where a pan begun now may reach. A bounce it catches is not taken in: the pan picks the stretch up. */
  hold(): Limits {
    return this.core.hold();
  }

  /** A zoom grows the board to what it shows, so zooming out never shows its edge. */
  takeIn(cam: Cam = this.cam) {
    this.core.takeIn(cam);
  }

  /** Where a pan may reach at `zoom`: the board over the whole screen. */
  limits(zoom: number): Limits {
    return this.core.limits(zoom);
  }

  /** Zooms keeping the world point under screen point `c` in place. */
  zoomAround(c: Point, zoom: number, animate = false) {
    this.core.zoomAround(c, zoom, animate);
  }

  /** A ⌃-wheel's zoom by `factor` about `c`: a trackpad's stretches past a limit until the stream rests, a mouse's
   * `notch` stops at it. */
  wheelZoom(c: Point, factor: number, notch: boolean) {
    this.core.wheelZoom(c, factor, notch);
  }

  /** A wheel's pan: past the board's edge it stretches, and rebounds when momentum reaches it or the finger stops. */
  wheelPan(by: Point) {
    this.core.wheelPan(by);
  }

  /** Whether a wheel pans or zooms. */
  wheeling = () => this.core.wheel.active || this.core.zoom.active;

  /** A step of Safari's trackpad pinch, which stretches past a limit until `pinchEnd`. */
  pinchZoom(c: Point, factor: number) {
    this.core.pinchZoom(c, factor);
  }

  pinchEnd() {
    this.core.pinchEnd();
  }

  centre(): Point {
    const a = this.area();
    return { x: (a.left + a.right) / 2, y: (a.top + a.bottom) / 2 };
  }

  /** Pans the least needed to show world rect `r` once the camera gets where it is going, `pad` in from the edges; a
   * rect too tall to fit shows its `prefer` edge. The pan in screen points, or null when none. */
  reveal(r: Rect, prefer: "top" | "bottom" = "top", pad = 16) {
    const from = this.camera.goal(), to = revealing(from, r, this.area(), prefer, pad);
    if (to) this.setCamera(to, true);
    return to && { x: to.x - from.x, y: to.y - from.y };
  }

  centreOn(r: Rect) {
    const c = this.centre();
    const { zoom } = this.cam;
    this.setCamera({ zoom, x: c.x - (r.x + r.w / 2) * zoom, y: c.y - (r.y + r.h / 2) * zoom }, true);
  }

  /** Where offset `at` of card `id`'s front or notes falls on screen, as { x, y, h }; null when that side isn't shown.
   * With `char` that is the character there: a caret at a line's start may be measured at the end of the line before. */
  caretRect(id: string, back: boolean, at: number, char = false) {
    const e = this.els.get(id);
    if (!e || back !== (this.state.turned === id)) return null;
    const side = e.el.querySelector<HTMLElement>(back ? ".notes" : ".front")!;
    // an empty side has no text to measure, as the back of a card just turned: its caret is where its text would start,
    // and the board kept the card's bottom in sight instead, the caret under the top bar
    if (!side.textContent) {
      const r = startRect(side);
      return { x: r.left, y: r.top, h: r.height };
    }
    // the notes being edited are a text for each line and newline that Return made, of which the first is one line (#654)
    const [node, offset] = back || side.querySelector(".link") ? textPoint(side, at) : frontPoint(side, at);
    if (!node) return null;
    const r = document.createRange();
    r.setStart(node, node instanceof Text ? Math.min(offset, node.length) : 0);
    r.collapse(true);
    let rect: DOMRect | null = r.getClientRects()[0] ?? r.getBoundingClientRect();
    if (char || !rect.height) rect = charRect(side, at);
    if (!rect?.height) return null;
    // a face turning is drawn aside from where it comes to rest
    const by = new DOMMatrix(char ? side.closest<HTMLElement>(".front, .back")!.style.transform : ""), { zoom } = this.cam;
    return { x: rect.left - by.e * zoom, y: rect.top - by.f * zoom, h: rect.height };
  }

  /** What the link of card `id` drawn at screen point `p`, from the board's top, opens, null where there is none. */
  linkAt(id: string, p: Point): string | null {
    // on the page, where iOS may have scrolled the board up under its keyboard
    const y = p.y + this.root.getBoundingClientRect().top;
    const at = (r: DOMRect) => p.x >= r.left && p.x <= r.right && y >= r.top && y <= r.bottom;
    const all = this.els.get(id)?.el.querySelectorAll<HTMLElement>(".link") ?? [];
    return [...all].find((l) => [...l.getClientRects()].some(at))?.dataset.url ?? null;
  }

  /** Where card `id`'s top is drawn, as caretRect counts, or null when it is not. */
  topOf(id: string): number | null {
    return this.els.get(id)?.el.getBoundingClientRect().top ?? null;
  }

  invalidate() {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.render());
  }

  render() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const b = this.shown();
    const live = new Set<string>();
    for (const l of b.lanes) {
      live.add(l.id);
      this.renderLane(l);
    }
    b.cards.forEach((c, i) => {
      live.add(c.id);
      this.renderCard(c, i);
    });
    for (const [id, e] of this.els) {
      if (live.has(id)) continue;
      this.els.delete(id);
      this.vanish(e);
    }
    // after all that is written, so that measuring the places lays the board out once
    for (const [id, e] of this.els) markItem(id, e.el, this.state, e.key);
    const m = this.state.marquee;
    this.marqueeEl.hidden = !m;
    if (m) Object.assign(this.marqueeEl.style, { transform: `translate(${m.x}px, ${m.y}px)`, width: `${m.w}px`, height: `${m.h}px` });
    this.ready = true;
    this.onRender();
  }

  /**
   * Moves element `e` to (x, y): what a finger holds follows it at once, everything else springs there, carrying
   * the speed it had, so a dropped card leaves the finger as it was moving. Things that appear after the first
   * render grow in.
   */
  place(e: Shown, x: number, y: number, held: boolean, scale = 1) {
    const still = reduced();
    if (!e.mx) {
      const grow = this.ready && !still;
      e.mx = motionValue(x);
      e.my = motionValue(y);
      e.ms = motionValue(grow ? 0.9 : scale);
      const draw = () => (e.el.style.transform = `translate(${e.mx!.get()}px, ${e.my!.get()}px) scale(${e.ms!.get()})`);
      for (const v of [e.mx, e.my, e.ms]) v.on("change", draw);
      draw();
      e.to = { x, y, scale: e.ms.get() };
      if (grow) animate(e.el, { opacity: [0, 1] }, { duration: 0.2 });
    }
    for (const [k, v, to] of [["x", e.mx, x], ["y", e.my!, y]] as const) {
      if (held || still) {
        v.stop();
        v.set(to);
      } else if (e.to![k] !== to) animate(v, to, SETTLE).then(() => this.rested(e));
      e.to![k] = to;
    }
    if (e.to!.scale !== scale) {
      if (still) e.ms!.jump(scale);
      else animate(e.ms!, scale, LIFT).then(() => this.rested(e));
      e.to!.scale = scale;
    }
  }

  /** A card let go goes back among the others once it lies still. */
  rested(e: Shown) {
    if (e.above && !moving(e)) this.invalidate();
  }

  /** A deleted card or lane shrinks and fades while the others close up. */
  vanish(e: Shown) {
    if (!this.ready || reduced() || !e.ms) return e.el.remove();
    e.el.style.pointerEvents = "none";
    animate(e.el, { opacity: 0 }, { duration: 0.2 });
    animate(e.ms, 0.9, SETTLE).then(() => e.el.remove());
  }

  element(id: string, parent: HTMLElement, html: string): Shown {
    let e = this.els.get(id);
    if (!e) {
      const el = document.createElement("div");
      el.dataset.id = id;
      el.innerHTML = html;
      parent.append(el);
      e = { el, key: "" };
      this.els.set(id, e);
    }
    return e;
  }

  /** The ids drawn over the resting cards because they are lifted, held by someone else or still moving after a drop. */
  raised() {
    return [...this.els].filter(([, e]) => e.above).map(([id]) => id);
  }

  renderCard(c: Card, i: number) {
    const s = this.state;
    const editing = s.editing?.id === c.id ? s.editing : null;
    const turned = s.turned === c.id;
    const t = this.turns.get(c.id), p = t?.p.get() ?? 0;
    const r = t && !t.fade ? this.turningRect(c, p) : this.rectOf(c);
    const who = s.taken.get(c.id), says = s.fresh.get(c.id);
    const mark = who?.colour ?? s.seen.get(c.id) ?? "";
    const flags = ["card", c.notes && "notes", turned && "turned", t && "turning", s.selection.has(c.id) && "selected", s.held.has(c.id) && "held",
      s.lifted.has(c.id) && "lifted", s.found === c.id && "found", editing && "editing", who && "taken", !who && mark && "seen", says && "new"].filter(Boolean).join(" ");
    const f = s.held.has(c.id) && s.float?.x !== undefined ? s.float : { x: 0, y: 0 };
    const e = this.element(c.id, this.cardsEl, SHEET);
    // what the other person holds lies over the resting cards as on their screen (#647), under what is lifted here
    const lifted = s.lifted.has(c.id), up = lifted || !!who;
    const key = JSON.stringify([flags, c.x + f.x, c.y + f.y, r.w, r.h, c.color, c.text, c.notes, i, mark, who?.name, s.refused === c.id, says, p]);
    if (e.key === key && (!e.above || up || moving(e))) return;
    e.key = key;
    const el = e.el;
    el.className = r.h > Number.parseFloat(el.style.height) ? `${flags} grew` : flags;
    el.style.setProperty("--who", mark);
    el.dataset.who = who ? s.refused === c.id ? `${who.name} has it` : who.name : "";
    this.place(e, c.x + f.x, c.y + f.y, s.held.has(c.id) || s.taken.has(c.id), lifted ? 1.05 : 1);
    e.above = up || e.above && moving(e);
    el.style.width = `${r.w}px`;
    el.style.height = `${r.h}px`;
    // the search's hit and the card being edited, which grows over those below, are drawn over the resting cards on this screen
    // alone, whatever their place in the board's order, the edit on top; what is lifted, turned or dropped and moving stays over both (policy.ts's hitTest, as `front`)
    el.style.zIndex = String(turned || t || lifted ? 1000000 : e.above ? 900000 : editing ? 850000 : s.found === c.id ? 800000 : i);
    const sheet = el.lastElementChild!, tag = el.firstElementChild!;
    if (tag !== sheet && !says) tag.remove();
    else if (tag !== sheet) tag.textContent = says!;
    else if (says) {
      // first, for a screen reader to say before the card
      el.prepend(Object.assign(document.createElement("span"), { className: "new-tag", textContent: says }));
      this.sizeTags(this.cam.zoom);
    }
    sheet.className = `sheet c${c.color}`;
    const [front, back, ear] = sheet.children as HTMLCollectionOf<HTMLElement>;
    // each face at its own size while the sheet grows or shrinks between them, cross-fading
    if (t) {
      const w = this.backWidth();
      el.style.setProperty("--front-w", `${c.w}px`);
      el.style.setProperty("--back-w", `${w}px`);
      el.style.setProperty("--back-h", `${this.backHeight(c, w)}px`);
      el.style.setProperty("--ear", `${c.notes ? FOLD * (1 - p) : 0}px`);
    }
    // the fold flattens and the crease fades as the front turns away
    ear.style.opacity = t && !c.notes ? String(1 - p) : "";
    front.style.opacity = t ? String(1 - p) : "";
    back.style.opacity = t ? String(p) : "";
    // the front's title and the back's heading as one, moving from the front's padding to the back's
    front.style.transform = t ? `translate(${8 * p}px, ${12 * p}px)` : "";
    back.style.transform = t ? `translate(${-8 * (1 - p)}px, ${-12 * (1 - p)}px)` : "";
    const [heading, notes] = back.children;
    if (!editing || editing.back) {
      fillFront(front as HTMLElement, c.text);
      drawLinks(front);
    }
    heading.textContent = c.text.split("\n")[0];
    if (!editing || !editing.back) {
      notes.textContent = c.notes || placeholder();
      notes.classList.toggle("placeholder", !c.notes);
      drawLinks(notes as HTMLElement);
    }
  }

  renderLane(l: Lane) {
    const s = this.state;
    const renaming = s.renaming === l.id;
    const who = s.taken.get(l.id);
    const mark = who?.colour ?? s.seen.get(l.id) ?? "";
    const flags = ["lane", s.selection.has(l.id) && "selected", s.held.has(l.id) && "held", s.found === l.id && "found",
      renaming && "renaming", who && "taken", !who && mark && "seen"].filter(Boolean).join(" ");
    const f = { x: 0, y: 0, w: 0, h: 0, ...(s.held.has(l.id) && s.float) };
    const e = this.element(l.id, this.lanesEl, '<div class="header"><div class="title"></div></div><div class="grip"></div>');
    const key = JSON.stringify([flags, l.x + f.x, l.y + f.y, l.w + f.w, l.h + f.h, l.title, mark, who?.name, s.refused === l.id]);
    if (e.key === key) return;
    e.key = key;
    const el = e.el;
    el.className = flags;
    // A name wider than its title scrolled to the caret while it was renamed, and Firefox keeps that offset when the
    // renaming class goes: it is reset once the title is laid out as it is at rest.
    if (!renaming) el.querySelector<HTMLElement>(".title")!.scrollLeft = 0;
    el.style.setProperty("--who", mark);
    el.dataset.who = who ? s.refused === l.id ? `${who.name} has it` : who.name : "";
    this.place(e, l.x + f.x, l.y + f.y, s.held.has(l.id) || s.taken.has(l.id));
    el.style.width = `${l.w + f.w}px`;
    el.style.height = `${l.h + f.h}px`;
    if (!renaming) el.querySelector(".title")!.textContent = l.title;
  }

  private fields = new WeakMap<HTMLElement, DomField>();

  editorOf(id: string, back: boolean): Field | null {
    const el = this.els.get(id)?.el.querySelector<HTMLElement>(back ? ".notes" : ".front");
    return el ? this.field(el, back ? "notes" : "front") : null;
  }

  titleOf(id: string): Field | null {
    const el = this.els.get(id)?.el.querySelector<HTMLElement>(".title");
    return el ? this.field(el, "title") : null;
  }

  /** One for each element, as it keeps what was typed for undo, and its listeners to remove. */
  private field(el: HTMLElement, kind: DomField["kind"]) {
    const f = this.fields.get(el) ?? new DomField(el, kind);
    this.fields.set(el, f);
    return f;
  }

  /**
   * Runs `change` at once and renders; each card of `ids` then grows out of its front into its back, or back into its
   * front, on the camera's spring, so that it moves as one with a pan to show it, as iOS's zoom transitions grow out of
   * where they start. Turned again on the way, it goes back from where it is, as fast as it was going. With reduced
   * motion, its faces cross-fade at its new size.
   */
  animateTurn(ids: string[], change: () => void) {
    change();
    const fade = reduced();
    for (const id of ids) {
      const to = this.state.turned === id ? 1 : 0;
      let t = this.turns.get(id);
      if (!t) {
        const p = motionValue(1 - to);
        // drawn as it changes, not a frame later, to move with the camera
        p.on("change", () => {
          const c = R.card(this.shown(), id);
          if (!c) return;
          this.renderCard(c, 0);
          const e = this.els.get(id)!;
          markItem(id, e.el, this.state, e.key);
        });
        t = { p, fade };
        this.turns.set(id, t);
      }
      t.fade = fade;
      const turn = t;
      animate(turn.p, to, fade ? { duration: 0.2, ease: "linear" } : CAMERA_SPRING).then(() => {
        if (turn.p.isAnimating() || this.turns.get(id) !== turn) return;
        // laid out at its new size while it still counts as turning: after frames held up, a render in this same frame let
        // the CSS ease its width from where it was last drawn, and the caret, read in a back still narrow, was panned to
        void this.els.get(id)?.el.offsetWidth;
        this.turns.delete(id);
        turn.p.destroy();
        this.invalidate();
      });
    }
    this.render();
  }
}
