// A page hidden in mid-edit, on a phone, in headless Chromium, Firefox and WebKit, with a Library, which ?demo has not:
// its listener ends the edit ahead of the field's own, for the live layer (#578), and has to end it as the field does.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import type { Point } from "../../web/types.ts";
import { demo, ENGINES, still } from "./page.ts";

const open = demo();
const PHONE = { hasTouch: true, viewport: { width: 390, height: 780 } };

/** The app in the background and back, and the board drawn without the edit, which the next frame does. */
async function away(page: Page) {
  await page.evaluate(() => {
    for (const hidden of [true, false]) {
      Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
  await page.waitForFunction(() => !document.querySelector(".editing, .renaming"));
  await still(page);
}
/** A new device's sample board, opened from its list of boards. */
async function sample(page: Page) {
  await page.locator("#boards").getByText("Sample").tap();
  await page.waitForSelector(".cards > [data-id]");
  await still(page);
}
const selected = (page: Page) => page.evaluate(() => document.querySelectorAll(".selected").length);

for (const engine of ENGINES) {
  test(`a card written by finger is deselected once its page is hidden, as after Done (#610), in ${engine}`, () => open(engine, "", async (page) => {
    await sample(page);
    const finger = new BrowserDevice(engine, page), box = (await page.locator(".cards > [data-id]").first().boundingBox())!;
    const p: Point = { x: box.x + 40, y: box.y + box.height / 2 };
    await finger.gesture([[0, "down", [[0, p]]], [40, "up", [[0, p]]], [60, "down", [[0, p]]], [40, "up", [[0, p]]]]);
    await page.waitForSelector(".card.editing");
    await page.keyboard.type("!");
    await still(page);
    assert.equal(await selected(page), 1);
    await away(page);
    assert.equal(await selected(page), 0);
  }, PHONE));

  test(`a lane named on a phone is deselected once its page is hidden, so that + is back, not the bin (#624), in ${engine}`, () => open(engine, "", async (page) => {
    await sample(page);
    await page.tap('[data-act="add"]');
    await page.tap('[data-act="new-lane"]');
    await page.waitForSelector(".renaming");
    await page.keyboard.type("Lidl");
    assert.equal(await selected(page), 1);
    await away(page);
    assert.equal(await selected(page), 0);
    assert.deepEqual(await page.evaluate(() => ["add", "delete"].map((act) => !!document.querySelector<HTMLElement>(`[data-act="${act}"]`)!.offsetParent)), [true, false]);
  }, PHONE));
}
