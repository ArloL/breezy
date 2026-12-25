import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers/fixture.ts";
import { fitted, inSight, Left, placeOf, reopenAt } from "../place.ts";
import { seenFrom } from "../camera.ts";

type V = [number, number, number, number];
const r = ([x, y, w, h]: V) => ({ x, y, w, h });
const all = ([w, h]: [number, number]) => ({ top: 0, left: 0, right: w, bottom: h });

test("a board opens where it was left", () => {
  type Case = { name: string; place: [number, number]; zoom: number; size: [number, number]; cards: V[]; shown: V | null };
  for (const c of (fixture("place.json") as { cases: Case[] }).cases) {
    const cam = reopenAt({ x: c.place[0], y: c.place[1], zoom: c.zoom }, { w: c.size[0], h: c.size[1] }, c.cards.map(r), all(c.size));
    assert.deepEqual(cam && seenFrom(cam, all(c.size)), c.shown && r(c.shown), c.name);
  }
});

test("a card under a bar alone is not in sight", () => {
  const at = { x: 0, y: 0, zoom: 1 }, size = { w: 400, h: 800 }, card = { x: 0, y: -400, w: 240, h: 48 };
  assert.ok(reopenAt(at, size, [card], all([400, 800])));
  assert.equal(reopenAt(at, size, [card], { ...all([400, 800]), top: 58 }), null);
});

test("a place kept and opened again in the same window is the same camera", () => {
  const cam = { x: -340, y: 125, zoom: 0.5 }, size = { w: 401, h: 813 };
  assert.deepEqual(reopenAt(placeOf(cam, size), size, [{ x: 700, y: 0, w: 240, h: 96 }], all([401, 813])), cam);
});

test("a place opens with its top where it was, in a window that has grown or shrunk by a bar", () => {
  const cam = { x: -340, y: 125, zoom: 0.5 }, size = { w: 375, h: 762 }, card = [{ x: -5000, y: -5000, w: 20000, h: 20000 }];
  for (const h of [812, 712]) assert.deepEqual(reopenAt(placeOf(cam, size), { w: 375, h }, card, all([375, h])), cam);
  // turned on its side, or a window drawn far taller, keeps the middle
  for (const [w, h] of [[812, 375], [375, 1100]] as const) {
    const at = reopenAt(placeOf(cam, size), { w, h }, card, all([w, h]))!;
    assert.deepEqual(placeOf(at, { w, h }), { ...placeOf(cam, size), size: { w, h } });
  }
});

const DESK = { top: 58, left: 0, right: 1200, bottom: 800 }, PHONE = { top: 58, left: 0, right: 375, bottom: 712 };
const lanes = (n: number, x = 0, y = 0) => Array.from({ length: n }, (_, i) => r([x + i * 312, y, 288, 720]));
const inLanes = (ls: ReturnType<typeof lanes>) => ls.map((l) => r([l.x + 24, l.y + 72, 240, 48]));

test("a board first opened shows all of it in the middle, 48 pt around it, at no more than 100 %, as on the Mac", () => {
  // 240 × 96 of cards in the middle of 1200 × 742
  assert.deepEqual(fitted([r([5000, -3000, 240, 48]), r([5000, -2952, 240, 48])], [], DESK), { x: 600 - 5120, y: 429 + 2952, zoom: 1 });
  // twelve lanes, 3720 wide: 3816 with the margins
  const wide = fitted(inLanes(lanes(12)), lanes(12), DESK)!, zoom = 1200 / 3816;
  assert.ok(Math.abs(wide.zoom - zoom) < 1e-9 && Math.abs(wide.x - 48 * zoom) < 1e-6 && Math.abs(wide.y + 360 * zoom - 429) < 1e-6, JSON.stringify(wide));
  assert.equal(fitted([], [], DESK), null, "nothing to show");
  assert.ok(fitted([], lanes(1, 9000), DESK)!.x < -7000, "a lane alone");
});

