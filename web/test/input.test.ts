import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Gestures } from "../gestures.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import { command, perform } from "../keys.ts";
import { fakePorts, type FakeView } from "./fakes.ts";
import { Binding } from "../binding.ts";
import { boardRecord, cardRecord, laneRecord } from "../sync/records.ts";
import { floated, overlaid } from "../sync/overlay.ts";
import { Store } from "../sync/store.ts";
import type { SyncRecord } from "../sync/records.ts";
import type { Board, Point } from "../types.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const board = (): Board => ({
  cards: [{ id: "a", x: 600, y: 72, w: 240, text: "a", color: 1 }],
  lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "Lane" }],
});

function app() {
  const a = new App(board(), fakePorts);
  return { app: a, mouse: new Mouse(a), scene: () => (a.view as FakeView).scene() };
}

test("a mouse drag into a lane lands the card in its column, as one step", () => {
  const { app: a, mouse, scene } = app();
  mouse.down({ x: 700, y: 100, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 400, y: 150 });
  mouse.move({ x: 100, y: 200 });
  assert.equal(scene().cards[0]!.held, true);
  mouse.up({ x: 100, y: 200 });
  assert.deepEqual(scene().cards[0], { id: "a", x: 24, y: 72, w: 240, h: 48, selected: true, held: false, raised: false, color: 1, text: "a" });
  a.undo();
  assert.equal(a.model.board.cards[0]!.x, 600);
});

test("a card deleted elsewhere between the press and the drag is not dragged", () => {
  const { app: a, mouse } = app();
  mouse.down({ x: 700, y: 100, shiftKey: false, altKey: false }, 0);
  a.model.applyRemote({ cards: [], lanes: board().lanes });
  mouse.move({ x: 400, y: 150 });
  mouse.up({ x: 400, y: 150 });
  assert.equal(a.model.inGesture, false);
  assert.deepEqual(a.model.board.cards, []);
});

test("a lane deleted elsewhere between the press and the drag is not dragged", () => {
  const { app: a, mouse } = app();
  mouse.down({ x: 100, y: 10, shiftKey: false, altKey: false }, 0);
  a.model.applyRemote({ cards: board().cards, lanes: [] });
  mouse.move({ x: 200, y: 50 });
  mouse.up({ x: 200, y: 50 });
  assert.equal(a.model.inGesture, false);
});

test("a hold lifts the card the finger went down on, though the board moved under it since", () => {
  const { app: a } = app();
  a.input.touchStart({ x: 700, y: 100 });
  // as the keyboard going away moves the board
  a.view.setCamera({ ...a.view.cam, y: a.view.cam.y + 60 });
  a.input.hold({ x: 700, y: 100 });
  assert.deepEqual([...a.state.lifted], ["a"]);
});

test("a selected card the finger went down on is dragged, though the board moved under it since", () => {
  const { app: a, scene } = app();
  a.select(["a"]);
  a.input.touchStart({ x: 700, y: 100 });
  a.view.setCamera({ ...a.view.cam, y: a.view.cam.y + 60 });
  a.input.dragStart({ x: 700, y: 100 }, { x: 650, y: 150 }, false);
  assert.equal(scene().cards[0]!.held, true);
});

test("a held card deleted elsewhere before the drag is not left lifted", () => {
  const { app: a } = app();
  a.input.hold({ x: 700, y: 100 });
  assert.deepEqual([...a.state.lifted], ["a"]);
  a.model.applyRemote({ cards: [], lanes: board().lanes });
  a.input.dragStart({ x: 700, y: 100 }, { x: 650, y: 150 }, true);
  assert.deepEqual([...a.state.lifted], []);
});

test("a held card someone else holds is not left lifted when the drag cannot start", () => {
  const { app: a } = app();
  a.input.hold({ x: 700, y: 100 });
  a.state.taken = new Map([["a", { device: "d", name: "Bo", colour: "red" }]]);
  a.input.dragStart({ x: 700, y: 100 }, { x: 650, y: 150 }, true);
  assert.deepEqual([...a.state.lifted], []);
});

test("a click on the corner selects the card, a double-click turns it", () => {
  const { app: a, mouse } = app();
  mouse.down({ x: 830, y: 110, shiftKey: false, altKey: false }, 0);
  mouse.up({ x: 830, y: 110 });
  assert.equal(a.state.turned, null);
  assert.deepEqual([...a.state.selection], ["a"]);
  mouse.down({ x: 830, y: 110, shiftKey: false, altKey: false }, 100);
  mouse.up({ x: 830, y: 110 });
  assert.equal(a.state.turned, "a");
  assert.equal(a.state.editing, null);
});

test("a tap on the corner selects the card, a double tap turns it; below 69 % it edits", () => {
  const { app: a } = app();
  a.input.tap({ x: 830, y: 110 });
  assert.equal(a.state.turned, null);
  assert.deepEqual([...a.state.selection], ["a"]);
  a.input.doubleTap({ x: 830, y: 110 });
  assert.equal(a.state.turned, "a");
  // the back is bigger: its corner is elsewhere
  const r = a.view.rectOf(a.model.board.cards[0]!);
  a.input.doubleTap({ x: r.x + r.w - 10, y: r.y + r.h - 10 });
  assert.equal(a.state.turned, null);
  a.view.setCamera({ x: 0, y: 0, zoom: 0.5 });
  a.input.doubleTap({ x: 415, y: 55 });
  assert.equal(a.state.turned, null);
  assert.equal(a.state.editing?.id, "a");
});

