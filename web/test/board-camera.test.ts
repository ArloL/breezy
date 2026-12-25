// The board's camera without a page: the camera, a wheel's pan, and the board's reach and limits, as View shows them
// (web/board-camera.ts), on a fake clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BoardCamera } from "../board-camera.ts";
import { track } from "../../scripts/frames/check.ts";
import type { Cam } from "../types.ts";

/** A camera over an empty board in a 1000 × 800 view, its frames and timers run by `tick`. */
function setup(from: Cam = { x: 0, y: 0, zoom: 1 }) {
  let now = 0;
  let frames: ((t: number) => void)[] = [];
  const timers: { at: number; f: () => void; id: number }[] = [];
  let id = 0;
  const shown: Cam[] = [];
  const c = new BoardCamera({
    board: () => ({ cards: [], lanes: [] }), rectOf: () => ({ x: 0, y: 0, w: 0, h: 0 }),
    stage: () => ({ left: 0, top: 0, right: 1000, bottom: 800 }), apply: (cam) => shown.push({ ...cam }), rested: () => {},
    clock: {
      now: () => now, raf: (f) => (frames.push(f), ++id), caf: () => (frames = []),
      setTimer: (f, ms) => (timers.push({ at: now + ms, f, id: ++id }), id), clearTimer: (i) => { const k = timers.findIndex((t) => t.id === i); if (k >= 0) timers.splice(k, 1); },
    },
  });
  c.setCamera(from);
  const tick = (ms = 8, n = 1) => {
    for (let k = 0; k < n; k++) {
      now += ms;
      for (const t of timers.filter((t) => t.at <= now)) (timers.splice(timers.indexOf(t), 1), t.f());
      const due = frames;
      frames = [];
      for (const f of due) f(now);
    }
  };
  return { c, tick, shown };
}

test("a zoom grows the board to what it shows, and a rest keeps only what shows then", () => {
  const { c } = setup({ x: 500, y: 400, zoom: 1 });
  c.zoomAround({ x: 500, y: 400 }, 0.25);
  assert.ok(c.board().w >= 4000, `board ${JSON.stringify(c.board())} at 25 %`);
  c.setCamera({ x: 500, y: 400, zoom: 1 });
  c.rest();
  assert.deepEqual(c.board(), { x: -1194, y: -1194, w: 2388, h: 2388 });
});

test("a wheel pan past the board's edge stretches, and springs back once the stream rests", () => {
  // the view's left edge on the board's, at world -1194: x is the screen point of the world's origin
  const { c, tick } = setup({ x: 1194, y: 0, zoom: 1 });
  for (let i = 0; i < 10; i++) {
    c.wheelPan({ x: 40, y: 0 });
    tick(16);
  }
  const stretched = c.cam.x;
  assert.ok(stretched > 1194, `stretched to ${stretched}`);
  tick(8, 400);
  assert.ok(Math.abs(c.cam.x - 1194) < 1, `rests at ${c.cam.x}, the view's left on the board's edge at 1194`);
});

test("a board opened with the view past its edge takes in what shows: a first pan does not spring the view back", () => {
  // an empty board opened at the app's 75 %, 16 pt in, in a view as wide as the reference's, 1,495 pt: the view's right
  // edge 584 pt past the board's, and a first pan of the camera mode's sprang it back by as much (#384)
  const { c, tick } = setup();
  c.openAt({ x: 16 - 1100, y: 66, zoom: 0.75 });
  const x0 = c.cam.x, right = (1000 - x0) / 0.75, b = c.board();
  assert.ok(b.x + b.w >= right, `the board ends at ${b.x + b.w}, the view at ${right}`);
  for (let i = 0; i < 10; i++) (c.wheelPan({ x: 2, y: 0 }), tick(16));
  tick(8, 400);
  assert.ok(Math.abs(c.cam.x - (x0 + 20)) < 1, `rests at ${c.cam.x}, 20 pt on from ${x0}`);
});

