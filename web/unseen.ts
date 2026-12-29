// Shows what the other added or changed since: a mark on each such card of the open board, how many are out of view, and in the list,
// or by a dot on the button that leads to it, on which boards the rest are.
import { AWAY_MS, cardOf, inView, LEGIBLE, lookOf, markOf, REST_MS, tagInView, tagOf, Visit } from "./visit.ts";
import { DOUBLE_MS } from "./mouse.ts";
import type { Mark } from "./visit.ts";
import type { App } from "./app.ts";
import type { Told } from "./follow.ts";
import type { Library } from "./library.ts";
import type { Look, Store } from "./sync/store.ts";
import type { Cam, Rect } from "./types.ts";
import type { Area } from "./view.ts";

/** What the list says of each board with something new, by board; a changed card that is `held` doesn't count yet. */
function rows(store: Store, held: (id: string) => boolean): Map<string, string> {
  const cards = new Map<string, number>(), says = new Map<string, string>();
  const { unseen, changed, records } = store.state;
  for (const id of [...Object.keys(unseen).filter((id) => store.isNew(id)), ...Object.keys(changed).filter((id) => store.changedSides(id).length && !held(id))]) {
    const { kind, board } = records[id]!.current;
    if (kind === "board") says.set(id, "New");
    else cards.set(board!, (cards.get(board!) ?? 0) + 1);
  }
  for (const [board, n] of cards) says.set(board, `${n} new`);
  return says;
}

/** Side `side` of card `id` with the text it has. */
const sideOf = (store: Store, id: string, side: Look["side"]) => markOf({ id, side, text: String(store.state.records[id]?.current[side] ?? "") });

/** What there is to see on `board`. */
function marks(store: Store, board: string): Mark[] {
  const { changed, records } = store.state, on = Object.keys(changed).filter((id) => records[id]?.current.board === board);
  return [...store.newCards(board), ...on.flatMap((id) => store.changedSides(id).map((side) => sideOf(store, id, side)))];
}

export class Unseen {
  private readonly app: App;
  private readonly lib: Library;
  /** Tells the tab with the boards what was seen in this one. */
  private readonly tell: (told: Told) => void;
  private readonly visit = new Visit();
  /** When the open board's space had last synced as the visit began. */
  private cycle = -Infinity;
  private movedAt = -Infinity;
  /** Where the button last had the view glide, and when. */
  private stop: Cam | null = null;
  private ledAt = -Infinity;
  /** When the window last lost the focus. */
  private leftAt = Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private at = Infinity;
  /** What was seen here without the boards: the tab that had them may be gone without having saved it. */
  private readonly saw = { seen: new Set<string>(), looked: new Map<Mark, Look>() };

  /** What was selected when last told. */
  private selection: ReadonlySet<string> = new Set();
  /** The cards marked that were out of view as they were selected. */
  private outside: ReadonlySet<string> = new Set();

  constructor(app: App, lib: Library, tell: (told: Told) => void) {
    this.app = app;
    this.lib = lib;
    this.tell = tell;
  }

  /** The open board is another, or none, or the app comes or goes. */
  begin() {
    const { id, group } = this.lib;
    this.starts();
    if (id) {
      this.cycle = group!.engine.lastCycle;
      this.seen([id]);
    }
    this.refresh();
  }

  private starts() {
    this.visit.begin();
    this.selection = this.app.state.selection;
    this.outside = new Set();
  }

  leaves() {
    this.leftAt = performance.now();
    this.visit.untap();
  }

  /** One presses `on`, a key there or the wheel: but on the button it is something else than leading on. */
  does(on: EventTarget | null) {
    if (!(on instanceof Element && on.closest("#to-new"))) this.visit.untap();
  }

  /** The window has the focus again. Another visit begins after a while without it, but not `begin`'s wait for a sync:
   * the board was in view and kept up, so what comes from now on is watched. */
  back() {
    const away = performance.now() - this.leftAt;
    this.leftAt = Infinity;
    if (away < AWAY_MS) return this.soon();
    this.starts();
    this.refresh(true);
  }

  /** This tab has the boards now. */
  owned() {
    const { seen, looked } = this.saw;
    for (const g of this.lib.spaces.spaces) {
      g.store.seen(seen);
      g.store.looked(looked.values());
    }
    for (const s of [seen, looked]) s.clear();
    if (this.lib.group) this.cycle = this.lib.group.engine.lastCycle;
    this.refresh();
  }

  /** The records changed, or what was seen of them. */
  refresh(unwatched = this.catching || !this.front) {
    const { id, group } = this.lib;
    if (id) this.visit.now(marks(group!.store, id), unwatched, (look) => sideOf(group!.store, look.id, look.side) !== markOf(look));
    this.draw();
    if (this.visit.left) this.soon();
  }

