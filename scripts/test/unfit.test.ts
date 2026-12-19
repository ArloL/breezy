import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { askedFor } from "../../scenarios/unfit.ts";

test("a device CI asked for and cannot use fails, and by hand skips its cases", () => {
  assert.throws(() => askedFor("no adb", true), /no adb/);
  assert.equal(askedFor("no adb", false), "no adb");
  assert.equal(askedFor(false, true), false);
});

/** `file` run as CI does, on a PATH with node alone, so without adb. */
const onCi = (file: string) => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  return spawnSync(process.execPath, ["--test", "--test-force-exit", join(import.meta.dirname, "../../scenarios", file)], {
    encoding: "utf8", timeout: 60_000, env: { ...env, CI: "true", PATH: dirname(process.execPath), SCENARIO_PAIRS: "android:chromium", SCENARIO_SMOKE: "1" },
  });
};
for (const file of ["browsers.e2e.ts", "platform/android.e2e.ts"]) {
  test(`${file} without adb is red on CI, not a run of skips`, { timeout: 70_000 }, () => {
    const run = onCi(file);
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stdout, /no adb/);
  });
}
