// scripts/retry.sh, for main.yaml's fetch of the Mac app's packages, over stand-ins that fail and hang.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/retry.sh");
setTimeout(() => { console.error("retry ran past 60 s"); process.exit(1); }, 60_000).unref();

/** The status of `body` tried as scripts/retry.sh TRIES LIMIT 0 tries it, and how often it started. */
function retried(body: string, tries = 3, limit = 2) {
  const dir = mkdtempSync(join(tmpdir(), "retry-"));
  try {
    const log = join(dir, "log");
    const r = spawnSync(script, [`${tries}`, `${limit}`, "0", "bash", "-c", `echo . >> "$0"; ${body}`, log], { encoding: "utf8", timeout: 30_000 });
    return { status: r.status, ran: readFileSync(log, "utf8").split("\n").length - 1, out: r.stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a command that succeeds runs once", () => {
  const r = retried("true");
  assert.deepEqual([r.status, r.ran, r.out], [0, 1, ""]);
});

test("one that fails twice and then succeeds is green", () => {
  const r = retried('[ "$(wc -l < "$0")" -ge 3 ]');
  assert.deepEqual([r.status, r.ran], [0, 3]);
});

test("one that keeps failing is red with its own status", () => {
  const r = retried("exit 74");
  assert.deepEqual([r.status, r.ran], [74, 3]);
  assert.match(r.out, /^::error::try 3 of 3 failed with 74/m);
});

// its child holds the pipe the test reads: alive, it would keep spawnSync waiting past the assertion
test("one that hangs is ended with what it started, and tried again", { timeout: 40_000 }, () => {
  const before = Date.now();
  const r = retried("sleep 100 & wait", 2);
  assert.deepEqual([r.status, r.ran], [124, 2]);
  assert.ok(Date.now() - before < 20_000);
});