const focus = { x: 500, y: 400 };
/** `n` ⌃-wheel pinch steps of `factor` about `focus`, 8 ms apart, each zoom as shown. */
const pinch = (s: ReturnType<typeof setup>, factor: number, n: number) =>
  Array.from({ length: n }, () => (s.c.wheelZoom(focus, factor, false), s.tick(8), s.c.cam.zoom));
const near = (a: number, b: number, e = 1e-9) => Math.abs(a - b) < e;

test("a ⌃-wheel pinch past 200 % stretches, never as far as it is pushed, and springs back to 200 % around the pointer once the stream rests", () => {
  const s = setup();
  const w = s.c.toWorld(focus);
  const zs = pinch(s, 1.05, 60);
  assert.ok(Math.max(...zs) > 2, `peaks at ${Math.max(...zs)}`);
  assert.ok(Math.max(...zs) < 2 * Math.exp(0.15), `peaks at ${Math.max(...zs)}`);
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 2), `rests at ${s.c.cam.zoom}`);
  const at = s.c.toScreen(w);
  assert.ok(Math.hypot(at.x - focus.x, at.y - focus.y) < 0.5, `the point under the pointer moved to ${JSON.stringify(at)}`);
});

test("a pinch out past 25 % stretches below it and springs back to 25 %", () => {
  const s = setup();
  const zs = pinch(s, 1 / 1.05, 60);
  assert.ok(Math.min(...zs) < 0.25, `reaches ${Math.min(...zs)}`);
  assert.ok(Math.min(...zs) > 0.25 * Math.exp(-0.15), `reaches ${Math.min(...zs)}`);
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 0.25), `rests at ${s.c.cam.zoom}`);
});

test("a pinch taken up again mid-spring does not jump", () => {
  const s = setup();
  pinch(s, 1.05, 60);
  s.tick(8, 120 / 8 + 3);
  const before = s.c.cam.zoom;
  assert.ok(before > 2, `still stretched at ${before}`);
  pinch(s, 1.0001, 1);
  assert.ok(Math.abs(s.c.cam.zoom - before) < 0.005, `${before} → ${s.c.cam.zoom}`);
});

test("a pinch turned back while stretched comes back through 200 % without a jump", () => {
  const s = setup();
  const zs = [...pinch(s, 1.05, 40), ...pinch(s, 1 / 1.05, 80)];
  // no step zooms by more than its own factor
  const jumps = zs.slice(1).map((z, i) => Math.abs(Math.log(z / zs[i]!)));
  assert.ok(Math.max(...jumps) <= Math.log(1.05) + 1e-9, `largest step ×${Math.exp(Math.max(...jumps))}`);
  assert.ok(zs.at(-1)! < 2, `ends at ${zs.at(-1)}`);
});

test("a pan begun while the zoom is stretched settles the zoom", () => {
  const s = setup();
  pinch(s, 1.05, 60);
  for (let i = 0; i < 10; i++) (s.c.wheelPan({ x: 5, y: 0 }), s.tick(8));
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 2), `rests at ${s.c.cam.zoom}`);
});

test("a mouse's ⌘-scroll notch stays clamped at 200 %, and ends a stretch", () => {
  const s = setup({ x: 0, y: 0, zoom: 1.9 });
  s.c.wheelZoom(focus, 1.25, true);
  assert.ok(near(s.c.cam.zoom, 2), `${s.c.cam.zoom}`);
  const t = setup();
  pinch(t, 1.05, 60);
  t.c.wheelZoom(focus, 1.25, true);
  t.tick(8, 200);
  assert.ok(near(t.c.cam.zoom, 2), `${t.c.cam.zoom}`);
});

test("⌘+ while stretched leaves the zoom within the limits", () => {
  const s = setup();
  pinch(s, 1.05, 60);
  s.c.zoomAround(focus, 2.5, true);
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 2, 1e-6), `${s.c.cam.zoom}`);
});

