// The app opened again, on the board it had open and where that was left, in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES } from "./page.ts";

const open = demo();
const CARD = "Plan the offsite";

/** What a person sees: the board or the list, and on the board where the sample's first card lies, and how large. */
const seen = (page: Page) => page.evaluate((text) => {
  const screen = document.body.dataset.screen!, card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text));
  if (screen !== "board" || !card) return { screen };
  const r = card.getBoundingClientRect();
  return { screen, x: r.x, y: r.y, w: r.width };
}, CARD);
type Seen = { screen: string; x?: number; y?: number; w?: number };

/** `seen` once two looks 150 ms apart agree. */
async function rested(page: Page): Promise<Seen> {
  for (let was = ""; ; await page.waitForTimeout(150)) {
    const now = await seen(page);
    if (JSON.stringify(now) === was) return now;
    was = JSON.stringify(now);
  }
}

function alike(now: Seen, was: Seen, what: string, by = { x: 0, y: 0 }) {
  const near = (a?: number, b?: number, d = 0) => Math.abs(a! - b! - d) < 1.5;
  assert.ok(now.screen === was.screen && near(now.x, was.x, by.x) && near(now.y, was.y, by.y) && near(now.w, was.w), `${what}: ${JSON.stringify(now)}, left as ${JSON.stringify(was)}`);
}

/** Once the boards are read, the list drawn first, whichever is shown, and a frame has come: a board's cards are drawn in
 * its first, which WebKit on CI may be long in giving. */
const loaded = (page: Page) => page.waitForFunction(() => document.querySelector(".boards-list .new") && new Promise((r) => requestAnimationFrame(() => r(true))));
const toList = (page: Page) => page.click('[data-act="boards"]');
const pick = async (page: Page, title: string) => {
  await page.locator(".boards-list .open", { hasText: title }).click();
  await page.waitForFunction(() => document.body.dataset.screen === "board" && new Promise((r) => requestAnimationFrame(() => r(true))));
};
const reload = async (page: Page) => {
  await page.reload();
  await loaded(page);
};

/** The app opened again, by a new tab, once what it keeps under a key was changed; `change` gives both by the open board's id. */
async function kept(page: Page, change: (id: string) => [string, unknown]) {
  const again = page.url();
  // a page of the site that the app does not run in
  await page.goto(new URL("/place.js", origin).href);
  const db = (f: string) => page.evaluate(`new Promise((done, no) => {
    const r = indexedDB.open("breezy");
    r.onerror = () => no(r.error);
    r.onsuccess = () => { const s = r.result.transaction("state", "readwrite").objectStore("state"), q = ${f}; q.onsuccess = () => { r.result.close(); done(q.result); }; };
  })`);
  const [key, value] = change((await db(`s.get("open")`) as { open: string }).open);
  await db(`s.put(${JSON.stringify(value)}, ${JSON.stringify(key)})`);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(again);
  await loaded(page);
}

/** Moves the board by a wheel, zooms out by a ⌃-wheel, and returns what then shows. */
async function move(page: Page, x: number, y: number) {
  const from = await rested(page);
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(x, y);
  await page.waitForFunction(([text, x]) => {
    const card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text as string))!;
    return Math.abs(card.getBoundingClientRect().x - (x as number)) > 20;
  }, [CARD, from.x!]);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 20);
  await page.keyboard.up("Control");
  await page.waitForFunction(([text, w]) => {
    const card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text as string))!;
    return card.getBoundingClientRect().width < (w as number) - 1;
  }, [CARD, from.w!]);
  return rested(page);
}

/** The site itself, its sample board opened for the first time. */
async function start(page: Page, pan: string) {
  await page.goto("about:blank");
  await page.goto(new URL(`/?pan=${pan}`, site(page)).href);
  await loaded(page);
  assert.equal((await seen(page)).screen, "boards", "a first launch shows the list");
  await pick(page, "Sample");
  return rested(page);
}
let origin = "";
const site = (page: Page) => (page.url().startsWith("http") ? (origin = new URL("/", page.url()).href) : origin);
const at = (run: (page: Page, pan: string) => Promise<void>) => (engine: (typeof ENGINES)[number], pan: string) =>
  open(engine, "?demo", async (page) => {
    site(page);
    await run(page, pan);
  });
const each = (name: string, run: (page: Page, pan: string) => Promise<void>) => {
  for (const engine of ENGINES) for (const pan of ["camera", "native"]) test(`${name}, panning by ${pan}, in ${engine}`, () => at(run)(engine, pan));
};

each("a board opens where it was left, after the list and after a reload, and the list if that was open", async (page, pan) => {
  const first = await start(page, pan);
  assert.ok(Math.abs(first.w! - 180) < 1, `a first opening is at 75 %, its card ${first.w} wide`);
  const left = await move(page, 130, 90);
  await toList(page);
  await pick(page, "Sample");
  alike(await rested(page), left, "after the list");
  await reload(page);
  alike(await rested(page), left, "after a reload");
  // unmoved, it stays there however often
  for (let i = 0; i < 3; i++) await reload(page);
  alike(await rested(page), left, "after four reloads");
  await toList(page);
  await reload(page);
  assert.equal((await rested(page)).screen, "boards", "the list was open");
  await pick(page, "Sample");
  alike(await rested(page), left, "from the list after a reload");
});

