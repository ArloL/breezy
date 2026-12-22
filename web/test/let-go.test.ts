// What a finger leaves selected where it lets a card go, which the next swipe begun on the card would move (#629).
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Gestures } from "../gestures.ts";
import { Mouse } from "../mouse.ts";
import type { Point } from "../types.ts";
import { fakePorts, type FakeView } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** Loose cards `a` and `b`, one below the other, and lane `l` beside them. */
function board(touching = true) {
  const card = (id: string, y: number) => ({ id, x: 0, y, w: 240, text: id, color: 1 });
  const app = new App({ cards: [card("a", 0), card("b", 96)], lanes: [{ id: "l", x: 480, y: 0, w: 288, h: 240, title: "l" }] }, fakePorts);
  app.touching = touching;
  const finger = new Gestures(app.input), mouse = new Mouse(app);
  let t = 0;
  const item = (id: string) => [...app.model.board.cards, ...app.model.board.lanes].find((i) => i.id === id)!;
  const at = (id: string) => {
    app.view.setCamera({ x: 20, y: 200, zoom: 1 });
    const s = (app.view as FakeView).toScreen(item(id));
    return { x: s.x + 40, y: s.y + 20 };
  };
  /** A finger down on `id`, for `ms` before it goes `by` a way: what that did. */
  const drag = (id: string, ms: number, by: Point, end: "up" | "cancel" | "second finger" = "up") => {
    const p = at(id), q = { x: p.x + by.x, y: p.y + by.y };
    finger.down(1, p.x, p.y, t += 1000);
    finger.tick(t += ms);
    finger.move(1, q.x, q.y, t += 1);
    const did = app.input.drag!.action;
    if (end === "cancel") finger.cancel(1);
    if (end === "second finger") finger.down(2, 300, 600, t += 100);
    finger.up(1, q.x, q.y, t += 100);
    finger.up(2, 300, 600, t);
    return did;
  };
  return {
    app, item, colour: (id: string) => app.model.board.cards.find((c) => c.id === id)!.color,
    selected: () => [...app.state.selection].sort(),
    /** What a swipe begun on `id` does. */
    swipe: (id: string) => drag(id, 0, { x: 0, y: -48 }),
    carry: (id: string, end?: "cancel" | "second finger") => drag(id, 400, { x: 0, y: 240 }, end),
    /** A finger that holds `id` and lets go `x` beside where it went down. */
    stray: (id: string, x: number) => drag(id, 400, { x, y: 0 }),
    /** A finger down on `id` and up again after `ms`. */
    press(id: string, ms: number) {
      const p = at(id);
      finger.down(1, p.x, p.y, t += 1000);
      finger.up(1, p.x, p.y, t += ms);
    },
    mouseDrag(id: string) {
      const p = at(id);
      mouse.down({ ...p, shiftKey: false, altKey: false }, t += 1000);
      mouse.move({ x: p.x, y: p.y + 240 });
      mouse.up({ x: p.x, y: p.y + 240 });
    },
  };
}

test("a swipe on a card just dropped scrolls the board, and moving it again takes a hold", () => {
  const b = board();
  assert.equal(b.carry("a"), "move");
  const { x, y } = b.item("a");
  assert.equal(y, 240);
  assert.equal(b.swipe("a"), "pan");
  assert.deepEqual({ x: b.item("a").x, y: b.item("a").y }, { x, y });
  assert.equal(b.carry("a"), "move");
  assert.equal(b.item("a").y, 480);
});

test("a swipe on any of several cards just dropped scrolls the board", () => {
  const b = board();
  b.press("a", 50);
  b.press("b", 400);
  assert.equal(b.swipe("b"), "move");
  assert.deepEqual([b.item("a").y, b.item("b").y], [-48, 48]);
  assert.deepEqual([b.swipe("a"), b.swipe("b")], ["pan", "pan"]);
});

test("a swipe on a card a second finger's touch dropped scrolls the board", () => {
  const b = board();
  b.carry("a", "second finger");
  assert.equal(b.item("a").y, 240);
  assert.equal(b.swipe("a"), "pan");
});

