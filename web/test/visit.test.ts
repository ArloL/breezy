// When a card the other added, or a side they changed, counts as seen, how long its mark stays and what it says, on a clock of the test's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardOf, inView, leadTo, LEGIBLE, lookOf, markOf, PASS_MS, SEEN_MS, tagInView, tagOf, Visit } from "../visit.ts";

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
  // of one card alone, as the other takes it
  const two = visit("a", "b");
  two.look(0, all);
  two.moved((id) => id === "a");
  assert.deepEqual(two.look(1000, all), ["b"]);
  assert.deepEqual(two.look(2000, all), ["a"]);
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

const front = (id: string, text = "theirs") => markOf({ id, side: "text", text }), back = (id: string, text = "theirs") => markOf({ id, side: "notes", text });

test("a side is seen by itself, and changed again in the same visit is to be seen again, but for spaces at its end", () => {
  const one = front("a", "one"), two = front("a", "two"), v = visit(one, back("a"));
  v.look(0, only(one));
  assert.deepEqual(v.look(SEEN_MS, only(one)), [one]);
  assert.deepEqual([v.left, marks(v)], [1, [back("a"), one].sort()]);
  v.now([front("a", "one \n"), back("a")], false);
  assert.equal(v.left, 1);
  // the text seen marks nothing once there is another
  v.now([two, back("a")], false, (look) => look.text !== "two");
  assert.deepEqual([v.left, marks(v)], [2, [back("a"), two].sort()]);
  assert.deepEqual(v.look(5000, only(two)), []);
  assert.deepEqual(v.look(5000 + SEEN_MS, only(two)), [two]);
  assert.deepEqual(marks(v), [back("a")]);
  assert.deepEqual([lookOf(back("a")), lookOf("a"), cardOf(two), cardOf("a")], [{ id: "a", side: "notes", text: "theirs" }, null, "a", "a"]);
});

test("a front seen keeps its mark for the visit, a back seen doesn't, and selecting a side takes its mark alone", () => {
  const v = visit(front("a"), back("a"), front("b"), back("b"));
  v.look(0, only(front("a"), back("a")));
  v.look(SEEN_MS, only(front("a"), back("a")));
  assert.deepEqual(marks(v), [front("a"), front("b"), back("b")].sort());
  assert.deepEqual(v.select([front("b")]), [front("b")]);
  assert.deepEqual(marks(v), [front("a"), back("b")].sort());
});

