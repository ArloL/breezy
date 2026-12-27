import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { Hub } from "../hub.ts";
import { BINARY } from "../swift-devices.ts";
import { shrink } from "../shrink.ts";

// the fuzzer must find a planted bug within a small budget, and shrink it
test("a planted bug fails the run, and shrinks", { skip: !existsSync(BINARY) && "breezy-sim is not built", timeout: 600_000 }, async () => {
  const opts = { seed: 1, web: 2, swift: 2, plant: "pushed-skip" };
  const r = await new Hub(opts).run();
  assert.ok(!r.ok);
  const small = await shrink(opts, r.trace, { runs: 40 });
  assert.ok(small && small.entries <= 30, `${small?.entries} entries`);
});

// converging is not enough: a merge that drops one side's change converges too
test("a merge that drops one side's change fails the merge probes", { timeout: 300_000 }, async () => {
  const r = await new Hub({ seed: 1, web: 3, swift: 0, plant: "merge-local" }).run();
  assert.ok(r.problems.some((p) => /lost in the merge/.test(p.problem)), JSON.stringify(r.problems));
});

// nor is agreeing: a card lost on all devices alike leaves them the same
test("a card lost on every device alike fails the run", { timeout: 300_000 }, async () => {
  const r = await new Hub({ seed: 1, web: 3, swift: 0, plant: "lost-card" }).run();
  assert.ok(r.problems.some((p) => /a card nobody let go/.test(p.problem)), JSON.stringify(r.problems));
});