  private get front() {
    return !document.hidden && document.hasFocus();
  }

  /** Whether what comes now happened before the visit. */
  private get catching() {
    const { group, owns } = this.lib;
    if (!group?.space) return false;
    return owns ? group.engine.lastCycle === this.cycle : group.engine.status.state !== "synced";
  }

  /** The board moves: each frame, so no more than noted. */
  moved() {
    if (!this.waits) return;
    this.movedAt = performance.now();
    this.visit.moved();
    this.soon();
  }

  /** Whether there is something to look for. */
  private get waits() {
    return this.visit.left > 0 || this.outside.size > 0;
  }

  /** A card was turned: the back of `id`, or a front. That of a selected one is selected with it. */
  turned(id: string | null) {
    this.moved();
    if (id) this.select([id]);
    this.draw();
  }

  /** What others hold is another. What they let go of is looked at from then on. */
  taken() {
    this.visit.moved((m) => this.held(m));
    this.draw();
    this.soon();
  }

  /** Looks at what is in view in `ms`, unless it does before. */
  soon(ms = REST_MS) {
    const at = performance.now() + ms;
    if (!this.waits || at >= this.at) return;
    clearTimeout(this.timer);
    this.at = at;
    this.timer = setTimeout(() => this.look(), ms);
  }

  end() {
    clearTimeout(this.timer);
  }

  private look() {
    this.at = Infinity;
    const { view } = this.app, t = performance.now(), rests = REST_MS - (t - this.movedAt);
    if (view.camera.moving || view.wheeling()) return this.soon();
    if (rests > 0) return this.soon(rests);
    const { front } = this;
    // one selected out of view may have come into it
    if (front) this.select(this.outside);
    const over = this.over();
    this.seen(this.visit.look(t, (m) => front && this.seeable(m) && this.inSight(m, over)));
    this.draw();
    if (this.visit.tapped(t) && front && this.stays) this.next();
    const due = this.visit.due();
    if (due !== null) this.soon(Math.max(0, due - t));
  }

  /** Whether the other holds the card of `mark`, and may be writing on it still: it is not seen until they let go, or a new
   * one would be changed by their next words. */
  private held(mark: Mark) {
    return this.app.state.taken.has(cardOf(mark));
  }

  /** Whether `mark` is neither shown nor counted for now: a new card is, held or not. */
  private hushed(mark: Mark) {
    return !!lookOf(mark) && this.held(mark);
  }

  /** Whether what `mark` is of is what its card shows: that side, with that text. */
  private faces(mark: Mark) {
    const id = cardOf(mark), side = this.app.state.turned === id ? "notes" : "text";
    return !lookOf(mark) || mark === markOf({ id, side, text: this.app.placed(id)?.[side] ?? "" });
  }

  /** Whether what `mark` is of can be seen once its card is in view. */
  private seeable(mark: Mark) {
    return !this.held(mark) && this.faces(mark);
  }

  /** Whether the card of `mark` is in view with its tag, which the button at `over` may cover. */
  private inSight(mark: Mark, over: Area | null) {
    return this.shows(cardOf(mark)) && this.tagShows(cardOf(mark), over);
  }

  /** The cards to lead to: with something not yet seen, on whichever side, and out of view, but for what the button led on
   * from and still can't be seen there. */
  private away(over = this.over()) {
    return [...new Set(this.visit.away((m) => this.hushed(m) || (this.visit.passed(m) && !this.seeable(m)) || this.inSight(m, over)).map(cardOf))];
  }

  /** Where the button lies over the board; null where it would show for nothing but a tag it covers itself. */
  private over(): Area | null {
    return this.away(null).length ? this.app.ui.toNew : null;
  }

  /** Whether card `id` is in view once the camera gets where it is going, too far out to read or not if `far`. */
  private shows(id: string, far = false) {
    const { view } = this.app, r = this.onScreen(id);
    return !!r && inView(r, view.area(), far ? LEGIBLE : view.camera.goal().zoom);
  }

  /** Whether the tag of card `id` is in view then, clear of the button at `over`. */
  private tagShows(id: string, over: Area | null) {
    const r = this.onScreen(id);
    return !!r && tagInView(r, this.app.view.area(), over);
  }

  /** Where card `id` is on the screen once the camera gets where it is going. */
  private onScreen(id: string): Rect | null {
    const { view } = this.app, c = this.app.placed(id), { x, y, zoom } = view.camera.goal();
    if (!c) return null;
    const r = view.rectOf(c);
    return { x: r.x * zoom + x, y: r.y * zoom + y, w: r.w * zoom, h: r.h * zoom };
  }

