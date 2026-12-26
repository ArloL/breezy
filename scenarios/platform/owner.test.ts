// Which tab may save the boards, in real browsers' IndexedDB: what Node has none of.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { ENGINES, press } from "./page.ts";
import { boardIn, goTo, has, newCard, open, owns, shows, two, writeCard } from "./owner.ts";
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

/** Has the next `times` writes under `key` throw in `page`, as where the browser finds no way to store them. */
const throwing = (page: Page, key: string, times: number) => page.evaluate(([key, times]) => {
  const p = IDBObjectStore.prototype, { put } = p;
  let left = times;
  p.put = function (...args) {
    if (args[1] !== key || !left) return put.apply(this, args);
    left--;
    throw new DOMException("no way to store it", "DataError");
  };
}, [key, times] as const);

for (const taken of ["takeBoards", "stampBoards"] as const) for (const engine of ENGINES) test(`a save whose writes throw says why, throws nothing in the page, and the next lands, after ${taken}, in ${engine}`, () => open(engine, "?demo", async (a) => {
  await a.evaluate(async (taken) => ((await import("/sync/idb.js" as string)) as Idb)[taken]("a", async () => true), taken);
  // at either turn
  for (const n of ["1", "2"]) {
    assert.equal(await save(a, "local", `a${n}`), "saved");
    await throwing(a, "local", 2);
    assert.equal(await save(a, "local", "lost"), "no way to store it");
    assert.equal(await read(a, "local"), `a${n}`);
    for (const m of ["3", "4", "5"]) assert.equal(await save(a, "local", `a${n}${m}`), "saved");
    assert.equal(await read(a, "local"), `a${n}5`);
  }
  // still checked
  const b = await a.context().newPage();
  await b.goto(a.url());
  await take(b, "b");
  assert.equal(await save(a, "local", "a6"), REFUSED);
}));

