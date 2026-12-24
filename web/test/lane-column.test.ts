// A lane's cards stand in one column after its corner was dragged: those it had go along with it, as one step.
// BreezyKit's CanvasCoreTests play the same drags.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import type { Board, Card } from "../types.ts";
import { fakePorts } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const card = (id: string, x: number, y: number): Card => ({ id, x, y, w: 240, text: id, color: 1 });
const CORNER = { x: 282, y: 714 };

/** Lane "l" with a and b stacked in it, z loose beside it and m a lane further right with n in it. */
function open() {
  const board: Board = { cards: [card("a", 24, 72), card("b", 24, 144), card("z", 1200, 72), card("n", 840, 72)], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "L" }, { id: "m", x: 816, y: 0, w: 288, h: 720, title: "M" }] };
  const app = new App(board, fakePorts), mouse = new Mouse(app);
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  return { app, mouse, xs: (...ids: string[]) => ids.map((id) => R.card(app.model.board, id)!.x), was: structuredClone(board) };
}

for (const dw of [48, 24, -24, -48, 264]) {
  test(`a lane's corner dragged ${dw} pt across takes its cards along, and a card made or dropped there later joins them`, () => {
    const { app, mouse, xs, was } = open(), { model } = app;
    mouse.down({ ...CORNER, shiftKey: false, altKey: false }, 0);
    mouse.move({ x: CORNER.x + dw, y: CORNER.y + 48 });
    const want = R.card(model.board, "a")!.x;
    assert.notEqual(want, 24, "while it is dragged");
    assert.deepEqual(xs("a", "b", "z", "n"), [want, want, 1200, 840], "while it is dragged");
    assert.deepEqual([...app.state.held].sort(), ["a", "b", "l"], "held, for the other to see them go");
    mouse.up({ x: CORNER.x + dw, y: CORNER.y + 48 });
    assert.deepEqual(xs("a", "b", "z", "n"), [want, want, 1200, 840]);
    assert.deepEqual(R.lane(model.board, "l")!.w, 288 + dw);

    const resized = structuredClone(model.board);
    model.undo();
    assert.deepEqual(model.board, was, "one step back");
    model.redo();
    assert.deepEqual(model.board, resized);

    // in its first column, of two at the widest
    app.newCard({ x: 100, y: 400 }, "centre");
    const made = app.state.editing!.id;
    model.update((b) => R.setText(b, made, "made"));
    app.endEditing();
    mouse.down({ x: 1320, y: 80, shiftKey: false, altKey: false }, 0);
    mouse.move({ x: 100, y: 500 });
    mouse.up({ x: 100, y: 500 });
    assert.deepEqual(R.cardsInLane(model.board, "l", app.heightOf).map((c) => [c.id, c.x]).sort(), [["a", want], ["b", want], [made, want], ["z", want]].sort());
  });
}

test("a lane's corner dragged down alone moves none of its cards, ragged as they may be", () => {
  const { app, mouse, xs } = open();
  app.model.perform("Move", (b) => (R.card(b, "b")!.x = 36));
  mouse.down({ ...CORNER, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: CORNER.x + 4, y: CORNER.y + 96 });
  mouse.up({ x: CORNER.x + 4, y: CORNER.y + 96 });
  assert.deepEqual(xs("a", "b"), [24, 36]);
  assert.equal(R.lane(app.model.board, "l")!.h, 816);
});

test("a lane's corner dragged across leaves the card another holds where it is, and takes the others along", () => {
  const { app, mouse, xs } = open();
  app.others(new Map([["b", { device: "d", name: "Other", colour: "#000" }]]), new Map());
  mouse.down({ ...CORNER, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: CORNER.x + 48, y: CORNER.y });
  assert.deepEqual(xs("a", "b"), [48, 24]);
  assert.deepEqual([...app.state.held].sort(), ["a", "l"]);
  mouse.up({ x: CORNER.x + 48, y: CORNER.y });
  assert.deepEqual(xs("a", "b"), [48, 24]);
});

test("a lane's corner drag given up puts its cards back", () => {
  const { app, mouse, was } = open();
  mouse.down({ ...CORNER, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: CORNER.x + 48, y: CORNER.y });
  mouse.cancel();
  assert.deepEqual(app.model.board, was);
});

test("a lane of two columns narrowed to one stacks them in the one, by their tops and then as the board has them, and ⌘Z parts them again", () => {
  const board: Board = { cards: [card("a", 18, 72), card("b", 18, 144), card("p", 294, 72), card("q", 294, 144)], lanes: [{ id: "l", x: 0, y: 0, w: 552, h: 720, title: "L" }] };
  const app = new App(structuredClone(board), fakePorts), mouse = new Mouse(app);
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  mouse.down({ x: 546, y: 714, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 282, y: 714 });
  mouse.up({ x: 282, y: 714 });
  const now = app.model.board.cards.toSorted((p, q) => p.y - q.y);
  assert.deepEqual(now.map((c) => [c.id, c.x]), [["a", 24], ["p", 24], ["b", 24], ["q", 24]]);
  for (const [i, c] of now.entries()) if (i) assert.ok(c.y >= now[i - 1]!.y + app.heightOf(now[i - 1]!.id), `${c.id} below ${now[i - 1]!.id}`);
  app.model.undo();
  assert.deepEqual(app.model.board, board);
});

test("a lane narrowed to one column and widened past where it began, in one drag, has its cards in the columns under where they stood as it began", () => {
  const board: Board = { cards: [card("a", 18, 72), card("p", 294, 72)], lanes: [{ id: "l", x: 0, y: 0, w: 552, h: 720, title: "L" }] };
  const app = new App(board, fakePorts), mouse = new Mouse(app);
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  mouse.down({ x: 546, y: 714, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 498, y: 714 });
  assert.deepEqual(app.model.board.cards.map((c) => c.x), [132, 132], "in one column meanwhile");
  mouse.move({ x: 570, y: 714 });
  // not both in the first, under where the last step had them
  assert.deepEqual(app.model.board.cards.map((c) => c.x), [24, 312]);
  mouse.up({ x: 570, y: 714 });
  assert.deepEqual(app.model.board.cards.map((c) => [c.x, c.y]), [[24, 72], [312, 72]]);
});

test("what a reload and the other person read has the cards where the corner's drag took them", async () => {
  const { Store } = await import("../sync/store.ts"), { Binding } = await import("../binding.ts"), { settle } = await import("./helpers/store.ts");
  const store = new Store();
  const id = store.createBoard("B", { cards: [card("a", 24, 72), card("b", 24, 144)], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "L" }] });
  settle(store);
  const restack = (b: Board) => R.gravity(b, () => 48);
  const app = new App(store.board(id), fakePorts), binding = new Binding(store, app.model, id, restack), mouse = new Mouse(app);
  app.model.onChange = () => binding.changed();
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  mouse.down({ ...CORNER, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: CORNER.x + 24, y: CORNER.y });
  mouse.up({ x: CORNER.x + 24, y: CORNER.y });
  binding.flush();
  const read = store.board(id);
  restack(read);
  assert.deepEqual(read.cards.map((c) => [c.id, c.x, c.y]), [["a", 36, 72], ["b", 36, 144]]);
  assert.equal(R.lane(read, "l")!.w, 312);
  app.model.undo();
  binding.flush();
  const back = store.board(id);
  restack(back);
  assert.deepEqual(back.cards.map((c) => [c.id, c.x, c.y]), [["a", 24, 72], ["b", 24, 144]]);
});
