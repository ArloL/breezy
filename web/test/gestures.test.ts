import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Gestures, HOLD_MS, holdCheck } from "../gestures.ts";
import type { GestureHandler } from "../gestures.ts";
import type { FrameTrack } from "../flight.ts";
import type { Point } from "../types.ts";

function setup() {
  const log: [string | symbol, ...unknown[]][] = [];
  const h = new Proxy({}, { get: (_, name) => (...args: unknown[]) => log.push([name, ...args]) }) as GestureHandler;
  return { g: new Gestures(h), h, log, names: () => log.map((e) => e[0]) };
}

const P = (x: number, y: number): Point => ({ x, y });

test("a quick touch is a tap", () => {
  const { g, log } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 80);
  assert.deepEqual(log, [["tap", P(10, 10)]]);
});

test("a second tap nearby within 300 ms is a double tap; the first still counts as a tap", () => {
  const { g, log } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 50);
  g.down(2, 20, 15, 250);
  g.up(2, 20, 15, 300);
  assert.deepEqual(log, [["tap", P(10, 10)], ["doubleTap", P(20, 15)]]);
});

test("with the page scrolled up under a phone's keyboard, a tap, a hold and a pinch are where the board has them", () => {
  const { h, log } = setup(), g = new Gestures(h, () => -180);
  g.down(1, 140, 220, 0);
  g.up(1, 140, 220, 50);
  g.down(2, 140, 220, 1000);
  g.tick(1000 + HOLD_MS);
  g.up(2, 140, 220, 1400);
  g.down(3, 140, 220, 2000);
  g.down(4, 140, 320, 2000);
  assert.deepEqual(log, [["tap", P(140, 400)], ["hold", P(140, 400)], ["holdEnd", P(140, 400)], ["pinchStart", P(140, 450)]]);
});

test("a hold that ends an edit stays one as the page scrolls back under it, and a drag from it stays under the finger", () => {
  const { h, log } = setup();
  let top = -180;
  const g = new Gestures(h, () => top);
  for (const [id, t] of [[1, 0], [2, 1000]] as const) {
    top = -180;
    g.down(id, 140, 220, t);
    g.tick(t + HOLD_MS);
    top = 0;
    g.move(id, 140, 222, t + 400);
    if (id === 2) g.move(id, 140, 240, t + 420);
    g.up(id, 140, id === 2 ? 240 : 222, t + 500);
  }
  assert.deepEqual(log.slice(0, 4), [["hold", P(140, 400)], ["holdEnd", P(140, 400)], ["hold", P(140, 400)], ["dragStart", P(140, 400), P(140, 420), true, P(140, 240)]]);
});

test("a pinch is where the board is as its second finger comes down, though the page scrolled since its first", () => {
  const { h, log } = setup();
  let top = 0;
  const g = new Gestures(h, () => top);
  g.down(1, 140, 220, 0);
  top = -154;
  g.down(2, 140, 320, 200);
  g.move(1, 140, 200, 216);
  g.move(2, 140, 340, 216);
  assert.deepEqual(log, [["pinchStart", P(140, 424)], ["pinch", P(140, 414), 1], ["pinch", P(140, 424), 1]]);
});

test("taps too far apart in time or space are separate taps", () => {
  const { g, names } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 50);
  g.down(2, 10, 10, 400);
  g.up(2, 10, 10, 450);
  g.down(3, 100, 10, 500);
  g.up(3, 100, 10, 550);
  assert.deepEqual(names(), ["tap", "tap", "tap"]);
});

test("a third quick tap after a double tap starts over", () => {
  const { g, names } = setup();
  for (const [id, t] of [[1, 0], [2, 100], [3, 200]]) {
    g.down(id, 10, 10, t);
    g.up(id, 10, 10, t + 30);
  }
  assert.deepEqual(names(), ["tap", "doubleTap", "tap"]);
});

test("moving less than 8 pt is still a tap", () => {
  const { g, names } = setup();
  g.down(1, 0, 0, 0);
  g.move(1, 5, 0, 20);
  g.up(1, 5, 0, 40);
  assert.deepEqual(names(), ["tap"]);
});

test("moving 8 pt or more is a drag, reported with where it started", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.move(1, 3, 0, 10);
  g.move(1, 10, 0, 20);
  g.move(1, 20, 0, 30);
  g.up(1, 20, 0, 40);
  assert.deepEqual(log.slice(0, 2), [["dragStart", P(0, 0), P(10, 0), false, P(10, 0)], ["dragMove", P(20, 0), P(20, 0)]]);
  assert.equal(log[2][0], "dragEnd");
  assert.deepEqual(log[2][1], P(20, 0));
});

