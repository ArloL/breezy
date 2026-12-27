// A board open as its first sync comes, in headless Chromium, Firefox and WebKit: on-cards.test.ts's, split off.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { doubleClick, NARROW } from "./page.ts";
import { each, move, open, pick, start, toList, keeping, slowSync, syncing, arrive, shows, FAR } from "./left.ts";

each("cards that come with the first sync are shown, once", async (page) => {
  for (const failing of [false, true]) {
    await keeping(page, []);
    await slowSync(page, FAR, failing);
    await pick(page, "Kept");
    assert.equal((await shows(page)).of, 0);
    await arrive(page);
    await page.waitForSelector(".cards > .card");
    const now = await shows(page);
    assert.ok(await page.locator("#zoom-level").isHidden(), "the zoom it goes to is no change to show");
    assert.deepEqual([now.shown, now.of], [3, 3], `the first sync failing: ${failing}`);
  }
});

each("cards that come with the first sync move no view its person has touched", async (page) => {
  const touches: { [what: string]: () => Promise<void> } = {
    "panned and back": async () => {
      await page.mouse.wheel(0, 60);
      await page.waitForTimeout(300);
      await page.mouse.wheel(0, -60);
      await page.waitForTimeout(300);
    },
    tapped: () => page.mouse.click(600, 400),
    typed: () => page.keyboard.press("a"),
  };
  for (const [what, touch] of Object.entries(touches)) {
    await keeping(page, []);
    await page.mouse.move(600, 400);
    await slowSync(page, FAR);
    await pick(page, "Kept");
    await shows(page);
    await touch();
    await arrive(page);
    await page.waitForSelector(".cards > .card");
    assert.deepEqual([(await shows(page)).shown, (await shows(page)).of], [0, 3], what);
  }
});

each("deleting the cards in view, a slow first sync moves nothing", async (page) => {
  await keeping(page, [[0, 0], [9000, 9000]], { x: 9120, y: 9024, zoom: 1 });
  await slowSync(page, []);
  await pick(page, "Kept");
  assert.equal((await shows(page)).shown, 1);
  // the middle of what the drawer leaves
  await page.mouse.click(730, 400);
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => document.querySelectorAll(".cards > .card").length === 1);
  await arrive(page);
  assert.deepEqual([(await shows(page)).shown, (await shows(page)).of], [0, 1]);
});

each("a board whose cards all turn out to have moved away goes to them", async (page) => {
  const first = await start(page);
  await move(page, 130, 90);
  await toList(page);
  // the first sync after opening brings the others' changes
  await page.evaluate(async () => {
    const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
    SyncEngine.prototype.cycle = async function () {
      SyncEngine.prototype.cycle = async () => {};
      await new Promise((r) => setTimeout(r, 300));
      const { store } = this, change = store.onChange, b = store.board(store.boards()[0]!.id);
      store.onChange = (boards) => change(boards, true);
      store.apply(Object.fromEntries([...b.cards, ...b.lanes].map((i) => [i.id, { fields: { pos: [i.x - 24000, i.y] } }])) as never);
      store.onChange = change;
      this.lastCycle = this.clock();
      this.update("synced");
    };
  });
  await pick(page, "Sample");
  assert.ok((await shows(page)).shown, "where it was left, before the changes come");
  await page.waitForTimeout(500);
  const now = await shows(page);
  assert.deepEqual([now.shown, now.wide], [now.of, Math.round(first.w!)]);
}, NARROW);

/** What an empty board says, by line; null while it says nothing. */
const begin = (page: Page) => page.locator("#begin").evaluate((e: HTMLElement) => e.getClientRects().length ? [...e.children].map((c) => c.textContent) : null);
const HOW = "Double-click for a card, or click + for a lane";

each("an empty board says its name and how to begin, once its first sync is in, and until something is on it", async (page) => {
  await keeping(page, [], undefined, true);
  await slowSync(page, []);
  await syncing(page);
  await pick(page, "Kept");
  await page.waitForTimeout(300);
  assert.equal(await begin(page), null, "nothing while it is fetched");
  await arrive(page);
  await page.locator("#begin").waitFor();
  assert.deepEqual(await begin(page), ["Kept", HOW]);
  // on its very words
  const { x, y, width, height } = (await page.locator("#begin span").boundingBox())!;
  await doubleClick(page, { x: x + width / 2, y: y + height / 2 });
  await page.waitForSelector(".cards > .card.editing");
  assert.equal(await begin(page), null);
  await page.keyboard.type("Milk");
  await page.keyboard.press("Escape");
  await page.click('[data-act="undo"]');
  await page.waitForFunction(() => !document.querySelector(".cards > .card"));
  assert.deepEqual(await begin(page), ["Kept", HOW], "empty again");
});

each("a board fetched with cards never says how to begin, one made here does at once, its server not answering, and one can't be fetched too", async (page) => {
  await keeping(page, [], undefined, true);
  await page.evaluate(() => {
    const e = document.querySelector("#begin")!, w = window as unknown as { said: number };
    w.said = 0;
    new MutationObserver(() => (w.said += Number(!e.hasAttribute("hidden")))).observe(e, { attributes: true });
  });
  await slowSync(page, FAR);
  await syncing(page);
  await pick(page, "Kept");
  await page.waitForTimeout(200);
  await arrive(page);
  await page.waitForSelector(".cards > .card");
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => (window as unknown as { said: number }).said), 0);
  await keeping(page, [], undefined, true);
  await slowSync(page, []);
  await syncing(page);
  await page.click(".boards-list .new");
  await page.fill("#sheet input", "Mine");
  await page.keyboard.press("Enter");
  await page.locator("#begin").waitFor();
  assert.deepEqual(await begin(page), ["Mine", HOW]);
  // its server refuses every request
  await keeping(page, [], undefined, true);
  await pick(page, "Kept");
  await page.locator("#begin").waitFor();
  assert.deepEqual(await begin(page), ["Kept", HOW]);
});

test("a phone's empty board says how a finger begins, in chromium", () => open("chromium", "?demo", async (page) => {
  await page.goto(new URL("/", page.url()).href);
  await page.locator(".boards-list .new").tap();
  await page.fill("#sheet input", "Mine");
  await page.keyboard.press("Enter");
  await page.locator("#begin").waitFor();
  assert.deepEqual(await begin(page), ["Mine", "Tap + for a card or a lane"]);
}, { hasTouch: true, isMobile: true, viewport: { width: 375, height: 740 } }));
