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
  const key = (command: "turn" | "escape" | "undo" | "redo") => perform(app, command, mouse);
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

test("Space turns what a key selected until the pointer moves", () => {
  /** Clicks "a", does `key`, and gives what Space turns, then what it does with the pointer moved a little. */
  const turned = (does: (app: App, mouse: Mouse, at: Point) => void) => {
    const { app, view, mouse, key } = desk([card("a", 0), card("b", 100, { x: 600 })]);
    const at = over(view, app.model.board.cards[0]!);
    mouse.down({ ...at, shiftKey: false, altKey: false }, 0);
    mouse.up(at);
    does(app, mouse, at);
    key("turn");
    const first = app.state.turned;
    app.turn(null);
    mouse.move({ x: at.x + 1, y: at.y });
    key("turn");
    return [first, app.state.turned];
  };
  assert.deepEqual(turned(() => {}), ["a", "a"]);
  assert.deepEqual(turned((app) => app.select(["b"])), ["b", "a"], "Find's Esc, a paste, a new card");
  assert.deepEqual(turned((app, mouse, at) => (app.select(["b"]), mouse.move(at))), ["b", "a"], "a move to where it is, as a browser sends once what lies there changes, is none");
  assert.deepEqual(turned((app) => app.selectAll()), [null, "a"], "nor is one of several meant");
  assert.deepEqual(turned((app) => app.select([])), ["a", "a"], "with nothing selected the pointer counts");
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

test("undo and redo show what they change off the screen, and stay still for what shows", () => {
  const { app, view, key, goal, shows } = desk([card("a", 0), card("far", 3000)]);
  app.model.perform("Colour", (b) => R.setColor(b, new Set(["far"]), 2));
  app.model.perform("Colour", (b) => R.setColor(b, new Set(["a"]), 2));
  const before = goal();
  key("undo");
  assert.deepEqual(goal(), before);
  key("undo");
  assert.ok(shows("far"));
  view.setCamera(before);
  key("redo");
  assert.ok(shows("far"));
});

test("undo of a new card off the screen shows where it was", () => {
  const { app, key, goal } = desk([card("a", 0)]);
  app.model.perform("New Card", (b) => b.cards.push(card("new", 3000)));
  key("undo");
  const v = seenFrom(goal(), app.view.area());
  assert.ok(v.y < 3000 && 3000 < v.y + v.h);
});

test("undo of a move goes to the card moved, though what it pushed shows", () => {
  const { app, key, shows } = desk([card("a", 3000), card("b", 0)]);
  app.model.perform("Move", (b) => {
    b.cards[0]!.y = 0;
    b.cards[1]!.y = 72;
  });
  key("undo");
  assert.ok(shows("a"));
});

test("of changes too far apart for one screen, undo goes to one, and to none while one shows", () => {
  const { app, key, goal, shows } = desk([card("a", 3000), card("b", -3000)]);
  app.model.perform("Colour", (b) => R.setColor(b, new Set(["a", "b"]), 2));
  key("undo");
  assert.ok(shows("a") !== shows("b"));
  const there = goal();
  key("redo");
  assert.deepEqual(goal(), there);
});
