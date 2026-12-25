// The browser's Back and Forward between a board and the list of boards (#628), in headless Chromium, Firefox and WebKit.
// Playwright's Back is history's own: that a browser's button skips what a page added with nothing pressed shows by hand only.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, doubleClick, ENGINES } from "./page.ts";

const open = demo();
const CARD = "Plan the offsite";

const screen = (page: Page) => page.evaluate(() => document.body.dataset.screen);
const shows = (page: Page, screen: "board" | "boards") => page.waitForFunction((s) => document.body.dataset.screen === s, screen);
/** Once the boards are read: the list is drawn first, whichever is shown. */
const loaded = (page: Page) => page.waitForFunction(() => document.querySelector(".boards-list .new"));
const pick = async (page: Page, title = "Sample") => {
  await page.locator(".boards-list .open", { hasText: title }).click();
  await shows(page, "board");
};
/** `by` entries on, a moment later, as the page may be gone before it could answer. */
const go = (page: Page, by: number) => page.evaluate((by) => void setTimeout(() => history.go(by)), by);
/** Back to the list, and once more out of Breezy, to the page before it. */
async function leaves(page: Page, before: string) {
  await go(page, -1);
  await shows(page, "boards");
  await page.waitForTimeout(100);
  assert.equal(await screen(page), "boards", "one Back gives the list");
  await go(page, -1);
  await page.waitForURL(before);
}
/** What is pressed on the next pages told by presses alone: Playwright's own looks into a page count as one. */
const unpressed = (page: Page) => page.addInitScript(() => {
  let hasBeenActive = false;
  for (const type of ["pointerup", "keydown"]) addEventListener(type, () => (hasBeenActive = true), { capture: true });
  Object.defineProperty(navigator, "userActivation", { value: { get hasBeenActive() { return hasBeenActive; } } });
});
/** Where the sample's first card lies. */
const card = (page: Page) => page.locator(".cards > .card", { hasText: CARD }).boundingBox();

/** Runs `body` on the list of a first launch, opened from another page, whose address it gets. */
const each = (name: string, body: (page: Page, before: string, site: string) => Promise<void>) => {
  for (const engine of ENGINES) test(`${name}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const site = new URL("/", page.url()).href, before = `${site}place.js`;
    await page.goto(before);
    await page.goto(site);
    await loaded(page);
    await body(page, before, site);
  }));
};

each("Back goes from a board to the list and from there leaves, and Forward returns to the board at its place", async (page, before) => {
  await pick(page);
  await page.mouse.move(600, 400);
  await page.mouse.wheel(130, 90);
  await page.waitForTimeout(300);
  const left = await card(page);
  await go(page, -1);
  await shows(page, "boards");
  await go(page, 1);
  await shows(page, "board");
  const now = await card(page);
  assert.ok(Math.abs(now!.x - left!.x) < 1.5 && Math.abs(now!.y - left!.y) < 1.5, `at ${JSON.stringify(now)}, left at ${JSON.stringify(left)}`);
  // the list loaded again meanwhile
  await go(page, -1);
  await shows(page, "boards");
  await page.reload();
  await loaded(page);
  assert.equal(await screen(page), "boards");
  await go(page, 1);
  await shows(page, "board");
  await leaves(page, before);
});

each("the app's button to the list, other boards and reloads leave no trail", async (page, before) => {
  await pick(page);
  await page.click('[data-act="boards"]');
  await page.click("button.new");
  await page.locator("#sheet input").fill("Other");
  await page.keyboard.press("Enter");
  await shows(page, "board");
  for (const title of ["Sample", "Other", "Sample"]) {
    await page.click('[data-act="boards"]');
    await pick(page, title);
  }
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await loaded(page);
    await shows(page, "board");
    await page.mouse.click(20, 780);
  }
  await page.click('[data-act="boards"]');
  await page.waitForTimeout(100);
  await go(page, 1);
  await shows(page, "board");
  await page.click('[data-act="boards"]');
  await page.waitForTimeout(100);
  await go(page, -1);
  await page.waitForURL(before);
});

each("a board loaded again goes back to the list with nothing pressed", async (page, before) => {
  await pick(page);
  await page.reload();
  await loaded(page);
  await shows(page, "board");
  await leaves(page, before);
});

each("Forward returns to the board made while another was open again", async (page, before) => {
  await pick(page);
  await go(page, -1);
  await shows(page, "boards");
  await page.click("button.new");
  await page.locator("#sheet input").fill("Other");
  await go(page, 1);
  await shows(page, "board");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".cards > .card"));
  await go(page, -1);
  await shows(page, "boards");
  await go(page, 1);
  await shows(page, "board");
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".cards > .card").count(), 0);
  await leaves(page, before);
});

each("the list's button and a board picked in the same moment leave no trail", async (page, before) => {
  await pick(page);
  await page.evaluate(() => {
    const b = document.querySelector('[data-act="boards"]')!, { x, y } = b.getBoundingClientRect();
    for (const type of ["pointerdown", "pointerup"]) b.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x + 9, clientY: y + 9 }));
    if (document.body.dataset.screen !== "boards") throw new Error("the button did not show the list");
    document.querySelector<HTMLElement>(".boards-list .open")!.click();
  });
  await page.waitForTimeout(300);
  assert.equal(await screen(page), "board");
  await leaves(page, before);
});

each("the panning switched, which loads the page again, leaves no trail", async (page, before, site) => {
  // its address says how, which the switch takes out
  await page.goto("about:blank");
  await page.goto(before);
  await page.goto(`${site}?pan=camera`);
  await loaded(page);
  await pick(page);
  await page.click('[data-act="more"]');
  await Promise.all([page.waitForEvent("load"), page.click('[data-act="pan-mode"]')]);
  await loaded(page);
  await shows(page, "board");
  await page.mouse.click(20, 780);
  await leaves(page, before);
});

each("an app that starts on the board last open has the list behind it once anything is pressed", async (page, before, site) => {
  await pick(page);
  await page.goto(before);
  await unpressed(page);
  await page.goto(site);
  await loaded(page);
  await shows(page, "board");
  const length = () => page.evaluate(() => history.length), was = await length();
  await page.mouse.click(20, 780);
  assert.equal(await length(), was + 1);
  await page.mouse.click(20, 780);
  assert.equal(await length(), was + 1, "once");
  await leaves(page, before);
});

// Playwright's Firefox is no phone
for (const engine of ENGINES.filter((e) => e !== "firefox")) for (const pan of ["camera", "native"]) test(`a tap on a phone puts the list behind the board the app started on, panning by ${pan}, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const site = new URL(`/?pan=${pan}`, page.url()).href;
  await page.goto(site);
  await loaded(page);
  await pick(page);
  await page.goto("about:blank");
  await unpressed(page);
  await page.goto(site);
  await loaded(page);
  await shows(page, "board");
  await page.touchscreen.tap(200, 600);
  await leaves(page, "about:blank");
}, { viewport: { width: 402, height: 812 }, hasTouch: true, isMobile: true }));

