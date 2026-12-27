// A finger on the text of a card one writes in, too tall to show above the keyboard: a clear move scrolls it, and all
// else a finger does there stays the system's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { App } from "../app.ts";
import { TextScroll } from "../text-scroll.ts";
import { ANDROID, fakePorts, type FakeView } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const text = (lines: number) => Array.from({ length: lines }, (_, i) => `line ${i + 10}`).join("\n");

async function still(view: FakeView) {
  for (let t = 0; !view.still(); t += 20) {
    assert.ok(t < 3000, "never stood still");
    await sleep(20);
  }
}

/** A phone writing in a card of `lines` lines, the caret in line 3, and a finger on its text. */
async function writing(lines = 40) {
  const app = new App({ cards: [{ id: "a", x: 20, y: 80, w: 240, text: text(lines), color: 1 }], lanes: [] }, fakePorts);
  const view = app.view as FakeView;
  view.screen = { ...ANDROID, keyboardMs: 30 };
  app.touching = true;
  app.input.doubleTap({ x: 100, y: view.cam.y + 80 + 12 + 24 * 3 + 12 });
  await still(view);
  const field = view.focused!, mark = { on: false };
  const scroll = new TextScroll(app, { selection: () => [field.caret()], onMark: () => mark.on });
  /** One finger from `y` by each of `by`, 16 ms apart, the first after `rest`. */
  const swipe = (y: number, by: number[], { rest = 16, lift = true, t = 10_000 } = {}) => {
    scroll.down(1, { x: 100, y }, t, true);
    t += rest;
    for (const d of by) {
      scroll.move(1, { x: 100, y: (y += d) }, t);
      t += 16;
    }
    if (lift) scroll.up(1, { x: 100, y }, t);
    return t;
  };
  const card = () => ({ top: view.topOf("a")!, bottom: view.topOf("a")! + view.rectOf(app.model.board.cards[0]!).h * view.cam.zoom });
  return { app, view, field, scroll, swipe, mark, card };
}

test("a finger scrolls the text to its last line and back to its first, no further, the caret where it was", async () => {
  const { app, view, field, swipe, card } = await writing(), at = field.caret(), was = card().top, a = view.area();
  swipe(300, [-30, -30, -40]);
  assert.equal(card().top, was - 100);
  for (let i = 0; i < 10; i++) swipe(400, [-150, -150]);
  assert.equal(Math.round(card().bottom), a.bottom - 16);
  for (let i = 0; i < 10; i++) swipe(100, [150, 150]);
  assert.equal(Math.round(card().top), a.top + 16);
  assert.equal(field.caret(), at);
  assert.equal(view.focused, field);
  assert.ok(app.state.editing);
});

test("a keyboard's change leaves the text where a finger scrolled it, and typing brings the caret's line back", async () => {
  const { app, view, field, swipe } = await writing();
  for (let i = 0; i < 4; i++) swipe(400, [-150, -150]);
  const y = view.cam.y;
  app.revealEditing();
  await still(view);
  assert.equal(view.cam.y, y);
  field.type("x");
  await still(view);
  const { caret, visible } = view.sight();
  assert.ok(caret && caret.y >= visible.y && caret.y + caret.h <= visible.y + visible.h);
});

test("the board goes back after the writing, though a finger scrolled the text", async () => {
  const { app, view, swipe } = await writing(), from = 0;
  swipe(400, [-150, -150]);
  app.leaveEditing();
  await still(view);
  assert.equal(Math.round(view.cam.y), from);
});

for (const [what, act] of [
  ["a tap that strays by less than a clear move", (w) => w.swipe(300, [-3, -4])],
  ["a finger that first rested, as a long press", (w) => w.swipe(300, [-40, -40], { rest: 320 })],
  ["a finger on the caret or a selection's end", (w) => { w.mark.on = true; w.swipe(300, [-40, -40]); }],
  ["the second press of a double tap, held and moved", (w) => w.swipe(300, [-40, -40], { t: w.swipe(300, []) + 80 })],
  ["a finger that moves the caret", (w) => { w.scroll.down(1, { x: 100, y: 300 }, 0, true); w.field.moveTo(3); w.app.view.camera.stop(); w.scroll.move(1, { x: 100, y: 200 }, 16); }],
  ["two fingers", (w) => { w.scroll.down(1, { x: 100, y: 300 }, 0, true); w.scroll.down(2, { x: 200, y: 300 }, 5, true); w.scroll.move(1, { x: 100, y: 200 }, 16); w.scroll.move(2, { x: 200, y: 200 }, 16); }],
] as [string, (w: Awaited<ReturnType<typeof writing>>) => unknown][]) test(`${what} scrolls nothing`, async () => {
  const w = await writing(), y = w.view.cam.y;
  act(w);
  assert.equal(w.view.cam.y, y);
});

test("a card that fits above the keyboard is not scrolled", async () => {
  const { view, swipe } = await writing(5), y = view.cam.y;
  swipe(300, [-40, -40]);
  assert.equal(view.cam.y, y);
});

test("a finger scrolls the notes on a card's back too, to their last line and their first", async () => {
  const { app, view, swipe, card } = await writing(3), a = view.area();
  app.switchSide();
  view.focused!.type(text(40));
  await still(view);
  const at = view.focused!.caret();
  for (let i = 0; i < 10; i++) swipe(100, [150, 150]);
  assert.equal(Math.round(card().top), a.top + 16);
  for (let i = 0; i < 10; i++) swipe(400, [-150, -150]);
  assert.equal(Math.round(card().bottom), a.bottom - 16);
  assert.equal(view.focused!.caret(), at);
  assert.ok(app.state.editing?.back);
});
