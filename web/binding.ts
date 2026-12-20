import { changes } from "./sync/records.ts";
import type { Model } from "./model.ts";
import type { Edits } from "./sync/records.ts";
import type { Orders } from "./sync/order-key.ts";
import { newID } from "./rules.ts";
import type { Board, Card } from "./types.ts";

/** What `Binding` uses of the store. */
export interface BindingStore {
  orders(board: string): Orders;
  apply(edits: Edits): void;
  board(id: string): Board;
  copies: ReadonlyMap<string, string>;
}

/** Where a copy of a card stands, as a merge's (`mergeRecord`). */
const COPY_OFFSET = 24;

/**
 * Keeps the open board's model and the store in step, as BreezyKit's BoardBinding. Local edits go into the store field
 * by field, so they never overwrite a field the other device changed. Changes merged from the server come back once
 * no gesture is under way, stacked as this device shows them; the restacked positions stay local, as devices measure
 * text differently and would push each other's layouts forever.
 *
 * A card open here whose text or notes another device changed or deleted meanwhile, as while this one was offline or
 * asleep, is not written over: typing goes on in a copy, the merge's own when it made one, and the copy shows once the
 * gesture ends, beside the other device's card.
 */
export class Binding {
  store: BindingStore;
  model: Model;
  id: string;
  restack: (b: Board) => void;
  seen: Board;
  waiting: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  throttled: boolean;
  taken: () => ReadonlySet<string>;
  typing: () => boolean;
  diverted: Map<string, string>;

  constructor(store: BindingStore, model: Model, id: string, restack: (b: Board) => void) {
    this.store = store;
    this.model = model;
    this.id = id;
    this.restack = restack;
    /** The board as last given to or taken from the store, stacked as shown. */
    this.seen = structuredClone(model.board);
    this.waiting = false;
    this.timer = undefined;
    /** The timer is typing's 300 ms between flushes, not a gesture's wait for a pause. */
    this.throttled = false;
    /** Items someone else holds: local changes to them are not written, as the holder's are the ones that count. */
    this.taken = () => new Set();
    /** Whether the gesture under way is typing: a key after a pause is flushed at once, the rest at most every 300 ms
     * however fast they come, as Safari on iOS loses what a page left or killed had not written. */
    this.typing = () => false;
    /** Cards of the model whose changes go to a copy in the store, by the copy's id, until the next pull. */
    this.diverted = new Map();
  }

  /** After every change to the model: a merge that waited comes in now, else the change is flushed shortly. */
  changed() {
    if (this.waiting && !this.model.inGesture) return this.pull();
    if (this.model.inGesture && this.typing()) {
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
    const held = this.taken();
    const fresh = this.divert(held);
    const c = changes(this.view(this.seen, fresh), this.view(this.model.board), this.id, this.store.orders(this.id));
    for (const id of held) delete c[id];
    this.seen = structuredClone(this.model.board);
    if (!Object.keys(c).length) return false;
    this.store.apply(c);
    return true;
  }

  /** After the store merged changes for this board. */
  pull() {
    this.flush();
    if (this.model.inGesture) {
      this.waiting = true;
      return;
    }
    this.waiting = false;
    this.diverted.clear();
    const b = this.store.board(this.id);
    this.restack(b);
    this.seen = structuredClone(b);
    this.model.applyRemote(b);
  }

  /** Before the model puts a cancelled gesture back (`Model.onCancel`): what was typed is written, and stays in the
   * copies, while the cards diverted from go back as they began. */
  cancelling() {
    this.flush();
    const start = new Map(this.model.start!.cards.map((c) => [c.id, c]));
    this.seen.cards = this.seen.cards.map((c) => (this.diverted.has(c.id) ? structuredClone(start.get(c.id) ?? c) : c));
  }

  /** Diverts each card whose text or notes changed here over a store that changed them too since, in the card or in
   * the copy it goes to, or that someone else holds, `held`; → those with no copy yet. The copies show once the gesture
   * ends. */
  divert(held: ReadonlySet<string>): Set<string> {
    const fresh = new Set<string>();
    const seen = new Map(this.seen.cards.map((c) => [c.id, c]));
    let stored: Map<string, Card> | undefined;
    for (const c of this.model.board.cards) {
      const was = seen.get(c.id);
      if (!was || !textChanged(was, c)) continue;
      // a copy, once diverted to, can itself be changed or deleted elsewhere
      const target = this.diverted.get(c.id) ?? c.id;
      stored ??= new Map(this.store.board(this.id).cards.map((s) => [s.id, s]));
      const now = stored.get(target);
      if (now && !clashes(was, c, now) && !held.has(target)) continue;
      this.waiting = true;
      const copy = this.store.copies.get(target);
      const kept = copy && stored.get(copy);
      if (copy && kept && !textChanged(was, kept)) this.diverted.set(c.id, copy);
      else {
        this.diverted.set(c.id, newID());
        fresh.add(c.id);
      }
    }
    return fresh;
  }

  /** `b` with each diverted card as its copy, but those in `skip`, left out so that the copy is written whole. */
  view(b: Board, skip = new Set<string>()): Board {
    if (!this.diverted.size) return b;
    const cards: Card[] = [];
    for (const c of b.cards) {
      const to = this.diverted.get(c.id);
      if (!to) cards.push(c);
      else if (!skip.has(c.id)) cards.push({ ...c, id: to, x: c.x + COPY_OFFSET, y: c.y + COPY_OFFSET });
    }
    return { ...b, cards };
  }
}

const notes = (c: Card) => c.notes ?? "";
const textChanged = (a: Card, b: Card) => a.text !== b.text || notes(a) !== notes(b);
/** Whether `mine` and `theirs` both changed the text or the notes of `was`, each differently. */
const clashes = (was: Card, mine: Card, theirs: Card) =>
  (mine.text !== was.text && theirs.text !== was.text && theirs.text !== mine.text) ||
  (notes(mine) !== notes(was) && notes(theirs) !== notes(was) && notes(theirs) !== notes(mine));
