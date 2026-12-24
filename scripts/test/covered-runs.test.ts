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

type Job = { name: string; status: string; conclusion: string | null; runner_id: number; labels: string[] };
type Jobs = { total_count: number; jobs: Job[] };
const recorded = (name: string): Jobs => JSON.parse(readFileSync(join(root, `scripts/test/fixtures/covered-runs/${name}.json`), "utf8"));
/** The waiting run as recorded, with macos-build waiting too, as since it builds the release. */
const waiting = (): Jobs => {
  const { jobs } = recorded("waiting");
  jobs.push({ name: "macos-build", status: "queued", conclusion: null, runner_id: 0, labels: ["macos-26-intel"] });
  return { total_count: jobs.length, jobs };
};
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

/** The waiting run once macos-build is green, `created` of the jobs that follow it green too and only macos and desktop waiting. */
const built = (...created: string[]): Jobs => {
  const jobs = changed("macos-build", { status: "completed", conclusion: "success", runner_id: 1 }).jobs;
  jobs.push(...created.map((name): Job => ({ name, status: "completed", conclusion: "success", runner_id: 1, labels: ["ubuntu-latest"] })));
  return { total_count: jobs.length, jobs };
};

/** The waiting run of a push with the app as released: macos-build skipped, and `created` of the jobs that follow it with it. */
const unbuilt = (...created: string[]): Jobs => {
  const jobs = changed("macos-build", { status: "completed", conclusion: "skipped" }).jobs;
  jobs.push(...created.map((name): Job => ({ name, status: "completed", conclusion: "skipped", runner_id: 0, labels: ["ubuntu-latest"] })));
  return { total_count: jobs.length, jobs };
};

type Run = { id: number; status?: string; conclusion?: string; run_attempt?: number; run_number?: number; jobs?: Jobs };
type World = { head?: string; compare?: string; fails?: string };

/** The ids the script asks to end, for a run numbered 100 of commit "new" among `runs`, numbered as they stand. */
function ends(runs: Run[], { head = "new", compare = "ahead", fails }: World = {}, source = script): number[] {
  const dir = mkdtempSync(join(tmpdir(), "covered-runs-"));
  try {
    const write = (name: string, data: unknown) => writeFileSync(join(dir, name), JSON.stringify(data));
    write("runs", { workflow_runs: runs.map((r, i) => ({ run_number: i + 1, head_sha: `sha${r.id}`, status: "queued", conclusion: null, run_attempt: 1, ...r })).reverse() });
    for (const r of runs) write(`jobs-${r.id}`, r.jobs ?? waiting());
    write("compare", { status: compare });
    write("head", { object: { sha: head } });
    writeFileSync(join(dir, "gh"), `#!/bin/bash
url="$2"
[[ -n "${fails ?? ""}" && "$url" == *"${fails ?? ""}"* ]] && exit 1
case "$url" in
*/workflows/main.yaml/runs\\?branch=main\\&event=push*) jq --argjson n "\${url##*per_page=}" '.workflow_runs |= .[:$n]' "${dir}/runs" ;;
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
  assert.deepEqual(ends([{ id: 1 }, { id: 2 }]), [1]);
  // GitHub calls such a run in progress once any job of it has run
  assert.deepEqual(ends([{ id: 1, status: "in_progress" }]), [1]);
  assert.deepEqual(ends([{ id: 1, jobs: built("appcast", "release") }]), [1], "release done");
  assert.deepEqual(ends([{ id: 1, jobs: unbuilt("appcast", "release") }]), [1], "no release to make, the app being as released");
  assert.deepEqual(ends([{ id: 1, jobs: changed("macos", { status: "completed", conclusion: "success", runner_id: 1 }) }]), [1], "the release's build waiting");
});

test("a run with anything else unfinished, started, red or yet to be created is left alone", () => {
  const left: [string, Jobs][] = [
    ["a Mac job running", recorded("running")],
    ["a job with a runner", changed("macos", { runner_id: 7 })],
    ["a job in progress", changed("desktop", { status: "in_progress" })],
    ["a deploy waiting its turn", changed("deploy", { status: "pending", conclusion: null, runner_id: 0, labels: ["ubuntu-slim"] })],
    ["a Linux job waiting", changed("web", { status: "queued", conclusion: null, runner_id: 0 })],
    ["an appcast not yet created", built()],
    ["a release not yet created", built("appcast")],
    ["a skipped build's appcast not yet created", unbuilt()],
    ["a skipped build's release not yet created", unbuilt("appcast")],
    ["a red job", changed("web", { conclusion: "failure" })],
    ["a deploy not yet created", without("deploy")],
    ["a relay not yet created", without("relay")],
    ["jobs past the page", { ...waiting(), total_count: 101 }],
    ["nothing unfinished", { total_count: 11, jobs: built("appcast", "release").jobs.filter((j) => j.status === "completed") }],
  ];
  for (const [what, jobs] of left) assert.deepEqual(ends([{ id: 1, jobs }]), [], what);
});

test("only an older push to main is looked at, on its first attempt", () => {
  for (const other of [{ run_number: 100 }, { run_number: 101 }, { run_attempt: 2 }, { status: "completed" }])
    assert.deepEqual(ends([{ id: 1, ...other }]), [], JSON.stringify(other));
});

test("a run is ended only by one that covers it: an ancestor's, while the newer commit is main's newest", () => {
  for (const compare of ["diverged", "behind"]) assert.deepEqual(ends([{ id: 1 }], { compare }), [], compare);
  assert.deepEqual(ends([{ id: 1 }], { head: "newer" }), []);
});

test("no answer from GitHub ends nothing and fails nothing", () => {
  for (const fails of ["workflows", "/jobs", "compare", "git/ref", "force-cancel"]) assert.deepEqual(ends([{ id: 1 }], { fails }), [], fails);
});

test("after a run ended the next keeps its place for a Mac", () => {
  const cancelled = { status: "completed", conclusion: "cancelled" };
  assert.deepEqual(ends([1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id }))), [1, 3, 5, 7]);
  assert.deepEqual(ends([{ id: 1, ...cancelled }, { id: 2 }, { id: 3 }]), [3]);
  assert.deepEqual(ends([{ id: 1, ...cancelled }, { id: 2, status: "completed", conclusion: "success" }, { id: 3 }]), [3]);
});

test("a planted fault is caught: the newest-commit question or the runner left unasked", () => {
  const plants: [string, string, () => number[]][] = [
    ['= "$GITHUB_SHA" ] || exit 0', '!= "" ] || exit 0', () => ends([{ id: 1 }], { head: "newer" }, planted)],
    ["(.runner_id // 0) == 0 and", "", () => ends([{ id: 1, jobs: changed("macos", { runner_id: 7 }) }], {}, planted)],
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
  assert.match(job, /^      run: scripts\/end-covered-runs\.sh$/m);
  assert.doesNotMatch(main, /needs:(\n    - [\w-]+)*\n    - covered-runs|needs: covered-runs/);
  // the jobs the script asks for by name are listed under their ids, so one renamed or named ends nothing unnoticed
  for (const name of ["deploy", "macos-build", "relay", "release"]) {
    const block = new RegExp(`^  ${name}:\\n(?:(?:    .*)?\\n)*`, "m").exec(main)?.[0];
    assert.ok(block, name);
    assert.doesNotMatch(block, /^    name:/m, name);
  }
});