/** `n` steps of Safari's trackpad pinch of `factor` about `focus`, 8 ms apart, each zoom as shown. */
const safari = (s: ReturnType<typeof setup>, factor: number, n: number) =>
  Array.from({ length: n }, () => (s.c.pinchZoom(focus, factor), s.tick(8), s.c.cam.zoom));

test("Safari's trackpad pinch past 200 % stretches, holds the stretch while the fingers rest, and springs back around the pointer as they lift", () => {
  const s = setup();
  const w = s.c.toWorld(focus);
  const zs = safari(s, 1.05, 60), peak = Math.max(...zs);
  assert.ok(peak > 2 && peak < 2 * Math.exp(0.15), `peaks at ${peak}`);
  s.tick(8, 100);
  assert.equal(s.c.cam.zoom, zs.at(-1), "held past the ⌃-wheel's rest");
  s.c.pinchEnd();
  s.tick(8);
  assert.ok(s.c.cam.zoom < zs.at(-1)!, `springs back at once: ${s.c.cam.zoom}`);
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 2), `rests at ${s.c.cam.zoom}`);
  const at = s.c.toScreen(w);
  assert.ok(Math.hypot(at.x - focus.x, at.y - focus.y) < 0.5, `the point under the pointer moved to ${JSON.stringify(at)}`);
});

test("Safari's pinch out past 25 % stretches below it and springs back to 25 % as the fingers lift", () => {
  const s = setup();
  const low = Math.min(...safari(s, 1 / 1.05, 60));
  assert.ok(low < 0.25 && low > 0.25 * Math.exp(-0.15), `reaches ${low}`);
  s.c.pinchEnd();
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 0.25), `rests at ${s.c.cam.zoom}`);
});

test("Safari's pinch taken up again mid-spring does not jump", () => {
  const s = setup();
  safari(s, 1.05, 60);
  s.c.pinchEnd();
  s.tick(8, 3);
  const before = s.c.cam.zoom;
  assert.ok(s.c.camera.moving && before > 2, `springing at ${before}`);
  safari(s, 1.0001, 1);
  assert.ok(Math.abs(s.c.cam.zoom - before) < 0.005, `${before} → ${s.c.cam.zoom}`);
  assert.ok(!s.c.camera.moving, "the spring is taken up");
});

test("a ⌃-wheel's rest does not spring back Safari's pinch that followed it", () => {
  const s = setup();
  pinch(s, 1.05, 60);
  const [z] = safari(s, 1.0001, 1);
  s.tick(8, 100);
  assert.equal(s.c.cam.zoom, z);
});

test("a trackpad pinch stretches past 200 % as far as AppKit's did on the owner's pinch-in-past-max-1: 213 %", () => {
  // AppKit's own magnifications for the stroke, each a ⌃-wheel step of as much, at their times
  const ref = track(new URL("../../scripts/test/fixtures/mac-pinch/reference-replay/pinch-in-past-max-1.json", import.meta.url).pathname);
  const col = (k: string) => ref.fields.indexOf(k), [t0] = ref.rows[0]!;
  const s = setup({ x: 0, y: 0, zoom: ref.rows[0]![col("zoom")]! });
  let now = t0!, peak = 0;
  for (const r of ref.rows) {
    if (r[col("magnify")]) s.c.wheelZoom(focus, 1 + r[col("magnify")]!, false);
    s.tick(Math.max(0, r[0]! - now));
    now = r[0]!;
    peak = Math.max(peak, s.c.cam.zoom);
  }
  assert.ok(Math.abs(peak - 2.132) < 0.03, `peaks at ${peak}`);
});

/** A pinch past 200 %, its stream rested and its spring back under way. */
const springing = () => {
  const s = setup();
  pinch(s, 1.05, 60);
  s.tick(8, 120 / 8 + 3);
  assert.ok(s.c.camera.moving && s.c.cam.zoom > 2, `springing at ${s.c.cam.zoom}`);
  return s;
};

