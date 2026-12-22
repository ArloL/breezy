// Text dragged in a card, and files and links dropped on the page (docs/platform-expectations.md, B6), in headless
// Chromium, Firefox and WebKit on macOS: Playwright's mouse has each drag its own selection, but nothing comes from or
// goes to another program.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, doubleClick, editor, ENGINES, ends, middleOf, selected, TEXT } from "./page.ts";

const open = demo();

/** Selects `word` by a double-click and drags it to `to`. */
async function drag(page: Page, word: string, to: { x: number; y: number }) {
  const from = await middleOf(page, word);
  await doubleClick(page, from);
  assert.equal(await selected(page), word);
  await page.evaluate(() => document.addEventListener("dragstart", () => void (document.body.dataset.dragged = ""), { once: true }));
  await page.mouse.down();
  // Chromium and WebKit on the Mac select anew if the mouse moves within 150 ms
  await page.waitForTimeout(250);
  await page.mouse.move(from.x + 4, from.y, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.waitForFunction(() => document.body.dataset.dragged !== undefined);
  await page.mouse.up();
}

for (const engine of ENGINES) {
  // Chromium and WebKit lift a space beside the word with it, and the newline before the line's first word, in any text
  for (const [word, words] of [["dates", /^dates ?Plan the offsite\nVenue, ?, budget$/], ["Venue", /^Venue ?Plan the offsite\n?, dates, budget$/]] as const)
    test(`B6 "${word}" dragged from a card's body into its title moves there, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
      const title = await middleOf(page, "Plan the offsite"), start = await page.locator(".card.editing .headline").boundingBox();
      await drag(page, word, { x: start!.x + 1, y: title.y });
      assert.match((await editor(page)).text, words);
      // D5: lifted and dropped is one step, as on the Mac
      await page.keyboard.press("ControlOrMeta+z");
      assert.equal((await editor(page)).text, TEXT);
      await page.keyboard.press("ControlOrMeta+Shift+z");
      assert.match(await ends(page), words);
    }));

  test(`B6 a word dragged out of a card onto the board stays in it, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    const url = page.url();
    await drag(page, "dates", { x: 700, y: 700 });
    assert.deepEqual([(await editor(page)).text, (await editor(page)).editing], [TEXT, true]);
    assert.equal(await ends(page), TEXT);
    assert.equal(page.url(), url);
  }));

  // events made in the page: no browser here drags a file in from outside
  test(`B6 a file or a link dropped on the board, or a file on an editor, is not the browser's to open, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    const left = (on: string, what: "file" | "link" | "text") => page.evaluate(([on, what]) => {
      const data = new DataTransfer();
      if (what === "file") data.items.add(new File(["x"], "x.txt", { type: "text/plain" }));
      else data.setData(what === "link" ? "text/uri-list" : "text/plain", "https://example.com/");
      return ["dragover", "drop"].filter((type) => document.querySelector(on!)!.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true })));
    }, [on, what]);
    for (const on of ["#board", "#bottom", ".card:not(.editing)"]) for (const what of ["file", "link"] as const) assert.deepEqual(await left(on, what), [], `${what} on ${on}`);
    assert.deepEqual(await left(".card.editing .front", "file"), [], "a file on the editor");
    assert.deepEqual(await left(".card.editing .front", "text"), ["dragover", "drop"], "text on the editor is its own");
  }));
}

test("B6 a file dropped on the board opens no tab, in chromium", () => open("chromium", "?demo=edit", async (page) => {
  const mouse = await page.context().newCDPSession(page), tabs: Page[] = [];
  page.context().on("page", (p) => tabs.push(p));
  for (const type of ["dragEnter", "dragOver", "drop"] as const)
    await mouse.send("Input.dispatchDragEvent", { type, x: 700, y: 700, data: { items: [], files: [import.meta.filename], dragOperationsMask: 1 } });
  // a tab took 100 ms at most
  await page.waitForTimeout(500);
  assert.equal(tabs.length, 0);
}));
