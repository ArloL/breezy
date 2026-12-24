// What the app's sheets do with Enter, an empty answer and a refused name, in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES } from "./page.ts";

const open = demo();

const title = (page: Page) => page.evaluate(() => document.querySelector("#sheet:not([hidden]) .sheet-title")?.textContent ?? null);
const asks = (page: Page, want: string | RegExp) => page.waitForFunction(([source]) => new RegExp(source!).test(document.querySelector("#sheet:not([hidden]) .sheet-title")?.textContent ?? ""), [typeof want === "string" ? `^${want}$` : want.source], { timeout: 3000 });
const loaded = (page: Page) => page.waitForFunction(() => document.querySelector(".boards-list .new"));
/** OK and Enter on the field as it is, then on blanks: the sheet stays. */
async function stays(page: Page, want: string) {
  for (const value of ["", "  "]) {
    await page.locator("#sheet input").fill(value);
    await page.click('#sheet [data-sheet="ok"]');
    await page.locator("#sheet input").press("Enter");
    await page.waitForTimeout(100);
    assert.equal(await title(page), want);
  }
}
const invite = `#join=${Buffer.from(JSON.stringify({ name: "Home", secret: "A".repeat(43), server: "https://localhost:9/sync.php", space: "A".repeat(22) })).toString("base64url")}`;

for (const engine of ENGINES) {
  test(`a sheet whose answer is needed stays on an empty one, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await page.click(".boards-list .new");
    await asks(page, "New Board");
    await stays(page, "New Board");
    await page.click('#sheet [data-sheet="cancel"]');
    await page.click('.boards-top [data-act="more"]');
    await page.click('[data-act="new-space"]');
    await asks(page, "Your Name");
    await stays(page, "Your Name");
    await page.locator("#sheet input").fill("Me");
    await page.keyboard.press("Enter");
    await asks(page, "New Space");
    await stays(page, "New Space");
    await page.locator("#sheet input").fill("Home");
    await page.keyboard.press("Enter");
    await asks(page, "Server");
    await stays(page, "Server");
  }));

  test(`an invite whose name was refused stays on the list, and Enter joins it, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const site = new URL("/", page.url()).href;
    await page.goto("about:blank");
    await page.goto(site + invite);
    await asks(page, "Your Name");
    await page.click('#sheet [data-sheet="cancel"]');
    await page.reload();
    await loaded(page);
    await page.click("text=Join “Home”");
    await asks(page, "Your Name");
    await page.locator("#sheet input").fill("Me");
    await page.keyboard.press("Enter");
    await asks(page, /^Join “Home” on localhost\?$/);
    await page.waitForTimeout(200);
    assert.match((await title(page))!, /^Join/, "the name's Enter doesn't answer the next question");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".boards-group h2 >> text=Home", { timeout: 3000 });
    assert.equal(await title(page), null);
    assert.equal(await page.locator(".boards-list .join").count(), 0);
  }));

  test(`an invite refused at Join is offered no more, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const site = new URL("/", page.url()).href;
    await page.goto("about:blank");
    await page.goto(site + invite);
    await asks(page, "Your Name");
    await page.locator("#sheet input").fill("Me");
    await page.keyboard.press("Enter");
    await asks(page, /^Join/);
    await page.keyboard.press("Escape");
    await page.reload();
    await loaded(page);
    assert.equal(await page.locator(".boards-list .join").count(), 0);
  }));

  test(`Enter presses OK on a sheet without a field, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.evaluate(async () => {
      const { ask } = (await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts");
      void ask({ title: "Join?", ok: "Join" });
    });
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("sheet")!.hidden, undefined, { timeout: 1500 });
  }));

  test(`Enter doesn't delete, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.evaluate(async () => {
      const { ask } = (await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts");
      void ask({ title: "Delete?", ok: null, danger: "Delete" }).then((r) => (document.body.dataset.answer = JSON.stringify(r)));
    });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    assert.equal(await title(page), "Delete?");
  }));
}
