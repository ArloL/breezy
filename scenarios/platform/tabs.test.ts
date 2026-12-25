// Two tabs of a computer's browser: a board opened in another one, and each with its own board, place and drawer.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { ENGINES } from "./page.ts";
import { alike, loaded, move, open, pick, rested } from "./left.ts";
import { onMac } from "../../web/keys.ts";

const each = (name: string, body: (page: Page) => Promise<void>) => {
  for (const engine of ENGINES) test(`${name}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await body(page);
  }));
};
/** Goes to `page`'s tab, which has the boards then. */
const here = async (page: Page) => {
  await loaded(page);
  // its window gets the focus, which headless pages all have
  await page.evaluate(() => void dispatchEvent(new Event("focus")));
};
/** Loads `page` again, whose boards the other tab may have by then. */
const again = async (page: Page) => {
  await page.reload();
  await here(page);
};
const titled = (page: Page, title: string) => page.waitForFunction((t) => document.title === `${t} – Breezy`, title);
const add = async (page: Page, title: string) => {
  await page.click("button.new");
  await page.fill("#sheet input", title);
  await page.keyboard.press("Enter");
  await titled(page, title);
  // a click as near the last, at once after a sheet, is taken for one meant for the sheet
  await page.waitForTimeout(600);
};
const drawer = (page: Page) => page.evaluate(() => document.body.dataset.drawer);
const toggle = (page: Page) => page.click('#top [data-act="boards"]');
const row = (page: Page, title: string) => page.locator(".boards-list .open", { hasText: title });
/** The tab that `act` has the browser open. */
const opened = async (page: Page, act: () => Promise<unknown>) => {
  const [tab] = await Promise.all([page.context().waitForEvent("page"), act()]);
  tab.setDefaultTimeout(10_000);
  await here(tab);
  return tab;
};

each("Open in New Tab, a ⌘-click, a middle click and a ⇧-click open a board in another tab, this one staying as it is", async (page) => {
  await pick(page, "Sample");
  await add(page, "Other");
  await pick(page, "Sample");
  const left = await move(page, 130, 90), address = page.url();
  const cmd = onMac(await page.evaluate(() => navigator.userAgent)) ? "Meta" as const : "Control" as const;
  const ways: [string, string[], (title: string) => Promise<unknown>][] = [
    ["the menu", ["Sample", "Other"], async (title) => (await page.getByLabel(`Rename, move or delete ${title}`).click(), page.click('[data-act="open-tab"]'))],
    ["⌘", ["Other"], (title) => row(page, title).click({ modifiers: [cmd] })],
    ["the middle button", ["Sample"], (title) => row(page, title).click({ button: "middle" })],
    ["⇧", ["Other"], (title) => row(page, title).click({ modifiers: ["Shift"] })],
  ];
  for (const [how, titles, way] of ways) for (const title of titles) {
    const tab = await opened(page, () => way(title));
    await titled(tab, title);
    if (title === "Sample") alike(await rested(tab), left, `${how}: at this tab's view`);
    assert.deepEqual([tab.url(), await tab.evaluate(() => [history.length, opener, Object.keys(localStorage).filter((k) => k.startsWith("breezy.next"))])], [address, [1, null, []]], how);
    await again(tab);
    await titled(tab, title);
    await here(page);
    await titled(page, "Sample");
    alike(await rested(page), left, `${how}: the tab it came from`);
    await tab.close();
  }
  assert.equal(page.context().pages().length, 1, "one tab each");
});

each("several boards opened at once come each in a tab of its own", async (page) => {
  const titles = ["One", "Two", "Three"], cmd = onMac(await page.evaluate(() => navigator.userAgent)) ? "Meta" as const : "Control" as const;
  for (const title of titles) await add(page, title);
  const tabs: Page[] = [];
  page.context().on("page", (p) => tabs.push(p));
  for (const title of titles) await row(page, title).click({ modifiers: [cmd] });
  for (let i = 0; i < 100 && tabs.length < 3; i++) await page.waitForTimeout(50);
  const seen: string[] = [];
  for (const tab of tabs) {
    await here(tab);
    seen.push((await tab.title()).replace(" – Breezy", ""));
  }
  assert.deepEqual(seen.sort(), [...titles].sort());
});

each("each tab keeps its place, zoom and drawer, over the other's use and a reload, and a duplicated one goes its own way", async (page) => {
  await pick(page, "Sample");
  const first = await move(page, 130, 90);
  // a place is kept each second
  await page.waitForTimeout(1100);
  // a page of the same site opened with an opener has a copy of its sessionStorage, as a duplicated tab
  const other = await opened(page, () => page.evaluate(() => void window.open(location.href)));
  alike(await rested(other), first, "a copy");
  const second = await move(other, -90, 60);
  await toggle(other);
  const hidden = await rested(other);
  for (let i = 0; i < 2; i++) {
    await here(page);
    alike(await rested(page), first, `the first tab, round ${i}`);
    assert.equal(await drawer(page), "open");
    await here(other);
    alike(await rested(other), hidden, `the second tab, round ${i}`);
    assert.equal(await drawer(other), "closed");
    await again(page);
    alike(await rested(page), first, `the first tab loaded again, round ${i}`);
    assert.equal(await drawer(page), "open");
    await again(other);
    alike(await rested(other), hidden, `the second tab loaded again, round ${i}`);
    assert.equal(await drawer(other), "closed");
  }
  // the device's last
  const third = await page.context().newPage();
  await third.goto(page.url());
  await here(third);
  alike(await rested(third), hidden, "a new tab");
  assert.equal(await drawer(third), "closed");
  await toggle(third);
  alike(await rested(third), second, "a new tab, its drawer opened");
});

each("where there is no drawer, a board's menu has no Open in New Tab and a ⇧-click opens it here", async (page) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await page.click(".boards-list li .edit");
  assert.deepEqual(await page.locator(".menu.board button:visible").allTextContents(), ["Rename Board", "Delete Board"]);
  await page.keyboard.press("Escape");
  await page.locator(".menu.board").waitFor({ state: "hidden" });
  await row(page, "Sample").click({ modifiers: ["Shift"] });
  await titled(page, "Sample");
  assert.equal(page.context().pages().length, 1);
});
