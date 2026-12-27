import { changes } from "./sync/records.ts";
import type { Model } from "./model.ts";
import { keepPlace } from "./rebase.ts";
import type { Edits } from "./sync/records.ts";
import type { Orders } from "./sync/order-key.ts";
import * as R from "./rules.ts";
import type { Board, Card } from "./types.ts";

/** What `Binding` uses of the store. */
export interface BindingStore {
  orders(board: string): Orders;
  apply(edits: Edits): void;
  board(id: string): Board;
  setAside(id: string): void;
}

/**
 * Keeps the open board's model and the store in step, as BreezyKit's BoardBinding. Local edits go into the store field
 * by field, so they never overwrite a field the other device changed. Changes merged from the server come back at once,
 * under a card being written or dragged too, but once any other gesture ends, stacked as this device shows them; the
 * restacked positions stay local, as devices measure text differently and would push each other's layouts forever.
 *
 * Two people never type in one card: the edit of a card that someone else took, changed or deleted, as they can while
 * this device is offline or asleep, ends by itself. The card shows theirs, and a copy beside it what was typed here,
 * which its person is told.
 */
export class Binding {
  store: BindingStore;
  model: Model;
  id: string;
  restack: (b: Board) => void;
  seen: Board;
  /** `seen` before the flush being written, there afterwards only where that was cut short. */
  private unwritten: Board | null = null;
  /** The store's board after a merge, until the gesture under way ends. */
  waiting: Board | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  throttled: boolean;
  taken: () => ReadonlySet<string>;
  editing: () => string | null;
  blocked: (b: Board, kept: boolean) => void;
  /** Set while what comes in is the same person's, from another tab: goes on with the edit of a card changed there, which
   * nothing was typed into here, on the board as `b`. */
  afresh: ((b: Board, id: string) => void) | null = null;
  /** After others' changes came in under that card, `was` before; without what was typed, all would stand as in `began`. */
  under: (was: Card, began: R.Layout) => void = () => {};
  /** The board as drawn, others' live edits over it. */
  shown: () => Board;
  /** The board as the store had it when last taken from it, but for the places written since. */
  raw: Board;
  /** The cards others had that `stored` last kept where they were here. */
  kept: string[] = [];
  /** Typing in a card made here was written, but not yet the places of the cards around it, which wait for the edit's end. */
  private made = false;

  constructor(store: BindingStore, model: Model, id: string, restack: (b: Board) => void) {
    this.store = store;
    this.model = model;
    this.id = id;
    this.restack = restack;
    model.restack = restack;
    /** The board as last given to or taken from the store, stacked as shown. */
    this.seen = structuredClone(model.board);
    this.waiting = null;
    this.timer = undefined;
    /** The timer is typing's 300 ms between flushes, not a gesture's wait for a pause. */
    this.throttled = false;
    /** Items someone else holds: local changes to them are not written, as the holder's are the ones that count. */
    this.taken = () => new Set();
    /** The card being typed in: a key after a pause is flushed at once, the rest at most every 300 ms however fast they
     * come, as Safari on iOS loses what a page left or killed had not written. */
    this.editing = () => null;
    /** Ends that edit with the board as `b`, as someone else has the card; `kept` when a copy has what was typed. */
    this.blocked = (b) => model.cancel(b);
    this.shown = () => model.board;
    this.raw = store.board(id);
  }

  /** After every change to the model: a merge that waited comes in now, else the change is flushed shortly. */
  changed() {
    if (this.waiting && !this.model.inGesture) return this.pull();
    if (this.parted()) return;
    if (this.model.inGesture && this.editing()) {
      if (!this.throttled) this.typed();
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }

  /** Flushes typing, then waits 300 ms before the next flush while keys keep coming. */
  typed() {
    if (!this.flush()) return;
    this.throttled = true;
    this.timer = setTimeout(() => this.typed(), 300);
  }

  /** Has the next flush write again what one was cut short in, as Firefox aborts the script that runs as a tab closes. */
  resume() {
    this.seen = this.unwritten ?? this.seen;
    this.unwritten = null;
  }

  /** Writes what changed since the store last saw the board; → whether anything did. */
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.throttled = false;
    const { inGesture, again } = this.model, open = inGesture ? this.editing() : null;
    // where the cards around go is written once the gesture ends, as others may move them meanwhile
    if (inGesture && again) return false;
    const board = open ? this.typedInto(open) : this.model.board;
    // the end of an edit changes nothing itself, as each key is written: without `made` the cards above one written last
    // would keep stored places that lie below it
    if ((inGesture || !this.made) && JSON.stringify(this.seen) === JSON.stringify(board)) return false;
    const c = changes(open ? this.seen : this.unstacked(), board, this.id, this.store.orders(this.id));
    let dropped = false;
    for (const id of this.taken()) if (c[id] && id !== this.editing()) dropped = delete c[id];
    this.unwritten = this.seen;
    this.seen = structuredClone(board);
    const wrote = Object.keys(c).length > 0;
    if (wrote) {
      this.store.apply(c);
      this.wrote(c);
    }
    this.unwritten = null;
    if (!inGesture) this.made = false;
    else if (wrote && open && !R.card(this.model.start!, open)) this.made = true;
    // nor shown, once an edit ends
    if (dropped && open) this.waiting = this.store.board(this.id);
    else if (dropped) this.pull();
    return wrote;
  }