test("a double tap on the corner of the card being edited ends the edit and turns it", () => {
  const { app: a } = app();
  a.beginEdit("a");
  a.input.doubleTap({ x: 830, y: 110 });
  assert.equal(a.state.editing, null);
  assert.equal(a.state.turned, "a");
});

test("a pan goes as far as the finger, though iOS scrolls the page under its keyboard before it or during it", () => {
  for (const scrolls of [0, 1]) {
    const { app: a } = app(), y0 = a.view.cam.y;
    let top = 0;
    const g = new Gestures(a.input, () => top);
    a.input.touchStart({ x: 400, y: 600 });
    g.down(1, 400, 600, 0);
    [590, 540, 510].forEach((y, i) => {
      if (i === scrolls) top = -154;
      g.move(1, 400, y, 16 * (i + 1));
    });
    assert.equal(a.view.cam.y - y0, -90, `scrolled at move ${scrolls}`);
  }
});

test("in native mode a pan drag on the empty board moves nothing and coasts nothing: the browser pans", () => {
  const { app: a } = app();
  a.input.native = true;
  const cam = { ...a.view.cam };
  a.input.touchStart({ x: 400, y: 600 });
  a.input.dragStart({ x: 400, y: 600 }, { x: 350, y: 550 }, false);
  assert.equal(a.input.drag?.action, "pan");
  a.input.dragMove({ x: 300, y: 500 });
  assert.deepEqual(a.view.cam, cam);
  a.input.dragEnd({ x: 300, y: 500 }, { x: -2, y: -2 });
  assert.deepEqual(a.view.cam, cam);
  assert.equal(a.view.camera.moving, false);
});

test("in native mode a one-finger zoom zooms around the point first touched, doubling for every 150 pt down", () => {
  const { app: a } = app();
  a.input.native = true;
  const p = { x: 400, y: 300 }, w0 = a.view.toWorld(p), z0 = a.view.cam.zoom;
  a.input.zoomDragStart(p);
  a.input.zoomDrag(75);
  a.input.zoomDrag(150);
  assert.ok(Math.abs(a.view.cam.zoom - z0 * 2) < 1e-9, `zoom ${a.view.cam.zoom}`);
  const w1 = a.view.toWorld(p);
  assert.ok(Math.abs(w1.x - w0.x) < 1e-9 && Math.abs(w1.y - w0.y) < 1e-9, `the point first touched moved to ${JSON.stringify(w1)}`);
  // held at the limit, with no stretch past it to spring back from
  a.input.zoomDrag(900);
  assert.equal(a.view.cam.zoom, 2);
  a.input.zoomDragEnd();
  assert.equal(a.input.pinchBase, null);
});

test("in native mode a one-finger zoom cancelled puts the camera back", () => {
  const { app: a } = app();
  a.input.native = true;
  const cam = { ...a.view.cam };
  a.input.zoomDragStart({ x: 400, y: 300 });
  a.input.zoomDrag(150);
  a.input.zoomDragCancel();
  assert.deepEqual(a.view.cam, cam);
  assert.equal(a.input.pinchBase, null);
});

test("in native mode the pointers' pinch moves nothing: the touches' own pinch has the board", () => {
  const { app: a } = app();
  a.input.native = true;
  const cam = { ...a.view.cam };
  a.input.pinchStart({ x: 400, y: 300 });
  a.input.pinch({ x: 420, y: 320 }, 2);
  assert.deepEqual(a.view.cam, cam);
  a.input.pinchEnd({ x: 1, y: 1 });
  a.input.pinchStart({ x: 400, y: 300 });
  a.input.pinchCancel();
  assert.deepEqual(a.view.cam, cam);
  assert.equal(a.view.camera.moving, false);
});

test("in native mode a pan cancelled leaves the camera where the browser took it", () => {
  const { app: a } = app();
  a.input.native = true;
  a.input.touchStart({ x: 400, y: 600 });
  a.input.dragStart({ x: 400, y: 600 }, { x: 350, y: 550 }, false);
  // the browser's pan, as the scroll position's camera
  a.view.setCamera({ ...a.view.cam, y: a.view.cam.y - 80 });
  const cam = { ...a.view.cam };
  a.input.dragCancel();
  assert.deepEqual(a.view.cam, cam);
});