each("what is being typed when Back is pressed is kept", async (page) => {
  await pick(page);
  const box = (await page.locator(".headline", { hasText: CARD }).boundingBox())!;
  await doubleClick(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  await page.keyboard.type(" typed");
  await go(page, -1);
  await shows(page, "boards");
  await page.reload();
  await loaded(page);
  await pick(page);
  await page.waitForFunction(() => document.querySelector(".cards")!.textContent!.includes("budget typed"));
});

each("Back with a menu or Find open goes to the list, and neither is open after", async (page) => {
  await pick(page);
  const visible = (sel: string) => page.locator(sel).isVisible();
  await page.click('[data-act="more"]');
  assert.ok(await visible(".menu.more"));
  await go(page, -1);
  await shows(page, "boards");
  assert.equal(await visible(".menu.more"), false, "on the list");
  await go(page, 1);
  await shows(page, "board");
  assert.equal(await visible(".menu.more"), false, "on the board");
  await go(page, -1);
  await shows(page, "boards");
  await page.click('#boards [data-act="more"]');
  assert.ok(await visible(".menu.more"));
  await go(page, 1);
  await shows(page, "board");
  assert.equal(await visible(".menu.more"), false, "opened on the list");
  await page.click('[data-act="search"]');
  await page.keyboard.type("plan");
  await go(page, -1);
  await shows(page, "boards");
  // nor does its field keep the keyboard
  await page.waitForFunction(() => document.activeElement === document.body);
  await go(page, 1);
  await shows(page, "board");
  assert.equal(await visible("#find"), false);
});

each("a board deleted while it is open, and Forward to it, give the list with no trail", async (page, before) => {
  await pick(page);
  await page.click('[data-act="boards"]');
  // the first sync after opening brings another device's deletion
  await page.evaluate(async () => {
    const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
    SyncEngine.prototype.cycle = async function () {
      SyncEngine.prototype.cycle = async () => {};
      await new Promise((r) => setTimeout(r, 300));
      this.store.deleteBoard(this.store.boards()[0]!.id);
    };
  });
  await pick(page);
  await shows(page, "boards");
  await page.waitForTimeout(300);
  await go(page, 1);
  await page.waitForTimeout(300);
  assert.equal(await screen(page), "boards");
  await go(page, -1);
  await page.waitForURL(before);
});

each("an invite link asks over the page that has Breezy open, and leaves no trail", async (page, _before, site) => {
  const link = `${site}#join=nonsense`, title = () => page.locator("#sheet:not([hidden]) .sheet-title").textContent();
  await page.goto("about:blank");
  await page.goto(link);
  await page.locator("#sheet input").fill("Me");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".sheet-title")!.textContent!.includes("invite link"));
  await page.keyboard.press("Enter");
  await pick(page);
  await page.evaluate((link) => void (location.href = link), link);
  await page.waitForSelector("#sheet:not([hidden])");
  assert.match((await title())!, /invite link/);
  assert.equal(await page.evaluate(() => location.hash), "");
  await page.keyboard.press("Enter");
  await leaves(page, "about:blank");
});

each("the tab says the open board's name, renamed here or by the other, and Breezy on the list", async (page) => {
  const says = (title: string) => page.waitForFunction((t) => document.title === t, title);
  assert.equal(await page.title(), "Breezy");
  await pick(page);
  await says("Sample – Breezy");
  await page.click('[data-act="boards"]');
  await says("Breezy");
  // renamed on the list, the only place with Rename
  await page.getByLabel("Rename, move or delete Sample").click();
  await page.click('[data-act="rename-board"]');
  await page.fill("#sheet input", "Groceries");
  await page.keyboard.press("Enter");
  // the sync after opening brings the other's rename
  await page.evaluate(async () => {
    const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
    SyncEngine.prototype.cycle = async function () {
      SyncEngine.prototype.cycle = async () => {};
      await new Promise((r) => setTimeout(r, 1000));
      const { store } = this, change = store.onChange;
      store.onChange = (boards) => change(boards, true);
      store.renameBoard(store.boards()[0]!.id, "Errands");
      store.onChange = change;
    };
  });
  await pick(page, "Groceries");
  await says("Groceries – Breezy");
  await says("Errands – Breezy");
  await page.click('[data-act="boards"]');
  await says("Breezy");
});
