import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../sync/store.ts";
import { Model } from "../model.ts";
import { Binding } from "../binding.ts";
import { cardRecord, laneRecord } from "../sync/records.ts";
import { settle } from "./helpers/store.ts";
import * as R from "../rules.ts";
import type { Board, Card } from "../types.ts";

const card = (id: string, y: number, text = "x"): Card => ({ id, x: 0, y, w: 240, text, color: 1 });

function opened(cards: Card[]) {
  const store = new Store();
  const id = store.createBoard("B", { cards, lanes: [] });
  settle(store);
  const model = new Model(store.board(id));
  const binding = new Binding(store, model, id, () => {});
  model.onChange = () => binding.changed();
  return { store, id, model, binding };
}

test("a merge during a gesture waits and keeps the typed text", () => {
  const { store, id, model, binding } = opened([card("a", 0)]);
  model.begin();
  model.update((b) => (b.cards[0].text = "typed"));
  store.merge([{ id: "n", version: 2, record: cardRecord(card("n", 96, "new"), id, "z") }]);
  binding.pull();
  assert.equal(model.board.cards.length, 1);
  model.end("Edit Card");
  assert.deepEqual(model.board.cards.map((c) => c.text), ["typed", "new"]);
  assert.equal(store.board(id).cards[0].text, "typed");
  model.undo();
  assert.deepEqual(model.board.cards.map((c) => c.text), ["x", "new"]);
});

test("a flush cut short, as Firefox does as a tab closes, is written by the next once told", () => {
  const { store, id, model, binding } = opened([card("a", 0)]), { apply } = store;
  store.apply = () => { throw new Error("cut short"); };
  model.begin();
  model.update((b) => (b.cards[0].text = "typed"));
  assert.throws(() => binding.flush(), /cut short/);
  store.apply = apply;
  binding.resume();
  assert.equal(binding.flush(), true);
  assert.equal(store.board(id).cards[0].text, "typed");
  binding.resume();
  assert.equal(binding.flush(), false);
});

/** What a board shows of each card, a copy's id aside. */
const shown = (b: Board, id = "a") => b.cards.map((c) => [c.id === id ? id : "copy", c.text, c.notes ?? "", c.x, c.y]).sort();

/** As `opened`, with card `edit` open for typing until the binding ends the edit. */
function editing(cards: Card[], edit = "a") {
  const o = opened(cards);
  let open: string | null = edit, kept: boolean | null = null;
  o.binding.editing = () => open;
  o.binding.blocked = (b, copy) => {
    open = null;
    kept = copy;
    o.model.cancel(b);
  };
  o.model.begin();
  const type = (text: string) => o.model.update((b) => (b.cards.find((c) => c.id === edit)!.text = text));
  return { ...o, type, open: () => open, kept: () => kept };
}

test("the edit of a card another device changed or deleted meanwhile ends, what was typed in one copy", () => {
  // row F4: this device was offline or asleep with the card open, so nothing held it
  for (const deleted of [false, true]) {
    for (const typed of [false, true]) {
      const { store, id, model, binding, type, open, kept } = editing([card("a", 0)]);
      if (typed) type("x mine");
      binding.flush();
      store.merge([{ id: "a", version: 2, record: deleted ? { format: 1, kind: "card", deleted: true } : { ...store.state.records.a.current, text: "x theirs" } }]);
      binding.pull();
      const expected = [...(deleted ? [] : [["a", "x theirs", "", 0, 0]]), ...(typed ? [["copy", "x mine", "", deleted ? 0 : 264, 0]] : [])];
      const what = `${deleted ? "deleted" : "changed"}, ${typed ? "" : "nothing "}typed`;
      assert.equal(open(), null, what);
      assert.equal(kept(), typed, `${what}: whether it is told of a copy`);
      assert.equal(model.canUndo, false, what);
      assert.deepEqual(shown(model.board), expected, what);
      assert.deepEqual(shown(store.board(id)), expected, what);
    }
  }
});