for (const engine of ENGINES) test(`boards taken or stamped with a write that throws leave nothing half done, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const b = await a.context().newPage();
  await b.goto(a.url());
  await take(a, "a");
  await throwing(b, "owner", 1);
  assert.equal(await take(b, "b"), "no way to store it");
  await throwing(b, "owner", 2);
  await b.evaluate(async () => ((await import("/sync/idb.js" as string)) as Idb).stampBoards("b", async () => true));
  assert.equal(await read(a, "owner"), "a");
  for (const n of [0, 1]) assert.equal(await read(a, `turn:a:${n}`), undefined);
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

const unloaded = (page: Page) => page.evaluate(() => (window as unknown as { loaded: string }).loaded);

for (const engine of ENGINES) test(`the tab gone to has the boards at once, the other shows what is written, and either undoes it, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a), written: string[] = [];
  let here = b, there = a;
  for (let i = 0; i < 20; i++) {
    [here, there] = [there, here];
    // pressed at once, before the boards can have come
    await goTo(here);
    const text = `written ${String(i).padStart(2, "0")}`;
    await newCard(here, text);
    // its edit left open every other time, and still seen
    if (i % 2) await here.keyboard.press("Escape");
    written.push(text);
    await shows(there, written, `round ${i}, there`);
    await shows(here, written, `round ${i}, here`);
  }
  // the last two steps, one made in each tab
  [here, there] = [there, here];
  await goTo(here);
  await press(here, "Meta+z", "Meta+z");
  for (const page of [here, there]) await shows(page, written.slice(0, -2), "undone");
  await goTo(there);
  await press(there, "Meta+Shift+z", "Meta+Shift+z");
  for (const page of [here, there]) await shows(page, written, "redone");
  for (const page of [a, b]) assert.equal(await unloaded(page), "once");
  // saved, too
  await here.reload();
  await shows(here, written, "loaded again");
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`the tab left keeps its place and selection, and what was typed in its sheet, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a);
  await goTo(a);
  await owns(a);
  await a.mouse.move(700, 400);
  await a.mouse.wheel(120, 90);
  await a.waitForTimeout(400);
  const cam = () => a.evaluate(() => document.querySelector<HTMLElement>(".world")!.style.transform);
  await press(a, "Meta+a");
  const at = await cam();
  await a.waitForFunction(() => document.querySelectorAll(".card.selected").length > 1);
  const chosen = await a.locator(".card.selected").count();
  await a.locator(".boards-list li[data-board]").first().hover();
  await a.locator(".boards-list li[data-board] .edit").first().click();
  await a.locator('[data-act="rename-board"]').click();
  await a.locator("#sheet input").fill("Renamed");
  await goTo(b);
  await owns(b);
  await writeCard(b, "written by b");
  await shows(a, ["written by b"]);
  assert.equal(await cam(), at);
  assert.equal(await a.locator(".card.selected").count(), chosen);
  assert.equal(await a.locator("#sheet input").inputValue(), "Renamed");
  // the press on the sheet's button is what goes to the tab
  await a.locator('[data-sheet="ok"]').click();
  for (const page of [a, b]) await page.locator(".boards-list .open", { hasText: "Renamed" }).waitFor();
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`Your Name changed in the tab with the boards is so in the other before that has them, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a), field = "#sheet:not([hidden]) input";
  // pressed and let go in one task, so that the name is asked for before the boards, which a press takes, can have come
  const askName = (page: Page) => page.evaluate(() => {
    const button = document.querySelector<HTMLElement>('[data-act="your-name"]')!;
    button.closest<HTMLElement>(".menu")!.hidden = false;
    const { x, y } = button.getBoundingClientRect();
    for (const type of ["pointerdown", "pointerup"]) button.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: x + 5, clientY: y + 5 }));
    button.closest<HTMLElement>(".menu")!.hidden = true;
  });
  await askName(b);
  await b.locator(field).fill("Ada");
  await b.keyboard.press("Enter");
  await b.waitForFunction(() => document.getElementById("sheet")!.hidden);
  await b.waitForTimeout(300);
  await askName(a);
  assert.equal(await a.locator(field).inputValue(), "Ada");
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`tabs on different boards each keep theirs, the list follows, and a board deleted in one shows no more in the other, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a);
  await b.locator(".boards-group .new", { hasText: "New Board" }).first().click();
  await b.locator("#sheet input").fill("Second");
  await b.keyboard.press("Enter");
  await b.waitForFunction(() => document.title.startsWith("Second"));
  await a.locator(".boards-list .open", { hasText: "Second" }).waitFor();
  assert.match(await a.title(), /^Sample/);
  await writeCard(b, "written second");
  await goTo(a);
  await writeCard(a, "written first");
  await shows(b, ["written second"]);
  await shows(a, ["written first"]);
  await a.locator(".boards-list .open", { hasText: "Second" }).click();
  await shows(a, ["written second"]);
  await a.locator(".boards-list li[data-board]", { hasText: "Second" }).hover();
  await a.locator(".boards-list li[data-board]", { hasText: "Second" }).locator(".edit").click();
  await a.locator('[data-act="delete-board"]').click();
  await a.locator('[data-sheet="danger"]').click();
  await a.waitForFunction(() => document.title.startsWith("Sample"));
  await b.waitForFunction(() => document.body.dataset.screen === "boards" && document.title === "Breezy");
  assert.equal(await b.locator(".boards-list .open", { hasText: "Second" }).count(), 0);
  assert.deepEqual(thrown, []);
}));

/** `page` goes out of sight, as another tab is chosen in its window, or comes back into it, not gone to: a headless page is
 * always in sight and in focus. */
const sight = (page: Page, seen: boolean) => page.evaluate((seen) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => !seen });
  document.hasFocus = () => false;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (seen ? "visible" : "hidden") });
  document.dispatchEvent(new Event("visibilitychange"));
}, seen);
/** How often `page` had the boards given to it or gave them. */
const changes = (page: Page) => page.evaluate(() => (window as unknown as { breezyFlight: { recording(): { entries: [number, string, string][] } } }).breezyFlight.recording().entries.filter((e) => /^boards (given|lost|back)$/.test(e[2])).length);

for (const engine of ENGINES) test(`a tab in sight takes the boards from one that goes out of sight, not clicked, and they stay there, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown, site } = await two(a), c = await a.context().newPage();
  c.setDefaultTimeout(10_000);
  c.on("pageerror", (e) => thrown.push(e.message));
  await c.goto(site);
  await boardIn(c);
  for (let tries = 0; tries < 60 && await has(b) !== "boards given"; tries++) await b.waitForTimeout(50);
  await goTo(b);
  await owns(b);
  // c follows out of sight all along, and a does in sight
  await sight(c, false);
  await newCard(b, "written as b went");
  const quiet = await changes(c);
  await sight(b, false);
  await owns(a);
  for (const page of [a, b, c]) await shows(page, ["written as b went"]);
  const had = await Promise.all([a, b, c].map(changes));
  await a.waitForTimeout(3000);
  assert.deepEqual(await Promise.all([a, b, c].map(changes)), had, "to and fro");
  assert.equal(had[2], quiet, "a hidden tab asked");
  // what was being written is one step
  await press(a, "Meta+z");
  for (const page of [a, b]) await shows(page, []);
  // all out of sight: they stay; then the one shown has them
  await sight(a, false);
  await a.waitForTimeout(2500);
  assert.deepEqual([await has(a), await has(b)], ["boards back", "boards given"]);
  await sight(c, true);
  await owns(c);
  // shown again beside it, not gone to, a tab leaves them there
  await sight(b, true);
  await b.waitForTimeout(2500);
  assert.deepEqual([await has(b), await has(c)], ["boards given", "boards back"]);
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`Undo is on in the other tab while a board's first change is typed, and takes it back at the first click, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a), undo = a.locator('[data-act="undo"]');
  assert.equal(await undo.isEnabled(), false);
  await newCard(b, "written");
  await shows(a, ["written"]);
  await a.waitForTimeout(400);
  assert.equal(await undo.isEnabled(), true);
  await undo.click();
  for (const page of [a, b]) await shows(page, []);
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`what a partner has in hand shows in a tab without the boards as it is told, through a change of tabs, and goes once no tab tells of it, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a);
  const tell = (text: string) => b.evaluate((text) => {
    const { board } = history.state as { board: string }, person = { device: "AAAAAAAAAAAAAAAAAAAAAA", name: "Mara", colour: "#8e4ec6" };
    const had = { items: { zzzz: { kind: "card", pos: [600, 0], w: 240, text } }, taken: { zzzz: person } };
    new BroadcastChannel("breezy-boards").postMessage({ live: { [board]: had }, writing: null });
  }, text);
  await tell("written by m");
  await shows(a, ["written by m"]);
  await tell("written by Mara");
  await shows(a, ["written by Mara"]);
  assert.equal(await a.locator(".card.taken").count(), 1);
  // each second again, as the tab with the boards does
  await a.waitForTimeout(3000);
  await tell("written by Mara");
  await a.waitForTimeout(3000);
  await shows(a, ["written by Mara"]);
  await goTo(a);
  await owns(a);
  await shows(a, ["written by Mara"]);
  // what a tab was only told it does not tell on, over something later
  await tell("written by Mara later");
  await b.waitForTimeout(1500);
  await shows(b, ["written by Mara later"]);
  await b.waitForTimeout(4500);
  for (const page of [a, b]) await shows(page, []);
  assert.equal(await a.locator(".card.taken").count(), 0);
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`a tab that stood still as another took the boards writes nothing over them, and says what it could not save, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b } = await two(a);
  await goTo(a);
  await owns(a);
  await newCard(a, "written kept");
  await a.waitForTimeout(700);
  await shows(b, ["written kept"]);
  // no write is made before its task ends
  const still = a.evaluate(() => {
    document.execCommand("insertText", false, " unsaved");
    for (const until = performance.now() + 4000; performance.now() < until;);
  });
  await b.waitForTimeout(100);
  // pressed long before it has the boards
  await goTo(b);
  await newCard(b, "written by b");
  await still;
  await a.getByText("“written kept unsaved”").waitFor();
  await a.getByRole("button", { name: "OK" }).click();
  for (const page of [a, b]) await shows(page, ["written by b", "written kept"]);
  await a.reload();
  await shows(a, ["written by b", "written kept"]);
}));

for (const engine of ENGINES) test(`what is typed in a tab whose boards are on their way to another is kept, though nothing more is done there, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown, site } = await two(a);
  await a.evaluate(() => {
    const locks = navigator.locks, request = locks.request.bind(locks) as (...args: unknown[]) => Promise<unknown>;
    locks.request = (async (...args: unknown[]) => {
      if ((args[1] as LockOptions).steal) await new Promise((r) => setTimeout(r, 1500));
      return request(...args);
    }) as typeof locks.request;
  });
  await goTo(a);
  for (let tries = 0; tries < 60 && await has(b) !== "boards given"; tries++) await b.waitForTimeout(20);
  await newCard(b, "written on");
  assert.equal(await has(b), "boards given", "typed before the other had them");
  await owns(b);
  await shows(a, ["written on"]);
  await b.close();
  await a.goto(site);
  await shows(a, ["written on"]);
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`a tab that can't take the boards says so and leaves them to the tab before, until it is asked again, in ${engine}`, () => open(engine, "?demo", async (b) => {
  const { b: a } = await two(b);
  await writeCard(a, "written first");
  await breakTakes(b);
  await goTo(b);
  await b.getByText("Boards can’t be opened").waitFor();
  await owns(a);
  await mend(b);
  // a second try, had there been one
  await a.waitForTimeout(1500);
  await writeCard(a, "written later");
  await shows(a, ["written first", "written later"]);
  await b.getByRole("button", { name: "Try Again" }).click();
  await owns(b);
  await boardIn(b);
  await shows(b, ["written first", "written later"]);
  assert.equal(await a.evaluate(() => document.getElementById("sheet")!.hidden), true, "all was saved");
}));