each("in a window of another size, what was in the middle is in the middle", async (page, pan) => {
  await start(page, pan);
  const left = await move(page, 130, 90);
  await toList(page);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForFunction(() => innerWidth === 900);
  await pick(page, "Sample");
  alike(await rested(page), left, "in a smaller window", { x: -150, y: -50 });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForFunction(() => innerWidth === 1200);
});

each("a board with nothing where it was left opens as at first", async (page, pan) => {
  const first = await start(page, pan);
  // left where its cards have since moved away
  await kept(page, (id) => [`place:${id}`, { x: 50000, y: 50000, zoom: 1 }]);
  alike(await rested(page), first, "nothing in sight");
});

each("a board whose cards all turn out to have moved away opens as at first", async (page, pan) => {
  const first = await start(page, pan);
  await move(page, 130, 90);
  await toList(page);
  // the first sync after opening brings the others' changes
  await page.evaluate(async () => {
    const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
    SyncEngine.prototype.sync = async function () {
      SyncEngine.prototype.sync = async () => {};
      await new Promise((r) => setTimeout(r, 300));
      const { store } = this, change = store.onChange, b = store.board(store.boards()[0]!.id);
      store.onChange = (boards) => change(boards, true);
      store.apply(Object.fromEntries([...b.cards, ...b.lanes].map((i) => [i.id, { fields: { pos: [i.x + (i.x >= 720 ? 24000 : -24000), i.y] } }])) as never);
      store.onChange = change;
    };
  });
  await pick(page, "Sample");
  const card = () => page.evaluate(() => [...document.querySelectorAll(".cards > .card")].some((c) => c.getBoundingClientRect().x > -innerWidth && c.getBoundingClientRect().x < innerWidth));
  assert.ok(await card(), "where it was left, before the changes come");
  await page.waitForFunction(() => ![...document.querySelectorAll(".cards > .card")].some((c) => Math.abs(c.getBoundingClientRect().x) < 5000));
  await rested(page);
  alike({ ...first, w: await page.evaluate(() => document.querySelector(".cards > .card")!.getBoundingClientRect().width) }, first, "at the zoom of a first opening");
});

// iOS shortens the Home Screen app by the keyboard, 812 pt to 596. Playwright's Firefox is no phone, and its WebKit phone takes no wheel
test("a board left with a phone's keyboard up opens at the same place without it, in chromium", () => open("chromium", "?demo", async (page) => {
  site(page);
  await start(page, "camera");
  await page.setViewportSize({ width: 402, height: 596 });
  await page.waitForFunction(() => innerHeight === 596);
  const left = await move(page, 60, 40);
  await toList(page);
  await page.setViewportSize({ width: 402, height: 812 });
  await page.waitForFunction(() => innerHeight === 812);
  await pick(page, "Sample");
  alike(await rested(page), left, "opened again");
}, { viewport: { width: 402, height: 812 }, hasTouch: true, isMobile: true }));

for (const engine of ENGINES) test(`an invite's link shows the list and its question, and a board gone the list, in ${engine}`, () => open(engine, "?demo", async (page) => {
  site(page);
  await start(page, "camera");
  await page.goto("about:blank");
  await page.goto(`${origin}#join=nonsense`);
  await page.waitForSelector("#sheet:not([hidden])");
  assert.equal((await seen(page)).screen, "boards");
  await page.goto("about:blank");
  await page.goto(origin);
  await loaded(page);
  await pick(page, "Sample");
  await kept(page, () => ["open", { tab: "another", open: "a board deleted since" }]);
  assert.deepEqual(await rested(page), { screen: "boards" });
  assert.equal(await page.locator("#sheet:not([hidden])").count(), 0, "nothing is said of it");
}));

for (const engine of ENGINES) test(`two tabs each come back to their own board, in ${engine}`, () => open(engine, "?demo", async (page) => {
  site(page);
  await start(page, "camera");
  const other = await page.context().newPage();
  const useHere = async (p: Page) => {
    await p.click('#sheet:not([hidden]) [data-sheet="ok"]');
    await loaded(p);
  };
  await other.goto(origin);
  await useHere(other);
  assert.equal((await rested(other)).screen, "board", "a new tab opens on the board open last");
  await toList(other);
  await other.click("button.new");
  await other.locator("#sheet input").fill("Other");
  await other.keyboard.press("Enter");
  await other.waitForFunction(() => document.body.dataset.screen === "board");
  // the first tab has loaded again, to ask for the boards back
  await page.waitForSelector('#sheet:not([hidden]) [data-sheet="ok"]');
  await useHere(page);
  assert.ok((await rested(page)).x !== undefined, "the first tab shows the sample again");
  await other.waitForSelector('#sheet:not([hidden]) [data-sheet="ok"]');
  await useHere(other);
  assert.deepEqual(await rested(other), { screen: "board" }, "the other tab its own, with no card on it");
}));
