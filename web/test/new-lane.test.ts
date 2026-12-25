// A new lane opens with its name ready to type, as a new card opens its edit (#553).
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import { sampleBoard } from "../sample.ts";
import type { Board } from "../types.ts";
import { DESKTOP, fakePorts, FakeView, MINI, PHONE } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const app = (board: Board = { cards: [], lanes: [] }) => {
  const a = new App(board, { ...fakePorts, view: (app) => new FakeView(app) });
  return { a, view: a.view as FakeView, names: () => a.model.board.lanes.map((l) => l.title) };
};

async function still(view: FakeView) {
  for (let t = 0; !view.still(); t += 20) {
    assert.ok(t < 3000, "never stood still");
    await sleep(20);
  }
}

test("what is typed at once names the new lane, and one undo takes both back, one redo brings both", () => {
  const { a, view, names } = app();
  a.newLane();
  assert.equal(a.typing, "lane");
  view.focused!.type("Lidl\n");
  assert.equal(a.typing, null);
  assert.deepEqual(names(), ["Lidl"]);
  assert.deepEqual([...a.state.selection], [a.model.board.lanes[0]!.id]);
  a.undo();
  assert.deepEqual(names(), []);
  a.model.redo();
  assert.deepEqual(names(), ["Lidl"]);
});

test("a new lane left without a name is a Lane, in one step too", () => {
  for (const typed of ["", "  "]) {
    const { a, view, names } = app();
    a.newLane();
    view.focused!.type(typed);
    a.endEditing();
    assert.deepEqual(names(), ["Lane"]);
    a.undo();
    assert.deepEqual(names(), []);
  }
});

test("a rename is a step of its own, which leaves the lane", () => {
  const { a, view, names } = app();
  a.newLane();
  view.focused!.type("Lidl\n");
  a.beginRename(a.model.board.lanes[0]!.id);
  view.focused!.type("s\n");
  assert.deepEqual(names(), ["Lidls"]);
  a.undo();
  assert.deepEqual(names(), ["Lidl"]);
});

test("on a phone whose board is full, the new lane's name is in sight above the keyboard", async () => {
  const { a, view } = app(sampleBoard());
  view.screen = PHONE;
  a.newLane();
  await still(view);
  const l = a.model.board.lanes.at(-1)!, at = view.toScreen(l), z = view.cam.zoom, r = view.area();
  assert.ok(view.keyboard);
  assert.ok(at.x >= r.left && at.x + l.w * z <= r.right && at.y >= r.top && at.y + 48 * z <= r.bottom, JSON.stringify({ at, r }));
});

for (const [how, end] of Object.entries<(view: FakeView) => void>({ Return: (v) => v.focused!.type("\n"), "a blur, as iOS's own ✓": (v) => v.focus(null), "its page hidden": (v) => v.app.hidden() })) {
  test(`a lane named on a phone is deselected after ${how}, new or old, so that + is back, not the bin (#624)`, () => {
    const { a, view, names } = app();
    view.screen = PHONE;
    a.newLane();
    view.focused!.type("Lidl");
    end(view);
    assert.deepEqual([names(), [...a.state.selection]], [["Lidl"], []]);
    const { id } = a.model.board.lanes[0]!;
    a.select([id]);
    a.beginRename(id);
    end(view);
    assert.deepEqual([a.typing, [...a.state.selection]], [null, []]);
  });

  test(`a lane named with a mouse and a keyboard stays selected after ${how}`, () => {
    const { a, view } = app();
    a.newLane();
    end(view);
    assert.deepEqual([...a.state.selection], [a.model.board.lanes[0]!.id]);
  });
}

test("an old lane low on a phone's screen is renamed above the keyboard; with a mouse the board stays (#580)", async () => {
  for (const [screen, touching] of [[PHONE, true], [MINI, true], [DESKTOP, false]] as const) {
    const { a, view } = app(sampleBoard()), l = a.model.board.lanes[0]!;
    view.screen = screen;
    a.touching = touching;
    // its header just above the bottom bar, or for the mouse half under the window's foot
    // it is wider than the screen from there, and does not go sideways, where a long name's caret could leave the screen
    view.setCamera({ x: -200, y: screen.bottom - (touching ? 60 : 24), zoom: 1.75 });
    const was = view.toScreen(l);
    a.beginRename(l.id);
    await still(view);
    const { x, y } = view.toScreen(l), r = view.area();
    assert.equal(x, was.x);
    assert.equal(view.keyboard, touching);
    if (touching) assert.ok(y >= r.top && y + 48 * 1.75 <= r.bottom, JSON.stringify({ y, r }));
    else assert.equal(y, was.y);
    a.endEditing();
    await sleep(screen.keyboardMs + 50);
  }
});