test("the edit of a card another device holds ends, what was typed in one copy", () => {
  // flushed before the hold was known, after, or both
  for (const typed of [[], ["x mine"], ["x mi", "x mine"]]) {
    for (const flushed of [false, true]) {
      const { store, id, model, binding, type, open, kept } = editing([card("a", 0)]);
      for (const text of typed) {
        type(text);
        if (flushed) binding.flush();
        binding.taken = () => new Set(["a"]);
      }
      binding.taken = () => new Set(["a"]);
      binding.held();
      binding.flush();
      const expected = [["a", "x", "", 0, 0], ...(typed.length ? [["copy", "x mine", "", 264, 0]] : [])];
      assert.equal(open(), null);
      assert.equal(kept(), typed.length > 0, "whether it is told of a copy");
      assert.deepEqual(shown(model.board), expected);
      assert.deepEqual(shown(store.board(id)), expected);
      assert.deepEqual(store.pending().map((p) => p.id).includes("a"), false, "nothing to push over theirs");
    }
  }
});

test("a new card pushed as it was typed into, then taken by another device, keeps what was typed on in a copy", () => {
  // #516, 1
  const { store, id, model, binding } = opened([]);
  model.begin();
  model.update((b) => b.cards.push(card("n", 0, "n")));
  binding.editing = () => "n";
  binding.blocked = (b) => model.cancel(b);
  binding.flush();
  settle(store, 2);
  model.update((b) => (b.cards[0].text = "n, typed on"));
  binding.taken = () => new Set(["n"]);
  binding.held();
  binding.flush();
  for (const b of [store.board(id), model.board]) assert.deepEqual(shown(b, "n"), [["copy", "n, typed on", "", 264, 0], ["n", "n", "", 0, 0]]);
});

test("undo and redo leave a card someone else holds as it is, in the store and on the board", () => {
  // #516, 2
  const { store, id, model, binding } = opened([card("a", 0)]);
  model.perform("Edit Card", (b) => (b.cards[0].text = "x mine"));
  binding.flush();
  binding.taken = () => new Set(["a"]);
  for (const step of [() => model.undo(), () => model.redo()]) {
    step();
    binding.flush();
    for (const b of [store.board(id), model.board]) assert.deepEqual(shown(b), [["a", "x mine", "", 0, 0]]);
  }
});

test("both sides typed while another device changed the front and holds the card are kept in one copy", () => {
  const { store, id, model, binding, type } = editing([card("a", 0)]);
  type("x mine");
  model.update((b) => (b.cards[0].notes = "mine"));
  binding.flush();
  binding.taken = () => new Set(["a"]);
  store.merge([{ id: "a", version: 2, record: { ...store.state.records.a.base!, text: "x theirs" } }]);
  binding.pull();
  for (const b of [store.board(id), model.board]) assert.deepEqual(shown(b), [["a", "x theirs", "", 0, 0], ["copy", "x mine", "mine", 264, 0]]);
});

test("the push of a card set aside, its answer lost, is not taken back once the server names it", () => {
  const { store, id, binding, type } = editing([card("a", 0)]);
  type("x mi");
  binding.flush();
  const sent = store.state.records.a.current;
  store.sending(new Map([["a", sent]]));
  type("x mine");
  binding.taken = () => new Set(["a"]);
  binding.held();
  store.merge([{ id: "a", version: 2, record: sent }]);
  assert.deepEqual(shown(store.board(id)), [["a", "x mi", "", 0, 0], ["copy", "x mine", "", 264, 0]]);
  assert.equal(store.pending().some((p) => p.id === "a"), false);
});

test("an edit goes on while others change other cards, or where its own stands", () => {
  const { store, id, model, binding, type, open } = editing([card("a", 0), card("b", 400)]);
  type("x mine");
  binding.flush();
  binding.taken = () => new Set(["b"]);
  binding.held();
  store.merge([{ id: "a", version: 2, record: { ...store.state.records.a.base!, color: 3 } }, { id: "b", version: 3, record: { ...store.state.records.b.current, text: "theirs" } }]);
  binding.pull();
  assert.equal(open(), "a");
  type("x mine, typed on");
  model.end("Edit Card");
  assert.deepEqual(store.board(id).cards.map((c) => [c.id, c.text, c.color]).sort(), [["a", "x mine, typed on", 3], ["b", "theirs", 1]]);
});

