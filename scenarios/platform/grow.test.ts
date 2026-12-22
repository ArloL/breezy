// A card growing as its text is typed, in headless Chromium, Firefox and WebKit: in every frame drawn, its last line,
// the caret's when it is empty, is inside the card.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES, still } from "./page.ts";

const open = demo();

/** The least the last line of `side` was clear of the card's bottom edge, in board points, in the frames drawn while
 * `act` changed either's size, and how many those were. A ResizeObserver hears of both after a frame's layout, just
 * before it is drawn. */
async function clear(page: Page, side: ".front" | ".notes", act: () => Promise<void>) {
  await page.evaluate((side) => {
    const card = document.querySelector<HTMLElement>(".card.editing")!, text = card.querySelector<HTMLElement>(side)!;
    const seen: number[] = (window as unknown as { seen: number[] }).seen = [];
    const look = new ResizeObserver(() => {
      const c = card.getBoundingClientRect(), t = text.getBoundingClientRect(), zoom = t.width / text.offsetWidth;
      seen.push((c.bottom - t.bottom) / zoom + Number.parseFloat(getComputedStyle(text).paddingBottom));
    });
    look.observe(card);
    look.observe(text);
  }, side);
  // its first word is of no change
  await page.waitForFunction(() => (window as unknown as { seen: number[] }).seen.splice(0).length);
  const height = () => page.evaluate(() => Number.parseFloat(document.querySelector<HTMLElement>(".card.editing")!.style.height));
  const before = await height();
  await act();
  await page.waitForTimeout(300);
  assert.ok(await height() > before, "the card grew");
  const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
  return { least: Math.min(...seen), frames: seen.length };
}

const inside = ({ least, frames }: { least: number; frames: number }) => {
  assert.ok(frames > 0, "no frame was seen");
  // a front's text is 12 pt clear of its edge at rest, a back's 24
  assert.ok(least > 11, `the last line was ${least.toFixed(1)} pt inside the card's bottom edge`);
};

for (const engine of ENGINES) test(`a card's text stays inside it as it grows, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
  await page.keyboard.press("Enter");
  inside(await clear(page, ".front", () => page.keyboard.type("Plan the summer trip to the lake with everybody", { delay: 20 })));
  inside(await clear(page, ".front", () => page.keyboard.press("Enter")));
  inside(await clear(page, ".front", () => page.keyboard.insertText("one\ntwo\nthree\nfour")));
  await page.keyboard.press("Tab");
  await page.waitForSelector(".card.editing.turned:not(.turning)");
  // past the least height of a back
  await page.keyboard.insertText("\n1\n2\n3\n4\n5\n6\n7\n8\n9");
  await page.waitForTimeout(300);
  inside(await clear(page, ".notes", () => page.keyboard.press("Enter")));
}, { reducedMotion: "no-preference" }));

// The browser scrolls to a caret past the end of a sheet still as tall as before the text: where the caret was drawn then
// took the board elsewhere
for (const engine of ENGINES) test(`text put in a back that is still turning leaves its caret in view, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
  await page.evaluate(() => addEventListener("input", () => {
    (window as unknown as { during: boolean }).during = !!document.querySelector(".card.editing.turned.turning");
  }, { once: true, capture: true }));
  await page.keyboard.press("Tab");
  await page.keyboard.insertText(Array.from({ length: 40 }, (_, i) => `line ${i + 10}`).join("\n"));
  assert.ok(await page.evaluate(() => (window as unknown as { during: boolean }).during), "the text came once the back had turned");
  await page.waitForSelector(".card.editing.turned:not(.turning)");
  await still(page);
  const line = await page.evaluate(() => {
    const s = getSelection()!, r = document.createRange();
    r.setStart(s.focusNode!, s.focusOffset - 1);
    r.setEnd(s.focusNode!, s.focusOffset);
    const { top, bottom } = r.getBoundingClientRect();
    return { top, bottom, height: innerHeight };
  });
  assert.ok(line.top >= 0 && line.bottom <= line.height, `the caret's line is out of view: ${JSON.stringify(line)}`);
}, { reducedMotion: "no-preference" }));
