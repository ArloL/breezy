import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../sync/store.ts";
import { Model } from "../model.ts";
import { Binding } from "../binding.ts";
import { cardRecord } from "../sync/records.ts";
import { settle } from "./helpers/store.ts";
import type { Board, Card } from "../types.ts";

const card = (id: string, y: number, text = "x"): Card => ({ id, x: 0, y, w: 240, text, color: 1 });

function opened(cards: Card[]) {
  const store = new Store();
  const id = store.createBoard("B", { cards, lanes: [] });
  settle(store);
  const model = new Model(store.board(id));
  const binding = new Binding(store, model, id, () => {});
  model.onChange = () => binding.changed();
  model.onCancel = () => binding.cancelling();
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

test("typing on in a card whose text another device changed meanwhile keeps both texts", () => {
  // row F4: this device was offline or asleep with the card open, so nothing held it, and the other's edit was in
  // before this one's network came back
  for (const typedAway of [true, false]) {
    const { store, id, model, binding } = opened([card("a", 0)]);
    model.begin();
    if (typedAway) model.update((b) => (b.cards[0].text = "x mine"));
    binding.flush();
    store.merge([{ id: "a", version: 2, record: { ...store.state.records.a.current, text: "x theirs" } }]);
    binding.pull();
    model.update((b) => (b.cards[0].text = "x mine, typed on"));
    model.end("Edit Card");
    binding.flush();
    const texts = store.board(id).cards.map((c) => c.text);
    assert.ok(texts.includes("x mine, typed on"), `mine: ${JSON.stringify(texts)}`);
    assert.ok(texts.includes("x theirs"), `theirs, ${typedAway ? "" : "nothing "}typed while away: ${JSON.stringify(texts)}`);
  }
});

test("typing on in a card another device deleted meanwhile keeps the typed text", () => {
  // row F4, as above; a card both held and deleted at once keeps its changed text in a copy, as mergeRecord has it
  for (const typedAway of [true, false]) {
    const { store, id, model, binding } = opened([card("a", 0)]);
    model.begin();
    if (typedAway) model.update((b) => (b.cards[0].text = "x mine"));
    binding.flush();
    store.merge([{ id: "a", version: 2, record: { format: 1, kind: "card", deleted: true } }]);
    binding.pull();
    model.update((b) => (b.cards[0].text = "x mine, typed on"));
    model.end("Edit Card");
    binding.flush();
    const texts = store.board(id).cards.map((c) => c.text);
    assert.ok(texts.includes("x mine, typed on"), `${typedAway ? "" : "nothing "}typed while away: ${JSON.stringify(texts)}`);
  }
});

test("typing on in a card changed elsewhere goes on in the merge's copy, shown beside it once the edit ends", () => {
  const { store, id, model, binding } = opened([card("a", 0), card("b", 400, "other")]);
  model.begin();
  model.update((b) => (b.cards[0].text = "x mine"));
  binding.flush();
  store.merge([{ id: "a", version: 2, record: { ...store.state.records.a.current, text: "x theirs" } }]);
  binding.pull();
  model.update((b) => (b.cards[0].text = "x mine, typed on"));
  binding.flush();
  model.update((b) => (b.cards[0].text = "x mine, typed on and on"));
  model.end("Edit Card");
  const shown = (b: Board) => b.cards.map((c) => [c.text, c.x, c.y]).sort();
  const expected = [["other", 0, 400], ["x mine, typed on and on", 24, 24], ["x theirs", 0, 0]];
  assert.deepEqual(shown(store.board(id)), expected);
  assert.deepEqual(shown(model.board), expected);
  model.begin();
  model.update((b) => (b.cards.find((c) => c.text === "x theirs")!.text = "x theirs, mine too"));
  model.end("Edit Card");
  binding.flush();
  assert.ok(store.board(id).cards.some((c) => c.id === "a" && c.text === "x theirs, mine too"), "diverted no longer");
});

test("typing on in a copy another device changed or deleted meanwhile keeps every text", () => {
  for (const deleted of [true, false]) {
    const { store, id, model, binding } = opened([card("a", 0)]);
    model.begin();
    model.update((b) => (b.cards[0].text = "x mine"));
    binding.flush();
    store.merge([{ id: "a", version: 2, record: { ...store.state.records.a.current, text: "x theirs" } }]);
    binding.pull();
    model.update((b) => (b.cards[0].text = "x mine, typed on"));
    binding.flush();
    settle(store, 3);
    const copy = binding.diverted.get("a")!;
    const theirs = deleted ? { format: 1, kind: "card", deleted: true } : { ...store.state.records[copy].current, text: "x mine, theirs" };
    store.merge([{ id: copy, version: 4, record: theirs }]);
    binding.pull();
    model.update((b) => (b.cards[0].text = "x mine, typed on and on"));
    model.end("Edit Card");
    binding.flush();
    const texts = store.board(id).cards.map((c) => c.text).sort();
    assert.deepEqual(texts, deleted ? ["x mine, typed on and on", "x theirs"] : ["x mine, theirs", "x mine, typed on and on", "x theirs"]);
  }
});

test("keys typed into a card another device took meanwhile go to a copy, whether the edit ends or is cancelled", () => {
  // this device came back to its open card after its hold lapsed; the other device opened the card and holds it,
  // and its hold, once refused here, cancels the edit
  for (const typedOn of [false, true]) {
    for (const cancelled of [false, true]) {
      const { store, id, model, binding } = opened([card("a", 0)]);
      binding.taken = () => new Set(["a"]);
      model.begin();
      model.update((b) => (b.cards[0].text = "x mine"));
      binding.flush();
      const typed = typedOn ? "x mine, typed on" : "x mine";
      if (typedOn) model.update((b) => (b.cards[0].text = typed));
      if (cancelled) model.cancel();
      else model.end("Edit Card");
      binding.flush();
      const shown = (b: Board) => b.cards.map((c) => [c.id === "a" ? "a" : "copy", c.text, c.x, c.y]).sort();
      const expected = [["a", "x", 0, 0], ["copy", typed, 24, 24]];
      const what = `${typedOn ? "typed on" : "first keys"}, ${cancelled ? "cancelled" : "ended"}`;
      assert.deepEqual(shown(store.board(id)), expected, what);
      assert.deepEqual(shown(model.board), expected, what);
    }
  }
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
  binding.typing = () => true;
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
  binding.typing = () => true;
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
  binding.typing = () => typing;
  model.begin();
  model.update((b) => b.cards.push(card("n", 96, "")));
  typing = true;
  model.update((b) => (b.cards[1].text = "c7"));
  assert.equal(store.board(id).cards.find((c) => c.id === "n")?.text, "c7");
});

test("a drag is written 300 ms after it pauses, not while it moves", (t) => {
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
