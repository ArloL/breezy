// After what one did oneself, the view moves the least that shows the result, and stays still if it shows already.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { seenFrom } from "../camera.ts";
import { perform } from "../keys.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import type { Board, Cam, Point } from "../types.ts";
import { DESKTOP, fakePorts, type FakeView } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const card = (id: string, y: number, more: { x?: number; notes?: string; text?: string } = {}) => ({ id, x: 0, y, w: 240, text: id, color: 1, ...more });

function desk(cards: Board["cards"], cam: Cam = { x: 100, y: 100, zoom: 1 }) {
  const app = new App({ cards, lanes: [] }, fakePorts), view = app.view as FakeView;
  view.screen = DESKTOP;
  view.setCamera(cam);
  const mouse = new Mouse(app);
  const key = (command: "turn" | "escape") => perform(app, command, mouse);
  const goal = () => ({ ...view.camera.goal() });
  /** Whether card `id` is wholly on the screen, once the camera gets there. */
  const shows = (id: string) => {
    const r = view.rectOf(R.card(app.model.board, id)!), v = seenFrom(goal(), view.area());
    return r.x >= v.x && r.y >= v.y && r.x + r.w <= v.x + v.w && r.y + r.h <= v.y + v.h;
  };
  return { app, view, mouse, key, goal, shows };
}

const long = Array(60).fill("line").join("\n");
/** The screen point 10 in from card `id`'s top left. */
const over = (view: FakeView, c: Point) => view.toScreen({ x: c.x + 10, y: c.y + 10 });

for (const [name, notes] of [["fits", Array(16).fill("line").join("\n")], ["is too tall", long]] as const) {
  test(`Space again, the pointer still, turns back a card whose back ${name}, and the board returns`, () => {
    const { app, view, mouse, key, goal } = desk([card("a", 500, { notes }), card("b", 600)]);
    const before = goal();
    mouse.pointer = over(view, app.model.board.cards[0]!);
    key("turn");
    assert.notDeepEqual(goal(), before);
    view.setCamera(goal());
    key("turn");
    assert.equal(app.state.turned, null);
    assert.deepEqual(goal(), before);
  });
}

test("Space over another card, the pointer moved, turns that one", () => {
  const { app, view, mouse, key, goal } = desk([card("a", 500, { notes: long }), card("b", 100, { x: 600 })]);
  mouse.pointer = over(view, app.model.board.cards[0]!);
  key("turn");
  view.setCamera(goal());
  mouse.pointer = over(view, app.model.board.cards[1]!);
  key("turn");
  assert.equal(app.state.turned, "b");
});

test("turned back after the board moved down a long back, the front shows", () => {
  const { app, view, key, goal, shows } = desk([card("a", 0, { notes: long })]);
  app.flip("a");
  view.setCamera({ ...goal(), y: goal().y - 1000 });
  key("escape");
  assert.ok(shows("a"));
});

test("turned back after one panned right away from it, the board stays", () => {
  const { app, view, key, goal } = desk([card("a", 0, { notes: long })]);
  app.flip("a");
  view.setCamera({ ...goal(), x: goal().x - 3000 });
  const there = goal();
  key("escape");
  assert.deepEqual(goal(), there);
});
