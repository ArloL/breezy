// A page whose database never opens, as Chrome on Android left one now and then (#419), in headless Chromium.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demo } from "./page.ts";

const open = demo();
/** How the page came, and the sheet it shows. */
const now = () => ({ came: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).type, sheet: document.querySelector("#sheet:not([hidden]) .sheet-title")?.textContent ?? null });

for (const heals of [true, false])
  test(`a page whose database does not open loads again once, and ${heals ? "shows its boards" : "then says so"}`, () => open("chromium", "?demo", async (page) => {
    const site = new URL("/", page.url()).href;
    await page.addInitScript((heals) => {
      const came = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
      if (!heals || came !== "reload") IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest;
    }, heals);
    await page.goto("about:blank");
    await page.goto(`${site}#kept`);
    await page.waitForSelector(heals ? ".boards-list .open" : "#sheet:not([hidden])", { timeout: 20_000 });
    assert.deepEqual(await page.evaluate(now), { came: "reload", sheet: heals ? null : "Boards haven’t loaded yet" });
    assert.equal(new URL(page.url()).hash, "#kept", "an invite's link is still there to be read");
  }));