test("keys typed on after an edit ended by itself, as another device has the card, do nothing until a press, Esc or ⌘Z", () => {
  const key = (a: App, m: Mouse, key: string, metaKey = false) => {
    const cmd = command({ key, code: "", metaKey, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, { mac: true, typing: a.typing });
    if (cmd) perform(a, cmd, m);
  };
  const press = (_: App, m: Mouse) => (m.down({ x: 700, y: 400, shiftKey: false, altKey: false }, 0), m.up({ x: 700, y: 400 }));
  const wakes = { "a press": press, Escape: (a: App, m: Mouse) => key(a, m, "Escape"), "⌘Z": (a: App, m: Mouse) => key(a, m, "z", true) };
  for (const [what, wake] of Object.entries(wakes)) {
    const { app: a, mouse } = app();
    a.colour(1);
    a.select(["a"]);
    a.colour(2);
    a.beginEdit("a");
    (a.view as FakeView).focused!.type(" mine");
    const theirs = board();
    theirs.cards[0]!.text = "theirs";
    const told: string[][] = [];
    a.tell = (...words) => void told.push(words);
    a.blocked(theirs, what !== "Escape");
    // #534, 12: its person is told, as the keys do nothing from here
    assert.deepEqual(told, [["This card was changed on another device", what === "Escape" ? "Your edit has ended." : "Your edit has ended. What you typed is in a copy beside it."]]);
    assert.equal((a.view as FakeView).focused, null);
    for (const k of ["Backspace", "Delete", "3", " ", "l", "Tab", "o"]) key(a, mouse, k);
    assert.equal(a.cutSelection(), null);
    assert.equal(a.state.turned, null);
    assert.deepEqual(a.model.board, theirs);
    wake(a, mouse);
    assert.deepEqual(a.model.board, theirs, what);
    key(a, mouse, "l");
    assert.equal(a.model.board.lanes.length, 2, what);
  }
});

test("once the sheet that tells of an edit ended by itself is closed, the board has its keys again; a sheet that a later one replaced gives none back", async () => {
  const key = (a: App, m: Mouse, key: string) => {
    const cmd = command({ key, code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, { mac: true, typing: a.typing });
    if (cmd) perform(a, cmd, m);
  };
  const { app: a, mouse } = app();
  const closes: (() => void)[] = [];
  a.tell = () => new Promise<void>((close) => closes.push(close));
  for (const sheet of [0, 1]) {
    a.beginEdit("a");
    a.blocked(board());
    await null;
    key(a, mouse, "l");
    assert.equal(a.model.board.lanes.length, 1, "while the sheet is up");
    // the first sheet's end, as the second takes its place
    closes[0]!();
    await new Promise((r) => setTimeout(r));
    key(a, mouse, "l");
    assert.equal(a.model.board.lanes.length, 1 + (sheet ? 0 : 1), "the first sheet closed");
    if (sheet) continue;
    a.undo();
  }
  closes[1]!();
  await new Promise((r) => setTimeout(r));
  key(a, mouse, "l");
  assert.equal(a.model.board.lanes.length, 2);
});

test("keys typed after a refused edit do nothing until a press, Esc, an arrow, or a pause once the other lets go", () => {
  const key = (a: App, m: Mouse, key: string, t: number) => {
    a.keyed(t);
    const cmd = command({ key, code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, { mac: true, typing: a.typing });
    if (cmd) perform(a, cmd, m);
  };
  const who = new Map([["a", { device: "b", name: "B", colour: "#000" }]]);
  const click = (m: Mouse, x: number, y: number) => (m.down({ x, y, shiftKey: false, altKey: false }, 0), m.up({ x, y }));
  const wakes: Record<string, (a: App, m: Mouse, t: number) => void> = {
    "a press": (_, m) => click(m, 900, 600),
    Escape: (a, m, t) => key(a, m, "Escape", t),
    "an arrow": (a, m, t) => key(a, m, "ArrowLeft", t),
    "the other leaving, then a pause": (a) => a.others(new Map(), new Map()),
  };
  for (const [what, wake] of Object.entries(wakes)) {
    const { app: a, mouse } = app();
    a.state.taken = new Map(who);
    a.beginEdit("a");
    assert.equal(a.state.editing, null);
    let t = Math.ceil(performance.now());
    for (const k of ["Backspace", "3", " ", "l", "Tab"]) key(a, mouse, k, t += 3000);
    assert.equal(a.state.turned, null);
    assert.deepEqual(a.model.board, board());
    wake(a, mouse, t);
    key(a, mouse, "l", t + 2000);
    assert.equal(a.model.board.lanes.length, 2, what);
  }
});

test("keys typed after a double-click on a card or lane the other has only just made, which this board has not yet, do nothing (#608)", () => {
  for (const made of ["card", "lane"]) {
    const { app: a, mouse } = app();
    a.state.taken = new Map([["new", { device: "b", name: "B", colour: "#000" }]]);
    if (made === "card") a.beginEdit("new");
    else a.beginRename("new");
    assert.equal(a.state.refused, "new");
    let t = Math.ceil(performance.now());
    for (const key of ["a", "b", "c", " ", "3", " ", "l", " ", "x", "Backspace"]) {
      a.keyed((t += 300));
      const cmd = command({ key, code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, { mac: true, typing: a.typing });
      if (cmd) perform(a, cmd, mouse);
    }
    assert.deepEqual(a.model.board, board(), made);
  }
});

test("a sentence typed on while the other lets go of the card runs no shortcuts", () => {
  const { app: a } = app();
  a.state.taken = new Map([["l", { device: "b", name: "B", colour: "#000" }]]);
  a.beginRename("l");
  a.others(new Map(), new Map());
  const t0 = performance.now();
  for (let t = t0 + 100; t < t0 + 5000; t += 300) {
    a.keyed(t);
    assert.equal(command({ key: "l", code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, { mac: true, typing: a.typing }), null);
  }
});

test("a sentence taken up again after the other let go in a longer pause runs no shortcuts", (t) => {
  const { app: a } = app();
  let now = 0;
  t.mock.method(performance, "now", () => now);
  a.others(new Map([["a", { device: "b", name: "B", colour: "#000" }]]), new Map());
  a.beginEdit("a");
  a.keyed(1000);
  now = 6000;
  a.others(new Map(), new Map());
  for (const [at, typing] of [[6500, "refused"], [8400, "refused"], [10400, null]] as const) {
    a.keyed(at);
    assert.equal(a.typing, typing, `${at}`);
  }
});

test("the first undo after a refused edit undoes the last step", () => {
  const { app: a } = app();
  a.select(["a"]);
  a.colour(3);
  a.state.taken = new Map([["l", { device: "b", name: "B", colour: "#000" }]]);
  a.beginRename("l");
  a.undo();
  assert.deepEqual(a.model.board, board());
});

test("a lane deleted while its corner is held is let go without a throw, and one undo brings it back", () => {
  const a = new App(board(), fakePorts), mouse = new Mouse(a);
  mouse.down({ x: 283, y: 715, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 340, y: 760 });
  perform(a, "delete", mouse);
  mouse.move({ x: 360, y: 770 });
  mouse.up({ x: 360, y: 770 });
  assert.deepEqual([a.model.inGesture, a.model.board.lanes], [false, []]);
  a.undo();
  assert.deepEqual(a.model.board, board());
});

test("a lane renamed just as another device's deletion of it comes in leaves no rename half done", () => {
  const store = new Store(), id = "board", at = (i: string, x: number) => ({ id: i, x, y: 0, w: 288, h: 720, title: i });
  store.merge([[id, boardRecord("B")], ...[at("l", 0), at("m", 480)].map((l) => [l.id, laneRecord(l, id)])]
    .map(([id, record]) => ({ id: id as string, version: 1, record: record as SyncRecord })));
  const a = new App(store.board(id), fakePorts), binding = new Binding(store, a.model, id, () => {});
  a.model.onChange = () => binding.changed();
  a.beginRename("l");
  store.merge([{ id: "m", version: 2, record: { format: 1, kind: "lane", deleted: true } }]);
  binding.pull();
  a.beginRename("m");
  assert.deepEqual([a.state.renaming, a.model.inGesture, a.model.board.lanes.map((l) => l.id)], [null, false, ["l"]]);
});

test("a lane dropped over a loose card takes it into its stack as it lands, and one undo takes both back", () => {
  const a = new App(
    {
      cards: [{ id: "a", x: 400, y: 300, w: 240, text: "a", color: 1 }],
      lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "Lane" }],
    },
    fakePorts,
  );
  const mouse = new Mouse(a);
  mouse.down({ x: 100, y: 10, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 250, y: 10 });
  mouse.move({ x: 412, y: 10 });
  mouse.up({ x: 412, y: 10 });
  assert.equal(a.model.board.lanes[0]!.x, 312);
  assert.deepEqual([a.model.board.cards[0]!.x, a.model.board.cards[0]!.y], [400, 72]);
  a.undo();
  assert.deepEqual([a.model.board.lanes[0]!.x, a.model.board.cards[0]!.x, a.model.board.cards[0]!.y], [0, 400, 300]);
});

test("a lane with cards of its own, dropped over two loose cards, stacks all of them by their centres", () => {
  const a = new App(
    {
      cards: [
        { id: "own", x: 24, y: 72, w: 240, text: "own", color: 1 },
        { id: "p", x: 400, y: 500, w: 240, text: "p", color: 1 },
        { id: "q", x: 400, y: 300, w: 240, text: "q", color: 1 },
      ],
      lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "Lane" }],
    },
    fakePorts,
  );
  const mouse = new Mouse(a);
  mouse.down({ x: 100, y: 10, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 250, y: 10 });
  mouse.up({ x: 412, y: 10 });
  const ys = Object.fromEntries(a.model.board.cards.map((c) => [c.id, c.y]));
  assert.deepEqual(ys, { own: 72, q: 144, p: 216 });
});

/** Card "a" of `board()` open for typing, its lane "l" having "bread" and "dates" in it, when another device moves
 * "dates" onto "bread"'s place and "bread" below, moves lane "m", deletes card "gone" that lay over "under", and makes
 * lane "n": all shown here but what it did to `unseen`, though the merge waits for the edit's end. */
function watching(unseen = "") {
  const at = (id: string, x: number, y: number) => ({ id, x, y, w: 240, text: id, color: 1 });
  const lane = (id: string, x: number) => ({ id, x, y: 0, w: 288, h: 720, title: id });
  const b: Board = {
    cards: [...board().cards, at("bread", 24, 72), at("dates", 24, 144), at("under", 600, 240), at("gone", 600, 264)],
    lanes: [...board().lanes, lane("m", 960)],
  };
  const store = new Store();
  const id = "board";
  store.merge([[id, boardRecord("B")], ...b.cards.map((c, i) => [c.id, cardRecord(c, id, `a${i}`)]), ...b.lanes.map((l) => [l.id, laneRecord(l, id)])]
    .map(([id, record]) => ({ id: id as string, version: 1, record: record as SyncRecord })));
  const a = new App(store.board(id), fakePorts), binding = new Binding(store, a.model, id, () => {});
  a.model.onChange = () => binding.changed();
  const seen = new Map<string, object>([["dates", { pos: [24, 72] }], ["bread", { pos: [24, 144] }], ["gone", { gone: true }], ["m", { pos: [1440, 0] }], ["n", { ...laneRecord(lane("n", 1920), id) }]]);
  seen.delete(unseen);
  a.view.shown = () => (binding.waiting ? overlaid(a.model.board, seen as never) : a.model.board);
  a.beginEdit("a");
  const moved = (i: string, pos: number[]) => ({ id: i, version: 2, record: { ...store.state.records[i]!.current, pos } });
  store.merge([moved("dates", [24, 72]), moved("bread", [24, 144]), moved("m", [1440, 0]), { id: "gone", version: 2, record: { format: 1, kind: "card", deleted: true } },
    { id: "n", version: 2, record: laneRecord(lane("n", 1920), id) }]);
  binding.pull();
  assert.equal(a.model.inGesture, true);
  a.view.setCamera({ x: 0, y: 0, zoom: 1 });
  const place = (i: string) => [...a.model.board.cards, ...a.model.board.lanes].filter((x) => x.id === i).map((x) => [x.x, x.y])[0];
  return { app: a, place };
}

test("a tap or a click that ends an edit selects the card one sees there, not one that another device's changes moved away or deleted", () => {
  // the last: "bread" was moved under "dates", which itself went away unseen
  for (const [p, id, unseen] of [[{ x: 100, y: 90 }, "dates"], [{ x: 100, y: 160 }, "bread"], [{ x: 700, y: 270 }, "under"], [{ x: 1500, y: 10 }, "m"], [{ x: 2000, y: 10 }, "n"],
    [{ x: 100, y: 160 }, "dates", "dates"]] as const) {
    for (const press of ["tap", "click"]) {
      const { app: a } = watching(unseen);
      if (press === "tap") {
        a.input.touchStart(p);
        a.input.tap(p);
      } else new Mouse(a).down({ ...p, shiftKey: false, altKey: false }, 0);
      assert.deepEqual([...a.state.selection], [id], press);
      assert.equal(a.state.editing, null);
    }
  }
});

test("a click by a new card left blank, which goes, selects none", () => {
  const { app: a, mouse } = app();
  a.newCard({ x: 720, y: 400 });
  mouse.down({ x: 700, y: 400, shiftKey: false, altKey: false }, 0);
  assert.deepEqual([a.model.board.cards.length, a.state.selection.size], [1, 0]);
});

test("a hold that ends an edit drags the card or lane one sees there from where it shows", () => {
  for (const [p, id, to] of [[{ x: 100, y: 90 }, "dates", [504, 72]], [{ x: 1500, y: 10 }, "m", [1920, 0]], [{ x: 2000, y: 10 }, "n", [2400, 0]]] as const) {
    const { app: a, place } = watching();
    a.input.touchStart(p);
    a.input.hold(p);
    a.input.dragStart(p, p, true);
    a.input.dragMove({ x: p.x + 480, y: p.y });
    assert.deepEqual(place(id), to);
    assert.deepEqual([...a.state.held], [id]);
    if (id !== "dates") assert.deepEqual([place("dates"), place("bread")], [[24, 72], [24, 144]]);
    a.input.dragCancel();
  }
});

test("a lane let go shorter than its stack, or widened over a loose card, is settled at once, and one undo takes it all back", () => {
  const tall = { id: "t", x: 24, y: 72, w: 240, text: "1\n2\n3\n4\n5", color: 1 };
  const small = (id: string, x: number, y: number) => ({ id, x, y, w: 240, text: id, color: 1 });
  const cases = [
    { what: "shorter", w: 288, cards: [small("a", 24, 72), small("b", 24, 144), small("c", 24, 216)], to: { x: 283, y: 235 }, h: 288 },
    { what: "wider", w: 288, cards: [small("a", 24, 72), small("c", 336, 300)], to: { x: 595, y: 715 }, h: 720, c: 72 },
    // it grows for the tall card, past the small ones beside it that it had left out, and then for those
    { what: "shorter than two columns", w: 552, cards: [tall, small("a", 288, 72), small("b", 288, 144), small("c", 288, 216)], to: { x: 547, y: 163 }, h: 288 },
  ];
  for (const { what, w, cards, to, h, c } of cases) {
    const a = new App({ cards, lanes: [{ id: "l", x: 0, y: 0, w, h: 720, title: "Lane" }] }, fakePorts);
    const mouse = new Mouse(a), before = structuredClone(a.model.board), lane = () => a.model.board.lanes[0]!;
    mouse.down({ x: w - 5, y: 715, shiftKey: false, altKey: false }, 0);
    mouse.move({ x: w - 5, y: 600 });
    mouse.move(to);
    // while the pointer holds it, it is as small as it is made, and the cards stay; widened to two columns, the card it
    // had goes along into the first
    assert.equal(lane().h, R.snap(to.y + 5), what);
    assert.deepEqual(a.model.board.cards, what === "wider" ? [{ ...before.cards[0]!, x: 30 }, before.cards[1]] : before.cards, what);
    mouse.up(to);
    assert.deepEqual([lane().w, lane().h], [R.snap(to.x + 5), h], what);
    assert.equal(a.model.board.cards.at(-1)!.y, c ?? before.cards.at(-1)!.y, what);
    a.undo();
    assert.deepEqual(a.model.board, before, what);
  }
});

/** An app whose card a is one link, and what it opens. */
function linked() {
  const { app: a, mouse } = app(), opened: string[] = [];
  (a.view as FakeView).linkAt = (id) => id === "a" ? "https://example.org/a" : null;
  a.input.openLink = (url) => void opened.push(url);
  const fingers = new Gestures(a.input);
  /** A finger down, as main.ts hands it on. */
  const touch = (id: number, x: number, y: number, t: number, coasting = false) => {
    a.input.touchStart({ x, y }, coasting);
    fingers.down(id, x, y, t);
  };
  return { app: a, mouse, opened, fingers, touch };
}

test("a tap on a link selects its card and opens it", () => {
  const { app: a, opened, fingers, touch } = linked();
  touch(1, 700, 90, 0);
  assert.deepEqual(opened, []);
  fingers.up(1, 703, 90, 80);
  assert.deepEqual(opened, ["https://example.org/a"]);
  assert.deepEqual([...a.state.selection], ["a"]);
});

test("a pan, a hold, a held drag and a pinch on a link open nothing, nor does a tap that stops the board", () => {
  const { app: a, opened, fingers, touch } = linked();
  touch(1, 700, 90, 0);
  fingers.move(1, 730, 90, 50);
  fingers.up(1, 700, 90, 100);
  for (const to of [700, 760]) {
    touch(1, 700, 90, 1000);
    fingers.tick(1400);
    fingers.move(1, to, 90, 1500);
    fingers.up(1, to, 90, 1600);
  }
  const at = R.card(a.model.board, "a")!, p = a.view.toScreen({ x: at.x + 60, y: at.y + 10 });
  touch(1, p.x, p.y, 3000);
  touch(2, p.x + 40, p.y, 3010);
  fingers.up(2, p.x + 40, p.y, 3050);
  fingers.up(1, p.x, p.y, 3060);
  a.view.camera.coast({ x: 0.01, y: 1 });
  touch(1, p.x, p.y, 5000);
  fingers.up(1, p.x, p.y, 5050);
  // the browser's own scrolling, which link.test.ts has it do
  touch(1, p.x, p.y, 7000, true);
  fingers.up(1, p.x, p.y, 7050);
  assert.deepEqual(opened, []);
});

test("a tap opens the link its finger came down on, not one that came under it since", () => {
  const { app: a, opened, fingers, touch } = linked(), view = a.view as FakeView, link = view.linkAt;
  view.linkAt = () => null;
  touch(1, 700, 90, 0);
  view.linkAt = link;
  fingers.up(1, 700, 90, 80);
  assert.deepEqual(opened, []);
  touch(1, 700, 90, 1000);
  view.linkAt = () => null;
  fingers.up(1, 700, 90, 1080);
  assert.deepEqual(opened, ["https://example.org/a"]);
});

test("a click or tap on a link that ends another card's edit or a lane's rename selects the link's card and opens nothing", () => {
  for (const by of ["mouse", "finger"]) for (const what of ["edit", "rename"]) {
    const { app: a, mouse, opened, fingers, touch } = linked();
    const press = (t: number) => {
      if (by === "mouse") {
        mouse.down({ x: 700, y: 90, shiftKey: false, altKey: false }, t);
        return mouse.up({ x: 700, y: 90 });
      }
      touch(1, 700, 90, t);
      fingers.up(1, 700, 90, t + 80);
    };
    // the lane's header in sight, so that its rename leaves the board where it is
    a.view.setCamera({ ...a.view.cam, y: 16 });
    if (what === "rename") a.beginRename("l");
    else {
      a.newCard({ x: 600, y: 400 });
      a.model.update((b) => R.setText(b, a.state.editing!.id, "b"));
    }
    mouse.move({ x: 700, y: 90 });
    assert.equal(mouse.overLink(), false, `a hand over it in the ${what}`);
    press(0);
    assert.deepEqual([a.state.editing, a.state.renaming, [...a.state.selection], opened], [null, null, ["a"], []], `${what}, ${by}`);
    press(1000);
    assert.deepEqual(opened, ["https://example.org/a"], `${what}, ${by}`);
  }
});

test("a link is none under its card's corner, nor on a card someone else holds", () => {
  const { app: a } = linked();
  assert.equal(a.input.linkAt({ x: 700, y: 90 }), "https://example.org/a");
  // a finger's larger corner leaves it the link
  assert.equal(a.input.linkAt({ x: 790, y: 90 }), "https://example.org/a");
  assert.equal(a.input.linkAt({ x: 830, y: 110 }), null);
  assert.equal(a.input.linkAt({ x: 100, y: 10 }), null);
  a.state.taken.set("a", { device: "b", name: "Bo", colour: "#000" } as never);
  assert.equal(a.input.linkAt({ x: 700, y: 90 }), null);
});

const twoLanes = (): Board => ({
  cards: [
    { id: "a", x: 24, y: 72, w: 240, text: "a", color: 1 },
    { id: "b", x: 624, y: 72, w: 240, text: "b", color: 1 },
  ],
  lanes: [
    { id: "l", x: 0, y: 0, w: 288, h: 720, title: "Lane" },
    { id: "m", x: 600, y: 0, w: 288, h: 720, title: "Lane" },
  ],
});
const places = (a: App) => Object.fromEntries([...a.model.board.lanes, ...a.model.board.cards].map((x) => [x.id, [x.x, x.y]]));

test("a lane let go lying on another moves clear of it with its cards, the other staying; one undo takes both back", () => {
  const a = new App(twoLanes(), fakePorts);
  const mouse = new Mouse(a);
  mouse.down({ x: 100, y: 10, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 400, y: 10 });
  mouse.move({ x: 652, y: 10 });
  assert.deepEqual(places(a).l, [552, 0], "held, it lies where it is held");
  mouse.up({ x: 652, y: 10 });
  assert.deepEqual(places(a), { l: [288, 0], m: [600, 0], a: [312, 72], b: [624, 72] });
  a.undo();
  assert.deepEqual(a.model.board, twoLanes());
  a.redo();
  assert.deepEqual(places(a), { l: [288, 0], m: [600, 0], a: [312, 72], b: [624, 72] });
});

test("a lane let go on a lane another holds elsewhere moves clear of where that is drawn", () => {
  const a = new App(twoLanes(), fakePorts);
  // the other drags "m" to 1200, which this device draws and its board does not have yet
  a.view.shown = () => ({ ...a.model.board, lanes: a.model.board.lanes.map((l) => (l.id === "m" ? { ...l, x: 1200 } : l)) });
  const mouse = new Mouse(a);
  mouse.down({ x: 100, y: 10, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 400, y: 10 });
  mouse.up({ x: 1252, y: 10 });
  // left of there it would lie on where the board has "m"
  assert.deepEqual(places(a).l, [1512, 0]);
  assert.deepEqual(places(a).m, [600, 0]);
});

test("a lane on another, pressed and let go where it was, stays", () => {
  const b = twoLanes();
  b.lanes[1]!.x = 48;
  b.cards.pop();
  const a = new App(b, fakePorts);
  const mouse = new Mouse(a);
  mouse.down({ x: 320, y: 10, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 340, y: 10 });
  mouse.up({ x: 320, y: 10 });
  assert.deepEqual([places(a).l, places(a).m], [[0, 0], [48, 0]]);
});

/** Lane l, pressed at its header's (100, 10), let go with that at world `to`, seen at half size so all is in the window. */
function dropAt(a: App, to: Point) {
  a.view.setCamera({ x: 0, y: 0, zoom: 0.5 });
  const mouse = new Mouse(a);
  mouse.down({ x: 50, y: 5, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: to.x / 2, y: to.y / 2 });
  mouse.up({ x: to.x / 2, y: to.y / 2 });
}

test("a lane dragged straight down onto another moves clear of it", () => {
  const b = twoLanes();
  b.cards.pop();
  Object.assign(b.lanes[1]!, { x: 0, y: 960 });
  const a = new App(b, fakePorts);
  dropAt(a, { x: 100, y: 610 });
  assert.deepEqual([places(a).l, places(a).m], [[-312, 600], [0, 960]]);
});

const sizes = (a: App) => (a.view as FakeView).scene().lanes.map((l) => [l.w, l.h]);

test("a lane widened by its corner stops a grid short of the lane beside it, drawn there while held and after, as one step", () => {
  const b = twoLanes();
  b.lanes[1]!.x = 336;
  b.cards.pop();
  const a = new App(b, fakePorts);
  const mouse = new Mouse(a);
  mouse.down({ x: 283, y: 715, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 300, y: 730 });
  assert.equal(a.input.drag?.action, "resize");
  assert.deepEqual(sizes(a)[0], [305, 735], "free, it is drawn under the pointer");
  mouse.move({ x: 318, y: 730 });
  assert.deepEqual([a.model.board.lanes[0]!.w, sizes(a)[0]], [312, [312, 735]], "just past the stop");
  mouse.move({ x: 430, y: 790 });
  assert.deepEqual([a.model.board.lanes[0]!.w, a.model.board.lanes[0]!.h], [312, 792]);
  assert.deepEqual(sizes(a)[0], [312, 795], "stopped beside, it still lengthens with the pointer");
  // what another is sent: the size it is drawn at
  assert.deepEqual(floated({}, a.model.board, a.state.held, a.state.float).l?.size, [312, 795]);
  mouse.up({ x: 430, y: 790 });
  assert.deepEqual(sizes(a), [[312, 792], [288, 720]]);
  // its card went along, to the middle of what it is wide now
  assert.deepEqual(places(a), { l: [0, 0], m: [336, 0], a: [36, 72] });
  a.undo();
  assert.deepEqual(sizes(a), [[288, 720], [288, 720]]);
});

test("a lane that lies on another is not changed by a touch of its corner, and can be made smaller", () => {
  const b = twoLanes();
  Object.assign(b.lanes[0]!, { w: 432 });
  b.lanes[1]!.x = 336;
  b.cards.pop();
  const a = new App(b, fakePorts);
  const mouse = new Mouse(a);
  mouse.down({ x: 427, y: 715, shiftKey: false, altKey: false }, 0);
  mouse.up({ x: 427, y: 715 });
  assert.deepEqual([sizes(a), places(a)], [[[432, 720], [288, 720]], { l: [0, 0], m: [336, 0], a: [24, 72] }]);
  mouse.down({ x: 427, y: 715, shiftKey: false, altKey: false }, 5000);
  mouse.move({ x: 470, y: 715 });
  assert.deepEqual(sizes(a)[0], [432, 720], "it grows no further over the other");
  mouse.move({ x: 380, y: 600 });
  mouse.up({ x: 380, y: 600 });
  // its card, which stood left of its middle, went along into its column
  assert.deepEqual([sizes(a), places(a)], [[[384, 600], [288, 720]], { l: [0, 0], m: [336, 0], a: [72, 72] }]);
});

test("a lane's corner stops at a lane another holds where that is drawn", () => {
  const b = twoLanes();
  b.cards.pop();
  const a = new App(b, fakePorts);
  a.view.shown = () => ({ ...a.model.board, lanes: a.model.board.lanes.map((l) => (l.id === "m" ? { ...l, x: 336 } : l)) });
  const mouse = new Mouse(a);
  mouse.down({ x: 283, y: 715, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: 430, y: 715 });
  mouse.up({ x: 430, y: 715 });
  assert.equal(a.model.board.lanes[0]!.w, 312);
});

test("a lane let go on a lane another moved only down moves clear of where that is drawn", () => {
  const a = new App(twoLanes(), fakePorts);
  a.view.shown = () => ({ ...a.model.board, lanes: a.model.board.lanes.map((l) => (l.id === "m" ? { ...l, y: 960 } : l)) });
  dropAt(a, { x: 700, y: 994 });
  assert.deepEqual(places(a).l, [288, 984]);
});

test("a lane that moves clear leaves a loose card it was let go over", () => {
  const b = twoLanes();
  b.cards.push({ id: "f", x: 792, y: 648, w: 240, text: "f", color: 1 });
  const a = new App(b, fakePorts);
  dropAt(a, { x: 748, y: 634 });
  assert.deepEqual([places(a).l, places(a).a, places(a).f], [[648, 744], [672, 816], [792, 648]]);
});

test("a double tap off the notes being cleared, on a card with no title, takes the blank card away and no more", () => {
  const b = board();
  b.cards[0] = { ...b.cards[0]!, text: "", notes: "n" };
  const a = new App(b, fakePorts);
  a.turn("a");
  a.beginEdit("a");
  const f = (a.view as FakeView).focused!;
  f.key("a", true);
  f.key("Backspace", false);
  a.input.doubleTap(a.view.toScreen({ x: 620, y: 80 }));
  assert.deepEqual(a.model.board.cards, []);
  assert.equal(a.state.editing, null);
  assert.equal(a.state.turned, null);
  assert.equal(a.model.inGesture, false);
});

const press = (a: App, m: Mouse, key: string) => {
  const cmd = command({ key, code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, { mac: true, typing: a.typing });
  if (cmd) perform(a, cmd, m);
};

test("Esc during a drag puts back what it moved, leaves no undo step, and the drag goes no further", () => {
  const { app: a, mouse } = app();
  const was = structuredClone(a.model.board);
  // a card, a lane by its header, and a lane's corner
  for (const p of [{ x: 700, y: 100 }, { x: 100, y: 10 }, { x: 283, y: 715 }]) {
    const to = { x: p.x + 96, y: p.y + 96 };
    mouse.down({ ...p, shiftKey: false, altKey: false }, 0);
    mouse.move(to);
    assert.notDeepEqual(a.model.board, was);
    press(a, mouse, "Escape");
    assert.deepEqual([a.input.drag, a.state.held.size, a.state.float, a.model.board], [null, 0, null, was]);
    mouse.move({ x: to.x + 48, y: to.y });
    mouse.up({ x: to.x + 48, y: to.y });
    assert.deepEqual([a.model.board, a.model.inGesture, a.model.canUndo], [was, false, false]);
  }
});

test("Esc during a box goes back to what was selected before it, and during a finger's drag puts the card back", () => {
  const { app: a, mouse } = app();
  a.select(["a"]);
  mouse.down({ x: 400, y: 300, shiftKey: true, altKey: false }, 0);
  mouse.move({ x: 900, y: 50 });
  a.select([]);
  mouse.move({ x: 910, y: 50 });
  press(a, mouse, "Escape");
  assert.deepEqual([a.input.drag, a.state.marquee, [...a.state.selection]], [null, null, ["a"]]);
  mouse.up({ x: 910, y: 50 });

  const was = structuredClone(a.model.board);
  a.input.touchStart({ x: 700, y: 100 });
  a.input.dragStart({ x: 700, y: 100 }, { x: 600, y: 200 }, true);
  press(a, mouse, "Escape");
  a.input.dragMove({ x: 500, y: 250 });
  a.input.dragEnd({ x: 500, y: 250 }, { x: 0, y: 0 });
  assert.deepEqual([a.model.board, a.model.canUndo], [was, false]);
});

test("Esc on a press that has not moved deselects, and during a pan too", () => {
  const { app: a, mouse } = app();
  mouse.down({ x: 700, y: 100, shiftKey: false, altKey: false }, 0);
  press(a, mouse, "Escape");
  assert.equal(a.state.selection.size, 0);
  mouse.up({ x: 700, y: 100 });
  a.select(["a"]);
  a.input.touchStart({ x: 400, y: 600 });
  a.input.dragStart({ x: 400, y: 600 }, { x: 350, y: 550 }, false);
  press(a, mouse, "Escape");
  assert.deepEqual([a.input.drag?.action, a.state.selection.size], ["pan", 0]);
  a.input.dragCancel();
});

test("zoom keys pressed faster than the zoom moves each take their whole step", () => {
  const { app: a, mouse } = app();
  const zoom = a.view.cam.zoom;
  for (let i = 0; i < 3; i++) perform(a, "zoom-out", mouse);
  assert.ok(Math.abs(a.view.camera.goal().zoom - zoom / 1.25 ** 3) < 1e-9, `${a.view.camera.goal().zoom}`);
  a.view.camera.stop();
});
