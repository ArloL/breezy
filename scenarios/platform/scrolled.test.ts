// The board's own box and the page stay where they are while text is typed faster than the camera follows, on a phone,
// in headless Chromium, Firefox and WebKit: a browser scrolls any box it can to the caret, and what is drawn then lies
// off from where taps are taken. A native board's scroll is its camera, and is the browser's to move: not tried here.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import { demo, ENGINES, still } from "./page.ts";

const open = demo();
const PHONES = { "a Pixel": { width: 412, height: 839 }, "an iPhone 13 mini": { width: 375, height: 629 } };
const LINES = Array.from({ length: 25 }, (_, i) => `line ${i + 1}`).join("\n");
const NAME = "Things to ask the landlord about the drip";

/** Notes each scroll of the board's box and of the page from now on. */
const watch = (page: Page) => page.evaluate(() => {
  const seen: string[] = (window as unknown as { scrolls: string[] }).scrolls = [], board = document.querySelector("#board")!;
  board.addEventListener("scroll", () => seen.push(`board ${board.scrollLeft},${board.scrollTop}`));
  document.addEventListener("scroll", () => seen.push(`page ${scrollX},${scrollY}`));
});

/** Those scrolls, and where each box the browser might have scrolled is now. */
const scrolled = (page: Page) => page.evaluate(() => {
  const board = document.querySelector("#board")!, at = [board, document.body, document.documentElement].map((e) => `${e.scrollLeft},${e.scrollTop}`);
  return { seen: (window as unknown as { scrolls: string[] }).scrolls.slice(0, 8), at: [...at, `${scrollX},${scrollY}`].join(" ") };
});
const NOWHERE = { seen: [], at: "0,0 0,0 0,0 0,0" };

/** The caret, and what the bars leave of the screen. */
const sight = (page: Page) => page.evaluate(() => {
  const caret = getSelection()!.getRangeAt(0).getBoundingClientRect(), keys = document.querySelector<HTMLElement>("#keys")!;
  return { caret: [caret.top, caret.bottom], top: document.querySelector("#top")!.getBoundingClientRect().bottom, bottom: keys.hidden ? innerHeight : keys.getBoundingClientRect().top };
});

async function newCard(page: Page) {
  await page.tap('[data-act="add"]');
  await page.tap('[data-act="new-card"]');
  await page.waitForSelector(".card.editing");
  // a phone's keyboard, imitated: the visual viewport ends above it
  await page.evaluate(() => {
    const h = Math.round(innerHeight * 0.63);
    Object.defineProperty(visualViewport!, "height", { configurable: true, get: () => h });
    visualViewport!.dispatchEvent(new Event("resize"));
  });
  await still(page);
  return page.evaluate(() => document.querySelector<HTMLElement>(".card.editing")!.dataset.id!);
}

/** The page scrolled `by` pt as iOS leaves it, though nothing in it is taller than the window: turned to landscape and
 * back, an iPhone's Home Screen app says so by its status bar's 50 pt. Here it is given 50 pt to scroll by. */
const leftScrolled = (page: Page, by: number) => page.evaluate((by) => {
  const more = document.createElement("div");
  more.style.cssText = `position: absolute; top: 100%; width: 1px; height: ${by}px`;
  document.documentElement.append(more);
  scrollTo(0, by);
  return scrollY;
}, by);

/** How far the page is scrolled once it is back at its start, or after 2 s. */
const settled = async (page: Page) => {
  await page.waitForFunction(() => scrollY === 0, null, { timeout: 2000 }).catch(() => {});
  return page.evaluate(() => scrollY);
};

for (const engine of ENGINES) for (const [phone, viewport] of Object.entries(PHONES)) {
  const options = { hasTouch: true, viewport, reducedMotion: "no-preference" as const };

  test(`at ${phone}'s size a page left scrolled with no keyboard up goes back to its start, and one scrolled under a keyboard stays until that goes, in ${engine}`, () => open(engine, "?demo", async (page) => {
    assert.equal(await leftScrolled(page, 50), 50, "the page did not scroll");
    assert.equal(await settled(page), 0, "with nothing open");
    // under a keyboard the scroll is the browser's own, to the caret
    await newCard(page);
    await page.evaluate(() => scrollTo(0, 50));
    await still(page);
    assert.equal(await page.evaluate(() => scrollY), 50, "while typing");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".card.editing"));
    await page.evaluate(() => {
      Reflect.deleteProperty(visualViewport!, "height");
      visualViewport!.dispatchEvent(new Event("resize"));
    });
    assert.equal(await settled(page), 0, "once the keyboard is gone");
  }, options));

  test(`at ${phone}'s size 25 lines typed into a new card leave the board's box unscrolled, and a tap just under a card's top selects it, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const id = await newCard(page);
    await watch(page);
    await page.keyboard.type(LINES);
    await still(page);
    const s = await sight(page);
    assert.ok(s.caret[0]! >= s.top && s.caret[1]! <= s.bottom, `the caret at ${s.caret}, the screen from ${s.top} to ${s.bottom}`);
    assert.deepEqual(await scrolled(page), NOWHERE, "while typing");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".card.editing"));
    await page.evaluate(() => {
      Reflect.deleteProperty(visualViewport!, "height");
      visualViewport!.dispatchEvent(new Event("resize"));
    });
    await still(page);
    assert.deepEqual(await scrolled(page), NOWHERE, "after Escape");
    // nothing selected, then the card found by where it is drawn: 6 pt under its top, or under the top bar
    await page.keyboard.press("Escape");
    const card = (await page.locator(`[data-id="${id}"]`).boundingBox())!;
    await page.touchscreen.tap(card.x + 40, Math.max(card.y, s.top) + 6);
    await page.waitForSelector(`[data-id="${id}"].selected`);
  }, options));

  test(`at ${phone}'s size a lane wider than the screen, renamed at its left to a long name, leaves the board's box and the page unscrolled, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const lane = page.locator('[data-id="l-todo"]');
    // a pinch about the title's left end, as a wheel has it
    const was = (await page.locator('[data-id="l-todo"] .title').boundingBox())!;
    await page.mouse.move(was.x + 20, was.y + was.height / 2);
    await page.keyboard.down("Control");
    for (let n = 0; n < 20 && (await lane.boundingBox())!.width <= viewport.width; n++) {
      await page.mouse.wheel(0, -40);
      await still(page);
    }
    await page.keyboard.up("Control");
    const box = (await page.locator('[data-id="l-todo"] .title').boundingBox())!, at = { x: Math.max(box.x, 0) + 20, y: box.y + box.height / 2 };
    assert.ok(at.y > 60 && at.y < viewport.height - 60, `the title at ${at.y} is not on the screen`);
    await watch(page);
    await new BrowserDevice(engine, page).gesture([[0, "down", [[0, at]]], [40, "up", [[0, at]]], [60, "down", [[0, at]]], [40, "up", [[0, at]]]]);
    await page.waitForSelector('[data-id="l-todo"].renaming');
    await still(page);
    assert.ok((await lane.boundingBox())!.width > viewport.width, "the lane is not wider than the screen");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(NAME);
    await still(page);
    assert.deepEqual(await scrolled(page), NOWHERE, "while renaming");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector(".renaming"));
    await still(page);
    assert.deepEqual(await scrolled(page), NOWHERE, "once renamed");
  }, options));
}
