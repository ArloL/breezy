// What the keys do in a card and on the board (docs/platform-expectations.md, D1, D3, D9, D10 and D13), in headless
// Chromium, Firefox and WebKit on macOS, with the keys' own editing as Playwright has each browser do it.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, editor, ENGINES, ends, middleOf, selected, TEXT } from "./page.ts";

const open = demo({ firefoxUserPrefs: { "accessibility.typeaheadfind": true, "accessibility.typeaheadfind.enablesound": false } });
const [TITLE, BODY] = TEXT.split("\n") as [string, string];

async function press(page: Page, ...keys: string[]) {
  for (const key of keys) await page.keyboard.press(key);
}

for (const engine of ENGINES) {
  test(`D1 ⌥, ⌘ and their ⇧ move and select by word, line and document, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    for (const [key, at] of [
      ["Alt+ArrowLeft", TEXT.length - "budget".length],
      ["Meta+ArrowLeft", TITLE.length + 1],
      ["Meta+ArrowRight", TEXT.length],
      ["Meta+ArrowUp", 0],
      ["Alt+ArrowRight", "Plan".length],
      ["Meta+ArrowRight", TITLE.length],
      ["Meta+ArrowDown", TEXT.length],
    ] as const) {
      await page.keyboard.press(key);
      assert.equal((await editor(page)).at, at, key);
    }
    for (const [key, text] of [["Alt+Shift+ArrowLeft", "budget"], ["Meta+Shift+ArrowLeft", BODY], ["Meta+Shift+ArrowUp", TEXT]] as const) {
      await page.keyboard.press(key);
      assert.equal(await selected(page), text, key);
    }
  }));

  test(`D3 ⌥⌫, ⌘⌫, ⌥⌦ and ⌦ delete a word, a line's start, a word and a character ahead, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await press(page, "Alt+Backspace");
    assert.equal((await editor(page)).text, `${TITLE}\nVenue, dates, `);
    await press(page, "Meta+ArrowUp", "Delete", "Alt+Delete");
    assert.equal((await editor(page)).text, " the offsite\nVenue, dates, ");
    await press(page, "Meta+ArrowRight", "Meta+Backspace");
    assert.equal((await editor(page)).text, "\nVenue, dates, ");
    await page.keyboard.type("Trip");
    assert.equal(await ends(page), "Trip\nVenue, dates,");
  }));

  // an empty last line keeps the caret, whichever way it was emptied
  for (const [what, keys] of [
    ["⌘⌫", ["Meta+Backspace"]],
    ["⌫ over its selection", ["Meta+Shift+ArrowLeft", "Backspace"]],
    ["⌦ over its selection", ["Meta+Shift+ArrowLeft", "Delete"]],
    ["a cut", ["Meta+Shift+ArrowLeft", "Meta+x"]],
    ["typing over it", ["Meta+Shift+ArrowLeft"]],
  ] as const) {
    test(`D3 the last line of a card and of notes stays a line of its own after ${what}, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
      for (const above of [TITLE, `${TITLE}\nVenue`, "notes"]) {
        if (above === "notes") await press(page, "Tab");
        await press(page, "Meta+a");
        for (const [i, line] of `${above}\nlast`.split("\n").entries()) {
          if (i) await press(page, "Enter");
          await page.keyboard.type(line);
        }
        // over and back, which draws the text without the newline that typing leaves after a last line
        await press(page, "Tab", "Tab", ...keys);
        if (what !== "typing over it") assert.deepEqual([(await editor(page)).text, (await editor(page)).at], [`${above}\n`, above.length + 1], "emptied");
        await page.keyboard.type("xy");
        assert.deepEqual([(await editor(page)).text, (await editor(page)).at], [`${above}\nxy`, above.length + 3], "typed into");
      }
      assert.equal(await ends(page), `${TITLE}\nVenue\nxy`);
    }));
  }

  test(`D3 ⌫ and ⌦ take one empty last line of a card and of notes at a time, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    const state = async () => { const { text, at } = await editor(page); return [text, at]; };
    for (const side of ["front", "notes"]) {
      if (side === "notes") await press(page, "Tab");
      for (const key of ["Backspace", "Delete"]) {
        await press(page, "Meta+a");
        await page.keyboard.type("a");
        await press(page, "Enter", "Enter", "Enter");
        if (key === "Delete") await press(page, "Meta+ArrowUp", "Meta+ArrowRight");
        for (const text of ["a\n\n\n", "a\n\n", "a\n", "a"]) {
          assert.deepEqual(await state(), [text, key === "Delete" ? 1 : text.length], `${side}, ${key}`);
          await press(page, key);
        }
        assert.deepEqual(await state(), key === "Delete" ? ["a", 1] : ["", 0], `${side}, ${key}, at the end`);
      }
    }
  }));

  test(`D13 Tab turns a card being edited over and back, and types no tab, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await press(page, "Tab");
    assert.equal((await editor(page)).kind, "notes");
    await page.keyboard.type("note");
    await press(page, "Tab");
    assert.deepEqual([(await editor(page)).kind, (await editor(page)).text], ["front", TEXT]);
    assert.equal(await ends(page), TEXT);
  }));

  test(`D13 the empty last lines of a card and of notes are there after Tab and back, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    for (const side of ["front", "notes"]) {
      if (side === "notes") await press(page, "Tab");
      await press(page, "Meta+a");
      await page.keyboard.type("a");
      await press(page, "Enter", "Enter", "Enter", "Tab", "Tab");
      for (const text of ["a\n\n\n", "a\n\n", "a\n", "a"]) {
        assert.deepEqual([(await editor(page)).text, (await editor(page)).at], [text, text.length], side);
        await press(page, "Backspace");
      }
    }
  }));

  test(`D9 the browser's own shortcuts are left to it, on the board and in an editor, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await page.evaluate(() => {
      const w = window as unknown as { taken: string[] };
      w.taken = [];
      addEventListener("keydown", (e) => e.defaultPrevented && w.taken.push(e.key));
    });
    const taken = () => page.evaluate(() => (window as unknown as { taken: string[] }).taken.splice(0));
    // made in the page, so that none closes it: a new, reopened and closed tab or window, the address bar, reload,
    // history, bookmark, print, save, open, quit, hide, minimize, a tab by its number and the developer tools
    const send = () => page.evaluate(() => {
      for (const key of ["t", "T", "w", "W", "n", "N", "l", "r", "R", "y", "[", "]", "d", "p", "s", "o", "q", "h", "m", "1", "5", "9", "ArrowLeft", "ArrowRight"])
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : "", metaKey: true, shiftKey: /^[A-Z]$/.test(key), bubbles: true, cancelable: true }));
      for (const key of ["i", "j", "c", "u"]) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, metaKey: true, altKey: true, bubbles: true, cancelable: true }));
      for (const key of ["F5", "F11", "F12"]) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
    });
    await send();
    assert.deepEqual(await taken(), [], "in an editor");
    await ends(page);
    await taken();
    await send();
    assert.deepEqual(await taken(), [], "on the board");
    // the same listener sees what the app does take
    await press(page, "Meta+f");
    assert.deepEqual(await taken(), ["f"]);
  }));
}

test("D10 the board's keys are the board's in a Firefox that finds as one types", () => open("firefox", "?demo=edit", async (page) => {
  await ends(page);
  // without the board's keys, the letter finds
  await page.evaluate(() => addEventListener("keydown", (e) => document.title === "find" && e.stopImmediatePropagation(), true));
  await page.evaluate(() => void (document.title = "find"));
  await page.keyboard.press("l");
  await page.waitForFunction(() => /^l$/i.test(getSelection()!.toString()));
  await page.keyboard.press("Escape");
  await page.evaluate(() => { document.title = ""; getSelection()!.removeAllRanges(); });
  const at = await middleOf(page, TITLE);
  await page.mouse.click(at.x, at.y);
  // the board as drawn: the card's colour and side, and the lanes
  const drawn = () => page.evaluate(() => document.querySelector(".world")!.innerHTML);
  for (const key of ["3", "Space", "l"]) {
    const before = await drawn();
    await page.keyboard.press(key);
    // longer than Firefox takes to find
    await page.waitForTimeout(150);
    assert.notEqual(await drawn(), before, `${key} did nothing`);
    assert.equal(await page.evaluate(() => getSelection()!.toString()), "", `${key} found text`);
  }
}));
