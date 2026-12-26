// A board while the browser can't save it, in headless Chromium, Firefox and WebKit.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { each, keeping, loaded, pick, reload } from "./left.ts";
import type { Item } from "./left.ts";

/** Has every write from now on fail, as on a full disk, or land again. */
const writes = (page: Page, fail: boolean) => page.evaluate((fail) => {
  const w = window as unknown as { put?: IDBObjectStore["put"] }, p = IDBObjectStore.prototype;
  w.put ??= p.put;
  // the transaction ends as one that finds no room does, rather than `put` throwing, which it doesn't
  p.put = fail ? function (this: IDBObjectStore, ...args) {
    const request = w.put!.apply(this, args);
    this.transaction.abort();
    return request;
  } : w.put;
}, fail);
const line = (page: Page) => page.locator("#unsaved");
const says = (page: Page, text: string) => page.waitForFunction((t) => document.querySelector("#unsaved")!.textContent!.includes(t), text);
const quiet = (page: Page) => page.waitForFunction(() => !document.querySelector("#unsaved")!.textContent);
const CAN_NOT = "Boards can’t be saved on this device. What you write may be lost when Breezy closes.";
const PHONE = { hasTouch: true, viewport: { width: 375, height: 740 } };
/** A card's place on the screen, and the line's. */
const places = (page: Page) => page.evaluate(() => [".card.editing", "#unsaved", "#find"].map((q) => {
  const { top, bottom } = document.querySelector(q)?.getBoundingClientRect() ?? { top: 0, bottom: 0 };
  return { top, bottom };
}));
const write = async (page: Page, text: string) => {
  // by its place: with a mouse the board takes the click, not the card
  const b = (await page.locator(".cards > .card").first().boundingBox())!;
  await page.mouse.dblclick(b.x + 60, b.y + 20);
  await page.locator(".card.editing").waitFor();
  await page.keyboard.type(text);
};
/** A second tab on the same board, which follows this one. */
async function follower(page: Page) {
  const other = await page.context().newPage();
  other.setDefaultTimeout(10_000);
  await other.goto(new URL("/", page.url()).href);
  await loaded(other);
  if (await other.evaluate(() => document.body.dataset.screen) !== "board" || !(await other.locator(".cards > .card").count())) await pick(other, "Kept");
  // back to the first, which has the boards once it is their owner
  const owner = () => page.evaluate(async () => ((await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts")).loadState("owner"));
  const was = await owner();
  await page.evaluate(() => void dispatchEvent(new Event("focus")));
  while (await owner() === was) await page.waitForTimeout(50);
  await page.waitForTimeout(300);
  return other;
}
const STACK: Item[] = [[0, 0], [0, 96], [0, 192], [0, 288]];
/** From the next page on, no server is reached. */
const away = (page: Page) => page.context().addInitScript(() => {
  const { fetch } = window;
  window.fetch = async (to, init) => {
    if (new URL(String(to), location.href).pathname.endsWith("/sync.php")) throw new TypeError("no server");
    return fetch(to, init);
  };
});
const sign = (page: Page) => page.locator("#top .offline");
const kept = (page: Page) => page.locator("#kept").textContent();
const saysKept = (page: Page) => page.waitForFunction(() => document.querySelector("#kept")!.textContent === "Kept here, sent when the server is back");

each("a board says that it can't be saved, clear of the card being written, until a write lands by itself", async (page) => {
  await keeping(page, STACK, { x: 20, y: 70, zoom: 1 });
  await pick(page, "Kept");
  await writes(page, true);
  await write(page, "Milk ");
  await says(page, CAN_NOT);
  assert.equal(await line(page).getAttribute("role"), "alert");
  await page.waitForFunction(() => document.querySelector(".card.editing")!.getBoundingClientRect().top >= document.querySelector("#unsaved")!.getBoundingClientRect().bottom);
  // nor on a phone on its side, whose keyboard leaves little
  await page.setViewportSize({ width: 740, height: 230 });
  await page.waitForFunction(() => {
    const card = document.querySelector(".card.editing")!.getBoundingClientRect(), keys = document.querySelector("#keys")!.getBoundingClientRect();
    return keys.top < 230 && card.top >= document.querySelector("#unsaved")!.getBoundingClientRect().bottom && card.bottom <= keys.top;
  });
  await page.setViewportSize(PHONE.viewport);
  // Find begins below it
  await page.keyboard.press("Escape");
  await page.locator('[data-act="search"]').click();
  const [, warning, find] = await places(page);
  assert.ok(find!.top >= warning!.bottom, JSON.stringify([warning, find]));
  await page.locator('[data-act="close-find"]').click();
  await writes(page, false);
  await quiet(page);
  await reload(page);
  if (await page.evaluate(() => document.body.dataset.screen) !== "board") await pick(page, "Kept");
  await page.locator(".cards > .card", { hasText: "Milk" }).waitFor();
}, PHONE);

each("one failed write that the next makes good is not told", async (page) => {
  await keeping(page, STACK);
  await pick(page, "Kept");
  await page.evaluate(() => {
    const w = window as unknown as { told: string[] };
    w.told = [];
    new MutationObserver(() => w.told.push(document.querySelector("#unsaved")!.textContent!)).observe(document.querySelector("#unsaved")!, { childList: true });
  });
  await page.evaluate(() => {
    const p = IDBObjectStore.prototype, { put } = p;
    // the save and its second try on a database opened again
    let left = 2;
    p.put = function (this: IDBObjectStore, ...args) {
      const local = args[1] === "local";
      if (!local || !left) return put.apply(this, args);
      left--;
      throw new DOMException("closed", "InvalidStateError");
    };
  });
  await write(page, "Milk");
  await page.waitForTimeout(2500);
  assert.deepEqual(await page.evaluate(() => (window as unknown as { told: string[] }).told), []);
}, PHONE);

each("a page about to go with what isn't saved has the browser ask, and one with all saved doesn't", async (page) => {
  await keeping(page, STACK);
  await pick(page, "Kept");
  const asks = () => page.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true })));
  assert.equal(await asks(), false);
  await writes(page, true);
  await write(page, "Milk");
  await says(page, CAN_NOT);
  assert.equal(await asks(), true);
  await writes(page, false);
  await quiet(page);
  assert.equal(await asks(), false);
});

