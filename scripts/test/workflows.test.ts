// A step is red when what it runs is: a workflow whose steps pipe a command runs them with pipefail, as a step's
// pipeline otherwise ends in its last command's status. The nightly's strokes step went green on 2026-11-26 with two
// of its three browsers red, `node … | tee | sed` ending in sed's 0 (docs/escapes.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(fileURLToPath(new URL("../../", import.meta.url)), ".github/workflows");
const PIPE = /(?<![|])\|(?![|])\s*(tee|sed|grep|head|tail|jq|awk|sort|tr|cut|xargs|wc)\b/;
const DEFAULT = /^defaults:\n  run:\n    shell: bash -e -o pipefail \{0\}$/m;
setTimeout(() => { console.error("workflows ran past 30 s"); process.exit(1); }, 30_000).unref();

/** The workflow files of `texts` whose steps pipe a command and do not all run with pipefail. */
export function unpiped(texts: Record<string, string>): string[] {
  return Object.entries(texts)
    .filter(([, s]) => PIPE.test(s) && (!DEFAULT.test(s) || /^\s+shell: (?!bash -e -o pipefail)/m.test(s)))
    .map(([f]) => f);
}

test("a workflow whose steps pipe a command runs them with pipefail", () => {
  const texts = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith(".yaml")).map((f) => [f, readFileSync(join(dir, f), "utf8")]));
  assert.deepEqual(unpiped(texts), []);
});

test("a pipe is found in a step, and pipefail in the workflow's defaults or overridden by a step's own shell", () => {
  const step = "jobs:\n  a:\n    steps:\n    - run: node t.ts | tee out.txt\n";
  const safe = "defaults:\n  run:\n    shell: bash -e -o pipefail {0}\n";
  assert.deepEqual(unpiped({ bare: step, safe: safe + step, or: "jobs:\n  a:\n    steps:\n    - run: a || b\n" }), ["bare"]);
  assert.deepEqual(unpiped({ own: safe + step + "      shell: bash {0}\n" }), ["own"]);
});

/** The workflow files of `texts` that install from a Homebrew tap, whose formulae nobody here pins. */
export const tapped = (texts: Record<string, string>) =>
  Object.entries(texts).filter(([, s]) => /\bbrew install\b.*\s[\w-]+\/[\w-]+\/[\w@.-]+/.test(s)).map(([f]) => f);

test("no workflow installs from a Homebrew tap: mise pins the tool and runs no check that a busy runner fails", () => {
  const texts = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith(".yaml")).map((f) => [f, readFileSync(join(dir, f), "utf8")]));
  assert.deepEqual(tapped(texts), []);
  assert.deepEqual(tapped({ tap: "run: brew install facebook/fb/idb-companion", core: "run: command -v php || brew install php" }), ["tap"]);
});

/** The jobs of `s` that share a concurrency group whose next to wait cancels the one waiting. */
export function replaced(s: string): string[] {
  return [...s.matchAll(/^( *)concurrency:\n((?:\1 +.*\n)+)/gm)].map((m) => m[2]!)
    .filter((b) => !/cancel-in-progress: true|queue: max|\|\| github\.run_id \}\}$/m.test(b)).map((b) => /group: (.+)/.exec(b)?.[1] ?? b);
}

test("a deploy waiting its turn is not cancelled by the next", () => {
  assert.deepEqual(replaced(readFileSync(join(dir, "main.yaml"), "utf8")), []);
  const group = "    concurrency:\n      group: deploy\n";
  assert.deepEqual(replaced(`${group}      cancel-in-progress: false\n    steps:\n`), ["deploy"]);
  assert.deepEqual(replaced(`${group}      queue: max\n    steps:\n`), []);
});

/** Whether the workflow `s` ends a pull request's older run for its newer, and gives every other run a group of its own. */
export function superseding(s: string): boolean {
  const block = /^concurrency:\n((?: +.*\n)+)/m.exec(s)?.[1] ?? "";
  return /^ +cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m.test(block)
    && /^ +group: [\w-]+\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.run_id \}\}$/m.test(block);
}

test("a pull request's newer push ends its older run, and no run on main cancels or replaces another", () => {
  const main = readFileSync(join(dir, "main.yaml"), "utf8");
  assert.ok(superseding(main));
  const pr = "github.event_name == 'pull_request'";
  assert.ok(!superseding(main.replace(`cancel-in-progress: \${{ ${pr} }}`, "cancel-in-progress: true")), "main's runs would cancel one another");
  assert.ok(!superseding(main.replace(`${pr} && github.ref || github.run_id`, "github.ref")), "a run waiting on main would be replaced");
  assert.ok(!superseding(main.replace(/^concurrency:\n(?: +.*\n)+/m, "")), "a pull request's older run would run on");
  assert.deepEqual(replaced("concurrency:\n  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n  group: main-${{ github.ref }}\n"), ["main-${{ github.ref }}"]);
});

test("a release older than the live site's is not deployed, a hand-built or repeated one is", () => {
  const older = (version: string, live: string | null) => execFileSync("python3", ["-B", "-c",
    "import json, sys; sys.path.insert(0, 'scripts'); import deploy; print(json.dumps(deploy.older(*json.loads(sys.argv[1]))))", JSON.stringify([version, live])],
    { cwd: join(dir, "../.."), encoding: "utf8", timeout: 10_000 }).trim();
  assert.equal(older("2612.0.99", "2612.0.156"), "true");
  for (const [v, live] of [["2612.0.156", "2612.0.156"], ["2701.0.1", "2612.0.156"], ["local-c60e6af", "2612.0.156"], ["2612.0.1", null]] as const)
    assert.equal(older(v, live), "false", `${v} over ${live}`);
});
