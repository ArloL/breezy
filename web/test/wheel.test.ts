import { test } from "node:test";
import assert from "node:assert/strict";
import { DoubleTap, doubleTapZoom, wheelAction, LINE } from "../wheel.ts";
import type { WheelPan } from "../wheel.ts";
import { readFileSync } from "node:fs";
import { replay, trace } from "./helpers/replay.ts";
import { referenceLimits } from "./helpers/measures.ts";
import { rubber } from "../physics.ts";
import { TRACKPAD_BAND } from "../camera.ts";

const wheel = (e: Partial<Parameters<typeof wheelAction>[0]>) => wheelAction({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, ...e });

test("scrolling pans against the delta", () => {
  assert.deepEqual(wheel({ deltaX: 5, deltaY: -10 }), { pan: { x: -5, y: 10 } });
});

test("a wheel counting lines pans 16 pt a line", () => {
  assert.deepEqual(wheel({ deltaY: 3, deltaMode: 1 }), { pan: { x: -0, y: -3 * LINE } });
});

test("a ⇧-wheel pans sideways: Firefox off the Mac leaves its delta upright, a Mac's trackpad means it so", () => {
  const e = { deltaX: 0, deltaY: 3, deltaMode: 1, ctrlKey: false, metaKey: false, shiftKey: true };
  assert.deepEqual(wheelAction(e, false), { pan: { x: -3 * LINE, y: 0 } });
  assert.deepEqual(wheelAction(e, true), { pan: { x: -0, y: -3 * LINE } });
  assert.deepEqual(wheelAction({ ...e, deltaX: 3, deltaY: 0 }, false), { pan: { x: -3 * LINE, y: -0 } });
});

test("a pinch, or ⌘-scroll, zooms: up zooms in", () => {
  assert.ok(Math.abs(wheel({ deltaY: -10, ctrlKey: true }).zoom! - Math.exp(0.1)) < 1e-9);
  assert.ok(wheel({ deltaY: 10, metaKey: true }).zoom! < 1);
});

test("a mouse wheel's large notch zooms one step, not to a limit", () => {
  assert.ok(Math.abs(wheel({ deltaY: -100, ctrlKey: true }).zoom! - Math.exp(0.25)) < 1e-9);
  assert.ok(Math.abs(wheel({ deltaY: 3, deltaMode: 1, ctrlKey: true }).zoom! - Math.exp(-0.25)) < 1e-9);
});

test("a pinch's ⌃-wheel is no notch; a mouse's is", () => {
  assert.equal(wheel({ deltaY: -3, ctrlKey: true }).notch, false);
  assert.equal(wheel({ deltaY: -100, ctrlKey: true }).notch, true);
  assert.equal(wheel({ deltaY: -3, deltaMode: 1, ctrlKey: true }).notch, true);
});

// A real trackpad's stream past the board's edge, in Chrome on a Mac, replayed. Before WheelPan, the stretch sat
// frozen at its cap while the momentum ran out, 1 to 1.25 s, and sprang back only 140 ms after its last event.
const EDGES = { x0: -631.5, x1: 895.5, y0: -1e5, y1: 1e5 };
const [slow, held, flick, slowing, lifted, firefox, pushOn] = trace.gestures;
/** How far `g`'s deltas pushed the board on between `t0` and `t1`, in pt. */
const pulled = (g: (typeof trace.gestures)[number], t0: number, t1: number) => -g.events.filter(([t]) => t >= t0 && t <= t1).reduce((n, e) => n + e[1], 0);
const past = (x: number) => x > EDGES.x1 + 1 || x < EDGES.x0 - 1;
const lastPast = (xs: [number, number][]) => xs.findLast(([, x]) => past(x))?.[0] ?? 0;

test("past the edge a trackpad's stretch never sits still while its deltas keep coming", () => {
  for (const g of trace.gestures) {
    const xs = replay(g, EDGES);
    for (let k = 3; k < xs.length; k++) {
      const still = xs.slice(k - 3, k + 1).every(([, x]) => x === xs[k][1]);
      const fed = g.events.some(([t, dx]) => dx && t > xs[k - 3][0] && t <= xs[k][0]);
      assert.ok(!(still && fed && past(xs[k][1])), `${g.name}: still at ${xs[k][1]} past the edge at ${xs[k][0]} ms`);
    }
  }
});

