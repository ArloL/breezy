import { changes } from "./sync/records.ts";
import type { Model } from "./model.ts";
import type { Edits } from "./sync/records.ts";
import type { Orders } from "./sync/order-key.ts";
import * as R from "./rules.ts";
import type { Board } from "./types.ts";

/** Each card's place and each lane's size, the pairs that a merge takes whole. */
const pairs = (b: Board) => new Map([...b.cards.map((c) => [c.id, [c.x, c.y]] as const), ...b.lanes.map((l) => [l.id, [l.w, l.h]] as const)]);

/** What `Binding` uses of the store. */
export interface BindingStore {
  orders(board: string): Orders;
  apply(edits: Edits): void;
  board(id: string): Board;
  setAside(id: string): void;
}

/**
 * Keeps the open board's model and the store in step, as BreezyKit's BoardBinding. Local edits go into the store field
 * by field, so they never overwrite a field the other device changed. Changes merged from the server come back once
 * no gesture is under way, stacked as this device shows them; the restacked positions stay local, as devices measure
 * text differently and would push each other's layouts forever.
 *
 * Two people never type in one card: the edit of a card that someone else took, changed or deleted, as they can while
 * this device is offline or asleep, ends by itself. The card shows theirs, and a copy beside it what was typed here.
 */
export class Binding {
  store: BindingStore;
  model: Model;
  id: string;
  restack: (b: Board) => void;
  seen: Board;
  /** The store's board after a merge and what was written since, until the gesture under way ends. */
  waiting: Board | null;
  /** The places and sizes others gave cards and lanes during the edit under way. */
  private theirs: ReturnType<typeof pairs> = new Map();
  timer: ReturnType<typeof setTimeout> | undefined;
  throttled: boolean;
  taken: () => ReadonlySet<string>;
  editing: () => string | null;
  blocked: (b: Board) => void;
  /** The board as drawn, others' live edits over it. */
  shown: () => Board;
  /** The board as the store had it when last taken from it. */
  raw: Board;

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
    /** Ends that edit with the board as `b`, as someone else has the card. */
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

  /** Writes what changed since the store last saw the board; → whether anything did. */
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.throttled = false;
    if (JSON.stringify(this.seen) === JSON.stringify(this.model.board)) return false;
    const c = changes(this.unstacked(), this.yielding(), this.id, this.store.orders(this.id));
    let dropped = false;
    for (const id of this.taken()) if (c[id] && id !== this.editing()) dropped = delete c[id];
    this.seen = structuredClone(this.model.board);
    const wrote = Object.keys(c).length > 0;
    if (wrote) this.store.apply(c);
    if (this.waiting) this.waiting = this.store.board(this.id);
    // nor shown
    if (dropped) this.pull();
    return wrote;
  }

  /** The board as shown, but where typing taken back lets go of a card's place or a lane's height, as others have it by
   * now; a lane is never lower than they made it. */
  private yielding(): Board {
    const b = structuredClone(this.model.board), seen = pairs(this.seen);
    for (const [id, t] of this.theirs) {
      const c = R.card(b, id), l = R.lane(b, id), was = seen.get(id)?.[1] ?? 0;
      if (c && c.y < was) [c.x, c.y] = t as [number, number];
      if (l && l.h < Math.max(was, t[1]!)) [l.w, l.h] = t as [number, number];
    }
    return b;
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
    this.restack(settled);
    // each place written may put another card out of order
    while (stale.length) {
      const now = structuredClone(shown);
      back(now, stale);
      this.restack(now);
      if (JSON.stringify(now) === JSON.stringify(settled)) break;
      const to = places(now), moved = stale.filter((id) => to.get(id) !== at.get(id)), off = new Set(moved.length ? moved : stale);
      back(was, [...off]);
      stale = stale.filter((id) => !off.has(id));
    }
    return was;
  }

  /** After the store merged changes for this board. */
  pull() {
    if (this.model.inGesture && this.editing()) {
      const [had, seen, raw] = [this.waiting ?? this.raw, this.seen, this.raw].map(pairs);
      for (const [id, p] of pairs(this.store.board(this.id))) {
        const as = (m: typeof had) => `${m.get(id)}` === `${p}`;
        if (as(had)) continue;
        // taken back to what stood as the edit began, or to what this device wrote since
        if (as(seen) || as(raw)) this.theirs.delete(id);
        else if (seen.has(id)) this.theirs.set(id, p);
      }
    }
    this.flush();
    if (!this.model.inGesture) return this.model.applyRemote(this.stored());
    this.waiting = this.store.board(this.id);
    const id = this.editing();
    if (!id) return;
    const mine = R.card(this.model.board, id), now = R.card(this.waiting, id);
    if (mine?.text !== now?.text || (mine?.notes ?? "") !== (now?.notes ?? "")) this.leave(id);
  }

  /** After others' holds changed. */
  held() {
    const id = this.editing();
    if (id && this.taken().has(id)) this.leave(id);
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
    this.flush();
    this.store.setAside(id);
    this.blocked(this.stored());
  }

  /** The store's board, stacked, for the model to show. */
  stored(): Board {
    this.waiting = null;
    this.theirs.clear();
    const b = this.store.board(this.id);
    this.restack(b);
    this.seen = structuredClone(b);
    this.raw = this.store.board(this.id);
    return b;
  }
}
