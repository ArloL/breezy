import * as R from "./rules.ts";
import { Model, type Steps } from "./model.ts";
import { Input } from "./input.ts";
import type { Chosen, Typing } from "./keys.ts";
import type { Ports, PresencePort, SpacePort, UIPort, ViewPort } from "./ports.ts";
import type { Person } from "./presence.ts";
import type { Way } from "./history.ts";
import type { Library } from "./library.ts";
import type { Board, Cam, Card, Clip, HeightOf, Point, Rect } from "./types.ts";
import { clampZoom, extent, inside, revealing, seenFrom, zoomPoint } from "./camera.ts";
import { box, Flight, type Value } from "./flight.ts";
import { FrameRecorder } from "./frames.ts";
import { cornerOn, editZoom, fitted } from "./place.ts";
import { WayBack } from "./way-back.ts";
import { LEGIBLE } from "./visit.ts";
import { overlaid, tallOf, unmade, type Fields } from "./sync/overlay.ts";

/** The card being edited, which side of it, and the undo step the edit records. */
export interface Editing {
  id: string;
  back: boolean;
  name: string;
}

/** How far what a finger holds is from where the board keeps it: a moved card or lane, or a resized lane. */
export type Float = { x: number; y: number; w?: undefined; h?: undefined } | { w: number; h: number; x?: undefined; y?: undefined };

export interface State {
  selection: Set<string>;
  turned: string | null;
  editing: Editing | null;
  renaming: string | null;
  held: Set<string>;
  lifted: Set<string>;
  float: Float | null;
  marquee: Rect | null;
  found: string | null;
  /** What Find looks for, folded, marked wherever it stands; "" is nothing. */
  query: string;
  /** The match on show, or last on show; it counts while `found` is its item. */
  hit: Match | null;
  /** An edit ended by itself, and its person may be typing on. */
  blocked: boolean;
  /** What someone else holds that was asked to be edited: what its person types then goes nowhere. */
  refused: string | null;
  /** Who else holds each item they hold. */
  taken: Map<string, Person>;
  /** The colour of whoever else has each item selected. */
  seen: Map<string, string>;
  /** What the tag of each card with something new says. */
  fresh: ReadonlyMap<string, string>;
}

/** A search match. */
export interface Match {
  id: string;
  side?: string;
  /** What it is of, given folded: where in that side's text it starts is found as it shows. */
  q?: string;
  /** Which of that side's places it is, from 0. */
  nth?: number;
}

/** The board, what is selected, turned and being edited, and every action on them. */
export class App {
  touching: boolean;
  /** The selection a finger's Duplicate made, until the next one: a card in it moves only after a hold (#629). */
  copies: ReadonlySet<string> | null = null;
  /** What `tell` last gave for an edit ended from outside. */
  private told: void | Promise<void> = undefined;
  /** Says what its person could not know, in a title and a line: a sheet in a browser, which Esc or its button closes. */
  tell: (title: string, message: string) => void | Promise<void> = () => {};
  state: State;
  model: Model;
  view: ViewPort;
  presence: PresencePort;
  onSelect: () => void;
  ui: UIPort;
  input: Input;
  library: Library | undefined;
  space: SpacePort | undefined;
  /** What it saw and decided, for whoever debugs it. */
  readonly flight = new Flight();
  /** The last seconds of frames, in the flight's recording. */
  readonly frames: FrameRecorder;
  /** The camera before and after a turn scrolled to show a back, where the pointer then was, and whether that back was
   * written on since. */
  private peek: { id: string; from: Cam; to: Cam; at: Point | null; wrote?: boolean } | null = null;
  /** Where the board goes once the writing is done. */
  readonly back = new WayBack(this);
  /** The last reveal noted, to note the next only when it decides otherwise. */
  private revealed = "";
  /** The edit or rename whose end is under way, there afterwards only where that was cut short. */
  private ending: Pick<State, "editing" | "renaming"> | null = null;
  /** What was turned before Find turned over another, until something else turns a card. */
  private beforeFind: string | null | undefined;
  /** When a key last came, an edit was refused, or the other let go of what was refused. */
  private typed = 0;
  /** The card selected until someone else took it, with nothing done since. */
  losing: string | null = null;
  /** Whether something was selected since the mouse last moved or pressed, as by a key. */
  byKey = false;
  /** Where in its text a finger opened the card being edited, until it is typed in or its caret moved: the caret goes
   * there once the card does not fit, which may be only once the keyboard is up; at the text's end, as on a card that
   * fits, it took the board there (#625). */
  private tapped: number | null = null;
  /** Where the caret was as a finger scrolled the text being written, until it moves or something is typed: nothing
   * brings its line back into sight meanwhile. */
  scrolled: number | null = null;
  /** The cards made with + and the lanes made on this board since it opened: the next goes by the last still there. */
  private made: R.Made[] = [];
  /** Where everything stood after each number of stretches typed into the open side, since others last changed any of it;
   * for those before, as if nothing had been typed. */
  private layouts: R.Layout[] = [];
  private began: R.Layout | null = null;
  /** What was cut here last, until a copy, and on each board the last click since: there it goes. */
  private cut: { clip: Clip; clicks: Map<string, R.Click> } | null = null;
  /** Others' live edits of this board, from its Library. */
  overlay: () => Map<string, Fields> = () => new Map();
  /** How far below its place the card being edited is drawn, for one that another is writing in above it. */
  private pushed = { id: "", by: 0 };

  constructor(board: Board, ports: Ports) {
    this.touching = true;
    this.state = { selection: new Set(), turned: null, editing: null, renaming: null, held: new Set(), lifted: new Set(), float: null, marquee: null, found: null, query: "", hit: null, blocked: false, refused: null, taken: new Map(), seen: new Map(), fresh: new Map() };
    this.model = new Model(board);
    this.model.restack = (b) => this.stack(b);
    this.model.onOthers = (was, b) => { for (const m of this.made) R.putBelow(m, was, b); };
    this.view = ports.view(this);
    this.view.shown = () => this.drawn();
    this.presence = ports.presence(this.view);
    this.view.onRender = () => {
      this.presence.place();
      this.ui.sayBegin();
      this.ui.lanePassed();
    };
    /** After the selection changes, for others to see. */
    this.onSelect = () => {};
    R.gravity(this.model.board, this.view.heightOf);
    this.ui = ports.ui(this);
    this.input = new Input(this);
    this.view.area = () => this.ui.area();
    const v = this.view;
    this.frames = new FrameRecorder(this.flight, {
      cam: () => v.cam,
      stage: () => { const a = v.stage(); return { w: a.right - a.left, h: a.bottom - a.top, left: a.left }; },
      board: () => v.board(),
      gridShort: () => v.gridShort(),
      step: (t) => v.camera.stepNow(t),
    });
    this.view.onCamera = () => {
      this.frames.wake();
      this.ui.updateZoom();
      this.ui.lanePassed();
      this.space?.panned?.();
      this.presence.place();
      if (this.state.turned) this.view.invalidate();
      // one who comes back to a lane from another means that lane
      const l = this.made.length ? this.under() : undefined;
      if (l) for (const m of this.made) if (m.under !== l) delete m.under;
    };
    this.model.onChange = () => {
      this.view.invalidate();
      this.ui.update();
      this.ui.refind();
    };
  }

