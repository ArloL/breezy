// What the selection bar acts on while a search shows its hit (#548), and what of the hit shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import { DESKTOP, fakePorts, MINI, type FakeView } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const board = () => ({
  cards: [
    { id: "a", x: 0, y: 0, w: 240, text: "milk", color: 1 },
    { id: "b", x: 0, y: 3000, w: 240, text: "bread", color: 1 },
  ],
  lanes: [],
});

test("a search hit shown leaves no other card selected for the bar and ⌫ to act on", () => {
  const app = new App(board(), fakePorts);
  app.select(["a"]);
  app.reveal({ id: "b", side: "front" } as never);
  assert.equal(app.state.found, "b");
  assert.deepEqual(app.selectedCards().map((c) => c.id), []);
  app.removeSelection();
  assert.deepEqual(app.model.board.cards.map((c) => c.id), ["a", "b"]);
});

test("a card selected while the hit shows stays selected when the hit is shown again", () => {
  const app = new App(board(), fakePorts);
  app.reveal({ id: "b", side: "front" } as never);
  app.select(["a"]);
  app.reveal({ id: "b", side: "front" } as never, true);
  assert.deepEqual(app.selectedCards().map((c) => c.id), ["a"]);
});

// Of a lane too big for the window the middle was shown, its name far above (#622).
const WINDOWS = { "a wide window": { ...DESKTOP, w: 1600, h: 1000, top: 114, bottom: 926 }, "an iPhone 13 mini": { ...MINI, top: 114 } };
for (const [where, screen] of Object.entries(WINDOWS)) {
  const shown = (rect: { w: number; h: number }, zoom: number) => {
    const app = new App({ cards: [], lanes: [{ id: "l", x: 480, y: 4800, title: "Garden", ...rect }] }, fakePorts), view = app.view as FakeView;
    view.screen = screen;
    view.setCamera({ x: 0, y: 0, zoom });
    app.reveal({ id: "l", side: "title" });
    const { x, y } = view.toScreen({ x: 480, y: 4800 });
    return { x, y, w: rect.w * zoom, h: rect.h * zoom };
  };

  test(`a search hit on a lane longer or wider than the window shows its name, on ${where}`, () => {
    for (const zoom of [0.5, 1, 2]) for (const rect of [{ w: 288, h: 4800 }, { w: 4800, h: 4800 }]) {
      const r = shown(rect, zoom), name = R.LANE_HEADER * zoom;
      assert.ok(r.y >= screen.top && r.y + name <= screen.bottom, `${rect.w}×${rect.h} at ${zoom}: its header at ${r.y}, the board from ${screen.top} to ${screen.bottom}`);
      assert.ok(r.x >= 0 && r.x < screen.w / 2, `${rect.w}×${rect.h} at ${zoom}: its left edge at ${r.x}`);
    }
  });

  test(`a search hit on a lane that only just fits the window's width is shown whole across, on ${where}`, () => {
    const zoom = 1.25, r = shown({ w: (screen.w - 8) / zoom, h: 4800 }, zoom);
    assert.equal(r.x + r.w / 2, screen.w / 2);
  });

  test(`a search hit on a lane that fits is centred, on ${where}`, () => {
    const r = shown({ w: 288, h: 240 }, 1);
    assert.deepEqual([r.x + r.w / 2, r.y + r.h / 2], [screen.w / 2, (screen.top + screen.bottom) / 2]);
  });
}
