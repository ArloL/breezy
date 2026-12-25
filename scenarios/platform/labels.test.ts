// What the bars say, in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { CARD, demo, ENGINES, still } from "./page.ts";

const open = demo();
const PHONE = { viewport: { width: 375, height: 664 }, hasTouch: true };
const BAR = '[data-act="turn"]', KEYS = '[data-act="key-turn"]';

const name = (page: Page) => page.getAttribute(BAR, "aria-label");

for (const engine of ENGINES) test(`the buttons that turn a card name the side it would turn to, in ${engine}`, () => open(engine, "?demo=select", async (page) => {
  assert.equal(await name(page), "Notes");
  await page.tap(BAR);
  await page.waitForSelector(`.card.turned[data-id="${CARD}"]`);
  assert.equal(await name(page), "Front");
  await page.tap(BAR);
  await page.waitForSelector(".cards > .card.turned", { state: "detached" });
  assert.equal(await name(page), "Notes");
  await page.goto(new URL("?demo=edit", page.url()).href);
  await page.waitForSelector(".card.editing");
  await still(page);
  assert.equal(await page.textContent(KEYS), "Notes");
  await page.tap(KEYS);
  await page.waitForSelector(".card.turned.editing");
  assert.equal(await page.textContent(KEYS), "Front");
  await page.tap(KEYS);
  await page.waitForSelector(".cards > .card.turned", { state: "detached" });
  assert.equal(await page.textContent(KEYS), "Notes");
}, PHONE));

for (const engine of ENGINES) for (const colorScheme of ["light", "dark"] as const) test(`${colorScheme}: the selection bar's Delete is red as Delete Board is, in ${engine}`, () => open(engine, "?demo=select", async (page) => {
  const colour = (selector: string) => page.$eval(selector, (e) => getComputedStyle(e).color);
  assert.equal(await colour('.selection [data-act="delete"]'), await colour('[data-act="delete-board"]'));
  assert.notEqual(await colour('.selection [data-act="delete"]'), await colour('[data-act="duplicate"]'));
}, { ...PHONE, colorScheme }));