test("a press during the zoom's spring back catches no stretch: the spring runs on to 200 %", () => {
  const s = springing();
  s.c.camera.catch();
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 2), `rests at ${s.c.cam.zoom}`);
});

test("a pan that stops the zoom's spring back springs the zoom back once the pan comes to rest", () => {
  // a drag's moves, as a mouse's or native panning's scroll set the camera, and its end's coast
  const s = springing();
  for (let i = 0; i < 5; i++) (s.c.setCamera({ ...s.c.cam, x: s.c.cam.x + 10 }), s.tick(8));
  s.c.camera.coast({ x: 0, y: 0 });
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 2), `rests at ${s.c.cam.zoom}`);
});

test("a board that rests while its zoom is past a limit springs the zoom back, as native panning's scroll end rests it", () => {
  const s = springing();
  s.c.camera.stop();
  s.c.rest();
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 2), `rests at ${s.c.cam.zoom}`);
});

test("a fast pinch's step as large as a mouse's notch, mid-pinch, goes on stretching", () => {
  // Firefox's fastest pinch-outs reach the cap of 25 pt a step (pinch-out-fast-6, 7, 10, 11)
  const s = setup({ x: 0, y: 0, zoom: 0.3 });
  pinch(s, 1 / 1.05, 10);
  const before = s.c.cam.zoom;
  assert.ok(before < 0.25, `stretched to ${before}`);
  s.c.wheelZoom(focus, Math.exp(-0.25), true);
  assert.ok(s.c.cam.zoom < before, `${before} → ${s.c.cam.zoom}`);
});

test("an animation begun before the pinch's stream rests is not undone by its spring back", () => {
  const s = setup();
  pinch(s, 1.05, 60);
  s.c.setCamera({ x: -3000, y: 0, zoom: 2 }, true);
  s.tick(8, 300);
  assert.ok(near(s.c.cam.zoom, 2, 1e-3) && Math.abs(s.c.cam.x + 3000) < 1, `${JSON.stringify(s.c.cam)}`);
});

test("a zoom a touch left stretched springs back around the view's centre, not the pointer of a trackpad's pinch before it", () => {
  // a ⌃-wheel pinch sprung back from past 200 %, one that never reached it, and Safari's, sprung back as its fingers lift
  for (const [steps, safari] of [[60, false], [5, false], [60, true]] as const) {
    const s = setup(), corner = { x: 100, y: 100 }, centre = { x: 500, y: 400 };
    for (let i = 0; i < steps; i++) (safari ? s.c.pinchZoom(corner, 1.05) : s.c.wheelZoom(corner, 1.05, false), s.tick(8));
    if (safari) s.c.pinchEnd();
    s.tick(8, 200);
    assert.ok(s.c.cam.zoom <= 2, `rests at ${s.c.cam.zoom}`);
    // a touch pinch's stretch, its settle stopped by a pan, at rest
    const w = s.c.toWorld(centre);
    s.c.setCamera({ x: centre.x - w.x * 2.3, y: centre.y - w.y * 2.3, zoom: 2.3 });
    s.c.rest();
    s.tick(8, 200);
    assert.ok(near(s.c.cam.zoom, 2), `rests at ${s.c.cam.zoom}`);
    const at = s.c.toScreen(w);
    assert.ok(Math.hypot(at.x - centre.x, at.y - centre.y) < 0.5, `after ${steps} steps${safari ? " of Safari's" : ""}, the point at the centre moved to ${JSON.stringify(at)}`);
  }
});

