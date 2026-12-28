import { test } from "node:test";
import assert from "node:assert/strict";
import { repaintStrip } from "../strip.ts";

/** A page of fakes: what `repaintStrip` appends to its body, and the timers it sets. */
function change(standalone: boolean) {
  const body: unknown[] = [], timers: [() => void, number][] = [];
  const block = { style: { cssText: "" }, removed: false, remove() { this.removed = true; } };
  const doc = { createElement: () => block, body: { append: (e: unknown) => body.push(e) } } as unknown as Document;
  repaintStrip(doc, (f, ms) => timers.push([f, ms]), standalone);
  return { body, timers, block };
}

test("a change of mode in the Home Screen app puts a block over the top of the page, of the paper's colour above the buttons, and takes it off again", () => {
  const { body, timers, block } = change(true);
  assert.deepEqual(body, [block]);
  assert.match(block.style.cssText, /position:fixed;[^"]*top:0;height:60px;background:linear-gradient\(var\(--paper\) 8px,transparent 0\)/);
  assert.equal(block.removed, false);
  assert.equal(timers.length, 1);
  timers[0]![0]();
  assert.equal(block.removed, true);
});

test("outside the Home Screen app nothing happens", () => {
  const { body, timers } = change(false);
  assert.deepEqual([body, timers], [[], []]);
});