  get heightOf() {
    return this.view.heightOf;
  }

  /** Where a board never opened here opens: on its cards and lanes, an empty one with its origin under the top bar. */
  opening(b: Board = this.model.board): Cam {
    const area = this.ui.area(), text = this.ui.textSize();
    return fitted(b.cards.map((c) => this.view.rectOf(c)), b.lanes, area, text) ?? cornerOn({ x: 0, y: 0 }, area, text);
  }

  /** Shows `board` in place of the one shown, at `cam`, by default as at first, with the undo `steps` made on it before. */
  load(board: Board, cam?: Cam | null, steps?: Steps) {
    this.endEditing();
    this.beforeFind = undefined;
    this.turn(null);
    this.back.stay();
    this.ui.closeFind();
    this.state.selection = new Set();
    this.losing = null;
    this.made = [];
    this.view.ready = false;
    this.model.replace(board, steps);
    this.view.openAt(cam ?? this.opening());
  }

  selectedCards() {
    return this.model.board.cards.filter((c) => this.state.selection.has(c.id));
  }

  /** What a letter finds selected. */
  get chosen(): Chosen {
    // a letter meant for a lost card is not the board's
    return !this.state.selection.size ? this.lost ? "card" : null : this.state.selection.size === 1 && this.selectedCards().length === 1 ? "card" : "other";
  }

  /** The card selected until someone else took it, which they still have. */
  private get lost() {
    const { selection, taken } = this.state;
    return this.losing && !selection.size && !this.input.drag && taken.has(this.losing) ? this.losing : null;
  }

  selectedLanes() {
    return this.model.board.lanes.filter((l) => this.state.selection.has(l.id));
  }

  /** Selects `ids`, leaving out what someone else holds. */
  select(ids: Iterable<string>) {
    const before = this.state.selection;
    this.state.selection = new Set([...ids].filter((id) => !this.state.taken.has(id)));
    if ([...this.state.selection].some((id) => !before.has(id))) this.byKey = true;
    if (this.state.selection.size) this.losing = null;
    this.view.invalidate();
    this.ui.update();
    this.onSelect();
  }

  toggle(id: string) {
    const s = new Set(this.state.selection);
    if (!s.delete(id)) s.add(id);
    this.select(s);
  }

  /** Turns card `id` over, putting back the one turned before; null just puts it back. `show` pans to show its back. */
  turn(id: string | null, show = true) {
    const s = this.state;
    const next = id && R.card(this.model.board, id) ? id : null;
    const was = s.turned;
    if (next === was) return;
    this.beforeFind = undefined;
    if (!next && this.peek?.wrote) this.back.further(this.peek);
    this.peek = null;
    this.flight.note("transition", "turn", { from: was, to: next });
    this.view.animateTurn([was, next].filter((x): x is string => Boolean(x)), () => (s.turned = next));
    // with room around it, as a back is turned to be read
    const r = show && next && this.view.rectOf(this.placed(next)!), a = this.view.area();
    const from = { ...this.view.camera.goal() }, pan = r && this.view.reveal(r, "top", 48);
    if (r && pan) {
      this.peek = { id: next!, from, to: { ...this.view.camera.goal() }, at: null };
      const why = r.w * this.view.cam.zoom + 32 > a.right - a.left || r.h * this.view.cam.zoom + 32 > a.bottom - a.top ? "too big" : "fits";
      this.flight.note("decision", "reveal", { path: "back", why, pan: [Math.round(pan.x), Math.round(pan.y)] });
    }
    this.library?.unseen.turned(next);
    this.ui.update();
  }

  /** `turn` as asked for by Space, Esc, the corner or the bar. Turning back, the board returns to where the turn scrolled
   * it from, if nothing has moved it since; else it shows the front, if the back is still in view. */
  flip(id: string | null) {
    if (id) return this.turn(id);
    const c = this.state.turned ? this.placed(this.state.turned) : undefined;
    if (!c) return this.turn(null);
    const peek = this.peeked(), seen = R.intersects(this.view.rectOf(c), seenFrom(this.view.camera.goal(), this.view.area()));
    this.turn(null);
    if (peek) this.view.setCamera(peek.from, true);
    else if (seen) this.back.within(() => this.view.reveal(this.view.rectOf(c)));
  }

  /** Space turned a card at pointer `at`. */
  turnedAt(at: Point | null) {
    if (this.peek) this.peek.at = at;
  }

  /** The turn's scroll, while the board is still where it left it. */
  private peeked() {
    const p = this.peek, c = this.view.camera.goal();
    return p && p.id === this.state.turned && Math.abs(c.x - p.to.x) < 1 && Math.abs(c.y - p.to.y) < 1 && c.zoom === p.to.zoom ? p : null;
  }

  /** The board went back to `to`, `from` being where it was before its person wrote: where a turn had scrolled it, that
   * turn's way back goes on from there. */
  wentBack(from: Cam, to: Cam) {
    const p = this.peek;
    if (p && Math.abs(from.x - p.to.x) < 1 && Math.abs(from.y - p.to.y) < 1 && from.zoom === p.to.zoom) p.to = { ...to };
  }

  /** The card Space turned, if that scrolled the board away from under the pointer, resting at `at` still. */
  scrolledFrom(at: Point | null) {
    const p = this.peeked();
    return p?.at && at && Math.hypot(at.x - p.at.x, at.y - p.at.y) < 4 ? p.id : null;
  }

  /** Where the lanes but `id` are drawn: those others hold or make too, which the board has elsewhere or not yet. */
  lanesBeside(id: string): Rect[] {
    return this.view.shown().lanes.filter((l) => l.id !== id).map(R.laneRect);
  }

  /** Stacks `b`'s lanes as they show here, with `base` from where they stood then. */
  stack(b: Board, base: R.Layout | null = null) {
    R.gravity(b, this.heightOf, this.model.beside, base);
  }

  /** How tall the cards are that others have in hand, as typed. */
  tall(overlay = this.overlay()) {
    return tallOf(this.model.board, overlay, (text, w) => this.view.frontHeight(text, w));
  }