test("holding still for 300 ms is a hold; lifting then is not a tap", () => {
  const { g, log } = setup();
  g.down(1, 5, 5, 0);
  g.tick(HOLD_MS - 1);
  assert.deepEqual(log, []);
  g.tick(HOLD_MS);
  g.up(1, 5, 5, 500);
  assert.deepEqual(log, [["hold", P(5, 5)], ["holdEnd", P(5, 5)]]);
});

test("a hold is reported when the finger lifts late, even if no timer fired", () => {
  const { g, names } = setup();
  g.down(1, 5, 5, 0);
  g.up(1, 5, 5, 400);
  assert.deepEqual(names(), ["hold", "holdEnd"]);
});

test("a drag after a hold says so", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.tick(HOLD_MS);
  g.move(1, 20, 0, 400);
  assert.deepEqual(log, [["hold", P(0, 0)], ["dragStart", P(0, 0), P(20, 0), true, P(20, 0)]]);
});

test("a move from before a hold's time that a busy page hands over after it undoes the hold: it was a drag", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.tick(500);
  g.move(1, 3, 0, 30);
  g.move(1, 20, 0, 40);
  assert.deepEqual(log, [["hold", P(0, 0)], ["holdCancel"], ["dragStart", P(0, 0), P(20, 0), false, P(20, 0)]]);
});

test("a lift from before a hold's time that a busy page hands over after it undoes the hold: it was a tap", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.tick(500);
  g.up(1, 0, 0, 80);
  assert.deepEqual(log, [["hold", P(0, 0)], ["holdCancel"], ["tap", P(0, 0)]]);
});

test("a drag starting after 300 ms counts as held even if no timer fired", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.move(1, 20, 0, 350);
  assert.deepEqual(log, [["hold", P(0, 0)], ["dragStart", P(0, 0), P(20, 0), true, P(20, 0)]]);
});

test("a second finger starts a pinch; the finger left after it is ignored", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.down(2, 100, 0, 10);
  g.move(2, 200, 0, 20);
  g.up(2, 200, 0, 30);
  g.move(1, 50, 50, 40);
  g.up(1, 50, 50, 50);
  assert.deepEqual(log.slice(0, 2), [["pinchStart", P(50, 0)], ["pinch", P(100, 0), 1]]);
  assert.deepEqual(log.slice(2).map((e) => e[0]), ["pinchEnd"]);
});

test("two fingers pan before they zoom, and zoom from where they had gone 8 pt apart", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.down(2, 100, 0, 10);
  for (const x of [107, 110, 165, 102]) g.move(2, x, 0, x);
  assert.deepEqual(log.slice(1), [["pinch", P(53.5, 0), 1], ["pinch", P(55, 0), 1], ["pinch", P(82.5, 0), 1.5], ["pinch", P(51, 0), 102 / 110]]);
});

test("two fingers panning fast do not zoom, though a frame's moves come one finger at a time", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.down(2, 100, 0, 0);
  for (let t = 16; t <= 80; t += 16) [0, 100].forEach((x, i) => g.move(i + 1, x + 2 * t, 0, t));
  assert.ok(log.filter((e) => e[0] === "pinch").every((e) => e[2] === 1), JSON.stringify(log));
});

const UIKIT = new URL("../../scripts/test/fixtures/uikit/reference", import.meta.url).pathname;
test("a pinch zooms from where UIKit's did, by its own frames of the fingers", () => {
  for (const stroke of ["pinch-in-limits", "pinch-finger-left", "pinch-past-max", "pinch-max-mid-band"]) {
    const { fields, rows } = JSON.parse(readFileSync(`${UIKIT}/${stroke}.json`, "utf8")) as FrameTrack;
    const { g, log } = setup(), at = (r: (number | null)[], f: string) => r[fields.indexOf(f)]!;
    const two = rows.filter((r) => at(r, "f2x") !== null);
    two.forEach((r, i) => ["1", "2"].forEach((f) => g[i ? "move" : "down"](Number(f), at(r, `f${f}x`), at(r, `f${f}y`), at(r, "t"))));
    const within = two.findLastIndex((r) => at(r, "zoom") < 1.95), last = log.filter((e) => e[0] === "pinch")[2 * within - 1]!;
    assert.ok(at(two[within]!, "zoom") > 1.4 && Math.abs((last[2] as number) - at(two[within]!, "zoom")) < 1e-3, `${stroke}: ${last[2]}, UIKit's ${at(two[within]!, "zoom")}`);
  }
});

