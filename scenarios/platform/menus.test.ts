// Menus whole and reachable, and a click that closes a menu or a sheet going no further, in headless Chromium, Firefox
// and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Locator, Page } from "playwright-core";
import { ENGINES, MACOS, press, NARROW } from "./page.ts";
import { keeping, open, site, start, toList } from "./left.ts";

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
const screen = (page: Page) => page.evaluate(() => document.body.dataset.screen);
const middle = async (at: Locator) => {
  const r = (await at.boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
/** Touches of `page` by CDP, the browser's own gestures: they scroll and cancel the pointer, or click. Its
 * synthesizeScrollGesture and synthesizeTapGesture do so on a Mac; on Linux they send pointers alone, and no page scrolls
 * or hears a click (runs 51701422294 and 51709105681). `ms`, a touch's time in Unix time, is for a gesture whose speed
 * counts: Chromium takes a touch without one to be made as it arrives. */
const fingerOn = async (page: Page) => {
  const touch = await page.context().newCDPSession(page);
  return (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }, ms?: number) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [], ...(ms === undefined ? {} : { timestamp: ms / 1000 }) });
};
/** Does `scroll`, and waits until the list has come to rest after it. */
const toRest = async (page: Page, scroll: () => Promise<unknown>) => {
  await page.evaluate(() => {
    delete document.body.dataset.rests;
    document.getElementById("boards")!.addEventListener("scrollend", () => (document.body.dataset.rests = "yes"), { once: true });
  });
  await scroll();
  await page.waitForFunction(() => document.body.dataset.rests, undefined, { timeout: 5000 });
};

