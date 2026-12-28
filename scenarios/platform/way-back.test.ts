// Writing brings a phone's board to 100 %; after it the board goes back to its zoom and place (R9), in headless Chromium,
// Firefox and WebKit at an iPhone 13 mini's size, which have no keyboard to come.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import { back, demo, ENGINES, still } from "./page.ts";
import type { Engine } from "./browsers.ts";

const open = demo();
const PHONE = { hasTouch: true, viewport: { width: 375, height: 740 } };

const where = (page: Page) => page.evaluate(() => {
  const m = new DOMMatrix(getComputedStyle(document.querySelector(".world")!).transform);
  return [m.e, m.f, m.a].map((n) => Math.round(n * 100) / 100);
});
/** Two quick taps on the middle of card `id`'s first line, as quick to the app on a busy Mac. */
async function twice(engine: Engine, page: Page, id: string) {
  const b = (await page.locator(`.cards > [data-id="${id}"]`).boundingBox())!, at = { x: b.x + 40, y: b.y + 16 };
  await new BrowserDevice(engine, page).gesture([[0, "down", [[0, at]]], [40, "up", [[0, at]]], [60, "down", [[0, at]]], [40, "up", [[0, at]]]]);
  await page.waitForSelector(`.card.editing[data-id="${id}"]`);
  await still(page);
}
for (const engine of ENGINES) test(`the board goes back to where it was once a card is written, from one straight to another, by + and on a back, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await still(page);
  const from = await where(page), ids = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > .card")].filter((c) => {
    const r = c.getBoundingClientRect();
    return r.x > 0 && r.right < innerWidth && r.y > 70 && r.bottom < innerHeight - 120;
  }).map((c) => c.dataset.id!));
  assert.equal(from[2], 0.75);
  assert.ok(ids.length > 1, `two cards in sight: ${ids}`);
  await twice(engine, page, ids[0]!);
  assert.equal((await where(page))[2], 1);
  await twice(engine, page, ids[1]!);
  assert.equal((await where(page))[2], 1);
  await page.keyboard.type("!");
  await page.locator('[data-act="key-done"]').tap();
  await back(page);
  assert.deepEqual(await where(page), from, "after two cards");
  // turned over while it is written
  await twice(engine, page, ids[0]!);
  await page.locator('[data-act="key-turn"]').tap();
  await page.keyboard.type("note");
  await page.locator('[data-act="key-done"]').tap();
  await back(page);
  assert.equal((await where(page))[2], 0.75, "after a back");
  // a card left blank
  const at = await where(page);
  await page.locator('[data-act="add"]').tap();
  await page.locator('[data-act="new-card"]').tap();
  await still(page);
  assert.equal((await where(page))[2], 1);
  await page.locator('[data-act="key-done"]').tap();
  await back(page);
  assert.deepEqual(await where(page), at, "after a card left blank");
}, PHONE));

for (const engine of ENGINES) test(`a card a case makes by the window's edge, which pans the board, leaves it at rest where it was before, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await still(page);
  const from = await where(page), d = new BrowserDevice(engine, page), { w, h } = await d.size(), p = await d.world({ x: w - 240, y: h - 30 });
  let moved = false;
  const type = d.type.bind(d);
  d.type = async (text) => {
    await type(`${text}\n1\n2\n3`);
    await still(page);
    moved = String(await where(page)) !== String(from);
  };
  await d.addCard(p.x, p.y);
  assert.ok(moved, "the edit moved the board");
  const then = await where(page);
  await page.waitForTimeout(1500);
  assert.deepEqual(await where(page), then);
}));