test("restacking a merge is shown but not written", () => {
  const { store, id, model, binding } = opened([card("a", 0)]);
  binding.restack = (b: Board) => b.cards.forEach((c) => (c.y += 24));
  store.merge([{ id: "a", version: 2, record: { ...store.state.records.a.current, color: 3 } }]);
  binding.pull();
  assert.equal(model.board.cards[0].y, 24);
  assert.equal(model.board.cards[0].color, 3);
  binding.flush();
  assert.equal(store.board(id).cards[0].y, 0);
  assert.deepEqual(store.pending(), []);
});

test("local edits reach the store field by field", () => {
  const { store, id, model, binding } = opened([card("a", 0)]);
  store.merge([{ id: "a", version: 2, record: { ...store.state.records.a.current, text: "theirs" } }]);
  model.perform("Colour", (b) => (b.cards[0].color = 3));
  binding.flush();
  assert.equal(store.board(id).cards[0].text, "theirs");
  assert.equal(store.board(id).cards[0].color, 3);
});

test("changes to items others hold are not written", () => {
  const { store, id, model, binding } = opened([card("a", 0), card("b", 96)]);
  binding.taken = () => new Set(["b"]);
  model.perform("Move", (b) => {
    b.cards[0].x = 48;
    b.cards[1].x = 480;
  });
  binding.flush();
  assert.equal(store.board(id).cards.find((c) => c.id === "a")!.x, 48);
  assert.equal(store.board(id).cards.find((c) => c.id === "b")!.x, 0);
});

test("undoing a delete brings the card back to the store, to be pushed", () => {
  const { store, id, model, binding } = opened([card("a", 0)]);
  model.perform("Delete", (b) => (b.cards = []));
  binding.flush();
  assert.equal(store.board(id).cards.length, 0);
  // the delete went to the server
  settle(store, 2);
  model.undo();
  binding.flush();
  assert.deepEqual(store.board(id).cards.map((c) => c.text), ["x"]);
  assert.deepEqual(store.pending().map((p) => p.id), ["a"]);
});

test("an edit to a card deleted elsewhere does not bring it back", () => {
  const { store, id, model, binding } = opened([card("a", 0)]);
  store.merge([{ id: "a", version: 2, record: { format: 1, kind: "card", deleted: true } }]);
  model.perform("Colour", (b) => (b.cards[0].color = 3));
  binding.flush();
  assert.equal(store.board(id).cards.length, 0);
});

test("undoing a delete on a board deleted since brings nothing back", () => {
  const { store, id, model, binding } = opened([card("a", 0)]);
  model.perform("Delete", (b) => (b.cards = []));
  binding.flush();
  store.deleteBoard(id);
  model.undo();
  binding.flush();
  assert.equal(store.state.records.a.current.deleted, true);
});

test("typing is written every 300 ms however fast the keys come, as a page may leave mid-word", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { store, id, model, binding } = opened([card("a", 0)]);
  binding.editing = () => "a";
  model.begin();
  for (let i = 1; i <= 10; i++) {
    model.update((b) => (b.cards[0].text = "y".repeat(i)));
    t.mock.timers.tick(100);
  }
  // after 1 s of a key every 100 ms, what was typed by 900 ms is in the store
  assert.equal(store.board(id).cards[0].text, "y".repeat(9));
});

test("a key typed after a pause is written at once, as a page may leave a moment later", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { store, id, model, binding } = opened([card("a", 0)]);
  binding.editing = () => "a";
  model.begin();
  model.update((b) => (b.cards[0].text = "c1"));
  assert.equal(store.board(id).cards[0].text, "c1");
  t.mock.timers.tick(100);
  model.update((b) => (b.cards[0].text = "c12"));
  assert.equal(store.board(id).cards[0].text, "c1");
  t.mock.timers.tick(200);
  assert.equal(store.board(id).cards[0].text, "c12");
  t.mock.timers.tick(1000);
  model.update((b) => (b.cards[0].text = "c123"));
  assert.equal(store.board(id).cards[0].text, "c123");
});

test("the first key into a card just made is written at once, as the change that made it is not typing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { store, id, model, binding } = opened([card("a", 0)]);
  let typing = false;
  binding.editing = () => (typing ? "n" : null);
  model.begin();
  model.update((b) => b.cards.push(card("n", 96, "")));
  typing = true;
  model.update((b) => (b.cards[1].text = "c7"));
  assert.equal(store.board(id).cards.find((c) => c.id === "n")?.text, "c7");
});

