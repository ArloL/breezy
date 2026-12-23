// main.yaml's covered-runs job ends an older run of main that only waits for a Mac, and no other (scripts/end-covered-runs.sh),
// here over a gh that answers from job lists recorded on 2026-12-23 and notes what it is asked to end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/end-covered-runs.sh");
const main = readFileSync(join(root, ".github/workflows/main.yaml"), "utf8");
setTimeout(() => { console.error("covered-runs ran past 60 s"); process.exit(1); }, 60_000).unref();

type Job = { name: string; status: string; conclusion: string | null; runner_id: number; labels: string[]; steps: { status: string }[] };
type Jobs = { total_count: number; jobs: Job[] };
const recorded = (name: string): Jobs => JSON.parse(readFileSync(join(root, `scripts/test/fixtures/covered-runs/${name}.json`), "utf8"));
const waiting = () => recorded("waiting");
/** The waiting run with its job `name` changed. */
const changed = (name: string, change: Partial<Job>): Jobs => {
  const a = waiting();
  Object.assign(a.jobs.find((j) => j.name === name)!, change);
  return a;
};
const without = (name: string): Jobs => {
  const jobs = waiting().jobs.filter((j) => j.name !== name);
  return { total_count: jobs.length, jobs };
};

type Run = { id: number; status?: string; conclusion?: string; event?: string; head_branch?: string; run_attempt?: number; run_number?: number; jobs?: Jobs };
type World = { head?: string; compare?: string; fails?: string };

/** The ids the script asks to end, for a run numbered 100 of commit "new" among `runs`, numbered as they stand. */
function ends(runs: Run[], { head = "new", compare = "ahead", fails }: World = {}, source = script): number[] {
  const dir = mkdtempSync(join(tmpdir(), "covered-runs-"));
  try {
    const write = (name: string, data: unknown) => writeFileSync(join(dir, name), JSON.stringify(data));
    write("runs", { workflow_runs: runs.map((r, i) => ({ run_number: i + 1, event: "push", head_branch: "main", head_sha: `sha${r.id}`, status: "queued", conclusion: null, run_attempt: 1, ...r })).reverse() });
    for (const r of runs) write(`jobs-${r.id}`, r.jobs ?? waiting());
    write("compare", { status: compare });
    write("head", { object: { sha: head } });
    writeFileSync(join(dir, "gh"), `#!/bin/bash
url="$2"
[[ -n "${fails ?? ""}" && "$url" == *"${fails ?? ""}"* ]] && exit 1
case "$url" in
*/workflows/main.yaml/runs\\?branch=main\\&event=push*) cat "${dir}/runs" ;;
*/jobs\\?*) id=\${url#*/runs/}; cat "${dir}/jobs-\${id%%/*}" ;;
*/compare/sha*...new\\?*) cat "${dir}/compare" ;;
*/git/ref/heads/main) cat "${dir}/head" ;;
*/force-cancel) [ "$3 $4" = "--method POST" ] && id=\${url#*/runs/} && echo "\${id%/*}" >> "${dir}/ended" ;;
*) exit 1 ;;
esac
`);
    chmodSync(join(dir, "gh"), 0o755);
    const run = spawnSync(source, [], { encoding: "utf8", timeout: 20_000, env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GITHUB_RUN_NUMBER: "100", GITHUB_SHA: "new" } });
    assert.equal(run.status, 0, `never fails: ${run.stderr}`);
    return existsSync(join(dir, "ended")) ? readFileSync(join(dir, "ended"), "utf8").trim().split("\n").map(Number) : [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("an older run whose every unfinished job waits for a Mac is ended", () => {
  assert.deepEqual(ends([{ id: 1 }, { id: 2 }]), [1, 2]);
  // GitHub calls such a run in progress once any job of it has run
  assert.deepEqual(ends([{ id: 1, status: "in_progress" }]), [1]);
});

test("a run with anything else unfinished, started, red or yet to be created is left alone", () => {
  const left: [string, Jobs][] = [
    ["a Mac job running", recorded("running")],
    ["a job with a runner", changed("macos", { runner_id: 7 })],
    ["a job with a step", changed("macos", { steps: [{ status: "pending" }] })],
    ["a job in progress", changed("desktop", { status: "in_progress" })],
    ["a deploy waiting its turn", changed("deploy", { status: "pending", conclusion: null, runner_id: 0, steps: [], labels: ["ubuntu-slim"] })],
    ["a Linux job waiting", changed("web", { status: "queued", conclusion: null, runner_id: 0, steps: [] })],
    ["a red job", changed("web", { conclusion: "failure" })],
    ["a deploy not yet created", without("deploy")],
    ["a relay not yet created", without("relay")],
    ["jobs past the page", { ...waiting(), total_count: 101 }],
    ["nothing unfinished", { total_count: 8, jobs: waiting().jobs.filter((j) => j.status === "completed") }],
  ];
  for (const [what, jobs] of left) assert.deepEqual(ends([{ id: 1, jobs }]), [], what);
});

test("only an older push to main is looked at, on its first attempt", () => {
  for (const other of [{ event: "pull_request" }, { event: "schedule" }, { head_branch: "topic" }, { run_number: 100 }, { run_number: 101 }, { run_attempt: 2 }, { status: "completed" }])
    assert.deepEqual(ends([{ id: 1, ...other }]), [], JSON.stringify(other));
});

test("a run is ended only by one that covers it: an ancestor's, while the newer commit is main's newest", () => {
  for (const compare of ["diverged", "behind"]) assert.deepEqual(ends([{ id: 1 }], { compare }), [], compare);
  assert.deepEqual(ends([{ id: 1 }], { head: "newer" }), []);
});

test("no answer from GitHub ends nothing and fails nothing", () => {
  for (const fails of ["workflows", "/jobs", "compare", "git/ref", "force-cancel"]) assert.deepEqual(ends([{ id: 1 }], { fails }), [], fails);
});

test("after three runs ended in a row the next keeps its place for a Mac", () => {
  const cancelled = { status: "completed", conclusion: "cancelled" };
  assert.deepEqual(ends([1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id }))), [1, 2, 3, 5, 6, 7]);
  assert.deepEqual(ends([{ id: 1, ...cancelled }, { id: 2, ...cancelled }, { id: 3, ...cancelled }, { id: 4 }, { id: 5 }]), [5]);
  assert.deepEqual(ends([{ id: 1, ...cancelled }, { id: 2, ...cancelled }, { id: 3, status: "completed", conclusion: "success" }, { id: 4 }]), [4]);
});