  /** The board as drawn: the model's with others' live edits over it. What stands below a card another is writing in,
   * making or moving in a lane stands below it on this screen alone, as nothing of it is in the model, the store or what
   * is sent (#645). */
  drawn(held: ReadonlySet<string> = this.state.held, overlay = this.overlay(), tall = this.tall(overlay)): Board {
    const b = overlaid(this.model.board, overlay);
    if (tall.size) R.makeRoom(b, tall, this.heightOf, held, unmade(this.model.board, overlay));
    return b;
  }

  /** The board as drawn for the cards `ids` held here to be let go on, and its heights; null when it is the model's.
   * Without what others move, which is no neighbour to land by. */
  landing(ids: ReadonlySet<string>): [Board, HeightOf] | null {
    const overlay = this.overlay(), tall = this.tall(overlay);
    if (!tall.size) return null;
    const b = this.drawn(ids, overlay, tall);
    b.cards = b.cards.filter((c) => !overlay.get(c.id)?.pos);
    return [b, (id) => tall.get(id) ?? this.heightOf(id)];
  }

  /** The room a drag of cards `ids` by `lead` has, on the board as it began or as others left it since: among the cards
   * as drawn, so that a card lands where it is let go. */
  room(ids: ReadonlySet<string>, lead: string, heightOf = this.heightOf): R.Room {
    const b = this.model.start!, tall = this.tall();
    if (!tall.size) return { base: R.layout(b, ids), heightOf, lead };
    const at = structuredClone(b);
    R.makeRoom(at, tall, heightOf, ids);
    return { base: R.layout(at, ids), heightOf: (id) => tall.get(id) ?? heightOf(id), lead };
  }

  /** The board as drawn, others' live edits over it, and how tall its cards are. */
  private shown() {
    const b = this.view.shown();
    return [b, (id: string) => {
      const c = R.card(b, id);
      return c ? this.view.frontHeight(c.text, c.w) : 0;
    }] as const;
  }

  /** The model's card `id` where it is drawn, lower below a card another is writing in. */
  placed(id: string) {
    const c = R.card(this.model.board, id), at = c && R.card(this.view.shown(), id);
    return c && at ? { ...c, x: at.x, y: at.y } : c;
  }

  /** The cards that show in world rect `r`. */
  cardsIn(r: Rect) {
    const [b, heightOf] = this.shown();
    return R.cardsInRect(b, r, heightOf);
  }

  /** A card at world point `w`: centred on it, with its top-left there, as a double-click on the Mac puts it, or, with +, by the last one made, else at the end of the lane there or in the open spot nearest it. */
  newCard(w: Point, anchor: "centre" | "corner" | "open" = "centre") {
    this.endEditing();
    this.turn(null);
    this.model.begin();
    const [shown, heightOf] = this.shown();
    this.model.beside = R.beside(shown, this.model.board, heightOf);
    let id!: string;
    this.model.update((b) => {
      const at = anchor === "corner" ? w : { x: w.x - R.CARD_W / 2, y: w.y - R.GRID };
      const s = anchor === "open" ? R.cardSpot(shown, at.x, at.y, heightOf, this.goBy(shown), this.showing()) : at;
      // a finger's card goes by where it lies, a pointer's by where the pointer is
      const [y, px] = anchor === "corner" ? [s.y, s.x] : [R.snap(s.y), s.x + R.CARD_W / 2];
      id = R.placeCard(b, s.x, y, px, this.heightOf, this.model.beside);
    });
    this.select([id]);
    this.beginEdit(id, "New Card");
    if (anchor === "open") this.made.push({ id, under: this.under() });
  }

  /** What the next card made with + goes by, on the board as `shown`. */
  private goBy(shown: Board): R.Made[] {
    return this.made.map((m) => ({ ...m, answered: R.answered(m, shown, this.model.board) }));
  }

  /** The lane that a card made now with + goes into, if any. */
  laneForPlus() {
    const [shown, heightOf] = this.shown(), w = this.view.toWorld(this.view.centre());
    return R.cardLane(shown, w.x - R.CARD_W / 2, w.y - R.GRID, heightOf, this.goBy(shown), this.showing());
  }

  /** What of the world shows once the camera gets where it is going. */
  private showing() {
    const a = this.view.area(), { x, y, zoom } = this.view.camera.goal();
    return { x: (a.left - x) / zoom, y: (a.top - y) / zoom, w: (a.right - a.left) / zoom, h: (a.bottom - a.top) / zoom };
  }

  /** The lane then under the middle of the view, one another is still naming too. */
  private under() {
    return R.laneUnder(this.view.shown(), this.showing());
  }

  /** A lane right of the last one made, else of the others, else centred on the middle of the view; at world point `at`, where a pointer is, the last one counts only while seen and else the lane is centred there; its name ready to type; nothing during a drag. */
  newLane(at?: Point) {
    const p = at ?? this.view.toWorld(this.view.centre());
    this.endEditing();
    if (this.model.inGesture) return;
    this.model.begin();
    const [shown, heightOf] = this.shown();
    let id!: string;
    this.model.update((b) => {
      const s = R.laneSpot(shown, p.x - R.LANE_W / 2, p.y - R.LANE_H / 2, heightOf, this.made.map((m) => m.id), at && this.showing());
      id = R.addLane(b, s.x, s.y);
      this.stack(b);
    });
    this.select([id]);
    this.beginRename(id);
    this.made.push({ id, under: this.under() });
  }

  /** Whether lane `id` was made in the gesture under way, which names it too, as one undo step. */
  private isNew(id: string) {
    return !!this.model.start && !R.lane(this.model.start, id);
  }

  selectAll() {
    this.select(this.model.board.cards.map((c) => c.id));
  }

  /** Zooms about what is selected and the card or lane being written in, else, or with none of it in view, about the
   * middle of the view, animated, as the Mac's zoom commands do. */
  zoomTo(z: number) {
    const { selection, editing, renaming } = this.state, { x, y, zoom } = this.view.camera.goal(), b = this.view.shown();
    const mine = (i: { id: string }) => selection.has(i.id) || i.id === editing?.id || i.id === renaming;
    const rects = [...b.cards.filter(mine).map((c) => this.view.rectOf(c)), ...b.lanes.filter(mine).map(R.laneRect)]
      .map((r) => ({ x: r.x * zoom + x, y: r.y * zoom + y, w: r.w * zoom, h: r.h * zoom }));
    this.view.zoomAround(zoomPoint(rects, this.view.area(), clampZoom(z) / zoom) ?? this.view.centre(), z, true);
  }

  zoomBy(f: number) {
    this.zoomTo(this.view.camera.goal().zoom * f);
  }

  /** Asks the open board's space to hold `ids` for the gesture starting. */
  hold(ids: Iterable<string>) {
    this.space?.hold(ids);
  }