test("a lane's drag is written 300 ms after it pauses, not while it moves", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { store, id, model } = opened([card("a", 0)]);
  model.begin();
  for (let i = 1; i <= 10; i++) {
    model.update((b) => (b.cards[0].x = i));
    t.mock.timers.tick(100);
  }
  assert.equal(store.board(id).cards[0].x, 0);
  t.mock.timers.tick(200);
  assert.equal(store.board(id).cards[0].x, 10);
});

/** Lane "l" of three cards, one line each, open here, with the places merges leave: other devices lengthened "a" to
 * three lines and "b" to two, both offline, so "c" has room for only one of them. */
function merged() {
  const store = new Store();
  const lane = { id: "l", x: 0, y: 0, w: 288, h: 480, title: "L" };
  const id = store.createBoard("B", { cards: [card("a", 72), card("b", 144), card("c", 216)].map((c) => ({ ...c, x: 24 })), lanes: [lane] });
  settle(store);
  const height = (b: Board, i: string) => 24 * (1 + (R.card(b, i)?.text.split("\n").length ?? 0));
  const restack = (b: Board) => R.gravity(b, (i) => height(b, i));
  const model = new Model(store.board(id));
  const binding = new Binding(store, model, id, restack);
  model.onChange = () => binding.changed();
  const theirs = (i: string, version: number, fields: object) => ({ id: i, version, record: { ...store.state.records[i].current, ...fields } });
  store.merge([theirs("a", 2, { text: "1\n2\n3" }), theirs("b", 3, { text: "1\n2", pos: [24, 192] }), theirs("c", 4, { pos: [24, 240] })]);
  binding.pull();
  const places = (b: Board) => b.cards.map((c) => [c.id, c.x, c.y, c.y + height(b, c.id)]);
  assert.deepEqual(places(model.board), [["a", 24, 72, 168], ["b", 24, 192, 264], ["c", 24, 288, 336]]);
  assert.deepEqual(places(store.board(id))[2], ["c", 24, 240, 288]);
  /** The board closed and opened again. */
  const reopened = () => {
    const b = store.board(id);
    restack(b);
    const model = new Model(b);
    return { model, binding: new Binding(store, model, id, restack) };
  };
  return { store, id, model, binding, theirs, places, reopened };
}

test("cards stay where a lane stacked them once it no longer does, on every device", () => {
  for (const [what, change] of [["deleted", (b: Board) => R.remove(b, new Set(["l"]))], ["made too short for c", (b: Board) => R.resizeLane(b, "l", 288, 240)]] as const) {
    for (const again of [false, true]) {
      const d = merged(), { model, binding } = again ? d.reopened() : d;
      const shown = d.places(model.board);
      model.perform("Lane", change);
      binding.flush();
      assert.deepEqual(d.places(model.board), shown, what);
      assert.deepEqual(d.places(d.store.board(d.id)), shown, what);
      assert.deepEqual(d.places(d.reopened().model.board), shown, what);
    }
  }
});

test("a change to a lane that still stacks its cards writes none of their places", () => {
  const { store, model, binding } = merged();
  model.perform("Resize Lane", (b) => R.resizeLane(b, "l", 288, 720));
  binding.flush();
  assert.deepEqual(store.pending().map((p) => p.id), ["l"]);
});

test("a card another device moved while its lane was made too short for it here goes where that one put it", () => {
  const { store, id, model, binding, theirs } = merged();
  model.begin();
  store.merge([theirs("c", 5, { pos: [960, 0] })]);
  binding.pull();
  model.update((b) => R.resizeLane(b, "l", 288, 240));
  model.end("Resize Lane");
  assert.deepEqual(R.card(store.board(id), "c")!.x, 960);
  assert.deepEqual(R.card(model.board, "c")!.x, 960);
});

