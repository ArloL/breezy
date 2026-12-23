// A card let go in a lane below its cards rests at the end of the lane's stack, which may be far off the screen: the
// view follows it there, and moves for no other drop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { Gestures } from "../gestures.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import { Store } from "../sync/store.ts";
import type { Board, Cam, Point } from "../types.ts";
import { DESKTOP, fakeHeight, fakePorts, PHONE, type FakeView } from "./fakes.ts";
import { settle } from "./helpers/store.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const lines = (id: string, n: number) => [id, ...Array(n - 1).fill("more")].join("\n");
/** A lane 1440 tall with cards a and b at its top, and loose cards c and d right of it; c is `tall` lines. */
const board = (tall = 1): Board => ({
  cards: [
    { id: "a", x: 24, y: 72, w: 240, text: "a", color: 1 },
    { id: "b", x: 24, y: 144, w: 240, text: "b", color: 1 },
    { id: "c", x: 312, y: 1008, w: 240, text: lines("c", tall), color: 1 },
    { id: "d", x: 312, y: 1104, w: 240, text: "d", color: 1 },
  ],
  lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 1440, title: "l" }],
});

/** A phone showing the board from `cam`, the lane's top 500 pt above the screen unless told. */
function phone(b = board(), cam: Cam = { x: 0, y: -500, zoom: 1 }, touching = true) {
  const app = new App(b, fakePorts), view = app.view as FakeView;
  view.screen = PHONE;
  app.touching = touching;
  view.setCamera(cam);
  const finger = new Gestures(app.input), mouse = new Mouse(app);
  let t = 0;
  const on = (id: string) => {
    const s = view.toScreen(R.card(app.model.board, id)!);
    return { x: s.x + 40, y: s.y + 20 };
  };
  /** Card `id` on screen where the view is going. */
  const rect = (id: string) => {
    const r = view.rectOf(R.card(view.shown(), id)!), g = view.camera.goal();
    return { top: r.y * g.zoom + g.y, bottom: (r.y + r.h) * g.zoom + g.y, left: r.x * g.zoom + g.x, right: (r.x + r.w) * g.zoom + g.x };
  };
  return {
    app, view, finger, rect,
    /** A finger holds `id` and lets it go at screen point `to`. */
    carry(id: string, to: Point) {
      const p = on(id);
      finger.down(1, p.x, p.y, t += 1000);
      finger.tick(t += 400);
      finger.move(1, to.x, to.y, t += 1);
      assert.equal(app.input.drag?.action, "move");
      finger.up(1, to.x, to.y, t += 100);
    },
    mouseCarry(id: string, to: Point) {
      const p = on(id);
      mouse.down({ ...p, shiftKey: false, altKey: false }, t += 1000);
      mouse.move(to);
      mouse.up(to);
    },
    /** Whether `id` shows whole where the view is going, 16 pt from the bars and the edges. */
    shows(id: string) {
      const r = rect(id), a = view.area();
      return r.top >= a.top + 16 - 0.01 && r.bottom <= a.bottom - 16 + 0.01 && r.left >= a.left + 16 - 0.01 && r.right <= a.right - 16 + 0.01;
    },
    still: (from: Cam) => assert.deepEqual([view.camera.goal(), view.camera.moving], [from, false], "the view stays"),
  };
}

const START: Cam = { x: 0, y: -500, zoom: 1 };
/** In the lane, below its cards, on a phone whose camera is at START. */
const IN_LANE = { x: 144, y: 400 };

test("a card let go in a lane whose stack ends above the screen: the view glides to it", () => {
  const p = phone();
  p.carry("c", IN_LANE);
  assert.equal(R.card(p.app.model.board, "c")!.y, 216, "at the end of the stack");
  assert.ok(p.view.camera.moving, "it glides");
  assert.ok(p.shows("c"), `c at ${JSON.stringify(p.rect("c"))}`);
  // just as far as it takes: its top comes under the top bar, and nothing moves sideways
  assert.equal(p.rect("c").top, PHONE.top + 16);
  assert.equal(p.view.camera.goal().x, START.x);
  assert.deepEqual([...p.app.state.selection], [], "deselected as after any finger's drop");
});

