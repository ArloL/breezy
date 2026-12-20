// The touch strokes of scripts/touch-strokes.ts in Safari on the iPhone Simulator, camera mode and native panning, and in
// Chrome on the Android emulator, native panning (scripts/uikit-android.ts; its camera is the iPhone's), judged
// by every rule over frames against the same touches in UIKit's scroll view (ReferenceIOS/). Each mode's findings are held
// in uikit-known.json, a ratchet as web-pinch.test.ts's: a finding gone is a fix, to take out; a new one a regression.
// scripts/uikit-fixture.ts records them and scripts/uikit-score.ts --keep keeps them, with what UIKit's own repeats part by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { track } from "../frames/check.ts";
import { judge, type Gaps } from "../uikit-score.ts";

const dir = new URL("./fixtures/uikit/", import.meta.url).pathname;
const KNOWN: Record<string, Record<string, string[]>> = JSON.parse(readFileSync(new URL("./uikit-known.json", import.meta.url), "utf8"));
const SPREAD: Record<string, Gaps> = JSON.parse(readFileSync(`${dir}spread.json`, "utf8"));

for (const build of Object.keys(KNOWN))
  test(`${build}: finds only what is known`, () => {
    const found: Record<string, string[]> = {};
    for (const s of Object.keys(SPREAD).sort())
      for (const x of judge(track(`${dir}${build}/${s}.json`), track(`${dir}reference/${s}.json`), SPREAD[s]!))
        if (!(found[x.rule] ??= []).includes(s)) found[x.rule]!.push(s);
    assert.deepEqual(found, KNOWN[build], "a finding gone is a fix: take it out of uikit-known.json; a new one is a regression");
  });

test("UIKit's own pinch shown 17 ms late is on time, 50 ms late is found", () => {
  for (const s of ["pinch-past-max", "pinch-max-mid-band"]) {
    const ref = track(`${dir}reference/${s}.json`), late = (ms: number) => ({ ...ref, rows: ref.rows.map(([t, ...r]) => [t! + ms, ...r]) });
    const found = (ms: number) => judge(late(ms), ref, SPREAD[s]!).some((f) => f.rule === "curve");
    assert.deepEqual([found(17), found(50)], [false, true], s);
  }
});

test("every build kept is judged", () => {
  assert.deepEqual(readdirSync(dir).filter((f) => !f.endsWith(".json")).sort(), Object.keys(KNOWN).sort());
});
