// Safari on the iPhone opened at a URL until its page asks, as a busy simulator drops some, and the Home Screen app launched
// until a page of its own asks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchUntilAsked, openUntilAsked } from "./ios.ts";

setTimeout(() => process.exit(1), 30_000).unref();

test("an open the simulator gave up on is tried again, as one that went nowhere is", async () => {
  let opens = 0;
  await openUntilAsked(async () => {
    if (++opens === 1) throw new Error("Simulator device failed to open http://localhost/: Operation timed out");
  }, async () => {}, 4);
  assert.equal(opens, 2);
});

test("a page that never asks ends it after the last try, with why", async () => {
  let opens = 0;
  await assert.rejects(openUntilAsked(async () => void ++opens, async () => { throw new Error("no page asked"); }, 4), /no page asked/);
  assert.equal(opens, 4);
});

test("the Home Screen app launched again waits for its own page, not one ended as it asked", async () => {
  // as on CI's first case: the first page asked just after its 30 s, as it was ended, and the next was never waited for
  let current = "", launches = 0;
  const late: ReturnType<typeof setTimeout>[] = [];
  await launchUntilAsked(async () => {
    const n = ++launches;
    late.push(setTimeout(() => (current = `page ${n}`), n === 1 ? 500 : 50));
  }, () => current, async () => {
    await new Promise((r) => setTimeout(r, 400));
  }, 3, 250);
  assert.equal(current, "page 2");
  late.forEach(clearTimeout);
});

test("a Home Screen app whose page never asks ends it after the last try", async () => {
  let launches = 0, ends = 0;
  await assert.rejects(launchUntilAsked(async () => void ++launches, () => "", async () => void ++ends, 3, 20), /page to ask the agent/);
  assert.deepEqual([launches, ends], [3, 2]);
});