test("a ⌃-wheel pinch during a touch pinch's settle, stretched further than a trackpad's band reaches, does not jump", () => {
  const s = setup();
  // a touch pinch's stretch, e³ times the limit by UIKit's band, and its settle begun
  const zoom = 3.9;
  s.c.setCamera({ x: focus.x * (1 - zoom), y: focus.y * (1 - zoom), zoom });
  s.c.camera.settle(focus);
  s.tick(8, 2);
  const before = s.c.cam.zoom;
  assert.ok(before > 2 * Math.exp(0.26), `stretched to ${before}`);
  const zs = [before, ...pinch(s, 1.0001, 1), ...pinch(s, 1 / 1.05, 40)];
  // no step zooms by more than its own factor, and the pinch out brings the zoom back
  const jumps = zs.slice(1).map((z, i) => Math.abs(Math.log(z / zs[i]!)));
  assert.ok(Math.max(...jumps) <= Math.log(1.05) + 1e-9, `largest step ×${Math.exp(Math.max(...jumps))}, from ${before}`);
  assert.ok(zs.at(-1)! < before - 0.05, `${before} → ${zs.at(-1)}`);
  s.tick(8, 200);
  assert.ok(near(s.c.cam.zoom, 2), `rests at ${s.c.cam.zoom}`);
});