  /** What takes the keys, or null for the board. */
  get typing(): Typing {
    const s = this.state;
    return s.editing || s.blocked ? "card" : s.renaming ? "lane" : s.refused ? "refused" : null;
  }

  /** `id` was asked to be edited while someone else has it: its tag says so, and what is typed goes nowhere. */
  private refuse(id: string) {
    this.endEditing();
    this.state.refused = id;
    this.typed = performance.now();
    this.flight.note("transition", "edit refused", { id });
    this.view.invalidate();
  }

  /** Who else holds what (`taken`), and the colour of whoever has what selected (`seen`), from now on. */
  others(taken: Map<string, Person>, seen: Map<string, string>) {
    const s = this.state;
    if (s.refused && s.taken.has(s.refused) && !taken.has(s.refused)) this.typed = performance.now();
    [s.taken, s.seen] = [taken, seen];
    // another takes what is selected: it is no longer, as on the Mac
    if ([...s.selection].some((id) => taken.has(id))) {
      this.losing = this.chosen === "card" && !this.input.drag ? [...s.selection][0]! : null;
      this.select(s.selection);
    }
  }

  /** Before a key at `t` does anything: once the other has let go, a pause of 2 s gives the board its keys back, so that a
   * sentence being typed runs none. */
  keyed(t: number) {
    const s = this.state;
    if (s.refused && !s.taken.has(s.refused) && t - this.typed >= 2000) s.refused = null;
    this.typed = t;
  }

  /** Someone else has the card being edited: its edit ends with the board as `b`, what was typed `kept` in a copy. The
   * keys its person goes on typing do nothing until `endEditing`, as a press or Esc brings, which they are told; nor
   * while a sheet tells them, which takes those keys itself: once it is closed, the board has its keys again. */
  blocked(b: Board, kept = false) {
    this.cancelEditing(b);
    this.state.blocked = true;
    this.select([]);
    const told = (this.told = this.tell("This card was changed on another device", `Your edit has ended.${kept ? " What you typed is in a copy beside it." : ""}`));
    // not a sheet that a later one replaced
    if (told instanceof Promise) void told.then(() => this.told === told && (this.state.blocked = false));
  }

  /** Someone else got there first with `ids`: the drag or rename under way on any of them goes back as it began. An edit
   * is `blocked`. */
  refused(ids: ReadonlySet<string>) {
    const s = this.state;
    this.flight.note("transition", "refused", { ids: ids.size });
    if (["move", "lane", "resize"].includes(this.input.drag?.action ?? "")) {
      if ([...s.held].some((id) => ids.has(id))) this.input.dragCancel();
      return;
    }
    if (s.renaming && ids.has(s.renaming)) this.cancelEditing();
  }

  /** Ends the card edit or lane rename in progress, putting the board back as it began, or as `to`. */
  cancelEditing(to?: Board) {
    const s = this.state;
    const id = s.editing?.id ?? s.renaming;
    if (!id) return;
    this.flight.note("transition", s.editing ? "edit cancel" : "rename cancel", { id });
    const f = s.editing ? this.view.editorOf(s.editing.id, s.editing.back) : this.view.titleOf(s.renaming!);
    s.editing = s.renaming = null;
    f?.close();
    this.back.soon();
    // the editor's text is the typed one; drawing afresh puts the board's back
    const e = this.view.els.get(id);
    if (e) e.key = "";
    this.model.cancel(to);
    this.ui.update();
  }

  /** Where the caret is in the card being edited, for others to draw. */
  caret() {
    const e = this.state.editing;
    const at = e && this.view.editorOf(e.id, e.back)?.caret();
    return e && at != null ? { id: e.id, back: e.back, at } : null;
  }

  /** Edits the side of card `id` facing up; focus stays synchronous so iOS shows the keyboard.
   * `tap` is where a finger opened it. */
  beginEdit(id: string, name = "Edit Card", tap?: Point) {
    // first: what the other has only just made is theirs before this board has it
    if (this.state.taken.has(id)) return this.refuse(id);
    if (!R.card(this.model.board, id)) return;
    this.endEditing();
    // the edit's end takes a blank card away, this one too, and lets in what waited for it
    const c = R.card(this.model.board, id);
    if (!c) return this.state.turned === id ? this.turn(null) : undefined;
    this.model.begin();
    this.back.begin(id);
    const back = this.state.turned === id;
    // written on, what Find turned over is its person's, and one it turned back would end the typing if turned again
    this.beforeFind = undefined;
    if (back && this.peeked()) this.peek!.wrote = true;
    this.state.editing = { id, back, name };
    // from where another's card above has it now: `stay` goes by what has changed since it last looked, and looks first
    // when others' edits change, which may be their making that card
    this.pushed = { id, by: this.pushedBy(id) };
    this.layouts = [R.layout(this.model.board)];
    this.flight.note("transition", "edit", { id, back });
    this.view.render();
    this.view.editorOf(id, back)!.open(back ? (c.notes ?? "") : c.text, { input: (stepped) => this.edited(stepped), done: () => this.leaveEditing() });
    // after the editor, so that what others are sent has its caret
    this.hold([id]);
    this.tapped = tap ? this.view.editorOf(id, back)!.offsetAt(tap) : null;
    this.scrolled = null;
    // fingers need the text larger to edit it; a pointer edits at any zoom, as on the Mac
    const zoom = this.touching ? editZoom(c.w, this.view.area(), this.ui.textSize()) : 0;
    if (this.view.cam.zoom < zoom) {
      const about = this.view.toScreen({ x: c.x + c.w / 2, y: c.y });
      // about its top, a line far down a tall card would go as far from the finger
      if (tap && this.tooTall(c, zoom)) about.y = tap.y;
      this.back.within(() => this.view.zoomAround(about, zoom, true));
    }
    this.ui.update();
    this.revealEditing();
  }

  /** Edits the one card selected, as a letter typed on it asks; not during a drag. */
  writeOn() {
    if (this.chosen !== "card" || this.input.drag) return;
    const id = this.lost ?? this.selectedCards()[0]!.id;
    this.losing = null;
    this.ui.closeMenu();
    // refused while someone else has it
    this.beginEdit(id);
  }

  /** Lanes only grow as one types; typing `stepped` back or on puts everything where it stood then. */
  edited(stepped = false) {
    const e = this.state.editing;
    if (!e) return;
    const f = this.view.editorOf(e.id, e.back)!, text = f.text(), depth = f.depth();
    this.tapped = null;
    this.scrolled = null;
    this.model.update((b) => {
      if (e.back) return R.setNotes(b, e.id, text);
      R.setText(b, e.id, text);
      this.stack(b, stepped ? this.layouts[depth] ?? this.began : null);
      this.layouts[depth] = R.layout(b);
    });
    this.revealEditing();
  }