/** Lane "l" of `cards`, one column stacked, open here; `theirs` merges what another device wrote. */
function lane(cards: Card[], loose: Card[] = []) {
  const store = new Store();
  const id = store.createBoard("B", { cards: [...cards.map((c) => ({ ...c, x: 24 })), ...loose], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "L" }] });
  settle(store);
  const restack = (b: Board) => R.gravity(b, (i) => 24 * (1 + R.card(b, i)!.text.split("\n").length));
  const model = new Model(store.board(id));
  const binding = new Binding(store, model, id, restack);
  let version = 1;
  const theirs = (...cards: Card[]) => {
    binding.flush();
    settle(store);
    store.merge(cards.map((c) => ({ id: c.id, version: ++version, record: { ...cardRecord(c, id, "z"), ...(store.state.records[c.id] && { order: store.state.records[c.id].current.order }) } })));
    binding.pull();
  };
  const places = (b: Board) => b.cards.map((c) => `${c.id} ${c.x} ${c.y}`).sort();
  /** What this device shows, once written the same as what another one stacks from the store. */
  const shown = () => {
    binding.flush();
    const other = store.board(id);
    restack(other);
    assert.deepEqual(places(model.board), places(other), "here against the other device");
    return places(model.board);
  };
  return { store, id, model, binding, theirs, shown };
}
const at = (id: string, y: number, text = "x"): Card => ({ ...card(id, y, text), x: 24 });

test("an undo or redo in a lane closes up around the card another device made there, as it does on that one", () => {
  const { model, theirs, shown } = lane([at("a", 72)], [{ ...card("m", 0, "1\n2\n3"), x: 480 }]);
  model.perform("Move", (b) => Object.assign(R.card(b, "m")!, { x: 24, y: 144 }));
  theirs(at("n", 264));
  model.undo();
  assert.deepEqual(shown(), ["a 24 72", "m 480 0", "n 24 144"]);
  model.redo();
  assert.deepEqual(shown(), ["a 24 72", "m 24 144", "n 24 264"]);
});

test("an undo takes back a card, or its move, that only the lane's stacking has pushed on since", () => {
  for (const [what, change, back] of [
    ["New Card", (b: Board) => b.cards.push(at("m", 144)), []],
    ["Move", (b: Board) => Object.assign(R.card(b, "m")!, { x: 24, y: 144 }), ["m 480 0"]],
  ] as const) {
    const { model, theirs, shown } = lane([at("a", 72)], what === "Move" ? [{ ...card("m", 0), x: 480 }] : []);
    model.perform(what, change);
    theirs(at("a", 72, "x\ny"));
    assert.deepEqual(shown(), ["a 24 72", "m 24 168"]);
    model.undo();
    assert.deepEqual(shown(), ["a 24 72", ...back], what);
    model.redo();
    assert.deepEqual(shown(), ["a 24 72", "m 24 168"], what);
  }
});

test("an undo of a new order in a lane keeps to it though another device has pushed the cards far down", () => {
  const { model, theirs, shown } = lane([at("a", 72), at("b", 144), at("c", 216)]);
  model.perform("Move", (b) => ([R.card(b, "b")!.y, R.card(b, "c")!.y] = [216, 144]));
  theirs(at("a", 72, "x" + "\n".repeat(12)), at("c", 432), at("b", 504));
  assert.deepEqual(shown(), ["a 24 72", "b 24 504", "c 24 432"]);
  model.undo();
  assert.deepEqual(shown(), ["a 24 72", "b 24 432", "c 24 504"]);
});

test("an undo of a new card takes it away though another device moved it in its lane, and leaves it where that took it out (#649)", () => {
  for (const [moved, want] of [[at("m", 60), ["a 24 72"]], [{ ...card("m", 96), x: 480 }, ["a 24 72", "m 480 96"]]] as const) {
    const { model, theirs, shown } = lane([at("a", 72)]);
    model.perform("New Card", (b) => b.cards.push(at("m", 144)));
    theirs(moved);
    model.undo();
    assert.deepEqual(shown(), want);
  }
});

test("an undo with nothing changed since puts the board back as it was, a loose card in a lane too", () => {
  const { model } = lane([at("a", 72), at("b", 240)]);
  const was = structuredClone(model.board);
  model.perform("Colour", (b) => R.setColor(b, new Set(["a"]), 3));
  model.undo();
  assert.deepEqual(model.board, was);
});

