// Level 2 (docs/superpowers/plans/2026-11-26-breezy-feel-levels.md, Task 1): the owner's 41 reference strokes, as
// Firefox handed each to the page in camera mode (scripts/web-fixture.ts's captures), replayed in Node through the
// web core, the board's camera, the wheel's pan and the recorder of frames, and judged by every rule against AppKit's
// replay of the stroke, a pan's path from when it was posted, as web-pinch's. Each build's findings are held in
// web-core-strokes-known.json, a ratchet as web-pinch's. The pans' `path` findings, and pinch-pan-13's, five pans, are the
// platform's (#386, #402): AppKit coasts from the finger's speed at the lift, which no page is told at once, and shows
// each delta a frame later than a page does (TESTING.md, "Feel, at four levels").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { replayCapture } from "./helpers/stroke-replay.ts";
import { zoomGap } from "../../scripts/frames/gaps.ts";
import { check, REPLAYED, track } from "../../scripts/frames/check.ts";
import { handed, pathTolerance, setOf } from "../../scripts/frames/sets.ts";
import type { FrameTrack } from "../flight.ts";

const fixtures = new URL("../../scripts/test/fixtures/", import.meta.url).pathname;
const KNOWN: Record<string, Record<string, string[]>> = JSON.parse(readFileSync(new URL("./web-core-strokes-known.json", import.meta.url), "utf8"));
setTimeout(() => { console.error("web-core-strokes ran past 60 s"); process.exit(1); }, 60_000).unref();

test("one event a frame reproduces the capture's camera", () => {
  // 20 frames of a wheel 10 pt each, AppKit's way round, inside the board: the view goes 200 pt down it, from -200
  const fields = ["t", "zoom", "camX", "camY", "viewW", "viewH", "px", "py", "wheelDX", "wheelDY", "magnify"];
  const rows = Array.from({ length: 20 }, (_, i) => [i * 8, 1, -300, -200, 1495, 932, 700, 400, 0, -10, 0]);
  const out = replayCapture({ fields, rows } as FrameTrack);
  const y = out.rows.map((r) => r[out.fields.indexOf("camY")]!);
  assert.ok(Math.abs(y.at(-1)! - (-200 + 200)) < 1, `camY ${y[0]} → ${y.at(-1)}, from -200`);
});

for (const build of Object.keys(KNOWN))
  test(`${build}: each stroke replayed in Node, every rule against AppKit's replay`, () => {
    const dir = `${fixtures}web-pinch/${build}`;
    const spread: Record<string, number> = JSON.parse(readFileSync(`${dir}-spread.json`, "utf8"));
    const found: Record<string, string[]> = {};
    for (const f of readdirSync(dir).sort()) {
      if (!handed(f)) continue;
      const s = f.replace(".json", ""), out = replayCapture(track(`${dir}/${f}`), { wide: build.startsWith("pans-") });
      const set = setOf(fixtures, build);
      for (const x of check(out, track(`${set}reference-replay/${f}`), { ...REPLAYED, curve: Math.max(REPLAYED.curve, spread[s] ?? 0), path: pathTolerance(set, s) }, "posted")) {
        if (!(found[x.rule] ??= []).includes(s)) found[x.rule].push(s);
      }
    }
    assert.deepEqual(found, KNOWN[build], "a finding gone is a fix: take it out of web-core-strokes-known.json; a new one is a regression");
  });

test("a pan on the page's wide reference board travels as far as it is sent, where the empty board's edge stops it", () => {
  // 120 frames of 10 pt, from the empty board's middle: 1,190 pt, past its 1,194 pt margin from there
  const fields = ["t", "zoom", "camX", "camY", "viewW", "viewH", "px", "py", "wheelDX", "wheelDY", "magnify"];
  const rows = Array.from({ length: 120 }, (_, i) => [i * 8, 1, -747, -466, 1495, 932, 700, 400, i ? -10 : 0, 0, 0]);
  const travel = (wide: boolean) => {
    const out = replayCapture({ fields, rows } as FrameTrack, { wide }), x = out.fields.indexOf("camX");
    return out.rows.at(-1)![x]! - out.rows[0]![x]!;
  };
  assert.ok(Math.abs(travel(true) - 1190) < 2, `${travel(true)}`);
  assert.ok(travel(false) < 600, `${travel(false)}`);
});

test("a frame's magnification no one ⌃-wheel step can give fails the replay, rather than turn the camera to NaN", () => {
  const fields = ["t", "zoom", "camX", "camY", "viewW", "viewH", "px", "py", "wheelDX", "wheelDY", "magnify"];
  const rows = [[0, 1, -300, -200, 1495, 932, 700, 400, 0, 0, 0], [8, 1, -300, -200, 1495, 932, 700, 400, 0, 0, -1.1]];
  assert.throws(() => replayCapture({ fields, rows } as FrameTrack), /magnification -1\.1 at 8 ms/);
});

test("a capture's wheels, one event a row at its row's time, replay as its rows do", () => {
  const capture = track(`${fixtures}web-pinch/pans-2ba8656-camera/pan-straight-1.json`), i = (k: string) => capture.fields.indexOf(k);
  const wheels = capture.rows.filter((r) => r[i("wheelDX")] || r[i("wheelDY")]).map((r) => [r[0]!, r[i("wheelDX")]!, r[i("wheelDY")]!]);
  assert.ok(wheels.length > 10);
  assert.deepEqual(replayCapture({ ...capture, wheels }, { wide: true }), replayCapture(capture, { wide: true }));
});

test("a frame drawn between the replay's ticks is replayed at its own time: a large first step is no frame late", () => {
  // pinch-out-slow-4's capture drew its first pinch, one step of −0.176, at 10 ms; on an 8 ms grid the replay drew it
  // at 16, and the two parted by 0.141 for a frame, past the stroke's spread
  const fields = ["t", "zoom", "camX", "camY", "viewW", "viewH", "px", "py", "wheelDX", "wheelDY", "magnify"];
  // as captured: a still frame 519 ms before, then a step of −0.001 that the two tracks align at, the large one 10 ms on
  const row = (t: number, zoom: number, m: number) => [t, zoom, -300, -200, 1495, 932, 700, 400, 0, 0, m];
  const rows = [row(-519, 1, 0), row(0, 0.999, -0.001), row(10, 0.823, -0.176), row(19, 0.795, -0.034), row(27, 0.774, -0.026)];
  const capture = { fields, rows } as FrameTrack, out = replayCapture(capture);
  assert.ok(zoomGap(out, capture) < 0.01, `parted by ${zoomGap(out, capture)}`);
});
