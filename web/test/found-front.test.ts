// What a press finds while a search's hit is drawn over the others (#549), and when the other person removes the hit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { fakePorts } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const board = () => ({
  cards: [
    { id: "hit", x: 0, y: 0, w: 240, text: "milk", color: 1 },
    { id: "over", x: 0, y: 0, w: 240, text: "bread", color: 1 },
  ],
  lanes: [],
});

test("a press where the hit lies under a later card finds the hit; once the hit is gone, the card", () => {
  const app = new App(board(), fakePorts);
  // the screen point of board point (10, 10), as the camera has it now
  const at = () => {
    const o = app.view.toWorld({ x: 0, y: 0 }), u = app.view.toWorld({ x: 1, y: 1 });
    return { x: (10 - o.x) / (u.x - o.x), y: (10 - o.y) / (u.y - o.y) };
  };
  let p = at();
  assert.equal(app.input.hit(p, false).id, "over");
  app.reveal({ id: "hit", side: "front" });
  p = at();
  assert.equal(app.input.hit(p, false).id, "hit");
  // the other person deletes it
  app.model.replace({ cards: [board().cards[1]!], lanes: [] });
  p = at();
  assert.equal(app.input.hit(p, false).id, "over");
});

test("a press where the card being written has grown over a later one finds it (#742)", () => {
  const app = new App(board(), fakePorts);
  app.beginEdit("hit");
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  assert.equal(app.input.hit({ x: 10, y: 10 }, false).id, "hit");
});
