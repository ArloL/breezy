// An edit's end, by a finger or a mouse, in headless Chromium, Firefox and WebKit (#610): what a swipe begun on the card
// just written does.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import type { Frame } from "../device.ts";
import type { Point } from "../../web/types.ts";
import { demo, doubleClick, ENGINES, still } from "./page.ts";

const open = demo();
const ID = "c-hiring", TEXT = "Review the hiring loop", DONE = '[data-act="key-done"]';

/** Where the board is on the screen, by a lane of it, and each card in it: a native board's camera is its scroll. */
const drawn = (page: Page) => page.evaluate((id) => {
  const board = document.querySelector('[data-id="l-todo"]')!.getBoundingClientRect(), card = document.querySelector<HTMLElement>(`[data-id="${id}"]`)!, r = card.getBoundingClientRect();
  return {
    board: board.y, selected: card.classList.contains("selected"), text: card.querySelector(".front")!.textContent,
    places: [...document.querySelectorAll<HTMLElement>(".cards > [data-id]")].map((c) => `${c.dataset.id} ${c.style.transform}`),
    // by its left end, clear of its corner
    at: { x: r.x + 40, y: r.y + r.height / 2 },
  };
}, ID);

/** The card opened by `press` and written in, then the edit ended by `end`, the board at rest. */
async function write(page: Page, press: (at: Point) => Promise<unknown>, end: () => Promise<unknown>) {
  await press((await drawn(page)).at);
  await page.waitForSelector(".card.editing");
  await page.keyboard.type("!");
  await still(page);
  await end();
  await page.waitForFunction(() => !document.querySelector(".card.editing"));
  await still(page);
}

/** The other ends of a finger's edit; "the keyboard put away" is all a page learns of iOS's own ✓. */
const ENDS: Record<string, (page: Page) => Promise<unknown>> = {
  "the keyboard put away": (page) => page.evaluate(() => (document.activeElement as HTMLElement).blur()),
  "the app in the background": (page) => page.evaluate(() => {
    const hide = (hidden: boolean) => {
      Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    hide(true);
    hide(false);
  }),
  // Undo takes back what was typed and leaves the card open
  "the keyboard put away after Undo": async (page) => {
    await page.tap('[data-act="undo"]');
    await page.waitForFunction((text) => document.querySelector(".card.editing .front")?.textContent === text, TEXT);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  },
  "Search": (page) => page.tap('[data-act="search"]'),
};

type Finger = BrowserDevice;
const doubleTap = (finger: Finger) => (p: Point) => finger.gesture([[0, "down", [[0, p]]], [40, "up", [[0, p]]], [60, "down", [[0, p]]], [40, "up", [[0, p]]]]);
const swipeUp = (finger: Finger, { x, y }: Point) => finger.gesture([[0, "down", [[0, { x, y }]]], ...[1, 2, 3, 4, 5, 6, 7, 8].map((i): Frame => [16, "move", [[0, { x, y: y - 15 * i }]]]), [16, "up", [[0, { x, y: y - 120 }]]]]);
const PHONE = { hasTouch: true, viewport: { width: 390, height: 780 } };

for (const engine of ENGINES) {
  for (const pan of ["camera", "native"]) test(`on a phone, a swipe on the card just written scrolls the board after Done, and Undo takes the words back, panning ${pan}, in ${engine}`, () => open(engine, `?demo&pan=${pan}`, async (page) => {
    const finger = new BrowserDevice(engine, page);
    await write(page, doubleTap(finger), () => page.tap(DONE));
    const was = await drawn(page);
    // not the words themselves: on a native board Chromium's double tap selects one, which the typing replaces
    assert.notEqual(was.text, TEXT);
    await swipeUp(finger, was.at);
    await still(page);
    const now = await drawn(page);
    assert.deepEqual(now.places, was.places);
    // WebKit's and Firefox's fingers are pointer events dispatched to the page, which a browser's own panning ignores
    if (pan === "camera" || engine === "chromium") assert.ok(now.board < was.board - 60, `the board went from ${was.board} to ${now.board}`);
    assert.equal(now.text, was.text);
    await page.tap('[data-act="undo"]');
    // drawn with the next frame
    await page.waitForFunction(([id, text]) => document.querySelector(`[data-id="${id}"] .front`)!.textContent === text, [ID, TEXT]);
  }, PHONE));

  for (const [name, end] of Object.entries(ENDS)) test(`on a phone, a swipe on the card scrolls the board after its edit ended by ${name}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const finger = new BrowserDevice(engine, page);
    await write(page, doubleTap(finger), () => end(page));
    const was = await drawn(page);
    assert.equal(was.text, name.endsWith("Undo") ? TEXT : `${TEXT}!`);
    await swipeUp(finger, was.at);
    await still(page);
    const now = await drawn(page);
    assert.deepEqual(now.places, was.places);
    assert.ok(now.board < was.board - 60, `the board went from ${was.board} to ${now.board}`);
  }, PHONE));

  test(`with a mouse, Done leaves the card selected, as Esc does, in ${engine}`, () => open(engine, "?demo", async (page) => {
    for (const end of [() => page.click(DONE), () => page.keyboard.press("Escape")]) {
      await write(page, (p) => doubleClick(page, p), end);
      assert.equal((await drawn(page)).selected, true);
    }
  }));
}

for (const engine of ENGINES) test(`on a phone, a tap on + right after Done is the +'s, not the card's under it, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const finger = new BrowserDevice(engine, page);
  const rest = (await page.locator('[data-act="add"]').boundingBox())!;
  await write(page, doubleTap(finger), async () => {
    await page.tap(DONE);
    // where the + rests, asked in the frames as the bar comes back: its middle and near each edge
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const missed = await page.evaluate(({ x, y, width: w, height: h }) => Object.entries({ middle: [w / 2, h / 2], top: [w / 2, 3], bottom: [w / 2, h - 3], left: [3, h / 2], right: [w - 3, h / 2] })
      .filter(([, [dx, dy]]) => !document.elementFromPoint(x + dx!, y + dy!)?.closest('[data-act="add"]')).map(([where]) => where), rest);
    assert.deepEqual(missed, []);
    await page.touchscreen.tap(rest.x + rest.width / 2, rest.y + rest.height / 2);
  });
  assert.ok(await page.locator(".add .menu").isVisible(), "the tap opened no menu");
}, { ...PHONE, reducedMotion: "no-preference" }));
