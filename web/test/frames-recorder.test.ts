// The recorder of frames: a row each animation frame while what shows or the input changes, in the Mac's fields, on a
// fake clock (docs/superpowers/plans/2026-11-26-breezy-native-reference-2-web.md, Task 3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Flight } from "../flight.ts";
import { FrameRecorder, WheelFrames, type FrameSource } from "../frames.ts";
import { Camera, TRACKPAD_ZOOM_BAND } from "../camera.ts";
import { continuity } from "../../scripts/frames/rules.ts";
import type { Cam } from "../types.ts";

function setup(step?: (t: number) => void) {
  let now = 0, hidden = false;
  const queue = new Map<number, (t: number) => void>();
  let id = 0;
  const flight = new Flight({ now: () => now });
  const state = { cam: { x: 0, y: 0, zoom: 1 } as Cam, coverTop: false, grid: 0 };
  const source: FrameSource = {
    cam: () => state.cam, stage: () => ({ w: 1200, h: 800 }), board: () => ({ x: -1194, y: -1194, w: 3000, h: 3000 }),
    coverTop: () => state.coverTop, gridShort: () => state.grid, step,
  };
  const r = new FrameRecorder(flight, source, {
    raf: (f) => (queue.set(++id, f), id), caf: (i) => queue.delete(i), hidden: () => hidden,
  });
  /** The frame of time `t`, its callbacks run when the clock reads `at`, in the order they asked, one cancelled skipped. */
  const frame = (t: number, at = t) => {
    now = at;
    for (const i of [...queue.keys()]) {
      const f = queue.get(i);
      queue.delete(i);
      f?.(t);
    }
  };
  const tick = (n = 1) => {
    for (let k = 0; k < n; k++) frame(now + 16);
  };
  const rows = () => flight.recording().frames?.rows ?? [];
  const col = (name: string) => rows().map((row) => row[Flight.frameFields.indexOf(name)]);
  const clock = { now: () => now, raf: (f: (t: number) => void) => (queue.set(++id, f), id), caf: (i: number) => void queue.delete(i) };
  return { r, flight, state, frame, tick, rows, col, queue, clock, setHidden: (h: boolean) => (hidden = h) };
}

test("a row each frame while the camera moves, one once still, then none", () => {
  const { r, state, tick, rows, queue } = setup();
  r.wake();
  for (let i = 1; i <= 5; i++) {
    state.cam = { x: -10 * i, y: 0, zoom: 1 };
    tick();
  }
  assert.equal(rows().length, 5);
  tick(40);
  assert.equal(rows().length, 6, "one row once still, and no more");
  assert.equal(queue.size, 0, "the loop stops once still");
});

test("a row keeps its frame's time, not the clock's as its callbacks ran late", () => {
  // level 3's pinch-in-past-max-6 in Firefox, 2026-11-30 (#351): each frame's time, as the spring back's steps place
  // it, the clock as its callbacks ran, 7 ms late at 3342, and the zoom it read, the step of the frame before: on the
  // clock, the late frame's step of two frames read as made in the 1 ms to the next row, and continuity found a jump
  const frames = [[3320, 3320, 2.10577], [3325.6, 3326, 2.10506], [3330.8, 3333, 2.10271], [3342, 3349, 2.09932], [3347.3, 3350, 2.0897],
    [3352.6, 3355, 2.08433], [3358, 3360, 2.07884]];
  const { r, flight, state, frame, col } = setup();
  state.cam = { x: 0, y: 0, zoom: 2.10577 };
  r.magnify(0, "began");
  frame(3200);
  r.magnify(0, "ended");
  for (const [t, at, zoom] of frames) {
    state.cam = { x: 0, y: 0, zoom: zoom! };
    frame(t!, at);
  }
  assert.deepEqual(continuity(flight.recording().frames!), []);
  assert.deepEqual(col("t"), [3200, ...frames.map(([t]) => t)]);
});