test("a phone shows all of a board first opened down to 50 %, and past that its first lane or card at 75 %", () => {
  assert.equal(fitted(inLanes(lanes(2)), lanes(2), PHONE)!.zoom, 375 / 696);
  assert.deepEqual(fitted(inLanes(lanes(3, 6000, -4000)), lanes(3, 6000, -4000), PHONE), { x: 16 - 4500, y: 74 + 3000, zoom: 0.75 });
  // the corner of what these span is empty, and so is the first lane
  const cards = [r([3000, 0, 240, 48]), r([700, 900, 240, 48])];
  assert.deepEqual(fitted(cards, lanes(1), PHONE), { x: 16 - 525, y: 74 - 675, zoom: 0.75 });
  // on its side it is a phone still
  assert.equal(fitted(inLanes(lanes(9)), lanes(9), { top: 58, left: 0, right: 812, bottom: 375 })!.zoom, 0.75);
  // a card far across its lane, which the lane's corner does not show
  const far = r([2000, 72, 240, 48]);
  assert.ok(inSight([far], fitted([far], [r([0, 0, 2400, 720])], PHONE)!, PHONE));
});

test("a board too large for 25 % opens on its first card from the top left with its lane, at 75 %, and one that fits there whole", () => {
  const row = (n: number) => Array.from({ length: n }, (_, i) => r([i * 264, 0, 240, 48])), corner = { x: 16, y: 74, zoom: 0.75 };
  assert.deepEqual(fitted(row(40), [], DESK), corner);
  assert.deepEqual(fitted([row(40)[0]!, row(40)[39]!], [], DESK), corner);
  // 4000 and 2968 pt tall in the 742 between the bars, the second without its margins
  const tall = (h: number) => fitted([r([24, 72, 240, 48]), r([24, h - 72, 240, 48])], [r([0, 0, 288, h])], DESK)!;
  assert.deepEqual(tall(4000), corner);
  assert.deepEqual(tall(2968), { x: 600 - 36, y: 58, zoom: 0.25 });
  assert.equal(tall(2969).zoom, 0.75);
});

test("with larger text a board first opened shows at 75 % times it: its corner, or all of it where that is as large", () => {
  const two = lanes(2), at = (text: number) => fitted(inLanes(two), two, PHONE, text)!;
  // all of it at 54 %, as at the default text size
  assert.deepEqual(at(1), fitted(inLanes(two), two, PHONE));
  assert.deepEqual(at(1.3), { x: 16, y: 74, zoom: 0.75 * 1.3 });
  assert.equal(at(1.5).zoom, 1.125);
  // one card shows whole at 100 %, which is as large as 75 % times 1.3 but not times 1.5
  const card = [r([0, 0, 240, 48])];
  assert.equal(fitted(card, [], PHONE, 1.3)!.zoom, 1);
  assert.deepEqual(fitted(card, [], PHONE, 1.5), { x: 16, y: 74, zoom: 1.125 });
});

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage;
}
/** Has what follows go on in `tab`. */
const go = (tab: Storage) => Object.assign(globalThis, { sessionStorage: tab });
/** A page of `tab` loaded on a device that keeps `disk`. */
const load = (disk: { [key: string]: unknown }, tab = memory(), phone = false) => {
  go(tab);
  return new Left(structuredClone(disk), async (k, v) => void (disk[k] = structuredClone(v)), phone);
};
/** What a duplicated tab begins with, or one restored by its browser. */
const copy = (tab: Storage) => {
  const to = memory(), kept = tab.getItem("breezy.tab");
  if (kept) to.setItem("breezy.tab", kept);
  return to;
};
const P = { x: 1, y: 2, zoom: 0.5 }, Q = { x: 3, y: 4, zoom: 1 }, R = { x: 5, y: 6, zoom: 2 };

test("each tab opens on its own board, and a new one on the last opened on the device", () => {
  const disk = {}, one = memory(), two = memory();
  const a = load(disk, one);
  assert.equal(a.open, null, "nothing opened yet");
  a.open = "a";
  const b = load(disk, two);
  assert.equal(b.open, "a", "a new tab, or the app launched again");
  b.open = "b";
  assert.equal(load(disk, one).open, "a", "the first tab loaded again");
  assert.equal(load(disk).open, "b", "a third tab");
  load(disk, two).open = null;
  assert.equal(load(disk, two).open, null, "the list was open");
  assert.equal(load(disk).open, null);
});

