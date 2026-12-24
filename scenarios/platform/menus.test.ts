// Menus whole and reachable, in headless Chromium, Firefox
// and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Locator, Page } from "playwright-core";
import { ENGINES } from "./page.ts";
import { keeping, open, site } from "./left.ts";

/** Whether all of `menu` is in the window, and each of its buttons is what a press on it hits, once scrolled to. */
const reachable = (menu: Locator) => menu.evaluate((m) => {
  const r = m.getBoundingClientRect();
  const hidden = [...m.querySelectorAll("button")].filter((b) => {
    b.scrollIntoView({ block: "nearest" });
    const q = b.getBoundingClientRect();
    return document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2)?.closest("button") !== b;
  });
  m.scrollTop = 0;
  return { whole: r.top >= 0 && r.bottom <= innerHeight, hidden: hidden.map((b) => b.textContent) };
});
const WHOLE = { whole: true, hidden: [] };
const middle = async (at: Locator) => {
  const r = (await at.boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};

for (const engine of ENGINES) {
  test(`with Find open the More menu lies over its bar, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.keyboard.press("ControlOrMeta+f");
    await page.locator("#find").waitFor();
    await page.click('#top [data-act="more"]');
    assert.deepEqual(await reachable(page.locator(".menu.more")), WHOLE);
  }));

  test(`on a low screen the board's menus are whole and scroll, by a wheel too, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const more = page.locator(".menu.more");
    await page.click('#top [data-act="more"]');
    assert.deepEqual(await reachable(more), WHOLE);
    const at = await middle(more);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 500);
    await page.waitForFunction(() => document.querySelector(".menu.more")!.scrollTop > 0);
    await page.keyboard.press("Escape");
    await page.click('[data-act="add"]');
    assert.deepEqual(await reachable(page.locator(".add .menu")), WHOLE);
    await page.keyboard.press("Escape");
    const card = (await page.locator('[data-id="c-offsite"]').boundingBox())!;
    await page.mouse.click(card.x + 5, card.y + 5);
    await page.click('[data-act="colours"]');
    assert.deepEqual(await reachable(page.locator(".colours .menu")), WHOLE);
  }, { viewport: { width: 812, height: 256 } }));

  test(`under a keyboard the More menu ends above it, in ${engine}`, () => open(engine, "?demo", async (page) => {
    // no headless browser has a keyboard to raise
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "height", { get: () => 300 });
      visualViewport!.dispatchEvent(new Event("resize"));
    });
    await page.click('#top [data-act="more"]');
    const r = (await page.locator(".menu.more").boundingBox())!;
    assert.ok(r.y + r.height <= 300, `ends at ${r.y + r.height}`);
  }));

  // the space's ⋯ button `low` px above the window's foot, in a window `height` high
  for (const [where, height, low] of [["low in the list", 800, 60], ["on a low screen", 180, 60]] as const) {
    test(`a space's menu ${where} opens whole, in ${engine}`, () => open(engine, "?demo", async (page) => {
      site(page);
      await keeping(page, "camera", [[0, 0]], undefined, true);
      await page.setViewportSize({ width: 375, height });
      const more = page.locator(".boards-group header .edit");
      await page.addStyleTag({ content: `.boards-groups { padding-top: ${height - low - (await more.boundingBox())!.y}px }` });
      await more.click();
      assert.deepEqual(await reachable(page.locator(".menu.space")), WHOLE);
    }));
  }

}
