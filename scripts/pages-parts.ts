#!/usr/bin/env node
// The browser tests Main's pages job plays on Linux, split over its runners: the platform rows and replays
// (scenarios/platform/*.test.ts).
//   node scripts/pages-parts.ts 2/2    part 2 of 2, a file a line
// Each file goes to the part with the least to do so far, longest first, by the seconds its tests took in CI's parts, three
// files at once on 4 CPUs, in the browsers a pull request plays it in (run 51508338148, read off the jobs' logs; hidden,
// let-go and wheel by their cases' seconds in run 51505382371; some with cases in native panning too, gone since;
// closed, drawer, menus, owner and tabs from run 51865651851, closed with a guess for the cases it lacked); a
// file with no row counts as 30 s, so a new one runs before anybody times it. Timed alone, on-cards and replay counted
// for half as much, and one part drew 690 s of 2090.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SECONDS: Record<string, number> = {
  "agent": 1, "back-caret": 90, "back": 12, "click": 4, "closed": 120, "done": 11, "drag": 8, "drawer": 180, "drop-sight": 16, "drop": 4,
  "field-contract": 17, "first-sync": 15, "found": 31, "grid": 18, "grow": 7, "harness": 5, "hidden": 2, "keys": 69, "killed": 17,
  "lane-name": 24, "left": 30, "let-go": 24, "link": 17, "long-card": 38, "looks": 10, "menus": 80, "new-lane": 5, "notice": 2, "on-cards": 45, "owner": 170,
  "paste": 30, "pointer-name": 1, "replay": 19, "rows": 1, "scrolled": 39, "sheets": 20, "sight-reader": 1, "silent": 23,
  "tabs": 60, "taken": 2, "text": 7, "undo": 11, "update": 13, "wheel": 1,
};

/** The files of the set, as paths from the repository's root. */
export function files(root = fileURLToPath(new URL("../", import.meta.url))): string[] {
  return readdirSync(`${root}/scenarios/platform`).filter((f) => f.endsWith(".test.ts")).sort().map((f) => `scenarios/platform/${f}`);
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
