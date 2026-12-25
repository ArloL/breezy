// The controls at the phone's text size (docs/platform-expectations.md, G4), in headless Chromium, Firefox and WebKit.
// Chromium alone can be told a phone's text size; the others are given what the page would measure. What an iPhone does
// with the font is not here.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES, still } from "./page.ts";

const open = demo();
const phone = (width: number) => ({ hasTouch: true, viewport: { width, height: 740 } });

/** The sizes of a menu's text and a card's. */
const sizes = (page: Page) => page.evaluate(() => [".menu.more button", ".cards .front"].map((q) => Number.parseFloat(getComputedStyle(document.querySelector(q)!).fontSize)));
const becomes = (page: Page, menu: number) => page.waitForFunction((px) => Math.abs(Number.parseFloat(getComputedStyle(document.querySelector(".menu.more button")!).fontSize) - px) < 0.01, menu, { timeout: 3000 });

/** What of the controls on show is cut, spills over its box or the screen, lies on another, or is under 44 pt. */
const faults = (page: Page) => page.evaluate(() => {
  const out: string[] = [], hit: { e: HTMLElement; b: DOMRect }[] = [];
  const over = document.querySelector("#sheet:not([hidden])") ?? document.querySelector(".menu:not([hidden])") ?? document.body;
  for (const e of over.querySelectorAll<HTMLElement>("button, input, h1, h2, .status, .count, .sheet-title, .sheet-message, #find-none")) {
    if (!e.getClientRects().length || getComputedStyle(e).visibility === "hidden") continue;
    const b = e.getBoundingClientRect(), words = document.createRange(), name = (e.textContent || e.ariaLabel || e.tagName).trim();
    words.selectNodeContents(e);
    const t = words.getBoundingClientRect();
    if (b.left < 0 || b.right > innerWidth || b.top < 0 || b.bottom > innerHeight) out.push(`${name}: off screen`);
    if (e.tagName !== "INPUT" && !e.querySelector("svg") && (t.width > b.width + 1 || t.height > b.height + 1 || e.scrollWidth > e.clientWidth + 1)) out.push(`${name}: cut or spilled`);
    if (!e.matches("button, input")) continue;
    if (b.width < 43.9 || b.height < 43.9) out.push(`${name}: ${b.width} by ${b.height}`);
    for (const o of hit) if (b.left < o.b.right - 0.5 && b.right > o.b.left + 0.5 && b.top < o.b.bottom - 0.5 && b.bottom > o.b.top + 0.5) out.push(`${name}: on ${o.e.textContent || o.e.ariaLabel || o.e.tagName}`);
    hit.push({ e, b });
  }
  return out;
});

test("the controls follow Android's text size while the app is open, once and up to one and a half times, and cards never", () => open("chromium", "?demo", async (page) => {
  assert.deepEqual(await sizes(page), [16, 16]);
  const cdp = await page.context().newCDPSession(page);
  for (const [scale, menu] of [[1.3, 20.8], [2, 24], [1, 16]] as const) {
    await cdp.send("Emulation.setEmulatedOSTextScale", { scale });
    await becomes(page, menu);
    assert.equal((await sizes(page))[1], 16, `a card's text at ${scale}`);
  }
}, phone(360)));

test("a desk's text size changes nothing", () => open("chromium", "?demo", async (page) => {
  await (await page.context().newCDPSession(page)).send("Emulation.setEmulatedOSTextScale", { scale: 1.3 });
  // the page has been told, by what scales with the root
  await page.waitForFunction(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) > 20);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.deepEqual(await sizes(page), [16, 16]);
}));

test("iOS's body font of 23 px, 17 by default, makes the controls' text 1.35 times as large", () => open("webkit", "?demo", async (page) => {
  // its rule is for iOS alone: put in force here, at a size this Mac's or Linux's font has not
  await page.evaluate(() => {
    const ios = [...document.styleSheets].flatMap((s) => [...s.cssRules]).find((r) => r instanceof CSSSupportsRule && r.conditionText.includes("-webkit-touch-callout")) as CSSSupportsRule;
    const rule = ios.cssRules[0] as CSSStyleRule;
    document.head.append(Object.assign(document.createElement("style"), { textContent: `${rule.selectorText} { width: ${rule.style.width}; font-size: 23px; }` }));
  });
  await becomes(page, 21.6);
}, phone(375)));