each("a tab that follows the one whose writes fail says so too", async (page) => {
  await keeping(page, STACK);
  await pick(page, "Kept");
  const other = await follower(page);
  await writes(page, true);
  await write(page, "Milk");
  await says(page, CAN_NOT);
  await says(other, CAN_NOT);
  await writes(page, false);
  await quiet(page);
  await quiet(other);
});

each("boards that couldn't be read say that what is written is lost", async (page) => {
  await keeping(page, STACK);
  await page.addInitScript(() => {
    IDBObjectStore.prototype.openCursor = () => { throw new DOMException("broken", "UnknownError"); };
  });
  await reload(page);
  await page.click("button.new");
  await page.fill("#sheet input", "Lost");
  await page.keyboard.press("Enter");
  await says(page, "What you write is lost when Breezy closes.");
});

/** Presses the sign; in a tab that follows by script, as a finger or key there would take the boards. */
const press = (page: Page, follows = false) => follows ? sign(page).evaluate((b: HTMLElement) => b.click()) : sign(page).click();

for (const [where, options] of [["on a phone", PHONE], ["on a computer, in a tab that follows as well", {}]] as const) each(`with the server away too, only that nothing can be saved is said, ${where}`, async (page) => {
  await away(page);
  await keeping(page, STACK, { x: 20, y: 70, zoom: 1 }, true);
  await pick(page, "Kept");
  const tabs = options === PHONE ? [page] : [page, await follower(page)];
  await write(page, "Milk ");
  // the sign answers while boards are saved
  for (const p of tabs) {
    await press(p, p !== page);
    await saysKept(p);
  }
  await writes(page, true);
  await page.keyboard.type("Bread");
  for (const p of tabs) {
    await says(p, CAN_NOT);
    assert.equal(await kept(p), "", "what stood there goes");
    assert.ok(await sign(p).isVisible(), "the server is still away");
    await press(p, p !== page);
    assert.equal(await kept(p), "", "nor when asked");
  }
  await writes(page, false);
  for (const p of tabs) {
    await quiet(p);
    await press(p, p !== page);
    await saysKept(p);
  }
}, options);
