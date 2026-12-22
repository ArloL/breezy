import { changes } from "./sync/records.ts";
import type { Model } from "./model.ts";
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
  /** The store's board after a merge, until the gesture under way ends. */
  waiting: Board | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  throttled: boolean;
  taken: () => ReadonlySet<string>;
  editing: () => string | null;
  blocked: (b: Board) => void;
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
    if (JSON.stringify(this.seen) === JSON.stringify(this.model.board)) return false;
    const c = changes(this.unstacked(), this.model.board, this.id, this.store.orders(this.id));
    let dropped = false;
    for (const id of this.taken()) if (c[id] && id !== this.editing()) dropped = delete c[id];
    this.seen = structuredClone(this.model.board);
    const wrote = Object.keys(c).length > 0;
    if (wrote) this.store.apply(c);
    // nor shown
    if (dropped) this.pull();
    return wrote;
  }

  /** `seen`, but with the stored places of cards that a lane here no longer stacks, as once it is deleted, so that the
   * places they show are written: merges leave stored places that lie on one another. */
  unstacked(): Board {
    const { seen, raw, model } = this;
    if (JSON.stringify(seen.lanes) === JSON.stringify(model.board.lanes)) return seen;
    const stored = this.store.board(this.id), was = structuredClone(seen), now = structuredClone(model.board);
    /** Puts `c` back where the store had it, unless it was moved since. */
    const back = (c: Card) => {
      const r = R.card(raw, c.id), s = R.card(stored, c.id);
      if (r && r.x === s?.x && r.y === s.y) [c.x, c.y] = [r.x, r.y];
    };
    now.cards.forEach(back);
    this.restack(now);
    for (const c of now.cards) {
      const shown = R.card(model.board, c.id)!, old = R.card(was, c.id);
      if (old && (c.x !== shown.x || c.y !== shown.y)) back(old);
    }
    return was;
  }

  /** After the store merged changes for this board. */
  pull() {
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
    const b = this.store.board(this.id);
    this.restack(b);
    this.seen = structuredClone(b);
    this.raw = this.store.board(this.id);
    return b;
  }
}
