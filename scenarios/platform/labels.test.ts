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

/** The targets of Find's arrows and Clear, 48 px high, each name's own probed at its corners: Clear's ends 1 px inside
 * its right edge, the arrows' meet 1 px outside theirs and are `prev` and `next` px wide. */
async function targets(page: Page, larger: boolean, prev: number, next: number) {
  await page.tap('[data-act="search"]');
  await page.keyboard.type("a");
  if (larger) await page.evaluate(() => {
    document.documentElement.style.setProperty("--text", "1.5");
    document.documentElement.toggleAttribute("data-larger", true);
  });
  await still(page);
  // each target's middle from its button's
  const claimed = await page.evaluate(([prev, next]) => ([["prev", prev], ["next", next], ["clear-find", 48]] as const).map(([act, wide]) => {
    const w = document.querySelector(`#find [data-act="${act}"]`)!.getBoundingClientRect().width;
    return [act, act === "next" ? wide / 2 - w / 2 - 1 : w / 2 + (act === "prev" ? 1 : -1) - wide / 2, wide / 2 - 1] as const;
  }), [prev, next] as const);
  for (const [act, middle, half] of claimed) for (const x of [-half, 0, half]) for (const y of [-23, 0, 23]) {
    assert.equal(await at(page, `#find [data-act="${act}"]`, middle + x, y), act, `${act} at ${x}, ${y}`);
  }
  return page.$eval("#find", (e) => e.getBoundingClientRect().height);
}

/** Every px but the outermost, which engines round, across the arrows, Clear and Cancel that another button takes, or at mid-height is not the button's own:
 * above and below, a rounded corner is nobody's. */
const taken = (page: Page) => page.evaluate(() => ["prev", "next", "clear-find", "close-find"].flatMap((act) => {
  const r = document.querySelector(`#find [data-act="${act}"]`)!.getBoundingClientRect(), wrong: string[] = [];
  for (let x = r.left + 1; x <= r.right - 1; x++) for (const y of [r.top + 1, r.top + r.height / 2, r.bottom - 1]) {
    const hit = document.elementFromPoint(x, y)?.closest("button")?.dataset.act;
    if (hit !== act && (hit || y === r.top + r.height / 2)) wrong.push(`${act} +${x - r.left}, ${y - r.top}: ${hit}`);
  }
  return wrong;
}));

for (const engine of ENGINES) test(`on a phone Find's arrows and Clear take a finger over 48 px high, the bar no taller, in ${engine}`, () => open(engine, "?demo", async (page) => {
  assert.ok(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "a finger's page");
  const height = await targets(page, false, 47, 39);
  assert.ok(height <= 56, `the bar is ${height} high`);
}, PHONE));

for (const engine of ENGINES) test(`with the phone's larger text Find's targets stay clear of one another, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await targets(page, true, 48, 47);
}, PHONE));

for (const engine of ENGINES) for (const scale of [1, 1.5]) test(`no target of Find's takes a tap from another's box, text at ${scale}x, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await page.tap('[data-act="search"]');
  if (scale > 1) await page.evaluate((scale) => {
    document.documentElement.style.setProperty("--text", `${scale}`);
    document.documentElement.toggleAttribute("data-larger", true);
  }, scale);
  for (const width of [360, 375]) for (const [query, hits] of [["a", /^1\/[2-9]|^1\/\d\d/], ["venue", /^1\/1$/]] as const) {
    await page.setViewportSize({ width, height: 664 });
    await page.fill("#find input", query);
    await still(page);
    assert.match((await page.textContent("#find .count"))!, hits);
    assert.deepEqual(await taken(page), [], `${width} px wide, ${query}`);
  }
}, PHONE));
