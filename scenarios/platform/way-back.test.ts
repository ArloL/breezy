// Writing brings a phone's board to 100 %; after it the board goes back to its zoom and place (R9), in headless Chromium,
// Firefox and WebKit at an iPhone 13 mini's size, which have no keyboard to come.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES, still } from "./page.ts";

const open = demo();
const PHONE = { hasTouch: true, viewport: { width: 375, height: 740 } };

const where = (page: Page) => page.evaluate(() => {
  const m = new DOMMatrix(getComputedStyle(document.querySelector(".world")!).transform);
  return [m.e, m.f, m.a].map((n) => Math.round(n * 100) / 100);
});
/** Two quick taps on the middle of card `id`'s first line. */
async function twice(page: Page, id: string) {
  const b = (await page.locator(`.cards > [data-id="${id}"]`).boundingBox())!, at = [b.x + 40, b.y + 16] as const;
  await page.touchscreen.tap(...at);
  await page.touchscreen.tap(...at);
  await page.waitForSelector(`.card.editing[data-id="${id}"]`);
  await still(page);
}
/** The pause after which the board goes back, and a moment. */
const pause = async (page: Page) => {
  await page.waitForTimeout(700);
  await still(page);
};

for (const engine of ENGINES) test(`the board goes back to where it was once a card is written, from one straight to another, by + and on a back, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await still(page);
  const from = await where(page), ids = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > .card")].filter((c) => {
    const r = c.getBoundingClientRect();
    return r.x > 0 && r.right < innerWidth && r.y > 70 && r.bottom < innerHeight - 120;
  }).map((c) => c.dataset.id!));
  assert.equal(from[2], 0.75);
  assert.ok(ids.length > 1, `two cards in sight: ${ids}`);
  await twice(page, ids[0]!);
  assert.equal((await where(page))[2], 1);
  await twice(page, ids[1]!);
  assert.equal((await where(page))[2], 1);
  await page.keyboard.type("!");
  await page.locator('[data-act="key-done"]').tap();
  await pause(page);
  assert.deepEqual(await where(page), from, "after two cards");
  // turned over while it is written
  await twice(page, ids[0]!);
  await page.locator('[data-act="key-turn"]').tap();
  await page.keyboard.type("note");
  await page.locator('[data-act="key-done"]').tap();
  await pause(page);
  assert.equal((await where(page))[2], 0.75, "after a back");
  // a card left blank
  const at = await where(page);
  await page.locator('[data-act="add"]').tap();
  await page.locator('[data-act="new-card"]').tap();
  await still(page);
  assert.equal((await where(page))[2], 1);
  await page.locator('[data-act="key-done"]').tap();
  await pause(page);
  assert.deepEqual(await where(page), at, "after a card left blank");
}, PHONE));
