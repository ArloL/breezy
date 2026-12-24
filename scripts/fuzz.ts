#!/usr/bin/env node
// Convergence fuzzing: web and Swift devices edit one board against sync.php, the relay and direct channels over
// simulated networks, then must end the same. See docs/superpowers/specs/2026-10-10-breezy-convergence-fuzzing-design.md.
//   node scripts/fuzz.ts [--seeds 1-50] [--steps 300] [--web 2] [--swift 2] [--profile mixed] [--no-restore] [--no-faults]
//                         [--fault-mean MS] [--resize WEIGHT] [--plant NAME] [--shrink] [--replay build/fuzz/FILE.json] [--verbose]
// A failure is written to build/fuzz/; --shrink also writes the smallest trace that still fails the same way, and
// --replay runs a written trace again.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Hub } from "./fuzz/hub.ts";
import { shrink } from "./fuzz/shrink.ts";

const { values: a } = parseArgs({
  options: {
    seeds: { type: "string", default: "1-10" }, steps: { type: "string", default: "300" }, web: { type: "string", default: "2" },
    swift: { type: "string", default: "2" }, profile: { type: "string", default: "mixed" }, "no-restore": { type: "boolean" },
    "no-faults": { type: "boolean" }, plant: { type: "string" }, verbose: { type: "boolean" }, shrink: { type: "boolean" },
    replay: { type: "string" }, "fault-mean": { type: "string" }, resize: { type: "string" },
  },
});

if (a.replay) {
  const saved = JSON.parse(readFileSync(a.replay, "utf8"));
  const r = await new Hub({ ...saved.opts, seed: saved.seed, log: a.verbose ? (...x) => console.error(...x) : () => {}, replay: saved.trace }).run();
  console.log(r.ok ? "replay converged" : "replay failed");
  for (const p of r.problems.slice(0, 8)) console.log(`  ${JSON.stringify(p)}`);
  process.exit(r.ok ? 0 : 1);
}

const seeds = a.seeds.split(",").flatMap((r) => {
  const [lo, hi = lo] = r.split("-").map(Number);
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
});
const opts = {
  steps: Number(a.steps), web: Number(a.web), swift: Number(a.swift), profile: a.profile, restore: !a["no-restore"], faults: !a["no-faults"],
  plant: a.plant ?? null, faultMean: a["fault-mean"] ? Number(a["fault-mean"]) : undefined,
  // how often a lane's corner is dragged, 1.5 of some 85 as it is
  resize: a.resize ? Number(a.resize) : undefined, log: a.verbose ? (...x: unknown[]) => console.error(...x) : () => {},
};

let failed = 0;
const recovery: { sync: number[]; relay: number[] } = { sync: [], relay: [] };
for (const seed of seeds) {
  const started = performance.now();
  const r = await new Hub({ ...opts, seed }).run();
  const s = ((performance.now() - started) / 1000).toFixed(1);
  for (const k of ["sync", "relay"] as const) recovery[k].push(...r.stats.recovery[k]);
  if (r.ok) {
    console.log(`seed ${seed}: ok in ${s} s, ${r.cards} cards, ${r.stats.requests} requests, ${r.stats.frames} frames, hash ${r.hash}`);
    continue;
  }
  failed++;
  mkdirSync("build/fuzz", { recursive: true });
  const file = `build/fuzz/${opts.profile}-${seed}${opts.plant ? `-${opts.plant}` : ""}.json`;
  writeFileSync(file, JSON.stringify({ seed, opts: { ...opts, log: undefined }, problems: r.problems, trace: r.trace }, null, 1));
  console.log(`seed ${seed}: FAILED in ${s} s, see ${file}`);
  // the file has them whole
  for (const p of r.problems.slice(0, 8)) console.log(`  ${JSON.stringify(p).slice(0, 300)}`);
  if (a.shrink) {
    const small = await shrink({ ...opts, seed }, r.trace, { log: console.log });
    if (!small) console.log("  the trace's replay converged: nothing to shrink");
    else {
      const out = file.replace(/\.json$/, "-shrunk.json");
      writeFileSync(out, JSON.stringify({ seed, opts: { ...opts, log: undefined }, problems: small.problems, trace: small.trace }, null, 1));
      console.log(`  shrunk to ${small.entries} entries in ${small.replays} replays: ${out}`);
    }
  }
}
console.log(`${seeds.length - failed} of ${seeds.length} seeds converged`);
/** Mean with a 95 % confidence interval, in s. */
const ci = (xs: number[]) => {
  if (!xs.length) return "not seen";
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1));
  return `${(m / 1000).toFixed(2)} ± ${((1.96 * sd) / Math.sqrt(xs.length) / 1000).toFixed(2)} s (n = ${xs.length})`;
};
if (recovery.sync.length) console.log(`after a tunnel or a dead upstream: first sync ${ci(recovery.sync)}, relay welcome ${ci(recovery.relay)}`);
process.exitCode = failed ? 1 : 0;
