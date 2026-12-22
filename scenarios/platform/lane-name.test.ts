// A lane's name wider than its title, renamed (#527), in headless Chromium, Firefox and WebKit: once the rename ends,
// however it ends, the title shows from its first letter, as before, and stays there. Firefox sets its scroll back a
// frame or more after the edit ends, so it is read in each frame for half a second and in 24 at least, not once: WebKit on
// CI now and then draws none for longer (#539).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import { demo, doubleClick, ENGINES, still } from "./page.ts";

const open = demo();
const NAME = "Things to ask the landlord about the drip";

const ends: Record<string, (page: Page) => Promise<unknown>> = {
  Enter: (page) => page.keyboard.press("Enter"),
  "a click elsewhere": (page) => page.mouse.click(600, 700),
  "the page hidden": (page) => page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  }),
};

// Firefox puts a scroll back in one rename of two, so each test renames five times.
for (const engine of ENGINES) for (const [how, end] of Object.entries(ends)) test(`a lane's long name shows from its beginning once it is renamed, ended by ${how}, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const title = page.locator('[data-id="l-todo"] .title');
  for (let n = 0; n < 5; n++) {
    const box = (await title.boundingBox())!;
    await doubleClick(page, { x: box.x + 10, y: box.y + box.height / 2 });
    await page.waitForSelector('[data-id="l-todo"].renaming');
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(NAME);
    // the name is wider than the title, which has scrolled to the caret
    await page.waitForFunction(() => document.querySelector('[data-id="l-todo"] .title')!.scrollLeft > 0);
    await end(page);
    await page.evaluate(() => Reflect.deleteProperty(document, "hidden"));
    const seen = await page.evaluate(() => new Promise<number[]>((done) => {
      const el = document.querySelector('[data-id="l-todo"] .title')!, out: number[] = [], t0 = performance.now();
      const frame = () => { out.push(el.scrollLeft); if (performance.now() - t0 < 500 || out.length < 24) requestAnimationFrame(frame); else done(out); };
      requestAnimationFrame(frame);
    }));
    assert.equal(await title.textContent(), NAME);
    assert.ok(seen.every((x) => x === 0), `rename ${n}: scrollLeft by frame ${seen.join(" ")}`);
  }
}, { reducedMotion: "no-preference" }));

// a phone's keyboard, imitated: the visual viewport ends above it (#580)
for (const engine of ENGINES) for (const [phone, width, height] of [["a Pixel", 412, 839], ["an iPhone 13 mini", 375, 629]] as const) {
  test(`at ${phone}'s size a lane low on the screen is renamed above the keyboard, in ${engine}`, () => open(engine, "?demo", async (page) => {
    // a wheel, as a finger's pan
    await page.mouse.move(width / 2, 200);
    const top = () => page.evaluate(() => document.querySelector('[data-id="l-todo"] .header')!.getBoundingClientRect().top);
    await page.mouse.wheel(0, (await top()) - (height - 180));
    await still(page);
    const box = (await page.locator('[data-id="l-todo"] .title').boundingBox())!, at = { x: box.x + 20, y: box.y + box.height / 2 };
    const keyboard = Math.round(height * 0.63);
    assert.ok(box.y > keyboard, `the header at ${box.y} was not low`);
    await new BrowserDevice(engine, page).gesture([[0, "down", [[0, at]]], [40, "up", [[0, at]]], [60, "down", [[0, at]]], [40, "up", [[0, at]]]]);
    await page.waitForSelector('[data-id="l-todo"].renaming');
    await page.evaluate((h) => {
      Object.defineProperty(visualViewport!, "height", { configurable: true, get: () => h });
      visualViewport!.dispatchEvent(new Event("resize"));
    }, keyboard);
    await still(page);
    await page.keyboard.type("!");
    await still(page);
    const r = (await page.locator('[data-id="l-todo"] .header').boundingBox())!;
    const bar = await page.evaluate(() => document.querySelector("#top")!.getBoundingClientRect().bottom);
    assert.ok(r.y >= bar && r.y + r.height <= keyboard, `the header at ${r.y} to ${r.y + r.height}, the keyboard from ${keyboard}, the top bar to ${bar}`);
  }, { hasTouch: true, viewport: { width, height } }));
}
