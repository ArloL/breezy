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
/** The button or field that has the keyboard, by what it does. */
const focused = (page: Page) => page.evaluate(() => {
  const at = document.activeElement as HTMLElement | null;
  return at?.dataset.act ?? at?.dataset.sheet ?? at?.localName;
});
/** Has the keyboard come to `sel` as by Tab: WebKit's Tab passes buttons by unless Safari's settings say otherwise. */
const reach = async (page: Page, sel: string) => {
  await page.keyboard.press("Shift");
  await visible(page, sel).focus();
};
const ringed = (page: Page) => page.evaluate(() => {
  const s = getComputedStyle(document.activeElement!);
  return s.outlineStyle === "solid" && s.outlineWidth === "2px";
});
const shown = (page: Page, sel: string) => page.locator(sel).waitFor({ timeout: 3000 });
const gone = (page: Page, sel: string) => page.locator(sel).waitFor({ state: "hidden", timeout: 3000 });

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

  test(`F34 + opens by Enter and Space, arrows and Tab stay in its menu, and Esc goes back to it, in ${engine}`, () => open(engine, "?demo", async (page) => {
    for (const key of ["Enter", "Space"]) {
      await reach(page, '[data-act="add"]');
      await page.keyboard.press(key);
      await shown(page, ".add .menu");
      assert.equal(await focused(page), "new-card", key);
      assert.ok(await ringed(page), "a ring");
      for (const [move, to] of [["ArrowDown", "new-lane"], ["ArrowDown", "new-card"], ["ArrowUp", "new-lane"], ["Home", "new-card"], ["End", "new-lane"], ["Tab", "new-card"], ["Shift+Tab", "new-lane"]] as const) {
        await page.keyboard.press(move);
        assert.equal(await focused(page), to, move);
      }
      await page.keyboard.press("Escape");
      await gone(page, ".add .menu");
      assert.equal(await focused(page), "add");
      assert.ok(await ringed(page), "a ring on the way back");
    }
    // held, it picks nothing
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.waitForTimeout(100);
    await page.keyboard.up("Enter");
    assert.equal(await focused(page), "new-card");
    const cards = await page.locator(".cards > .card").count();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
    assert.equal(await page.locator(".cards > .card").count(), cards + 1);
  }));

  test(`F34 a sheet from ⋯ keeps Tab, and its end goes back to ⋯, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    for (const end of ["Escape", "Enter"]) {
      await reach(page, '#boards [data-act="more"]');
      await page.keyboard.press("Enter");
      assert.equal(await focused(page), "new-space");
      await page.locator('.menu.more [data-act="join"]').press("Space");
      await shown(page, "#sheet");
      assert.equal(await focused(page), "input");
      for (const [move, to] of [["Tab", "cancel"], ["Tab", "ok"], ["Tab", "input"], ["Shift+Tab", "ok"], ["Shift+Tab", "cancel"]] as const) {
        await page.keyboard.press(move);
        assert.equal(await focused(page), to, move);
      }
      await page.keyboard.press(end);
      await gone(page, "#sheet");
      assert.equal(await focused(page), "more", end);
    }
  }));

  test(`F34 a board renamed by keys has them on its dots again, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await reach(page, ".boards-list .edit");
    await page.keyboard.press("Enter");
    await page.locator('[data-act="rename-board"]').press("Enter");
    await page.fill("#sheet input", "Renamed");
    await page.keyboard.press("Enter");
    await page.locator(".boards-list .open", { hasText: "Renamed" }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement!.getAttribute("aria-label")), "Rename, move or delete Renamed");
  }));

  test(`F34 Find and the drawer's button act by keys, and Find goes back to its own, in ${engine}`, () => open(engine, "?demo", async (page) => {
    for (const end of ["Enter", "Escape"]) {
      await reach(page, '#top [data-act="search"]');
      await page.keyboard.press("Enter");
      await shown(page, "#find");
      assert.equal(await focused(page), "input");
      await reach(page, '[data-act="close-find"]');
      await page.keyboard.press(end);
      await gone(page, "#find");
      assert.equal(await focused(page), "search", end);
    }
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await page.click(".boards-list .open");
    await shown(page, ".card >> nth=0");
    for (const drawer of ["closed", "open"]) {
      await reach(page, '#top [data-act="boards"]');
      await page.keyboard.press(drawer === "open" ? "Space" : "Enter");
      await page.waitForFunction((d) => document.body.dataset.drawer === d, drawer, { timeout: 3000 });
      assert.equal(await focused(page), "boards");
    }
  }));

  test(`F34 a selected card's buttons act by keys once, and the board has its own keys on them and after, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const card = page.locator(`[data-id="${CARD}"]`), turned = () => card.evaluate((e) => e.classList.contains("turned"));
    await select(page);
    await reach(page, '[data-act="turn"]');
    await page.keyboard.press("Space");
    assert.ok(await turned(), "turned once");
    await page.keyboard.press("Space");
    assert.ok(!(await turned()), "and back");
    await reach(page, '[data-act="colours"]');
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.locator(`[data-id="${CARD}"] .sheet.c2, [data-id="${CARD}"].c2`).waitFor({ state: "attached", timeout: 3000 });
    assert.equal(await focused(page), "colours");
    await page.keyboard.press("3");
    await page.locator(`[data-id="${CARD}"] .sheet.c3, [data-id="${CARD}"].c3`).waitFor({ state: "attached", timeout: 3000 });
    await reach(page, '[data-act="delete"]');
    await page.keyboard.press("Enter");
    await card.waitFor({ state: "detached", timeout: 3000 });
    // the button is gone, and L the board's; undone until ↶ is grey, its keys are too
    await reach(page, '[data-act="undo"]');
    for (let i = 0; i < 6 && await page.locator('[data-act="undo"]').isEnabled(); i++) await page.keyboard.press("Enter");
    await card.waitFor({ timeout: 3000 });
    await page.keyboard.press("l");
    await page.waitForFunction(() => document.querySelector('.lanes [contenteditable="plaintext-only"]'), undefined, { timeout: 3000 });
  }));

  test(`F34 arrows go into a menu a mouse opened, and a click leaves no ring, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.click('#top [data-act="more"]');
    assert.equal(await focused(page), "body");
    await page.keyboard.press("ArrowUp");
    assert.equal(await focused(page), "looked-off");
    await page.mouse.click(600, 400);
    await gone(page, ".menu.more");
    assert.equal(await focused(page), "body");
  }));

  test(`no key reaches the board behind a sheet or a menu, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await page.click(".boards-list .open");
    await shown(page, ".card >> nth=0");
    const card = page.locator(`[data-id="${await page.locator(".card").first().getAttribute("data-id")}"]`);
    const drawer = await page.evaluate(() => document.body.dataset.drawer);
    if (drawer !== "open") await page.click('#top [data-act="boards"]');
    const board = () => page.evaluate(() => [...document.querySelectorAll(".card, .lanes > *")].map((e) => `${e.getAttribute("data-id")} ${e.className}`).join("\n"));
    const press = async () => {
      for (const key of ["Backspace", "Delete", "3", "Space", "l", "x", "ControlOrMeta+a", "ControlOrMeta+x"]) await page.keyboard.press(key);
    };
    const box = (await card.boundingBox())!;
    await page.mouse.click(box.x + 5, box.y + 5);
    await shown(page, ".card.selected");
    const was = await board();
    await page.click(".boards-list .edit");
    await page.click('[data-act="delete-board"]');
    await shown(page, "#sheet");
    await press();
    assert.equal(await board(), was, "behind the sheet");
    await page.keyboard.press("Escape");
    await gone(page, "#sheet");
    await page.click('#top [data-act="more"]');
    await press();
    assert.equal(await board(), was, "behind the menu");
    // Esc closes it, and the keys are the board's again
    await page.keyboard.press("Escape");
    await gone(page, ".menu.more");
    await page.keyboard.press("Backspace");
    await card.waitFor({ state: "detached", timeout: 3000 });
  }));

  test(`a board made by keys has them, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    await loaded(page);
    await page.click(".boards-list .open");
    await shown(page, ".card >> nth=0");
    if (await page.evaluate(() => document.body.dataset.drawer) !== "open") await page.click('#top [data-act="boards"]');
    await reach(page, ".boards-list .new");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Keyed");
    await page.keyboard.press("Enter");
    await gone(page, "#sheet");
    await gone(page, ".card >> nth=0");
    await page.keyboard.press("l");
    await page.waitForFunction(() => document.querySelector('.lanes [contenteditable="plaintext-only"]'), undefined, { timeout: 3000 });
  }));
}
