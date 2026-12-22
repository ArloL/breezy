#!/usr/bin/env node
// The plants that prove each level fails on its classes (TESTING.md's matrix): each is a past bug put back by name, and
// each level's run must pass without it and fail with it. node scripts/plants.ts [--level L1,L3] keeps each run's output
// in build/plants/ and exits 1 when a plant survives or a level fails without one.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export interface Plant {
  plant: string;
  class: string;
  level: string;
  /** The level's run; a plant BREEZY_PLANT names reaches Node, the hub and pages, SCENARIO_PLANT real devices. */
  command: string[];
  /** What the run says when the plant is what failed it, rather than a flake or a crash. */
  expect: RegExp;
  /** What the run needs set, over what the job sets. */
  env?: Record<string, string>;
  /** The nightly job that runs it, when not its level's: --where names it, and a run without --where leaves it. */
  where?: string;
}

const test = (...args: string[]) => ["node", "--test", "--test-force-exit", ...args];

/** The iOS new card's case failing as the plant makes it: the zoom stopped short, or the card left out of sight. */
const iosNewCard = /fingers edit at 100 %|out of sight on/;

export const PLANTS: Plant[] = [
  { plant: "reveal-current", class: "B1", level: "L3", command: test("--test-name-pattern=25 %", "scenarios/cases.test.ts"), expect: iosNewCard },
  { plant: "ime-keys", class: "B2", level: "L1", command: test("web/test/ime.test.ts"), expect: /✖ a key an input method takes is composing/ },
  { plant: "lost-release", class: "B3", level: "L1", command: test("web/test/mouse.test.ts"), expect: /✖ a press ends a drag left open by a lost release/ },
  // past Main's 20 seeds, which miss it, as the nightly's 500 fresh ones would not
  {
    plant: "stale-hover", class: "B3", level: "L2", env: { PARITY_SEEDS: "21:200" },
    command: test("scenarios/parity.test.ts"), expect: /✖ the cores agree on drawn steps/,
  },
  // not a past bug: a fake that lies about what the app decides, which scripts/parity.ts holds against a real Chromium's
  // recording of the same case, as the nightly holds every fake to its real device
  {
    plant: "tall-fake-cards", class: "B1", level: "L2",
    command: test("scenarios/fake-parity.test.ts"), expect: /only the fake decided `decision reveal caret\/too tall`/,
  },
  { plant: "merge-local", class: "B4", level: "L1", command: test("web/test/merge.test.ts"), expect: /✖ merges match the shared cases/ },
  { plant: "merge-local", class: "B4", level: "L4", command: ["node", "scripts/fuzz.ts", "--seeds", "1", "--web", "3", "--swift", "0"], expect: /lost in the merge/ },
  { plant: "pushed-skip", class: "B4", level: "L4", command: ["node", "scripts/fuzz.ts", "--seeds", "1", "--web", "2", "--swift", "2"], expect: /boards differ/ },
  // level 4 found it once, with cards made at once on 3 web devices (seed 38, until #509's change of how an edit ends);
  // 1,900 seeds of 3 web devices, 1 to 1500 among them, and web 2 to 5 with Swift devices, have not found it since
  { plant: "order-all", class: "B4", level: "L1", command: test("web/test/records.test.ts"), expect: /✖ order writes match the shared cases/ },
  { plant: "half-deploy", class: "B5", level: "L1", command: test("web/test/sw.test.ts"), expect: /✖ a deploy caught halfway/ },
  {
    plant: "no-snapshot", class: "B5", level: "L6", env: { SCENARIO_PAIRS: "chromium:chromium" },
    command: test("--test-name-pattern=launched without network", "scenarios/browsers.e2e.ts"), expect: /launched without network/,
  },
  // not past bugs: what quality goals 4a and 4c are for, a launch that shows what came meanwhile late, and an outage the
  // app does not own up to
  {
    plant: "late-pull", class: "B5", level: "L6", env: { SCENARIO_PAIRS: "chromium:chromium" },
    command: test("--test-name-pattern=within 5 s of its launch", "scenarios/browsers.e2e.ts"), expect: /the card shows (not at all 5 s|\d+ ms) after the launch/,
  },
  {
    plant: "outage-unsaid", class: "B4", level: "L6", env: { SCENARIO_PAIRS: "chromium:chromium" },
    command: test("--test-name-pattern=while the servers are down", "scenarios/browsers.e2e.ts"), expect: /the app says "Synced[^"]*" 30 s into the outage/,
  },
  // Firefox on the Mac's emoji picker and another app taking focus, as recorded, replayed into each browser
  { plant: "focus-away", class: "B2", level: "L5", command: test("scenarios/platform/replay.test.ts"), expect: /✖ firefox-mac\/A1-picker\.json in firefox/ },
  // the measure in turns with the same build unplanted, as the nightly measures it with a reference build
  { plant: "uncached-heights", class: "B6", level: "L7", command: ["node", "scripts/launch.ts"], expect: /to a drawn board .* WORSE/ },
  // a recolour shown on the other screen once pushed, not ahead of it: 83 to 174 ms when it was mended (1978e26)
  {
    plant: "edit-after-push", class: "B6", level: "L7", where: "feel",
    command: ["node", "scripts/feel-gate.ts", "--only", "colour", "--turns", "5", "--on", "recolour shows on b"],
    expect: /recolour shows on b .* WORSE/,
  },
  // the cards laid out at each move of the view, of which a zoom step makes more than one (328f000), and so drawn sharp on
  // each step
  {
    plant: "layout-each-move", class: "B6", level: "L7", where: "bench",
    command: ["scripts/bench-turns.sh", "3", "stress: zoom.cpu_ms"], expect: /stress: zoom\.cpu_ms .* WORSE/,
  },
  // the Mac's SelfTest strokes, kept from the clean build and the planted one: the rules over what each drew
  { plant: "cross-fade", class: "B8", level: "L7", command: test("scripts/test/mac-plants.test.ts"), expect: /✖ nothing cross-fades as the cards change/ },
  { plant: "editor-shift", class: "B8", level: "L7", command: test("scripts/test/mac-plants.test.ts"), expect: /✖ a card's pixels hold as its editor opens/ },
  // the iPhone's reports: a grid repainted at each step of a pinch (1dd075e), cards over the bars in one (11a483a), the
  // finger left from one that had ended held still (0a4ebe9), and a hold that crept (156f154)
  { plant: "css-grid", class: "B8", level: "L5", command: test("scenarios/platform/grid.test.ts"), expect: /AssertionError.*: at a zoom of/ },
  { plant: "overlay-last", class: "B8", level: "L6", command: test("--test-name-pattern=under the top bar", "scenarios/native.e2e.ts"), expect: /the cards paint over the top bar/ },
  { plant: "still-pinch", class: "B8", level: "L6", command: test("--test-name-pattern=left from a touch pinch", "scenarios/native.e2e.ts"), expect: /the board's move under the finger left: 0 / },
  { plant: "creeping-hold", class: "B8", level: "L1", command: test("web/test/native-touch.test.ts"), expect: /✖ stopsBrowserPan/ },
  // not a past bug: past every level when planted on 2026-11-26 (#334), as no case looked at the board a pan lets go of
  { plant: "native-no-settle", class: "B6", level: "L6", command: test("--test-name-pattern=lets the board go", "scenarios/native.e2e.ts"), expect: /the board's width at rest/ },
  { plant: "half-uploaded", class: "B7", level: "L8", command: ["node", "scripts/deploy-check.ts"], expect: /app\.js is not as built/ },
  // not past bugs: what the feel levels are for (TESTING.md), planted 2026-11-26 when CI's level 3 against AppKit,
  // and level 2, missed a native board's camera read short of its scroll, and level 3 against AppKit a slow zoom
  { plant: "zoom-slow", class: "B6", level: "L1", command: test("web/test/feel-levels.test.ts"), expect: /✖ each level calibrates/ },
  {
    plant: "native-scroll-scale", class: "B6", level: "L6", where: "strokes", env: { STROKES_BROWSERS: "firefox" },
    command: test("scenarios/strokes.e2e.ts"), expect: /✖ firefox: each stroke moves as Firefox's real-input capture/,
  },
];

/** What of a run's output says why it failed: its failing tests, their assertions and its counts, at most 40 lines,
 * printed where a run fails other than as planted, as its whole log stays on the runner. */
export function failedLines(out: string): string[] {
  return out.split("\n").filter((l) => /^\s*✖|AssertionError|^ℹ (pass|fail) /.test(l)).slice(0, 40);
}

/** What the two runs say of a plant, each passed, failed or null, as `run` gives them: nothing when the clean one did
 * not pass, as the plant is then never run. */
export const verdictOf = (clean: boolean | null, planted: boolean | null) =>
  !clean ? "NOT CHECKED, as the clean run itself failed" : planted === false ? "caught" : planted === true ? "SURVIVED" : "FAILED OTHERWISE";

/** The fuzzer takes its plant on its command line, as its hub sets the plant for the devices it runs. */
const withPlant = (p: Plant) => p.command[1] === "scripts/fuzz.ts" ? [...p.command, "--plant", p.plant] : p.command;

/** Whether the run passed; with a plant, whether it failed as the plant makes it fail, or null when it says nothing:
 * killed, or failing some other way, as a flake would. */
function run(p: Plant, planted: boolean): boolean | null {
  const cmd = planted ? withPlant(p) : p.command;
  const { BREEZY_PLANT: _b, SCENARIO_PLANT: _s, ...rest } = process.env;
  const records = { SCENARIO_RECORDS: join(fileURLToPath(new URL("..", import.meta.url)), "build", "plants", "scenarios") };
  const env = planted ? { ...rest, ...records, ...p.env, BREEZY_PLANT: p.plant, SCENARIO_PLANT: p.plant } : { ...rest, ...records, ...p.env };
  const r = spawnSync(cmd[0]!, cmd.slice(1), { env, encoding: "utf8", maxBuffer: 256 << 20, timeout: 30 * 60_000 });
  const dir = join(fileURLToPath(new URL("..", import.meta.url)), "build", "plants");
  mkdirSync(dir, { recursive: true });
  // the plant's records apart from the runs' own, as its case fails on purpose
  writeFileSync(join(dir, `${p.level} ${p.plant}${planted ? "" : " unplanted"}.log`), `${cmd.join(" ")}\n${r.stdout}${r.stderr}`);
  const out = `${r.stdout}${r.stderr}`, as = r.status !== 0 && p.expect.test(out);
  if (r.status !== 0 && !(planted && as)) console.log(failedLines(out).map((l) => `  ${l}`).join("\n"));
  if (r.status === null) return null;
  if (!planted) return r.status === 0;
  return as ? false : r.status === 0 ? true : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { level: { type: "string" }, where: { type: "string" } } });
  const levels = values.level?.split(",");
  let bad = 0;
  for (const p of PLANTS.filter((p) => (!levels || levels.includes(p.level)) && p.where === values.where)) {
    const clean = run(p, false), planted = clean ? run(p, true) : null;
    const verdict = verdictOf(clean, planted);
    if (verdict !== "caught") bad++;
    console.log(`${p.level} ${p.class} ${p.plant}: ${verdict}`);
  }
  process.exitCode = bad ? 1 : 0;
}
