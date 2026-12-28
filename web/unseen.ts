// Shows what the other added or changed since: a mark on each such card of the open board, how many are out of view, and in the list,
// or by a dot on the button that leads to it, on which boards the rest are.
import { AWAY_MS, cardOf, inView, LEGIBLE, lookOf, markOf, REST_MS, tagOf, Visit } from "./visit.ts";
import type { Mark } from "./visit.ts";
import type { App } from "./app.ts";
import type { Told } from "./follow.ts";
import type { Library } from "./library.ts";
import type { Look, Store } from "./sync/store.ts";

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

/** What there is to see on `board`. */
function marks(store: Store, board: string): Mark[] {
  const { changed, records } = store.state, on = Object.keys(changed).filter((id) => records[id]?.current.board === board);
  return [...store.newCards(board), ...on.flatMap((id) => store.changedSides(id).map((side) => markOf({ id, side, text: String(records[id]!.current[side] ?? "") })))];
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
  /** When the window last lost the focus. */
  private leftAt = Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private at = Infinity;
  /** What was seen here without the boards: the tab that had them may be gone without having saved it. */
  private readonly saw = { seen: new Set<string>(), looked: new Map<Mark, Look>() };

  constructor(app: App, lib: Library, tell: (told: Told) => void) {
    this.app = app;
    this.lib = lib;
    this.tell = tell;
  }

  /** The open board is another, or none, or the app comes or goes. */
  begin() {
    const { id, group } = this.lib;
    this.visit.begin();
    if (id) {
      this.cycle = group!.engine.lastCycle;
      this.seen([id]);
    }
    this.refresh();
  }

  leaves() {
    this.leftAt = performance.now();
  }

  /** The window has the focus again. Another visit begins after a while without it, but not `begin`'s wait for a sync:
   * the board was in view and kept up, so what comes from now on is watched. */
  back() {
    const away = performance.now() - this.leftAt;
    this.leftAt = Infinity;
    if (away < AWAY_MS) return this.soon();
    this.visit.begin();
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
    if (id) this.visit.now(marks(group!.store, id), unwatched);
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
    if (!this.visit.left) return;
    this.movedAt = performance.now();
    this.visit.moved();
    this.soon();
  }

  /** A card was turned over: its other side shows. */
  turned() {
    this.moved();
    this.draw();
  }

  /** What others hold is another. */
  taken() {
    this.draw();
    this.soon();
  }

  /** Looks at what is in view in `ms`, unless it does before. */
  soon(ms = REST_MS) {
    const at = performance.now() + ms;
    if (!this.visit.left || at >= this.at) return;
    clearTimeout(this.timer);
    this.at = at;
    this.timer = setTimeout(() => this.look(), ms);
  }

  end() {
    clearTimeout(this.timer);
  }

  private look() {
    this.at = Infinity;
    const { view } = this.app, t = performance.now();
    if (view.camera.moving || view.wheeling() || t - this.movedAt < REST_MS) return this.soon();
    const { front } = this;
    this.seen(this.visit.look(t, (m) => front && !this.held(m) && this.faces(m) && this.shows(cardOf(m))));
    this.draw();
    const due = this.visit.due();
    if (due !== null) this.soon(Math.max(0, due - t));
  }

  /** Whether `mark` is of a changed card the other holds, and may be writing on still. */
  private held(mark: Mark) {
    return !!lookOf(mark) && this.app.state.taken.has(cardOf(mark));
  }

  /** Whether the side `mark` is of is the one its card shows. */
  private faces(mark: Mark) {
    const look = lookOf(mark);
    return !look || (look.side === "notes") === (this.app.state.turned === look.id);
  }

  /** The cards to lead to: with something not yet seen, on whichever side, and out of view. */
  private away() {
    return [...new Set(this.visit.away((m) => this.held(m) || this.shows(cardOf(m))).map(cardOf))];
  }

  /** Whether card `id` is in view once the camera gets where it is going, too far out to read or not if `far`. */
  private shows(id: string, far = false) {
    const { view } = this.app, c = this.app.placed(id), { x, y, zoom } = view.camera.goal();
    if (!c) return false;
    const r = view.rectOf(c);
    return inView({ x: r.x * zoom + x, y: r.y * zoom + y, w: r.w * zoom, h: r.h * zoom }, view.area(), far ? LEGIBLE : zoom);
  }

  /** What is selected was seen, but for its other side and what ⌘A takes in out of view. */
  selected() {
    const { selection } = this.app.state, ids = [...this.visit.marked()].filter((m) => selection.has(cardOf(m)) && this.faces(m) && this.shows(cardOf(m), true));
    if (!ids.length) return;
    this.seen(this.visit.select(ids));
    this.draw();
  }

  /** Leads to the next new card out of view. */
  next() {
    const { app, visit } = this, { view } = app, { x, y, zoom } = view.camera.goal(), c = view.centre();
    const id = visit.next(this.away(), { x: (c.x - x) / zoom, y: (c.y - y) / zoom }, (id) => {
      const card = app.placed(id), r = card && view.rectOf(card);
      return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null;
    });
    if (id) app.goTo(id);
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
      const says = tagOf(marks.filter((m) => !this.held(m)), (m) => visit.saw(m), turned === id);
      if (says) tags.set(id, says);
    }
    if (tags.size !== fresh.size || [...tags].some(([id, says]) => fresh.get(id) !== says)) {
      app.state.fresh = tags;
      app.view.invalidate();
    }
    app.ui.sayNew(lib.id ? this.away().length : 0);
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
