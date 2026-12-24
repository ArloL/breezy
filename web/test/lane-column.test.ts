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
    assert.deepEqual(R.lane(model.board, "l")!.w, Math.max(264, 288 + dw));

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

// #750, point 4: the corner stops a step of the grid wider than the lane's widest card. BreezyKit's CanvasCoreTests play the same drags.
const at = (x: number, y = CORNER.y) => ({ x, y, shiftKey: false, altKey: false });
const size = (app: App, id = "l") => [R.lane(app.model.board, id)!.w, R.lane(app.model.board, id)!.h];

test("a lane's corner dragged to less than its cards stops a grid wider than them, is drawn no narrower, and stays so let go; ⌘Z and ⇧⌘Z as ever", (t) => {
  const { app, mouse, xs, was } = open(), { model } = app;
  // ends the drag where a check fails, or its scrolling at the edge would keep the file open
  t.after(() => mouse.cancel());
  mouse.down(at(CORNER.x), 0);
  for (const x of [200, 30, -400]) {
    mouse.move({ x, y: CORNER.y });
    assert.deepEqual([size(app), app.state.float, xs("a", "b", "z", "n")], [[264, 720], { w: 0, h: 0 }, [12, 12, 1200, 840]], `dragged to ${x}`);
  }
  mouse.up({ x: -400, y: CORNER.y });
  assert.deepEqual([size(app), xs("a", "b", "z", "n")], [[264, 720], [12, 12, 1200, 840]]);
  const resized = structuredClone(model.board);
  model.undo();
  assert.deepEqual(model.board, was, "one step back");
  model.redo();
  assert.deepEqual(model.board, resized);
});

test("an empty lane's corner is dragged as small as a lane may be, a loose card beside it", (t) => {
  const app = new App({ cards: [card("z", 312, 72)], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "L" }] }, fakePorts), mouse = new Mouse(app);
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  // ends the drag where a check fails, or its scrolling at the edge would keep the file open
  t.after(() => mouse.cancel());
  mouse.down(at(CORNER.x), 0);
  mouse.move({ x: 10, y: 10 });
  mouse.up({ x: 10, y: 10 });
  assert.deepEqual([size(app), app.model.board.cards.map((c) => c.x)], [[96, 96], [312]]);
});

test("a lane's corner dragged to less than its cards stops where the card another holds ends, which stays", (t) => {
  const { app, mouse, xs } = open();
  app.others(new Map([["b", { device: "d", name: "Other", colour: "#000" }]]), new Map());
  // ends the drag where a check fails, or its scrolling at the edge would keep the file open
  t.after(() => mouse.cancel());
  mouse.down(at(CORNER.x), 0);
  mouse.move({ x: 30, y: CORNER.y });
  assert.deepEqual([size(app), app.state.float, xs("a", "b")], [[264, 720], { w: 0, h: 0 }, [12, 24]]);
  mouse.up({ x: 30, y: CORNER.y });
  assert.deepEqual([size(app), xs("a", "b")], [[264, 720], [12, 24]]);
});

test("a card another adds to an empty lane made narrower than it, its corner still held, moves nothing as it comes; the lane takes it in at the corner's next move", (t) => {
  const app = new App({ cards: [], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "L" }] }, fakePorts), mouse = new Mouse(app), { model } = app;
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  // ends the drag where a check fails, or its scrolling at the edge would keep the file open
  t.after(() => mouse.cancel());
  mouse.down(at(CORNER.x), 0);
  mouse.move({ x: 100, y: CORNER.y });
  assert.deepEqual(size(app), [96, 720]);
  // where the other, who sees the lane 96 wide, has it: about the lane's middle
  const theirs = card("t", -72, 72);
  model.goOn({ ...structuredClone(model.start!), cards: [theirs] }, { ...structuredClone(model.board), cards: [structuredClone(theirs)] });
  assert.deepEqual([size(app), model.board.cards.map((c) => c.x)], [[96, 720], [-72]], "as it comes");
  mouse.move({ x: 101, y: CORNER.y });
  assert.deepEqual([size(app), model.board.cards.map((c) => c.x)], [[264, 720], [12]], "at the next move");
  mouse.up({ x: 101, y: CORNER.y });
  assert.deepEqual([size(app), model.board.cards.map((c) => [c.x, c.y])], [[264, 720], [[12, 72]]]);
});

test("a lane narrower than its cards already: nothing moves as its corner is taken, it is made no narrower, and wider it has them in its column", (t) => {
  const board: Board = { cards: [card("a", -24, 72), card("b", -24, 144)], lanes: [{ id: "l", x: 0, y: 0, w: 192, h: 720, title: "L" }] };
  const app = new App(structuredClone(board), fakePorts), mouse = new Mouse(app);
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  // ends the drag where a check fails, or its scrolling at the edge would keep the file open
  t.after(() => mouse.cancel());
  mouse.down(at(186), 0);
  assert.deepEqual(app.model.board, board, "taken");
  mouse.move({ x: 188, y: CORNER.y });
  assert.deepEqual(app.model.board, board, "moved a little");
  mouse.move({ x: 20, y: CORNER.y });
  assert.deepEqual([app.model.board, app.state.float], [board, { w: 0, h: 0 }], "no narrower");
  mouse.move({ x: 186 + 96, y: CORNER.y });
  mouse.up({ x: 186 + 96, y: CORNER.y });
  assert.deepEqual([size(app), app.model.board.cards.map((c) => [c.x, c.y])], [[288, 720], [[24, 72], [24, 144]]]);
  app.model.undo();
  assert.deepEqual(app.model.board, board);
});
