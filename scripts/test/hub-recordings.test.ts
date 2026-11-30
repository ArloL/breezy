import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("Main's sync job keeps a failing hub case's recordings", () => {
  const main = readFileSync(new URL("../../.github/workflows/main.yaml", import.meta.url), "utf8");
  const sync = main.slice(main.indexOf("\n  sync:\n"), main.indexOf("\n  web:\n"));
  // a step's inputs in any order, as chorito sorts them
  const steps = sync.split(/\n    - /);
  assert.ok(steps.some((st) => st.startsWith("if: ${{ failure() }}") && /uses: actions\/upload-artifact@/.test(st) && /^\s+name: hub$/m.test(st) && /^\s+path: build\/hub$/m.test(st)),
    "no step uploads build/hub as hub when the sync job fails");
});
