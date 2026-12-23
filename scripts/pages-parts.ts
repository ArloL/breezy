#!/usr/bin/env node
// The browser tests Main's pages job plays on Linux, split over its runners: the platform rows and replays
// (scenarios/platform/*.test.ts) and native panning (scenarios/native.e2e.ts).
//   node scripts/pages-parts.ts 2/4    part 2 of 4, a file a line
// Each file goes to the part with the least to do so far, longest first, by the seconds its tests took in CI's parts, three
// files at once on 4 CPUs (run 51449566511, read off the jobs' logs); a file with no row counts as 30 s, so a new one runs
// before anybody times it. Timed alone, on-cards and replay counted for half as much, and one part drew 690 s of 2090.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SECONDS: Record<string, number> = {
  "agent": 1, "back-caret": 102, "back": 94, "click": 41, "done": 45, "drag": 25, "drop-sight": 24, "drop": 17,
  "field-contract": 18, "first-sync": 110, "found": 174, "grid": 74, "grow": 43, "harness": 3, "hidden": 8, "keys": 41, "killed": 14, "lane-name": 64,
  "left": 95, "let-go": 71, "link": 59, "long-card": 92, "looks": 89, "new-lane": 37, "notice": 10, "on-cards": 160, "paste": 44,
  "pointer-name": 7, "replay": 158, "rows": 1, "scrolled": 90, "sight-reader": 1, "silent": 26, "swipe": 11, "taken": 14,
  "text": 23, "undo": 66, "update": 10, "wheel": 8, "native.e2e": 118,
};

/** The files of the set, as paths from the repository's root. */
export function files(root = fileURLToPath(new URL("../", import.meta.url))): string[] {
  return [...readdirSync(`${root}/scenarios/platform`).filter((f) => f.endsWith(".test.ts")).sort().map((f) => `scenarios/platform/${f}`), "scenarios/native.e2e.ts"];
}

const seconds = (file: string) => SECONDS[file.replace(/^.*\//, "").replace(/(\.test)?\.ts$/, "")] ?? 30;

/** `all` in `n` parts that take about as long as each other. */
export function parts(all: string[], n: number): string[][] {
  const out = Array.from({ length: n }, () => ({ files: [] as string[], s: 0 }));
  for (const f of [...all].sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b))) {
    const least = out.reduce((a, b) => b.s < a.s ? b : a);
    least.files.push(f);
    least.s += seconds(f);
  }
  return out.map((p) => p.files.sort());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, part, of] = /^(\d+)\/(\d+)$/.exec(process.argv[2] ?? "") ?? [];
  if (!part || !of || +part < 1 || +part > +of) {
    console.error("usage: node scripts/pages-parts.ts PART/PARTS");
    process.exit(2);
  }
  console.log(parts(files(), +of)[+part - 1]!.join("\n"));
}
