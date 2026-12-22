// A card let go by a finger, or duplicated by the bar's button, in headless Chromium, Firefox and WebKit at a phone's
// size (#629): what a swipe begun on it does.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import type { Frame } from "../device.ts";
import type { Point } from "../../web/types.ts";
import { demo, ENGINES } from "./page.ts";

const open = demo();
const ID = "c-hiring", LANE = "l-todo";
const PHONE = { hasTouch: true, viewport: { width: 390, height: 780 } };

/** Where the board is on the screen, by a lane of it, and each card in it: a native board's camera is its scroll. */
const drawn = (page: Page, id: string) => page.evaluate(([id, lane]) => {
  const r = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect();
  return {
    board: document.querySelector(`[data-id="${lane}"]`)!.getBoundingClientRect().y,
    places: Object.fromEntries([...document.querySelectorAll<HTMLElement>(".cards > [data-id]")].map((c) => [c.dataset.id!, c.style.transform])),
    // by its left end, clear of its corner
    at: { x: r.x + 40, y: r.y + r.height / 2 },
  };
}, [id, LANE]);

/** Once the board, a native one's scroll too, and its cards have stood still for 100 ms: a card let go springs to its
 * place, and a finger down on a board still scrolling catches it, whatever it goes on to do. */
const still = (page: Page) => page.waitForFunction(() => {
  const w = window as unknown as { was?: string; since?: number };
  const now = [...document.querySelectorAll<HTMLElement>(".world, .cards > [data-id]")].map((e) => e.style.transform).join() + document.querySelector(".world")!.getBoundingClientRect().y;
  if (now !== w.was) [w.was, w.since] = [now, performance.now()];
  return performance.now() - w.since! >= 100;
});

const drag = (finger: BrowserDevice, { x, y }: Point, dy: number, hold = 16) => finger.gesture([
  [0, "down", [[0, { x, y }]]],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i): Frame => [i === 1 ? hold : 16, "move", [[0, { x, y: y + dy * i / 8 }]]]),
  [16, "up", [[0, { x, y: y + dy }]]],
]);

/** A swipe up begun on card `id` leaves every card in its place, and scrolls the board. */
async function scrolls(page: Page, finger: BrowserDevice, id: string, seen = true) {
  await still(page);
  const was = await drawn(page, id);
  await drag(finger, was.at, -120);
  await still(page);
  const now = await drawn(page, id);
  assert.deepEqual(now.places, was.places);
  if (seen) assert.ok(now.board < was.board - 60, `the board went from ${was.board} to ${now.board}`);
}

for (const engine of ENGINES) {
  for (const pan of ["camera", "native"]) test(`on a phone, a swipe on a card just dropped scrolls the board, and a hold moves it again, panning ${pan}, in ${engine}`, () => open(engine, `?demo&pan=${pan}`, async (page) => {
    const finger = new BrowserDevice(engine, page);
    const carry = async () => {
      await still(page);
      const was = await drawn(page, ID);
      await drag(finger, was.at, 150, 450);
      await still(page);
      assert.notEqual((await drawn(page, ID)).places[ID], was.places[ID]);
    };
    await carry();
    // WebKit's and Firefox's fingers are pointer events dispatched to the page, which a browser's own panning ignores
    await scrolls(page, finger, ID, pan === "camera" || engine === "chromium");
    await carry();
  }, PHONE));

  test(`on a phone, a swipe on a card just duplicated scrolls the board, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const finger = new BrowserDevice(engine, page);
    const { at, places } = await drawn(page, ID);
    await page.touchscreen.tap(at.x, at.y);
    await page.tap('[data-act="duplicate"]');
    await page.waitForFunction((n) => document.querySelectorAll(".cards > [data-id]").length > n, Object.keys(places).length);
    const copy = Object.keys((await drawn(page, ID)).places).find((id) => !(id in places))!;
    await scrolls(page, finger, copy);
  }, PHONE));
}
