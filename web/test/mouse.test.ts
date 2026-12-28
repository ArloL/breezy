import { test } from "node:test";
import assert from "node:assert/strict";
import { Mouse, DOUBLE_MS } from "../mouse.ts";
import type { DragAction, Hit } from "../policy.ts";
import type { Card, Point } from "../types.ts";

const card = (id: string, x: number, y: number): Card => ({ id, x, y, w: 240, text: "t", color: 1 });

/** An app whose input and actions record what the mouse asks of them. */
function fakeApp(hits: Record<string, Hit> = {}, links: Record<string, string> = {}) {
  const calls: unknown[][] = [];
  const app = {
    calls,
    fingers: [] as (boolean | undefined)[],
    state: { selection: new Set<string>(), turned: null as string | null },
    model: { board: { cards: [card("a", 0, 0), card("b", 0, 72)], lanes: [] } },
    heightOf: () => 48,
    flight: { note: () => {} },
    select: (ids: string[]) => { app.state.selection = new Set(ids); calls.push(["select", [...ids]]); },
    toggle: (id: string) => calls.push(["toggle", id]),
    turn: (id: string | null) => { app.state.turned = id; calls.push(["turn", id]); },
    endEditing: () => {},
    clickAt: () => null,
    clicked: () => {},
    view: { toWorld: (p: Point) => p },
    losing: null as string | null,
    byKey: false,
    ui: { closeMenu: () => {} },
    input: {
      drag: null as { action: DragAction } | null,
      stopCoast: () => {},
      linkAt: (p: Point) => links[`${p.x},${p.y}`] ?? null,
      openLink: (url: string) => calls.push(["open", url]),
      hit: (p: Point, touch?: boolean): Hit => { app.fingers.push(touch); return hits[`${p.x},${p.y}`] ?? { kind: "empty" }; },
      beginDrag: (action: DragAction, h: Hit) => { app.input.drag = { action }; calls.push(["drag", action, h.id]); },
      dragMove: () => calls.push(["move"]),
      endDrag: () => { app.input.drag = null; calls.push(["end"]); },
      dragCancel: () => { app.input.drag = null; calls.push(["cancel"]); },
      doubleClick: (p: Point, h: Hit) => calls.push(["double", h.kind]),
    },
  };
  return app;
}
const at = (x: number, y: number, mods: { shiftKey?: boolean; altKey?: boolean } = {}) => ({ x, y, shiftKey: false, altKey: false, ...mods });
const names = (app: ReturnType<typeof fakeApp>) => app.calls.map((c) => c[0]);

test("a press that does not move selects without dragging, and collapses a selection to the card", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" } });
  app.state.selection = new Set(["a", "b"]);
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.move({ x: 12, y: 11 });
  m.up({ x: 12, y: 11 });
  assert.deepEqual(app.calls, [["select", ["a"]]]);
});

test("a drag past 3 pt moves the selection", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.move({ x: 14, y: 10 });
  m.move({ x: 20, y: 10 });
  m.up({ x: 20, y: 10 });
  assert.deepEqual(names(app), ["select", "drag", "move", "end"]);
});

test("a box starts with the first move, without a threshold", () => {
  const app = fakeApp();
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.move({ x: 11, y: 10 });
  assert.deepEqual(app.calls, [["select", []], ["drag", "marquee", undefined]]);
});

test("⌥ on a card selects its pile", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" } });
  new Mouse(app).down(at(10, 10, { altKey: true }), 0);
  assert.deepEqual(app.calls, [["select", ["a"]]]);
});

test("a second press soon and near is a double-click, which replaces the press", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" }, "12,12": { kind: "card", id: "a" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.up({ x: 10, y: 10 });
  m.down(at(12, 12), DOUBLE_MS - 1);
  assert.deepEqual(names(app), ["select", "select", "double"]);
});

test("a second press at its limits of time and distance is a double-click still, however late in the session", () => {
  const app = fakeApp();
  const m = new Mouse(app);
  m.down(at(10, 10), 5000);
  m.up({ x: 10, y: 10 });
  m.down(at(14, 10), 5000 + DOUBLE_MS);
  assert.equal(names(app).at(-1), "double");
});

