import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

test("deploy.py sends no secret early, leaves no half file live and names no host", () => {
  const run = spawnSync("python3", [fileURLToPath(new URL("test_deploy.py", import.meta.url))], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
});