test("momentum carrying the board past the edge bounces straight back, as a coast does", () => {
  const xs = replay(flick, EDGES);
  const crossed = xs.find(([, x]) => past(x))![0];
  assert.ok(lastPast(xs) - crossed <= 700, `back ${lastPast(xs) - crossed} ms after crossing`);
  assert.ok(lastPast(replay(slow, EDGES)) <= 1800, "a push then its momentum, back 0.6 s after the momentum began");
  assert.equal(xs.at(-1)![1], EDGES.x0);
});

test("a slow drag past the edge stays stretched under the finger, however it slows, and rebounds once the finger stops", () => {
  for (const g of [held, slowing, lifted, firefox]) {
    const xs = replay(g, EDGES);
    const pushing = g.events.findLast(([, dx, dy]) => Math.hypot(dx, dy) >= 3)![0];
    assert.ok(xs.springs.every((t) => t > pushing), `${g.name}: sprang back at ${xs.springs} while the finger pushed, to ${pushing} ms`);
    const over = xs.map(([, x]) => x - EDGES.x1);
    for (let k = 1; k < over.length; k++) assert.ok(over[k] >= over[k - 1] - 0.5 || xs[k][0] > pushing, `${g.name}: gave way at ${xs[k][0]} ms`);
    assert.ok(lastPast(xs) - pushing <= 700, `${g.name}: back ${lastPast(xs) - pushing} ms after the finger's last push`);
    assert.equal(xs.at(-1)![1], EDGES.x1);
  }
  const held1900 = replay(held, EDGES).find(([t]) => t >= 1900)![1] - EDGES.x1, band = rubber(pulled(held, 0, 1900), trace.stage.w, TRACKPAD_BAND);
  assert.ok(Math.abs(held1900 - band) < 3, `stretched ${held1900.toFixed(1)} pt while the finger pushes, the band giving ${band.toFixed(1)}`);
});

test("a wheel stream is kept as one flight entry: each delta, the camera it gave, and where momentum was taken from its deltas", () => {
  const streams: Parameters<WheelPan["onStream"]>[0][] = [];
  replay(flick, EDGES, 120, (s) => streams.push(s));
  assert.equal(streams.length, 1);
  const s = streams[0];
  assert.equal(s.events.length, flick.events.length);
  const [t, dx, dy, x] = s.events[0] as number[];
  assert.deepEqual([t, dx, dy], [0, -flick.events[0][1], -flick.events[0][2]]);
  assert.ok(Math.abs(x - (flick.from.x - flick.events[0][1])) < 0.1);
  const taken = replay(flick, EDGES);
  assert.deepEqual(s.bounced, [Math.min(...taken.springs, ...taken.coasts)]);
  assert.deepEqual(s.limits, [EDGES.x0, EDGES.x1, EDGES.y0, EDGES.y1]);
});

test("a wheel stream keeps when it began, so that a stroke split into streams joins up again", () => {
  const streams: Parameters<WheelPan["onStream"]>[0][] = [];
  replay(flick, EDGES, 120, (s) => streams.push(s));
  assert.equal(streams[0].at, flick.events[0][0]);
});

test("a drag begun as momentum dies away is a drag, even slower than the momentum was", () => {
  // the push bounced at 703 ms; its momentum died by 1,500, and from 1,600 a slow drag went on the same way
  const xs = replay(pushOn, EDGES);
  assert.equal(xs.springs.length >= 1, true);
  const stretched = xs.filter(([t]) => t >= 1800 && t <= 3300).map(([, x]) => x - EDGES.x1);
  const band = rubber(pulled(pushOn, 1600, 3300), (pushOn.stage ?? trace.stage).w, TRACKPAD_BAND);
  assert.ok(Math.abs(Math.max(...stretched) - band) < 3, `the slow drag stretched ${Math.max(...stretched).toFixed(1)} pt, the band giving ${band.toFixed(1)}`);
});

test("a trackpad stretches past the edge as AppKit does, far stiffer than a finger on glass: 1,200 pt pushed stretches 78 on a 1,158 pt board", () => {
  const limits = { x0: -36, x1: 1194, y0: -330, y1: 1194 };
  const push = { name: "push", stage: { w: 1158, h: 864 }, from: { x: 1194, y: 432, zoom: 1 }, restsAt: { x: 1194, y: 432 }, events: Array.from({ length: 300 }, (_, i) => [i * 8, -4, 0] as [number, number, number]) };
  const xs = replay(push, limits);
  const at = xs.find(([t]) => t >= 2392)![1] - limits.x1;
  assert.ok(Math.abs(at - 78.3) < 1.5, `stretched ${at.toFixed(1)} pt`);
});

