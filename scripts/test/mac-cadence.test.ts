// pan-flick-2 and pan-flick-3 posted through the window server (scripts/post-stroke.swift) into the Mac app at 41 % and
// 39 % on fixtures/mac-cadence/far.breezy, a board with no edge near: a -BreezyReplay skips the window server, which is
// what slows. posted-60d219f is main with a layer for each dot, which the rule must fail; posted-9a8e3131, the grid drawn
// a bitmap a row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { track } from "../frames/check.ts";
import { cadence } from "../frames/rules.ts";

const set = new URL("./fixtures/mac-cadence/", import.meta.url).pathname;
setTimeout(() => { console.error("mac-cadence ran past 60 s"); process.exit(1); }, 60_000).unref();

/** A coast's gaps at 41 %, where the dots show, and at 39 %, where none do. */
const gaps = (build: string) => ["41", "39"].map((z) => cadence(track(`${set}posted-${build}/pan-flicks-${z}.json`))!) as [number, number];

for (const [build, costs] of [["60d219f", true], ["9a8e3131", false]] as const) {
  test(`${build}: the dot grid ${costs ? "costs events" : "costs none"}`, () => {
    const [dots, none] = gaps(build);
    assert.equal(dots > none * 1.5, costs, `every ${dots.toFixed(1)} ms with the dots, every ${none.toFixed(1)} ms without`);
  });
}
