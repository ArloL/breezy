import { test } from "node:test";
import assert from "node:assert/strict";
import { repaintStrip } from "../strip.ts";

test("a change of mode puts a block of the paper's colour over the top of the page, and takes it off again", () => {
  const body: unknown[] = [], block = { style: { cssText: "" }, removed: false, remove() { this.removed = true; } };
  const doc = { createElement: () => block, body: { append: (e: unknown) => body.push(e) } } as unknown as Document;
  let off: () => void = () => {};
  repaintStrip(doc, (f, ms) => { assert.equal(ms, 300); off = f; });
  assert.deepEqual(body, [block]);
  assert.match(block.style.cssText, /position:fixed;[^"]*top:0;height:60px;background:var\(--paper\)/);
  assert.equal(block.removed, false);
  off();
  assert.equal(block.removed, true);
});