for (const engine of ENGINES) test(`a tab that stood still as it got the boards, and was stolen from, leaves them to the tab that stole, in ${engine}`, () => open(engine, "?demo", async (b) => {
  const { b: a } = await two(b);
  await b.evaluate(() => {
    const locks = navigator.locks, request = locks.request.bind(locks) as (name: string, options: LockOptions, then: (lock: Lock | null) => unknown) => Promise<unknown>;
    let stood = false;
    locks.request = ((name: string, options: LockOptions, then: (lock: Lock | null) => unknown) => request(name, options, (lock) => {
      if (lock && !stood) for (const until = performance.now() + 4000; performance.now() < until;) stood = true;
      return then(lock);
    })) as typeof locks.request;
  });
  await goTo(b);
  for (let tries = 0; tries < 60 && await has(a) !== "boards given"; tries++) await a.waitForTimeout(20);
  await goTo(a);
  await writeCard(a, "written first");
  await owns(a);
  // b awake again, and told
  await b.waitForTimeout(3000);
  assert.notEqual(await has(b), "boards back");
  await writeCard(a, "written later");
  await shows(b, ["written first", "written later"]);
  await goTo(b);
  await owns(b);
  await shows(b, ["written first", "written later"]);
  assert.equal(await a.evaluate(() => document.getElementById("sheet")!.hidden), true, "all was saved");
}));