test("a mouse's drop is followed as a finger's", () => {
  const p = phone(board(), START, false);
  p.mouseCarry("c", IN_LANE);
  assert.ok(p.shows("c"), `c at ${JSON.stringify(p.rect("c"))}`);
  assert.equal(p.rect("c").top, PHONE.top + 16);
});

test("a card that comes to rest in sight in a lane, beside its cards: the view stays", () => {
  const from = { x: 0, y: 0, zoom: 1 }, p = phone(board(), from);
  p.carry("c", { x: 144, y: 600 });
  assert.equal(R.card(p.app.model.board, "c")!.y, 216);
  p.still(from);
});

test("a card let go on free board, part of it past the screen's edge: the view stays", () => {
  const p = phone();
  // d's left edge at 372 of 402
  p.carry("d", { x: 412, y: 300 });
  const d = R.card(p.app.model.board, "d")!;
  assert.ok(d.x > 312 && d.y < 1104, "moved");
  assert.ok(!p.shows("d"));
  p.still(START);
});

test("a card let go on free board, more than a grid step from where it lay: the view stays", () => {
  const p = phone();
  p.carry("d", { x: 340, y: 500 });
  assert.equal(R.card(p.app.model.board, "d")!.y, 984);
  p.still(START);
});

test("a card that rests partly in sight glides whole into sight, no further", () => {
  // the stack's end at 216: 46 pt of the 72 under the top bar's 58
  const p = phone(board(), { x: 0, y: -204, zoom: 1 });
  p.carry("c", { x: 144, y: 500 });
  assert.equal(p.rect("c").top, PHONE.top + 16);
  assert.equal(p.view.camera.goal().y, -204 + 62);
});

test("a card that rests under the bottom bar comes above it", () => {
  // let go on the lower half of b, which ends under the bar at the bottom: c rests below it
  const b = board();
  b.cards[1]!.text = lines("b", 21);
  const p = phone(b, { x: 0, y: 0, zoom: 1 });
  p.carry("c", { x: 144, y: 500 });
  const c = R.card(p.app.model.board, "c")!;
  assert.ok(c.y + fakeHeight(c.text) > PHONE.bottom - 16, `c at ${c.y}`);
  assert.equal(p.rect("c").bottom, PHONE.bottom - 16);
});

test("a card taller than the screen that rests out of sight shows from its top", () => {
  // let go just above the lane's end, 140 pt down the screen; it rests from 216 to 1200, the screen beginning at 1300
  const b = board(40);
  b.cards[2]!.y = 1512;
  b.cards[3]!.y = 2616;
  const p = phone(b, { x: 0, y: -1300, zoom: 1 });
  p.carry("c", { x: 144, y: 120 });
  assert.equal(R.card(p.app.model.board, "c")!.y, 216);
  assert.equal(p.rect("c").top, PHONE.top + 16);
});

test("a card that rests with as much in sight as where it was let go: the view stays", () => {
  // the lane 60 pt past the screen's left edge: c, let go 30 pt past it, rests 36 pt past it, below the lane's cards
  const from = { x: -60, y: 0, zoom: 1 }, p = phone(board(), from);
  p.app.model.update((b) => (R.card(b, "c")!.y = 408));
  p.carry("c", { x: 10, y: 500 });
  assert.deepEqual([R.card(p.app.model.board, "c")!.x, R.card(p.app.model.board, "c")!.y], [24, 216]);
  assert.ok(!p.shows("c"));
  p.still(from);
});

