// Which tab may save the boards, in real browsers' IndexedDB: what Node has none of.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES, press } from "./page.ts";

const open = demo();
type Idb = typeof import("../../web/sync/idb.ts");

/** `key`'s value, and how `save` of `value` under it went, in `page`, whose id is `me` once it takes the boards. */
const read = (page: Page, key: string) => page.evaluate(async (key) => ((await import("/sync/idb.js" as string)) as Idb).loadState(key), key);
const save = (page: Page, key: string, value: string) => page.evaluate(async ([key, value]) => ((await import("/sync/idb.js" as string)) as Idb).saveState(key!, value).then(() => "saved", (e: Error) => e.message), [key, value]);
const take = (page: Page, me: string) => page.evaluate(async (me) => ((await import("/sync/idb.js" as string)) as Idb).takeBoards(me), me);
const REFUSED = "another tab has the boards";

for (const engine of ENGINES) test(`a tab the boards were taken from saves nothing more, until it takes them back, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const b = await a.context().newPage();
  await b.goto(a.url());
  await take(a, "a");
  for (const n of ["1", "2", "3"]) assert.equal(await save(a, "local", `a${n}`), "saved");
  await take(b, "b");
  assert.equal(await read(b, "local"), "a3");
  // each turn, and again
  for (const n of ["4", "5", "6"]) assert.equal(await save(a, "local", `a${n}`), REFUSED);
  assert.equal(await save(b, "local", "b1"), "saved");
  assert.equal(await a.evaluate(async () => ((await import("/sync/idb.js" as string)) as Idb).removeState("local").catch((e: Error) => e.message)), REFUSED);
  assert.equal(await read(b, "local"), "b1");
  await take(a, "a");
  for (const n of ["7", "8", "9"]) assert.equal(await save(a, "local", `a${n}`), "saved");
  assert.equal(await save(b, "local", "b2"), REFUSED);
  assert.equal(await read(b, "local"), "a9");
  // many at once, as every space is saved
  assert.deepEqual(await a.evaluate(async () => {
    const { saveState } = (await import("/sync/idb.js" as string)) as Idb;
    return Promise.all([1, 2, 3, 4, 5].map((n) => saveState(`space:${n}`, n).then(() => n)));
  }), [1, 2, 3, 4, 5]);
  assert.deepEqual(await a.evaluate(async () => Object.keys(await ((await import("/sync/idb.js" as string)) as Idb).loadAll()).filter((k) => k.startsWith("turn"))), []);
}));

/** The text of each card that says `written`, sorted. */
const cards = (page: Page) => page.evaluate(() => [...document.querySelectorAll(".cards > .card .front")].map((c) => c.textContent!).filter((t) => t.includes("written")).sort());
/** Once `page` has drawn them, or 2 s at most. */
async function shows(page: Page, written: string[], when = "") {
  for (let tries = 0; tries < 40 && String(await cards(page)) !== String(written); tries++) await page.waitForTimeout(50);
  assert.equal(String(await cards(page)), String(written), when);
}

// a save that reads who owns the boards first lost all 24 of these in Firefox and 17 in Chromium; headless WebKit keeps
// none of what a page writes as it goes, checked or not
for (const engine of ENGINES.filter((e) => e !== "webkit")) test(`what was typed right before a tab is closed or loaded again is there, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const site = new URL("/", a.url()).href, context = a.context();
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  let page = a;
  for (let i = 0; i < 6; i++) {
    await page.waitForSelector(".cards .card");
    await page.click('[data-act="add"]');
    await page.click('[data-act="new-card"]');
    await page.waitForSelector(".card.editing");
    await page.keyboard.type(`written ${i}`);
    if (i % 2) await page.reload();
    else {
      const next = await context.newPage();
      next.setDefaultTimeout(10_000);
      if (page === a) await page.goto("about:blank");
      else await page.close();
      page = next;
      await page.goto(site);
    }
    await shows(page, Array.from({ length: i + 1 }, (_, n) => `written ${n}`));
  }
}));