/** Card q was typed in on the other device while x above it was taken out of the lane here, so its new place is not stored. */
function stale() {
  const l = lane([at("x", 72, "1\n2\n3"), at("y", 192), at("q", 264)], [{ ...card("new", 72), x: 860 }]);
  l.binding.taken = () => new Set(["q"]);
  l.model.perform("Move", (b) => {
    R.card(b, "x")!.x = 640;
    l.binding.restack(b);
  });
  assert.deepEqual(l.shown(), ["new 860 72", "q 24 144", "x 640 72", "y 24 72"]);
  assert.equal(R.card(l.store.board(l.id), "q")!.y, 264, "not written while someone else has the card");
  l.binding.taken = () => new Set();
  settle(l.store);
  return l;
}

test("a card dropped under one whose place in the lane was never stored lies there on the other device too", () => {
  const { store, model, binding, shown } = stale();
  model.perform("Move", (b) => {
    Object.assign(R.card(b, "new")!, { x: 24, y: 216 });
    binding.restack(b);
  });
  assert.deepEqual(shown(), ["new 24 216", "q 24 144", "x 640 72", "y 24 72"]);
  assert.deepEqual(store.pending().map((r) => r.id).sort(), ["new", "q"], "and nothing else is written");
});

test("a change that leaves a lane's order alone writes no place that was never stored", () => {
  const { store, model, binding, shown } = stale();
  model.perform("Colour", (b) => R.setColor(b, new Set(["y"]), 3));
  shown();
  binding.pull();
  assert.deepEqual(store.pending().map((r) => r.id), ["y"]);
});

/** Two devices on lane "l" of a, two lines high, b and c. The second typed in c while the first deleted a, so that c is
 * drawn right below b on both and stored where a pushed it. */
function loose() {
  const first = lane([at("a", 72, "1\n2"), at("b", 168), at("c", 240)]), { id } = first;
  let version = 1;
  const device = (store: Store) => {
    const model = new Model(store.board(id)), restack = (b: Board) => R.gravity(b, (i) => 24 * (1 + R.card(b, i)!.text.split("\n").length), model.beside);
    const binding = new Binding(store, model, id, restack), d = {
      store, model, binding, open: null as string | null,
      begin: (i: string) => { model.begin(); d.open = i; },
      /** Types, which is written at once. */
      type: (text: string) => { model.update((b) => (R.card(b, d.open!)!.text = text, restack(b))); binding.flush(); },
      end: () => { d.open = null; model.end("Edit Card"); binding.flush(); },
      /** The lane's cards from its top, as shown here, or as the board opened again shows them. */
      order: (b = model.board) => b.cards.toSorted((p, q) => p.y - q.y).map((c) => c.id).join(""),
      again: () => { const b = store.board(id); restack(b); return d.order(b); },
    };
    binding.editing = () => d.open;
    return d;
  };
  const other = new Store();
  other.merge(Object.entries(first.store.state.records).map(([id, r]) => ({ id, version, record: r.current })));
  const x = device(first.store), y = device(other);
  x.binding.taken = () => new Set(y.open ? [y.open] : []);
  y.binding.taken = () => new Set(x.open ? [x.open] : []);
  /** What each writes goes to the other; → the ids written. */
  const sync = () => [[x, y], [y, x]].flatMap(([from, to]) => {
    const sent = from.store.pending();
    for (const p of sent) {
      from.store.accepted(p.id, ++version, p.record);
      to.store.merge([{ id: p.id, version, record: p.record }]);
    }
    if (sent.length) to.binding.pull();
    to.binding.held();
    return sent.map((p) => p.id);
  });
  y.begin("c");
  y.type("typed");
  sync();
  x.model.perform("Delete", (b) => { R.remove(b, new Set(["a"])); x.binding.restack(b); });
  x.binding.flush();
  sync();
  y.end();
  assert.deepEqual(sync(), [], "an edit of a card made before writes no places at its end");
  for (const d of [x, y]) assert.deepEqual([R.card(d.model.board, "c")!.y, R.card(d.store.board(id), "c")!.y], [144, 240], "drawn and stored");
  return { x, y, sync };
}