test("no lane is made in the middle of a drag", () => {
  const { a, names } = app({ cards: [{ id: "a", x: 0, y: 0, w: 240, text: "a", color: 1 }], lanes: [] });
  a.input.beginDrag("move", { kind: "card", id: "a" }, { x: 10, y: 10 }, { x: 60, y: 60 });
  a.newLane();
  assert.deepEqual(names(), []);
  assert.equal(a.input.drag?.action, "move");
  a.input.dragCancel();
});

/** A lane made by `make` and named, with the camera's spring under way, as one who types fast makes the next. */
const named = (a: App, title: string, make: () => void) => {
  make();
  (a.view as FakeView).focused!.type(`${title}\n`);
  return a.model.board.lanes.at(-1)!;
};
const places = (a: App) => a.model.board.lanes.map((l) => [l.title, l.x - a.model.board.lanes[0]!.x, l.y - a.model.board.lanes[0]!.y]);
const WEEK = [["Mon", 0, 0], ["Tue", 312, 0], ["Wed", 624, 0]];

test("lanes made one after another stand from left to right, tops level, by + and by L wherever the pointer is (#630)", () => {
  for (const at of [[undefined, undefined, undefined], [{ x: 700, y: 400 }, { x: 700, y: 400 }, { x: 700, y: 400 }], [{ x: 700, y: 400 }, { x: 40, y: 90 }, { x: 600, y: 900 }]]) {
    const { a } = app();
    for (const [i, title] of ["Mon", "Tue", "Wed"].entries()) named(a, title, () => a.newLane(at[i]));
    assert.deepEqual(places(a), WEEK, JSON.stringify(at));
  }
});

test("on a phone, whose view goes to each new lane, they stand from left to right too", () => {
  const { a, view } = app();
  view.screen = PHONE;
  for (const title of ["Mon", "Tue", "Wed"]) named(a, title, () => a.newLane());
  assert.deepEqual(places(a), WEEK);
});

test("a phone's first new lane since the board was opened goes right of the lanes another made, in sight", async () => {
  const lane = (id: string, x: number) => ({ id, x, y: 0, w: R.LANE_W, h: R.LANE_H, title: id });
  const { a, view } = app({ cards: [], lanes: [lane("Mon", 0), lane("Tue", 312)] });
  view.screen = PHONE;
  named(a, "Wed", () => a.newLane());
  assert.deepEqual(places(a), WEEK);
  await still(view);
  const l = view.toScreen(a.model.board.lanes.at(-1)!), r = view.area();
  assert.ok(l.x >= r.left && l.x < r.right && l.y >= r.top && l.y < r.bottom, JSON.stringify({ l, r }));
});

test("with the last lane made undone or on another board, a new one goes where it is asked for; out of view, right of it unless a pointer says where (#668)", () => {
  const { a, view } = app();
  const at = { x: 700, y: 400 }, first = named(a, "Mon", () => a.newLane(at)), was = [first.x, first.y];
  a.undo();
  assert.deepEqual([named(a, "Mon", () => a.newLane(at))].map((l) => [l.x, l.y]), [was]);
  view.setCamera({ x: 5000, y: 0, zoom: 1 });
  const l = named(a, "Tue", () => a.newLane());
  assert.deepEqual([l.x, l.y], [was[0]! + R.LANE_W + R.GRID, was[1]]);
  view.setCamera({ x: -5000, y: 0, zoom: 1 });
  const p = view.toWorld(view.centre()), q = named(a, "Thu", () => a.newLane(p));
  assert.deepEqual([q.x, q.y], [R.snap(p.x - R.LANE_W / 2), R.snap(p.y - R.LANE_H / 2)]);
  const b = structuredClone(a.model.board);
  a.load({ cards: [], lanes: [] });
  a.load(b);
  const alike = app(structuredClone(b)).a;
  const [x, y] = [a, alike].map((a) => named(a, "Wed", () => a.newLane(at)));
  assert.deepEqual([x!.x, x!.y], [y!.x, y!.y]);
});

test("with the last lane undone or deleted, a new one goes right of the one before it (#630)", () => {
  for (const gone of ["undone", "deleted"]) {
    const { a } = app();
    for (const title of ["Mon", "Tue", "Wed"]) named(a, title, () => a.newLane());
    if (gone === "undone") a.undo();
    else a.removeSelection();
    named(a, "Wed", () => a.newLane());
    assert.deepEqual(places(a), WEEK, gone);
  }
});
