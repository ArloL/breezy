// A search hit that a loose card covers (#549), in headless Chromium, Firefox and WebKit: while it is the hit it is drawn
// over the others, on this page alone: the order the board has, what is stored and the undo steps are as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, doubleClick, ENGINES, ends, still } from "./page.ts";

const open = demo();

const LOWER = "c-ideas";

/** The card drawn at the middle of `id`'s box, and the order of the board's cards in the document. */
const look = (page: Page, id: string) => page.evaluate((id) => {
  const r = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect();
  // the board's own layer takes the pointer, so what is drawn over what is read from the stacking, as drop.test.ts does
  const z = (e: Element) => Number(getComputedStyle(e).zIndex) || 0, all = [...document.querySelectorAll<HTMLElement>(".cards > .card")];
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  const top = all.filter((e) => { const b = e.getBoundingClientRect(); return b.left <= x && x <= b.right && b.top <= y && y <= b.bottom; })
    .sort((a, b) => z(a) - z(b) || all.indexOf(a) - all.indexOf(b)).at(-1);
  const undo = document.querySelector<HTMLButtonElement>('[data-act="undo"]')!;
  return { top: top!.dataset.id, order: all.map((e) => e.dataset.id), undo: undo.disabled };
}, id);

for (const engine of ENGINES) test(`a search hit under a loose card is drawn over it, and over no one else's screen, in ${engine}`, () => open(engine, "?demo", async (page) => {
  // a new card, made last, above the sample's loose ones and grown 8 lines over the first of them: it covers the hit
  const at = await page.evaluate((id) => {
    const r = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect();
    return { x: r.x + 30, y: r.y - 70 };
  }, LOWER);
  await doubleClick(page, at);
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  const upper = await page.evaluate(() => document.querySelector<HTMLElement>(".card.editing")!.dataset.id!);
  await page.keyboard.type("new\n1\n2\n3\n4\n5\n6\n7\n8");
  await ends(page, upper);
  await still(page);
  const before = await look(page, LOWER);
  assert.equal(before.top, upper, "the card above covers the one below");
  await page.click('[data-act="search"]');
  await page.keyboard.type("Arrows between");
  await page.waitForSelector(`.card.found[data-id="${LOWER}"]`);
  await still(page);
  const during = await look(page, LOWER);
  assert.equal(during.top, LOWER, "the hit shows in front");
  assert.deepEqual(during.order, before.order, "the cards stay in the order the board has");
  assert.equal(during.undo, before.undo, "the search made no undo step");
  await page.click('[data-act="close-find"]');
  await page.waitForFunction((id) => !document.querySelector(`[data-id="${id}"].found`), LOWER);
  assert.equal((await look(page, LOWER)).top, upper, "the hit goes back behind when the search closes");
}));
