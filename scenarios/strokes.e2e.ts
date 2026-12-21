// Level 3 (docs/superpowers/plans/2026-11-26-breezy-feel-levels.md, Task 2): the owner's 41 reference strokes, as Firefox
// handed each to the page with native panning (scripts/web-fixture.ts's captures), played into headless Chromium,
// WebKit and Firefox as wheel and ⌃-wheel input at their times, and judged by every rule against AppKit's replay of the
// stroke on the owner's Mac; on CI, Firefox against its own real-input captures only. A stroke whose input the
// browser took more than 10 % longer to take than the capture's is not judged, as its zoom would read late, and is
// listed as `slow`; such a stroke on either side is left out of the comparison, so long as half the strokes are
// judged. Each browser's findings are held in
// strokes-known/mac/<browser>.json, a ratchet: a finding gone is a fix, a new one a regression. Run with
//   node --test scenarios/strokes.e2e.ts
// STROKES_BROWSERS=chromium,firefox picks browsers; STROKES_SMOKE=1 plays one stroke of each kind; STROKES_WRITE=1
// writes the browsers' findings as known; STROKES_DUMP=<dir> keeps each replay's frames.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright-core";
import { buildSite, serveStatic } from "./browser.ts";
import { exitsAfter } from "./exit.ts";
import { agrees, frameMs, inputSpan, judged, merge, playUntil, travelGap } from "./strokes-play.ts";
import { check, REPLAYED, track } from "../scripts/frames/check.ts";
import { restGap, zoomGap } from "../scripts/frames/gaps.ts";
import { handed, pathTolerance, setOf } from "../scripts/frames/sets.ts";
import { strokeOf } from "../scripts/web-fixture.ts";
import type { FrameTrack, Recording } from "../web/flight.ts";

// the pinches' captures only: synthetic input did not reproduce Firefox's real-input captures of the owner's pans,
// which came to rest 0.5 to 92 pt from them, the same to the decimal with smooth scrolling off (2026-11-26), so level 3
// is not calibrated for pans; STROKES_FROM=hold-d0d8b46-native,pans-2ba8656-native plays them too, on the wide board
const BUILDS = (process.env.STROKES_FROM ?? "hold-d0d8b46-native").split(",");
const VIEW = { width: 1495, height: 932 };
/** How much longer than the capture's the browser may take to take a stroke's input before its zoom reads late. */
const SLOW = 1.1;
/** How near its line a stroke's zoom gap stands undecided: synthetic input's own timing moved a few strokes across
 * the line from one run to the next, so these count as whatever the ratchet holds. */
const BAND = 0.15;
const SMOKE = ["lift-mid-band-17", "pinch-corner-1", "pinch-in-past-max-1", "pinch-out-fast-6", "pinch-out-slow-1", "pinch-pan-12"];
const fixtures = new URL("../scripts/test/fixtures/", import.meta.url).pathname;
// Against AppKit on the owner's Mac only: on CI's runner, drawing at 60 Hz and less where the Mac draws at 120, a
// different stroke crossed its line each run, and planted, a zoom 10 % slow went unseen against AppKit, its strokes
// already apart from AppKit's. CI holds Firefox to its own real-input captures, which saw it, and a camera that read
// the native scroll 5 % short (scripts/plants.ts).
const AGAINST_APPKIT = !process.env.CI;
/** How often a stroke is played before it counts as parted from its list: some land either side of their line by
 * themselves (#385). */
