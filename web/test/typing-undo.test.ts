// ⌘Z while a card or a lane's name is open takes back typing first, as the Mac app does; what is saved is what shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { Store } from "../sync/store.ts";
import { overlaid, type Fields } from "../sync/overlay.ts";
import { settle } from "./helpers/store.ts";
import type { Board, Card } from "../types.ts";
import * as R from "../rules.ts";
import { cardRecord, laneRecord } from "../sync/records.ts";
import { fakeHeight, fakePorts, FakeView } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const card = (id: string, y: number, text: string, notes?: string): Card => ({ id, x: 24, y, w: 240, text, color: 1, ...notes ? { notes } : {} });
/** An app on `board`, kept in a store as the library keeps it. */
function opened(board: Board) {
  const store = new Store(), id = store.createBoard("B", board);
  settle(store);
  const a = new App(store.board(id), { ...fakePorts, view: (app) => new FakeView(app) });
  const binding = new Binding(store, a.model, id, (b) => R.gravity(b, (id) => fakeHeight(R.card(b, id)?.text))), shown = a.model.onChange;
  a.model.onChange = () => (shown(), binding.changed());
  binding.editing = () => a.state.editing?.id ?? null;
  binding.blocked = (b) => a.blocked(b);
  binding.under = (was, began) => a.follow(was, began);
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

/** A lane its two cards nearly fill, and a loose card right below it. */
const full = (): Board => ({ cards: [card("a", 72, "x", "back"), card("b", 144, "y"), card("loose", 264, "z")], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 216, title: "Lane" }] });
const LINES = "\n1\n2\n3\n4\n5\n6";
const layout = (b: Board) => Object.fromEntries([...b.cards.map((c) => [c.id, c.y]), ...b.lanes.map((l) => [l.id, l.h])]);

test("#640 ⌘Z in a card gives the lane its height back, the cards below their places and a loose card its own; ⇧⌘Z brings it all back", () => {
  const { a, type, stored } = opened(full()), before = structuredClone(a.model.board);
  a.beginEdit("a");
  type(LINES);
  const grown = structuredClone(a.model.board);
  assert.ok(grown.lanes[0]!.h > 264 && grown.cards[1]!.y > 144 && grown.cards[2]!.y > 264, JSON.stringify(layout(grown)));
  a.undo();
  assert.deepEqual(a.model.board, before);
  a.redo();
  assert.deepEqual(a.model.board, grown);
  a.undo();
  a.endEditing();
  assert.deepEqual([a.model.board, a.model.undos.length], [before, 0]);
  assert.deepEqual(layout(stored()), layout(before));
});

test("#640 ⌘Z goes back to the layout before that stretch, even where the text had been longer still, and ⇧⌘Z to the one after", () => {
  const { a, type } = opened(full()), f = () => (a.view as FakeView).focused!, seen: object[] = [layout(a.model.board)];
  a.beginEdit("a");
  // typed, all of it cut, and typed anew
  for (const then of [LINES, "", "\n1\n2"]) {
    if (then) type(then);
    else f().key("a", true), f().copy(true);
    seen.push(layout(a.model.board));
  }
  const all = (way: "undo" | "redo") => {
    const got: object[] = [];
    while (a.can(way)) a[way](), got.push(layout(a.model.board));
    return got;
  };
  assert.deepEqual(seen[2], { ...seen[2], l: (seen[1] as { l: number }).l }, "tall still, as the longer text left it");
  assert.deepEqual(all("undo"), [seen[2], seen[1], seen[0]]);
  assert.deepEqual(all("redo"), [seen[1], seen[2], seen[3]]);
});

test("#640 typing that is not taken back keeps the lane grown, and its step's undo gives it all back", () => {
  const { a, type } = opened(full()), before = structuredClone(a.model.board);
  a.beginEdit("a");
  type(LINES);
  const grown = structuredClone(a.model.board);
  a.endEditing();
  assert.deepEqual([a.model.board, a.model.undos.length], [grown, 1]);
  a.undo();
  assert.deepEqual(a.model.board, before);
});