  /** Takes the places `c` wrote into `raw`, as what differs from it was put there by someone else. Only those: beside a
   * text written, the store may hold a place merged meanwhile. */
  wrote(c: Edits) {
    const now = this.store.board(this.id);
    for (const id in c) {
      const at = c[id].fields?.pos ? R.card(now, id) : undefined, was = R.card(this.raw, id);
      if (at && was) [was.x, was.y] = [at.x, at.y];
      else if (at) this.raw.cards.push(at);
    }
  }

  /** `seen`, but with card `open` as it is now. */
  typedInto(open: string): Board {
    const { board } = this.model, mine = R.card(board, open), cards = this.seen.cards.filter((c) => c.id !== open);
    if (mine) cards.splice(board.cards.indexOf(mine), 0, mine);
    return { cards, lanes: this.seen.lanes };
  }

  /** `seen`, but with the stored places of cards, and heights of lanes, that another device would not stack as they show
   * here once it has this change, so that they are written with it: merges leave stored places that lie on one another,
   * and a card's new place is not written while someone else has the card. */
  unstacked(): Board {
    const shown = this.model.board, was = structuredClone(this.seen);
    const places = (b: Board) => new Map([...b.cards.map((c) => [c.id, `${c.x} ${c.y}`]), ...b.lanes.map((l) => [l.id, `${l.h}`])] as [string, string][]);
    const [at, before, old, stored] = [shown, was, this.raw, this.store.board(this.id)].map(places);
    // changed neither here nor by a merge not shown yet
    let stale = [...at.keys()].filter((id) => old.has(id) && old.get(id) !== at.get(id) && at.get(id) === before.get(id) && old.get(id) === stored.get(id));
    if (!stale.length) return was;
    /** Puts items `ids` of `b` back as the store has them. */
    const back = (b: Board, ids: string[]) => {
      const put = new Set(ids);
      for (const c of b.cards) if (put.has(c.id)) [c.x, c.y] = old.get(c.id)!.split(" ").map(Number);
      for (const l of b.lanes) if (put.has(l.id)) l.h = Number(old.get(l.id));
    };
    const settled = structuredClone(shown);
    this.stack(settled);
    // each place written may put another card out of order
    while (stale.length) {
      const now = structuredClone(shown);
      back(now, stale);
      this.stack(now);
      if (JSON.stringify(now) === JSON.stringify(settled)) break;
      const to = places(now), moved = stale.filter((id) => to.get(id) !== at.get(id)), off = new Set(moved.length ? moved : stale);
      back(was, [...off]);
      stale = stale.filter((id) => !off.has(id));
    }
    return was;
  }

  /** After the store merged changes for this board. */
  pull() {
    this.flush();
    const { model } = this;
    if (!model.inGesture) return model.applyRemote(this.stored());
    if (model.again) return model.goOn(this.stored());
    this.waiting = this.store.board(this.id);
    const id = this.editing();
    if (!id) return;
    const mine = R.card(model.board, id), now = R.card(this.waiting, id);
    if (!now || mine?.text !== now.text || (mine.notes ?? "") !== (now.notes ?? "")) {
      const was = R.card(model.start!, id);
      if (this.afresh && now && mine && was?.text === mine.text && (was.notes ?? "") === (mine.notes ?? "")) return this.afresh(this.stored(), id);
      return this.leave(id);
    }
    const raw = this.waiting, was = R.card(model.start!, id);
    /** The board as others have it, with the card as `c`: not grown by what is typed here, for an undo to go back to. */
    const before = (c?: Card) => {
      const b = structuredClone(raw);
      b.cards = b.cards.flatMap((x) => (x.id !== id ? x : c ? { ...c, x: x.x, y: x.y } : []));
      this.stack(b);
      return b;
    };
    const around = before(was), began = was ? structuredClone(around) : before({ ...now, text: "" });
    this.keep(began, raw, id, !was);
    const b = this.stored(id);
    // what is typed here pushes on is written once the gesture ends
    this.seen = { cards: this.seen.cards.map((c) => (c.id !== id && R.card(around, c.id)) || c), lanes: around.lanes };
    model.goOn(was ? began : around, b);
    this.under(mine, R.layout(began));
  }

