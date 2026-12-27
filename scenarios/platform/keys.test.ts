// What the keys do in a card and on the board (docs/platform-expectations.md, D1, D3, D9, D10 and D13), in headless
// Chromium, Firefox and WebKit, with the keys' own editing as Playwright has each browser do it: written as a Mac's and
// pressed as the machine's own (page.ts's `press`), on Linux Ctrl+←, Home, Ctrl+Home, Ctrl+⌫ and Ctrl+⇧⌫.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { onMac } from "../../web/keys.ts";
import { back, CARD, demo, doubleClick, editor, ends, ENGINES, MACOS, middleOf, needsMac, press, selected, still, TEXT } from "./page.ts";

const open = demo({ firefoxUserPrefs: { "accessibility.typeaheadfind": true, "accessibility.typeaheadfind.enablesound": false } });
const [TITLE, BODY] = TEXT.split("\n") as [string, string];

// WebKit deletes to a line's start by ⌘⌫ on macOS alone: off it no key of its does, where Chromium and Firefox take Ctrl+⇧⌫
const lineStartKey = (engine: string) => needsMac("WebKit has no key that deletes to a line's start elsewhere", engine === "webkit");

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
      await press(page, key);
      assert.equal((await editor(page)).at, at, key);
    }
    for (const [key, text] of [["Alt+Shift+ArrowLeft", "budget"], ["Meta+Shift+ArrowLeft", BODY], ["Meta+Shift+ArrowUp", TEXT]] as const) {
      await press(page, key);
      assert.equal(await selected(page), text, key);
    }
  }));

  test(`D3 ⌥⌫, ⌘⌫, ⌥⌦ and ⌦ delete a word, a line's start, a word and a character ahead, in ${engine}`, lineStartKey(engine), () => open(engine, "?demo=edit", async (page) => {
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
    test(`D3 the last line of a card and of notes stays a line of its own after ${what}, in ${engine}`, what === "⌘⌫" ? lineStartKey(engine) : {}, () => open(engine, "?demo=edit", async (page) => {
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
    // history, bookmark, print, save, open, quit, hide, minimize, a tab by its number and the developer tools; with the
    // key the page takes its commands by, ⌘ where it says it is on a Mac and Ctrl elsewhere, where Ctrl+Y is no
    // browser's history but Windows' redo, which the app takes
    const mod = onMac(await page.evaluate(() => navigator.userAgent)) ? "metaKey" : "ctrlKey";
    const send = () => page.evaluate((mod) => {
      for (const key of ["t", "T", "w", "W", "n", "N", "l", "r", "R", ...mod === "metaKey" ? ["y"] : [], "[", "]", "d", "p", "s", "o", "q", "h", "m", "1", "5", "9", "ArrowLeft", "ArrowRight"])
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : "", [mod]: true, shiftKey: /^[A-Z]$/.test(key), bubbles: true, cancelable: true }));
      for (const key of ["i", "j", "c", "u"]) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, [mod]: true, altKey: true, bubbles: true, cancelable: true }));
      for (const key of ["F5", "F11", "F12"]) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
    }, mod);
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

/** Selects the sample's first card with the mouse. */
async function clicked(page: Page) {
  const at = await middleOf(page, TITLE);
  await page.mouse.click(at.x, at.y);
  await page.waitForSelector(`[data-id="${CARD}"].selected`);
}

const textOf = (page: Page, id = CARD) => page.evaluate((id) => document.querySelector(`[data-id="${id}"] .front`)!.textContent, id);

