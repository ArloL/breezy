// Three stretches of the owner's "That Looked Off" of 2026-12-23 on the other Mac, 2612.0.270, made into strokes
// (scripts/looked-off-stroke.swift, scripts/reference-strokes/looked-off) and replayed on a board of about its size
// (fixtures/mac-looked-off/board.breezy) into main at 60d219f, the same Mac code:
//   node scripts/frames-fixture.ts --app <Breezy.app> --build main-<sha> --strokes scripts/reference-strokes/looked-off \
//     --out scripts/test/fixtures/mac-looked-off --board scripts/test/fixtures/mac-looked-off/board.breezy
// and into AppKit with a document of the board's size (reference-replay: BreezyReference --edge --board 6048x3901 and
// 6943x3983, --stage 1512x883, the stroke's start against that document).
// main-<sha> is what the rules must find: the owner's faults, as is reference, his own recording. edge-<sha> is the
// build whose board is its cards and a view's margin, whatever the view showed, taken the same way: what the rules
// over a pinch begun on a coast must find. coast-<sha> is the build that ends AppKit's coast as such a pinch begins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { track } from "../frames/check.ts";
import { answers, coasts, edgeLeaps, knobs, type Finding } from "../frames/rules.ts";
import { column } from "../frames/track.ts";
import type { FrameTrack } from "../../web/flight.ts";

const set = new URL("./fixtures/mac-looked-off/", import.meta.url).pathname;
const dir = (p: string) => readdirSync(set).find((d) => d.startsWith(p))!;
const broken = dir("main-"), coasting = dir("edge-"), build = dir("coast-");
const strokes = readdirSync(`${set}${build}`).map((f) => f.replace(".json", "")).sort();
// AppKit's replay holds no third stroke; any other file missing or unread, or a rule that throws, fails the test
const found = (who: string, rule: (t: FrameTrack) => Finding[]) => strokes.filter((s) => who !== "reference-replay" || existsSync(`${set}${who}/${s}.json`)).flatMap((s) => { const t = track(`${set}${who}/${s}.json`); return rule(t).map((f) => ({ s, t, f })); });
const said = (who: string, rule: (t: FrameTrack) => Finding[]) => found(who, rule).map(({ s, f }) => `${s}: ${f.say}`);
setTimeout(() => { console.error("mac-looked-off ran past 60 s"); process.exit(1); }, 60_000).unref();

/** Whether the pinch of `f` began mid-coast: inside the board, within 150 ms of a flick's last event, the view still on
 * its way in the 50 ms before, as AppKit coasts on by its own law after momentum's events. AppKit starts no magnify
 * then, on any document (100, 200 and 400 ms after a flick with no edge within 17,000 pt; it took the one 800 ms after),
 * unless its scroll is ended first, as two fingers at rest end it (`BoardScrollView.endCoast`). */
function midCoast(t: FrameTrack, f: Finding): boolean {
  const n = (k: string) => column(t, k).map((v) => v ?? 0);
  const [ts, z, x, y, w, h, bx, by, bw, bh, dx, dy] = ["t", "zoom", "camX", "camY", "viewW", "viewH", "boardX", "boardY", "boardW", "boardH", "wheelDX", "wheelDY"].map(n);
  const i = ts.indexOf(f.from), since = (ms: number, hit: (j: number) => boolean) => ts.some((u, j) => j > 0 && j <= i && ts[i] - u <= ms && hit(j));
  const inside = x[i] >= bx[i] && y[i] >= by[i] && x[i] + w[i] / z[i] <= bx[i] + bw[i] && y[i] + h[i] / z[i] <= by[i] + bh[i];
  return inside && since(150, (j) => dx[j] !== 0 || dy[j] !== 0) && since(50, (j) => Math.hypot(x[j] - x[j - 1], y[j] - y[j - 1]) * z[j] > 1);
}

test("every pinch zooms, also after a pan that ended at the board's edge, and one begun while a flick coasts", () => {
  assert.deepEqual(said(build, answers), []);
  // before the coast was ended for them, three were dead, one a stroke, each begun 40 to 100 ms after a flick's last
  // event, mid-coast: plain AppKit's. They are three of the owner's eight, two of them among main's seven, where the
  // view stood at the board's edge by then and none was mid-coast
  const dead = found(coasting, answers);
  assert.deepEqual(dead.map(({ s, t, f }) => `${s}, ${Math.round((f.from - (column(t, "t")[0] ?? 0)) / 1000)} s in`),
    ["edge-looked-flicks-1, 10 s in", "edge-looked-pinches-1, 5 s in", "edge-looked-quarter-1, 5 s in"]);
  for (const { s, t, f } of dead) assert.ok(midCoast(t, f), `${s}: ${f.say}, and not mid-coast`);
  assert.equal(said(broken, answers).length, 7);
  assert.equal(found(broken, answers).filter(({ t, f }) => midCoast(t, f)).length, 0);
  assert.equal(said("reference", answers).length, 8);
});

test("once a pinch has begun the board no longer coasts under it", () => {
  assert.deepEqual(said(build, coasts), []);
  // the same three pinches, and no other
  const ran = found(coasting, coasts), dead = found(coasting, answers);
  assert.equal(ran.length, 3);
  for (const { s, f } of ran) assert.ok(dead.some((d) => d.s === s && Math.abs(d.f.from - f.from) < 50), `${s}: ${f.say}`);
});

test("a flick let go near the board's edge reaches it by its coast, not in one frame", () => {
  assert.deepEqual(said(build, edgeLeaps), []);
  assert.equal(said(broken, edgeLeaps).length, 3);
  assert.equal(said("reference", edgeLeaps).length, 2);
});

test("the knobs travel with every pan, and none fills its track over a board larger than the view", () => {
  assert.deepEqual(said(build, knobs), []);
  for (const who of [broken, "reference"]) for (const s of strokes) assert.ok(said(who, knobs).some((l) => l.startsWith(s) && l.includes("filled its track")), `${who}, ${s}`);
  assert.deepEqual(said("reference-replay", knobs), []);
});

test("AppKit does the first two itself, with a document of the board's size: the reference is no measure for them", () => {
  assert.ok(said("reference-replay", answers).length >= 5);
  assert.ok(said("reference-replay", edgeLeaps).length >= 1);
});