  /** A merge moved the card being edited from `was`: the camera goes with it, so that the card stays where it is on screen,
   * and the others spring from where they show. Not while a finger or a wheel, or the coast after, moves the camera.
   * Out of view, it moves nothing one sees: only a camera on its way to the card goes on to where the card is now.
   * Typing is then taken back to where they left all. */
  follow(was: Card, began: R.Layout) {
    this.layouts = [];
    this.began = began;
    this.stay(was);
  }

  /** How far below its place card `id` is drawn, for what another is writing, making or moving above it. */
  private pushedBy(id: string) {
    const c = R.card(this.model.board, id), at = c && R.card(this.drawn(), id);
    return at ? at.y - c!.y : 0;
  }

  /** Others' live edits changed what is drawn, or a merge moved the card being edited from `was`: it stays where it is on
   * screen, as `follow` says, also as a card another is writing in above it grows and shrinks. */
  stay(from?: Card) {
    this.back.within(() => this.stayOn(from));
  }

  private stayOn(from?: Card) {
    const id = from?.id ?? this.state.editing?.id ?? "", c = R.card(this.model.board, id);
    const now = { id, by: this.pushedBy(id) }, before = this.pushed.id === id ? this.pushed.by : now.by;
    this.pushed = now;
    if (!c) return;
    const was = { ...(from ?? c), y: (from ?? c).y + before }, by = { x: c.x - was.x, y: c.y + now.by - was.y };
    const { view, input } = this, { cam, camera } = view, { axes } = camera;
    if (!by.x && !by.y || input.drag || input.pinchBase || view.wheeling() || axes?.x?.coast || axes?.y?.coast) return;
    const along = (c: Cam) => inside({ ...c, x: c.x - by.x * c.zoom, y: c.y - by.y * c.zoom }, view.limits(c.zoom));
    const seen = (at: Cam) => R.intersects(view.rectOf(was), seenFrom(at, view.area())), end = camera.goal();
    if (!seen(cam)) {
      if (!axes || !seen(end)) return;
      view.setCamera(along(end), true);
      return this.revealEditing();
    }
    const to = along(cam), goal = axes && along(end), x = (cam.x - to.x) / cam.zoom, y = (cam.y - to.y) / cam.zoom;
    view.openAt(to);
    if (goal) view.setCamera(goal, true);
    this.flight.note("decision", "follow", { id, by: [by.x, by.y], went: [x, y] });
    for (const e of view.els.values()) {
      e.mx?.jump(e.mx.get() + x);
      e.my?.jump(e.my.get() + y);
      Object.assign(e, { key: "", to: { ...e.to, x: NaN, y: NaN } });
    }
    // short of it at the board's edge
    if (Math.hypot(x - by.x, y - by.y) > 0.01) this.revealEditing();
  }

  /** Ends the card edit or lane rename in progress, if any. */
  endEditing() {
    const s = this.state, ending = s.renaming || s.editing ? { renaming: s.renaming, editing: s.editing } : null;
    if (ending) this.ending = ending;
    s.blocked = false;
    if (s.refused) {
      s.refused = null;
      this.view.invalidate();
    }
    if (s.renaming) {
      const id = s.renaming;
      s.renaming = null;
      this.flight.note("transition", "rename end", { id });
      const f = this.view.titleOf(id);
      const title = f?.text().trim() || "Lane";
      f?.close();
      this.model.update((b) => R.setLaneTitle(b, id, title));
      this.model.end(this.isNew(id) ? "New Lane" : "Rename Lane");
    }
    const e = s.editing;
    if (e) {
      s.editing = null;
      this.flight.note("transition", "edit end", { id: e.id, back: e.back });
      this.view.editorOf(e.id, e.back)?.close();
      const start = this.model.start!;
      this.model.update((b) => {
        R.finishEdit(b, e.id);
        // a front that ends as it began has moved nothing
        if (R.card(b, e.id)?.text === R.card(start, e.id)?.text) this.stack(b, R.layout(start));
      });
      this.model.end(e.name);
    }
    if (ending) {
      this.ending = null;
      this.back.soon();
    }
    this.ui.update();
  }

  /** Ends the edit or rename by the bars or as the keyboard goes. A finger's card is then deselected: left selected, it
   * would move under the next swipe on it (#610). A mouse's stays selected for the keys, as after Esc. */
  leaveEditing() {
    const card = this.state.editing;
    this.endEditing();
    if (card && this.touching) this.select([]);
  }

  /** The page is hidden: the edit or rename in progress ends as its field's `done` ends it, and with none nothing is
   * touched, so that keys stay `blocked` or `refused`. */
  hidden() {
    // cut short before, as Firefox aborts the script that runs as a tab closes: once more
    if (this.ending && this.model.inGesture) Object.assign(this.state, this.ending);
    this.ending = null;
    if (this.state.renaming) this.named();
    else if (this.state.editing) this.leaveEditing();
  }

  /** Turn while editing: turns the card and goes on editing the other side, in the same undo step. */
  switchSide() {
    const e = this.state.editing;
    if (!e) return;
    const old = this.view.editorOf(e.id, e.back)!;
    old.detach();
    this.state.editing = null;
    this.back.within(() => this.turn(e.back ? null : e.id));
    this.beginEdit(e.id, e.name);
    old.close();
  }

  beginRename(id: string) {
    if (this.state.taken.has(id)) return this.refuse(id);
    if (!R.lane(this.model.board, id)) return;
    this.endEditing();
    // the edit's end lets in what waited for it, this lane's deletion too
    const l = R.lane(this.model.board, id);
    if (!l) return;
    this.model.begin();
    this.hold([id]);
    this.back.begin(id, true);
    this.state.renaming = id;
    this.flight.note("transition", "rename", { id });
    this.view.render();
    const f = this.view.titleOf(id)!;
    // empty, as a new card, so that what is typed is all of the name
    f.open(this.isNew(id) ? "" : l.title, {
      input: () => this.model.update((b) => R.setLaneTitle(b, id, f.text())),
      done: () => this.named(),
      enter: () => this.named(),
    });
    this.ui.update();
    this.revealEditing();
  }

  /** Ends a lane's rename by Return or a blur, as iOS's ✓. Left selected on a phone, the lane has the bin where + was, and
   * a tap for its first card deleted it (#624). */
  private named() {
    this.endEditing();
    if (this.ui.phone()) this.select([]);
  }

  /** Whether what shows is too short for card `c` at `zoom`. */
  private tooTall(c: Card, zoom: number) {
    const a = this.view.area();
    return this.view.rectOf(c).h * zoom + 32 > a.bottom - a.top;
  }