test("a tab restored after its browser was killed, with an older board of its own, opens on the last", () => {
  const disk = {}, tab = memory();
  const first = load(disk, tab);
  first.open = "a";
  const older = tab.getItem("breezy.tab")!;
  first.leave();
  load(disk, tab).open = "b";
  tab.setItem("breezy.tab", older);
  assert.equal(load(disk, tab).open, "b");
});

test("a place is kept by board, and with storage refused the app goes on", async () => {
  const disk = {}, p = { x: 1, y: 2, zoom: 0.5 };
  load(disk).keepPlace("a", p);
  assert.deepEqual([load(disk).place("a"), load(disk).place("b")], [p, undefined]);
  const refuse = () => { throw new Error("denied"); };
  Object.assign(globalThis, { sessionStorage: { getItem: refuse, setItem: refuse } });
  const left = new Left({}, async () => refuse());
  left.open = "a";
  left.keepPlace("a", p);
  assert.equal(left.open, "a");
  assert.deepEqual(left.place("a"), p);
});

test("each tab keeps its own places and drawer over a reload, and a new one begins with what the device had last", () => {
  const disk = {}, one = memory(), two = memory();
  const a = load(disk, one);
  assert.equal(a.drawer, true, "open at first");
  a.open = "x";
  a.keepPlace("x", P);
  const b = load(disk, two);
  assert.deepEqual([b.open, b.place("x"), b.drawer], ["x", P, true]);
  b.keepPlace("x", Q);
  b.keepPlace("y", R);
  b.drawer = false;
  go(one);
  a.leave();
  const again = load(disk, one);
  assert.deepEqual([again.place("x"), again.drawer], [P, true], "the first tab loaded again");
  assert.deepEqual(again.place("y"), R, "a board it never showed, where the device left it");
  assert.deepEqual([load(disk).place("x"), load(disk).drawer], [Q, false], "a third tab");
});

test("a tab keeps what its device's storage refuses, as another tab has the boards", () => {
  const disk = { open: { tab: "another", open: "y" }, "place:x": Q }, tab = memory();
  Object.assign(globalThis, { sessionStorage: tab });
  const left = new Left(structuredClone(disk), async () => { throw new Error("another tab has the boards"); });
  left.open = "x";
  left.keepPlace("x", P);
  left.drawer = false;
  left.leave();
  const again = load(disk, tab);
  assert.deepEqual([again.open, again.place("x"), again.drawer], ["x", P, false]);
});

test("a duplicated tab begins as a copy and goes its own way, whichever is loaded again or restored", () => {
  const disk = {}, one = memory();
  const a = load(disk, one);
  a.open = "x";
  a.keepPlace("x", P);
  const two = copy(one), b = load(disk, two);
  assert.deepEqual([b.open, b.place("x")], ["x", P]);
  // the copy goes further, so that its record is the newer one
  for (const p of [Q, R, Q]) b.keepPlace("x", p);
  b.open = "y";
  const killed = [copy(one), copy(two)] as const;
  for (const [tab, left] of [[one, a], [two, b]] as const) {
    go(tab);
    left.leave();
  }
  for (const [first, second] of [[one, two], killed] as const) {
    const again = load(disk, first), other = load(disk, second);
    assert.deepEqual([again.open, again.place("x")], ["x", P]);
    assert.deepEqual([other.open, other.place("x")], ["y", Q]);
  }
});