test("a pinch a busy page hands over as one move of each finger, or two, zooms by nearly all of it", () => {
  for (const moves of [[8], [4, 8]]) {
    const { g, log } = setup();
    g.down(1, 150, 0, 0);
    g.down(2, 250, 0, 0);
    for (const i of moves) [150 - 6.25 * i, 250 + 6.25 * i].forEach((x, f) => g.move(f + 1, x, 0, 16 * i));
    const [, , scale] = log.findLast((e) => e[0] === "pinch")!;
    assert.ok((scale as number) > 1.6 && (scale as number) < 1.85, `×${scale}, in ${moves.length}`);
  }
});

test("one finger's merged move of a pinch zooms by the lift at the latest", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.down(2, 100, 0, 0);
  g.move(2, 200, 0, 128);
  g.up(2, 200, 0, 130);
  const [, , scale] = log.findLast((e) => e[0] === "pinch")!;
  assert.ok((scale as number) > 1.6, JSON.stringify(log));
});

test("a second finger ends a one-finger drag first", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  g.move(1, 20, 0, 10);
  g.down(2, 100, 0, 20);
  assert.deepEqual(log.slice(1), [["dragEnd", P(20, 0), P(0, 0)], ["pinchStart", P(60, 0)]]);
});

test("a second finger cancels a hold", () => {
  const { g, names } = setup();
  g.down(1, 0, 0, 0);
  g.tick(HOLD_MS);
  g.down(2, 100, 0, 400);
  assert.deepEqual(names(), ["hold", "holdCancel", "pinchStart"]);
});

test("velocity is measured over the last 80 ms and is zero after a pause", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  for (let t = 10; t <= 100; t += 10) g.move(1, t, 0, t);
  g.up(1, 100, 0, 100);
  assert.ok(Math.abs((log.at(-1)![2] as Point).x - 1) < 1e-9);
  const s = setup();
  s.g.down(1, 0, 0, 0);
  for (let t = 10; t <= 100; t += 10) s.g.move(1, t, 0, t);
  s.g.up(1, 100, 0, 300);
  assert.deepEqual(s.log.at(-1)![2], P(0, 0));
});

test("a swipe of which a busy page got two moves, the last ahead of where the finger lifted, goes on the way it went", () => {
  const { g, log } = setup();
  // as Firefox for Android gave them: Android guesses where a finger is by a frame's time
  g.down(1, 142, 393, 0);
  g.move(1, 158, 381, 32);
  g.move(1, 282, 294, 167);
  g.up(1, 274, 299, 175);
  const [, , v] = log.at(-1) as [string, Point, Point];
  // sent every 17 ms, the same swipe lifts at 0.69, -0.49
  assert.ok(Math.abs(v.x - 0.69) < 0.2 && Math.abs(v.y + 0.49) < 0.2, JSON.stringify(v));
});

test("a finger that rests, stirs by a point and lifts has next to no speed", () => {
  const { g, log } = setup();
  g.down(1, 0, 0, 0);
  for (let i = 1; i <= 10; i++) g.move(1, i * 10, 0, i * 16);
  g.move(1, 101, 0, 900);
  g.up(1, 101, 0, 908);
  const [, , v] = log.at(-1) as [string, Point, Point];
  assert.ok(Math.abs(v.x) < 0.01, JSON.stringify(v));
});

test("a frame's moves arrive one finger at a time with its timestamp: only its last midpoint counts toward velocity", () => {
  const { g, log } = setup();
  g.down(1, 100, 0, 0);
  g.down(2, 200, 0, 0);
  for (let i = 1, t = 30; i <= 3; i++, t += 30) {
    g.move(1, 100 - 5 * i, 0, t);
    g.move(2, 200 + 5 * i, 0, t);
  }
  g.up(1, 85, 0, 100);
  assert.deepEqual(log.at(-1), ["pinchEnd", P(0, 0)]);
});

test("a cancelled drag is undone, and the touch's lift is ignored", () => {
  const { g, names } = setup();
  g.down(1, 0, 0, 0);
  g.move(1, 20, 0, 10);
  g.cancel(1);
  g.up(1, 20, 0, 20);
  assert.deepEqual(names(), ["dragStart", "dragCancel"]);
});