test("a row holds its own frame's step of the camera, though the recorder's callback runs first", () => {
  // level 3's pinch-in-past-max-1 in Firefox (#351): a frame 1.1 ms after the last in the spring back; the recorder,
  // looping since the pinch, asked for its frame before the spring did, so read the camera before its step, and each
  // row held the step of the frame before: 8.4 ms' worth in the row of 2528.0, and continuity found a jump
  let camera: Camera | null = null;
  const { r, flight, frame, col, clock, state } = setup((t) => camera!.stepNow(t));
  camera = new Camera((c) => ((state.cam = { ...c }), r.wake()), clock);
  camera.set({ x: 0, y: 0, zoom: 2.2 });
  r.magnify(0, "began");
  frame(2400);
  r.magnify(0, "ended");
  frame(2408.4);
  camera.reboundZoom({ x: 600, y: 400 }, TRACKPAD_ZOOM_BAND.w);
  const drawn: number[] = [];
  for (const t of [2416.8, 2425.2, 2433.6, 2442, 2450.4, 2458.8, 2467.2, 2475.6, 2484, 2492.4, 2500.8, 2509.2, 2517.6, 2526.9, 2528, 2536.4, 2544.8, 2553.2]) {
    frame(t);
    drawn.push(camera.cam.zoom);
  }
  assert.deepEqual(continuity(flight.recording().frames!), []);
  assert.deepEqual(col("zoom").slice(2), drawn);
});

test("camX is the board point at the view's top left", () => {
  const { r, state, tick, col } = setup();
  state.cam = { x: -200, y: -100, zoom: 2 };
  r.wake();
  tick();
  assert.deepEqual([col("camX")[0], col("camY")[0], col("zoom")[0]], [100, 50, 2]);
});

test("a native pinch's frames follow its transform", () => {
  const { r, state, tick, col } = setup();
  r.magnify(0, "began");
  for (let i = 1; i <= 4; i++) {
    state.cam = { x: 0, y: 0, zoom: 1 - i * 0.1 };
    r.magnify(-0.1, "changed");
    tick();
  }
  assert.deepEqual(col("zoom").map((z) => Math.round(z! * 10) / 10), [0.9, 0.8, 0.7, 0.6]);
});

test("a begin and an end in one frame both reach the frames", () => {
  const { r, tick, col } = setup();
  r.magnify(0, "began");
  r.magnify(0, "ended");
  tick(3);
  assert.deepEqual(col("gesture").slice(0, 2), [1, 3]);
});

test("wheel deltas are AppKit's way round", () => {
  const { r, tick, col } = setup();
  r.wheel(10, 0, 4, 0);
  tick();
  assert.deepEqual([col("wheelDX")[0], col("wheelPhase")[0]], [-10, 4]);
});

test("the first two touches are the fingers, the pinch's centre between them", () => {
  const { r, tick, col } = setup();
  r.pointer(7, 100, 200, true);
  r.pointer(3, 300, 400, true);
  tick();
  assert.deepEqual([col("f1x")[0], col("f1y")[0], col("f2x")[0], col("px")[0], col("py")[0]], [300, 400, 100, 200, 300]);
  r.pointer(3, null, null, true);
  r.pointer(7, null, null, true);
  tick();
  assert.equal(col("f1x")[1], null);
});

test("a native pan's touches are its fingers, those lifted gone", () => {
  const { r, tick, col } = setup();
  const at = (identifier: number, clientX: number, clientY: number) => ({ identifier, clientX, clientY });
  r.fingers([at(1, 100, 300)]);
  tick();
  r.fingers([at(1, 100, 280), at(2, 200, 300)]);
  tick();
  r.fingers([at(2, 210, 300)]);
  tick();
  r.fingers([]);
  tick();
  assert.deepEqual(col("f1x"), [100, 100, 210, null]);
  assert.deepEqual(col("f1y"), [300, 280, 300, null]);
  assert.deepEqual(col("f2x"), [null, 200, null, null]);
  assert.deepEqual(col("px"), [100, 150, 210, 210]);
});

test("a hidden page keeps no loop, and wakes on input", () => {
  const { r, tick, queue, setHidden, rows } = setup();
  setHidden(true);
  r.wake();
  assert.equal(queue.size, 0);
  setHidden(false);
  r.pointer(1, 10, 10, true);
  assert.equal(queue.size, 1);
  tick();
  assert.equal(rows().length, 1);
});

test("no loop while recording is off", () => {
  const g = globalThis as { __breezyNoFlight?: boolean };
  g.__breezyNoFlight = true;
  try {
    const { r, queue } = setup();
    r.wake();
    r.wheel(1, 1, 1, 0);
    assert.equal(queue.size, 0);
  } finally {
    delete g.__breezyNoFlight;
  }
});