// The owner's strokes at the board's edge, with when the finger lifted, as AppKit's replay of each was told
// (the fields of scripts/reference-fixture.ts's Fixture these tests read, declared here: the mutation run's copies hold
// only web/)
const edge: { cases: { name: string; stage: { w: number; h: number }; from: { x: number; y: number; zoom: number }; lift: number; firefox: [number, number, number][] }[] } = JSON.parse(readFileSync(new URL("./appkit-edge.json", import.meta.url), "utf8"));

test("momentum the Mac hands to one axis is taken from its deltas 10 to 30 ms after the lift, on the owner's straight flicks and releases", () => {
  // release-4 lifts at 2 pt an event, too slow to tell from a drag; the rest hand their momentum to one axis
  for (const c of edge.cases.filter((c) => /^(flick|release-[12356]$)/.test(c.name))) {
    const streams: Parameters<WheelPan["onStream"]>[0][] = [];
    replay({ name: c.name, stage: c.stage, from: c.from, restsAt: { x: 0, y: 0 }, events: c.firefox }, referenceLimits(c.stage), 120, (s) => streams.push(s));
    const taken = streams.flatMap((s) => s.bounced.map((b) => b + s.at - c.lift));
    assert.ok(taken.some((t) => t >= 10 && t <= 30), `${c.name}: taken ${taken.map(Math.round)} ms after the lift`);
  }
});

test("a mouse's wheel, on one axis only, is never taken for momentum: each notch pans as far as it says", () => {
  const notches = Array.from({ length: 12 }, (_, i) => [i * 16, 0, 53] as [number, number, number]);
  const xs = replay({ name: "mouse", stage: { w: 1158, h: 864 }, from: { x: 0, y: 0, zoom: 1 }, restsAt: { x: 0, y: 0 }, events: notches }, { x0: -1e5, x1: 1e5, y0: -1e5, y1: 1e5 });
  assert.deepEqual([xs.springs, xs.coasts], [[], []]);
  assert.equal(xs.track.at(-1)![2], -53 * 12);
});

test("momentum a held-up browser hands over two events at a time coasts on", () => {
  // the owner's pan-flick-6 in Firefox on 2026-12-19: after 22 ms with none, events of 49 pt came as 92 and 88
  const finger: [number, number, number][] = Array.from({ length: 12 }, (_, i) => [i * 8, i % 2, 20 + 4 * i]);
  const momentum: [number, number, number][] = Array.from({ length: 80 }, (_, i) => [96 + i * 8, 0, Math.max(1, 70 - i)]);
  const y = (t: number) => momentum.find(([u]) => u === t)![2];
  const late = [...momentum.filter(([t]) => t < 296), [310, 0, y(296)], [319, 0, y(304) + y(312)], [327, 0, y(320) + y(328)], ...momentum.filter(([t]) => t > 328)] as [number, number, number][];
  const went = (events: [number, number, number][]) => {
    const xs = replay({ name: "late", stage: { w: 1158, h: 864 }, from: { x: 0, y: 0, zoom: 1 }, restsAt: { x: 0, y: 0 }, events }, { x0: -1e5, x1: 1e5, y0: -1e5, y1: 1e5 });
    assert.equal(xs.coasts.length, 1);
    return xs.track.at(-1)![2];
  };
  assert.equal(went([...finger, ...late]), went([...finger, ...momentum]));
});

test("a flick coasts as far when the finger's last event comes with the momentum's first, in the same ms", () => {
  // the owner's pan-flick-3, whose last finger event, 277 pt, came so in one Firefox capture of two
  const finger: [number, number, number][] = [0, 8, 16, 24, 32, 40, 48, 56, 64, 72].map((t, i) => [t, i % 3, 20 + 12 * i]);
  const momentum: [number, number, number][] = Array.from({ length: 80 }, (_, i) => [104 + i * 8, 0, Math.max(1, 130 - 2 * i)]);
  const rests = (last: number) => replay({ name: "flick", stage: { w: 1158, h: 864 }, from: { x: 0, y: 0, zoom: 1 }, restsAt: { x: 0, y: 0 }, events: [...finger, [last, 1, 277], ...momentum] }, { x0: -1e5, x1: 1e5, y0: -1e5, y1: 1e5 }).track.at(-1)![2];
  const apart = rests(100), together = rests(104);
  assert.ok(Math.abs(together / apart - 1) < 0.02, `${together.toFixed(0)} pt with it, ${apart.toFixed(0)} pt after it`);
});

