// A card a finger lets go in a lane below its cards, the lane's top above the screen, in headless Chromium, Firefox and
// WebKit at a phone's size: it rests at the end of the lane's stack, and the view goes there with it. Where it rests in
// sight the board stays where it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import { readFlight, type Frame } from "../device.ts";
import type { Point } from "../../web/types.ts";
import { demo, ENGINES } from "./page.ts";

const open = demo();
const CARD = "c-dentist", LANE = "l-doing", LAST = "c-interview";
const PHONE = { hasTouch: true, viewport: { width: 390, height: 780 } };

/** What the board shows through, between the bars, and where the card, its new lane and that lane's last card are. */
const drawn = (page: Page) => page.evaluate(([card, lane, last]) => {
  const box = (q: string) => {
    const r = document.querySelector(q)!.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
  };
  return { shows: { top: box("#top").bottom, bottom: box("#bottom").top, left: 0, right: innerWidth }, card: box(`[data-id="${card}"]`), lane: box(`[data-id="${lane}"]`), last: box(`[data-id="${last}"]`) };
}, [CARD, LANE, LAST]);

/** Once the board and its cards have stood still for 200 ms: a card let go springs to its place, and the view after it. */
const still = (page: Page) => page.waitForFunction(() => {
  const w = window as unknown as { was?: string; since?: number };
  const now = [...document.querySelectorAll<HTMLElement>(".world, .cards > [data-id]")].map((e) => e.style.transform).join() + document.querySelector(".world")!.getBoundingClientRect().y;
  if (now !== w.was) [w.was, w.since] = [now, performance.now()];
  return performance.now() - w.since! >= 200;
});

const drag = (finger: BrowserDevice, from: Point, to: Point, hold = 16) => finger.gesture([
  [0, "down", [[0, from]]],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((i): Frame => [i === 1 ? hold : 16, "move", [[0, { x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8 }]]]),
  [100, "up", [[0, to]]],
]);

/** Pans until the card's top is `y` below the top bar, its lane's last card `x` from the left: the finger on free
 * board, right of the lanes or below them. */
async function panTo(page: Page, finger: BrowserDevice, x: number, y: number) {
  for (let i = 0; i < 6; i++) {
    await still(page);
    const d = await drawn(page), by = { x: Math.max(-250, Math.min(250, x - d.last.left)), y: Math.max(-400, Math.min(400, d.shows.top + y - d.card.top)) };
    // a native board comes to rest where its scrolling lets it
    if (Math.abs(by.x) < 16 && Math.abs(by.y) < 16) return d;
    // below the lanes where they end in sight, else between two of them
    const from = { x: by.x < 0 ? 330 : 60, y: d.lane.bottom < d.shows.bottom - 60 ? Math.max(d.lane.bottom + 30, by.y < 0 ? 600 : 200) : by.y < 0 ? 600 : 200 };
    const free = await page.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest(".cards > [data-id], .lanes > [data-id], #top, #bottom"), from);
    const gap = { x: (d.lane.left + (await page.evaluate(() => document.querySelector('[data-id="l-todo"]')!.getBoundingClientRect().right))) / 2, y: from.y };
    await drag(finger, free ? from : gap, { x: (free ? from : gap).x + by.x, y: (free ? from : gap).y + by.y });
  }
  assert.fail(`the board did not come to its place: ${JSON.stringify(await drawn(page))}`);
}

/** Between the bars: the lane reaches past the screen's right edge, where the card was let go and rests. */
const inside = (r: { top: number; bottom: number }, a: typeof r) => r.top >= a.top - 1 && r.bottom <= a.bottom + 1;

for (const engine of ENGINES) for (const pan of ["camera", "native"]) {
  // WebKit's and Firefox's fingers are pointer events dispatched to the page, which a browser's own panning ignores
  if (pan === "native" && engine !== "chromium") continue;

  test(`on a phone, a card let go in a lane whose cards are above the screen comes to rest in sight, panning ${pan}, in ${engine}`, () => open(engine, `?demo&pan=${pan}`, async (page) => {
    const finger = new BrowserDevice(engine, page);
    // the card just under the top bar, the lane beside it reaching in from the right, its cards above the screen
    const was = await panTo(page, finger, 250, 12);
    assert.ok(was.last.bottom < was.shows.top && was.lane.bottom > was.shows.top + 150, `the lane's cards are above the screen: ${JSON.stringify(was)}`);
    await drag(finger, { x: was.card.left + 40, y: was.card.top + 20 }, { x: Math.min(340, was.lane.left + 100), y: was.lane.bottom - 80 }, 450);
    await still(page);
    const now = await drawn(page), moved = now.card.left - now.lane.left;
    if (moved < 0 || moved > 100) assert.fail(`the card is not in the lane: ${JSON.stringify(now)}: ${JSON.stringify((await page.evaluate(readFlight))?.entries.filter(([, kind]) => kind === "input"))}`);
    assert.ok(now.card.top > now.last.bottom, "at the end of the lane's stack");
    assert.ok(inside(now.card, now.shows), `the card at ${JSON.stringify(now.card)}, the board showing ${JSON.stringify(now.shows)}`);
    // no further than it takes, and not across
    assert.ok(now.card.top < now.shows.top + 20, `the card's top at ${now.card.top}, the top bar ending at ${now.shows.top}`);
    assert.equal(Math.round(now.lane.left), Math.round(was.lane.left));
  }, PHONE));

  test(`on a phone, a card let go in a lane where it rests in sight leaves the board where it is, panning ${pan}, in ${engine}`, () => open(engine, `?demo&pan=${pan}`, async (page) => {
    const finger = new BrowserDevice(engine, page);
    // the lane's cards in sight, and room below them
    const was = await panTo(page, finger, 250, 330);
    assert.ok(was.last.top > was.shows.top + 16, JSON.stringify(was));
    await drag(finger, { x: was.card.left + 40, y: was.card.top + 20 }, { x: Math.min(340, was.lane.left + 100), y: was.shows.bottom - 120 }, 450);
    await still(page);
    const now = await drawn(page), moved = now.card.left - now.lane.left;
    if (moved < 0 || moved > 100) assert.fail(`the card is not in the lane: ${JSON.stringify(now)}: ${JSON.stringify((await page.evaluate(readFlight))?.entries.filter(([, kind]) => kind === "input"))}`);
    assert.ok(inside(now.card, now.shows), JSON.stringify(now));
    assert.deepEqual([Math.round(now.lane.left), Math.round(now.lane.top)], [Math.round(was.lane.left), Math.round(was.lane.top)], "the board stays");
  }, PHONE));
}
