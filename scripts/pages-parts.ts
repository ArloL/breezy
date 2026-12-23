#!/usr/bin/env node
// The browser tests Main's pages job plays on Linux, split over its runners: the platform rows and replays
// (scenarios/platform/*.test.ts) and native panning (scenarios/native.e2e.ts).
//   node scripts/pages-parts.ts 2/4    part 2 of 4, a file a line
// Each file goes to the part with the least to do so far, longest first, by the seconds it took alone on a Linux
// machine of 4 CPUs on 2026-12-23; a file with no row counts as 30 s, so a new one runs before anybody times it.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SECONDS: Record<string, number> = {
  "agent": 2, "back-caret": 108, "back": 53, "click": 17, "done": 34, "drag": 14, "drop-sight": 23, "drop": 13, "field-contract": 10, "found": 118,
  "grid": 60, "grow": 27, "harness": 4, "hidden": 10, "keys": 43, "killed": 11, "lane-name": 48, "left": 79, "let-go": 64, "link": 39, "long-card": 64,
  "looks": 35, "new-lane": 22, "notice": 8, "on-cards": 143, "paste": 23, "replay": 62, "rows": 1, "scrolled": 64, "sight-reader": 1, "silent": 24,
  "swipe": 5, "taken": 9, "text": 14, "undo": 54, "update": 10, "wheel": 7, "native.e2e": 58,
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
