// The owner's 22 strokes past the edge of a 2,388 pt board (held, let go, flicked, pulled back, into a corner), recorded on
// 2026-11-10 (scripts/edge-strokes.swift puts them in the pans' format), as AppKit and the Mac app replayed them. The
// recording kept no frames, so `reference` is AppKit's second replay. Findings are held in mac-edges-known.json, a ratchet
// as mac-pans.test.ts's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { check, REPLAYED, track } from "../frames/check.ts";
import { path } from "../frames/rules.ts";
import { pathTolerance } from "../frames/sets.ts";

const set = new URL("./fixtures/mac-edges/", import.meta.url).pathname;
const strokes = readdirSync(`${set}reference`).map((f) => f.replace(".json", "")).sort();
const at = (who: string, s: string) => track(`${set}${who}/${s}.json`);
const KNOWN: Record<string, Record<string, string[]>> = JSON.parse(readFileSync(new URL("./mac-edges-known.json", import.meta.url), "utf8"));
setTimeout(() => { console.error("mac-edges ran past 60 s"); process.exit(1); }, 60_000).unref();

test("every stroke stretches the board past its edge", () => {
  assert.equal(strokes.length, 22);
  for (const who of ["reference", ...Object.keys(KNOWN)]) for (const s of strokes) {
    const t = at(who, s), i = (f: string) => t.fields.indexOf(f);
    assert.ok(t.rows.some((r) => r[i("camX")]! < r[i("boardX")]! - 10), `${who} ${s}`);
  }
});

for (const build of Object.keys(KNOWN))
  test(`${build}: finds only what is known`, () => {
    const found: Record<string, string[]> = {};
    const ref = build === "reference-replay" ? "reference" : "reference-replay";
    for (const s of strokes)
      for (const f of check(at(build, s), at(ref, s), { ...REPLAYED, path: pathTolerance(set, s) })) if (!(found[f.rule] ??= []).includes(s)) found[f.rule].push(s);
    assert.deepEqual(found, KNOWN[build], "a finding gone is a fix: take it out of mac-edges-known.json; a new one is a regression");
  });

test("path finds a board that stays stretched once let go, as the Mac app's did after a second's hold (#334), in every hold", () => {
  const build = Object.keys(KNOWN).find((b) => b !== "reference-replay")!;
  for (const s of strokes.filter((s) => s.startsWith("edge-hold"))) {
    const t = at(build, s), i = (f: string) => t.fields.indexOf(f), up = t.rows.findIndex((r) => r[i("wheelPhase")] === 8);
    const kept = { fields: t.fields, rows: t.rows.map((r, n) => (n <= up ? r : r.map((v, k) => (k === i("camX") ? t.rows[up]![k]! : v)))) };
    assert.ok(path(kept, at("reference-replay", s), pathTolerance(set, s)).length > 0, s);
  }
});