const WRITE = !!process.env.STROKES_WRITE, PLAYS = AGAINST_APPKIT && !WRITE ? 3 : 1;
const knownDir = new URL("./strokes-known/mac/", import.meta.url).pathname;
const smoke = !!process.env.STROKES_SMOKE;
/** Each stroke's capture build, and its spread from that build's -spread.json. */
const buildOf: Record<string, string> = {}, spread: Record<string, number> = {};
for (const b of BUILDS) {
  for (const f of readdirSync(`${fixtures}web-pinch/${b}`)) if (handed(f)) buildOf[f.replace(".json", "")] = b;
  Object.assign(spread, JSON.parse(readFileSync(`${fixtures}web-pinch/${b}-spread.json`, "utf8")));
}
const strokes = Object.keys(buildOf).filter((s) => !smoke || SMOKE.includes(s)).sort();
const captureOf = (s: string) => track(`${fixtures}web-pinch/${buildOf[s]}/${s}.json`);
const kinds = { chromium, webkit, firefox } as const;
const names = (process.env.STROKES_BROWSERS ?? "chromium,webkit,firefox").split(",") as (keyof typeof kinds)[];
for (const n of names) if (!(n in kinds)) throw new Error(`STROKES_BROWSERS names ${n}: chromium, webkit or firefox`);
// a port and a site of its own for each set of browsers, as CI runs one process a browser side by side
const tag = names.join("-"), PORT = 58577 + ["chromium", "webkit", "firefox"].indexOf(names[0]!) + (names.length > 1 ? 3 : 0);
// the whole file, under the nightly step's 12 minutes, so that its own deadline, and its output, come first
setTimeout(() => { console.error("strokes.e2e ran past 10 minutes"); process.exit(1); }, 10 * 60_000).unref();

