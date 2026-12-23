// Only a job that never had a step is run again: the gate is red for bugs, and nothing that ran is run again into green.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const yaml = readFileSync(fileURLToPath(new URL("../../.github/workflows/rerun-unstarted.yaml", import.meta.url)), "utf8");
const filter = /\| jq -r '([^']+)'\)/.exec(yaml)![1]!;
const unstarted = (jobs: unknown[]) => execFileSync("jq", ["-r", filter], { input: JSON.stringify({ jobs }), encoding: "utf8", timeout: 10_000 }).trim();
const step = { name: "a step", conclusion: "success" };

test("a job cancelled with no step counts", () => {
  assert.equal(unstarted([{ name: "macos", conclusion: "cancelled", steps: [] }]), "macos");
});

test("a job that ran does not, however it ended", () => {
  assert.equal(unstarted([
    { name: "failed", conclusion: "failure", steps: [step] },
    { name: "timed out", conclusion: "cancelled", steps: [step] },
    { name: "passed", conclusion: "success", steps: [step] },
    { name: "skipped", conclusion: "skipped", steps: [] },
  ]), "");
});

test("it runs a run again once, and only a red one", () => {
  assert.match(yaml, /workflow_run\.conclusion == 'failure' && github\.event\.workflow_run\.run_attempt == 1/);
});

// Main cancels a pull request's older run for a newer one, which a superseded run brought back would cancel in turn.
const head = /jq --exit-status --arg sha "\$HEAD_SHA" '([^']+)'/.exec(yaml)![1]!;
const isHead = (sha: string, pulls: unknown[]) => spawnSync("jq", ["--exit-status", "--arg", "sha", sha, head], { input: JSON.stringify(pulls), timeout: 10_000 }).status === 0;

test("a pull request's run is asked for again only while its commit is an open pull request's head", () => {
  const pulls = [{ number: 1, head: { sha: "aaa" } }, { number: 2, head: { sha: "bbb" } }];
  assert.ok(isHead("bbb", pulls));
  assert.ok(!isHead("old", pulls), "a superseded run would come back");
  assert.ok(!isHead("old", []));
  assert.match(yaml, /if \[ "\$EVENT" = pull_request \] && ! gh api "repos\/\$GH_REPO\/pulls\?state=open&per_page=100" \| jq --exit-status[^\n]+; then\n\s+echo [^\n]+\n\s+exit 0\n\s+fi\n\s+gh run rerun/);
  assert.match(yaml, /EVENT: \$\{\{ github\.event\.workflow_run\.event \}\}\n\s+HEAD_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
});
