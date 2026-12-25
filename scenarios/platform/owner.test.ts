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
const take = (page: Page, me: string, has = true) => page.evaluate(async ([me, has]) => ((await import("/sync/idb.js" as string)) as Idb).takeBoards(me, async () => has).then(() => "taken", (e: Error) => e.message), [me, has] as const);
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

/** Has writes of who owns the boards fail in `page` while `broken`, which is true at first. */
const breakTakes = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { broken: boolean }, { put } = IDBObjectStore.prototype;
  w.broken = true;
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args);
    if (w.broken && args[1] === "owner") this.transaction.abort();
    return request;
  };
});
const mend = (page: Page) => page.evaluate(() => void ((window as unknown as { broken: boolean }).broken = false));

for (const engine of ENGINES) test(`a take that fails, or without the lock, leaves the boards to the tab that has them, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const b = await a.context().newPage();
  await b.goto(a.url());
  await take(a, "a");
  await take(b, "b");
  assert.equal(await take(a, "a", false), REFUSED);
  await breakTakes(a);
  assert.notEqual(await take(a, "a"), "taken");
  await mend(a);
  // a second try, had there been one
  await a.waitForTimeout(1200);
  assert.equal(await read(b, "owner"), "b");
  for (const n of ["1", "2", "3"]) assert.equal(await save(b, "local", `b${n}`), "saved");
  assert.equal(await save(a, "local", "a1"), REFUSED);
  assert.equal(await take(a, "a"), "taken");
  assert.equal(await save(a, "local", "a2"), "saved");
}));

for (const engine of ENGINES) test(`a tab that lost the boards saves nothing however much later, by a wrong clock too, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const b = await a.context().newPage(), c = await a.context().newPage();
  for (const page of [b, c]) await page.goto(a.url());
  await take(a, "a");
  assert.equal(await save(a, "local", "a1"), "saved");
  await b.evaluate(() => {
    const { now } = Date;
    Date.now = () => now() - 400 * 86_400_000;
  });
  await take(b, "b");
  await take(c, "c");
  assert.equal(await save(c, "local", "c1"), "saved");
  for (const n of ["2", "3"]) assert.equal(await save(a, "local", `a${n}`), REFUSED);
  assert.equal(await read(c, "local"), "c1");
}));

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

const useHere = async (page: Page) => {
  await page.bringToFront();
  await page.getByRole("button", { name: "Use Here" }).click();
  await page.waitForFunction(() => document.body.dataset.screen === "board" && document.getElementById("sheet")!.hidden && document.querySelector(".card"));
};
for (const engine of ENGINES) test(`the boards go to and fro between two tabs with no reload, what was written in either there once, and undone from either, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const site = new URL("/", a.url()).href, b = await a.context().newPage(), thrown: string[] = [];
  b.on("pageerror", (e) => thrown.push(e.message));
  b.setDefaultTimeout(10_000);
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  await a.waitForSelector(".cards .card");
  await b.goto(site);
  for (const page of [a, b]) await page.evaluate(() => void ((window as unknown as { loaded: string }).loaded = "once"));
  const written: string[] = [];
  let here = a, there = b;
  for (let i = 0; i < 20; i++) {
    [here, there] = [there, here];
    await useHere(here);
    await shows(here, written, `round ${i}`);
    // a waiting tab shows no board, and its keys do nothing
    assert.equal(await there.evaluate(() => document.body.dataset.screen), "opening");
    await here.click('[data-act="add"]');
    await here.click('[data-act="new-card"]');
    await here.waitForSelector(".card.editing");
    const text = `written ${String(i).padStart(2, "0")}`;
    await here.keyboard.type(text);
    // its edit left open every other time
    if (i % 2) await here.keyboard.press("Escape");
    written.push(text);
    await there.getByRole("button", { name: "Use Here" }).waitFor();
    assert.equal(await there.locator("#sheet .sheet-message").textContent(), "", "all was saved");
  }
  [here, there] = [there, here];
  await useHere(here);
  await shows(here, written);
  // the last two steps, one made in each tab
  await press(here, "Meta+z", "Meta+z");
  await shows(here, written.slice(0, -2));
  await useHere(there);
  await shows(there, written.slice(0, -2));
  await press(there, "Meta+Shift+z", "Meta+Shift+z");
  await shows(there, written);
  for (const page of [a, b]) assert.equal(await page.evaluate(() => (window as unknown as { loaded: string }).loaded), "once");
  // the tab that waits has them now
  await there.reload();
  await useHere(there);
  await shows(there, written);
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`a tab that stood still as another took the boards writes nothing over them, and says what it could not save, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const site = new URL("/", a.url()).href, b = await a.context().newPage();
  b.setDefaultTimeout(10_000);
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  await a.waitForSelector(".cards .card");
  await b.goto(site);
  await b.getByRole("button", { name: "Use Here" }).waitFor();
  await a.bringToFront();
  await a.click('[data-act="add"]');
  await a.click('[data-act="new-card"]');
  await a.waitForSelector(".card.editing");
  await a.keyboard.type("written kept");
  await a.waitForTimeout(700);
  // no write is made before its task ends
  const still = a.evaluate(() => {
    document.execCommand("insertText", false, " unsaved");
    for (const until = performance.now() + 4000; performance.now() < until;);
  });
  await b.waitForTimeout(100);
  await useHere(b);
  await shows(b, ["written kept"]);
  await b.click('[data-act="add"]');
  await b.click('[data-act="new-card"]');
  await b.waitForSelector(".card.editing");
  await b.keyboard.type("written by b");
  await still;
  await a.getByText("“written kept unsaved”").waitFor();
  await useHere(a);
  await shows(a, ["written by b", "written kept"]);
}));

