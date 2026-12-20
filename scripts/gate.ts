#!/usr/bin/env node
// Fails when a measure got worse: its mean's 95 % CI lies wholly above the CI of every baseline, and its mean above the
// worst baseline's by over 10 % and 1 ms or MB, as a sub-millisecond p95 0.05 ms longer once failed a night. Baselines are
// runs on the same machine, as of a reference build, or on the same kind of machine, whose spread from one machine to the
// next the envelope takes in. Every measure is lower-is-better.
// Takes feel.ts's output, each line of which that holds samples counting, as from runs in turns appended to one file, or
// bench.sh's build/bench.jsonl, as the run and baselines.
// With --on, only that measure getting worse fails, as for a plant that slows it: the rest, of which one comes out worse
// by luck now and then, is only shown.
//   node scripts/gate.ts [--on MEASURE] RUN BASELINE...
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// as bench-summary.py
const BENCH = ["launch_ms", "idle.mb", "hidden.mb", "peak_mb", "zoom.p95_ms", "zoom.max_ms", "pan.p95_ms", "pan.max_ms", "drag.p95_ms", "drag.max_ms", "type.p95_ms", "type.max_ms", "zoom.cpu_ms"];

/** Measure → samples. */
export function samples(path: string): Record<string, number[]> {
  const lines = readFileSync(path, "utf8").trim().split("\n");
  if (path.endsWith(".jsonl")) {
    const out: Record<string, number[]> = {};
    for (const { board, r } of lines.map((l) => JSON.parse(l)))
      for (const k of BENCH) {
        const [a, b] = k.split(".");
        const x = b ? r[a]?.[b] : r[a];
        if (x !== undefined) (out[`${board}: ${k}`] ??= []).push(x);
      }
    return out;
  }
  const out: Record<string, number[]> = {};
  for (const line of lines.filter((l) => l.startsWith('{"opt"')))
    for (const [k, xs] of Object.entries(JSON.parse(line).results as Record<string, number[]>)) (out[k] ??= []).push(...xs);
  return out;
}

const T = [12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.20, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.10, 2.09, 2.09];
function ci(xs: number[]) {
  const n = xs.length, m = xs.reduce((s, x) => s + x, 0) / n;
  const h = n < 2 ? 0 : ((T[n - 2] ?? 1.96) * Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1))) / Math.sqrt(n);
  return { m, lo: m - h, hi: m + h, text: `${m.toFixed(1)} ± ${h.toFixed(1)}` };
}

/** Each measure's line, and those this run did worse on, of `on` alone when given, or did not measure. */
export function judge(run: Record<string, number[]>, baselines: Record<string, number[]>[], on?: string) {
  const lines: string[] = [], worse: string[] = [], missing: string[] = [];
  if (on && !baselines.some((b) => b[on])) {
    lines.push(`${on}: not in the baselines`);
    missing.push(on);
  }
  for (const k of new Set(baselines.flatMap(Object.keys))) {
    if (!run[k]) {
      lines.push(`${k}: not measured`);
      missing.push(k);
      continue;
    }
    const bs = baselines.filter((b) => b[k]).map((b) => ci(b[k])), r = ci(run[k]);
    const lo = Math.min(...bs.map((b) => b.lo)), hi = Math.max(...bs.map((b) => b.hi)), worst = Math.max(...bs.map((b) => b.m));
    const verdict = r.lo > hi && r.m > worst * 1.1 && r.m > worst + 1 ? "WORSE" : r.hi < lo ? "better: record new baselines" : "ok";
    if (verdict === "WORSE" && (!on || k === on)) worse.push(k);
    lines.push(`${k.padEnd(48)} ${r.text.padStart(16)} against ${`${lo.toFixed(1)} to ${hi.toFixed(1)}`.padEnd(18)} ${verdict}`);
  }
  return { lines, worse, missing };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { on: { type: "string" } } });
  const [run, ...baselines] = positionals.map(samples);
  const { lines, worse, missing } = judge(run!, baselines, values.on);
  for (const l of lines) console.log(l);
  process.exit(worse.length + missing.length ? 1 : 0);
}
