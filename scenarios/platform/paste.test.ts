// What pasting and a keyboard's inserted text do to a card and a lane's title (docs/platform-expectations.md, B1 to B4),
// in headless Chromium, Firefox and WebKit, each with a clipboard of its own, not the system's.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { CARD, demo, doubleClick, editor, ENGINES, ends, TEXT } from "./page.ts";

const open = demo();

/** Copies what `put` puts on the clipboard from another page of the browser, then comes back to `page`. */
async function copied(page: Page, put: (from: Page) => Promise<void>) {
  const from = await page.context().newPage();
  // a page of the site's own, as about:blank is no secure context, and of HTML, as WebKit copies a text file's as text alone
  await from.route("**/blank", (r) => r.fulfill({ contentType: "text/html", body: "" }));
  await from.goto(new URL("/blank", page.url()).href);
  await put(from);
  await from.close();
  await page.bringToFront();
}

/** Plain text, as another program leaves it on the clipboard. */
const text = (s: string) => (from: Page) => from.evaluate((s) => document.addEventListener("copy", (e) => {
  e.clipboardData!.setData("text/plain", s);
  e.preventDefault();
}, { once: true }), s).then(() => from.keyboard.press("ControlOrMeta+c"));

const paste = (page: Page) => page.keyboard.press("ControlOrMeta+v");

/** Pastes into the open editor, and the kinds of what the clipboard held. */
async function pasted(page: Page) {
  // the page listens before the key goes, which could overtake it: the wait then never ended
  await page.evaluate(() => document.addEventListener("paste", (e) => { document.body.dataset.pasted = [...e.clipboardData!.types].join(); }, { capture: true, once: true }));
  await paste(page);
  await page.waitForFunction(() => document.body.dataset.pasted !== undefined);
  return (await page.evaluate(() => document.body.dataset.pasted!)).split(",");
}

/** Puts the caret after "offsite", in the title, or after "Venue", in the body. */
async function caretAfter(page: Page, word: string) {
  await page.evaluate(async (at) => {
    const { domPoint } = await import("/record.js" as string) as typeof import("../../web/record.ts");
    getSelection()!.collapse(...domPoint(document.activeElement as HTMLElement, at));
  }, TEXT.indexOf(word) + word.length);
}

for (const engine of ENGINES) {
  test(`B1 a formatted page copied pastes into a card as its words alone, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await copied(page, async (from) => {
      await from.setContent('<h1 style="color: red">Big</h1><p><b>Bold</b> <a href="https://example.com/">link</a></p>');
      await from.evaluate(() => getSelection()!.selectAllChildren(document.body));
      await from.keyboard.press("ControlOrMeta+c");
    });
    const types = await pasted(page);
    assert.ok(types.includes("text/html"), `the clipboard held the formatting: ${types}`);
    // an empty line between a heading and a paragraph or none, as each browser writes a page as text
    assert.match((await editor(page)).text, /^Plan the offsite\nVenue, dates, budgetBig\n+Bold link\n*$/);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".card.editing .front *")].map((e) => e.outerHTML)), ['<span class="headline">Plan the offsite</span>']);
    assert.match(await ends(page), /^Plan the offsite\nVenue, dates, budgetBig\n+Bold link$/);
  }));

  for (const [where, word] of [["title", "offsite"], ["body", "Venue"]] as const) {
    test(`B2 lines pasted into a card's ${where} with carriage returns keep to lines without them, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
      await copied(page, text("a\r\nb\r\n\r\nc\rd"));
      await caretAfter(page, word);
      await paste(page);
      const want = TEXT.replace(word, `${word}a\nb\n\nc\nd`), at = TEXT.indexOf(word) + word.length + 8;
      assert.deepEqual(await editor(page), { text: want, at, kind: "front", editing: true });
      assert.equal(await ends(page), want);
    }));

    test(`B4 lines a keyboard puts into a card's ${where}, as from its clipboard, stay lines, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
      await caretAfter(page, word);
      await page.keyboard.insertText("a\nb\n\nc");
      const want = TEXT.replace(word, `${word}a\nb\n\nc`), at = TEXT.indexOf(word) + word.length + 6;
      assert.deepEqual(await editor(page), { text: want, at, kind: "front", editing: true });
      assert.equal(await ends(page), want);
    }));
  }

  test(`B2 and B4 lines pasted and put into the notes keep to lines, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await copied(page, text("a\r\nb"));
    await page.keyboard.press("Tab");
    await page.keyboard.press("ControlOrMeta+a");
    await paste(page);
    await page.keyboard.insertText("c\nd");
    assert.deepEqual(await editor(page), { text: "a\nbc\nd", at: 6, kind: "notes", editing: true });
    await ends(page);
    assert.equal(await page.evaluate((id) => document.querySelector(`[data-id="${id}"] .notes`)!.textContent, CARD), "a\nbc\nd");
  }));

  test(`B2 and B4 lines pasted and put into a lane's title go on its one line, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await copied(page, text("a\r\nb\nc"));
    const title = page.locator('[data-id="l-todo"] .title'), box = (await title.boundingBox())!;
    await doubleClick(page, { x: box.x + 5, y: box.y + box.height / 2 });
    await paste(page);
    await page.keyboard.insertText(" d\ne");
    assert.deepEqual(await editor(page), { text: "To doa b c d e", at: 14, kind: "title", editing: true });
    await page.keyboard.press("Enter");
    assert.equal(await title.textContent(), "To doa b c d e");
  }));

  for (const [what, on] of [["an image", "bitmap"], ["an image on a page", "element"]] as const) {
    test(`B3 ${what} copied pastes nothing into a card, and the edit goes on, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
      if (engine === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await copied(page, async (from) => {
        await from.setContent("<canvas width=4 height=4></canvas><p>");
        await from.evaluate(async (on) => {
          const canvas = document.querySelector("canvas")!;
          canvas.getContext("2d")!.fillRect(0, 0, 4, 4);
          const png = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!)));
          if (on === "bitmap") return navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
          const img = document.querySelector("p")!.appendChild(new Image());
          img.src = canvas.toDataURL();
          await img.decode();
          getSelection()!.selectAllChildren(img.parentElement!);
        }, on);
        if (on === "element") await from.keyboard.press("ControlOrMeta+c");
      });
      const types = await pasted(page);
      assert.ok(types.includes(on === "bitmap" ? "Files" : "text/html"), `the clipboard held ${what}: ${types}`);
      await page.keyboard.insertText("!");
      assert.deepEqual(await editor(page), { text: `${TEXT}!`, at: TEXT.length + 1, kind: "front", editing: true });
      assert.equal(await page.locator(".card img").count(), 0);
      // and on the board, nothing being edited
      const cards = await page.locator(".cards > .card").count();
      assert.equal(await ends(page), `${TEXT}!`);
      await paste(page);
      assert.deepEqual([await page.locator(".cards > .card").count(), new URL(page.url()).search], [cards, "?demo=edit"]);
    }));
  }
}
