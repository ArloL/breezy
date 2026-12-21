// A lane's name that is wider than its title, renamed (#527), in headless Chromium, Firefox and WebKit: once the rename
// ends the title shows from its first letter, as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, doubleClick, ENGINES } from "./page.ts";

const open = demo();
const NAME = "Things to ask the landlord about the drip";

for (const engine of ENGINES) test(`a lane's long name shows from its beginning once it is renamed, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const title = page.locator('[data-id="l-todo"] .title'), box = (await title.boundingBox())!;
  await doubleClick(page, { x: box.x + 10, y: box.y + box.height / 2 });
  await page.waitForSelector('[data-id="l-todo"].renaming');
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(NAME);
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-id="l-todo"]:not(.renaming)');
  assert.equal(await title.textContent(), NAME);
  assert.equal(await title.evaluate((el) => el.scrollLeft), 0);
}));
