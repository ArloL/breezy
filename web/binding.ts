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
 * this device is offline or asleep, ends by itself. The card shows theirs, and a copy beside it what was typed here.
 */
export class Binding {
  store: BindingStore;
  model: Model;
  id: string;
  restack: (b: Board) => void;
  seen: Board;
  /** The store's board after a merge, until the gesture under way ends. */
  waiting: Board | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  throttled: boolean;
  taken: () => ReadonlySet<string>;
  editing: () => string | null;
  blocked: (b: Board) => void;
  /** After others' changes came in under that card, `was` before. */
  under: (was: Card) => void = () => {};
  /** The board as the store had it when last taken from it, but for the places written since. */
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
    this.raw = store.board(id);
  }

  /** After every change to the model: a merge that waited comes in now, else the change is flushed shortly. */
  changed() {
    if (this.waiting && !this.model.inGesture) return this.pull();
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
    const { inGesture, again } = this.model, open = inGesture ? this.editing() : null;
    // where the cards around go is written once the gesture ends, as others may move them meanwhile
    if (inGesture && again) return false;
    const board = open ? this.typedInto(open) : this.model.board;
    if (JSON.stringify(this.seen) === JSON.stringify(board)) return false;
    const c = changes(open ? this.seen : this.unstacked(), board, this.id, this.store.orders(this.id));
    let dropped = false;
    for (const id of this.taken()) if (c[id] && id !== this.editing()) dropped = delete c[id];
    this.seen = structuredClone(board);
    const wrote = Object.keys(c).length > 0;
    if (wrote) {
      this.store.apply(c);
      this.wrote(c);
    }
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
    this.flush();
    const { model } = this;
    if (!model.inGesture) return model.applyRemote(this.stored());
    if (model.again) return model.goOn(this.stored());
    this.waiting = this.store.board(this.id);
    const id = this.editing();
    if (!id) return;
    const mine = R.card(model.board, id), now = R.card(this.waiting, id);
    if (!now || mine?.text !== now.text || (mine.notes ?? "") !== (now.notes ?? "")) return this.leave(id);
    const b = this.stored(id), start = structuredClone(b), was = R.card(model.start!, id);
    start.cards = start.cards.flatMap((c) => (c.id !== id ? c : was ? { ...was, x: c.x, y: c.y } : []));
    this.restack(start);
    model.goOn(start, b);
    this.under(mine);
  }

  /** After others' holds changed. */
  held() {
    const id = this.editing();
    if (id && this.taken().has(id)) this.leave(id);
  }

  /** Ends the edit of card `id`, what was typed and is not in the card kept in a copy. */
  leave(id: string) {
    this.flush();
    this.store.setAside(id);
    this.blocked(this.stored());
  }

  /** The store's board, stacked, for the model to show; card `open`, being written, between the cards it is between. */
  stored(open = ""): Board {
    this.waiting = null;
    const raw = this.store.board(this.id), b = structuredClone(raw), was = R.card(this.raw, open), now = R.card(raw, open);
    this.restack(b);
    // without `open`'s place, which is written when it differs
    this.seen = structuredClone(b);
    this.raw = raw;
    // where someone else put it, it stays
    if (now && (!was || (was.x === now.x && was.y === now.y))) {
      keepPlace(b, raw, this.model.board, open);
      this.restack(b);
    }
    return b;
  }
}