test("tabs restored after their browser was killed, with older states of their own, are each as last kept", () => {
  const disk = {}, tabs = [memory(), memory(), memory()];
  const older = tabs.map((t, i) => {
    const left = load(disk, t);
    left.open = `board ${i}`;
    const kept = copy(t);
    left.leave();
    return kept;
  });
  // each has the boards in its turn
  tabs.forEach((t, i) => {
    const left = load(disk, t);
    left.open = `later ${i}`;
    left.keepPlace(`later ${i}`, { ...P, x: i });
    if (i === 1) left.drawer = false;
  });
  const again = older.map((t) => load(disk, t));
  assert.deepEqual(again.map((l, i) => [l.open, l.place(`later ${i}`)!.x, l.drawer]), [["later 0", 0, true], ["later 1", 1, false], ["later 2", 2, true]]);
});

test("the store keeps few tabs, those changed last", () => {
  const disk: { tabs?: object } = {};
  let last = memory();
  for (let i = 0; i < 50; i++) load(disk, (last = memory())).open = `${i}`;
  assert.ok(Object.keys(disk.tabs!).length <= 10);
  assert.ok(JSON.stringify(disk.tabs).includes('"49"'));
});

test("a tab of a version before goes on with its board, the device's drawer and places", () => {
  const tab = memory(), disk = { open: { tab: "me", open: "y" }, drawer: false, "place:y": Q };
  tab.setItem("breezy.tab", JSON.stringify({ tab: "me", open: "x" }));
  const left = load(disk, tab);
  assert.deepEqual([left.open, left.drawer, left.place("y")], ["y", false, Q]);
  tab.setItem("breezy.tab", JSON.stringify({ tab: "other", open: "x" }));
  assert.equal(load(disk, tab).open, "x");
});

test("on a phone a place is the device's, as before", () => {
  const disk: { [key: string]: unknown } = {}, one = memory(), a = load(disk, one, true);
  a.open = "x";
  a.keepPlace("x", P);
  load(disk, memory(), true).keepPlace("x", Q);
  go(one);
  a.leave();
  assert.deepEqual(load(disk, one, true).place("x"), Q);
  assert.deepEqual(Object.keys(disk).sort(), ["open", "place:x"]);
  assert.deepEqual(Object.keys(JSON.parse(one.getItem("breezy.tab")!)).sort(), ["open", "tab"]);
});

test("a tab that gets the boards saves what it couldn't, and none of what others kept since is lost", async () => {
  const disk: { [key: string]: unknown } = {}, one = memory(), two = memory();
  let has = true;
  go(one);
  const a = new Left({}, async (k, v) => {
    if (!has) throw new Error("another tab has the boards");
    disk[k] = structuredClone(v);
  });
  a.open = "x";
  a.keepPlace("x", P);
  a.keepPlace("y", P);
  await null;
  has = false;
  a.keepPlace("y", Q);
  const b = load(disk, two), older = copy(two);
  b.open = "x";
  b.keepPlace("x", R);
  go(one);
  has = true;
  a.join(structuredClone(disk));
  assert.deepEqual([disk["place:x"], disk["place:y"]], [R, Q], "each board where the device left it last");
  assert.deepEqual([a.open, a.place("x"), a.place("y")], ["x", P, Q], "this tab's own");
  const again = load(disk, older);
  assert.deepEqual([again.open, again.place("x")], ["x", R], "the other tab, restored");
});

test("a tab that gets the boards leaves other tabs' places as they kept them since, not as it last read them", async () => {
  const disk: { [key: string]: unknown } = {}, one = memory(), two = memory();
  let has = true;
  const other = load(disk, two);
  other.open = "x";
  other.keepPlace("x", P);
  const older = copy(two);
  go(one);
  const a = new Left(structuredClone(disk), async (k, v) => {
    if (!has) throw new Error("another tab has the boards");
    disk[k] = structuredClone(v);
  });
  has = false;
  a.keepPlace("y", P);
  await null;
  go(two);
  other.keepPlace("x", Q);
  // the device's last place for the board, so that only the other tab's own entry has Q
  load(disk, memory()).keepPlace("x", R);
  go(one);
  has = true;
  a.join(structuredClone(disk));
  assert.deepEqual(load(disk, copy(older)).place("x"), Q, "as the tab in the other window had it, restored");
  go(one);
  a.keepPlace("y", R);
  assert.deepEqual(load(disk, copy(older)).place("x"), Q, "after this tab's next change");
});
