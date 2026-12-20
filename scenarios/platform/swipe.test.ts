// A trackpad's push past the board's edge stays the board's (docs/platform-expectations.md, E7). No headless browser
// swipes back, so this holds the style that keeps Firefox from it: posted to Playwright's Firefox on a Mac, the owner's
// strokes left the page with `auto`, stretched the board with `contain` and stopped dead at the edge with `none`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, ENGINES } from "./page.ts";

const open = demo();

for (const engine of ENGINES) test(`E7 a native board keeps a trackpad's push past its edge, and stretches, in ${engine}`, () => open(engine, "?demo&pan=native", async (page) => {
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("board")!).overscrollBehaviorX), "contain");
}));
