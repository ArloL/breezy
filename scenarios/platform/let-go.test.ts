// A card let go by a finger, or duplicated by the bar's button, in headless Chromium, Firefox and WebKit at a phone's
// size (#629): what a swipe begun on it does.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import { readFlight, type Frame } from "../device.ts";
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

/** Once the board and its cards have stood still for 100 ms, as a card let go springs to its place. Not enough after a
 * swipe on a native board, whose coast a busy page may see stand for longer. */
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

/** A swipe up begun on card `id` leaves every card in its place, and scrolls the board. A short one: a native board
 * coasts by the page's pace, and after 120 points the card at times lay under the top bar, which took the next touch. */
async function scrolls(page: Page, finger: BrowserDevice, id: string, seen = true) {
  await still(page);
  const was = await drawn(page, id);
  // a finger down before the browser's own scroll has ended catches the board, and pans it whatever it goes on to do
  const coasts = seen && await page.evaluate(() => {
    const board = document.getElementById("board")!;
    board.addEventListener("scrollend", () => (board.dataset.ended = ""), { once: true });
    return board.classList.contains("native");
  });
  await drag(finger, was.at, -80);
  if (coasts) await page.waitForFunction(() => "ended" in document.getElementById("board")!.dataset);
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
      const place = (await drawn(page, ID)).places[ID];
      if (place === was.places[ID]) assert.fail(`the card stayed at ${place}, held at ${JSON.stringify(was.at)}: ${JSON.stringify((await page.evaluate(readFlight))?.entries.filter(([, kind]) => kind === "input"))}`);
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
    assert.ok(await page.isVisible('[data-act="duplicate"]'));
  }, PHONE));

  for (const under of [true, false]) for (const [pace, ms] of [["quickly", 0], ["slowly", 700]] as const) test(`on a phone, Duplicate tapped two and three times ${pace} makes a copy each time, ${under ? "a" : "no"} card under the button, in ${engine}`, async () => {
    for (const taps of [2, 3]) await open(engine, "?demo&pan=camera", async (page) => {
      const finger = new BrowserDevice(engine, page);
      const card = await drawn(page, ID);
      await page.touchscreen.tap(card.at.x, card.at.y);
      const r = (await (await page.waitForSelector('[data-act="duplicate"]', { state: "visible" })).boundingBox())!;
      const button = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      // from between two lanes: the lane's last card to under the button, where each copy's room brings the next one up
      if (under) {
        const last = (await drawn(page, "c-dentist")).at, from = { x: 250, y: 380 }, to = { x: from.x + 100, y: from.y + button.y - last.y };
        await finger.gesture([[0, "down", [[0, from]]], [16, "move", [[0, to]]], [300, "up", [[0, to]]]]);
      }
      await still(page);
      const seen = () => page.evaluate(({ x, y }) => ({
        under: document.elementsFromPoint(x, y).map((e) => e.closest<HTMLElement>(".cards > [data-id]")?.dataset.id).find((id) => id) ?? null,
        cards: Object.fromEntries([...document.querySelectorAll<HTMLElement>(".cards > [data-id]")].map((c) => [c.dataset.id!, c.querySelector(".front")!.textContent!])),
        selected: [...document.querySelectorAll<HTMLElement>(".cards > .selected")].map((c) => c.querySelector(".front")!.textContent!),
      }), button);
      const was = await seen();
      assert.equal(was.under, under ? "c-dentist" : null);
      for (let i = 0; i < taps; i++) {
        if (i) await page.waitForTimeout(ms);
        await page.touchscreen.tap(button.x, button.y);
      }
      await still(page);
      const now = await seen(), text = was.cards[ID]!;
      assert.deepEqual(Object.entries(now.cards).filter(([id]) => !(id in was.cards)).map(([, t]) => t), Array(taps).fill(text));
      assert.deepEqual(Object.keys(was.cards).filter((id) => !(id in now.cards)), []);
      assert.deepEqual(now.selected, [text]);
    }, PHONE);
  });
}