test("#640 an edit whose text ends as it began leaves no step, by whichever way: ⌫, or a new card left empty; one of the notes alone leaves the lane as it was", () => {
  const { a, type } = opened(full()), before = structuredClone(a.model.board);
  a.beginEdit("a");
  type(LINES);
  for (const _ of LINES) (a.view as FakeView).focused!.key("Backspace", false);
  a.endEditing();
  assert.deepEqual([a.model.board, a.model.undos.length], [before, 0]);
  a.newCard({ x: 150, y: 200 });
  type(LINES);
  a.undo();
  a.endEditing();
  assert.deepEqual([a.model.board, a.model.undos.length], [before, 0]);
  a.beginEdit("a");
  type(LINES);
  a.undo();
  a.switchSide();
  type("s");
  a.endEditing();
  assert.deepEqual([layout(a.model.board), a.model.undos.length], [layout(before), 1]);
});

let version = 9;
/** The lane made `h` high, or a card changed, by another device meanwhile. */
function theirs({ store, binding }: ReturnType<typeof opened>, ...changes: ({ h: number } | { id: string } & Partial<Card>)[]) {
  const board = store.boards()[0]!.id, b = store.board(board);
  version++;
  store.merge(changes.map((c) => "h" in c
    ? { id: "l", version, record: laneRecord({ ...b.lanes[0]!, h: c.h }, board) }
    : { id: c.id, version, record: cardRecord({ ...R.card(b, c.id)!, ...c }, board, store.orders(board)[c.id]!) }));
  binding.pull();
}

test("#640 the height another device gave the lane meanwhile stays, and so does the place it gave a card", () => {
  for (const steps of [["undo"], ["undo", "redo", "undo"]] as const) for (const h of [264, 600, 960]) for (const flushed of [false, true]) {
    const o = opened(full()), { a, type, stored } = o;
    a.beginEdit("a");
    type(LINES);
    if (flushed) stored();
    theirs(o, { h }, { id: "loose", x: 600, y: 48 });
    for (const s of steps) a[s](), stored();
    a.endEditing();
    const what = `${steps} ${h} ${flushed}`, end = { a: 72, b: 144, loose: 48, l: h };
    assert.deepEqual([layout(stored()), a.model.undos.length], [end, 0], what);
    assert.deepEqual([layout(a.model.board), R.card(a.model.board, "loose")!.x], [end, 600], what);
  }
});

test("#640 what another device gave a lane or a card and took back before the ⌘Z, or before a plain key, stays taken back", () => {
  const place = { id: "loose", x: 600, y: 48 }, far = { id: "loose", x: 900, y: 96 };
  for (const typed of ["s", LINES]) for (const end of ["undo", "key"]) for (const to of ["as it began", "as shown here"]) for (const [what, first, second] of [["lane", { h: 600 }, { h: 960 }], ["card", place, far]] as const) {
    const o = opened(full()), { a, type, stored } = o;
    a.beginEdit("a");
    type(typed);
    const b = to === "as it began" ? full() : stored(), loose = R.card(b, "loose")!;
    stored();
    theirs(o, first);
    theirs(o, second);
    theirs(o, what === "lane" ? { h: b.lanes[0]!.h } : { id: "loose", x: loose.x, y: loose.y });
    if (end === "undo") a.undo();
    else type("k");
    a.endEditing();
    const at = (b: Board) => [layout(b), R.card(b, "loose")!.x], alone = opened(full());
    if (end === "key") alone.a.beginEdit("a"), alone.type(typed + "k"), alone.a.endEditing();
    const want = at(alone.a.model.board), name = `${what} ${JSON.stringify(typed)} ${end}, ${to}`;
    assert.deepEqual([at(stored()), at(a.model.board)], [want, want], name);
  }
});

test("#640 the height another device gave the lane stays after this one grew it past that and another change came in", () => {
  const o = opened(full()), { a, type, stored } = o;
  a.beginEdit("a");
  type("\n1");
  stored();
  theirs(o, { h: 264 });
  type(LINES);
  stored();
  theirs(o, { id: "b", text: "why" });
  a.undo();
  a.endEditing();
  assert.deepEqual([layout(stored()).l, a.model.board.lanes[0]!.h], [264, 264]);
});

