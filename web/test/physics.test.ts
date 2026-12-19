import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APPKIT_EASE, appkitCoastMs, decay, coastOffset, eased, easedOffset, projection, rubber, unrubber, edgeSpeed, EDGE_ZONE } from "../physics.ts";

const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≉ ${b}`);

test("velocity decays by 0.985 per millisecond, as Freeform's canvas coasts", () => {
  near(decay(1, 1), 0.985);
  near(decay(2, 100), 2 * 0.985 ** 100);
});

test("a coast travels the integral of its velocity and approaches its projection", () => {
  near(coastOffset(1, 0), 0);
  near(coastOffset(1, 100000), projection(1), 1e-3);
  near(projection(1), -1 / Math.log(0.985), 1e-9);
  assert.ok(projection(1) > 60 && projection(1) < 70, "a 1 pt/ms flick coasts about 65 pt, as in Freeform");
  near(coastOffset(-1, 50), -coastOffset(1, 50));
});

test("the rubber band follows UIKit's formula: small stretches nearly 1:1, large ones never past d", () => {
  near(rubber(0, 100), 0);
  near(rubber(10, 100), (1 - 1 / ((10 * 0.55) / 100 + 1)) * 100);
  assert.ok(rubber(1e6, 100) < 100);
  near(rubber(-10, 100), -rubber(10, 100));
});

test("edge scrolling starts only inside the zone, crawls as Freeform's does, and grows evenly to 600 pt/s", () => {
  assert.equal(edgeSpeed(EDGE_ZONE + 1, 0), 0);
  near(edgeSpeed(EDGE_ZONE, 0), 0.03);
  // a thumb rests up to 28 pt from the edge it reaches less easily
  assert.ok(edgeSpeed(28, 0) > 0);
  const scrolled = (ms: number) => {
    let s = 0;
    for (let t = 0; t < ms; t++) s += edgeSpeed(10, t);
    return s;
  };
  // Freeform scrolled 33 pt in the first half second and 1,700 pt by 2 s
  near(scrolled(500), 33, 4);
  near(scrolled(2000), 708, 10);
  near(edgeSpeed(1, 600) / edgeSpeed(1, 300), edgeSpeed(1, 900) / edgeSpeed(1, 600));
  near(edgeSpeed(1, 5000), 0.6);
});

test("unrubber undoes the rubber band, so a stretch picked up again does not jump", () => {
  for (const x of [-500, -3, 0, 7, 120, 2000]) near(unrubber(rubber(x, 800, 0.5), 800, 0.5), x);
  assert.ok(Number.isFinite(unrubber(800, 800)), "a stretch the band never reaches maps somewhere finite");
});

test("AppKit's coast: the cube root of its speed falls as evenly as the owner's flicks' did", () => {
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const { fields, rows } = JSON.parse(readFileSync(new URL(`../../scripts/test/fixtures/mac-pans/reference-replay/pan-flick-${n}.json`, import.meta.url), "utf8")) as { fields: string[]; rows: number[][] };
    const [x, y, momentum] = ["camX", "camY", "momentumPhase"].map((k) => fields.indexOf(k)) as [number, number, number];
    const t0 = rows.find((r) => r[momentum])![0]!, at = (t: number) => rows.findLast((r) => r[0]! <= t)!;
    // over 50 ms each, from 50 ms into the coast, while it goes faster than 0.15 pt/ms
    const roots: [number, number][] = [];
    for (let t = 50; t < 1000; t += 50) {
      const a = at(t0 + t), b = at(t0 + t + 50), v = Math.hypot(b[x]! - a[x]!, b[y]! - a[y]!) / (b[0]! - a[0]!);
      if (v < 0.15) break;
      roots.push([(a[0]! + b[0]!) / 2, Math.cbrt(v)]);
    }
    const mt = roots.reduce((m, [t]) => m + t, 0) / roots.length, mv = roots.reduce((m, [, v]) => m + v, 0) / roots.length;
    const falls = -roots.reduce((m, [t, v]) => m + (t - mt) * (v - mv), 0) / roots.reduce((m, [t]) => m + (t - mt) ** 2, 0);
    near(falls / APPKIT_EASE, 1, 0.1);
  }
});

test("an eased coast starts at its speed, travels the integral of it, and rests on time", () => {
  const over = appkitCoastMs(2);
  near(eased(2, 0, over), 2);
  near(eased(2, over, over), 0);
  near(eased(2, over + 100, over), 0);
  let went = 0;
  for (let t = 0; t < over; t += 0.1) went += eased(2, t + 0.05, over) * 0.1;
  near(easedOffset(2, over, over), went, 0.2);
  near(easedOffset(-2, 50, over), -easedOffset(2, 50, over));
  near(easedOffset(2, over + 100, over), easedOffset(2, over, over));
});
