// What the bars and a new lane say, in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { CARD, demo, ENGINES, still } from "./page.ts";

const open = demo();
const PHONE = { viewport: { width: 375, height: 664 }, hasTouch: true };
const BAR = '[data-act="turn"]', KEYS = '[data-act="key-turn"]', TITLE = ".lane.renaming .title";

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

/** The new lane's name as the page has it, and the hint drawn in its place. */
const title = (page: Page) => page.$eval(TITLE, (e) => ({ text: e.textContent, hint: getComputedStyle(e, "::after").content, w: e.getBoundingClientRect().width }));

for (const engine of ENGINES) test(`a new lane's empty name shows a hint that is no part of it, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await page.tap(".add > button");
  await page.tap('[data-act="new-lane"]');
  await page.waitForFunction((t) => document.activeElement?.matches(t), TITLE);
  const lane = await page.$eval(TITLE, (e) => e.closest<HTMLElement>(".lane")!.dataset.id!);
  const empty = await title(page);
  assert.deepEqual([empty.text, empty.hint], ["", '"Lane"']);
  assert.ok(empty.w > 20, `the hint is ${empty.w} px wide`);
  await page.keyboard.type("Xy");
  assert.deepEqual([(await title(page)).text, (await title(page)).hint], ["Xy", "none"]);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  assert.equal((await title(page)).hint, '"Lane"');
  await page.keyboard.type("Q");
  assert.equal((await title(page)).text, "Q");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await page.waitForFunction((id) => document.querySelector(`[data-id="${id}"] .title`)!.textContent === "Lane", lane);
}, PHONE));