  /** Shows the card being edited, or of one taller than what shows, the caret's line; or the header of a lane being
   * named: a new one, or an old one a finger opened, which a phone's keyboard would cover (#580). */
  revealEditing() {
    this.back.within(() => this.showEditing());
  }

  private showEditing() {
    const n = this.state.renaming, l = n && R.lane(this.model.board, n);
    if (l && this.isNew(l.id)) return void this.view.reveal({ ...R.laneRect(l), h: R.LANE_HEADER });
    // up and down alone: the finger was on the header, and a wide one's left edge could put the caret off the screen
    if (l && this.touching) return void this.view.reveal({ x: this.view.toWorld(this.view.centre()).x, y: l.y, w: 0, h: R.LANE_HEADER });
    const e = this.state.editing;
    const c = e && R.card(this.drawn(), e.id);
    if (!c) return;
    // too tall at the zoom the camera is going to; the caret is drawn at the zoom it is at
    const r = this.view.rectOf(c), a = this.view.area(), { zoom } = this.view.cam;
    const tall = this.tooTall(c, this.view.camera.goal().zoom);
    const field = this.view.editorOf(e.id, e.back);
    if (this.tapped !== null && field) {
      const moved = field.caret() !== field.text().length;
      if (tall && !moved) field.moveTo(this.tapped);
      if (tall || moved) this.tapped = null;
    }
    const at = tall ? field?.caret() : null;
    if (tall && this.scrolled !== null && at === this.scrolled) return;
    this.scrolled = null;
    const caret = at == null ? null : this.view.caretRect(e.id, e.back, at);
    const top = caret && this.view.topOf(e.id);
    this.back.wrote(caret && top != null ? { y: (caret.y - top) / zoom, h: caret.h / zoom } : null);
    const why = !tall ? "fits" : !caret ? "no caret" : top == null ? "no top" : "too tall";
    const path = why === "too tall" ? "caret" : "card";
    // once per decision and board, not per key: the geometry is measured only when noted
    const decided = `${path} ${why} ${e.id} ${e.back} ${a.top} ${a.bottom}`;
    if (decided !== this.revealed) {
      this.revealed = decided;
      this.flight.note("decision", "reveal", { path, why, ...this.geometry() });
    }
    if (!caret || top == null) return this.view.reveal(r, "bottom");
    this.view.reveal({ x: r.x, y: r.y + (caret.y - top) / zoom, w: r.w, h: caret.h / zoom });
  }

  /** The card being edited, if too tall to show whole. */
  private tallEdited() {
    const e = this.state.editing, c = e && R.card(this.drawn(), e.id);
    return c && this.tooTall(c, this.view.cam.zoom) ? c : null;
  }

  /** Whether a finger on the text being written scrolls it. */
  textScrolls() {
    return !!this.tallEdited();
  }

  /** A finger moved the text being written by `dy`: no further than its first and last line. The caret stays in its place,
   * and out of sight until it moves or something is typed. */
  scrollText(dy: number) {
    const c = this.tallEdited(), e = this.state.editing, { cam } = this.view;
    if (!c || !e) return;
    this.tapped = null;
    this.scrolled = this.view.editorOf(e.id, e.back)?.caret() ?? null;
    const r = this.view.rectOf(c), a = this.view.area(), first = a.top + 16 - r.y * cam.zoom, last = a.bottom - 16 - (r.y + r.h) * cam.zoom;
    const y = Math.min(Math.max(first, cam.y), Math.max(Math.min(last, cam.y), cam.y + dy));
    this.back.within(() => this.view.setCamera({ ...cam, y }));
  }

  /** That finger lifted: the board rests where it is. */
  scrolledText() {
    this.back.within(() => this.view.openAt(this.view.cam));
  }

  /** What shows the board, where the camera is, and the card being edited on screen: its side, rect, caret and top;
   * or that it could not be read, as measuring must never break the app it measures. */
  geometry(): { [k: string]: Value } {
    try {
      const a = this.view.area(), { x, y, zoom } = this.view.cam, e = this.state.editing;
      const c = e && R.card(this.model.board, e.id);
      let editing: Value = null;
      if (e && c) {
        const r = this.view.rectOf(c), s = this.view.toScreen(r), at = this.view.editorOf(e.id, e.back)?.caret();
        const caret = at == null ? null : this.view.caretRect(e.id, e.back, at);
        const top = this.view.topOf(e.id);
        editing = { id: e.id, back: e.back, card: box({ ...s, w: r.w * zoom, h: r.h * zoom }), caret: box(caret && { ...caret, w: 0 }), top: top == null ? null : Math.round(top * 10) / 10 };
      }
      return { area: [a.top, a.bottom], cam: [x, y, zoom].map((n) => Math.round(n * 100) / 100), editing };
    } catch {
      return { unreadable: true };
    }
  }

  colour(n: number) {
    this.model.perform("Colour", (b) => R.setColor(b, this.state.selection, n));
  }

  removeSelection() {
    const ids = new Set(this.state.selection);
    if (this.state.turned && ids.has(this.state.turned)) {
      this.flight.note("transition", "turn", { from: this.state.turned, to: null });
      this.state.turned = null;
    }
    this.model.perform("Delete", (b) => {
      R.remove(b, ids);
      // within a gesture no step ends here
      if (this.model.inGesture) this.stack(b);
    });
    this.select([]);
  }

  /** The selected cards as a clip, null when none is a card. */
  copySelection(): Clip | null {
    const c = R.clip(this.model.board, this.library?.id ?? "", this.state.selection, this.heightOf);
    if (!c) return null;
    this.cut = null;
    this.flight.note("transition", "copy", { ids: c.cards.length });
    return c;
  }

  /** Copies the selected cards and removes them, lanes staying. */
  cutSelection(): Clip | null {
    this.endEditing();
    if (this.model.inGesture) return null;
    const c = this.copySelection();
    if (!c) return null;
    const ids = new Set(c.cards.map((k) => k.id));
    if (this.state.turned && ids.has(this.state.turned)) this.turn(null);
    this.model.perform("Cut", (b) => R.remove(b, ids));
    this.cut = { clip: c, clicks: new Map() };
    this.select([]);
    this.flight.note("transition", "cut", { ids: ids.size });
    return c;
  }

  /** A click at world point `w`, on card or lane `id` if any, as cards cut before it need it; null with none cut. */
  clickAt(w: Point, id?: string) {
    return this.cut && R.clicked(this.view.shown(), w, id, this.shown()[1]);
  }

  /** Notes the click `k`, for the cards cut. */
  clicked(k: R.Click | null) {
    if (k) this.cut?.clicks.set(this.library?.id ?? "", k);
  }

