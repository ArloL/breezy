// Fits the trackpad pinch's zoom band, how far past a limit it stretches and how fast it springs back, to AppKit's
// replays of the owner's pinches that pass a limit: each stroke's camera-mode capture replayed through level 2
// (web/test/helpers/stroke-replay.ts), its zoom held to AppKit's frame by frame (scripts/frames/gaps.ts's zoomGap).
//
//   node scripts/fit-zoom-band.ts
import { readdirSync } from "node:fs";
import { TRACKPAD_ZOOM_BAND, MAX_ZOOM, MIN_ZOOM, trackpadBand } from "../web/camera.ts";
import { replayCapture } from "../web/test/helpers/stroke-replay.ts";
import { track } from "./frames/check.ts";
import { zoomGap } from "./frames/gaps.ts";

const fixtures = new URL("test/fixtures/", import.meta.url).pathname;
const BUILD = process.argv[2] ?? "hold-d0d8b46-camera";
const zooms = (t: ReturnType<typeof track>) => t.rows.map((r) => r[t.fields.indexOf("zoom")]).filter((z): z is number => z != null);
const strokes = readdirSync(`${fixtures}web-pinch/${BUILD}`).sort().map((f) => ({
  name: f.replace(".json", ""), capture: track(`${fixtures}web-pinch/${BUILD}/${f}`), ref: track(`${fixtures}mac-pinch/reference-replay/${f}`),
})).filter((s) => zooms(s.ref).some((z) => z > MAX_ZOOM + 1e-3 || z < MIN_ZOOM - 1e-3));

/** How far past its limit `t`'s zoom peaked, in natural-log units, and how long it took to come back within 0.2 % once it
 * left the peak: the spring's own time, without the wait for a stream's rest, which AppKit has no need of. */
const stretch = (t: ReturnType<typeof track>) => {
  const ti = t.fields.indexOf("t"), zi = t.fields.indexOf("zoom");
  const rows = t.rows.filter((r) => r[zi] != null).map((r) => [r[ti]!, r[zi]!] as const);
  const past = (z: number) => (z > MAX_ZOOM ? Math.log(z / MAX_ZOOM) : z < MIN_ZOOM ? Math.log(MIN_ZOOM / z) : 0);
  let k = 0;
  rows.forEach(([, z], i) => past(z) > past(rows[k]![1]) && (k = i));
  while (k + 1 < rows.length && Math.abs(past(rows[k + 1]![1]) - past(rows[k]![1])) < 1e-4) k++;
  const back = rows.findIndex(([, z], i) => i > k && past(z) < 0.002);
  return { peak: past(rows[k]![1]), backMs: back < 0 ? Infinity : rows[back]![0] - rows[k]![0] };
};
const refs = strokes.map((s) => stretch(s.ref));

const score = () => {
  const got = strokes.map((s) => stretch(replayCapture(s.capture)));
  const peaks = got.map((g, i) => Math.abs(g.peak - refs[i]!.peak)), backs = got.map((g, i) => Math.abs(g.backMs - refs[i]!.backMs));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return { worst: Math.max(...peaks), mean: mean(peaks), back: mean(backs), got };
};
const show = (r: { reach: number; c: number; w: number; worst: number; mean: number; back: number }) =>
  `reach ${r.reach.toFixed(2)} c ${r.c.toFixed(3)} w ${r.w}: peak off by ${r.mean.toFixed(4)} mean, ${r.worst.toFixed(4)} worst; back off by ${r.back.toFixed(0)} ms mean`;

const w0 = 24;
Object.assign(TRACKPAD_ZOOM_BAND, trackpadBand(1e-9, 1, w0));
console.log(`${strokes.length} strokes past a limit; stopped dead at it: ${show({ reach: 1e-9, c: 1, w: w0, ...score() })}`);
const results = [];
for (let reach = 0.05; reach <= 0.3001; reach += 0.01)
  for (let i = 0; i < 15; i++) {
    const c = 0.02 * (0.6 / 0.02) ** (i / 14);
    Object.assign(TRACKPAD_ZOOM_BAND, trackpadBand(reach, c, w0));
    results.push({ reach, c, w: w0, ...score() });
  }
const band = [...results].sort((a, b) => a.mean - b.mean)[0]!;
console.log("band, by mean peak, at w", w0);
for (const r of [...results].sort((a, b) => a.mean - b.mean).slice(0, 5)) console.log("  " + show(r));
const rates = [];
for (let w = 8; w <= 60; w += 2) {
  Object.assign(TRACKPAD_ZOOM_BAND, trackpadBand(band.reach, band.c, w));
  rates.push({ reach: band.reach, c: band.c, w, ...score() });
}
const byBack = [...rates].sort((a, b) => a.back - b.back);
console.log("rate, by mean time back, at the best band");
for (const r of byBack.slice(0, 5)) console.log("  " + show(r));
const fit = byBack[0]!;
console.log("per stroke at the fit: peak past the limit, ln, and ms back; AppKit's / the fit's");
strokes.forEach((s, i) => console.log(`  ${s.name.padEnd(22)} ${refs[i]!.peak.toFixed(4)} / ${fit.got[i]!.peak.toFixed(4)}   ${refs[i]!.backMs} / ${fit.got[i]!.backMs}`));