test("a card that flies out of sight up a lane partly past the screen's edge: the view goes up, not across", () => {
  const from = { x: -60, y: -500, zoom: 1 }, p = phone(board(), from);
  p.carry("c", { x: 10, y: 400 });
  assert.deepEqual([R.card(p.app.model.board, "c")!.x, R.card(p.app.model.board, "c")!.y], [24, 216]);
  assert.equal(p.rect("c").top, PHONE.top + 16);
  assert.equal(p.view.camera.goal().x, from.x);
});

test("a card taller than the screen that rests filling it: the view stays", () => {
  // from 216 to 1200, the board showing 458 to 1112 of it
  const from = { x: 0, y: -400, zoom: 1 }, b = board(40);
  b.cards[2]!.y = 504;
  b.cards[3]!.y = 1608;
  const p = phone(b, from);
  p.carry("c", { x: 144, y: 300 });
  assert.equal(R.card(p.app.model.board, "c")!.y, 216);
  const a = p.view.area(), r = p.rect("c");
  assert.ok(r.top <= a.top && r.bottom >= a.bottom, `c at ${JSON.stringify(r)}`);
  p.still(from);
});

test("several let go at once all come into sight", () => {
  const p = phone();
  p.app.select(["c", "d"]);
  p.carry("c", IN_LANE);
  const [c, d] = ["c", "d"].map((id) => R.card(p.app.model.board, id)!.y);
  assert.deepEqual([c, d], [216, 288]);
  assert.ok(p.shows("c") && p.shows("d"), `c at ${JSON.stringify(p.rect("c"))}, d at ${JSON.stringify(p.rect("d"))}`);
  assert.equal(p.rect("c").top, PHONE.top + 16);
});

test("the view follows a drop to where it is drawn, below a card another is making", () => {
  const making = (p: ReturnType<typeof phone>, n: number) => {
    p.app.overlay = () => new Map([["t", { kind: "card", pos: [24, 144], text: lines("t", n) }]]);
  };
  // stored above the screen, drawn in sight
  const seen = phone();
  making(seen, 30);
  seen.carry("c", { x: 144, y: 600 });
  assert.ok(seen.shows("c"), `c at ${JSON.stringify(seen.rect("c"))}`);
  seen.still(START);
  // stored in sight, drawn under the bottom bar
  const hidden = phone(board(), { x: 0, y: -100, zoom: 1 });
  making(hidden, 23);
  hidden.carry("c", { x: 144, y: 700 });
  assert.equal(R.card(hidden.app.view.shown(), "c")!.y, 816);
  assert.equal(hidden.rect("c").bottom, PHONE.bottom - 16);
});

test("a finger on the board stops the glide where it is", async () => {
  const p = phone();
  p.carry("c", IN_LANE);
  const goal = p.view.camera.goal();
  await sleep(50);
  p.finger.down(1, 350, 400, 10_000);
  p.finger.move(1, 350, 420, 10_010);
  assert.ok(!p.view.camera.moving, "stopped");
  assert.ok(p.view.cam.y < goal.y - 20, `at ${p.view.cam.y} of ${goal.y}`);
  p.finger.up(1, 350, 420, 10_020);
  p.app.input.stopCoast?.();
});

test("another device's drop into the lane moves no view", () => {
  const store = new Store();
  const id = store.createBoard("B", board());
  settle(store);
  const restack = (b: Board) => R.gravity(b, (i) => fakeHeight(R.card(b, i)?.text));
  const app = new App(store.board(id), fakePorts), view = app.view as FakeView, binding = new Binding(store, app.model, id, restack);
  view.screen = PHONE;
  view.setCamera(START);
  store.merge([{ id: "c", version: 9, record: { ...store.state.records.c!.base, pos: [24, 216] } }]);
  binding.pull();
  assert.deepEqual([R.card(app.model.board, "c")!.x, R.card(app.model.board, "c")!.y], [24, 216]);
  assert.deepEqual([view.camera.goal(), view.camera.moving], [START, false]);
});

