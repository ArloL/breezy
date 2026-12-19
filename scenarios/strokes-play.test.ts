// How level 3 turns a capture's rows into the browser input it can send in time (scenarios/strokes-play.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { agrees, frameMs, inputSpan, judged, merge, playUntil, travelGap } from "./strokes-play.ts";

const fields = ["t", "px", "py", "wheelDX", "wheelDY", "magnify"];

test("rows due at once go as one step: their pans summed, the browser's way round", () => {
  const s = merge(fields, [[0, 10, 20, 3, -4, 0], [8, 12, 22, 1, -2, 0]]);
  assert.deepEqual(s.pan, { dx: -4, dy: 6 });
  assert.deepEqual(s.at, { x: 12, y: 22 });
  assert.deepEqual(s.zoom, []);
});

test("a pinch's rows due at once go as ⌃-wheel steps of at most 25, as the app takes each step only so far", () => {
  // three frames of zoom × 0.8 each: ln(0.8³)/0.01 is −66.9 of deltaY, the other way round, in three steps of 22.3
  const s = merge(fields, [[0, 0, 0, 0, 0, -0.2], [8, 0, 0, 0, 0, -0.2], [16, 0, 0, 0, 0, -0.2]]);
  assert.equal(s.zoom.length, 3);
  assert.ok(s.zoom.every((d) => Math.abs(d - 22.314) < 0.01), `${s.zoom}`);
  assert.equal(s.pan, null);
});

test("a track's input span runs from its first frame with input to its last", () => {
  assert.equal(inputSpan({ fields, rows: [[0, 0, 0, 0, 0, 0], [40, 0, 0, 1, 0, 0], [90, 0, 0, 0, 0, 0.1], [300, 0, 0, 0, 0, 0]] }), 50);
  assert.equal(inputSpan({ fields, rows: [[0, 0, 0, 0, 0, 0]] }), 0);
});

test("a stroke too slow to judge on either run is left out of the comparison, and a borderline one's curve too", () => {
  const strokes = ["a", "b", "c", "d"];
  // b was too slow on this runner, c on the one that wrote the ratchet, d near its curve line
  const found = { slow: ["b"], curve: ["a", "c", "d"] }, known = { slow: ["c"], curve: ["a", "b"], follow: ["c"] };
  assert.deepEqual(judged(found, { strokes, known, borderline: ["d"] }), { curve: ["a"] });
  assert.deepEqual(judged(known, { strokes, known: found, borderline: ["d"] }), { curve: ["a"] });
});

test("a stroke either side of its line from one play to the next agrees with its list on one of three, a change on none", async () => {
  // WebKit's pinch-in-past-max-4, its gap near 0.09 or near 0.17 of 0.12 allowed (#385)
  const over = { curve: ["s"] }, under = {}, known = { curve: ["s", "other"], path: ["other"] };
  const playing = (...plays: Record<string, string[]>[]) => { let n = 0; return { play: async () => plays[n++]!, count: () => n }; };
  const ok = (k: Record<string, string[]>) => (p: Record<string, string[]>) => agrees("s", p, k, false);
  const flips = playing(under, over, under);
  assert.deepEqual(await playUntil(flips.play, ok(known), 3), over);
  assert.equal(flips.count(), 2);
  const gone = playing(under, under, under);
  assert.deepEqual(await playUntil(gone.play, ok(known), 3), under);
  assert.equal(gone.count(), 3);
  const fresh = playing({ follow: ["s"] }, { follow: ["s"] }, { follow: ["s"] });
  assert.deepEqual(await playUntil(fresh.play, ok({}), 3), { follow: ["s"] });
  assert.ok(agrees("s", under, known, true), "a borderline curve counts as whatever the list holds");
  assert.ok(agrees("s", { slow: ["s"] }, known, false), "a play too slow to judge says nothing against the list");
});

test("a track's frame is the median time between its rows, as a browser at 60 Hz draws every 17 ms", () => {
  assert.equal(frameMs({ fields: ["t"], rows: [[0], [8], [16], [40]] }), 8);
  assert.equal(frameMs({ fields: ["t"], rows: [[0], [17], [33], [50], [67]] }), 17);
});

test("a pan's camera travels as far as its wheel deltas, AppKit's way round: a camera read 5 % short of the scroll does not", () => {
  // pinch-pan-13 as synthetic input played it in Firefox: 130 by −117 pt of deltas moved the view −130 by 116.5
  const f = ["t", "zoom", "camX", "camY", "wheelDX", "wheelDY"];
  const played = { fields: f, rows: [[0, 1, -756, -474.5, 0, 0], [8, 1, -800, -430, 50, -40], [16, 1, -886, -358, 80, -77]] };
  assert.ok(travelGap(played) < 1, `${travelGap(played)}`);
  // native-scroll-scale: the camera at 0.95 of where the scroll is
  const short = { fields: f, rows: played.rows.map((r) => [r[0]!, r[1]!, r[2]! * 0.95, r[3]! * 0.95, r[4]!, r[5]!]) };
  assert.ok(travelGap(short) > 2, `${travelGap(short)}`);
});