test("presses slow or far apart are two clicks", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" }, "40,10": { kind: "card", id: "a" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.up({ x: 10, y: 10 });
  m.down(at(10, 10), DOUBLE_MS + 1);
  m.up({ x: 10, y: 10 });
  m.down(at(40, 10), DOUBLE_MS + 50);
  assert.ok(!names(app).includes("double"));
});

test("a third quick press is a click again", () => {
  const app = fakeApp();
  const m = new Mouse(app);
  for (const t of [0, 100, 200]) {
    m.down(at(10, 10), t);
    m.up({ x: 10, y: 10 });
  }
  assert.deepEqual(names(app).filter((n) => n === "double").length, 1);
});

test("a ⇧-press that adds or takes starts no double-click, on a card or a lane's name", () => {
  for (const kind of ["card", "header"] as const) {
    const app = fakeApp({ "10,10": { kind, id: "a" } });
    const m = new Mouse(app);
    const click = (t: number, mods = {}) => (m.down(at(10, 10, mods), t), m.up({ x: 10, y: 10 }));
    click(0, { shiftKey: true });
    click(100, { shiftKey: true });
    click(200);
    assert.ok(!names(app).includes("double"), kind);
    assert.equal(names(app).filter((n) => n === "toggle").length, 2);
    click(300);
    assert.equal(names(app).at(-1), "double");
  }
});

test("a ⇧-press on the empty board, which adds nothing, still starts a double-click", () => {
  const app = fakeApp(), m = new Mouse(app);
  m.down(at(10, 10, { shiftKey: true }), 0);
  m.up({ x: 10, y: 10 });
  m.down(at(10, 10), 100);
  assert.equal(names(app).at(-1), "double");
});

test("a press anywhere but the turned card turns it back, its fold too", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "b" }, "50,50": { kind: "fold", id: "b" } });
  app.state.turned = "a";
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  assert.deepEqual(app.calls.slice(0, 1), [["turn", null]]);
  m.up({ x: 10, y: 10 });
  app.state.turned = "a";
  app.calls.length = 0;
  m.down(at(50, 50), 1000);
  assert.deepEqual(app.calls.filter((c) => c[0] === "turn"), [["turn", null]]);
});

test("the system taking the pointer cancels the drag", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.move({ x: 30, y: 10 });
  m.cancel();
  assert.equal(names(app).at(-1), "cancel");
});

test("the hovered card is under the last pointer position", () => {
  const app = fakeApp({ "10,10": { kind: "fold", id: "a" }, "20,20": { kind: "card", id: "b" } });
  const m = new Mouse(app);
  m.move({ x: 10, y: 10 });
  assert.equal(m.hoveredCard(), "a");
  m.move({ x: 20, y: 20 });
  assert.equal(m.hoveredCard(), "b");
  m.move({ x: 30, y: 30 });
  assert.equal(m.hoveredCard(), null);
  m.leave();
  assert.equal(m.hoveredCard(), null);
});

test("a mouse asks what is under it as a mouse, not as a finger", () => {
  const app = fakeApp();
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.hoveredCard();
  assert.deepEqual(app.fingers, [false, false]);
});

test("a move or a release exactly 3 pt from its press is no drag", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.move({ x: 13, y: 10 });
  m.up({ x: 13, y: 10 });
  assert.ok(!names(app).includes("drag"));
});

test("a move with the button up ends a drag whose release never came", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.move({ x: 30, y: 10, buttons: 1 });
  m.move({ x: 40, y: 10, buttons: 0 });
  assert.equal(names(app).at(-1), "end");
  m.move({ x: 50, y: 10, buttons: 0 });
  assert.equal(names(app).filter((n) => n === "move").length, 0);
});

test("a press ends a drag left open by a lost release", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" }, "200,200": { kind: "card", id: "b" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.move({ x: 30, y: 10 });
  m.down(at(200, 200), 1000);
  assert.ok(names(app).indexOf("end") > names(app).indexOf("drag"));
  assert.equal(app.input.drag, null);
});

test("a release past 3 pt from its press drags there though no move came, as a busy page may get none before it", () => {
  const app = fakeApp({ "10,10": { kind: "corner", id: "l" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.up({ x: 40, y: 30 });
  assert.deepEqual(names(app).slice(-3), ["drag", "move", "end"]);
});

test("a release away from the last move moves the drag there before it ends", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "a" } });
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  m.move({ x: 14, y: 10 });
  m.up({ x: 60, y: 10 });
  assert.deepEqual(names(app), ["select", "drag", "move", "end"]);
});