/** Lane `l`, `h` tall, and lane `m` at `x`, both at the top; l's one card at its top. */
const twoLanes = (x: number, h = 720): Board => ({
  cards: [{ id: "a", x: 24, y: 72, w: 240, text: "a", color: 1 }],
  lanes: [
    { id: "l", x: 0, y: 0, w: 288, h, title: "l" },
    { id: "m", x, y: 0, w: 288, h: 720, title: "m" },
  ],
});

/** Lane l, taken by its header at world x `at`, let go `by` world points right: by a finger on a touch screen, else a
 * mouse. Where its edges show once the view is there. */
function dropLane(p: ReturnType<typeof phone>, at: number, by: number) {
  const from = p.view.toScreen({ x: at, y: 24 }), to = { x: from.x + by * p.view.cam.zoom, y: from.y };
  if (p.app.touching) {
    p.finger.down(1, from.x, from.y, 1000);
    p.finger.tick(1400);
    p.finger.move(1, to.x, to.y, 1401);
    assert.equal(p.app.input.drag?.action, "lane");
    p.finger.up(1, to.x, to.y, 1500);
  } else {
    const mouse = new Mouse(p.app);
    mouse.down({ ...from, shiftKey: false, altKey: false }, 1000);
    mouse.move(to);
    assert.equal(p.app.input.drag?.action, "lane");
    mouse.up(to);
  }
  const l = R.lane(p.app.model.board, "l")!, c = p.view.camera.goal();
  return { x: l.x, left: l.x * c.zoom + c.x, right: (l.x + l.w) * c.zoom + c.x, top: l.y * c.zoom + c.y };
}

/** A phone 375 × 812 at the zoom it opens a board with that it cannot show whole and be read. */
function narrow(b: Board) {
  b.cards.push({ id: "far", x: 1800, y: 72, w: 240, text: "far", color: 1 });
  const p = phone(b);
  p.view.screen = { ...PHONE, w: 375 };
  const cam = p.app.opening();
  assert.equal(cam.zoom, 0.75);
  p.view.setCamera(cam);
  return p;
}

test("a phone's view follows a lane that moved clear out of sight", () => {
  const p = narrow(twoLanes(360));
  const r = dropLane(p, 48, 408), a = p.view.area();
  assert.equal(r.x, 672, "right of the other");
  assert.ok(p.view.camera.moving, "it glides");
  assert.equal(r.right, a.right - 16);
  assert.ok(r.left >= a.left + 16 && r.top >= a.top + 16, JSON.stringify(r));
});

test("a desktop's view follows a lane that moved clear out of sight", () => {
  const p = phone(twoLanes(900), { x: 0, y: 40, zoom: 1 }, false);
  p.view.screen = DESKTOP;
  const r = dropLane(p, 48, 948);
  assert.equal(r.x, 1224, "right of the other");
  assert.equal(r.right, DESKTOP.w - 16);
  assert.equal(p.view.camera.goal().y, 40, "across only");
});

test("a lane that moved clear and is still in view moves no view", () => {
  const from = { x: 0, y: 40, zoom: 1 }, p = phone(twoLanes(360), from, false);
  p.view.screen = DESKTOP;
  assert.equal(dropLane(p, 48, 408).x, 672);
  p.still(from);
});

test("a lane larger than the window that moved out of sight shows its top left with its title", () => {
  // 720 × 1440 on a phone, seen from x 700: let go on m it moves clear to the left, out of sight
  const b = twoLanes(792, 1440);
  b.lanes[0]!.w = 720;
  const p = phone(b, { x: -525, y: 158, zoom: 0.75 });
  p.view.screen = { ...PHONE, w: 375 };
  const r = dropLane(p, 710, 336), a = p.view.area();
  assert.equal(r.x, 48);
  assert.deepEqual([r.left, r.top], [a.left + 16, a.top + 16]);
});
