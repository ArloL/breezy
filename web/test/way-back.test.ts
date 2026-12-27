// Writing brings the board to 100 % and above the keyboard; after it, the board goes back to where it was.
import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { seenFrom } from "../camera.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import type { Board, Cam, Point } from "../types.ts";
import { ANDROID, DESKTOP, fakePorts, MINI, type FakeView, type Screen } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout"] });
});

const card = (id: string, x: number, y: number, more: Partial<Board["cards"][0]> = {}) => ({ id, x, y, w: 240, text: id, color: 1, ...more });
const lane = (id: string, x: number, more = {}) => ({ id, x, y: 0, w: 288, h: 576, title: id, ...more });
const START: Cam = { x: 12, y: 74, zoom: 0.75 };
const longer = (n: number) => Array(n).fill("line").join("\n");

function board(screen: Screen = MINI, cam = START, b: Board = { cards: [card("a", 24, 72), card("b", 24, 168), card("c", 360, 72, { notes: "note" })], lanes: [lane("l", 0), lane("m", 336)] }) {
  const app = new App(b, fakePorts), view = app.view as FakeView;
  view.screen = screen;
  app.touching = screen !== DESKTOP;
  view.setCamera(cam);
  const goal = () => ({ ...view.camera.goal() });
  const at = (id: string) => {
    const s = view.toScreen(R.card(app.model.board, id)!);
    return { x: s.x + 20, y: s.y + 10 };
  };
  const tap = (p: Point) => (app.input.touchStart(p), app.input.tap(p));
  return {
    app, view, goal, at, tap,
    /** The camera arrives where it is going. */
    arrive: () => view.setCamera(goal()),
    /** What a double tap does on what shows at `p`. */
    twice: (p: Point) => (tap(p), app.input.touchStart(p), app.input.doubleTap(p)),
    type: (keys: string) => view.focused!.type(keys),
    done: () => app.leaveEditing(),
    wait: (ms = 2000) => mock.timers.tick(ms),
    pan: (by: Point) => {
      const p = { x: 300, y: 300 }, to = { x: p.x + by.x, y: p.y + by.y };
      app.input.touchStart(p);
      app.input.dragStart(p, p, false);
      app.input.dragMove(to);
      app.input.dragEnd(to, { x: 0, y: 0 });
    },
    /** Whether card `id` is wholly in what shows. */
    shows: (id: string) => {
      const r = view.rectOf(R.card(app.model.board, id)!, goal().zoom), v = seenFrom(goal(), view.area());
      return r.x >= v.x && r.y >= v.y && r.x + r.w <= v.x + v.w + 1e-6 && r.y + r.h <= v.y + v.h + 1e-6;
    },
  };
}
const near = (a: Cam, b: Cam, why = "") => assert.ok(Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.zoom - b.zoom) < 1e-9, `${why} at ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);

for (const [phone, screen] of Object.entries({ "an iPhone 13 mini": MINI, "an Android phone": ANDROID })) for (const side of ["front", "back"]) {
  test(`after writing on the ${side} the board goes back to its zoom and place, on ${phone}`, () => {
    const b = board(screen);
    if (side === "back") b.app.turn("a", false);
    b.twice(b.at("a"));
    assert.equal(b.goal().zoom, 1);
    b.wait();
    b.type(" more");
    b.arrive();
    b.done();
    b.wait();
    near(b.goal(), START);
  });
}

for (const [how, end] of Object.entries({
  "a tap beside": (b: ReturnType<typeof board>) => b.tap({ x: 30, y: 600 }),
  "the keyboard put away": (b: ReturnType<typeof board>) => b.view.focus(null),
  "Esc": (b: ReturnType<typeof board>) => b.app.endEditing(),
  "the page hidden": (b: ReturnType<typeof board>) => b.app.hidden(),
  "another taking the card": (b: ReturnType<typeof board>) => b.app.blocked(structuredClone(b.app.model.board)),
  "another deleting the card": (b: ReturnType<typeof board>) => b.app.blocked({ ...structuredClone(b.app.model.board), cards: [] }),
})) test(`the board goes back after ${how} too`, () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  end(b);
  b.wait();
  near(b.goal(), START);
});

test("a board moved or zoomed while one writes stays there, and goes back there from the next card", () => {
  for (const move of [
    (b: ReturnType<typeof board>) => b.pan({ x: 0, y: -40 }),
    (b: ReturnType<typeof board>) => (b.app.input.pinchStart({ x: 200, y: 200 }), b.app.input.pinch({ x: 200, y: 200 }, 0.9), b.app.input.pinchEnd({ x: 0, y: 0 })),
    (b: ReturnType<typeof board>) => b.app.zoomBy(1.25),
  ]) {
    const b = board();
    b.twice(b.at("a"));
    b.wait();
    b.arrive();
    move(b);
    b.arrive();
    const there = b.goal();
    b.done();
    b.wait();
    near(b.goal(), there);
    b.twice(b.at("a"));
    b.wait();
    b.done();
    b.wait();
    near(b.goal(), there);
  }
});

test("a pan the system took back leaves the way back as it was", () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  b.app.input.touchStart({ x: 300, y: 300 });
  b.app.input.dragStart({ x: 300, y: 300 }, { x: 250, y: 280 }, false);
  b.app.input.dragCancel();
  b.done();
  b.wait();
  near(b.goal(), START);
});

test("a double tap on another card opens that one, the board still until then, and the way back goes on from the first", () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  const there = b.goal(), p = b.at("b");
  b.tap(p);
  b.wait(299);
  near(b.goal(), there, "between the taps");
  b.app.input.touchStart(p);
  b.wait(299);
  near(b.goal(), there, "in the second tap");
  b.app.input.doubleTap(p);
  assert.equal(b.app.state.editing?.id, "b");
  assert.equal(b.goal().zoom, 1);
  b.wait();
  b.arrive();
  b.done();
  b.wait();
  near(b.goal(), START);
});

test("a card opened while the board goes back has it go on from where it first was", () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  b.done();
  b.wait(400);
  b.view.camera.stepNow(performance.now() + 60);
  assert.ok(b.view.camera.moving && b.view.cam.zoom < 1 && b.view.cam.zoom > 0.75, `on its way at ${b.view.cam.zoom}`);
  b.twice(b.at("b"));
  assert.equal(b.app.state.editing?.id, "b");
  b.wait();
  b.arrive();
  b.done();
  b.wait();
  near(b.goal(), START);
});

test("a tap while the board goes back selects what is under it, and the board still gets there", () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  b.done();
  b.wait(400);
  b.view.camera.stepNow(performance.now() + 60);
  b.tap(b.at("b"));
  assert.deepEqual([...b.app.state.selection], ["b"]);
  b.wait();
  near(b.goal(), START);
});

test("a card held or dragged right after writing has the board stay under the finger", () => {
  const b = board(), p = () => b.at("b");
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  b.done();
  const there = b.goal();
  b.app.input.touchStart(p());
  b.app.input.hold(p());
  b.wait(1500);
  near(b.goal(), there, "held");
  b.app.input.dragStart(p(), { x: p().x + 20, y: p().y }, true);
  b.app.input.dragEnd({ x: p().x + 20, y: p().y }, { x: 0, y: 0 });
  b.wait();
  near(b.goal(), there, "let go");
});

test("a new card is in sight after it is written, the board moved no more than that takes, and one left blank moves nothing", () => {
  for (const blank of [false, true]) {
    // the lane's end is a little below the screen's
    const cards = [0, 1, 2, 3, 4, 5, 6].map((n) => card(`${n}`, 24, 72 + 96 * n)), b = board(MINI, START, { cards, lanes: [lane("l", 0, { h: 768 })] });
    b.app.newCard(b.view.toWorld(b.view.centre()), "open");
    const { id } = b.app.state.editing!;
    if (!blank) b.type(longer(3));
    b.wait();
    b.arrive();
    b.done();
    b.wait();
    b.arrive();
    if (blank) near(b.goal(), START);
    else {
      assert.ok(b.shows(id));
      const c = R.card(b.app.model.board, id)!, r = b.view.rectOf(c), bottom = (r.y + r.h) * 0.75 + b.goal().y;
      assert.equal(b.goal().zoom, 0.75);
      assert.equal(b.goal().x, START.x);
      assert.ok(b.goal().y === START.y || Math.abs(bottom - (MINI.bottom - 16)) < 0.01, `its end at ${bottom}`);
    }
  }
});

test("of a card too tall to show whole, the line written last is in sight", () => {
  const b = board(MINI, START, { cards: [card("a", 24, 72, { text: longer(60) })], lanes: [] });
  b.app.beginEdit("a");
  b.wait();
  b.arrive();
  b.type("!");
  b.arrive();
  b.done();
  b.wait();
  const y = (72 + 12 + 24 * 59) * 0.75 + b.goal().y;
  assert.equal(b.goal().zoom, 0.75);
  assert.ok(y >= MINI.top && y + 18 <= MINI.bottom, `the last line at ${y}`);
});

test("the phone turned while one writes: the board goes back to its zoom and place, the card in sight", () => {
  const b = board();
  b.twice(b.at("c"));
  b.wait();
  b.arrive();
  b.view.screen = { ...MINI, w: 762, h: 375, bottom: 265, keyboard: 200 };
  b.app.revealEditing();
  b.arrive();
  b.done();
  b.wait();
  near(b.goal(), START);
  assert.ok(b.shows("c"));
});

test("the other moves the card while one writes: the board goes back to its zoom, the card in sight", () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  const was = structuredClone(R.card(b.app.model.board, "a")!);
  b.app.model.update((m) => void (R.card(m, "a")!.y += 1200));
  b.app.follow(was, R.layout(b.app.model.board));
  b.arrive();
  b.done();
  b.wait();
  b.arrive();
  assert.equal(b.goal().zoom, 0.75);
  assert.equal(b.goal().x, START.x);
  assert.ok(b.shows("a"));
});

test("another board opened while one writes stays where it opens, and the one left keeps the place it goes back to", () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  near(b.app.back.place(), START, "kept");
  const other = { x: -100, y: 30, zoom: 0.5 };
  b.app.load({ cards: [card("z", 0, 0)], lanes: [] }, other);
  b.wait();
  near(b.goal(), other);
  near(b.app.back.place(), other);
});

test("turned over while writing, the board goes back all the same", () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.app.switchSide();
  b.type("note");
  b.wait();
  b.arrive();
  b.done();
  b.wait();
  assert.equal(b.goal().zoom, 0.75);
  assert.ok(b.shows("a"));
  near(b.goal(), START);
});

test("a back that scrolled the board as it was turned still gives it back when turned back, after writing on it", () => {
  const b = board(MINI, { ...START, y: -20 }), before = b.goal();
  b.app.flip("c");
  b.arrive();
  const turned = b.goal();
  assert.notDeepEqual(turned, before);
  b.app.beginEdit("c");
  b.wait();
  b.arrive();
  b.done();
  b.wait();
  near(b.goal(), turned);
  b.arrive();
  b.app.flip(null);
  near(b.goal(), before);
});

test("a tap beside a back written on, at once or later, gives the board back what its turn had scrolled it by too", () => {
  for (const later of [false, true]) {
    const b = board(), before = b.goal();
    b.app.flip("a");
    b.arrive();
    assert.notDeepEqual(b.goal(), before);
    b.app.beginEdit("a");
    b.wait();
    b.arrive();
    if (later) {
      b.done();
      b.wait();
      b.arrive();
      assert.equal(b.app.state.turned, "a");
    }
    b.tap({ x: 5, y: 640 });
    assert.equal(b.app.state.turned, null);
    b.wait();
    near(b.goal(), before, later ? "later" : "at once");
  }
});

test("a lane named straight after a card keeps the way back", () => {
  const b = board();
  b.twice(b.at("a"));
  b.wait();
  b.arrive();
  b.app.beginRename("l");
  b.wait();
  b.arrive();
  b.view.focus(null);
  b.wait();
  near(b.goal(), START);
});

test("with a mouse nothing zooms; a board that writing moved goes back, and a double-click after it finds its card", () => {
  const b = board(DESKTOP, { x: 100, y: 100, zoom: 0.75 }, { cards: [card("a", 0, 800, { text: longer(3) }), card("b", 400, 600)], lanes: [] }), before = b.goal(), mouse = new Mouse(b.app);
  const click = (p: Point, t: number) => (mouse.down({ ...p, shiftKey: false, altKey: false }, t), mouse.up(p));
  b.app.beginEdit("a");
  b.type(`\n${longer(6)}`);
  b.arrive();
  assert.ok(b.goal().y < before.y && b.goal().zoom === 0.75);
  const there = b.goal(), p = b.at("b");
  click(p, 1000);
  b.wait(490);
  near(b.goal(), there, "between the clicks");
  mouse.down({ ...p, shiftKey: false, altKey: false }, 1490);
  assert.equal(b.app.state.editing?.id, "b");
  b.app.undo();
  b.app.endEditing();
  // a button held keeps the board under it
  mouse.down({ x: 900, y: 300, shiftKey: false, altKey: false }, 9000);
  b.wait(1500);
  near(b.goal(), there, "the button down");
  mouse.up({ x: 900, y: 300 });
  b.wait();
  near(b.goal(), before);
});

// as ui.ts shows the hit again at each resize of the visual viewport
for (const [when, ms] of [["at once", 100], ["as the board goes back", 450]] as const) for (const other of [false, true]) {
  test(`with Find open the board goes back after writing in ${other ? "another card than the hit" : "the hit"}, the keyboard gone ${when}`, () => {
    const b = board(), [hit] = R.search(b.app.model.board, "a");
    b.app.reveal(hit!);
    b.arrive();
    const from = b.goal();
    b.twice(b.at(other ? "b" : "a"));
    b.arrive();
    b.wait(MINI.keyboardMs + 50);
    b.app.reveal(hit!, true);
    assert.equal(b.goal().zoom, 1);
    assert.ok(b.shows(other ? "b" : "a"), "what is written is in sight");
    b.arrive();
    b.type(" more");
    b.done();
    b.wait(ms);
    b.app.reveal(hit!, true);
    b.wait();
    near(b.goal(), from);
    // its own keyboard, later, has it in the middle again
    b.view.setCamera({ ...from, y: from.y - 400 });
    b.app.reveal(hit!, true);
    near(b.goal(), from);
  });
}
