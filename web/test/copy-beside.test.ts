// Where the copy of a card changed on two devices goes, the cases in BreezyKit/Tests/Fixtures/copy-beside.json, which
// BreezyKit's CopyBesideTests play too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../sync/store.ts";
import { cardRecord, deletedRecord } from "../sync/records.ts";
import { gravity } from "../rules.ts";
import { fixture } from "./helpers/fixture.ts";
import { settle } from "./helpers/store.ts";
import type { Card } from "../types.ts";

type Cards = { [id: string]: [number, number, string] };
const list = (cards: Cards = {}) => Object.entries(cards).map(([id, [x, y, text]]): Card => ({ id, x, y, w: 240, text, color: 1 }));

for (const c of fixture("copy-beside.json")) test(`the copy of a card two changed, ${c.name}`, () => {
  const s = new Store();
  const lanes = (c.lanes ?? []).map(([x, y, w, h]: number[], i: number) => ({ id: `l${i}`, x, y, w, h, title: "" }));
  const id = s.createBoard("Trip", { cards: list(c.cards), lanes });
  settle(s);
  s.apply({ a: { fields: { text: "mine" } } });
  const theirs = c.theirs?.deleted ? deletedRecord("card") : { ...s.state.records.a.base, text: "theirs", ...c.theirs };
  // what else came with it, after it
  s.merge([{ id: "a", version: 2, record: theirs }, ...list(c.others).map((o) => ({ id: o.id, version: 2, record: cardRecord(o, id, "Z") }))]);
  const b = s.board(id), copy = b.cards.find((x) => x.text === "mine")!;
  assert.deepEqual([copy.x, copy.y], c.want);
  if (!c.column) return;
  gravity(b, () => 48);
  assert.deepEqual([...b.cards].sort((p, q) => p.y - q.y).map((x) => x.text), c.column);
});

test("two copies of one card lie clear of each other", () => {
  const s = new Store();
  const id = s.createBoard("Trip", { cards: list({ a: [0, 0, "x"] }), lanes: [] });
  settle(s);
  for (const [i, text] of ["one", "two"].entries()) {
    s.apply({ a: { fields: { text } } });
    s.merge([{ id: "a", version: i + 2, record: { ...s.state.records.a.base, text: `theirs ${i}` } }]);
  }
  assert.deepEqual(s.board(id).cards.map((c) => [c.text, c.x, c.y]).sort(), [["one", 264, 0], ["theirs 1", 0, 0], ["two", 264, -72]]);
});