test("a planted fault is caught: the newest-commit question, the runner or the steps left unasked", () => {
  const plants: [string, string, () => number[]][] = [
    ['= "$GITHUB_SHA" ] || exit 0', '!= "" ] || exit 0', () => ends([{ id: 1 }], { head: "newer" }, planted)],
    ["(.runner_id // 0) == 0 and", "", () => ends([{ id: 1, jobs: changed("macos", { runner_id: 7 }) }], {}, planted)],
    ["(.steps // []) == [] and", "", () => ends([{ id: 1, jobs: changed("macos", { steps: [{ status: "pending" }] }) }], {}, planted)],
  ];
  const dir = mkdtempSync(join(tmpdir(), "covered-plant-"));
  const planted = join(dir, "planted.sh");
  try {
    for (const [from, to, run] of plants) {
      const text = readFileSync(script, "utf8");
      assert.ok(text.includes(from), from);
      writeFileSync(planted, text.replace(from, to), { mode: 0o755 });
      assert.deepEqual(run(), [1], `without ${from}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the job alone may write actions, fails no run, holds no job up and runs for a push to main alone", () => {
  const job = /^  covered-runs:\n(?:    .*\n)+/m.exec(main)![0];
  assert.equal(main.match(/actions: write/g)?.length, 1);
  assert.match(job, /^      actions: write\n      contents: read\n/m);
  assert.match(job, /^    if: \$\{\{ github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' \}\}$/m);
  assert.match(job, /^    runs-on: ubuntu-slim\n    timeout-minutes: 5\n    continue-on-error: true$/m);
  assert.match(job, /^        sparse-checkout: scripts\/end-covered-runs\.sh$/m);
  assert.doesNotMatch(main, /needs:(\n    - [\w-]+)*\n    - covered-runs|needs: covered-runs/);
  // the jobs the script waits to see listed are Linux jobs of this workflow, so one renamed ends nothing unnoticed
  for (const name of ["android", "deploy", "relay", "sync"]) assert.match(main, new RegExp(`^  ${name}:\\n(?:    .*\\n)*?    runs-on: ubuntu`, "m"), name);
});