  /** After others' holds changed. */
  held() {
    const id = this.editing();
    if (id && this.taken().has(id)) this.leave(id);
    // one let go was kept where it was here, not where its holder left it: stacked once more, as the store has it now,
    // which under a gesture waits for its end
    const taken = this.taken();
    if (this.kept.some((k) => !taken.has(k))) this.pull();
    this.parted();
  }

  /** Stacks the board again once others finished or dropped what a card made here kept clear of, but under no gesture;
   * → whether it did. */
  private parted() {
    const { beside, inGesture, board } = this.model, all = [...beside.cards, ...beside.lanes];
    if (!all.length || inGesture) return false;
    const now = R.beside(this.shown(), board, () => 0), left = new Set([...now.cards, ...now.lanes].map((x) => x.id));
    if (all.every((x) => left.has(x.id))) return false;
    this.model.beside = { ...beside, cards: beside.cards.filter((c) => left.has(c.id)), lanes: beside.lanes.filter((l) => left.has(l.id)) };
    this.pull();
    return true;
  }

  /** Ends the edit of card `id`, what was typed and is not in the card kept in a copy. */
  leave(id: string) {
    const mine = R.card(this.model.board, id);
    this.flush();
    this.store.setAside(id);
    const b = this.stored();
    this.blocked(b, !!mine && !!(mine.text || mine.notes) && b.cards.some((c) => c.id !== id && c.text === mine.text && (c.notes ?? "") === (mine.notes ?? "")));
  }

  /** The store's board, stacked, for the model to show; card `open`, being written, between the cards it is between. */
  stored(open = ""): Board {
    this.waiting = null;
    const raw = this.store.board(this.id), b = structuredClone(raw);
    this.stack(b);
    // a card someone else has stays between the cards it is between here, as on their screen: no place is written for it
    this.kept = [...this.taken()].filter((id) => id !== open).sort();
    for (const id of this.kept) this.keep(b, raw, id);
    // without `open`'s place, which is written when it differs
    this.seen = structuredClone(b);
    this.keep(b, raw, open, !!open && !!this.model.start && !R.card(this.model.start, open));
    this.raw = raw;
    return b;
  }

  /** Stacks `b`, a card being written in, here or there, staying where it is across though a lane grows over it. */
  private stack(b: Board) {
    const held = this.taken(), open = this.editing(), at = b.cards.filter((c) => c.id === open || held.has(c.id)).map((c) => [c, c.x] as const);
    this.restack(b);
    for (const [c, x] of at) c.x = x;
  }

  /** Puts card `open` between the cards it is between here in `b`, stacked from the store's `raw`. */
  private keep(b: Board, raw: Board, open: string, unsent = false) {
    const was = R.card(this.raw, open), now = R.card(raw, open);
    // where someone else put it, it stays
    if (!now || !R.card(b, open) || was && (was.x !== now.x || was.y !== now.y)) return;
    const c = R.card(b, open)!, l = R.lane(b, this.model.board.lanes.find((l) => R.inLane(l, R.cardRect(c, 0)))?.id ?? "");
    // written below the others, it may lie past the end the lane has until the edit's
    if (l && c.y > l.y + l.h - R.GRID) {
      c.y = l.y + l.h - R.GRID;
      this.stack(b);
    }
    const { board, beside } = this.model;
    // one made here is below what others were writing then
    const before = { ...board, cards: [...board.cards, ...beside.cards.filter((x) => !R.card(board, x.id))] };
    // and where a card another has not finished stands, the live layer tells, until what they pushed of it is pulled
    const theirs = unsent ? [] : this.shown().cards.filter((x) => x.id !== open && !R.card(before, x.id));
    keepPlace(b, raw, before, open, unsent, new Map(theirs.map((x) => [x.id, x.y])));
    this.stack(b);
  }
}
