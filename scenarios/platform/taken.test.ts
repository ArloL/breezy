// A card the other person drags and lets go (#647), frame by frame, in headless Chromium, Firefox and WebKit. A demo page
// has nobody else: the view is told what a live layer would tell it, who holds the card and where. What is drawn over it
// is read from the page's own stacking, as `drop.test.ts` does.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { CARD, demo, doubleClick, ENGINES } from "./page.ts";

const open = demo();

interface Frame { x: number; y: number; over: string[] }

/** The other person holds the first card, `by` from its place, or has let it go (null). */
const other = (page: Page, by: { x: number; y: number } | null) => page.evaluate(async ([id, by]) => {
  const { View } = (await import("/view.js" as string)) as typeof import("../../web/view.ts");
  // the page keeps its view to itself
  const w = window as unknown as { view?: InstanceType<typeof View>; board?: () => import("../../web/types.ts").Board }, { render } = View.prototype;
  if (!w.view) {
    await new Promise<void>((seen) => {
      View.prototype.render = function () {
        View.prototype.render = render;
        w.view = this;
        w.board = this.shown;
        seen();
        render.call(this);
      };
      dispatchEvent(new Event("resize"));
    });
  }
  const view = w.view!, board = w.board!;
  view.state.taken = new Map(by ? [[id!, { device: "b", name: "Mia", colour: "#c33" }]] : []);
  view.shown = by ? () => ({ ...board(), cards: board().cards.map((c) => c.id === id ? { ...c, x: c.x + by.x, y: c.y + by.y } : c) }) : board;
  view.invalidate();
}, [CARD, by] as const);

/** Each frame from now on until the card has stood still for 200 ms, and with `toMove` only once it has moved: where it is, and the cards overlapping it that are
 * drawn over it. */
const frames = (page: Page, toMove = false) => page.evaluate(([id, toMove]) => new Promise<Frame[]>((done) => {
  const z = (e: Element) => Number(getComputedStyle(e).zIndex) || 0, card = document.querySelector(`[data-id="${id}"]`)!;
  const seen: Frame[] = [];
  let since = performance.now();
  const from = performance.now(), start = card.getBoundingClientRect();
  const look = () => {
    const r = card.getBoundingClientRect(), all = [...document.querySelectorAll(".cards > .card")];
    const over = all.filter((o) => {
      const b = o.getBoundingClientRect();
      const after = z(o) - z(card) || all.indexOf(o) - all.indexOf(card);
      return after > 0 && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
    }).map((o) => (o as HTMLElement).dataset.id!);
    const last = seen.at(-1);
    seen.push({ x: r.x, y: r.y, over });
    if (!last || last.x !== r.x || last.y !== r.y) since = performance.now();
    // 5 s for one that never moves, which the count of frames then fails
    const waiting = toMove && r.x === start.x && r.y === start.y && performance.now() - from < 5000;
    if (!waiting && performance.now() - since >= 200) return done(seen);
    requestAnimationFrame(look);
  };
  look();
}), [CARD, toMove] as const);

const covered = (seen: Frame[]) => seen.flatMap((f, i) => f.over.length ? [`frame ${i}: ${f.over}`] : []);

for (const engine of ENGINES) test(`a card the other person drags over others is drawn over them, and stays so let go until it rests, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const order = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > .card")].map((c) => c.dataset.id));
  const was = await order();
  // down its lane until it covers the third and one of the next lane, as drop.test.ts's own drag
  for (let i = 1; i <= 5; i++) await other(page, { x: 24 * i, y: 30 * i });
  await page.waitForSelector(`[data-id="${CARD}"].taken`);
  const held = await frames(page);
  assert.deepEqual(covered(held.slice(-1)), [], "cards over it while the other holds it");
  // what shows is what a press finds: where it covers a later card, a double click is refused, as anywhere on it
  const at = await page.evaluate((id) => {
    const a = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect(), b = document.querySelector('[data-id="c-goals"]')!.getBoundingClientRect();
    return { x: (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2, y: (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2 };
  }, CARD);
  await doubleClick(page, at);
  await page.waitForSelector(`[data-id="${CARD}"][data-who="Mia has it"]`);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > .selected")].map((c) => c.dataset.id)), []);
  // watched from before it is let go: asked for after, a busy runner's slide was all but over (run 51452424960)
  const sliding = frames(page, true);
  await other(page, null);
  const seen = await sliding, moving = seen.filter((f, i) => i && (f.x !== seen[i - 1]!.x || f.y !== seen[i - 1]!.y));
  assert.ok(moving.length > 5, `it slid to its place in ${moving.length} frames`);
  assert.deepEqual(covered(seen), [], "cards over it after the other let go");
  await page.waitForFunction((id) => Number(document.querySelector<HTMLElement>(`[data-id="${id}"]`)!.style.zIndex) < 100, CARD, { timeout: 2000 });
  assert.deepEqual(await order(), was, "the cards' order");
}, { reducedMotion: "no-preference" }));