test("the top bar covered and the grid short reach the frames", () => {
  const { r, state, tick, col } = setup();
  state.coverTop = true;
  state.grid = 40;
  r.wake();
  tick();
  assert.deepEqual([col("coverTop")[0], col("grid")[0]], [1, 40]);
});

test("a pinch begun as the last ended, in one frame, keeps its own begin", () => {
  const { r, state, tick, col } = setup();
  r.magnify(0, "began");
  r.magnify(0, "ended");
  r.magnify(0, "began");
  for (let i = 1; i <= 3; i++) {
    state.cam = { x: 0, y: 0, zoom: 1 + i * 0.1 };
    tick();
  }
  // the second pinch goes on: no end, and no gesture-less frame, while it does
  assert.deepEqual(col("gesture"), [1, 2, 2]);
});

test("a cancelled coast is not held", () => {
  const { r, state, tick, col } = setup();
  r.wheel(0, 0, 0, 16);
  tick();
  state.cam = { x: -5, y: 0, zoom: 1 };
  tick();
  assert.deepEqual(col("momentumPhase"), [16, 0]);
});

test("a mouse moving over the board starts no loop", () => {
  const { r, queue } = setup();
  r.pointer(1, 10, 10, false);
  assert.equal(queue.size, 0);
});

/** WheelFrames on the recorder, its timers by hand. */
function wheels(pinching = () => false) {
  const s = setup();
  let fire: (() => void) | null = null;
  const w = new WheelFrames(s.r, { rest: 120, setTimer: (f) => ((fire = f), 1), clearTimer: () => (fire = null), pinching });
  const ev = (deltaY: number, mods: { ctrlKey?: boolean; deltaMode?: number } = {}) => ({ deltaX: 0, deltaY, deltaMode: 0, ctrlKey: false, metaKey: false, clientX: 0, clientY: 0, ...mods });
  return { ...s, w, ev, rest: () => fire?.() };
}

test("a wheel pan turning into a ⌃-wheel pinch ends the pan's stream first", () => {
  const { w, ev, tick, col } = wheels();
  w.take(ev(10));
  tick();
  w.take(ev(5, { ctrlKey: true }));
  tick(2);
  assert.ok(col("wheelPhase").includes(8), `phases ${col("wheelPhase")}`);
  assert.deepEqual(col("gesture").slice(1, 3), [1, 2]);
});

test("a wheel's lines are points, as the app pans by them", () => {
  const { w, ev, tick, col } = wheels();
  w.take(ev(3, { deltaMode: 1 }));
  tick();
  assert.ok(Math.abs(col("wheelDY")[0]!) > 3 * 10, `wheelDY ${col("wheelDY")[0]} for 3 lines`);
});

test("a ⌃-wheel while Safari's own pinch is on is not a second pinch", () => {
  const { w, ev, tick, col } = wheels(() => true);
  w.take(ev(5, { ctrlKey: true }));
  tick();
  assert.deepEqual(col("gesture"), []);
});

test("a wheel stream ends after it rests", () => {
  const { w, ev, tick, col, rest } = wheels();
  w.take(ev(10));
  tick();
  rest();
  tick();
  assert.deepEqual(col("wheelPhase").slice(0, 2), [1, 8]);
});

test("a ⌃-wheel pinch's frames hold where it zooms", () => {
  const { w, tick, col } = wheels();
  w.take({ deltaX: 0, deltaY: 5, deltaMode: 0, ctrlKey: true, metaKey: false, clientX: 300, clientY: 200 });
  tick();
  assert.deepEqual([col("px")[0], col("py")[0]], [300, 200]);
});

test("a frame of several pinch steps keeps their whole scale: one plus its magnification is their product", () => {
  // pinch-pan-15's camera capture in Firefox put about 3 steps a frame; summed, a stroke's zoom read 0.4 % short, and
  // level 2's replay of it came to rest 3 pt from where Firefox did
  const { r, tick, col } = setup();
  r.magnify(0, "began");
  for (const by of [0.1, 0.1, -0.05]) r.magnify(by, "changed");
  tick(2);
  const m = col("magnify").find((v) => v)!;
  assert.ok(Math.abs(1 + m! - 1.1 * 1.1 * 0.95) < 1e-12, `1 + ${m}`);
});