  /** The last click on this board since `clip` was cut. */
  private clickSince(clip: Clip) {
    const { cut } = this, ids = (c: Clip) => c.cards.map((k) => k.id).join();
    return cut && cut.clip.board === clip.board && ids(cut.clip) === ids(clip) ? cut.clicks.get(this.library?.id ?? "") : undefined;
  }

  /** Puts `clip`, if cut, where one clicked since; else near `centre`, by default the middle of the view, or by where it
   * stood. Selects the copies. */
  paste(clip: Clip, centre: Point = this.view.toWorld(this.view.centre())) {
    this.endEditing();
    if (this.model.inGesture) return;
    this.turn(null);
    this.place("Paste", clip, centre, this.clickSince(clip));
  }

  /** One card of `text`, copied in another program, where a card pasted from another board goes: in the clear space
   * nearest `centre`, in no lane. */
  pasteText(text: string, centre?: Point) {
    const k = { id: "", x: 0, y: 0, w: R.CARD_W, h: this.view.frontHeight(text, R.CARD_W), text, color: 1 };
    this.paste({ v: 1, board: `${this.library?.id ?? ""} `, cards: [k] }, centre);
  }

  /** Copies of the selected cards where a paste on their board puts them, without the clipboard; their ids. They
   * stay selected, so that the bar stays under the finger for another tap. */
  duplicateSelection(): string[] {
    this.endEditing();
    if (this.model.inGesture) return [];
    const clip = R.clip(this.model.board, this.library?.id ?? "", this.state.selection, this.heightOf);
    if (!clip) return [];
    this.turn(null);
    const ids = this.place("Duplicate", clip, this.view.toWorld(this.view.centre()));
    if (this.touching) this.copies = this.state.selection;
    return ids;
  }

  /** Puts `clip` on the board as one undo step named `name`, then selects and reveals the copies. A loose copy keeps
   * clear of what others have not finished too, where it is drawn, and stays there whatever becomes of that. */
  private place(name: string, clip: Clip, centre: Point, click?: R.Click): string[] {
    let ids: string[] = [];
    const also = R.rects(...this.shown());
    this.model.perform(name, (b) => {
      ids = R.paste(b, clip, { board: this.library?.id ?? "", centre, click }, this.heightOf, also);
    });
    if (!ids.length) return ids;
    this.flight.note("transition", name.toLowerCase(), { ids: ids.length });
    this.select(ids);
    const rs = ids.map((id) => R.card(this.model.board, id)).filter((c) => c).map((c) => this.view.rectOf(c!));
    const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
    this.view.reveal({ x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y }, "top", 48);
    return ids;
  }

  /** The view follows cards, or a lane, a drop sent out of sight: let go at `was`, they rest with more of them hidden than there,
   * by a grid step or more, as at the end of a lane's stack, which may be far above the screen. It glides the least
   * that shows them whole, and only up and down, or across, where more was hidden; what fills the screen that way shows
   * all it can. Cards that rest where they were let go, or as much in sight as there, move nothing: a drop that moves
   * the board for no reason is worse. A lane too big to fit shows its top left, with its title. What was let go
   * `overDrawer`, which hides it, comes out beside it. */
  followDrop(was: readonly (Point & { id: string })[], overDrawer = false) {
    const rest: Rect[] = [], held: Rect[] = [];
    let lane = false;
    for (const w of was) {
      const l = R.lane(this.view.shown(), w.id), c = this.placed(w.id), r = l ? R.laneRect(l) : c && this.view.rectOf(c);
      lane ||= !!l;
      if (r) rest.push(r), held.push({ ...r, x: w.x, y: w.y });
    }
    if (!rest.length) return;
    const cam = this.view.camera.goal(), a = this.view.area(), z = cam.zoom, r = extent(rest), h = extent(held);
    const along = (lo: number, size: number, heldLo: number, heldSize: number, from: number, to: number, follow = false) => {
      const cut = (lo: number, size: number) => Math.max(0, from - lo) + Math.max(0, lo + size - to);
      const stays = !follow && ((lo <= from && lo + size >= to) || cut(lo, size) < cut(heldLo, heldSize) + R.GRID);
      // 17: within the 16 a reveal keeps from each edge
      return stays ? [from + 17 / z, to - from - 34 / z] as const : [lo, size] as const;
    };
    const [x, w] = along(r.x, r.w, h.x, h.w, (a.left - cam.x) / z, (a.right - cam.x) / z, overDrawer);
    const [y, t] = along(r.y, r.h, h.y, h.h, (a.top - cam.y) / z, (a.bottom - cam.y) / z);
    if (!revealing(cam, { x, y, w, h: t }, a, "top", 0)) return;
    // a lane is gone to whole: the least pan may leave its title out
    const pan = this.view.reveal(lane ? r : { x, y, w, h: t });
    if (pan) this.flight.note("decision", "reveal", { path: "drop", pan: [Math.round(pan.x), Math.round(pan.y)] });
  }

  /** The card side or lane's title being typed in. */
  private get field() {
    const { editing: e, renaming } = this.state;
    return e ? this.view.editorOf(e.id, e.back) : renaming ? this.view.titleOf(renaming) : null;
  }

  /** Whether there is something to take back or bring back: in an open card, its typing alone. */
  can(way: Way) {
    const m = this.model;
    return !!this.field?.can(way) || !this.state.editing && (way === "undo" ? m.canUndo || m.inGesture || !!this.space?.writing : m.canRedo);
  }

  /** Has the field take back or bring back its typing first; → whether that is all: with none left, an open card stays
   * as it is, and a lane's rename ends (not on the Mac). */
  private typingStep(way: Way) {
    const f = this.field, can = !!f?.can(way);
    if (can) f!.step(way);
    return can || !!this.state.editing;
  }

  /** After typing, ends a rename first; when that recorded nothing, the undo is spent on it, not on an earlier step. */
  undo() {
    if (this.typingStep("undo") || this.space?.later?.("undo")) return;
    const top = this.model.undos.at(-1);
    // a refused edit has nothing to undo
    const editing = !this.state.refused && this.typing;
    this.leaveEditing();
    if (editing && this.model.undos.at(-1) === top) return;
    const was = this.model.board;
    this.model.undo();
    this.showChange(was);
  }

  redo() {
    if (this.typingStep("redo") || this.space?.later?.("redo")) return;
    this.endEditing();
    const was = this.model.board;
    this.model.redo();
    this.showChange(was);
  }