test("a card written last in a lane stays last on both devices, though the one above it was never stored where it is drawn", () => {
  for (const by of ["x", "y"] as const) {
    const all = loose(), { x, y, sync } = all, d = all[by];
    d.model.begin();
    d.model.update((b) => b.cards.push(at("n", 216, "")));
    d.open = "n";
    d.type("last");
    sync();
    d.end();
    const sent = sync();
    for (const e of [x, y]) assert.deepEqual([e.order(), e.again()], ["bcn", "bcn"], by);
    assert.deepEqual(sent, ["c"], `${by}: the place left behind, and nothing back from the other device`);
    // nor does a rest, or another edit, write any more
    for (const e of [x, y]) e.binding.flush();
    assert.deepEqual(sync(), [], by);
    d.begin("n");
    d.end();
    assert.deepEqual(sync(), [], `${by}: opened, nothing typed`);
  }
});

test("a new card closed with nothing typed writes no place of the cards around it, though a place in its lane was never stored", () => {
  const { x, sync } = loose();
  x.model.begin();
  x.model.update((b) => b.cards.push(at("n", 216, "")));
  x.open = "n";
  x.binding.flush();
  x.open = null;
  x.model.cancel();
  x.binding.flush();
  assert.deepEqual(sync(), ["n"], "the card made and taken back alone");
});

test("a long text put at a stroke into a card at a full lane's end is in the lane on both devices, and undone and redone in one step", () => {
  for (const [id, want] of [["z", ["a 24 72", "y 24 624", "z 24 696"]], ["y", ["a 24 72", "y 24 624", "z 24 960"]]] as const) {
    const { store, id: b, model, binding, theirs, shown } = lane([at("a", 72, "x" + "\n".repeat(20)), at("y", 624), at("z", 696)]);
    model.perform("Edit Card", (b) => {
      R.setText(b, id, "x" + "\n".repeat(11));
      binding.restack(b);
    });
    const end = () => (shown(), [model.board.lanes[0].h, store.board(b).lanes[0].h]);
    assert.deepEqual([shown(), end()], [want, [1032, 1032]], id);
    model.undo();
    assert.deepEqual([shown(), end()], [["a 24 72", "y 24 624", "z 24 696"], [720, 720]], `${id} undone`);
    model.redo();
    assert.deepEqual([shown(), end()], [want, [1032, 1032]], `${id} redone`);
    theirs(at("a", 72, "x" + "\n".repeat(24)));
    assert.deepEqual([shown(), model.board.lanes[0].h], [want.map((p, i) => (i ? p.replace(/\d+$/, (y) => `${+y + 96}`) : p)), 1128], `${id}, the card above grown there`);
  }
});

test("a card made below one another was writing closes up once theirs is dropped, and stays below it once it is finished, but not while typed into", () => {
  for (const ends of ["dropped", "finished"]) {
    for (const typing of [false, true]) {
      const { store, id, model, binding } = opened([]);
      const theirs = card("t", 72), heights = () => 48;
      let shown: Card[] = [theirs];
      store.merge([{ id: "l", version: 5, record: laneRecord({ id: "l", x: -24, y: 0, w: 288, h: 720, title: "L" }, id) }]);
      binding.restack = model.restack = (b) => R.gravity(b, heights, model.beside);
      binding.shown = () => ({ cards: [...model.board.cards, ...shown.filter((c) => !R.card(model.board, c.id))], lanes: model.board.lanes });
      binding.pull();
      model.beside = R.beside(binding.shown(), model.board, heights);
      model.begin();
      let mine!: string;
      model.update((b) => (mine = R.placeCard(b, 0, 300, 120, heights, model.beside)));
      const y = () => R.card(model.board, mine)!.y;
      if (!typing) model.end("New Card");
      binding.flush();
      binding.held();
      assert.equal(y(), 144);
      if (ends === "finished") {
        store.merge([{ id: "t", version: 9, record: cardRecord(theirs, id, "z") }]);
        binding.pull();
      }
      shown = [];
      binding.held();
      if (typing) assert.equal(y(), 144, "while typed into");
      if (typing) model.end("New Card");
      assert.equal(y(), ends === "dropped" ? 72 : 144, `${ends}, ${typing}`);
      assert.deepEqual(model.beside.cards, []);
      const other = store.board(id);
      R.gravity(other, heights);
      assert.equal(R.card(other, mine)!.y, y(), "as the other device stacks it");
    }
  }
});
