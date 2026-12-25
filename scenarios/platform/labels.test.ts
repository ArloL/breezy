// What the bars and a new lane say, and how much of Find's bar a finger can hit, in headless Chromium, Firefox and WebKit.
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

/** What a tap `dx`, `dy` from the middle of `selector`'s box lands on. */
const at = (page: Page, selector: string, dx: number, dy: number) => page.$eval(selector, (e, [dx, dy]) => {
  const r = e.getBoundingClientRect();
  return document.elementFromPoint(r.x + r.width / 2 + dx!, r.y + r.height / 2 + dy!)?.closest<HTMLElement>("button")?.dataset.act ?? null;
}, [dx, dy]);

/** How far the 48 px around Find's arrows and Clear reach: each name's own target, probed at its corners. */
async function targets(page: Page, larger: boolean) {
  await page.tap('[data-act="search"]');
  await page.keyboard.type("a");
  if (larger) await page.evaluate(() => {
    document.documentElement.style.setProperty("--text", "1.5");
    document.documentElement.toggleAttribute("data-larger", true);
  });
  await still(page);
  // each target's middle from its button's: the arrows' reach outwards, Clear's leftwards
  const middles = await page.evaluate(() => ["prev", "next", "clear-find"].map((act) => {
    const b = document.querySelector(`#find [data-act="${act}"]`)!, w = b.getBoundingClientRect().width;
    return [act, act === "prev" ? w / 2 + 1 - 24 : act === "next" ? 24 - w / 2 - 1 : w / 2 - 1 - 24] as const;
  }));
  for (const [act, middle] of middles) for (const x of [-23, 0, 23]) for (const y of [-23, 0, 23]) {
    assert.equal(await at(page, `#find [data-act="${act}"]`, middle + x, y), act, `${act} at ${x}, ${y}`);
  }
  return page.$eval("#find", (e) => e.getBoundingClientRect().height);
}

for (const engine of ENGINES) test(`on a phone Find's arrows and Clear take a finger over 48 px, the bar no taller, in ${engine}`, () => open(engine, "?demo", async (page) => {
  assert.ok(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "a finger's page");
  const height = await targets(page, false);
  assert.ok(height <= 56, `the bar is ${height} high`);
}, PHONE));

for (const engine of ENGINES) test(`with the phone's larger text Find's targets stay clear of one another, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await targets(page, true);
}, PHONE));