const URL_A = "https://example.org/a";
/** An app with a link at 10,10 on card a. */
const linked = () => fakeApp({ "10,10": { kind: "card", id: "a" }, "12,12": { kind: "card", id: "a" } }, { "10,10": URL_A });
const opened = (app: ReturnType<typeof fakeApp>) => app.calls.filter((c) => c[0] === "open").map((c) => c[1]);

test("a click on a link selects its card and opens it, on a selected card and within 3 pt too", () => {
  const app = linked();
  app.state.selection = new Set(["a", "b"]);
  const m = new Mouse(app);
  m.down(at(10, 10), 0);
  assert.deepEqual(app.calls, []);
  m.move({ x: 12, y: 12, buttons: 1 });
  m.up({ x: 12, y: 12 });
  assert.deepEqual(app.calls, [["select", ["a"]], ["open", URL_A]]);
});

test("a drag from a link opens nothing, back where it began or its moves unheard too", () => {
  for (const moves of [[[20, 10]], [[20, 10], [10, 10]], []]) {
    const app = linked(), m = new Mouse(app);
    m.down(at(10, 10), 0);
    for (const [x, y] of moves) m.move({ x: x!, y: y!, buttons: 1 });
    const [x, y] = moves.at(-1) ?? [20, 10];
    m.up({ x: x!, y: y! });
    assert.deepEqual([names(app).includes("drag"), opened(app)], [true, []]);
  }
});

test("a press that ends on a link opens nothing", () => {
  const app = linked(), m = new Mouse(app);
  m.down(at(0, 0), 0);
  m.move({ x: 10, y: 10, buttons: 1 });
  m.up({ x: 10, y: 10 });
  assert.deepEqual(opened(app), []);
});

test("⇧ or ⌥ on a link selects and opens nothing", () => {
  for (const mods of [{ shiftKey: true }, { altKey: true }]) {
    const app = linked(), m = new Mouse(app);
    m.down(at(10, 10, mods), 0);
    m.up({ x: 10, y: 10 });
    assert.deepEqual(opened(app), [], JSON.stringify(mods));
  }
});

test("a right-click, a lost release and a cancel open nothing", () => {
  for (const end of [(m: Mouse) => (m.menu(), m.up({ x: 10, y: 10 })), (m: Mouse) => m.move({ x: 10, y: 10, buttons: 0 }), (m: Mouse) => m.cancel()]) {
    const app = linked(), m = new Mouse(app);
    m.down(at(10, 10), 0);
    end(m);
    assert.deepEqual(opened(app), []);
  }
});

test("a double-click on a link opens it once", () => {
  const app = linked(), m = new Mouse(app);
  for (const t of [0, 100]) {
    m.down(at(10, 10), t);
    m.up({ x: 10, y: 10 });
  }
  assert.deepEqual(names(app), ["select", "select", "open", "double"]);
});

test("the pointer shows a hand over a link, but not in a drag", () => {
  const m = new Mouse(linked()), hand = (x: number, y: number, buttons = 0) => (m.move({ x, y, buttons }), m.overLink());
  assert.deepEqual([hand(10, 10), hand(12, 12)], [true, false]);
  m.down(at(10, 10), 0);
  hand(20, 10, 1);
  assert.equal(hand(10, 10, 1), false);
  m.leave();
  assert.equal(m.overLink(), false);
});

test("a press on a blank new card, which goes with its edit, takes what a mouse finds there then, not a finger", () => {
  const app = fakeApp({ "10,10": { kind: "card", id: "new" } });
  app.model.board.cards.push(card("new", 10, 10));
  // a finger reaches further than a pointer: here to card a
  app.input.hit = (_p: Point, touch?: boolean): Hit =>
    app.model.board.cards.some((c) => c.id === "new") ? { kind: "card", id: "new" } : touch ? { kind: "card", id: "a" } : { kind: "empty" };
  app.endEditing = () => { app.model.board.cards = app.model.board.cards.filter((c) => c.id !== "new"); };
  new Mouse(app).down(at(10, 10), 0);
  assert.deepEqual(app.calls, [["select", []]]);
});
