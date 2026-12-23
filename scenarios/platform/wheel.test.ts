// A wheel's pan with ⇧ (docs/platform-expectations.md, E2), in headless Chromium, Firefox and WebKit on Linux and macOS: the wheel
// events are Playwright's, which no system has turned sideways.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES, still } from "./page.ts";

// Firefox's setting off the Mac: a ⇧-wheel scrolls sideways, its delta left upright for the page
const open = demo({ firefoxUserPrefs: { "mousewheel.with_shift.action": 4 } });
const LINUX = { userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:152.0) Gecko/20100101 Firefox/152.0" };

async function panned(page: Page, turn: () => Promise<void>) {
  const at = () => page.evaluate(() => { const m = new DOMMatrix(document.querySelector<HTMLElement>(".world")!.style.transform); return { x: m.e, y: m.f }; });
  const from = await at();
  await page.mouse.move(600, 700);
  await turn();
  await page.waitForFunction((from) => { const m = new DOMMatrix(document.querySelector<HTMLElement>(".world")!.style.transform); return m.e !== from.x || m.f !== from.y; }, from);
  await still(page);
  const to = await at();
  return { x: Math.round(to.x - from.x), y: Math.round(to.y - from.y) };
}

for (const engine of ENGINES) test(`E2 a wheel pans up and down, a sideways one sideways, in ${engine}`, () => open(engine, "?demo", async (page) => {
  assert.deepEqual(await panned(page, () => page.mouse.wheel(0, 40)), { x: 0, y: -40 });
  // what macOS makes of a ⇧-wheel
  await page.keyboard.down("Shift");
  assert.deepEqual(await panned(page, () => page.mouse.wheel(40, 0)), { x: -40, y: 0 });
}));

test("E2 a ⇧-wheel pans sideways in Firefox as it is off the Mac", () => open("firefox", "?demo", async (page) => {
  await page.keyboard.down("Shift");
  assert.deepEqual(await panned(page, () => page.mouse.wheel(0, 40)), { x: -40, y: 0 });
}, LINUX));
