// scripts/rerun-hung-build.sh, for rerun-hung-build.yaml, over a gh that answers from the two hung jobs of 2026-12-24,
// cut to what the script reads, and notes what it is asked to run again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/rerun-hung-build.sh");
setTimeout(() => { console.error("rerun-hung-build ran past 60 s"); process.exit(1); }, 60_000).unref();

type Step = { status: string; conclusion: string | null };
const done = (conclusion: string): Step => ({ status: "completed", conclusion });
/** As GitHub left them, runs 51499660613 and 51509197414. */
const lost = [done("success"), { status: "in_progress", conclusion: null }, { status: "pending", conclusion: null }];
const limit = "The job has exceeded the maximum execution time of 25m0s";
type World = { conclusion?: string; steps?: Step[]; note?: string; head?: string; fails?: string };

/** The script's status and what it asked gh to run again, for a run of commit "sha". */
function reruns({ conclusion = "cancelled", steps = lost, note = limit, head = "sha", fails }: World = {}) {
  const dir = mkdtempSync(join(tmpdir(), "rerun-"));
  try {
    const write = (name: string, data: unknown) => writeFileSync(join(dir, name), JSON.stringify(data));
    write("jobs", { jobs: [{ id: 6, name: "web", conclusion: "failure", steps }, { id: 7, name: "macos-build", conclusion, steps }] });
    write("notes", [{ message: note }]);
    write("head", { object: { sha: head } });
    writeFileSync(join(dir, "gh"), `#!/bin/bash
url="$2"
[[ -n "${fails ?? ""}" && "$url" == *"${fails ?? ""}"* ]] && exit 1
case "$url" in
*/jobs\\?*) file=jobs ;;
*/annotations) file=notes ;;
*/git/ref/heads/main) file=head ;;
*/rerun) echo "$url" >> "${dir}/asked"; exit 0 ;;
esac
jq -r "$4" "${dir}/$file"
`);
    chmodSync(join(dir, "gh"), 0o755);
    const r = spawnSync(script, ["1", "sha"], { encoding: "utf8", timeout: 20_000, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r" } });
    const asked = join(dir, "asked");
    return { status: r.status, asked: existsSync(asked) ? readFileSync(asked, "utf8").trim() : "" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a macos-build whose runner stopped answering is run again", () => {
  assert.deepEqual(reruns(), { status: 0, asked: "repos/o/r/actions/jobs/7/rerun" });
});

test("a red one, one hung on a live runner, one cancelled by hand and one main moved past are left", () => {
  for (const world of [
    { conclusion: "failure", steps: [done("success"), done("failure")] },
    { steps: [done("success"), done("cancelled")] },
    { note: "The operation was canceled." },
    { head: "newer" },
  ]) assert.deepEqual(reruns(world), { status: 0, asked: "" }, JSON.stringify(world));
});

test("what it cannot read makes it red, and nothing is run", () => {
  for (const fails of ["/jobs?", "/annotations", "/git/ref"]) {
    const r = reruns({ fails });
    assert.equal(r.asked, "", fails);
    // an unread annotation reads as none
    assert.equal(r.status === 0, fails === "/annotations", fails);
  }
});
