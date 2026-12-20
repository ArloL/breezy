import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APPKIT_REBOUND, Camera, MARGIN, MIN_ZOOM, MAX_ZOOM, TOUCH_ZOOM_BAND, bandZoom, banded, boardOf, clampZoom, extent, panLimits, revealing, seenFrom, takeIn, unbandZoom } from "../camera.ts";
import { projection } from "../physics.ts";
import type { Cam } from "../types.ts";
import type { FrameTrack } from "../flight.ts";
import { fixture } from "./helpers/fixture.ts";

/** A camera on a fake clock: `tick(ms)` advances time and runs one animation frame. */
function setup(cam: Cam = { x: 0, y: 0, zoom: 1 }) {
  let t = 0;
  let queue: ((t: number) => void)[] = [];
  const applied: Cam[] = [];
  const c = new Camera((v) => applied.push({ ...v }), {
    now: () => t,
    raf: (fn) => queue.push(fn),
    caf: () => (queue = []),
  });
  c.set(cam);
  const tick = (ms = 16, n = 1) => {
    for (let i = 0; i < n; i++) {
      t += ms;
      const q = queue;
      queue = [];
      for (const fn of q) fn(t);
    }
  };
  return { c, tick, applied };
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const near = (a: number, b: number, e: number) => assert.ok(Math.abs(a - b) <= e, `${a} ≉ ${b} (±${e})`);

test("a frame from before a coast began, as a busy page gets, draws it where it began", () => {
  for (const begin of [(c: Camera) => c.coast({ x: 0.8, y: -0.57 }), (c: Camera) => {
    // a flick while a zoom springs back
    c.set({ x: 0, y: 0, zoom: MAX_ZOOM * 1.2 });
    c.reboundZoom({ x: 0, y: 0 }, TOUCH_ZOOM_BAND);
    c.flick({ x: 0.8, y: -0.57 });
  }]) {
    let frame: ((t: number) => void) | undefined;
    const c = new Camera(() => {}, { now: () => 490, raf: (f) => ((frame = f), 1), caf: () => {} });
    begin(c);
    frame!(0);
    assert.deepEqual([c.cam.x, c.cam.y].map((v) => Math.round(v) || 0), [0, 0]);
  }
});

test("a coast moves by UIKit's deceleration and stops by itself", () => {
  const { c, tick } = setup();
  c.coast({ x: 1, y: -0.5 });
  assert.ok(c.moving);
  tick(16, 400);
  assert.ok(!c.moving);
  // it stops once slower than 0.02 pt/ms, a few points short of the full projection
  near(c.cam.x, projection(1), 12);
  near(c.cam.y, projection(-0.5), 12);
});

test("stop leaves the camera where it is", () => {
  const { c, tick } = setup();
  c.coast({ x: 2, y: 0 });
  tick(16, 6);
  const x = c.cam.x;
  c.stop();
  tick(16, 6);
  assert.equal(c.cam.x, x);
  assert.ok(!c.moving);
});

test("a spring reaches its target without overshooting and stops", () => {
  const { c, tick, applied } = setup();
  c.springTo({ x: 100, y: -40, zoom: 2 });
  tick(16, 120);
  assert.ok(!c.moving);
  near(c.cam.x, 100, 0.05);
  near(c.cam.y, -40, 0.05);
  near(c.cam.zoom, 2, 1e-4);
  assert.ok(Math.max(...applied.map((a) => a.x)) <= 100.05);
});

test("a spring carries the velocity it starts with", () => {
  const { c, tick, applied } = setup();
  c.springTo({ x: 0, y: 0, zoom: 1 }, { x: 2, y: 0, zoom: 0 });
  tick(16, 2);
  assert.ok(applied.at(-1)!.x > 0, "it first keeps moving the way it was going");
  tick(16, 200);
  near(c.cam.x, 0, 0.05);
});

test("the touch band stretches less than asked, never collapses, and is taken up again without a jump", () => {
  assert.equal(bandZoom(1.5, TOUCH_ZOOM_BAND), 1.5);
  for (const raw of [0.01, 0.1, 0.24, 2.1, 4, 50]) {
    const shown = bandZoom(raw, TOUCH_ZOOM_BAND);
    assert.ok(raw > 2 ? shown > MAX_ZOOM && shown < raw && shown < 2 * MAX_ZOOM : shown < MIN_ZOOM && shown > raw && shown > MIN_ZOOM / 2, `${raw} shows ${shown}`);
    near(Math.log(unbandZoom(shown, TOUCH_ZOOM_BAND)), Math.log(raw), 1e-9);
  }
});

const UIKIT = new URL("../../scripts/test/fixtures/uikit/reference", import.meta.url).pathname;
for (const stroke of ["pinch-past-max", "pinch-max-mid-band", "pinch-past-min", "pinch-min-mid-band"])
  test(`the touch band stretches and springs back as UIKit's did in ${stroke}`, () => {
    const { fields, rows } = JSON.parse(readFileSync(`${UIKIT}/${stroke}.json`, "utf8")) as FrameTrack;
    const at = (r: (number | null)[], f: string) => r[fields.indexOf(f)]!, apart = (r: (number | null)[]) => Math.hypot(at(r, "f1x") - at(r, "f2x"), at(r, "f1y") - at(r, "f2y"));
    const up = rows.findLastIndex((r) => at(r, "f2x") !== null) + 1, zooming = rows.slice(0, up).filter((r) => at(r, "gesture") === 2);
    // what the fingers asked for, by the last frame it showed as asked
    const within = zooming.findLast((r) => at(r, "zoom") > 0.26 && at(r, "zoom") < 1.95)!, past = zooming.filter((r) => Math.abs(Math.log(at(r, "zoom") / clampZoom(at(r, "zoom")))) > 1e-3);
    assert.ok(past.length > 3, `${past.length} frames past the limit`);
    for (const r of past) near(Math.log(bandZoom((at(within, "zoom") * apart(r)) / apart(within), TOUCH_ZOOM_BAND)), Math.log(at(r, "zoom")), 1e-3);

    // its spring back begins up to 23 ms after the frame of the lift; where the fingers' last move showed after that, no
    // frame has the zoom it began from
    const after = rows.slice(up), top = after[0]!, zoom = at(top, "zoom");
    if (after.some((r) => Math.abs(at(r, "zoom") - 1) > Math.abs(zoom - 1) + 1e-3)) return assert.equal(stroke, "pinch-min-mid-band");
    const off = (late: number) => {
      const { c, tick } = setup({ x: 0, y: 0, zoom });
      let t = 0, worst = 0;
      c.reboundZoom({ x: 0, y: 0 }, TOUCH_ZOOM_BAND);
      for (const r of after) {
        const ms = at(r, "t") - at(top, "t") - late;
        if (ms <= t) continue;
        tick(ms - t);
        t = ms;
        worst = Math.max(worst, Math.abs(c.cam.zoom - at(r, "zoom")) / Math.abs(zoom - clampZoom(zoom)));
      }
      assert.ok(t > 215 && !c.moving);
      return worst;
    };
    near(Math.min(...range(0, 24).map(off)), 0, 0.03);
  });

test("a touch let go past a limit springs back to it, and within it coasts on", () => {
  const { c, tick } = setup({ x: 0, y: 0, zoom: 3 });
  c.settle({ x: 100, y: 100 }, { x: 1, y: 0 });
  tick(16, 20);
  assert.deepEqual([c.cam.zoom, c.moving], [MAX_ZOOM, false]);
  near(c.cam.x, 100 - (100 / 3) * 2, 1e-9);
  c.settle({ x: 100, y: 100 }, { x: 1, y: 0 });
  assert.ok(c.moving);
});

test("a pan during a zoom's spring back moves the board with the finger, and its flick coasts on past the zoom's rest", () => {
  const f = { x: 100, y: 200 }, a = setup({ x: 0, y: 0, zoom: 2.6 }), b = setup({ x: 0, y: 0, zoom: 2.6 });
  for (const { c } of [a, b]) c.reboundZoom(f, TOUCH_ZOOM_BAND);
  for (let i = 1; i <= 4; i++) {
    b.c.panBy({ x: 16, y: -8 });
    a.tick();
    b.tick();
    assert.equal(b.c.cam.zoom, a.c.cam.zoom);
    near(b.c.cam.x, a.c.cam.x + 16 * i, 1e-9);
    near(b.c.cam.y, a.c.cam.y - 8 * i, 1e-9);
  }
  b.c.flick({ x: 1, y: -0.5 });
  let last = b.c.cam.x - a.c.cam.x, zoomedFor = 0;
  for (let i = 0; i < 200 && b.c.moving; i++) {
    if (b.c.cam.zoom !== MAX_ZOOM) zoomedFor = i;
    a.tick();
    b.tick();
    const x = b.c.cam.x - a.c.cam.x;
    assert.ok(x >= last - 1e-9 && x - last <= 16, `moved ${x - last} in frame ${i}`);
    last = x;
  }
  assert.ok(zoomedFor > 5, `the flick ended the spring back after ${zoomedFor} frames`);
  assert.equal(b.c.cam.zoom, MAX_ZOOM);
  near(last, 64 + projection(1), 12);
});

test("settling keeps the focus point still while the zoom returns", () => {
  const { c, tick } = setup();
  const f = { x: 100, y: 200 };
  c.set({ x: 0, y: 0, zoom: 3 });
  const world = { x: (f.x - 0) / 3, y: (f.y - 0) / 3 };
  c.settle(f);
  tick(16, 200);
  near(world.x * c.cam.zoom + c.cam.x, f.x, 0.1);
  near(world.y * c.cam.zoom + c.cam.y, f.y, 0.1);
});

test("settling inside the limits just coasts the pan", () => {
  const { c, tick } = setup();
  c.settle({ x: 0, y: 0 }, { x: 1, y: 0 });
  tick(16, 400);
  near(c.cam.x, projection(1), 12);
  assert.equal(c.cam.zoom, 1);
});

test("goal is where a spring ends, and the camera itself when nothing moves", () => {
  const { c, tick } = setup({ x: 0, y: 0, zoom: 0.25 });
  assert.deepEqual(c.goal(), { x: 0, y: 0, zoom: 0.25 });
  c.springTo({ x: 10, y: 20, zoom: 1 });
  tick();
  assert.ok(c.cam.zoom < 1);
  const g = c.goal();
  assert.equal(g.x, 10);
  assert.equal(g.y, 20);
  near(g.zoom, 1, 1e-9);
});

const DESK = { top: 0, bottom: 800, left: 0, right: 1200 };

test("revealing pans the least to show a rect, and nothing when it shows", () => {
  const cam = { x: 0, y: 0, zoom: 1 };
  assert.deepEqual(revealing(cam, { x: 1300, y: 100, w: 240, h: 48 }, DESK), { x: 1200 - 16 - (1300 + 240), y: 0, zoom: 1 });
  assert.equal(revealing(cam, { x: 100, y: 100, w: 240, h: 48 }, DESK), null);
});

test("revealing a card opened at 25 % while the zoom to 100 % springs keeps the card in the area at 100 %", () => {
  // a phone's board above its keyboard, and a card whose top centre shows at (380, 500) at 25 %
  const area = { top: 120, bottom: 538, left: 0, right: 402 };
  const card = { x: 0, y: 0, w: 240, h: 48 };
  const { c, tick } = setup({ x: 380 - 120 * 0.25, y: 500, zoom: 0.25 });
  // as App.beginEdit zooms: about the card's top centre
  c.springTo({ x: 380 - 120, y: 500, zoom: 1 });
  tick();
  const to = revealing(c.goal(), card, area)!;
  near(to.zoom, 1, 1e-9);
  const s = { x: card.x * to.zoom + to.x, y: card.y * to.zoom + to.y };
  assert.ok(s.x >= area.left && s.x + card.w <= area.right, `x ${s.x}`);
  assert.ok(s.y >= area.top && s.y + card.h <= area.bottom, `y ${s.y}`);
});

test("revealing pans each way the least it can, 16 pt in from the edge, at any zoom", () => {
  const a = { top: 100, bottom: 500, left: 0, right: 400 };
  const cam = { x: 0, y: 0, zoom: 2 };
  // world rects 50 × 20, shown 100 × 40 at zoom 2
  const cases: [string, { x: number; y: number }, { x: number; y: number } | null][] = [
    ["inside", { x: 50, y: 100 }, null],
    ["left of it", { x: -20, y: 100 }, { x: 56, y: 0 }],
    ["right of it", { x: 180, y: 100 }, { x: -76, y: 0 }],
    ["above it", { x: 50, y: 20 }, { x: 0, y: 76 }],
    ["below it", { x: 50, y: 240 }, { x: 0, y: -36 }],
    ["at the edge, inside the pad", { x: 2, y: 100 }, { x: 12, y: 0 }],
  ];
  for (const [what, at, shift] of cases) {
    const to = revealing(cam, { ...at, w: 50, h: 20 }, a);
    assert.deepEqual(to, shift && { x: shift.x, y: shift.y, zoom: 2 }, what);
  }
});

test("revealing a rect too big to show shows its left edge and its preferred one", () => {
  const a = { top: 100, bottom: 500, left: 0, right: 400 };
  const cam = { x: 0, y: 0, zoom: 1 };
  const big = { x: 100, y: 300, w: 500, h: 600 };
  assert.deepEqual(revealing(cam, big, a), { x: 16 - 100, y: 116 - 300, zoom: 1 });
  assert.deepEqual(revealing(cam, big, a, "bottom"), { x: 16 - 100, y: 484 - 900, zoom: 1 });
});

test("revealing shifts as the Mac's reveal does, by the shared cases", () => {
  type Case = { name: string; area: number[]; rect: number[]; pad: number; prefer: "top" | "bottom"; shift: [number, number] };
  for (const c of (fixture("reveal.json") as { cases: Case[] }).cases) {
    const [left, top, right, bottom] = c.area as [number, number, number, number];
    const [x, y, w, h] = c.rect as [number, number, number, number];
    const to = revealing({ x: 0, y: 0, zoom: 1 }, { x, y, w, h }, { left, top, right, bottom }, c.prefer, c.pad);
    assert.deepEqual([to?.x ?? 0, to?.y ?? 0], c.shift, c.name);
  }
});

test("revealing measures an area that starts in from the screen's edge by its own width", () => {
  // 380 shown and 16 each side is wider than the 400 from 40 to 440: its left edge shows, though its right is past 424
  const to = revealing({ x: 0, y: 0, zoom: 2 }, { x: 50, y: 100, w: 190, h: 20 }, { top: 100, bottom: 500, left: 40, right: 440 });
  assert.deepEqual(to, { x: 56 - 100, y: 0, zoom: 2 });
});

// Freeform on an iPhone 13 mini, 320 × 693 pt, measured with scripts/wda.py from its canvas in the accessibility tree.
const PHONE = { top: 0, bottom: 693, left: 0, right: 320 };

test("the board reaches 1,194 pt past its content on every side, whatever the zoom, as Freeform's does", () => {
  assert.equal(MARGIN, 1194);
  // an empty board is 2,388 square; one text box, 202 × 37, made it 2,590 × 2,425
  assert.deepEqual(boardOf({ x: 0, y: 0, w: 0, h: 0 }, null), { x: -1194, y: -1194, w: 2388, h: 2388 });
  assert.deepEqual(boardOf({ x: 10, y: 20, w: 202, h: 37 }, null), { x: -1184, y: -1174, w: 2590, h: 2425 });
});

test("the board takes in what showed, so it never ends on screen at rest", () => {
  const seen = { x: -5000, y: 0, w: 3200, h: 100 };
  assert.deepEqual(boardOf({ x: 0, y: 0, w: 0, h: 0 }, seen), { x: -5000, y: -1194, w: 6194, h: 2388 });
  assert.deepEqual(seenFrom({ x: 100, y: -50, zoom: 0.5 }, PHONE), { x: -200, y: 100, w: 640, h: 1386 });
});

test("the board reaches as the Mac's does, by the shared cases", () => {
  type V = [number, number, number, number];
  const r = ([x, y, w, h]: V) => ({ x, y, w, h });
  const f = fixture("board.json") as {
    margin: number;
    extent: { name: string; rects: V[]; extent: V }[];
    board: { name: string; content: V; seen: V | null; board: V }[];
    seen: { name: string; camera: [number, number, number]; area: V; seen: V }[];
    takeIn: { name: string; seen: V | null; shown: V; out: V }[];
  };
  assert.equal(MARGIN, f.margin);
  for (const c of f.extent) assert.deepEqual(extent(c.rects.map(r)), r(c.extent), c.name);
  for (const c of f.board) assert.deepEqual(boardOf(r(c.content), c.seen && r(c.seen)), r(c.board), c.name);
  for (const c of f.seen) {
    const [left, top, right, bottom] = c.area;
    assert.deepEqual(seenFrom({ x: c.camera[0], y: c.camera[1], zoom: c.camera[2] }, { left, top, right, bottom }), r(c.seen), c.name);
  }
  for (const c of f.takeIn) assert.deepEqual(takeIn(c.seen && r(c.seen), r(c.shown)), r(c.out), c.name);
});

test("a pan stops where the board's edge meets the screen's, at any zoom", () => {
  const board = boardOf({ x: 0, y: 0, w: 202, h: 37 }, null);
  for (const zoom of [1, 0.5]) {
    const l = panLimits(board, zoom, PHONE);
    near(board.x * zoom + l.x1, PHONE.left, 1e-9);
    near((board.x + board.w) * zoom + l.x0, PHONE.right, 1e-9);
    near(board.y * zoom + l.y1, PHONE.top, 1e-9);
    near((board.y + board.h) * zoom + l.y0, PHONE.bottom, 1e-9);
  }
});

test("a board smaller than the screen stays on it", () => {
  const board = { x: 0, y: 0, w: 1000, h: 1000 };
  const l = panLimits(board, 0.25, PHONE);
  assert.deepEqual([l.x0, l.x1], [0, 320 - 250]);
  assert.deepEqual([l.y0, l.y1], [0, 693 - 250]);
});

test("a pan pulled past the edge stretches as Freeform's: 40, 75 and 101 pt for 90, 190 and 290", () => {
  const l = { x0: -1000, x1: 0, y0: -1000, y1: 0 };
  for (const [pull, shown] of [[90, 40], [190, 75], [290, 101]]) {
    near(banded({ x: pull, y: 0, zoom: 1 }, l, PHONE).x, shown, 2.5);
  }
  // vertically over the screen's height: 43 and 122 pt for 90 and 290
  near(banded({ x: 0, y: 90, zoom: 1 }, l, PHONE).y, 43, 2.5);
  near(banded({ x: 0, y: 290, zoom: 1 }, l, PHONE).y, 122, 2.5);
});

test("the camera says when it comes to rest, after a coast or when there was nothing to coast", () => {
  const { c, tick } = setup();
  let rests = 0;
  c.onRest = () => rests++;
  c.coast({ x: 0, y: 0 });
  assert.equal(rests, 1);
  c.coast({ x: 1, y: 0 });
  tick(16, 10);
  assert.equal(rests, 1);
  tick(16, 400);
  assert.equal(rests, 2);
  c.springTo({ x: 0, y: 0, zoom: 1 });
  tick(16, 200);
  assert.equal(rests, 3);
});

// Chromium's Mac rubber band, after AppKit's: (x0 + 0.31·v·t)·e^(−12.5·t), t in seconds (content/renderer/input/
// input_scroll_elasticity_controller.cc, BSD). It sets off at once, where a spring eases in.
test("a stretch rebounds as a Mac's does: most of the way back in 100 ms, all of it by half a second", () => {
  const { c, tick } = setup({ x: 300, y: 0, zoom: 1 });
  c.rebound({ x: 0, y: 0, zoom: 1 });
  tick(4, 25);
  near(c.cam.x, 300 * Math.exp(-1.25), 3);
  tick(4, 100);
  assert.equal(c.cam.x, 0);
  assert.ok(!c.moving);
});

test("a rebound carries the speed it starts with: momentum overshoots a little before it comes back", () => {
  const { c, tick, applied } = setup({ x: 0, y: 0, zoom: 1 });
  c.rebound({ x: 0, y: 0, zoom: 1 }, { x: 5, y: 0 });
  tick(4, 200);
  const peak = Math.max(...applied.map((a) => a.x));
  near(peak, 0.31 * 5000 * 0.08 * Math.exp(-1), 2);
  assert.equal(c.cam.x, 0);
});

// AppKit's scroll view, from the owner's held pushes lifted with no momentum (web/test/appkit-edge.json): a critically
// damped spring at 19/s fits within 1.9 pt; it eases out of the stretch, half way back in 88 ms
test("a trackpad's stretch springs back as AppKit's does: half way in 88 ms, a tenth left at 205", () => {
  const { c, tick } = setup({ x: 300, y: 0, zoom: 1 });
  c.rebound({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, APPKIT_REBOUND);
  tick(4, 22);
  near(c.cam.x, 150, 4);
  tick(4, 29);
  near(c.cam.x, 30, 4);
  tick(4, 100);
  assert.equal(c.cam.x, 0);
});

test("a rebound from within a point of the edge still carries its speed out first", () => {
  for (const w of [undefined, APPKIT_REBOUND]) {
    const { c, tick, applied } = setup({ x: 0.6, y: 0, zoom: 1 });
    c.rebound({ x: 0, y: 0, zoom: 1 }, { x: 2, y: 0 }, w);
    tick(0, 1);
    tick(4, 150);
    // Chromium's curve peaks at 0.31·v/12.5/e, AppKit's spring at v/(ω·e)
    const peak = Math.max(...applied.map((a) => a.x)), expected = w ? 2000 / (w * Math.E) : (0.31 * 2000) / (12.5 * Math.E);
    assert.ok(Math.abs(peak - expected) < expected * 0.15, `${w ?? "Chromium's curve"}: peaked at ${peak.toFixed(1)}, ${expected.toFixed(1)} expected`);
    assert.equal(c.cam.x, 0);
  }
});

test("a coast that runs past the edge rebounds from it", () => {
  const { c, tick, applied } = setup({ x: -100, y: 0, zoom: 1 });
  c.limits = () => ({ x0: -1000, x1: 0, y0: -1000, y1: 1000 });
  c.coast({ x: 3, y: 0 });
  tick(4, 300);
  assert.ok(Math.max(...applied.map((a) => a.x)) > 0, "it went past");
  assert.equal(c.cam.x, 0);
});
