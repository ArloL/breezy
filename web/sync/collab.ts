// The glue between a space group's engine, live layer and gesture holds and the boards open on it, as BreezyKit's
// Collab; the apps keep visibility, drawing and windows. While a gesture holds items, what it changes goes live; at its
// end the board is pushed at once, then let go. Any other edit, an edit ending a gesture that held nothing included, is
// pushed at once and, when its push goes now, shown on others' screens ahead of it.
import type { Board } from "../types.ts";
import { liveFields, overlaid, startPositions } from "./overlay.ts";
import type { Caret, Fields, LiveItems } from "./overlay.ts";
import type { GestureHolds } from "./gesture-holds.ts";
import { planted } from "./plant.ts";
import type { Group } from "./spaces.ts";

/** A board's model as a session sees it: `start` is the board when the gesture under way began. */
export interface SessionModel {
  readonly inGesture: boolean;
  start: Board | null;
  board: Board;
}

/** A board's binding to its store as a session sees it. */
export interface SessionBinding {
  seen: Board;
  flush(): boolean;
  taken: () => ReadonlySet<string>;
  editing: () => string | null;
  shown: () => Board;
  /** The store's board, while it waits for the gesture under way to end. */
  readonly waiting: Board | null;
}

/** What a gesture sends live of `board`, begun as `start`, for the items `mine` holds on board `id`. */
export type LiveItemsOf = (start: Board, board: Board, mine: Set<string>, id: string) => LiveItems;

export class Collab {
  group: Group;
  holds: GestureHolds;
  sessions: Set<Session>;
  /** What gestures held whose finish is not through: pushed, though a gesture open by now may hold it again. */
  dropped: Set<string>;

  /** `group`: a Spaces group; `holds`: the GestureHolds shared by the device's groups. */
  constructor(group: Group, holds: GestureHolds) {
    this.group = group;
    this.holds = holds;
    this.sessions = new Set();
    this.dropped = new Set();
    // others follow a held gesture live, and see its intermediate states pushed as changes they restack around; with the
    // relay gone, someone else may hold its items by now. What a gesture that ended changed goes all the same, as others
    // wait for it (#704), without what the open ones hold: of that, only what an open gesture took up again alone, not
    // what it carries with more, as a lane dragged at once carries the card dropped into it
    const guarded = () => this.busy && !!group.live && group.live.mine.size > 0;
    group.engine.holdBack = () => guarded() && !holds.running.get(group.space ?? "");
    group.engine.withheld = (id) => guarded() && [...this.sessions].some((s) => s.held?.has(id) && [...s.held].some((x) => !this.dropped.has(x)));
    group.store.keeps = (id) => !!group.live?.current && group.live.mine.has(id) && [...this.sessions].some((s) => s.binding.editing() === id);
  }

  /** Whether a board open on the group is in a gesture. */
  get busy(): boolean {
    return [...this.sessions].some((s) => s.model.inGesture);
  }

  /** What the gestures not finished yet hold. */
  get kept(): Set<string> {
    return new Set([...this.sessions].flatMap((s) => [...(s.held ?? [])]));
  }

  /** Board `id` open in `model` and `binding`; `items(start, board, mine, id)` is what a gesture sends live, and
   * `caret()` where its text caret is. */
  open(id: string, model: SessionModel, binding: SessionBinding, { caret = () => null, items = liveFields }: { caret?: () => Caret | null; items?: LiveItemsOf } = {}): Session {
    const s = new Session(this, id, model, binding, caret, items);
    this.sessions.add(s);
    binding.taken = () => this.group.live?.taken() ?? new Set();
    binding.shown = () => overlaid(model.board, s.overlay());
    return s;
  }

  /** The app is hidden, the edit it had open ended: the live layer closes once others are told of what that pushes. */
  hidden(): void {
    const { live, engine, store } = this.group;
    live?.closeAfter(engine.running ?? (store.pending().length ? engine.sync() : null));
  }

