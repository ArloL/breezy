// The notices that have OK and nothing else, as the library asks them (#550), closed by Enter and Escape in headless
// Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, ENGINES } from "./page.ts";

const open = demo();

const NOTICES = [
  { title: "Invite link copied", message: "Paste it into Join Space on the other device.", cancel: null },
  { title: "Share Invite", message: "Copy this link.", value: "https://example.com/#invite", ok: "OK", cancel: null },
  { title: "That isn’t an invite link", message: "Copy the whole link.", cancel: null },
  { title: "That isn’t a server address", message: "Use an https:// address.", cancel: null },
  { title: "Boards can’t be saved on this device", message: "It stays.", cancel: null },
];

for (const engine of ENGINES) for (const key of ["Enter", "Escape"]) test(`${key} closes each notice with OK and nothing else, in ${engine}`, () => open(engine, "?demo", async (page) => {
  for (const options of NOTICES) {
    await page.evaluate(async (options) => {
      const { ask } = (await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts");
      void ask(options as Parameters<typeof ask>[0]);
    }, options);
    assert.equal(await page.evaluate(() => document.getElementById("sheet")!.hidden), false);
    await page.keyboard.press(key);
    await page.waitForFunction(() => document.getElementById("sheet")!.hidden, undefined, { timeout: 1500 }).catch(() => assert.fail(`${key} left “${options.title}” showing`));
  }
}));

test("a sheet with a question to answer is not closed by Escape", () => open("chromium", "?demo", async (page) => {
  await page.evaluate(async () => {
    const { ask } = (await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts");
    void ask({ title: "Breezy is open in another tab", ok: "Use Here", cancel: null });
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.getElementById("sheet")!.hidden), false);
}));

// as the library tells of an edit ended from another device, or of a board deleted there (#534, #551)
for (const engine of ENGINES) test(`what tells of an edit ended elsewhere stays through the keys of someone typing on, and its OK closes it, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await page.evaluate(async () => {
    const { ask } = (await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts");
    // what happened to the sheet, for a failure to say which key closed it and how
    const sheet = document.getElementById("sheet")!, seen: string[] = (window as unknown as { seen: string[] }).seen = [];
    const at = () => `${Math.round(performance.now())} ms, focus on ${document.activeElement?.tagName}.${document.activeElement?.className}`;
    for (const type of ["keydown", "keyup", "click", "submit", "focusin"]) addEventListener(type, (e) => seen.push(`${type} ${(e as KeyboardEvent).key ?? ""} on ${(e.target as Element).tagName}.${(e.target as Element).className} ${(e.target as HTMLElement).dataset?.sheet ?? ""} at ${at()}`), true);
    new MutationObserver(() => seen.push(`sheet ${sheet.hidden ? "hidden" : "shown"} at ${at()}`)).observe(sheet, { attributes: true, attributeFilter: ["hidden"] });
    void ask({ title: "This card was changed on another device", message: "Your edit has ended. What you typed is in a copy beside it.", cancel: null, notice: false });
    seen.push(`asked at ${at()}, sheet ${sheet.hidden ? "hidden" : "shown"}`);
  });
  for (const key of ["a", "Space", "Enter", "Backspace", "Escape", "l"]) await page.keyboard.press(key);
  await page.waitForTimeout(200);
  const seen = async () => (await page.evaluate(() => [location.href, ...((window as unknown as { seen?: string[] }).seen ?? ["a new document: nothing seen"])])).join("\n");
  assert.equal(await page.evaluate(() => document.getElementById("sheet")!.hidden), false, `closed by a key:\n${await seen()}`);
  await page.click('#sheet [data-sheet="ok"]');
  assert.equal(await page.evaluate(() => document.getElementById("sheet")!.hidden), true);
}));
