import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, type Sight } from "../account.ts";
import type { Op } from "../hub.ts";

/** A board as one sees it: each card's id, front and back. */
const sight = (cards: Record<string, string | [string, string]>, selection: string[] = []): Sight => ({
  board: "b", selection, cards: Object.entries(cards).map(([id, t]) => ({ id, text: [t].flat()[0], notes: [t].flat()[1] ?? "" })),
});
/** An account of `acts`, each by whom, what they did, and what they saw before and after. */
const after = (...acts: [number, Op, Sight, Sight][]) => {
  const a = new Account();
  for (const [dev, op, before, now] of acts) a.did(dev, op, before, now, op.op === "addCard" ? now.cards.at(-1)!.id : null, 0);
  return a;
};
const lost = (a: Account, there: Sight = sight({})) => {
  const l = a.lost([there]);
  return [...l.cards.map((c) => c.card), ...l.words.map((w) => w.text)];
};

const none = sight({}), one = sight({ c: "one" });
const make: [number, Op, Sight, Sight] = [0, { op: "newCard", x: 0, y: 0, text: "one" }, none, one];
const write = (dev: number, text: string, before: Sight, now: Sight, back = false): [number, Op, Sight, Sight] => [dev, { op: "type", n: 0, text, back }, before, now];
const del = (dev: number, before = one): [number, Op, Sight, Sight] => [dev, { op: "delete", n: 0, count: 1 }, before, none];
const undo = (dev: number, before: Sight, now: Sight): [number, Op, Sight, Sight] => [dev, { op: "undo" }, before, now];
const redo = (dev: number, before: Sight, now: Sight): [number, Op, Sight, Sight] => [dev, { op: "redo" }, before, now];

test("a card and its words that nobody let go must be there", () => {
  assert.deepEqual(lost(after(make)), ["c", "one"]);
  assert.deepEqual(lost(after(make), one), []);
  assert.deepEqual(lost(after([0, { op: "addCard", x: 0, y: 0 }, none, sight({ c: "" })])), ["c"]);
});

test("either may delete it, by the key only what is selected", () => {
  assert.deepEqual(lost(after(make, del(0))), []);
  assert.deepEqual(lost(after(make, del(1))), []);
  const key: Op = { op: "key", key: "Backspace" };
  assert.deepEqual(lost(after(make, [1, key, sight({ c: "one" }, ["c"]), none])), []);
  assert.deepEqual(lost(after(make, [1, key, one, none])), ["c", "one"]);
});

test("a deletion takes no other card along, and none that stays, as another holds it", () => {
  const two = sight({ c: "one", d: "two" });
  const a = after(make, [0, { op: "newCard", x: 0, y: 0, text: "two" }, one, two], [0, { op: "delete", n: 0, count: 1 }, two, none]);
  assert.deepEqual(lost(a), ["d", "two"]);
  assert.deepEqual(lost(after(make, [1, { op: "delete", n: 0, count: 1 }, one, one])), ["c", "one"]);
  // gone at first, then back as its holder's
  assert.deepEqual(lost(after(make, del(1), write(1, "", one, one))), ["c", "one"]);
});

test("a deletion undone counts no longer", () => {
  assert.deepEqual(lost(after(make, del(0), undo(0, none, one))), ["c", "one"]);
  assert.deepEqual(lost(after(make, del(0), undo(0, none, one), redo(0, one, none))), []);
});

test("words a deletion or another's writing did not see stay, on the card or its twin", () => {
  const two = sight({ c: "two" });
  assert.deepEqual(lost(after(make, write(0, "two", one, two), del(1))), ["two"]);
  assert.deepEqual(lost(after(make, write(0, "two", one, two), del(1)), sight({ twin: "two" })), []);
  assert.deepEqual(lost(after(make, write(0, "two", one, two), write(1, "three", one, sight({ c: "three" }))), sight({ c: "three" })), ["two"]);
  assert.deepEqual(lost(after(make, write(0, "two", one, two), write(1, "three", two, sight({ c: "three" }))), sight({ c: "three" })), []);
});

test("writing on one side lets go nothing of the other", () => {
  const both = sight({ c: ["one", "back"] });
  assert.deepEqual(lost(after(make, write(1, "back", one, both, true)), one), ["back"]);
  assert.deepEqual(lost(after(make, write(1, "back", one, both, true), write(1, "", both, sight({ c: ["", "back"] })))), ["c", "back"]);
});

test("a card closed empty may go", () => {
  assert.deepEqual(lost(after(make, write(0, "", one, none))), []);
  // but none with words on its back
  const both = sight({ c: ["one", "back"] });
  assert.deepEqual(lost(after(make, write(0, "back", one, both, true), write(0, "", both, none))), ["c", "back"]);
});

test("undoing the making lets it go, once and by its maker only, and not once another wrote on it", () => {
  assert.deepEqual(lost(after(make, undo(0, one, none))), []);
  assert.deepEqual(lost(after(make, undo(0, one, none), redo(0, none, one))), ["c", "one"]);
  assert.deepEqual(lost(after(make, undo(1, one, none))), ["c", "one"]);
  const two = sight({ c: "two" });
  assert.deepEqual(lost(after(make, write(1, "two", one, two), undo(0, two, none))), ["c", "two"]);
});

test("what one may not write on takes no words", () => {
  assert.deepEqual(lost(after(make, write(1, "two", one, one)), one), []);
  // but ones taken and dropped at once are lost
  assert.deepEqual(lost(after(make, write(1, "two", one, sight({ c: "" }))), sight({ c: "" })), ["two"]);
});