test("a cancelled pinch is undone", () => {
  const { g, names } = setup();
  g.down(1, 0, 0, 0);
  g.down(2, 100, 0, 10);
  g.move(2, 150, 0, 20);
  g.cancel(1);
  assert.deepEqual(names(), ["pinchStart", "pinch", "pinchCancel"]);
});

test("cancelling all touches undoes what they were doing", () => {
  const { g, names } = setup();
  g.down(1, 0, 0, 0);
  g.move(1, 20, 0, 10);
  g.cancelAll();
  assert.deepEqual(names(), ["dragStart", "dragCancel"]);
  assert.equal(g.points.size, 0);
});

test("a tap, a quick drag, then a tap nearby within 300 ms are two taps, not a double tap", () => {
  const { g, names } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 50);
  // beyond double-tap reach of the first tap, so a drag rather than a one-finger zoom
  g.down(2, 60, 10, 100);
  g.move(2, 110, 10, 130);
  g.up(2, 110, 10, 160);
  g.down(3, 14, 10, 200);
  g.up(3, 14, 10, 250);
  assert.deepEqual(names(), ["tap", "dragStart", "dragEnd", "tap"]);
});

test("a tap then a second touch that moves zooms, by how far it moved down, instead of dragging", () => {
  const { g, log } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 50);
  g.down(2, 12, 10, 200);
  g.move(2, 12, 20, 220);
  g.move(2, 12, -30, 240);
  g.up(2, 12, -30, 260);
  assert.deepEqual(log, [["tap", P(10, 10)], ["zoomDragStart", P(12, 10)], ["zoomDrag", 10], ["zoomDrag", -40], ["zoomDragEnd"]]);
});

test("a second touch held still is not a hold, and zooms when it then moves", () => {
  const { g, names } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 50);
  g.down(2, 10, 10, 200);
  g.tick(600);
  g.move(2, 10, 30, 650);
  g.up(2, 10, 30, 700);
  assert.deepEqual(names(), ["tap", "zoomDragStart", "zoomDrag", "zoomDragEnd"]);
});

test("a second touch held still and lifted is neither a hold nor a double tap", () => {
  const { g, names } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 50);
  g.down(2, 10, 10, 200);
  g.up(2, 10, 10, 200 + HOLD_MS);
  assert.deepEqual(names(), ["tap"]);
});

test("a second finger ends a one-finger zoom and starts a pinch", () => {
  const { g, names } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 50);
  g.down(2, 10, 10, 200);
  g.move(2, 10, 30, 220);
  g.down(3, 100, 100, 240);
  assert.deepEqual(names(), ["tap", "zoomDragStart", "zoomDrag", "zoomDragEnd", "pinchStart"]);
});

test("a cancelled one-finger zoom is undone", () => {
  const { g, names } = setup();
  g.down(1, 10, 10, 0);
  g.up(1, 10, 10, 50);
  g.down(2, 10, 10, 200);
  g.move(2, 10, 30, 220);
  g.cancel(2);
  assert.deepEqual(names(), ["tap", "zoomDragStart", "zoomDrag", "zoomDragCancel"]);
});

/** A clock whose timers each fire `late` ms after they are due, and `holdCheck`'s ticks on it. */
function lateTimers(late: (n: number) => number) {
  let now = 0, n = 0;
  const due: [number, () => void][] = [];
  const later = (f: () => void, ms: number) => void due.push([now + Math.max(0, ms) + late(n++), f]);
  const ticks: number[] = [];
  holdCheck(HOLD_MS + 10, (t) => ticks.push(t), () => now, later);
  for (let i = 0; i < 100 && due.length; i++) {
    due.sort((a, b) => a[0] - b[0]);
    const [at, f] = due.shift()!;
    now = at;
    f();
  }
  return ticks;
}

test("a hold's check that runs late once asks again, and ticks once on time", () => {
  assert.deepEqual(lateTimers((n) => (n === 0 ? 500 : 0)), [HOLD_MS + 10 + 500 + 50]);
});

test("a hold's check ticks though every timer runs late, as Firefox's did for seconds on a busy runner", () => {
  const ticks = lateTimers(() => 100);
  assert.equal(ticks.length, 1);
  assert.ok(ticks[0]! < 1000, `ticked at ${ticks[0]}`);
});
