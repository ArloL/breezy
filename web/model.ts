import { stepBack } from "./rebase.ts";
import type { Beside } from "./rules.ts";
import type { Board } from "./types.ts";

export const UNDO_LIMIT = 100;

interface Step {
  from: Board;
  to: Board;
  name: string;
}

const none = (): Beside => ({ cards: [], lanes: [], heights: new Map() });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The board being edited, with undo. A change goes through `perform`, or through a gesture
 * (`begin`, `update`…, `end`) such as a drag or an edit session; either records one step, and
 * only when the board changed. A step undoes field by field, so changes from another device made since stay.
 * Each step leaves the board stacked, whatever made it: `perform`, `end`, `undo` and `redo` stack it themselves, as
 * operations that had to remember to left lanes as no other device showed them (#528, #560, #586).
 */
export class Model {
  board: Board;
  undos: Step[];
  redos: Step[];
  /** What others had not finished when a card was made here: it keeps clear of that until they have. */
  beside = none();
  start: Board | null;
  onChange: () => void;
  /** Stacks a board as this device shows it, set by its App and its Binding. */
  restack: (b: Board) => void;
  /** Makes the gesture under way again on a board others changed, if it can. */
  again: ((b: Board) => void) | null;

  constructor(board: Board) {
    this.board = board;
    this.undos = [];
    this.redos = [];
    this.start = null;
    this.onChange = () => {};
    this.restack = () => {};
    this.again = null;
  }

  get inGesture() {
    return this.start !== null;
  }

  get canUndo() {
    return this.undos.length > 0 && !this.inGesture;
  }

  get canRedo() {
    return this.redos.length > 0 && !this.inGesture;
  }

  /** One change, one step; during a gesture it joins the gesture's step instead. */
  perform(name: string, change: (b: Board) => void) {
    if (this.inGesture) return this.update(change);
    const before = structuredClone(this.board);
    change(this.board);
    if (same(before, this.board)) return;
    this.restack(this.board);
    if (same(before, this.board)) return;
    this.record(before, name);
    this.onChange();
  }

  begin(again: ((b: Board) => void) | null = null) {
    if (this.start) return;
    this.start = structuredClone(this.board);
    this.again = again;
  }

  /** Others' changes during a gesture: it goes on as one begun on `start`, with the board as `now`, made again if it can. */
  goOn(start: Board, now = structuredClone(start)) {
    this.start = start;
    this.board = now;
    this.again?.(now);
    this.onChange();
  }

  /** A step within a gesture: notifies, but records nothing. */
  update(change: (b: Board) => void) {
    change(this.board);
    this.onChange();
  }

  end(name: string) {
    const start = this.start;
    if (!start) return;
    // one that changed nothing stacks nothing, as a click on the Mac, which begins one (#558)
    if (!same(start, this.board)) this.restack(this.board);
    this.start = null;
    if (!same(start, this.board)) this.record(start, name);
    this.onChange();
  }

  /** Ends the gesture without a step, putting the board back as it began, or as `to`. */
  cancel(to = this.start) {
    if (!this.start) return;
    this.board = to!;
    this.start = null;
    this.onChange();
  }

  undo() {
    this.swap(this.undos, this.redos);
  }

  redo() {
    this.swap(this.redos, this.undos);
  }

  swap(from: Step[], to: Step[]) {
    if (this.inGesture || !from.length) return;
    const step = from.pop()!;
    const b = stepBack(step.from, step.to, this.board);
    // others' changes since may leave gaps; with none, the board is as it was, but for what another has not finished
    // since, which it was not stacked around then
    if (!same(step.from, this.board) || this.beside.cards.length || this.beside.lanes.length) this.restack(b);
    // back again to what shows now, others' cards in their order
    to.push({ from: structuredClone(b), to: this.board, name: step.name });
    this.board = b;
    this.onChange();
  }

  /** Changes from another device, without a step; ignored during a gesture. */
  applyRemote(board: Board) {
    if (this.inGesture) return;
    this.board = board;
    this.onChange();
  }

  /** Another board in place of this one, with no history. */
  replace(board: Board) {
    this.board = board;
    this.beside = none();
    this.start = null;
    this.undos = [];
    this.redos = [];
    this.onChange();
  }

  record(before: Board, name: string) {
    this.undos.push({ from: structuredClone(this.board), to: before, name });
    if (this.undos.length > UNDO_LIMIT) this.undos.shift();
    this.redos = [];
  }
}
