// What the selection bar acts on while a search shows its hit (#548).
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { fakePorts } from "./fakes.ts";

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
