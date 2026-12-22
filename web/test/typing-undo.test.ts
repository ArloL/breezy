// ⌘Z while a card or a lane's name is open takes back typing first, as the Mac app does; what is saved is what shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { Store } from "../sync/store.ts";
import { settle } from "./helpers/store.ts";
import type { Board, Card } from "../types.ts";
import { fakePorts, FakeView } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const card = (id: string, y: number, text: string, notes?: string): Card => ({ id, x: 24, y, w: 240, text, color: 1, ...notes ? { notes } : {} });
/** An app on `board`, kept in a store as the library keeps it. */
function opened(board: Board) {
  const store = new Store(), id = store.createBoard("B", board);
  settle(store);
  const a = new App(store.board(id), { ...fakePorts, view: (app) => new FakeView(app) });
  const binding = new Binding(store, a.model, id, () => {}), shown = a.model.onChange;
  a.model.onChange = () => (shown(), binding.changed());
  binding.editing = () => a.state.editing?.id ?? null;
  binding.blocked = (b) => a.blocked(b);
  return { a, store, binding, type: (s: string) => (a.view as FakeView).focused!.type(s), stored: () => (binding.flush(), store.board(id)), text: () => a.model.board.cards[0]?.text };
}
const inLane = (): Board => ({ cards: [card("a", 48, "x", "back"), card("b", 120, "y")], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "Lane" }] });

test("in a card ⌘Z takes back typing, then nothing, and an edit undone to nothing leaves no step, even one that moved others", () => {
  const { a, type, text } = opened(inLane()), before = structuredClone(a.model.board);
  a.beginEdit("a");
  assert.ok(!a.can("undo"));
  type(" one\ntwo\nthree");
  assert.ok(a.can("undo") && !a.can("redo"));
  a.undo();
  a.undo();
  assert.equal(a.state.editing?.id, "a");
  assert.deepEqual([text(), a.can("undo"), a.can("redo")], ["x", false, true]);
  a.endEditing();
  assert.deepEqual([a.model.board, a.model.undos.length], [before, 0]);
});

test("an earlier step is not taken back while a card is open, and the whole edit is one once it has ended", () => {
  const { a, type, text } = opened(inLane());
  a.model.perform("Colour", (b) => (b.cards[0]!.color = 3));
  a.beginEdit("a");
  type(" one");
  a.undo();
  a.undo();
  a.redo();
  a.redo();
  assert.deepEqual([text(), a.model.board.cards[0]!.color], ["x one", 3]);
  a.endEditing();
  a.undo();
  assert.deepEqual([text(), a.model.board.cards[0]!.color], ["x", 3]);
  a.redo();
  assert.equal(text(), "x one");
});

test("Tab turns the card with a history of its own for each side, as on the Mac, in one step", () => {
  const { a, type } = opened(inLane()), sides = () => [a.model.board.cards[0]!.text, a.model.board.cards[0]!.notes];
  a.beginEdit("a");
  type(" one");
  a.switchSide();
  type(" two");
  a.undo();
  a.undo();
  assert.deepEqual(sides(), ["x one", "back"]);
  a.redo();
  a.endEditing();
  assert.deepEqual(sides(), ["x one", "back two"]);
  a.undo();
  assert.deepEqual(sides(), ["x", "back"]);
});

test("a new card undone to nothing stays open, and goes without a step once left", () => {
  const { a, type } = opened({ cards: [], lanes: [] });
  a.newCard({ x: 300, y: 300 });
  type("one");
  a.undo();
  a.undo();
  assert.ok(a.state.editing);
  a.endEditing();
  assert.deepEqual([a.model.board.cards.length, a.model.undos.length], [0, 0]);
});

test("a lane's name takes back its typing, then ⌘Z ends the rename, and takes a new lane away", () => {
  const { a, type } = opened(inLane()), names = () => a.model.board.lanes.map((l) => l.title);
  a.beginRename("l");
  type("s");
  a.undo();
  assert.deepEqual([names(), a.typing], [["Lane"], "lane"]);
  a.undo();
  assert.deepEqual([names(), a.typing, a.model.undos.length], [["Lane"], null, 0]);
  a.newLane();
  type("Lidl");
  a.undo();
  assert.deepEqual([names(), a.typing], [["Lane", ""], "lane"]);
  a.undo();
  assert.deepEqual([names(), a.typing], [["Lane"], null]);
});

test("what is saved is what shows after each ⌘Z, and what shows is kept when another takes the card then", () => {
  const { a, store, binding, type, stored } = opened({ cards: [card("a", 0, "x")], lanes: [] });
  const texts = (b: Board) => b.cards.map((c) => c.text).sort();
  a.beginEdit("a");
  (a.view as FakeView).focused!.key("a", true);
  type("mine");
  assert.deepEqual(texts(stored()), ["mine"]);
  a.undo();
  assert.deepEqual(texts(stored()), ["x"]);
  a.redo();
  assert.deepEqual(texts(stored()), ["mine"]);
  store.merge([{ id: "a", version: 2, record: { ...store.state.records.a!.base!, text: "theirs" } }]);
  binding.pull();
  assert.equal(a.state.editing, null);
  assert.deepEqual([texts(a.model.board), texts(stored())], [["mine", "theirs"], ["mine", "theirs"]]);
  a.undo();
  assert.deepEqual(texts(stored()), ["mine", "theirs"], "the keys typed on do nothing");
});
