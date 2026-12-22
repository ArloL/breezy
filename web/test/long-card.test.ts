// A card opened by a double tap on a phone (#625): one too tall to show whole is edited where one tapped, and the board
// moves only as far as that line needs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { App } from "../app.ts";
import { ANDROID, fakePorts, MINI, type FakeView, type Screen } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const text = (lines: number) => Array.from({ length: lines }, (_, i) => `line ${i + 10}`).join("\n");

function phone(screen: Screen, lines: number, y = 80) {
  const app = new App({ cards: [{ id: "a", x: 20, y, w: 240, text: text(lines), color: 1 }], lanes: [] }, fakePorts);
  const view = app.view as FakeView;
  view.screen = { ...screen, keyboardMs: 30 };
  app.touching = true;
  return { app, view, field: () => view.focused! };
}

async function still(view: FakeView) {
  for (let t = 0; !view.still(); t += 20) {
    assert.ok(t < 3000, "never stood still");
    await sleep(20);
  }
}

/** Where line `n` of the card is, by its middle. */
const lineAt = (view: FakeView, n: number) => view.cam.y + (80 + 12 + 24 * n + 12) * view.cam.zoom;

function inSight(view: FakeView) {
  const { caret, visible } = view.sight();
  assert.ok(caret && caret.y >= visible.y && caret.y + caret.h <= visible.y + visible.h, `the caret ${JSON.stringify(caret)} in ${JSON.stringify(visible)}`);
}

for (const [name, screen] of [["a Pixel", ANDROID], ["an iPhone 13 mini", MINI]] as const) {
  test(`a double tap on a line in sight of a card too tall puts the caret there and leaves the board, on ${name}`, async () => {
    const { app, view, field } = phone(screen, 40), was = view.cam.y;
    app.input.doubleTap({ x: 100, y: lineAt(view, 3) });
    await still(view);
    assert.equal(field().caret(), text(3).length + 1);
    assert.equal(view.cam.y, was);
    field().type("x\ny");
    assert.deepEqual(app.model.board.cards[0]!.text.split("\n").slice(2, 6), ["line 12", "x", "yline 13", "line 14"]);
    await still(view);
    inSight(view);
  });

  test(`a double tap on a line the keyboard covers moves the board until that line stands above it, on ${name}`, async () => {
    const { app, view, field } = phone(screen, 40);
    app.input.doubleTap({ x: 100, y: lineAt(view, 20) });
    await still(view);
    assert.equal(field().caret(), text(20).length + 1);
    assert.equal(Math.round(lineAt(view, 20) + 12), view.area().bottom - 16);
  });

  test(`a double tap at 75 % zooms a card too tall about the line tapped, on ${name}`, async () => {
    const { app, view, field } = phone(screen, 40);
    view.setCamera({ x: 0, y: -340, zoom: 0.75 });
    const y = lineAt(view, 25);
    app.input.doubleTap({ x: 100, y });
    await still(view);
    assert.equal(field().caret(), text(25).length + 1);
    assert.equal(Math.round(lineAt(view, 25)), Math.round(y));
  });

  test(`a card that fits until the keyboard is up gets its caret where one tapped then, on ${name}`, async () => {
    const { app, view, field } = phone(screen, 20);
    app.input.doubleTap({ x: 100, y: lineAt(view, 3) });
    assert.equal(field().caret(), text(20).length);
    await still(view);
    assert.equal(field().caret(), text(3).length + 1);
    inSight(view);
  });

  test(`a card that fits above the keyboard keeps its caret at the end, on ${name}`, async () => {
    const { app, view, field } = phone(screen, 5);
    app.input.doubleTap({ x: 100, y: lineAt(view, 1) });
    await still(view);
    assert.equal(field().caret(), text(5).length);
  });
}

test("a caret moved, or a key typed, before the keyboard is up stays where it is", async () => {
  for (const act of [(f: FakeView["focused"]) => f!.moveTo(3), (f: FakeView["focused"]) => f!.type("x")]) {
    const { app, view, field } = phone(MINI, 20);
    app.input.doubleTap({ x: 100, y: lineAt(view, 5) });
    act(field());
    const at = field().caret();
    // as a page's selectionchange does
    app.revealEditing();
    await still(view);
    assert.equal(field().caret(), at);
  }
});

test("a mouse's double-click on a card too tall puts the caret at its end", () => {
  const { app, view, field } = phone({ ...MINI, keyboard: 0 }, 40), p = { x: 100, y: lineAt(view, 3) };
  app.touching = false;
  app.input.doubleClick(p, app.input.hit(p, false));
  assert.equal(field().caret(), text(40).length);
});
