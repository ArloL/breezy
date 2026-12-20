// Scores the web app's touch strokes on the iPhone against UIKit's (scripts/uikit-fixture.ts's runs in build/uikit/):
//
//   node scripts/uikit-score.ts [--in <dir>] [--keep <build>] [--android]
//
// With --android, scripts/uikit-android.ts's runs in build/uikit-android/, against the UIKit runs kept.
// Prints, for each stroke, how far UIKit's repeats part from one another, which sets its tolerances, how far each mode's
// part from UIKit's, the rules that find something and in how many repeats, and what each did. --keep writes the repeat
// nearest the others, of UIKit and of each mode, to scripts/test/fixtures/uikit/ for scripts/test/uikit.test.ts.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { check, RECORDED } from "./frames/check.ts";
import { pathGap, zoomGap } from "./frames/gaps.ts";
import { curve, rest, restApart, type Finding } from "./frames/rules.ts";
import { column } from "./frames/track.ts";
import { STALLED } from "./touch-strokes.ts";
import type { FrameTrack } from "../web/flight.ts";

export interface Gaps { curve: number; path: number; rest: number }
const KEYS = ["curve", "path", "rest"] as const;
/** How early or late a zoom may be, in ms: the latest Safari had a pinch's fingers after UIKit. Most come 13 to 23 ms
 * after; Chrome on Android had them 4 to 14 ms after, 32 at the latest. */
const TOUCH_LATE = 33;

export const gaps = (t: FrameTrack, ref: FrameTrack): Gaps => ({ curve: zoomGap(t, ref, TOUCH_LATE, false), path: pathGap(t, ref), rest: restApart(t, ref) });
const worst = (g: Gaps[]): Gaps => ({ curve: Math.max(...g.map((x) => x.curve)), path: Math.max(...g.map((x) => x.path)), rest: Math.max(...g.map((x) => x.rest)) });

/** What a stroke may part by: twice what UIKit's own repeats did, as their frames fall a frame apart, and never under
 * what a recording may (check.ts), nor a rest under 2 pt. */
export const tolerance = (spread: Gaps): Gaps =>
  ({ curve: Math.max(RECORDED.curve, 2 * spread.curve), path: Math.max(RECORDED.path, 2 * spread.path), rest: Math.max(2, 2 * spread.rest) });

/** Every rule's findings over a stroke of touches against UIKit's. */
export const judge = (t: FrameTrack, ref: FrameTrack, spread: Gaps): Finding[] => {
  const tol = tolerance(spread);
  return [...check(t, ref, { ...RECORDED, follow: 1.5, curve: Infinity, path: tol.path }), ...curve(t, ref, "zoom", tol.curve, TOUCH_LATE, false), ...rest(t, ref, tol.rest)];
};

/** What a stroke did, in ms from its first touch: when the view first moved, when it last did, how far in view pt it
 * travelled, and its zoom as the last finger lifted and at its furthest. */
export function did(t: FrameTrack) {
  const [ts, z, x, y, f] = ["t", "zoom", "camX", "camY", "f1x"].map((k) => column(t, k)) as [number[], number[], number[], number[], (number | null)[]];
  const n = ts.length - 1, from = [x[0]! * z[0]!, y[0]! * z[0]!], at = (i: number) => [x[i]! * z[i]!, y[i]! * z[i]!];
  const off = (i: number, [a, b]: number[], z1: number) => Math.hypot(at(i)[0]! - a!, at(i)[1]! - b!) > 1 || Math.abs(Math.log(z[i]! / z1)) > 0.002;
  const moved = ts.findIndex((_, i) => off(i, from, z[0]!)), last = ts.findLastIndex((_, i) => off(i, at(n), z[n]!)), lift = f.findLastIndex((v) => v !== null);
  const far = z.reduce((a, b) => (Math.abs(Math.log(b / z[0]!)) > Math.abs(Math.log(a / z[0]!)) ? b : a));
  return { start: ts[moved] ?? NaN, still: ts[last] ?? NaN, travel: Math.hypot(at(n)[0]! - from[0]!, at(n)[1]! - from[1]!), lift: z[Math.max(0, lift)]!, far };
}

/** In native mode a page reads its scroll this many ms after the screen shows it, a frame: measured in a screen recording
 * of five pans and flicks with a bar drawn where the page read the scroll, 16 to 17 ms behind one in the content in the
 * pans, and 33 in the coasts. A pinch there is the page's own drawing. Chrome on Android reads it in the frame that shows
 * it: within 2 pt, 7 ms, of the grid's dots in films of two slow pans. */
