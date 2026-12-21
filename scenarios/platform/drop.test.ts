// A card let go over others, frame by frame, in headless Chromium, Firefox and WebKit: by mouse in each, by touch in
// Chromium, the one Playwright moves a finger in. What is drawn over it is read from the page's own stacking.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { CARD, demo, ENGINES, middleOf } from "./page.ts";

const open = demo();

interface Frame { t: number; /** after the release */ gone: boolean; x: number; y: number; scale: number; /** the cards overlapping it that are drawn over it */ over: string[] }

/** Notes each frame from now on until the card, let go, has stood still for 200 ms, for `frames` to read. Its springs go
 * by the clock, so where a browser draws no frames for a while, as WebKit on CI now and then (#539), it would jump to its
 * place: the page's clock moves by at most a 60 Hz frame from one frame to the next meanwhile. */
const watch = (page: Page) => page.evaluate((id) => {
  const z = (e: Element) => Number(getComputedStyle(e).zIndex) || 0, card = document.querySelector(`[data-id="${id}"]`)!;
  (window as unknown as { seen: Promise<Frame[]> }).seen = new Promise((done) => {
    const seen: Frame[] = [], clock = () => Performance.prototype.now.call(performance);
    let real = clock(), t = real, since = t, gone = false;
    performance.now = () => t;
    addEventListener("pointerup", () => gone = true, { capture: true, once: true });
    const look = () => {
      const was = real;
      real = clock();
      t += Math.min(real - was, 1000 / 60);
      const r = card.getBoundingClientRect(), all = [...document.querySelectorAll(".cards > .card")];
      const over = all.filter((o) => {
        const b = o.getBoundingClientRect();
        const after = z(o) - z(card) || all.indexOf(o) - all.indexOf(card);
        return after > 0 && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
      }).map((o) => (o as HTMLElement).dataset.id!);
      const last = seen.at(-1);
      seen.push({ t, gone, x: r.x, y: r.y, scale: new DOMMatrix(getComputedStyle(card).transform).a, over });
      if (!gone || !last || last.x !== r.x || last.y !== r.y) since = t;
      if (t - since >= 200) {
        Reflect.deleteProperty(performance, "now");
        return done(seen);
      }
      requestAnimationFrame(look);
    };
    look();
  });
}, CARD);
const frames = (page: Page) => page.evaluate(() => (window as unknown as { seen: Promise<Frame[]> }).seen);

/** Drags the first card down its lane until it covers the third and one of the next lane, as `by` moves, lets it go, and
 * checks every frame from then. */
async function drops(page: Page, by: { down(x: number, y: number): Promise<unknown>; move(x: number, y: number): Promise<unknown>; up(): Promise<unknown> }) {
  const from = await middleOf(page, "Plan the offsite");
  const zoom = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".world")!).transform).a);
  await by.down(from.x, from.y);
  for (let i = 1; i <= 5; i++) await by.move(from.x + 24 * i * zoom, from.y + 30 * i * zoom);
  await page.waitForFunction((id) => document.querySelector(`[data-id="${id}"].held.lifted`), CARD);
  await watch(page);
  await by.up();
  const seen = await frames(page), moving = seen.filter((f, i) => i && f.gone && (f.x !== seen[i - 1]!.x || f.y !== seen[i - 1]!.y));
  assert.ok(moving.length > 5, `it slid to its place in ${moving.length} frames`);
  assert.deepEqual(seen.filter((f) => f.over.length).map((f) => `${Math.round(f.t - seen[0]!.t)} ms: ${f.over}`), [], "frames with cards over it");
  await page.waitForFunction((id) => Number(document.querySelector<HTMLElement>(`[data-id="${id}"]`)!.style.zIndex) < 100, CARD, { timeout: 2000 });
}

for (const engine of ENGINES) test(`a card let go by the mouse stays over the others until it rests, in ${engine}`, () => open(engine, "?demo", (page) =>
  drops(page, {
    down: async (x, y) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
    },
    move: (x, y) => page.mouse.move(x, y),
    up: () => page.mouse.up(),
  }), { reducedMotion: "no-preference" }));

test("a card let go by a finger stays over the others until it rests, in chromium", () => open("chromium", "?demo", async (page) => {
  const finger = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: { x: number; y: number }[]) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: at });
  await drops(page, {
    down: async (x, y) => {
      await touch("touchStart", [{ x, y }]);
      await page.waitForSelector(".card.lifted");
    },
    move: (x, y) => touch("touchMove", [{ x, y }]),
    up: () => touch("touchEnd", []),
  });
}, { reducedMotion: "no-preference", hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 } }));