for (const engine of ENGINES) {
  test(`with Find open the More menu lies over its bar, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await press(page, "Meta+f");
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
      await keeping(page, [[0, 0]], undefined, true);
      await page.setViewportSize({ width: 375, height });
      const more = page.locator(".boards-group header .edit");
      await page.addStyleTag({ content: `.boards-groups { padding-top: ${height - low - (await more.boundingBox())!.y}px }` });
      await more.click();
      assert.deepEqual(await reachable(page.locator(".menu.space")), WHOLE);
    }));
  }

  for (const touch of [false, true]) test(`a ${touch ? "tap" : "click"} beside the list's menu only closes it, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await start(page);
    await toList(page);
    const press = async (at: Locator) => {
      const { x, y } = await middle(at);
      await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    };
    await press(page.locator('#top [data-act="more"], #boards [data-act="more"]').filter({ visible: true }));
    await page.locator(".menu.more").waitFor();
    const row = page.locator(".boards-list .open", { hasText: "Sample" });
    await press(row);
    await page.locator(".menu.more").waitFor({ state: "hidden" });
    assert.equal(await screen(page), "boards");
    await press(row);
    await page.waitForFunction(() => document.body.dataset.screen === "board");
  }, { ...NARROW, hasTouch: touch }));

  test(`Esc closes a menu on the list, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await start(page);
    await toList(page);
    await page.click('#boards [data-act="more"]');
    await page.locator(".menu.more").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".menu.more").waitFor({ state: "hidden", timeout: 3000 });
  }, NARROW));

  if (engine === "chromium") test(`a scroll that starts on a board's dots opens no menu, and a tap there does, in ${engine}`, () => open(engine, "?demo", async (page) => {
    site(page);
    await start(page);
    await toList(page);
    const finger = await fingerOn(page), dots = page.locator(".boards-list li .edit").first();
    await page.evaluate(() => {
      const menu = document.querySelector<HTMLElement>(".menu.board")!;
      new MutationObserver(() => menu.hidden || (document.body.dataset.opened = "yes")).observe(menu, { attributeFilter: ["hidden"] });
    });
    const swipe = async (yDistance: number) => {
      const { x, y } = await middle(dots);
      await finger("touchStart", { x, y });
      for (let i = 1; i <= 10; i++) {
        await finger("touchMove", { x, y: y + yDistance * i / 10 });
        await page.waitForTimeout(16);
      }
      await finger("touchEnd");
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.body.dataset.opened ?? null), null, `a swipe of ${yDistance}`);
    };
    await swipe(-25);
    await page.addStyleTag({ content: ".boards-groups { padding-bottom: 3000px }" });
    // a tap while the list still glides would only stop it
    await toRest(page, () => swipe(-140));
    assert.ok(await page.evaluate(() => document.getElementById("boards")!.scrollTop > 0), "the list scrolled");
    await page.evaluate(() => void (document.getElementById("boards")!.scrollTop = 0));
    await finger("touchStart", await middle(dots));
    await finger("touchEnd");
    await page.locator(".menu.board").waitFor({ timeout: 3000 });
    await page.keyboard.press("Escape");
    await page.locator(".menu.board").waitFor({ state: "hidden", timeout: 3000 });
    // a finger that slips less than Chromium takes for a scroll taps too
    const at = await middle(dots);
    await finger("touchStart", at);
    await finger("touchMove", { x: at.x, y: at.y - 13 });
    await finger("touchEnd");
    await page.locator(".menu.board").waitFor({ timeout: 3000 });
  }, { viewport: { width: 393, height: 760 }, hasTouch: true }));

  if (engine === "chromium") test(`a tap on a board's dots that stops the list's glide opens no menu, and the next does, in ${engine}`, {
    skip: MACOS && "Chromium on a Mac sends such a tap its click",
  }, () => open(engine, "?demo", async (page) => {
    site(page);
    await start(page);
    await toList(page);
    // dots under the finger wherever the list has got to
    await page.addStyleTag({ content: ".boards-list li .edit { height: 9000px }" });
    const finger = await fingerOn(page), dots = page.locator(".boards-list li .edit").first();
    const { x } = await middle(dots);
    const top = () => page.evaluate(() => document.getElementById("boards")!.scrollTop);
    const tap = async () => {
      await finger("touchStart", { x, y: 400 });
      await finger("touchEnd");
    };
    await dots.evaluate((el) => {
      for (const type of ["pointerdown", "pointerup", "pointercancel", "click"]) el.addEventListener(type, () => (document.body.dataset.heard = `${document.body.dataset.heard ?? ""} ${type}`));
    });
    await toRest(page, async () => {
      // each touch with the time it is meant for: a lift that a busy runner sent 70 ms late set off no glide
      const at = Date.now();
      for (let i = 0; i <= 5; i++) {
        await finger(i ? "touchMove" : "touchStart", { x, y: 700 - 100 * i }, at + 16 * i);
        await page.waitForTimeout(16);
      }
      await finger("touchEnd", undefined, at + 16 * 6);
      const lifted = await top();
      await page.waitForFunction((lifted) => document.getElementById("boards")!.scrollTop > lifted + 20, lifted, { timeout: 5000 });
      await tap();
    });
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.body.dataset.heard), " pointerdown pointercancel pointerdown pointerup");
    assert.ok(await page.locator(".menu.board").isHidden(), "no menu");
    await tap();
    await page.locator(".menu.board").waitFor({ timeout: 3000 });
  }, { viewport: { width: 393, height: 760 }, hasTouch: true }));

  // Chrome on Android sends a tap that stops a gliding list a pointerup and no click; Chromium on a Mac sends both
  test(`a list's dots open their menu to a finger's click, not to its pointerup, in ${engine}`, () => open(engine, "?demo", async (page) => {
    site(page);
    await keeping(page, [[0, 0]], undefined, true);
    for (const [dots, menu] of [[".boards-list li .edit", ".menu.board"], [".boards-group header .edit", ".menu.space"]] as const) {
      const opened = await page.locator(dots).first().evaluate((el, menu) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const at = { pointerId: 9, pointerType: "touch", isPrimary: true, clientX: x + width / 2, clientY: y + height / 2, bubbles: true, cancelable: true };
        const open = () => !document.querySelector<HTMLElement>(menu)!.hidden;
        el.dispatchEvent(new PointerEvent("pointerdown", at));
        el.dispatchEvent(new PointerEvent("pointerup", at));
        const lifted = open();
        el.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }));
        return { lifted, clicked: open() };
      }, menu);
      assert.deepEqual(opened, { lifted: false, clicked: true }, menu);
      await page.keyboard.press("Escape");
      await page.locator(menu).waitFor({ state: "hidden", timeout: 3000 });
      const { x, y } = await middle(page.locator(dots).first());
      await page.touchscreen.tap(x, y);
      await page.locator(menu).waitFor({ timeout: 3000 });
      await page.touchscreen.tap(x, y);
      await page.locator(menu).waitFor({ state: "hidden", timeout: 3000 });
      // a mouse's press opens it, and its click leaves it open
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.locator(menu).waitFor({ timeout: 3000 });
      await page.mouse.up();
      await page.waitForTimeout(400);
      assert.ok(await page.locator(menu).isVisible(), `${menu} after a mouse's click`);
      await page.keyboard.press("Escape");
      await page.locator(menu).waitFor({ state: "hidden", timeout: 3000 });
    }
  }, { hasTouch: true }));

  // Android often calls a double tap's second click a first
  for (const button of ["cancel", "ok"]) for (const counted of [true, false]) test(`a double ${counted ? "click" : "tap, uncounted,"} on a sheet's ${button} opens nothing beneath, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await start(page);
    await toList(page);
    await page.click(".boards-list li .edit");
    await page.click('[data-act="rename-board"]');
    // the press that follows is none of the menu's
    await page.waitForTimeout(600);
    const at = await middle(page.locator(`[data-sheet="${button}"]`));
    const row = page.locator(".boards-list .open", { hasText: "Sample" });
    // the list moved to have the board's row under the button
    await page.locator(".boards-groups").evaluate((list, by) => void (list.style.translate = `0 ${by}px`), at.y - (await middle(row)).y);
    if (counted) await page.mouse.dblclick(at.x, at.y);
    else {
      await page.mouse.click(at.x, at.y);
      await page.mouse.click(at.x, at.y);
    }
    await page.locator("#sheet").waitFor({ state: "hidden" });
    assert.equal(await screen(page), "boards");
    await page.waitForTimeout(600);
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => document.body.dataset.screen === "board");
  }, NARROW));
}