  /** What was selected just now was seen. What comes to a card left selected may find no one there, and what another
   * takes from the selection leaves the rest as it was. */
  selected() {
    const { selection } = this.app.state, now = [...selection].filter((id) => !this.selection.has(id));
    this.selection = selection;
    if (this.select([...this.outside, ...now])) this.draw();
  }

  /** What of `ids` is selected, as nothing the other holds is, was seen, but for its other side and, until it comes into view, what ⌘A takes in out of
   * view; → whether any was. */
  private select(ids: Iterable<string>) {
    const { selection } = this.app.state, of = new Set(ids);
    const marks = [...this.visit.marked()].filter((m) => of.has(cardOf(m)) && selection.has(cardOf(m)) && this.faces(m));
    const shown = marks.filter((m) => this.shows(cardOf(m), true));
    this.outside = new Set(marks.filter((m) => !shown.includes(m)).map(cardOf));
    this.seen(this.visit.select(shown));
    return shown.length > 0;
  }

  /** Whether the board is where the button last led, or on its way there. */
  private get stays() {
    const { stop } = this, { x, y, zoom } = this.app.view.camera.goal();
    return !!stop && Math.abs(stop.x - x) < 1 && Math.abs(stop.y - y) < 1 && Math.abs(stop.zoom - zoom) < 0.01;
  }

  /** Whether the board looks still, its spring still going its last fraction of a point. */
  private get looksStill() {
    const { cam } = this.app.view.camera, { x, y, zoom } = this.app.view.camera.goal();
    return Math.hypot(cam.x - x, cam.y - y) < 1 && Math.abs(cam.zoom - zoom) < 0.001;
  }

  /** Leads to the next new card out of view, and what it leads on from was seen. A tap before one can have seen where the last
   * one led would leave a card behind to come back to: it waits until one can, or as the board glides, or as a double tap's
   * second, does nothing. */
  next() {
    const { app, visit } = this, { view } = app, { x, y, zoom } = view.camera.goal(), c = view.centre(), t = performance.now();
    if (this.stays && !visit.tap(t, this.looksStill && t - this.ledAt >= DOUBLE_MS)) {
      const due = visit.due();
      return this.soon(due === null ? REST_MS : Math.max(0, due - t));
    }
    if (this.front) {
      const over = this.over();
      this.seen(visit.pass(t, (m) => this.inSight(m, over)));
    }
    const id = visit.next(this.away(), { x: (c.x - x) / zoom, y: (c.y - y) / zoom }, (id) => {
      const card = app.placed(id), r = card && view.rectOf(card);
      return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null;
    });
    if (id) {
      app.goTo(id);
      this.stop = view.camera.goal();
      this.ledAt = t;
      this.moved();
    }
    this.draw();
  }

  /** Kept at once, as a phone may end the app. */
  private seen(marks: Mark[]) {
    const { group, owns } = this.lib, looked = marks.flatMap((m) => lookOf(m) ?? []);
    const seen = marks.filter((m) => !lookOf(m) && group!.store.state.unseen[m]);
    if (!seen.length && !looked.length) return;
    group!.store.seen(seen);
    group!.store.looked(looked);
    if (owns) return void group!.saver.flush();
    for (const id of seen) this.saw.seen.add(id);
    for (const look of looked) this.saw.looked.set(markOf(look), look);
    this.tell(seen.length ? { seen, looked } : { looked });
  }

  private draw() {
    const { app, lib, visit } = this, { fresh, turned } = app.state, by = Map.groupBy(visit.marked(), cardOf), tags = new Map<string, string>();
    for (const [id, marks] of by) {
      const shown = marks.filter((m) => !this.hushed(m));
      if (shown.length) tags.set(id, tagOf(shown, turned === id, (m) => visit.unread(m)));
    }
    if (tags.size !== fresh.size || [...tags].some(([id, says]) => fresh.get(id) !== says)) {
      app.state.fresh = tags;
      app.view.invalidate();
    }
    const away = () => (lib.id ? this.away().length : 0), n = away();
    app.ui.sayNew(n);
    // it may have come over a tag
    if (n) app.ui.sayNew(away());
    this.list();
  }

  /** Says it in the list, in place, and by the dot of what is on other boards. */
  list() {
    const { lib } = this, { taken } = this.app.state, says = new Map(lib.spaces.spaces.flatMap((g) => [...rows(g.store, (id) => taken.has(id))]));
    const dot = document.getElementById("elsewhere")!, there = [...says.keys()].some((id) => id !== lib.id) ? "New on another board" : "";
    if (dot.textContent !== there) dot.textContent = there;
    if (!lib.listShows) return;
    for (const row of document.querySelectorAll<HTMLElement>(".boards-list li[data-board]")) {
      const span = row.querySelector(".new-count")!, text = says.get(row.dataset.board!) ?? "";
      if (span.textContent !== text) span.textContent = text;
    }
  }
}
