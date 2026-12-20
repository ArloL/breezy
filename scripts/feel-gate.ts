#!/usr/bin/env node
// The nightly's gate on feel: gate.ts on this commit's turns against the reference's, and for a measure it finds worse,
// its group measured again for as many turns, in turns, before every turn of both is judged. One night's ten turns of a
// 23-measure feel drew one worse by luck now and then: back from the background, recolour on b read 12.1 ms against
// 2.3 to 8.2 on a commit whose app was the reference's, as a frame's wait of 0 to 16.7 ms is most of what it measures.
//   node scripts/feel-gate.ts RUN REF --app REF_DIR [--turns 10] [--feel scripts/feel.ts]
// With --only, no RUN and no REF: those groups of this build, in turns with itself without BREEZY_PLANT, as
// scripts/plants.ts shows that the gate finds a plant; --on as gate.ts's.
//   node scripts/feel-gate.ts --only colour [--turns 5] [--on MEASURE]
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { judge, samples } from "./gate.ts";

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: { app: { type: "string" }, only: { type: "string" }, on: { type: "string" }, turns: { type: "string", default: "10" }, feel: { type: "string", default: fileURLToPath(new URL("feel.ts", import.meta.url)) } },
});
const tmp = opt.only ? mkdtempSync(join(tmpdir(), "breezy-feel-gate-")) : "";
const [run, ref] = opt.only ? [join(tmp, "run.txt"), join(tmp, "ref.txt")] : positionals;
if (!run || !ref || !opt.only === !opt.app) throw new Error("usage: feel-gate.ts RUN REF --app REF_DIR [--turns 10], or feel-gate.ts --only GROUPS [--turns 5]");

const { BREEZY_PLANT: _, ...unplanted } = process.env;
/** Measures `groups` for --turns turns, the reference and this build in turns. */
function turns(groups: string) {
  const feel = (args: string[], env: NodeJS.ProcessEnv, to: string) => {
    const r = spawnSync("node", [opt.feel, "--runs", "1", "--only", groups, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    process.stdout.write(r.stdout);
    appendFileSync(to, r.stdout);
    if (r.status !== 0) throw new Error(`feel.ts ${args.join(" ")} exited ${r.status}`);
  };
  for (let t = 0; t < Number(opt.turns); t++) {
    feel(opt.app ? ["--app", opt.app] : [], unplanted, ref!);
    feel([], process.env, run!);
  }
}
if (opt.only) turns(opt.only);

const verdict = () => judge(samples(run), [samples(ref)], opt.on);
let { lines, worse, missing } = verdict();
for (const l of lines) console.log(l);
if (missing.length) process.exit(1);
if (!worse.length) process.exit(0);

/** Each measure's group, as feel.ts's output names it. */
const groups: Record<string, string> = {};
for (const l of readFileSync(run, "utf8").split("\n").filter((l) => l.startsWith('{"opt"'))) Object.assign(groups, JSON.parse(l).groups ?? {});
const again = [...new Set(worse.map((k) => groups[k]))];
if (again.some((g) => !g)) {
  console.log(`no group to measure again for ${worse.filter((k) => !groups[k]).join(", ")}`);
  process.exit(1);
}
console.log(`\nworse: ${worse.join(", ")}; measuring ${again.join(", ")} again for ${opt.turns} turns`);
turns(again.join(","));
({ lines, worse, missing } = verdict());
console.log("");
for (const l of lines) console.log(l);
process.exit(worse.length + missing.length ? 1 : 0);
