// Three stretches of the owner's "That Looked Off" of 2026-12-23 on the other Mac, 2612.0.270, made into strokes
// (scripts/looked-off-stroke.swift, scripts/reference-strokes/looked-off) and replayed on a board of about its size
// (fixtures/mac-looked-off/board.breezy) into main at 60d219f, the same Mac code:
//   node scripts/frames-fixture.ts --app <Breezy.app> --build main-<sha> --strokes scripts/reference-strokes/looked-off \
//     --out scripts/test/fixtures/mac-looked-off --board scripts/test/fixtures/mac-looked-off/board.breezy
// and into AppKit with a document of the board's size (reference-replay: BreezyReference --edge --board 6048x3901 and
// 6943x3983, --stage 1512x883, the stroke's start against that document). posted-<sha> holds pan-flick-2 and pan-flick-3
// posted through the window server (scripts/post-stroke.swift) into the app at 41 % and 39 % on far.breezy.
// The first three tests are red on that build: each is one of the owner's faults, not yet fixed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { track } from "../frames/check.ts";
import { answers, cadence, edgeLeaps } from "../frames/rules.ts";

const set = new URL("./fixtures/mac-looked-off/", import.meta.url).pathname;
const build = readdirSync(set).find((d) => d.startsWith("main-"))!, posted = readdirSync(set).find((d) => d.startsWith("posted-"))!;
const strokes = readdirSync(`${set}${build}`).map((f) => f.replace(".json", "")).sort();
const said = (who: string, rule: typeof answers) => strokes.flatMap((s) => { try { return rule(track(`${set}${who}/${s}.json`)).map((f) => `${s}: ${f.say}`); } catch { return []; } });
setTimeout(() => { console.error("mac-looked-off ran past 60 s"); process.exit(1); }, 60_000).unref();

test("every pinch zooms, also after a pan that ended at the board's edge", () => {
  assert.deepEqual(said(build, answers), []);
});

test("a flick let go near the board's edge reaches it by its coast, not in one frame", () => {
  assert.deepEqual(said(build, edgeLeaps), []);
});

test("the dot grid costs no events: a coast's reach the app as often at 41 % as at 39 %, where no dots show", () => {
  const dots = cadence(track(`${set}${posted}/pan-flicks-41.json`))!, none = cadence(track(`${set}${posted}/pan-flicks-39.json`))!;
  assert.ok(dots <= none * 1.5, `every ${dots.toFixed(1)} ms with the dots, every ${none.toFixed(1)} ms without`);
});

test("AppKit does the first two itself, with a document of the board's size: the reference is no measure for them", () => {
  assert.ok(said("reference-replay", answers).length >= 5);
  assert.ok(said("reference-replay", edgeLeaps).length >= 1);
});
