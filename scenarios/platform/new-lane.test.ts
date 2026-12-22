// A new lane opens with its name ready to type (#553), in headless Chromium, Firefox and WebKit: made in each way the app
// offers and named at once, with letters that are the board's shortcuts, however the naming ends.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES, still } from "./page.ts";

const open = demo();
const ADD = ".add > button", LANE = '[data-act="new-lane"]';

const ways: Record<string, (page: Page) => Promise<unknown>> = {
  "L on the board": (page) => page.keyboard.press("l"),
  "+ → Lane": async (page) => {
    await page.click(ADD);
    await page.click(LANE);
  },
};
const ends: Record<string, (page: Page) => Promise<unknown>> = {
  Enter: (page) => page.keyboard.press("Enter"),
  Escape: (page) => page.keyboard.press("Escape"),
  "a click elsewhere": (page) => page.mouse.click(600, 70),
};

const items = (page: Page) => page.evaluate(() => ({
  lanes: [...document.querySelectorAll<HTMLElement>(".lane")].map((l) => [l.dataset.id!, l.querySelector(".title")!.textContent!]),
  cards: [...document.querySelectorAll<HTMLElement>(".card")].map((c) => [c.dataset.id!, c.className, c.style.transform]),
}));
const added = async (page: Page, was: Awaited<ReturnType<typeof items>>) => (await items(page)).lanes.filter(([id]) => !was.lanes.some(([had]) => had === id)).map(([, name]) => name);
const typing = (page: Page) => page.evaluate(() => document.activeElement?.matches(".lane.renaming .title") ?? false);

for (const engine of ENGINES) for (const [n, [ending, end]] of Object.entries(ends).entries()) {
  const how = Object.keys(ways)[n % 2]!;
  test(`a lane made by ${how} is named by what is typed at once, until ${ending}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const was = await items(page);
    await ways[how]!(page);
    // each a shortcut on the board: a lane, a colour, the card under the pointer turned
    await page.keyboard.type("Lidl 1 l");
    assert.ok(await typing(page));
    await end(page);
    assert.ok(!await typing(page));
    assert.deepEqual(await added(page, was), ["Lidl 1 l"]);
    assert.deepEqual((await items(page)).cards, was.cards);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction((n) => document.querySelectorAll(".lane").length === n, was.lanes.length);
  }));
}

// iOS opens the keyboard only for a field focused as the finger lifts
for (const engine of ENGINES) test(`on a phone, the tap on Lane gives the name's field the focus, its caret in sight, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await page.tap(ADD);
  await page.evaluate((sel) => document.querySelector(sel)!.addEventListener("pointerup", () => {
    document.documentElement.dataset.focused = String(document.activeElement!.matches(".lane.renaming .title"));
  }), LANE);
  await page.tap(LANE);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.focused), "true");
  await page.waitForFunction(() => {
    const r = document.activeElement!.getBoundingClientRect();
    return r.height >= 12 && r.left >= 0 && r.right <= innerWidth && r.top >= document.querySelector("#top")!.getBoundingClientRect().bottom && r.bottom <= innerHeight;
  });
}, { hasTouch: true, viewport: { width: 390, height: 780 } }));

/** A Pixel 7's page in Chrome, and an iPhone 13 mini's in Safari. */
const PHONES = { "a Pixel": { width: 412, height: 839 }, "an iPhone 13 mini": { width: 375, height: 629 } };
const named: Record<string, (page: Page) => Promise<unknown>> = {
  Enter: (page) => page.keyboard.press("Enter"),
  // what iOS's own ✓ above the keyboard does
  "a blur": (page) => page.evaluate(() => (document.activeElement as HTMLElement).blur()),
};
for (const engine of ENGINES) for (const [phone, viewport] of Object.entries(PHONES)) for (const [ending, end] of Object.entries(named)) {
  test(`at ${phone}'s size a tap where + was, after a lane is named and ended by ${ending}, opens + and deletes nothing, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const was = await items(page), b = (await page.locator(ADD).boundingBox())!;
    await page.tap(ADD);
    await page.tap(LANE);
    await page.keyboard.type("Lidl");
    await end(page);
    await still(page);
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForFunction(() => document.querySelector<HTMLElement>(".add .menu")!.hidden === false || !document.querySelector(".lane.selected"));
    assert.deepEqual(await added(page, was), ["Lidl"]);
    assert.ok(await page.locator(LANE).isVisible());
  }, { hasTouch: true, viewport }));
}

for (const engine of ENGINES) test(`with a mouse, a lane named stays selected, in ${engine}`, () => open(engine, "?demo", async (page) => {
  for (const make of Object.values(ways)) {
    await make(page);
    await page.keyboard.type("Lidl");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator(".lane.selected").textContent(), "Lidl");
    // + is back once nothing is selected
    await page.keyboard.press("Escape");
  }
}));