const writeCard = async (page: Page, text: string) => {
  await page.click('[data-act="add"]');
  await page.click('[data-act="new-card"]');
  await page.waitForSelector(".card.editing");
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
  // the + is back once no card is selected
  await page.mouse.click(1100, 700);
};
const boardIn = (page: Page) => page.waitForFunction(() => document.body.dataset.screen === "board" && document.getElementById("sheet")!.hidden && document.querySelector(".card"));

for (const engine of ENGINES) test(`a tab that can't take the boards says so and leaves them to the tab before, until it is asked again, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const site = new URL("/", a.url()).href, b = await a.context().newPage();
  b.setDefaultTimeout(10_000);
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  await a.waitForSelector(".cards .card");
  await writeCard(a, "written first");
  await b.goto(site);
  await b.getByRole("button", { name: "Use Here" }).waitFor();
  await breakTakes(b);
  await b.bringToFront();
  await b.getByRole("button", { name: "Use Here" }).click();
  await b.getByText("Boards can’t be opened").waitFor();
  assert.equal(await b.evaluate(() => document.body.dataset.screen), "opening");
  await a.bringToFront();
  await boardIn(a);
  await mend(b);
  // a second try, had there been one
  await a.waitForTimeout(1500);
  await writeCard(a, "written later");
  await shows(a, ["written first", "written later"]);
  await b.bringToFront();
  await b.getByRole("button", { name: "Try Again" }).click();
  await boardIn(b);
  await shows(b, ["written first", "written later"]);
  assert.equal(await a.locator("#sheet .sheet-message").textContent(), "", "all was saved");
}));

for (const engine of ENGINES) test(`a tab that stood still as it got the boards, and was stolen from, leaves them to the tab that stole, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const site = new URL("/", a.url()).href, b = await a.context().newPage();
  b.setDefaultTimeout(10_000);
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  await a.waitForSelector(".cards .card");
  await b.goto(site);
  await b.getByRole("button", { name: "Use Here" }).waitFor();
  await b.evaluate(() => {
    const locks = navigator.locks, request = locks.request.bind(locks) as (name: string, options: LockOptions, then: (lock: Lock | null) => unknown) => Promise<unknown>;
    let stood = false;
    locks.request = ((name: string, options: LockOptions, then: (lock: Lock | null) => unknown) => request(name, options, (lock) => {
      if (lock && !stood) for (const until = performance.now() + 4000; performance.now() < until;) stood = true;
      return then(lock);
    })) as typeof locks.request;
  });
  await b.bringToFront();
  await b.getByRole("button", { name: "Use Here" }).click({ noWaitAfter: true });
  await a.getByRole("button", { name: "Use Here" }).waitFor();
  await useHere(a);
  await writeCard(a, "written first");
  // b awake again, and told
  await b.waitForTimeout(3000);
  await b.getByRole("button", { name: "Use Here" }).waitFor();
  await a.bringToFront();
  await writeCard(a, "written later");
  await useHere(b);
  await shows(b, ["written first", "written later"]);
  assert.equal(await a.locator("#sheet .sheet-message").textContent(), "", "all was saved");
}));