  /** About once a second: the live layer's tick, and holds let go that no gesture or finish explains. */
  tick(): void {
    const { live, space } = this.group;
    if (!live || !space) return;
    live.tick();
    this.holds.sweep(space, { holding: live.mine.size > 0, busy: this.busy, release: () => live.release() });
  }
}

class Session {
  declare collab: Collab;
  declare id: string;
  declare model: SessionModel;
  declare binding: SessionBinding;
  declare caret: () => Caret | null;
  declare items: LiveItemsOf;
  /** The model was in a gesture at the last edit. */
  gesturing: boolean;
  /** What a gesture asked to hold and has not finished yet. */
  held: Set<string> | null;
  /** The fields others were seen changing live since no gesture was under way here, by item. */
  watched: Map<string, Set<string>>;
  /** The board the gesture under way began on. */
  began: Board | null = null;

  constructor(collab: Collab, id: string, model: SessionModel, binding: SessionBinding, caret: () => Caret | null, items: LiveItemsOf) {
    Object.assign(this, { collab, id, model, binding, caret, items });
    this.gesturing = false;
    this.held = null;
    this.watched = new Map();
  }

  /** Asks the relay to hold `ids` for the gesture starting. */
  hold(ids: Iterable<string>): void {
    const live = this.collab.group.live;
    if (!live) return;
    this.held = new Set([...(this.held ?? []), ...ids]);
    live.hold(this.held);
    // what the gesture did before it held, such as making the card it edits, shows now rather than at its next change
    this.edited();
  }

  /** After every change to the model, after the binding's own handling. */
  edited(): void {
    const { model, binding, id } = this;
    const { group, holds } = this.collab;
    const live = group.live;
    if (model.inGesture) {
      this.gesturing = true;
      this.began = model.start;
      if (!live?.mine.size) return;
      live.sendLive(id, this.items(model.start!, model.board, live.mine, id), this.caret(), startPositions(model.start, live.mine));
      return;
    }
    const ended = this.gesturing;
    this.gesturing = false;
    if (!ended || !this.held) {
      const before = binding.seen;
      if (!binding.flush() || !group.space) return;
      // shown only when its push goes now, as others would see it undone when the preview lapses
      const now = group.engine.pushesNow();
      group.engine.sync();
      const ids = new Set([...before.cards, ...before.lanes, ...model.board.cards, ...model.board.lanes].map((x) => x.id));
      const items = liveFields(before, model.board, ids, id);
      // of what a gesture that ended still holds, as where its card landed
      live?.finished(id, items);
      if (live && now && !planted("edit-after-push")) live.sendEdit(id, items);
      return;
    }
    const { collab } = this;
    if (this.began) live?.finished(id, liveFields(this.began, model.board, this.held, id));
    for (const i of this.held) collab.dropped.add(i);
    this.held = null;
    if (!group.space) return;
    holds.finish(group.space, {
      flush: () => binding.flush(),
      sync: () => group.engine.sync(),
      release: () => (collab.dropped.clear(), group.live?.release(collab.kept)),
    });
  }

  /** Others' live edits over the board. What one was seen to finish stays, as the store has it, while its merge waits
   * for the gesture under way here to end. */
  overlay(): Map<string, Fields> {
    const { live } = this.collab.group, { waiting } = this.binding;
    const out = live?.overlay(this.id) ?? new Map<string, Fields>();
    if (!waiting && !this.model.inGesture) this.watched.clear();
    for (const [item, f] of out) this.watched.set(item, new Set([...(this.watched.get(item) ?? []), ...Object.keys(f)]));
    if (!waiting) return out;
    const now = liveFields({ cards: [], lanes: [] }, waiting, new Set(this.watched.keys()), this.id);
    for (const [item, names] of this.watched) {
      if (live?.mine.has(item)) continue;
      const f = now[item] && Object.fromEntries(Object.entries(now[item]).filter(([k]) => names.has(k)));
      if (f || !out.has(item)) out.set(item, { ...(f ?? { gone: true }), ...out.get(item) });
    }
    return out;
  }

  /** The board is no longer open: its model no longer counts as busy. */
  close(): void {
    this.collab.sessions.delete(this);
  }
}
