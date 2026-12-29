#!/usr/bin/env node
// The browser tests Main's pages job plays on Linux, split over its runners: the platform rows and replays
// (scenarios/platform/*.test.ts).
//   node scripts/pages-parts.ts 2/3    part 2 of 3, a file a line
// Each file goes to the part with the least to do so far, longest first, by the seconds its tests took in CI, three
// files at once on 4 CPUs, in the browsers a pull request plays it in (the mean of both parts' jobs in runs 52477494689
// and 52481447721, read off their logs); a file with no row counts as 30 s, so a new one runs before anybody times it.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SECONDS: Record<string, number> = {
  "agent": 1, "back": 21, "back-caret": 118, "buttons": 52, "click": 9, "closed": 236, "done": 20, "drag": 12,
  "drawer": 211, "drop": 4, "drop-sight": 5, "field-contract": 16, "first-sync": 14, "found": 46, "grid": 14, "grow": 9,
  "harness": 4, "hidden": 6, "keys": 100, "killed": 15, "labels": 38, "lane-name": 20, "lane-shown": 20, "left": 26,
  "let-go": 21, "link": 13, "long-card": 50, "looks": 24, "menus": 81, "new-cards": 227, "new-lane": 6, "notice": 4,
  "offline": 22, "on-cards": 20, "owner": 246, "paste": 37, "phone-tabs": 203, "pointer-name": 2, "replay": 21,
  "rows": 1, "scrolled": 98, "sheets": 64, "sight-reader": 1, "silent": 23, "tabs": 64, "taken": 2, "text": 4,
  "text-size": 26, "undo": 20, "unsaved": 61, "update": 8, "way-back": 27, "wheel": 4,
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
