// What a press finds while the other person holds a card over a later one (#647): what is drawn in front.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { fakePorts } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

test("a press where a card the other holds lies over a later card finds the held one; once let go, the later card", () => {
  const app = new App({
    cards: [
      { id: "theirs", x: 0, y: 0, w: 240, text: "milk", color: 1 },
      { id: "over", x: 0, y: 0, w: 240, text: "bread", color: 1 },
    ],
    lanes: [],
  }, fakePorts);
  // the screen point of board point (10, 10)
  const o = app.view.toWorld({ x: 0, y: 0 }), u = app.view.toWorld({ x: 1, y: 1 });
  const p = { x: (10 - o.x) / (u.x - o.x), y: (10 - o.y) / (u.y - o.y) };
  assert.equal(app.input.hit(p, false).id, "over");
  app.others(new Map([["theirs", { device: "b", name: "Mia", colour: "#c33" }]]), new Map());
  assert.equal(app.input.hit(p, false).id, "theirs");
  app.others(new Map(), new Map());
  assert.equal(app.input.hit(p, false).id, "over");
  assert.deepEqual(app.model.board.cards.map((c) => c.id), ["theirs", "over"], "the stored order");
});