/** The places double tapped, given each wheel's [ms, deltaY, cancelable], all ⌃-wheels. */
function doubleTaps(wheels: [number, number, boolean?][]) {
  let now = 0, id = 0;
  const waiting = new Map<number, { f: () => void; at: number }>(), tapped: number[] = [], held: boolean[] = [];
  const tap = new DoubleTap((p) => tapped.push(p.x), { now: () => now, set: (f, ms) => (waiting.set(++id, { f, at: now + ms }), id), clear: (i) => void waiting.delete(i!) });
  const until = (t: number) => {
    for (const [i, w] of [...waiting]) if (w.at <= t) waiting.delete(i), w.f();
    now = t;
  };
  for (const [t, deltaY, cancelable = true] of wheels) {
    until(t);
    held.push(tap.take({ deltaX: 0, deltaY, ctrlKey: true, cancelable, clientX: t, clientY: 0 }));
  }
  until(1e6);
  return { tapped, held };
}

test("a two-finger double tap is one ⌃-wheel of no delta, alone", () => {
  assert.deepEqual(doubleTaps([[100, 0]]), { tapped: [100], held: [true] });
  assert.deepEqual(doubleTaps([[100, 0], [1400, 0]]).tapped, [100, 1400]);
});

test("a pinch's steps of no delta and its end are no double tap", () => {
  assert.deepEqual(doubleTaps([[100, 0], [108, -1.5], [116, -2]]).tapped, [], "its first step");
  assert.deepEqual(doubleTaps([[100, -1], [116, -2], [124, 0]]), { tapped: [], held: [false, false, false] }, "its last");
  assert.deepEqual(doubleTaps([[100, -1], [400, 0, false]]).tapped, [], "its end, which cannot be cancelled");
});

test("a double tap zooms from 100 % to 150 % and from anywhere else to 100 %, as AppKit's", () => {
  assert.deepEqual([1, 1.002, 1.5, 0.6, 3].map(doubleTapZoom), [1.5, 1.5, 1, 1, 1]);
});

const CORNER = { x0: -1e5, x1: 0, y0: -1e5, y1: 0 }, from = (x: number, y: number) => ({ stage: { w: 1495, h: 932 }, from: { x, y, zoom: 1 }, restsAt: { x: 0, y: 0 } });

test("a board stretched past one edge stops at the corner's other, as AppKit's, but for a large pull along it", () => {
  // the owner's edge-corner-1 to -4: pushing left from the left edge and up, 2 to 3 pt an event, AppKit's y stopped dead
  const pull = (dx: number, dy: number, n: number) => Array.from({ length: n }, (_, i): [number, number, number] => [i * 8, -dx, -dy]);
  const last = (events: [number, number, number][]) => replay({ name: "corner", ...from(0, -20), events }, CORNER).track.findLast(([t]) => t <= events.at(-1)![0])!;
  const [, x, y] = last(pull(3, 2, 60));
  assert.ok(x > 5, `x stretched ${x}`);
  assert.equal(y, 0);
  assert.equal(last(pull(12, 11, 20))[2], 0, "further along the stretched axis");
  assert.ok(last(pull(5, 14, 20))[2]! > 1, "a large pull along the other");
});

test("a flick into one edge coasts on along it as it bounces, by that axis's own speed, as AppKit's", () => {
  // the owner's edge-flick-3 and -5: AppKit went another 71 and 64 pt down the edge, where WheelPan stopped at the lift
  const finger = Array.from({ length: 10 }, (_, i): [number, number, number] => [i * 8, -40, -6]);
  const momentum = Array.from({ length: 60 }, (_, i): [number, number, number] => [80 + i * 8, -Math.max(1, 80 - i), 0]);
  const track = replay({ name: "flick", ...from(-100, -500), events: [...finger, ...momentum] }, CORNER).track;
  const lifted = track.findLast(([t]) => t <= 80)![2]!, rest = track.at(-1)!;
  // AppKit's coast from 0.75 pt/ms, a quarter of that times the 571 ms it takes: 107 pt, but for its slow end
  assert.ok(Math.abs(rest[2]! - lifted - 100) < 12, `${(rest[2]! - lifted).toFixed(0)} pt`);
  assert.equal(rest[1], 0, "back at the edge it bounced off");
});