  /** After an undo or redo of the board `was`: stays still if any of what changed shows, else pans the least to it all,
   * or, where that doesn't fit, to the one nearest the middle. */
  private showChange(was: Board) {
    const now = this.model.board;
    if (now === was) return;
    // what came, went or reads otherwise says more than what moved, and of that what moved farthest, not what it pushed
    const edited: Rect[] = [], moved: { r: Rect; by: number }[] = [], lanes: Rect[] = [];
    const cards = new Map(was.cards.map((c) => [c.id, c]));
    for (const c of now.cards) {
      const o = cards.get(c.id);
      cards.delete(c.id);
      if (!o || o.text !== c.text || o.notes !== c.notes || o.color !== c.color) edited.push(this.view.rectOf(c));
      else if (o.x !== c.x || o.y !== c.y) moved.push({ r: this.view.rectOf(c), by: Math.hypot(c.x - o.x, c.y - o.y) });
    }
    for (const c of cards.values()) edited.push(this.view.rectOf(c));
    const old = new Map(was.lanes.map((l) => [l.id, l]));
    for (const l of now.lanes) {
      const o = old.get(l.id);
      old.delete(l.id);
      if (!o) edited.push(R.laneRect(l));
      else if (o.title !== l.title) edited.push({ ...R.laneRect(l), h: R.LANE_HEADER });
      else if (o.x !== l.x || o.y !== l.y || o.w !== l.w || o.h !== l.h) lanes.push(R.laneRect(l));
    }
    edited.push(...[...old.values()].map(R.laneRect));
    const far = Math.max(...moved.map((m) => m.by)) - R.GRID;
    const changed = edited.length ? edited : moved.length ? moved.filter((m) => m.by >= far).map((m) => m.r) : lanes;
    if (!changed.length) return;
    const a = this.view.area(), cam = this.view.camera.goal(), v = seenFrom(cam, a);
    // by half, of the thing or of the screen
    const along = (lo: number, size: number, from: number, to: number) => Math.min(lo + size, from + to) - Math.max(lo, from) >= Math.min(size, to) / 2;
    if (changed.some((r) => along(r.x, r.w, v.x, v.w) && along(r.y, r.h, v.y, v.h))) return;
    const all = extent(changed), off = (r: Rect) => Math.hypot(r.x + r.w / 2 - v.x - v.w / 2, r.y + r.h / 2 - v.y - v.h / 2);
    const fits = all.w <= v.w - 32 / cam.zoom && all.h <= v.h - 32 / cam.zoom;
    const pan = this.view.reveal(fits ? all : changed.reduce((n, r) => off(r) < off(n) ? r : n));
    if (pan) this.flight.note("decision", "reveal", { path: "undo", pan: [Math.round(pan.x), Math.round(pan.y)] });
  }

  /**
   * Shows search match `m`, turning a card over for a match on its back. A new hit leaves nothing selected: the bar and
   * ⌫ would act on a card the hit's ring is not on. `again` shows the hit once more, as the keyboard moves the board, but
   * not as one writes, when what is written is to be in sight, or while the board is to go back after that.
   */
  reveal(m: Match, again = false) {
    const s = this.state;
    if (!again && s.selection.size) this.select([]);
    const b = this.model.board;
    s.found = m.id;
    s.hit = m;
    if (again && (s.editing || s.renaming || this.back.due)) return;
    const c = this.placed(m.id);
    // the hit's own pan is the only one, counted from what one was looking at
    const before = this.beforeFind === undefined ? s.turned : this.beforeFind;
    this.turn(m.side === "back" ? m.id : null, false);
    this.beforeFind = before;
    const l = !c && R.lane(b, m.id);
    if (c && !this.revealLine(c, m)) this.view.centreOn(this.view.rectOf(c));
    if (l) {
      // of a lane too big to show whole, the top left, where its name is: 48 in, as Find's bar is measured up to 25 too
      // high while it comes in
      const a = this.view.area(), { zoom } = this.view.cam;
      const part = (size: number, room: number, spare: number) => size * zoom + spare > room ? (room - 96) / zoom : size;
      this.view.centreOn({ ...R.laneRect(l), w: part(l.w, a.right - a.left, 0), h: part(l.h, a.bottom - a.top, 32) });
    }
    this.view.invalidate();
  }

  /** Glides to card `id`, in the middle of what shows, or its top if there is no room for all of it; in to 100 % from too
   * far out to read it. */
  goTo(id: string) {
    const { view } = this, c = this.placed(id);
    if (!c) return;
    const { x, y, zoom } = view.camera.goal(), z = zoom < LEGIBLE ? 1 : zoom, r = view.rectOf(c, z), a = view.area(), m = view.centre();
    const to = { zoom: z, x: m.x - (r.x + r.w / 2) * z, y: r.h * z + 32 > a.bottom - a.top ? a.top + 16 - r.y * z : m.y - (r.y + r.h / 2) * z }, by = z / zoom;
    this.flight.note("decision", "reveal", { path: "new", pan: [Math.round(to.x - x), Math.round(to.y - y)], zoom: Math.round(z * 100) / 100 });
    if (z === zoom) view.setCamera(to, true);
    // about the one point that stands still
    else view.zoomAround({ x: (to.x - by * x) / (1 - by), y: (to.y - by * y) / (1 - by) }, z, true);
  }

  /** Shows no match, and turns back what Find turned. */
  unfind() {
    this.state.found = null;
    this.state.query = "";
    if (this.beforeFind !== undefined) this.turn(this.beforeFind, false);
    this.view.invalidate();
  }

  /** Find closed: what it turned turns back, its front in sight if its back was. `select` selects the hit on show, for
   * the next key to act on. */
  endFind(select = false) {
    if (select && this.state.found) this.select([this.state.found]);
    const { turned } = this.state, c = turned && this.placed(turned);
    const seen = c && R.intersects(this.view.rectOf(c), seenFrom(this.view.camera.goal(), this.view.area()));
    this.unfind();
    if (seen && this.state.turned !== turned) this.view.reveal(this.view.rectOf(c));
    this.beforeFind = undefined;
  }

  /** Pans the least needed to show the line match `m` starts in, of a card `c` too tall to show whole; false if it is not. */
  private revealLine(c: Card, m: Match) {
    const r = this.view.rectOf(c), a = this.view.area(), goal = this.view.camera.goal(), to = goal.zoom;
    if (r.h * to + 32 <= a.bottom - a.top) return false;
    // a coast stops, or it carries the hit off again; a spring still goes where it was going
    this.view.setCamera(goal, true);
    const back = m.side === "back", { zoom } = this.view.cam, at = R.places(m.q ?? "", (back ? c.notes : c.text) ?? "")[m.nth ?? 0]?.[0] ?? 0;
    const line = this.view.caretRect(c.id, back, at, true), top = this.view.topOf(c.id);
    if (!line || top == null) return false;
    // of a card too wide as well, from the match on
    const x = r.w * to + 32 > a.right - a.left ? this.view.toWorld(line).x : r.x;
    this.view.reveal({ x, y: r.y + (line.y - top) / zoom, w: r.x + r.w - x, h: line.h / zoom }, "top", 48);
    return true;
  }
}
