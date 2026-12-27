// The buttons on a computer, by mouse and by keyboard (R10 and F34 of docs/ui-review/2026-12-26.md), in headless
// Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { CARD, ENGINES } from "./page.ts";
import { loaded, open } from "./left.ts";

const visible = (page: Page, sel: string) => page.locator(sel).filter({ visible: true }).first();
/** What `sel` is painted with. */
const paint = (page: Page, sel: string) => visible(page, sel).evaluate((e) => {
  const s = getComputedStyle(e);
  return `${s.backgroundColor} ${s.backgroundImage}`;
});
const away = (page: Page) => page.mouse.move(600, 790);
const select = async (page: Page) => {
  const box = (await page.locator(`[data-id="${CARD}"]`).boundingBox())!;
  await page.mouse.click(box.x + 5, box.y + 5);
};

for (const engine of ENGINES) {
  test(`R10 buttons and menu entries answer a mouse with a colour, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const answers = async (...sels: string[]) => {
      for (const sel of sels) {
        await away(page);
        const was = await paint(page, sel);
        await visible(page, sel).hover();
        assert.notEqual(await paint(page, sel), was, sel);
        await away(page);
        assert.equal(await paint(page, sel), was, `${sel}, the mouse gone`);
      }
    };
    await answers('#top [data-act="search"]', '#top [data-act="more"]', '[data-act="add"]');
    await page.click('[data-act="add"]');
    await answers('[data-act="new-card"]', '[data-act="new-lane"]');
    await page.keyboard.press("Escape");
    await select(page);
    await answers('[data-act="turn"]', '[data-act="colours"]', '[data-act="delete"]');
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await answers(".boards-list li[data-board]", ".boards-list .edit", '#boards [data-act="more"]');
    await page.click(".boards-list .new");
    await answers('[data-sheet="cancel"]', '[data-sheet="ok"]');
  }));

  test(`R10 what a finger touched keeps no colour, where there is a mouse too, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const search = '#top [data-act="search"]', was = await paint(page, search);
    await visible(page, search).hover();
    assert.notEqual(await paint(page, search), was);
    // no headless browser has a touchscreen beside a mouse: the pointer stays, as :hover does there after a touch
    await visible(page, search).dispatchEvent("pointerdown", { pointerType: "touch", pointerId: 9, button: 0 });
    await visible(page, search).dispatchEvent("pointercancel", { pointerType: "touch", pointerId: 9 });
    assert.equal(await paint(page, search), was);
  }));
}
