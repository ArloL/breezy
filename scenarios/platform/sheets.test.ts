// What the app's sheets do with Enter, an empty answer and a refused name, in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES } from "./page.ts";
import { parseInvite } from "../../web/sync/crypto.ts";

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
const hidden = (page: Page) => page.evaluate(() => document.getElementById("sheet")!.hidden);
/** A button that asks `sheet`, and keeps the answer. */
const asker = (page: Page, sheet: object) => page.evaluate((sheet) => {
  const b = document.body.appendChild(document.createElement("button"));
  b.id = "asker";
  b.style.cssText = "position: fixed; z-index: 1; left: 0; top: 0";
  b.onclick = async () => {
    const { ask } = (await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts");
    document.body.dataset.answer = JSON.stringify(await ask(sheet as Parameters<typeof ask>[0]));
  };
}, sheet);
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
    assert.equal(await page.textContent("#sheet .sheet-message"), "Type your server’s address.");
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
    await page.click('.boards-top [data-act="more"]');
    await page.click('[data-act="new-space"]');
    await page.locator("#sheet input").fill("Mine");
    await page.keyboard.press("Enter");
    await asks(page, "Server");
    assert.equal(await page.inputValue("#sheet input"), "https://localhost:9/sync.php");
  }));

  test(`only Cancel or Esc refuses an invite: not a double click on its row, nor a click beside, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const site = new URL("/", page.url()).href;
    await page.goto("about:blank");
    await page.goto(site + invite);
    await asks(page, "Your Name");
    await page.locator("#sheet input").fill("Me");
    await page.keyboard.press("Enter");
    await asks(page, /^Join/);
    await page.reload();
    await loaded(page);
    const row = (await page.locator(".boards-list .join").boundingBox())!;
    await page.mouse.click(row.x + 20, row.y + row.height / 2);
    await asks(page, /^Join/);
    await page.mouse.click(row.x + 20, row.y + row.height / 2);
    await page.waitForTimeout(600);
    await page.mouse.click(5, 5);
    await page.waitForTimeout(100);
    assert.match((await title(page))!, /^Join/);
    await page.click('#sheet [data-sheet="cancel"]');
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

  test(`the Home Screen app's strip behind the clock is repainted as a sheet goes, cancelled, answered or put away, in ${engine}`, () => open(engine, "?demo", async (page) => {
    // sheet.ts asks at each sheet's end; the strip itself shows only on an iPhone
    await page.evaluate(() => {
      Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
      const seen: string[] = ((globalThis as { blocks?: string[] }).blocks = []);
      new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => seen.push(`${(n as HTMLElement).style.height}, sheet ${document.getElementById("sheet")!.hidden ? "gone" : "up"}`)))).observe(document.body, { childList: true });
    });
    const blocks = () => page.evaluate(() => (globalThis as { blocks?: string[] }).blocks!.splice(0));
    const ask = () => page.evaluate(async () => {
      const { ask } = (await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts");
      void ask({ title: "New Board", value: "Plan" });
    });
    for (const button of ["cancel", "ok"]) {
      await ask();
      assert.deepEqual(await blocks(), []);
      await page.click(`#sheet [data-sheet="${button}"]`);
      assert.deepEqual(await blocks(), ["60px, sheet gone"], button);
    }
    await ask();
    await page.evaluate(async () => ((await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts")).putAway());
    assert.deepEqual(await blocks(), ["60px, sheet gone"], "put away");
  }));

  test(`a held Enter doesn't answer the sheet it opened, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await asker(page, { title: "Move?", ok: "Move" });
    await page.focus("#asker");
    await page.keyboard.down("Enter");
    await asks(page, "Move\\?");
    await page.keyboard.down("Enter");
    await page.waitForTimeout(100);
    await page.keyboard.up("Enter");
    assert.equal(await hidden(page), false);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("sheet")!.hidden, undefined, { timeout: 1500 });
  }));

  test(`a sheet put away leaves no keys behind: a held Enter is the page's again, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const site = new URL("/", page.url()).href;
    await page.goto(site);
    await loaded(page);
    // as one of the version before has them, which is asked with a sheet
    await page.evaluate(async () => ((await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts")).saveState("owner", "1:before"));
    const other = await page.context().newPage();
    await other.goto(site);
    await asks(other, "Breezy is open in another tab");
    await other.click('#sheet [data-sheet="ok"]');
    await other.waitForFunction(() => document.getElementById("sheet")!.hidden && document.querySelector(".boards-list .new"));
    await other.waitForTimeout(200);
    assert.equal(await hidden(other), true);
    assert.equal(await other.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true }))), true);
  }));

  test(`Share Invite's text holds the link, with no url beside it, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.addInitScript(() => (navigator.share = async (data) => void (document.body.dataset.shared = JSON.stringify(data))));
    const site = new URL("/", page.url()).href;
    await page.goto("about:blank");
    await page.goto(site + invite);
    await asks(page, "Your Name");
    await page.locator("#sheet input").fill("Me");
    await page.keyboard.press("Enter");
    await asks(page, /^Join/);
    await page.keyboard.press("Enter");
    await page.click(".boards-group header .edit");
    await page.click('[data-act="share"]');
    const shared = await page.waitForFunction(() => document.body.dataset.shared).then((h) => h.jsonValue());
    const { text, url } = JSON.parse(shared!) as ShareData;
    assert.equal(url, undefined);
    assert.equal(parseInvite(text!)?.space, "A".repeat(22));
  }));

  test(`a board's dots open a menu of Open in New Tab, Rename and Delete, the last two each with its own sheet, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await page.click(".boards-list li .edit");
    assert.deepEqual(await page.locator(".menu.board button:visible").allTextContents(), ["Open in New Tab", "Rename Board", "Delete Board"]);
    await page.click('[data-act="rename-board"]');
    await asks(page, "Rename Board");
    assert.deepEqual(await page.locator("#sheet button:visible").allTextContents(), ["Cancel", "Rename"]);
    await page.click('#sheet [data-sheet="cancel"]');
    await page.click(".boards-list li .edit");
    await page.click('[data-act="delete-board"]');
    await asks(page, /^Delete/);
    assert.match((await page.textContent("#sheet .sheet-message"))!, /can’t be undone/);
  }));

  test(`Enter and Space on a list's dots open its menu, whose entries keys pick, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const site = new URL("/", page.url()).href;
    await page.goto("about:blank");
    await page.goto(site + invite);
    await asks(page, "Your Name");
    await page.locator("#sheet input").fill("Me");
    await page.keyboard.press("Enter");
    await asks(page, /^Join/);
    await page.keyboard.press("Enter");
    await page.click(".boards-list .new");
    await page.locator("#sheet input").fill("Plans");
    await page.keyboard.press("Enter");
    const focused = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.act);
    for (const [dots, key, first, rename, asked] of [
      ['.boards-list li .edit', "Enter", "open-tab", "rename-board", "Rename Board"],
      ['.boards-list li .edit', "Space", "open-tab", "rename-board", "Rename Board"],
      ['.boards-group header .edit', "Enter", "rename-space", "rename-space", "Rename Space"],
    ] as const) {
      await page.locator(dots).first().press(key);
      assert.equal(await focused(), first);
      await page.locator(`[data-act="${rename}"]`).press("Enter");
      await asks(page, asked);
      await page.keyboard.press("Escape");
    }
    await page.locator(".boards-list li .edit").first().press("Enter");
    await page.locator('[data-act="delete-board"]').press("Enter");
    await asks(page, /^Delete/);
  }));

  test(`a red button chosen by keys takes no second Enter, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.evaluate(async () => {
      const { ask } = (await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts");
      void ask({ title: "Delete?", ok: null, danger: "Delete" }).then(() => ask({ title: "Really?", ok: null, danger: "Delete" }));
    });
    await page.focus('#sheet [data-sheet="danger"]');
    await page.keyboard.press("Enter");
    await asks(page, "Really\\?");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(100);
    assert.equal(await title(page), "Really?");
  }));

  test(`a report without a space says so, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await page.click('.boards-top [data-act="more"]');
    await page.click('[data-act="report"]');
    await asks(page, "Not Sent");
    assert.match((await page.textContent("#sheet .sheet-message"))!, /aren’t in a space/);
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