test("a pinch taken up again mid-spring, the spring bringing the board back within its edge too, does not jump in x or y", () => {
  // past 200 % and past the board's right and bottom edges, at rest: the spring back shifts the board as it zooms
  const s = setup({ x: 3000, y: 2800, zoom: 2.2 });
  s.c.rest();
  s.tick(8, 5);
  const shift = s.c.camera.around?.shift;
  assert.ok(shift && Math.abs(shift.x) > 100 && Math.abs(shift.y) > 100, `shifting by ${JSON.stringify(shift)}`);
  const before = { ...s.c.cam };
  assert.ok(before.zoom > 2.05 && before.x < 3000 - 10, `mid-spring at ${JSON.stringify(before)}`);
  pinch(s, 1.0001, 1);
  const after = s.c.cam;
  assert.ok(Math.abs(after.x - before.x) < 1 && Math.abs(after.y - before.y) < 1 && Math.abs(after.zoom - before.zoom) < 0.005, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  s.tick(8, 300);
  const l = s.c.limits(2);
  assert.ok(near(s.c.cam.zoom, 2) && s.c.cam.x <= l.x1 + 0.5 && s.c.cam.y <= l.y1 + 0.5, `rests at ${JSON.stringify(s.c.cam)}, within ${JSON.stringify(l)}`);
});

/** AppKit's zoom at 100 %, pinched with made-up steps in the reference app on 2026-12-19 (#385): `steps`, each a
 * magnification and how often; its zoom after each; and where it came to rest. */
const holds: { name: string; start: number; steps: [number, number][]; zooms: number[]; rest: number }[] =
  JSON.parse(readFileSync(new URL("./appkit-hold.json", import.meta.url), "utf8"));
/** A pinch of `h`'s steps about `focus`, each zoom as shown. */
const pinched = (s: ReturnType<typeof setup>, h: (typeof holds)[number]) =>
  h.steps.flatMap(([m, n]) => Array.from({ length: n }, () => (s.c.wheelZoom(focus, 1 + m, false), s.tick(8), s.c.cam.zoom)));

for (const h of holds)
  test(`a pinch holds at 100 % as AppKit's does: ${h.name}`, () => {
    const s = setup({ x: 0, y: 0, zoom: h.start }), zs = pinched(s, h);
    // up to the step that would pass a limit, where the bands take over
    const ms = h.steps.flatMap(([m, n]) => Array<number>(n).fill(m)), asked = (i: number) => (i ? h.zooms[i - 1]! : h.start) * (1 + ms[i]!);
    const past = ms.findIndex((_, i) => asked(i) > 2 || asked(i) < 0.25);
    h.zooms.slice(0, past < 0 ? undefined : past).forEach((z, i) => assert.ok(near(zs[i]!, z, 0.002), `step ${i}: ${zs[i]}, AppKit ${z}`));
    if (past >= 0) return;
    s.tick(8, 200);
    assert.ok(near(s.c.cam.zoom, h.rest, 0.002), `rests at ${s.c.cam.zoom}, AppKit at ${h.rest}`);
  });

const held = holds.find((h) => h.name === "lifted past 100 %")!;

test("a pinch held past 100 % comes to rest at 100 % exactly, the point under the pointer kept", () => {
  const s = setup({ x: 0, y: 0, zoom: held.start }), w = s.c.toWorld(focus);
  assert.ok(pinched(s, held).at(-1)! > 1.02);
  s.tick(8, 200);
  assert.equal(s.c.cam.zoom, 1);
  const at = s.c.toScreen(w);
  assert.ok(Math.hypot(at.x - focus.x, at.y - focus.y) < 0.5, JSON.stringify(at));
});

test("Safari's pinch held past 100 % springs to it as the fingers lift", () => {
  const s = setup({ x: 0, y: 0, zoom: 0.9 });
  for (let i = 0; i < 40; i++) (s.c.pinchZoom(focus, 1.01), s.tick(8));
  assert.ok(s.c.cam.zoom > 1, `${s.c.cam.zoom}`);
  s.c.pinchEnd();
  s.tick(8, 60);
  assert.equal(s.c.cam.zoom, 1);
});

test("a pan that follows a held pinch before it rests ends at 100 %", () => {
  const s = setup({ x: 0, y: 0, zoom: held.start });
  pinched(s, held);
  for (let i = 0; i < 10; i++) (s.c.wheelPan({ x: 5, y: 0 }), s.tick(8));
  s.tick(8, 200);
  assert.equal(s.c.cam.zoom, 1);
});

test("a zoom set by the app after a held pinch stays where it was set", () => {
  const s = setup({ x: 0, y: 0, zoom: held.start });
  pinched(s, held);
  s.c.zoomAround(focus, 1.25);
  s.tick(8, 200);
  assert.equal(s.c.cam.zoom, 1.25);
});

test("an animated zoom asked for while one is under way goes on from where that was going", () => {
  const s = setup({ x: 100, y: 50, zoom: 1 });
  const w = s.c.toWorld(focus);
  s.c.zoomAround(focus, 0.8, true);
  s.tick(8, 5);
  s.c.zoomAround(focus, s.c.camera.goal().zoom * 0.8, true);
  s.tick(8, 400);
  assert.ok(near(s.c.cam.zoom, 0.64, 1e-6), `${s.c.cam.zoom}`);
  const at = s.c.toScreen(w);
  assert.ok(Math.hypot(at.x - focus.x, at.y - focus.y) < 0.1, JSON.stringify(at));
});

test("an animated zoom holds its point still all the way, not only at its end", () => {
  // far from the world's origin, where x, y and the zoom on springs of their own swung it 200 pt off and back
  const s = setup({ x: 500 - 3000 * 0.28, y: 400 - 1000 * 0.28, zoom: 0.28 });
  const held = (c: { x: number; y: number }, w: { x: number; y: number }) => {
    const at = s.c.toScreen(w);
    assert.ok(Math.hypot(at.x - c.x, at.y - c.y) < 0.01, `${JSON.stringify(at)} at ${s.c.cam.zoom}`);
  };
  const w = s.c.toWorld(focus);
  s.c.zoomAround(focus, 1, true);
  for (let i = 0; i < 10; i++) (s.tick(), held(focus, w));
  assert.ok(s.c.camera.moving && s.c.cam.zoom > 0.3, `${s.c.cam.zoom}`);
  // where it is going stays known, for a second press
  assert.deepEqual(s.c.camera.goal(), { x: focus.x - w.x, y: focus.y - w.y, zoom: 1 });
  for (let i = 0; i < 200; i++) (s.tick(), held(focus, w));
  assert.ok(!s.c.camera.moving);
  assert.equal(s.c.cam.zoom, 1);
});