const READ_LATE = 17;

const median = (v: number[]) => [...v].sort((a, b) => a - b)[(v.length - 1) >> 1]!;
/** The one of `runs` whose gaps to the others are least. */
function middle(runs: FrameTrack[]): FrameTrack {
  const cost = (t: FrameTrack) => runs.reduce((n, u) => { const g = gaps(u, t); return n + g.curve * 100 + g.path + g.rest; }, 0);
  return runs.map((t) => [cost(t), t] as const).sort(([a], [b]) => a - b)[0]![1];
}

function main() {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const repo = new URL("..", import.meta.url).pathname, android = process.argv.includes("--android"), dir = arg("--in") ?? `${repo}build/uikit${android ? "-android" : ""}`, build = arg("--keep");
  const runsOf = (target: string, s: string) => Array.from({ length: 20 }, (_, i) => `${dir}/${target}-${i + 1}/${s}.json`).filter((f) => existsSync(f)).map((f) => JSON.parse(readFileSync(f, "utf8")) as FrameTrack & { stall: number }).filter((t) => t.stall <= STALLED)
    .map((t) => (target === "native" && !android && !s.startsWith("pinch") ? { ...t, touched: READ_LATE } : t));
  const kept = `${repo}scripts/test/fixtures/uikit`, spreads: Record<string, Gaps> = android ? JSON.parse(readFileSync(`${kept}/spread.json`, "utf8")) : {};
  const keptRef = (s: string) => JSON.parse(readFileSync(`${kept}/reference/${s}.json`, "utf8")) as FrameTrack;
  const keep = (set: string, s: string, { fields, rows, touched }: FrameTrack) => {
    if (!build) return;
    mkdirSync(`${kept}/${set}`, { recursive: true });
    writeFileSync(`${kept}/${set}/${s}.json`, JSON.stringify({ fields, rows, touched }) + "\n");
  };
  const say = (d: ReturnType<typeof did>[]) => {
    const m = (k: keyof ReturnType<typeof did>) => median(d.map((x) => x[k]));
    return `moves at ${m("start").toFixed(0)} ms, still at ${m("still").toFixed(0)}, travels ${m("travel").toFixed(0)} pt, zoom ${m("lift").toFixed(3)} at the lift, ${m("far").toFixed(3)} at most`;
  };
  for (const f of readdirSync(android ? `${kept}/reference` : `${dir}/uikit-1`).sort()) {
    const s = f.replace(".json", ""), uikit = runsOf("uikit", s), ref = android ? keptRef(s) : middle(uikit), g = android ? spreads[s]! : worst(uikit.flatMap((a) => uikit.map((b) => gaps(a, b))));
    if (!android) {
      spreads[s] = Object.fromEntries(KEYS.map((k) => [k, Math.round(g[k] * 1000) / 1000])) as unknown as Gaps;
      keep("reference", s, ref);
    }
    console.log(`${s}\n  uikit ${android ? "kept" : `×${uikit.length}`}: zoom ${g.curve.toFixed(3)}, path ${g.path.toFixed(1)}, rest ${g.rest.toFixed(1)} pt apart; ${say(android ? [did(ref)] : uikit.map(did))}`);
    for (const mode of ["camera", "native"]) {
      const runs = runsOf(mode, s);
      if (!runs.length) continue;
      // the camera is the iPhone's, whose runs are kept
      if (!android || mode === "native") keep(`${build}-${mode}`, s, middle(runs));
      const m = KEYS.map((k) => median(runs.map((t) => gaps(t, ref)[k]))), count: Record<string, number> = {};
      for (const t of runs) for (const r of new Set(judge(t, ref, g).map((x) => x.rule))) count[r] = (count[r] ?? 0) + 1;
      console.log(`  ${mode} ×${runs.length}: zoom ${m[0]!.toFixed(3)}, path ${m[1]!.toFixed(1)}, rest ${m[2]!.toFixed(1)} pt off; ${say(runs.map(did))}; finds ${Object.entries(count).map(([r, n]) => `${r} ${n}/${runs.length}`).join(", ") || "nothing"}`);
    }
  }
  if (build && !android) writeFileSync(`${kept}/spread.json`, JSON.stringify(spreads, null, 1) + "\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