test("a swipe on a card just duplicated, or on its copy, scrolls the board, the copy staying selected, and moving it takes a hold", () => {
  const b = board();
  b.press("b", 50);
  const [copy] = b.app.duplicateSelection();
  assert.deepEqual([b.swipe(copy!), b.swipe("b"), b.swipe(copy!)], ["pan", "pan", "pan"]);
  assert.deepEqual(b.selected(), [copy]);
  assert.equal(b.carry(copy!), "move");
  assert.deepEqual(b.selected(), []);
});

test("duplicate again and again makes one more copy each time, a swipe between them or not", () => {
  const b = board();
  b.press("b", 50);
  for (const cards of [3, 4, 5]) {
    const ids = b.app.duplicateSelection();
    assert.deepEqual(b.selected(), ids);
    assert.equal(b.app.model.board.cards.filter((c) => c.text === "b").length, cards - 1);
    if (cards === 4) assert.equal(b.swipe(ids[0]!), "pan");
  }
});

test("a swipe on any of several copies scrolls the board, and one hold moves them all", () => {
  const b = board();
  b.press("a", 50);
  b.press("b", 400);
  const [first, second] = b.app.duplicateSelection() as [string, string];
  assert.deepEqual([b.swipe(first), b.swipe(second)], ["pan", "pan"]);
  const was = [b.item(first).y, b.item(second).y];
  assert.equal(b.carry(first), "move");
  assert.deepEqual([b.item(first).y, b.item(second).y], was.map((y) => y + 240));
});

test("a copy tapped, or selected with another card, moves under the next swipe", () => {
  const b = board();
  b.press("b", 50);
  const [copy] = b.app.duplicateSelection();
  b.press(copy!, 50);
  assert.equal(b.swipe(copy!), "move");
  b.press("b", 50);
  const [other] = b.app.duplicateSelection();
  b.press("a", 400);
  assert.equal(b.swipe(other!), "move");
});

test("a hold that strays and leaves the card where it was leaves the selection", () => {
  const b = board();
  b.press("a", 50);
  b.press("b", 400);
  for (const x of [9, -10, 11]) {
    assert.equal(b.stray("a", x), "move");
    assert.deepEqual([b.item("a").x, b.item("a").y], [0, 0]);
    assert.deepEqual(b.selected(), ["a", "b"]);
  }
});

test("a hold that strays selects the card it held, as one that stays put does", () => {
  const b = board();
  assert.equal(b.stray("a", 10), "move");
  assert.deepEqual(b.selected(), ["a"]);
});

test("a copy a hold strayed on still scrolls the board under a swipe", () => {
  const b = board();
  b.press("b", 50);
  const [copy] = b.app.duplicateSelection();
  b.stray(copy!, 10);
  assert.deepEqual(b.selected(), [copy]);
  assert.equal(b.swipe(copy!), "pan");
});

test("the bar acts on a card just dropped only once it is tapped", () => {
  const b = board();
  b.carry("a");
  b.app.colour(3);
  b.app.removeSelection();
  assert.equal(b.colour("a"), 1);
  b.press("a", 50);
  b.app.colour(3);
  assert.equal(b.colour("a"), 3);
});

test("a hold without a move goes on selecting the card, which the next swipe moves", () => {
  const b = board();
  b.press("a", 400);
  assert.deepEqual(b.selected(), ["a"]);
  assert.equal(b.swipe("a"), "move");
});

test("a drag the system took leaves the selection as it was", () => {
  const b = board();
  b.press("a", 50);
  b.carry("a", "cancel");
  assert.equal(b.item("a").y, 0);
  assert.deepEqual(b.selected(), ["a"]);
});

test("a swipe on a lane just dropped scrolls the board", () => {
  const b = board();
  assert.equal(b.carry("l"), "lane");
  assert.equal(b.item("l").y, 240);
  assert.equal(b.swipe("l"), "pan");
});

test("a mouse's card stays selected where it is dropped, and its copy once duplicated", () => {
  const b = board(false);
  b.mouseDrag("a");
  assert.equal(b.item("a").y, 240);
  assert.deepEqual(b.selected(), ["a"]);
  assert.deepEqual(b.app.duplicateSelection(), b.selected());
});