test("#640 typing kept leaves a lane as high as another device made it meanwhile", () => {
  for (const flushed of [false, true]) {
    const o = opened(full()), { a, type, stored } = o;
    a.beginEdit("a");
    type(LINES);
    if (flushed) stored();
    theirs(o, { h: 960 });
    a.endEditing();
    assert.deepEqual([a.model.board.lanes[0]!.h, layout(stored())], [960, layout(a.model.board)], `flushed ${flushed}`);
  }
});

test("#640 a lane both devices grew by a line stays as high as the other's card needs, on both", () => {
  const o = opened(full()), { a, type, stored } = o;
  a.beginEdit("a");
  type("\n1");
  theirs(o, { h: 240 }, { id: "b", text: "y\n1" });
  a.undo();
  a.endEditing();
  const other = stored();
  R.gravity(other, (id) => fakeHeight(R.card(other, id)?.text));
  assert.deepEqual([layout(a.model.board), layout(other)], [{ a: 72, b: 144, loose: 264, l: 240 }, { a: 72, b: 144, loose: 264, l: 240 }]);
});

test("#640 ⌘Z while another writes a new card in the lane leaves theirs, the cards and the lane as if nothing had been typed, whenever theirs is done", () => {
  /** Edits a card that stood there, one made below theirs, or the first after making one there; → what shows and is stored as it goes. */
  const play = (h: number, mine: "stood" | "made" | "stood, one made", done: "before ⌘Z" | "after ⌘Z" | "after the edit", typed: boolean) => {
    const o = opened({ cards: full().cards.slice(0, 2), lanes: [{ ...full().lanes[0]!, h }] }), { a, store, binding, type, stored } = o, over = new Map<string, Fields>(), board = store.boards()[0]!.id;
    binding.shown = a.view.shown = () => overlaid(a.model.board, over);
    binding.restack = a.model.restack = (b) => R.gravity(b, (id) => fakeHeight(R.card(b, id)?.text), a.model.beside);
    const t = card("t", 216, "t");
    over.set("t", { kind: "card", pos: [t.x, t.y], text: "t" });
    const finish = () => {
      over.clear();
      store.merge([{ id: "t", version: ++version, record: cardRecord(t, board, "zz") }]);
      binding.pull();
      binding.held();
    };
    const seen: object[] = [], look = () => {
      const b = a.view.shown(), rs = b.cards.map((c) => a.view.rectOf(c));
      const name = (id: string) => (id.length === 1 ? id : "m");
      seen.push({
        shown: Object.fromEntries([...b.cards.map((c) => [name(c.id), c.y] as const), ["lane", b.lanes[0]!.h]].sort()),
        stored: Object.fromEntries([...stored().cards.map((c) => [name(c.id), c.y] as const), ["lane", stored().lanes[0]!.h]].sort()),
        clear: rs.every((r, i) => rs.slice(i + 1).every((q) => !R.intersects(r, q))),
      });
    };
    if (mine !== "stood") a.newCard({ x: 144, y: 200 });
    if (mine === "stood, one made") type("m"), a.endEditing();
    if (mine !== "made") a.beginEdit("a");
    look();
    if (typed) type(LINES);
    stored();
    if (done === "before ⌘Z") finish();
    if (typed) a.undo();
    look();
    if (mine === "made") type("m");
    if (done === "after ⌘Z") finish();
    a.endEditing();
    if (done === "after the edit") look(), finish();
    look();
    return seen;
  };
  for (const h of [216, 720]) for (const mine of ["stood", "made", "stood, one made"] as const) for (const done of ["before ⌘Z", "after ⌘Z", "after the edit"] as const) {
    const what = `${h}, ${mine}, theirs done ${done}`, got = play(h, mine, done, true);
    assert.deepEqual(got, play(h, mine, done, false), what);
    assert.ok((got.at(-1) as { clear: boolean }).clear, `${what}: ${JSON.stringify(got)}`);
  }
});