for (const engine of ENGINES) for (const [width, factor] of [[360, 1.3], [360, 1.5], [375, 1.5]] as const) test(`at ${factor} times the text, ${width} pt wide, no control is cut, covered or hard to hit, in ${engine}`, () => open(engine, "?demo=select", async (page) => {
  const larger = async () => {
    await page.addStyleTag({ content: `.text-size { width: ${100 * factor}px !important; }` });
    await becomes(page, 16 * factor);
  };
  const seen: string[] = [], look = async (what: string) => seen.push(...(await faults(page)).map((f) => `${what}: ${f}`));
  const ask = async (what: string, sheet: object) => {
    await page.evaluate(async (sheet) => void ((await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts")).ask(sheet as Parameters<typeof import("../../web/sheet.ts").ask>[0]), sheet);
    await look(what);
    await page.evaluate(async () => ((await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts")).putAway());
  };
  await larger();
  await look("the board");
  await page.click('[data-act="colours"]');
  await look("the colours");
  await page.click('[data-act="colours"]');
  await page.evaluate(() => Object.assign(document.querySelector<HTMLElement>('[data-act="version"]')!, { textContent: "2612.0.270, 2612.0.271 ready" }));
  await page.click('#top [data-act="more"]');
  await look("More");
  await page.click('#top [data-act="more"]');
  await page.click('[data-act="search"]');
  await page.fill("#find input", "the");
  await look("Find");
  const field = (await page.locator("#find input").boundingBox())!.width;
  assert.ok(field > 7 * 16 * factor, `${field} pt for a word in Find`);
  await page.fill("#find input", "Something nobody wrote");
  await look("Find with nothing");
  const [bar, none] = await page.evaluate(() => ["#find", "#find-none"].map((q) => document.querySelector(q)!.getBoundingClientRect()));
  assert.ok(none!.top >= bar!.bottom, "the line that nothing has it lies on Find");
  await page.click('[data-act="close-find"]');
  await ask("three buttons", { title: "Rename Board", value: "Holiday", ok: "Rename", danger: "Delete Board", choices: ["Move to…"] });
  await ask("two buttons", { title: "Delete “Summer holiday in Portugal”?", message: "It is deleted on every device in “Home”. This can’t be undone.", ok: null, danger: "Delete" });
  await ask("choices", { title: "Move “Holiday” to", ok: null, choices: ["Everything about our house and garden"] });
  await page.goto(new URL("/", page.url()).href);
  await page.locator(".boards-list .new").waitFor();
  await larger();
  await page.click(".boards-list .new");
  await page.fill("#sheet input", "Summer holiday in the south of Portugal");
  await page.keyboard.press("Enter");
  await page.waitForSelector('body[data-screen="board"]');
  await page.click('[data-act="boards"]');
  await page.waitForSelector('body[data-screen="boards"]');
  await look("the boards");
  assert.deepEqual(seen, []);
}, phone(width)));

/** The phone's text `factor` times its default, by what the page would measure. */
const larger = async (page: Page, factor: number) => {
  await page.addStyleTag({ content: `.text-size { width: ${100 * factor}px !important; }` });
  await page.waitForFunction((f) => document.documentElement.style.getPropertyValue("--text") === `${f}`, factor, { timeout: 3000 });
};
const zoomOf = (page: Page) => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".world")!).transform).a);
/** The zoom, once it has stood at `zoom`. */
const zoomed = (page: Page, zoom: number) => page.waitForFunction((z) => Math.abs(new DOMMatrix(getComputedStyle(document.querySelector(".world")!).transform).a - z) < 0.001, zoom, { timeout: 5000 });
/** Each card's height in board points, and its text's size. */
const cards = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards .card")].map((c) => [c.dataset.id!, c.offsetHeight, getComputedStyle(c.querySelector(".front")!).fontSize] as const).sort());
const editing = (page: Page) => page.evaluate(() => {
  const b = document.querySelector(".card.editing")!.getBoundingClientRect();
  return { left: b.left, right: b.right, w: innerWidth };
});

for (const engine of ENGINES) for (const pan of ["camera", "native"]) test(`with larger text a new board opens and a card is edited larger, no card measured otherwise, panning by the ${pan}, in ${engine}`, () => open(engine, `?demo=select&pan=${pan}`, async (page) => {
  const before = await cards(page), zoom = await zoomOf(page);
  await larger(page, 1.5);
  await still(page);
  assert.equal(await zoomOf(page), zoom, "the open board keeps its zoom");
  const card = (await page.locator('[data-id="c-offsite"] .front').boundingBox())!;
  const at = [card.x + card.width / 2, card.y + 20] as const;
  await page.touchscreen.tap(...at);
  await page.touchscreen.tap(...at);
  await zoomed(page, 328 / 240);
  await still(page);
  const open = await editing(page);
  // a native board's scroll is in whole points
  assert.ok(open.left >= 15 && open.right <= open.w - 15, `the card being edited at ${open.left} to ${open.right} of ${open.w}`);
  await larger(page, 1.3);
  await still(page);
  assert.ok(Math.abs((await zoomOf(page)) - 328 / 240) < 0.001, "and a card being edited");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".card.editing"));
  assert.deepEqual(await cards(page), before);

  await page.goto(new URL(`/?pan=${pan}`, page.url()).href);
  await page.locator(".boards-list .new").waitFor();
  await larger(page, 1.5);
  await page.click(".boards-list .new");
  await page.fill("#sheet input", "New");
  await page.keyboard.press("Enter");
  await page.waitForSelector('body[data-screen="board"]');
  await zoomed(page, 1.125);
  // a finger's, as a mouse's edit is at any zoom
  await page.tap('[data-act="add"]');
  await page.tap('[data-act="new-card"]');
  await zoomed(page, 328 / 240);
}, phone(360)));