test("the tag says which side changed; a card still marked as new says that until the visit ends, though a change to it counts", () => {
  const says = (...marks: string[]) => [false, true].map((turned) => tagOf(marks, turned));
  assert.deepEqual(says(front("a")), ["Changed", "Changed"]);
  assert.deepEqual(says(back("a")), ["Back changed", "Changed"]);
  assert.deepEqual(says(back("a"), front("a")), ["Changed", "Changed"]);
  // the front seen, the back is what is left, until that is too
  const both = visit(front("a"), back("a")), now = () => [false, true].map((turned) => tagOf([...both.marked()], turned, (m) => both.unread(m)));
  assert.deepEqual(now(), ["Changed", "Changed"]);
  both.look(0, only(front("a")));
  both.look(SEEN_MS, only(front("a")));
  assert.deepEqual(now(), ["Back changed", "Changed"]);
  both.select([back("a")]);
  assert.deepEqual(now(), ["Changed", "Changed"]);
  const v = visit("a");
  v.look(0, all);
  v.look(SEEN_MS, all);
  v.now([back("a")], false);
  assert.deepEqual([v.left, says(...v.marked())], [1, ["New", "New"]]);
  v.begin();
  v.now([back("a")], true);
  assert.deepEqual(says(...v.marked()), ["Back changed", "Changed"]);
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

test("what the button leads on from was seen once the board stood still for a moment, not before, and keeps its mark", () => {
  const v = visit("a", "b");
  assert.deepEqual([v.rested(0), v.pass(0, only("a"))], [false, []], "not looked at yet");
  v.look(100, only("a"));
  assert.deepEqual([v.rested(99 + PASS_MS), v.pass(99 + PASS_MS, only("a"))], [false, []]);
  // another came into view since
  v.now(["a", "b", "c"], false);
  v.look(99 + PASS_MS, only("a", "c"));
  assert.ok(v.rested(100 + PASS_MS));
  assert.deepEqual(v.pass(100 + PASS_MS, only("a", "c")), ["a"]);
  assert.deepEqual([marks(v), v.left, v.unread("a")], [["a", "b", "c"], 2, false]);
  v.moved();
  assert.deepEqual([v.rested(5000), v.pass(5000, all)], [false, []], "as it moves");
  v.look(5000, all);
  v.moved((id) => id === "b");
  assert.ok(v.rested(5000 + PASS_MS), "one card taken by the other leaves the board at rest");
  assert.deepEqual(v.pass(5000 + PASS_MS, only("b")), []);
});

test("a tap once the board looks still is kept until one can have seen what is there: one, unless one does something else", () => {
  const v = visit("a", "b"), kept = (t: number) => [v.tap(t, true), v.tap(t, true)];
  assert.equal(v.tap(0, false), false);
  v.look(100, all);
  assert.deepEqual([v.due(), v.tapped(100 + PASS_MS)], [100 + SEEN_MS, false], "one as it glides is not");
  v.moved();
  assert.deepEqual([kept(200), v.tap(210, false)], [[false, false], false]);
  // the glide's last fraction of a point
  v.moved();
  assert.deepEqual([v.due(), v.tapped(5000)], [null, false], "not at rest");
  v.look(300, all);
  assert.deepEqual([v.due(), v.tapped(299 + PASS_MS), v.tapped(300 + PASS_MS), v.tapped(300 + PASS_MS)], [300 + PASS_MS, false, true, false]);
  assert.equal(v.due(), 300 + SEEN_MS);
  v.moved();
  kept(400);
  v.look(500, all);
  assert.ok(v.tap(500 + PASS_MS, true), "one at rest leads on");
  assert.ok(!v.tapped(500 + PASS_MS), "and is the only one");
  for (const [what, does] of [["something else", () => v.untap()], ["another visit", () => v.begin()]] as const) {
    v.moved();
    kept(600);
    does();
    v.look(700, all);
    assert.ok(!v.tapped(700 + PASS_MS), what);
  }
});

test("what the button leads on from unseen, as a back not turned to, stays so and is passed, until it changes or the visit ends", () => {
  const back = (text: string) => markOf({ id: "a", side: "notes", text }), v = visit(back("one"), "b");
  v.look(0, none);
  assert.deepEqual(v.pass(PASS_MS, (m) => cardOf(m) === "a"), []);
  assert.deepEqual([v.left, v.passed(back("one")), v.passed("b")], [2, true, false]);
  v.now([back("two"), "b"], false);
  assert.ok(!v.passed(back("two")));
  v.now([back("one"), "b"], false);
  v.begin();
  v.now([back("one")], true);
  assert.ok(!v.passed(back("one")));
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

test("a tag is in view with its middle, by the card's top right corner, and not under the button", () => {
  // a phone 411 wide at the view a board opens with: over half the card shows, its tag doesn't
  const phone = { left: 0, right: 411, top: 60, bottom: 800 }, cut = { x: 286, y: 300, w: 180, h: 72 };
  assert.ok(inView(cut, phone, 0.75));
  assert.ok(!tagInView(cut, phone));
  assert.ok(tagInView({ ...cut, x: 245 }, phone));
  assert.ok(!tagInView({ ...cut, x: 246 }, phone));
  assert.ok(tagInView({ ...cut, x: 100, y: 60 }, phone));
  assert.ok(!tagInView({ ...cut, x: 100, y: 59 }, phone));
  const button = { left: 160, right: 250, top: 690, bottom: 734 };
  assert.ok(!tagInView({ ...cut, x: 40, y: 700 }, phone, button));
  assert.ok(tagInView({ ...cut, x: 40, y: 680 }, phone, button));
  assert.ok(tagInView({ ...cut, x: 100, y: 700 }, phone, button));
});

test("the button leads to where a card then counts as seen: to its middle, or to its tag if it is larger than the view", () => {
  const area = { left: 0, right: 360, top: 60, bottom: 460 };
  assert.deepEqual(leadTo({ w: 240, h: 100 }, area), { x: 60, y: 210 });
  assert.deepEqual(leadTo({ w: 480, h: 900 }, area), { x: -136, y: 76 });
  for (const w of [120, 240, 328, 329, 360, 480, 960]) for (const h of [48, 368, 369, 400, 2000]) {
    const r = { ...leadTo({ w, h }, area), w, h };
    assert.ok(inView(r, area, 1) && tagInView(r, area), `${w} × ${h}`);
  }
});
