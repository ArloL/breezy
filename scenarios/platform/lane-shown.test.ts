// The lane a new card goes into, named beside the + before it is pressed (F6), in headless Chromium, Firefox and WebKit:
// it follows the board, a screen reader hears it with the +, and + → Card puts the card there.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES, press } from "./page.ts";

const open = demo();
const ADD = '[data-act="add"]', INTO = "#into";

/** Waits until the name beside the + is `name`; null for nothing there. */
const shows = (page: Page, name: string | null) => page.waitForFunction(([sel, name]) => {
  const e = document.querySelector<HTMLElement>(sel!)!;
  return name === null ? !e.getClientRects().length : e.getClientRects().length > 0 && e.querySelector("b")!.textContent === name;
}, [INTO, name] as const, { timeout: 3000 });

/** Pans the board by a wheel, `x` px to the right. */
const pan = async (page: Page, x: number) => {
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(x, 0);
};

/** The lanes the card being written lies in, by its middle on the screen. */
const cardIn = (page: Page) => page.evaluate(() => {
  const r = document.querySelector(".card.editing")!.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
  return [...document.querySelectorAll(".lane")].filter((l) => {
    const q = l.getBoundingClientRect();
    return x > q.x && x < q.right && y > q.y && y < q.bottom;
  }).map((l) => l.querySelector(".title")!.textContent);
});

const PHONE = { hasTouch: true, viewport: { width: 375, height: 740 } };

/** A finger pans `x` px from `at`: Chromium's own touch; WebKit has none to drag with, so pointer events to what is hit there. */
async function drag(page: Page, engine: string, at: { x: number; y: number }, x: number) {
  const steps = Array.from({ length: 11 }, (_, i) => ({ x: at.x + x * i / 10, y: at.y }));
  if (engine === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    for (const [i, p] of steps.entries()) await cdp.send("Input.dispatchTouchEvent", { type: i ? "touchMove" : "touchStart", touchPoints: [p] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else await page.evaluate((steps) => {
    const on = document.elementFromPoint(steps[0]!.x, steps[0]!.y)!;
    const send = (type: string, p: { x: number; y: number }) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: p.x, clientY: p.y }));
    send("pointerdown", steps[0]!);
    for (const p of steps.slice(1)) send("pointermove", p);
    send("pointerup", steps.at(-1)!);
  }, steps);
}

for (const engine of ENGINES) {
  test(`beside the + stands the lane its card goes into, as the board is panned, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await shows(page, "Doing");
    await pan(page, 200);
    await shows(page, "Done");
    await page.click(ADD);
    await page.click('[data-act="new-card"]');
    assert.deepEqual(await cardIn(page), ["Done"]);
  }));

  test(`on a phone too, whole on the screen, clear of the +, and a tap on it opens no menu, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await shows(page, "To do");
    const [into, plus] = await Promise.all([INTO, ADD].map(async (s) => (await page.locator(s).boundingBox())!));
    assert.ok(into!.x >= plus!.x + plus!.width && into!.x + into!.width <= 375 && into!.y + into!.height <= 740, JSON.stringify([into, plus]));
    await page.touchscreen.tap(into!.x + into!.width - 8, into!.y + into!.height / 2);
    assert.ok(await page.locator(".add .menu").isHidden());
    await page.tap(ADD);
    await page.tap('[data-act="new-card"]');
    assert.deepEqual(await cardIn(page), ["To do"]);
  }, PHONE));

  if (engine !== "firefox") test(`a pan begun on it moves the board and opens no menu, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await shows(page, "To do");
    const r = (await page.locator(INTO).boundingBox())!, camera = () => page.locator(".world").evaluate((w) => w.style.transform);
    const before = await camera();
    await drag(page, engine, { x: r.x + r.width / 2, y: r.y + r.height / 2 }, -150);
    await page.waitForFunction((was) => document.querySelector<HTMLElement>(".world")!.style.transform !== was, before, { timeout: 3000 });
    assert.ok(await page.locator(".add .menu").isHidden());
  }, PHONE));

  test(`it goes with the lane to the one beside, and nothing stands there with none, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const remove = async (id: string) => {
      const header = (await page.locator(`[data-id="${id}"] .header`).boundingBox())!;
      await page.mouse.click(header.x + 8, header.y + 8);
      await page.keyboard.press("Backspace");
    };
    await shows(page, "Doing");
    await remove("l-doing");
    await shows(page, "Done");
    await remove("l-done");
    await shows(page, null);
    await press(page, "Meta+z");
    await page.keyboard.press("Escape");
    await shows(page, "Done");
    await press(page, "Meta+z");
    await page.keyboard.press("Escape");
    await shows(page, "Doing");
  }));
}

test("a screen reader hears the lane after the +'s name", () => open("chromium", "?demo", async (page) => {
  await shows(page, "Doing");
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const add = nodes.find((n) => n.role?.value === "button" && n.name?.value === "Add");
  assert.equal(add?.description?.value, "New card in Doing");
}));

for (const [what, title, name] of [["no name", " ", "unnamed lane"], ["a long name", "Everything we still want to talk about in the summer", "Everything we still want to talk about in the summer"]] as const) {
  test(`a lane with ${what} is told and whole on a phone's screen`, () => open("chromium", "?demo", async (page) => {
    await page.route("**/sample.js", async (r) => {
      const js = await (await r.fetch()).text();
      await r.fulfill({ contentType: "text/javascript", body: js.replace('"To do"', JSON.stringify(title)) });
    });
    await page.reload();
    await shows(page, name);
    const into = (await page.locator(INTO).boundingBox())!;
    assert.ok(into.x + into.width <= 375 && into.y + into.height <= 740 && into.height < 50, JSON.stringify(into));
  }, PHONE));
}
