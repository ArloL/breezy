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

// Firefox alone aborts the script that runs as a process's last tab closes. On a busy machine that hit a listener of
// `pagehide` in the midst of its save, 19 closes of 1,275 on CI (run 51853531725); here it hits typing's own save, held up
for (const at of ["transaction", "put", "add", "commit"] as const) for (const on of [false, true]) test(`what was typed is there though the save under way as the tab closes is cut short, at ${at}${on ? ", and typed on meanwhile" : ""}, in firefox`, () => open("firefox", "?demo", async (a) => {
  const site = new URL("/", a.url()).href, context = a.context();
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  await a.waitForSelector(".cards .card");
  await a.goto("about:blank");
  const page = await context.newPage(), next = await context.newPage();
  for (const p of [page, next]) p.setDefaultTimeout(10_000);
  await page.goto(site);
  await newCard(page, "writte");
  // the save held up is that of the last letter, or that of those before it, 300 ms after the first
  if (!on) await page.waitForTimeout(700);
  await page.evaluate((at) => {
    const has = (at === "transaction" ? IDBDatabase : at === "commit" ? IDBTransaction : IDBObjectStore).prototype as unknown as { [at: string]: (...args: unknown[]) => unknown };
    const was = has[at]!;
    has[at] = function (...args) {
      has[at] = was;
      for (const t = performance.now(); performance.now() - t < 5000;);
      return was.apply(this, args);
    };
  }, at);
  if (on) await a.waitForTimeout(400);
  const typed = page.keyboard.type("n").catch(() => {});
  await a.waitForTimeout(300);
  await page.close();
  await typed;
  await next.goto(site);
  await shows(next, ["written"]);
}));

/** The person goes to `page`'s window: headless pages are all in front and in focus, and none hears of it. */
const goTo = (page: Page) => page.evaluate(() => void dispatchEvent(new Event("focus")));
const boardIn = (page: Page) => page.waitForFunction(() => document.body.dataset.screen === "board" && document.getElementById("sheet")!.hidden && document.querySelector(".card"));
const newCard = async (page: Page, text: string) => {
  // the + is there once no card is selected
  await page.keyboard.press("Escape");
  await page.click('[data-act="add"]');
  await page.click('[data-act="new-card"]');
  await page.waitForSelector(".card.editing");
  await page.keyboard.type(text);
};
const writeCard = async (page: Page, text: string) => {
  await newCard(page, text);
  await page.keyboard.press("Escape");
};
/** Whether `page` has the boards: its flight says so last. */
const has = (page: Page) => page.evaluate(() => (window as unknown as { breezyFlight: { recording(): { entries: [number, string, string][] } } }).breezyFlight.recording().entries.map((e) => e[2]).filter((w) => /^boards (given|lost|back|not taken)$/.test(w)).at(-1) ?? "none");
const owns = async (page: Page) => {
  for (let tries = 0; tries < 60 && await has(page) !== "boards back"; tries++) await page.waitForTimeout(50);
  assert.equal(await has(page), "boards back");
};

/** Two tabs on the sample board, the second opened last, and so with the boards; what either threw. */
async function two(a: Page) {
  const site = new URL("/", a.url()).href, b = await a.context().newPage(), thrown: string[] = [];
  for (const page of [a, b]) {
    page.on("pageerror", (e) => thrown.push(e.message));
    page.setDefaultTimeout(10_000);
  }
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  await a.waitForSelector(".cards .card");
  await b.goto(site);
  await boardIn(b);
  for (let tries = 0; tries < 60 && await has(a) !== "boards given"; tries++) await a.waitForTimeout(50);
  assert.equal(await has(a), "boards given");
  for (const page of [a, b]) await page.evaluate(() => void ((window as unknown as { loaded: string }).loaded = "once"));
  return { b, thrown, site };
}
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

for (const engine of ENGINES) test(`undo outlives the tab the step was made in, closed or loaded again, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown, site } = await two(a);
  await writeCard(b, "written in b");
  await shows(a, ["written in b"]);
  await b.reload();
  await boardIn(b);
  await writeCard(b, "written later");
  await shows(a, ["written in b", "written later"]);
  await b.close();
  // the tab left is not even gone to
  await owns(a);
  await press(a, "Meta+z");
  await shows(a, ["written in b"]);
  await press(a, "Meta+z");
  await shows(a, []);
  await press(a, "Meta+Shift+z");
  await shows(a, ["written in b"]);
  await a.goto(site);
  await shows(a, ["written in b"]);
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`a card being written as its tab is closed is the last step in the other, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a);
  await writeCard(b, "written older");
  await newCard(b, "written last");
  await b.waitForTimeout(500);
  await b.close();
  // WebKit on a busy Linux frees a closed page's lock only as it kills the process, 4 s on; one gone to waits 2 s at most
  await goTo(a);
  await owns(a);
  await shows(a, ["written last", "written older"]);
  await press(a, "Meta+z");
  await shows(a, ["written older"]);
  assert.deepEqual(thrown, []);
}));

// Firefox aborts the script that runs as a process's last tab closes, and runs the listeners after it: `pagehide`'s was so
// ended in 180 of 450 closes on a busy CI (run 51857658895). Here an error ends it, in each browser, and Firefox aborts
// nothing: its one abort may come after the error, and end the listener that makes up for it
const unaborted = demo({ firefoxUserPrefs: { "dom.abort_script_on_child_shutdown": false } });
for (const engine of ENGINES) for (const at of ["blur", "structuredClone", "postMessage", "posted"] as const) test(`a card being written as its tab is closed is the last step in the other, once, though what the closing tab does is cut short, at ${at}, in ${engine}`, () => unaborted(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a);
  await writeCard(b, "written older");
  await newCard(b, "written last");
  await b.waitForTimeout(500);
  await b.evaluate((at) => {
    const on = (at === "blur" ? HTMLElement.prototype : at === "structuredClone" ? globalThis : BroadcastChannel.prototype) as unknown as { [name: string]: (...args: any[]) => unknown };
    const name = at === "posted" ? "postMessage" : at, was = on[name]!;
    addEventListener("pagehide", () => {
      on[name] = function (...args) {
        if (name === "postMessage" && !args[0].news) return was.apply(this, args);
        on[name] = was;
        if (at === "posted") was.apply(this, args);
        throw new Error("cut short");
      };
    }, { capture: true });
  }, at);
  await b.close();
  await goTo(a);
  await owns(a);
  await shows(a, ["written last", "written older"]);
  for (const left of [["written older"], []]) {
    await press(a, "Meta+z");
    await shows(a, left);
  }
  assert.deepEqual(thrown.filter((e) => !e.includes("cut short")), []);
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