for (const engine of ENGINES) {
  test(`R3 typing on a selected card writes at its end, no letter lost, and Undo takes it back, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await clicked(page);
    const lanes = await page.locator(".lane").count();
    await page.keyboard.type("lisa's 3 calls?");
    assert.equal((await editor(page)).text, `${TEXT}lisa's 3 calls?`);
    assert.equal(await page.locator(".lane").count(), lanes);
    assert.equal(await ends(page), `${TEXT}lisa's 3 calls?`);
    // Esc left it selected
    await page.keyboard.type("é/");
    assert.equal(await ends(page), `${TEXT}lisa's 3 calls?é/`);
    await press(page, "Meta+z");
    await press(page, "Meta+z");
    await page.waitForFunction(([id, text]) => document.querySelector(`[data-id="${id}"] .front`)!.textContent === text, [CARD, TEXT]);
    // held
    for (let i = 0; i < 3; i++) await page.keyboard.down("x");
    await page.keyboard.up("x");
    assert.equal(await ends(page), `${TEXT}xxx`);
  }));

  test(`R3 digits and spaces typed on a selected card are its text, front and back, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await clicked(page);
    await page.keyboard.type("14:30 Hamburg ");
    assert.equal((await editor(page)).text, `${TEXT}14:30 Hamburg `);
    await press(page, "Escape", "Space");
    await page.waitForSelector(`[data-id="${CARD}"].turned`);
    await page.keyboard.type("2 pm ");
    const { kind, text } = await editor(page);
    assert.equal(kind, "notes");
    assert.ok(text.endsWith("2 pm "), text);
    assert.equal(await page.locator(`[data-id="${CARD}"].turned`).count(), 1);
  }));

  test(`R3 with several cards or a lane selected letters do nothing, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await clicked(page);
    await press(page, "Meta+a");
    await still(page);
    const drawn = () => page.evaluate(() => document.querySelector(".world")!.innerHTML), before = await drawn();
    await page.keyboard.type("lab36");
    await page.waitForTimeout(150);
    assert.equal(await drawn(), before);
    assert.equal(await page.evaluate(() => getSelection()!.toString()), "");
  }));

  test(`R3 the board keeps its keys and clipboard while a card waits for a letter, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await clicked(page);
    await press(page, "Space");
    await page.waitForSelector(`[data-id="${CARD}"].turned`);
    const cards = await page.locator(".card").count(), count = (n: number) => page.waitForFunction((n) => document.querySelectorAll(".card").length === n, n);
    await press(page, "Meta+c", "Meta+v");
    await count(cards + 1);
    await press(page, "Backspace");
    await count(cards);
    assert.equal(await textOf(page), TEXT);
  }));

  test(`Tab and ⇧Tab leave a selected card's hidden field, and typing is back after a click on it, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const focus = () => page.evaluate(() => document.activeElement === document.body ? "body" : (document.activeElement as HTMLElement).className);
    // a second click soon after the first would be a double-click
    const again = async () => { await page.waitForTimeout(600); await clicked(page); };
    for (const key of ["Tab", "Shift+Tab"]) {
      await again();
      assert.equal(await focus(), "first-key", key);
      await page.keyboard.press(key);
      await page.waitForTimeout(100);
      assert.notEqual(await focus(), "first-key", key);
    }
    await page.keyboard.press("Tab");
    await again();
    assert.equal(await focus(), "first-key");
    await page.keyboard.type("ok");
    assert.equal(await ends(page), `${TEXT}ok`);
  }));

  test(`R10 the icons say what they do and their key under a mouse, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const mac = onMac(await page.evaluate(() => navigator.userAgent));
    const titles = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#board ~ * [data-act][aria-label]")].map((b) => b.title));
    assert.ok(titles.length > 10 && titles.every(Boolean), titles.join(" | "));
    for (const [act, title] of Object.entries({ undo: mac ? "Undo (⌘Z)" : "Undo (Ctrl+Z)", turn: "Turn over (Space)", "new-lane": "New lane (L)", colours: "Colour" }))
      assert.equal(await page.getAttribute(`[data-act="${act}"]`, "title"), title);
    // its name beside it says it all
    assert.equal(await page.getAttribute('[data-colour="3"]', "title"), "");
  }));
}

test("R3 a dead key's accent goes with the letter it is for into a selected card, in chromium", () => open("chromium", "?demo", async (page) => {
  await clicked(page);
  // as Chrome composes German's ´ and e; that Firefox, Safari and Chrome do so from a keyboard was tried by hand
  const keyboard = await page.context().newCDPSession(page);
  await keyboard.send("Input.imeSetComposition", { text: "´", selectionStart: 1, selectionEnd: 1 });
  assert.equal(await textOf(page), TEXT);
  await keyboard.send("Input.insertText", { text: "é" });
  await page.keyboard.type("tude");
  assert.equal((await editor(page)).text, `${TEXT}étude`);
  assert.equal(await ends(page), `${TEXT}étude`);
}));

test("R10 on a phone nothing has a tooltip, and a selected card takes no focus, in chromium", () => open("chromium", "?demo=select", async (page) => {
  assert.equal(await page.locator("[data-act][title]").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
}, { isMobile: true, hasTouch: true }));

// where Firefox calls the mouse the main pointer, and keeps the on-screen keyboard up for any field with the focus
test("on Android a card selected with a mouse takes no focus, and is typed on all the same, in firefox", () => open("firefox", "?demo", async (page) => {
  await clicked(page);
  assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
  await page.keyboard.type("ok");
  assert.equal(await ends(page), `${TEXT}ok`);
}, { userAgent: "Mozilla/5.0 (Android 17; Mobile; rv:157.0) Gecko/157.0 Firefox/157.0" }));

/** Double-clicks the sample's first card while someone else has it. */
async function refused(page: Page) {
  await page.evaluate(async (id) => {
    const { App } = (await import("/app.js" as string)) as typeof import("../../web/app.ts"), { endEditing } = App.prototype;
    // the page keeps its app to itself; the first press ends any edit
    App.prototype.endEditing = function () {
      App.prototype.endEditing = endEditing;
      this.others(new Map([[id, { device: "b", name: "Mia", colour: "#c33" }]]), new Map());
      endEditing.call(this);
    };
  }, CARD);
  await doubleClick(page, await middleOf(page, TITLE));
  await page.waitForSelector(`[data-id="${CARD}"][data-who="Mia has it"]`);
}

for (const engine of ENGINES) {
  test(`after a refused edit a text field takes its spaces and ⌘Z, in ${engine}`, () => open(engine, "?demo", async (page) => {
    // a step ⌘Z would undo
    const other = await middleOf(page, "Arrows between", "c-ideas");
    await page.mouse.click(other.x, other.y);
    await page.click('[data-act="colours"]');
    await page.click('[data-colour="4"]');
    await page.waitForSelector('[data-id="c-ideas"] .sheet.c4');
    await refused(page);
    await page.click('[data-act="search"]');
    await page.keyboard.type("a b c");
    assert.equal(await page.inputValue("#find input"), "a b c");
    // the field's own undo, which the browser does by its machine's key, whatever the page says it is on
    await page.keyboard.press("ControlOrMeta+z");
    assert.notEqual(await page.inputValue("#find input"), "a b c");
    // longer than the board takes to draw
    await page.waitForTimeout(150);
    assert.equal(await page.getAttribute('[data-id="c-ideas"] .sheet', "class"), "sheet c4", "the board's step was undone");
  }));

  test(`⌫ after a refused edit stays on the page, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(`${page.url()}&again`);
    await page.waitForSelector(".card");
    await still(page);
    await refused(page);
    await press(page, "Backspace");
    await page.waitForTimeout(500);
    assert.match(page.url(), /again$/);
    assert.equal(await page.evaluate((id) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!.dataset.who, CARD), "Mia has it");
  }));
}

test("D10 the board's keys are the board's in a Firefox that finds as one types", () => open("firefox", "?demo=edit", async (page) => {
  await ends(page);
  await back(page);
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