const site = new URL(`../build/web-strokes-${tag}`, import.meta.url).pathname;
buildSite(site);
const web = serveStatic(site, PORT);
const browsers: Browser[] = [];
const closeAll = async () => {
  await Promise.all(browsers.map((b) => b.close()));
  web.close();
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frames = (page: Page) => page.evaluate(() => (globalThis as { breezyFlight?: { recording(): Recording } }).breezyFlight?.recording().frames ?? null);
const hasPinch = (t: FrameTrack) => { const i = t.fields.indexOf("magnify"); return i >= 0 && t.rows.some((r) => (r[i] ?? 0) !== 0); };

/** Plays `capture`'s input into `page` on its rows' schedule, from where its first row's camera was, ⌃ held over a run of
 * pinch steps. Each row goes as a step of its own, not waiting for the one before, as a wheel call takes 11 to 33 ms and
 * the rows are 8 to 17 ms apart: summed, they went past the 5 % within which a pinch holds at 100 %, where no real step
 * did (#521). In WebKit the rows due at once still go as one: Playwright's cuts deltas to whole points, and most steps
 * are under one. Gives the frames from the one before the stroke, once the last has stood 1.5 s. */
export async function playCapture(page: Page, capture: FrameTrack, wide = false): Promise<FrameTrack> {
  const col = (k: string) => capture.fields.indexOf(k), v = (r: (number | null)[], k: string) => (col(k) >= 0 ? r[col(k)] ?? 0 : 0);
  const first = capture.rows[0]!, z = v(first, "zoom") || 1;
  await page.goto(`http://localhost:${PORT}/?reference=${-v(first, "camX") * z},${-v(first, "camY") * z},${z}&pan=native${wide ? "&wide" : ""}`);
  await page.waitForFunction(() => (globalThis as { breezyFlight?: unknown }).breezyFlight, null, { timeout: 15_000 });
  await sleep(300);
  const t0 = first[0] ?? 0, inputs = capture.rows.filter((r) => v(r, "wheelDX") || v(r, "wheelDY") || v(r, "magnify"));
  const began = await page.evaluate(() => performance.now()), start = Date.now();
  let k = 0, ctrl = false, at: { x: number; y: number } | null = null;
  const single = page.context().browser()!.browserType() !== webkit, sent: Promise<void>[] = [];
  const wheel = async (dx: number, dy: number) => {
    const p = page.mouse.wheel(dx, dy);
    if (!single) return p;
    // one that fails is thrown where `sent` is awaited: before the pointer or ⌃ changes, and at the end
    p.catch(() => {});
    sent.push(p);
  };
  try {
    while (k < inputs.length) {
      const next = (inputs[k]![0] ?? 0) - t0, now = Date.now() - start;
      if (next > now) {
        await sleep(next - now);
        continue;
      }
      const due = [inputs[k++]!];
      while (!single && k < inputs.length && (inputs[k]![0] ?? 0) - t0 <= Date.now() - start) due.push(inputs[k++]!);
      const s = merge(capture.fields, due);
      if (s.at && (s.at.x !== at?.x || s.at.y !== at?.y)) {
        await Promise.all(sent);
        await page.mouse.move(s.at.x, s.at.y);
      }
      at = s.at ?? at;
      if (s.pan) {
        if (ctrl) {
          await Promise.all(sent);
          await page.keyboard.up("Control");
          ctrl = false;
        }
        await wheel(s.pan.dx, s.pan.dy);
      }
      if (s.zoom.length && !ctrl) {
        await Promise.all(sent);
        await page.keyboard.down("Control");
        ctrl = true;
      }
      for (const d of s.zoom) await wheel(0, d);
    }
    await Promise.all(sent);
  } finally {
    if (ctrl) await page.keyboard.up("Control");
  }
  let t: FrameTrack | null = null, last = NaN, since = Date.now();
  for (const until = Date.now() + 20_000; Date.now() - since <= 1500; await sleep(250)) {
    if (Date.now() > until) throw new Error("the view never stood still in 20 s");
    t = await frames(page);
    const ended = t?.rows.at(-1)?.[0] ?? NaN;
    if (ended !== last) (last = ended), (since = Date.now());
  }
  if (!t) throw new Error("the page kept no frames");
  return strokeOf(t, began);
}

for (const name of names)
  describe(name, () => {
    let page: Page;
    const found: Record<string, string[]> = {}, zoomed: string[] = [], failed: string[] = [], borderline: string[] = [];
    const file = `${knownDir}${name}.json`;
    const held: Record<string, string[]> = AGAINST_APPKIT && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    // level 3 calibrated against level 4: Firefox's replay of a stroke against Firefox's real-input capture of it
    const drifted: string[] = [];
    const add = (rule: string, s: string) => { if (!(found[rule] ??= []).includes(s)) found[rule].push(s); };
    test(`${name} opens`, async () => {
      const b = await kinds[name].launch();
      browsers.push(b);
      page = await b.newPage({ viewport: VIEW });
      if (process.env.BREEZY_PLANT) await page.addInitScript((p: string) => void ((globalThis as { __breezyPlant?: string }).__breezyPlant = p), process.env.BREEZY_PLANT);
    });
    for (const s of strokes)
      test(`${name}: ${s}`, async () => {
        failed.push(s);
        const capture = captureOf(s), span = inputSpan(capture), set = setOf(fixtures, buildOf[s]!);
        const ref = track(`${set}reference-replay/${s}.json`), tol = Math.max(REPLAYED.curve, spread[s] ?? 0);
        let first: FrameTrack | null = null;
        const play = async () => {
          const out = await playCapture(page, capture, buildOf[s]!.startsWith("pans-")), took = inputSpan(out);
          first ??= out;
          const slow = span > 0 && took / span > SLOW, rules: Record<string, string[]> = slow ? { slow: [s] } : {};
          if (!slow) for (const x of check(out, ref, { ...REPLAYED, curve: tol, path: pathTolerance(set, s) })) rules[x.rule] = [s];
          return { slow, rules, near: !slow && Math.abs(zoomGap(out, ref) / tol - 1) <= BAND };
        };
        const { rules, near } = await playUntil(play, (p) => agrees(s, p.rules, held, p.near), PLAYS);
        if (near) borderline.push(s);
        for (const r of Object.keys(rules)) add(r, s);
        // the rest reads the first play: Firefox's calibration has slack of its own for timing
        const out = first!;
        // STROKES_DUMP=<dir> keeps each replay's frames, to see what a drift or a finding is
        if (process.env.STROKES_DUMP) {
          mkdirSync(`${process.env.STROKES_DUMP}/${name}`, { recursive: true });
          writeFileSync(`${process.env.STROKES_DUMP}/${name}/${s}.json`, JSON.stringify(out) + "\n");
        }
        if (new Set(out.rows.map((r) => r[out.fields.indexOf("zoom")])).size > 1) zoomed.push(s);
        if (name === "firefox" && (span === 0 || inputSpan(out) / span <= SLOW)) {
          // two of the browser's own frames either way: input sent from outside the browser lands up to a frame and a
          // half off its frame, which on the fastest pinches in read as 0.19 of zoom with no slack, 0.07 with two
          // frames, on the Mac's 8 ms frames as on CI's 17; and as much of when the capture had taken as much input, as a
          // stalled runner's Firefox takes it up to 250 ms late (scripts/frames/rules.ts's curve)
          const own = zoomGap(out, capture, 2 * frameMs(out)), tol = Math.max(REPLAYED.curve, spread[s] ?? 0), rest = restGap(out, capture);
          if (process.env.STROKES_GAPS) console.log(`calibration ${s} zoom ${own.toFixed(3)} of ${tol}, rest ${rest.toFixed(1)} pt`);
          if (own > tol) drifted.push(`${s} zoom ${own.toFixed(3)} past ${tol}`);
          // Firefox came to rest within 0.6 pt of its captures of a pinch; a pan is held to its own deltas instead, as
          // pinch-pan-13, 117 pt down, came to rest 68 pt short in real Firefox, its minor axis lost to Firefox's axis
          // lock (#331), where synthetic input goes the whole way: the one stroke that scrolls, it catches
          // native-scroll-scale
          if (hasPinch(capture) && rest > 2) drifted.push(`${s} rest ${rest.toFixed(1)} pt past 2`);
          const travel = travelGap(out);
          if (!hasPinch(capture) && travel > 2) drifted.push(`${s} travel ${travel.toFixed(1)} pt from its deltas, past 2`);
        }
        failed.pop();
      });
    if (name === "firefox")
      test("firefox: each stroke moves as Firefox's real-input capture of it did (level 3 calibrated against level 4)", () => {
        assert.deepEqual(drifted, [], "synthetic input moved otherwise than real input: the fake is wrong, or the capture is stale");
      });
    test(`${name}: every stroke played, its pinches zoomed, and most in time to judge`, () => {
      assert.deepEqual(failed, [], `${failed.join(", ")} did not play`);
      // every stroke with a pinch the browser took in time zoomed: one that did not is a browser taking no ⌃-wheel
      const missed = strokes.filter((s) => hasPinch(captureOf(s)) && !zoomed.includes(s) && !found.slow?.includes(s));
      assert.deepEqual(missed, [], `${name} took no synthetic pinch on ${missed.join(", ")}`);
      const slow = found.slow?.length ?? 0;
      assert.ok(slow <= strokes.length / 2, `${name} took ${slow} of ${strokes.length} strokes too slowly to judge`);
      // beside the frames, the findings as the ratchet would hold them
      if (process.env.STROKES_DUMP && !smoke) writeFileSync(`${process.env.STROKES_DUMP}/${name}-known.json`, JSON.stringify(found, null, 1) + "\n");
    });
    test(`${name}: every rule against AppKit's replay, as strokes-known/mac/${name}.json holds`, { skip: !AGAINST_APPKIT && "on the owner's Mac only" }, () => {
      const write = WRITE && !smoke;
      if (write) {
        mkdirSync(knownDir, { recursive: true });
        writeFileSync(file, JSON.stringify(found, null, 1) + "\n");
      }
      const known = write ? found : held;
      const o = (k: Record<string, string[]>) => ({ strokes, known: k, borderline });
      assert.deepEqual(judged(found, o(known)), judged(known, o(found)), `a finding gone is a fix: take it out of strokes-known/mac/${name}.json; a new one is a regression (unjudged: too slow ${[...new Set([...(found.slow ?? []), ...(known.slow ?? [])])].join(", ") || "none"}; borderline ${borderline.join(", ") || "none"})`);
    });
  });

// last, so that the file's own cleanup runs before its 10 s begin
exitsAfter(closeAll);
