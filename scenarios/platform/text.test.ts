// What a card's text keeps and how it is drawn (docs/platform-expectations.md, C1, C5 and C7), in headless Chromium,
// Firefox and WebKit on macOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { CARD, demo, editor, ENGINES, ends, still } from "./page.ts";

const open = demo();

/** Types `text` over the whole side being edited, with Return between its lines. */
async function only(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+a");
  for (const [i, line] of text.split("\n").entries()) {
    if (i) await page.keyboard.press("Enter");
    await page.keyboard.insertText(line);
  }
  assert.equal((await editor(page)).text, text.replaceAll("\u200b", ""), "typed");
}

for (const engine of ENGINES) {
  test(`C5 zero-width characters typed into a card stay in it, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    // a space a line may break at, as Thai has, a non-joiner, as Persian has, a joiner and a word joiner
    const text = "ไทย\u200bไทย می\u200cخواهم\nก\u200bข\u200dค\u2060ง";
    await only(page, text);
    assert.equal(await ends(page), text);
  }));

  test(`C5 a zero-width space typed into the notes stays in them, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await page.keyboard.press("Tab");
    await only(page, "ก\u200bข");
    await ends(page);
    assert.equal(await page.evaluate((id) => document.querySelector(`[data-id="${id}"] .notes`)!.textContent, CARD), "ก\u200bข");
  }));

  // Firefox takes back a person of a family, a keycap's frame and a flag's last letter one by one, in any editable text
  const whole = engine === "firefox" ? ["👍🏽", "🇩🇪", "❤️"] : ["👍🏽", "🇩🇪", "❤️", "👨‍👩‍👧", "1️⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿"];
  test(`C1 an emoji of several code points is one character to ← and Backspace, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    for (const emoji of whole) {
      await only(page, `Plan ${emoji}\nbody ${emoji}`);
      const line = `body ${emoji}`.length;
      for (const [on, end] of [["body", 5 + emoji.length + 1 + line], ["title", 5 + emoji.length]] as const) {
        assert.equal((await editor(page)).at, end, `${emoji} in the ${on}`);
        await page.keyboard.press("ArrowLeft");
        assert.equal((await editor(page)).at, end - emoji.length, `← over ${emoji} in the ${on}`);
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Backspace");
        assert.equal((await editor(page)).at, end - emoji.length, `Backspace after ${emoji} in the ${on}`);
        if (on === "body") for (const key of ["Meta+ArrowUp", "Meta+ArrowRight"]) await page.keyboard.press(key);
      }
      assert.equal((await editor(page)).text, "Plan \nbody ");
    }
  }));

  test(`C7 titles are bolder than the text below in Japanese, Chinese and Korean, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    for (const title of ["日本語の題名", "中文标题测试", "한국어 제목"]) {
      // the same words as title and body: how much ink each line takes
      await only(page, `${title}\n${title}`);
      await still(page);
      const [bold, regular] = await ink(page);
      assert.ok(regular! > 0 && bold! > regular! * 1.04, `${title}: ${bold} of ink in the title, ${regular} below`);
    }
  }));
}

/** How dark each of the first two lines of the card being edited is drawn, in one colour. */
async function ink(page: Page): Promise<number[]> {
  await page.addStyleTag({ content: ".front, .headline { color: #000 !important; caret-color: transparent !important; }" });
  const box = (await page.locator(".card.editing .front").boundingBox())!;
  const png = await page.screenshot({ clip: { x: box.x, y: box.y + 12, width: box.width - 34, height: 48 } });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), to = canvas.getContext("2d")!;
    to.drawImage(image, 0, 0);
    const of = (y: number) => {
      const px = to.getImageData(0, y, image.width, image.height / 2).data, paper = px[0]! + px[1]! + px[2]!;
      let dark = 0;
      for (let i = 0; i < px.length; i += 4) dark += Math.max(0, paper - px[i]! - px[i + 1]! - px[i + 2]!);
      return dark;
    };
    return [of(0), of(image.height / 2)];
  }, png.toString("base64"));
}

test("C5 a title composed in an empty card keeps none of the zero-width space it was composed before, in chromium", () => open("chromium", "?demo=edit", async (page) => {
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  // an input method's calls, as Chromium takes them
  const keyboard = await page.context().newCDPSession(page);
  for (const text of ["に", "日本"]) {
    await keyboard.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    assert.equal(await page.evaluate(() => document.querySelector(".card.editing .headline")!.textContent), `${text}\u200b`);
  }
  await keyboard.send("Input.insertText", { text: "日本" });
  await page.keyboard.insertText("\u200b語");
  assert.equal(await ends(page), "日本\u200b語");
}));
