// When a card the other added counts as seen and how long its mark stays, on a clock of the test's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inView, LEGIBLE, SEEN_MS, Visit } from "../visit.ts";

const all = () => true, none = () => false, only = (...ids: string[]) => (id: string) => ids.includes(id);
const marks = (v: Visit) => [...v.marked()].sort();

/** A visit that began with `ids` new. */
function visit(...ids: string[]) {
  const v = new Visit();
  v.now(ids, true);
  return v;
}

test("a card is seen after a second in view, and marked until the visit ends", () => {
  const v = visit("a", "b");
  assert.deepEqual(v.look(0, only("a")), []);
  assert.equal(v.due(), SEEN_MS);
  assert.deepEqual(v.look(SEEN_MS - 1, only("a")), []);
  assert.deepEqual(v.look(SEEN_MS, only("a")), ["a"]);
  assert.deepEqual([marks(v), v.left, v.due()], [["a", "b"], 1, null]);
  v.now(["b"], false);
  assert.deepEqual(marks(v), ["a", "b"]);
  v.begin();
  v.now(["b"], true);
  assert.deepEqual(marks(v), ["b"]);
});

test("time out of view, or with the board moving, doesn't count", () => {
  const v = visit("a");
  v.look(0, all);
  v.look(900, none);
  assert.deepEqual(v.look(1000, all), []);
  v.moved();
  assert.deepEqual(v.look(2100, all), []);
  assert.deepEqual(v.look(3099, all), []);
  assert.deepEqual(v.look(3100, all), ["a"]);
});

test("a card that comes while one is there loses its mark once seen; one that comes as the board catches up keeps it", () => {
  const v = visit();
  v.now(["late"], true);
  v.now(["late", "live"], false);
  assert.deepEqual(marks(v), ["late", "live"]);
  v.look(0, all);
  assert.deepEqual(v.look(SEEN_MS, all).sort(), ["late", "live"]);
  assert.deepEqual(marks(v), ["late"]);
});

test("selecting a card takes its mark, seen before or not", () => {
  const v = visit("a", "b");
  v.look(0, only("a"));
  v.look(SEEN_MS, only("a"));
  assert.deepEqual(v.select(["a", "b", "c"]), ["b"]);
  assert.deepEqual([marks(v), v.left], [[], 0]);
});

test("a card seen here is not new again while the tab with the boards has yet to hear of it, and one seen or deleted elsewhere goes", () => {
  const v = visit("a", "b");
  v.look(0, only("a"));
  v.look(SEEN_MS, only("a"));
  v.now(["a", "b"], false);
  assert.deepEqual([v.left, marks(v)], [1, ["a", "b"]]);
  v.now([], false);
  assert.deepEqual([v.left, marks(v)], [0, ["a"]]);
});

test("the button leads to the nearest card out of view, then the next, and round again", () => {
  const v = visit("near", "far", "here"), at: Record<string, number> = { near: 100, far: 900, here: 0 };
  const go = (from: string) => v.next(v.away(only("here", from)), { x: at[from]!, y: 0 }, (id) => ({ x: at[id]!, y: 0 }));
  assert.deepEqual(v.away(only("here")).sort(), ["far", "near"]);
  assert.equal(go("here"), "near");
  assert.equal(go("near"), "far");
  assert.equal(go("far"), "near");
  assert.equal(v.next(["gone"], { x: 0, y: 0 }, () => null), null);
});

test("in view is half a card, or half the room for one larger than that, and none too far out to read", () => {
  const area = { left: 0, right: 400, top: 50, bottom: 450 }, card = { x: 100, y: 100, w: 200, h: 80 };
  assert.ok(inView(card, area, 1));
  assert.ok(inView({ ...card, y: 10 }, area, 1));
  assert.ok(!inView({ ...card, y: 9 }, area, 1));
  assert.ok(!inView({ ...card, x: 301, y: 10 }, area, 1));
  assert.ok(inView({ ...card, y: 250, h: 2000 }, area, 1));
  assert.ok(!inView({ ...card, y: 251, h: 2000 }, area, 1));
  assert.ok(inView(card, area, LEGIBLE));
  assert.ok(!inView(card, area, LEGIBLE - 0.01));
  // off both ways, whose overlaps are both negative
  assert.ok(!inView({ x: 900, y: 900, w: 200, h: 80 }, area, 1));
});
