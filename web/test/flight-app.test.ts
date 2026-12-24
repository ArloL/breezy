// What the app notes in its recorder as it is used: its edits, turns and reveals, and the gestures it took, and never a
// card's words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import { Mouse } from "../mouse.ts";
import type { Entry } from "../flight.ts";
import { fakePorts, FakeView, PHONE, type FakeField } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** An iPhone 13 mini's board above its keyboard, 250 pt tall, too short for a back. */
const MINI = { ...PHONE, w: 375, h: 812, top: 120, bottom: 712, keyboardTop: 120, keyboard: 398 };

const phone = (view: (app: App) => FakeView = (app) => new FakeView(app)) => {
  const app = new App({ cards: [{ id: "a", x: 0, y: 400, w: 240, text: "a title", color: 1 }], lanes: [{ id: "l", x: 0, y: 0, w: 480, h: 200, title: "lane" }] }, { ...fakePorts, view });
  (app.view as FakeView).screen = MINI;
  app.touching = true;
  return app;
};

const still = async (app: App) => {
  for (let t = 0; !(app.view as FakeView).still(); t += 20) {
    assert.ok(t < 3000, "never stood still");
    await sleep(20);
  }
};

const of = (app: App, kind: Entry[1]) => app.flight.recording().entries.filter((e) => e[1] === kind);

test("notes why a turned card's reveal kept its caret's line", async () => {
  const app = phone();
  app.beginEdit("a");
  await still(app);
  app.switchSide();
  await still(app);
  const reveal = of(app, "decision").filter((e) => e[2] === "reveal").at(-1)!;
  assert.equal(reveal[3]!.path, "caret");
  assert.equal(reveal[3]!.why, "too tall");
  assert.equal((reveal[3]!.editing as { back: boolean }).back, true);
  assert.ok(Array.isArray((reveal[3]!.editing as { caret: unknown }).caret));
});

test("notes that a reveal kept the card's bottom when the caret had no rect, as #129 did", async () => {
  const app = phone((app) => Object.assign(new FakeView(app), { caretRect: () => null }));
  app.beginEdit("a");
  await still(app);
  app.switchSide();
  await still(app);
  const reveal = of(app, "decision").filter((e) => e[2] === "reveal").at(-1)!;
  assert.deepEqual([reveal[3]!.path, reveal[3]!.why], ["card", "no caret"]);
});

test("a card turned by the right edge pans its back 48 pt in, and notes it", () => {
  const app = new App({ cards: [{ id: "a", x: 900, y: 100, w: 240, text: "a title", color: 1 }], lanes: [] }, fakePorts);
  app.turn("a");
  assert.deepEqual(app.view.camera.goal(), { x: 1200 - 48 - (900 + 480), y: 0, zoom: 1 });
  assert.deepEqual(of(app, "decision").map((e) => [e[2], e[3]]), [["reveal", { path: "back", why: "fits", pan: [-228, 0] }]]);
  app.turn(null);
  app.turn("a");
  assert.equal(of(app, "decision").length, 1, "a back in sight pans nothing more");
});

test("notes a turned card deleted as turned back, as the Mac does", () => {
  const app = phone();
  app.turn("a");
  app.select(["a"]);
  app.removeSelection();
  assert.equal(app.state.turned, null);
  assert.deepEqual(of(app, "transition").map((e) => [e[2], e[3]]), [["turn", { from: null, to: "a" }], ["turn", { from: "a", to: null }]]);
});

test("notes edits and turns as transitions", () => {
  const app = phone();
  app.beginEdit("a");
  app.switchSide();
  app.endEditing();
  assert.deepEqual(of(app, "transition").map((e) => e[2]), ["edit", "turn", "edit", "edit end"]);
});

test("keeps no words", async () => {
  const app = phone();
  app.beginEdit("a");
  const front = app.view.editorOf("a", false) as FakeField;
  front.type("WORDS-q7 title");
  app.switchSide();
  (app.view.editorOf("a", true) as FakeField).type("WORDS-q7 back");
  app.endEditing();
  app.beginRename("l");
  (app.view.titleOf("l") as FakeField).type("WORDS-q7 lane");
  app.endEditing();
  await still(app);
  const json = JSON.stringify(app.flight.recording());
  assert.ok(json.includes("rename"), "the rename is noted");
  assert.ok(!json.includes("WORDS-q7"), json);
});

test("geometry survives the edited card's removal", () => {
  const app = phone();
  app.beginEdit("a");
  app.model.replace({ cards: [], lanes: [] });
  assert.equal(app.geometry().editing, null);
});

test("notes gestures, not their frames", () => {
  const app = phone();
  app.input.tap({ x: 300, y: 300 });
  app.input.doubleTap({ x: 300, y: 300 });
  app.input.dragStart({ x: 200, y: 700 }, { x: 200, y: 690 }, false);
  for (let i = 0; i < 20; i++) app.input.dragMove({ x: 200, y: 690 - i * 5 });
  app.input.dragEnd({ x: 200, y: 590 }, { x: 0, y: 0 });
  const entries = app.flight.recording().entries;
  assert.deepEqual(entries.filter((e) => e[1] === "input").map((e) => e[2]), ["tap", "double tap", "drag start", "drag end"]);
  const start = entries.findIndex((e) => e[2] === "drag start");
  assert.deepEqual(entries.slice(start + 1).filter((e) => e[2] === "drag").map((e) => e[1]), ["transition"]);
});

test("notes a mouse press where it fell and its release, a double-click's second press without one, as the Mac does", () => {
  const app = phone();
  const m = new Mouse(app);
  m.down({ x: 100.4, y: 48, shiftKey: false, altKey: false }, 0);
  m.up({ x: 100.4, y: 48 });
  m.down({ x: 100.4, y: 48, shiftKey: false, altKey: false }, 100);
  m.up({ x: 100.4, y: 48 });
  assert.deepEqual(of(app, "input").map((e) => [e[2], e[3]]), [["press", { x: 100, y: 48, clicks: 1 }], ["release", undefined], ["press", { x: 100, y: 48, clicks: 2 }]]);
});

test("a view that throws while the app notes a reveal breaks neither the note nor the reveal", async () => {
  const app = phone((app) => Object.assign(new FakeView(app), { topOf: () => { throw new Error("gone"); } }));
  app.beginEdit("a");
  await still(app);
  const reveal = of(app, "decision").filter((e) => e[2] === "reveal").at(-1)!;
  assert.equal(reveal[3]!.unreadable, true);
});

test("notes a reveal again only when what it decided changed, not on every key", async () => {
  const app = phone();
  app.beginEdit("a");
  await still(app);
  const before = of(app, "decision").length;
  const field = app.view.editorOf("a", false) as FakeField;
  for (const k of "abcdefgh") field.type(k);
  await still(app);
  assert.equal(of(app, "decision").length, before);
});

const board = (n: number) => {
  const app = new App({ cards: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, x: 400 + (i % 20) * 260, y: 40 + Math.floor(i / 20) * 80, w: 240, text: `card ${i}`, color: 1 })), lanes: [{ id: "l", x: 0, y: 0, w: 360, h: 200, title: "lane" }] }, fakePorts);
  return app;
};

test("cut is one undo step and leaves lanes", () => {
  const app = board(2);
  app.select(["c0", "c1", "l"]);
  const clip = app.cutSelection();
  assert.equal(clip?.cards.length, 2);
  assert.deepEqual([app.model.board.cards.length, app.model.board.lanes.length], [0, 1]);
  app.model.undo();
  assert.equal(app.model.board.cards.length, 2);
  assert.deepEqual(of(app, "transition").map((e) => [e[2], e[3]]), [["copy", { ids: 2 }], ["cut", { ids: 2 }]]);
});

test("paste of 200 cards is one undo step that undo takes back whole", () => {
  const app = board(200);
  app.select(app.model.board.cards.map((c) => c.id));
  const clip = app.copySelection()!;
  const undos = app.model.undos.length;
  app.paste(clip, { x: 0, y: 3000 });
  assert.equal(app.model.board.cards.length, 400);
  const old = new Set(app.model.board.cards.slice(0, 200).map((c) => c.id));
  assert.equal(app.state.selection.size, 200);
  assert.ok([...app.state.selection].every((id) => !old.has(id)));
  assert.equal(app.model.undos.length, undos + 1);
  app.model.undo();
  assert.equal(app.model.board.cards.length, 200);
});

test("copy with only lanes selected returns null", () => {
  const app = board(1);
  app.select(["l"]);
  assert.equal(app.copySelection(), null);
  assert.equal(app.cutSelection(), null);
  assert.equal(of(app, "transition").length, 0);
});

test("paste during a drag does nothing, leaving a turned card turned", () => {
  const app = board(1);
  app.select(["c0"]);
  const clip = app.copySelection()!;
  app.turn("c0");
  app.model.begin();
  app.paste(clip);
  assert.equal(app.model.board.cards.length, 1);
  assert.equal(app.state.turned, "c0");
});

test("paste during an edit ends it and puts the copies on the board", () => {
  const app = board(1);
  app.select(["c0"]);
  const clip = app.copySelection()!;
  app.beginEdit("c0");
  app.paste(clip);
  assert.equal(app.state.editing, null);
  assert.equal(app.model.board.cards.length, 2);
});

test("paste turns a turned card back and reveals the copies", () => {
  const app = board(1);
  app.select(["c0"]);
  const clip = app.copySelection()!;
  app.turn("c0");
  // from another board, so the copy goes far below the view
  app.paste({ ...clip, board: "elsewhere" }, { x: 400, y: 3000 });
  assert.equal(app.state.turned, null);
  const [id] = app.state.selection, r = app.view.rectOf(R.card(app.model.board, id!)!);
  const cam = app.view.camera.goal(), area = app.view.area(), y = r.y * cam.zoom + cam.y;
  assert.ok(r.y > 2000 && y >= area.top && y + r.h * cam.zoom <= area.bottom, `the copy at ${r.y} shows at ${y}, the view ${area.top}–${area.bottom}`);
});

test("text pasted makes one card of it in the clear space nearest the middle of the view, selected, as one undo step named Paste", () => {
  const app = board(1);
  const undos = app.model.undos.length;
  // the middle on card c0, at 400, 40
  app.pasteText("Milk\nEggs\n\nBread", { x: 520, y: 64 });
  assert.equal(app.model.board.cards.length, 2);
  const [id] = app.state.selection, c = R.card(app.model.board, id!)!;
  assert.equal(app.state.selection.size, 1);
  assert.deepEqual([c.text, c.color, c.w, c.notes], ["Milk\nEggs\n\nBread", 1, 240, undefined]);
  const r = app.view.rectOf(c), o = app.view.rectOf(R.card(app.model.board, "c0")!);
  assert.ok(!R.intersects({ x: r.x - 24, y: r.y - 24, w: r.w + 48, h: r.h + 48 }, o), `the card at ${r.x}, ${r.y} is a grid clear of c0`);
  assert.ok(Math.hypot(r.x + r.w / 2 - 520, r.y + r.h / 2 - 64) < 300, `the card at ${r.x}, ${r.y} is near the middle`);
  assert.ok(!app.model.board.lanes.some((l) => R.intersects(l, r)), "the card is in no lane");
  assert.equal(app.model.undos.length, undos + 1);
  assert.equal(app.model.undos.at(-1)!.name, "Paste");
  assert.deepEqual(of(app, "transition").map((e) => [e[2], e[3]]).at(-1), ["paste", { ids: 1 }]);
  app.model.undo();
  assert.deepEqual(app.model.board.cards.map((k) => k.id), ["c0"]);
  app.model.redo();
  assert.deepEqual(app.model.board.cards.map((k) => [k.id, k.text]), [["c0", "card 0"], [id, "Milk\nEggs\n\nBread"]]);
});

test("text pasted on an empty board stands with its middle at the middle of the view", () => {
  const app = new App({ cards: [], lanes: [] }, fakePorts);
  app.pasteText("Milk", { x: 600, y: 408 });
  const c = app.model.board.cards[0], r = app.view.rectOf(c);
  assert.deepEqual([r.x + r.w / 2, Math.abs(r.y + r.h / 2 - 408) <= 12], [600, true]);
});

test("text pasted during a drag does nothing; during an edit it ends it and turns a turned card back", () => {
  const app = board(1);
  app.model.begin();
  app.pasteText("Milk");
  assert.equal(app.model.board.cards.length, 1);
  app.model.end("Move");
  app.turn("c0");
  app.beginEdit("c0");
  app.pasteText("Milk");
  assert.deepEqual([app.state.editing, app.state.turned, app.model.board.cards.length], [null, null, 2]);
});

/** A card `c0` standing in lane `l`. */
const inLane = () => new App({ cards: [{ id: "c0", x: 24, y: 72, w: 240, text: "card", color: 1 }], lanes: [{ id: "l", x: 0, y: 0, w: 360, h: 200, title: "lane" }] }, fakePorts);

test("duplicate puts a lane card's copy right below it, selected, as one undo step named Duplicate", () => {
  const app = inLane();
  app.select(["c0"]);
  const undos = app.model.undos.length;
  const ids = app.duplicateSelection();
  assert.equal(ids.length, 1);
  assert.notEqual(ids[0], "c0");
  assert.deepEqual([...app.state.selection], ids);
  const o = R.card(app.model.board, "c0")!, copy = R.card(app.model.board, ids[0]!)!;
  assert.equal(copy.x, o.x);
  assert.ok(copy.y > o.y, `the copy at ${copy.y}, the original at ${o.y}`);
  assert.equal(app.model.undos.length, undos + 1);
  assert.equal(app.model.undos.at(-1)!.name, "Duplicate");
  assert.deepEqual(of(app, "transition").map((e) => [e[2], e[3]]).at(-1), ["duplicate", { ids: 1 }]);
  app.model.undo();
  assert.equal(app.model.board.cards.length, 1);
});

test("duplicate twice stacks the second copy under the first", () => {
  const app = inLane();
  app.select(["c0"]);
  const [first] = app.duplicateSelection();
  const [second] = app.duplicateSelection();
  const y = (id: string) => R.card(app.model.board, id)!.y;
  assert.ok(y("c0") < y(first!) && y(first!) < y(second!), `${y("c0")}, ${y(first!)}, ${y(second!)}`);
});

test("duplicate leaves a selection's lanes and copies its cards", () => {
  const app = board(2);
  app.select(["c0", "c1", "l"]);
  assert.equal(app.duplicateSelection().length, 2);
  assert.deepEqual([app.model.board.cards.length, app.model.board.lanes.length], [4, 1]);
});

test("duplicate with only lanes selected does nothing", () => {
  const app = board(1);
  app.select(["l"]);
  const undos = app.model.undos.length;
  assert.deepEqual(app.duplicateSelection(), []);
  assert.equal(app.model.undos.length, undos);
  assert.equal(of(app, "transition").length, 0);
});

test("duplicate during a drag does nothing", () => {
  const app = board(1);
  app.select(["c0"]);
  app.model.begin();
  assert.deepEqual(app.duplicateSelection(), []);
  assert.equal(app.model.board.cards.length, 1);
});

test("duplicate during an edit ends it and copies the card with its new text", () => {
  const app = board(1);
  app.select(["c0"]);
  app.beginEdit("c0");
  (app.view.editorOf("c0", false) as FakeField).type("!");
  app.duplicateSelection();
  assert.equal(app.state.editing, null);
  assert.deepEqual(app.model.board.cards.map((c) => c.text), ["card 0!", "card 0!"]);
});

test("duplicate turns a turned card back", () => {
  const app = board(1);
  app.select(["c0"]);
  app.turn("c0");
  app.duplicateSelection();
  assert.equal(app.state.turned, null);
  assert.equal(app.model.board.cards.length, 2);
});

test("duplicate reveals a copy that falls below the view", () => {
  // a loose card far below the view: its copy goes to the clear space beside it
  const app = new App({ cards: [{ id: "c0", x: 400, y: 3000, w: 240, text: "card", color: 1 }], lanes: [] }, fakePorts);
  app.select(["c0"]);
  const [id] = app.duplicateSelection();
  const r = app.view.rectOf(R.card(app.model.board, id!)!);
  const cam = app.view.camera.goal(), area = app.view.area(), y = r.y * cam.zoom + cam.y;
  assert.ok(y >= area.top && y + r.h * cam.zoom <= area.bottom, `the copy at ${r.y} shows at ${y}, the view ${area.top}–${area.bottom}`);
});

test("cut during a drag does nothing", () => {
  const app = board(1);
  app.select(["c0"]);
  app.model.begin();
  assert.equal(app.cutSelection(), null);
  assert.equal(app.model.board.cards.length, 1);
  assert.ok(app.model.inGesture);
});

test("a pinch keeps frames in the recording", async () => {
  const app = phone();
  app.input.pinchStart({ x: 100, y: 300 });
  for (const s of [1.1, 1.2, 1.3]) {
    app.input.pinch({ x: 100, y: 300 }, s);
    await sleep(20);
  }
  app.input.pinchEnd({ x: 0, y: 0 });
  await still(app);
  await sleep(100);
  const t = app.flight.recording().frames!;
  const col = (f: string) => t.rows.map((r) => r[t.fields.indexOf(f)]);
  assert.ok(new Set(col("zoom")).size > 1, `zoom ${col("zoom")}`);
  for (const g of [1, 2, 3]) assert.ok(col("gesture").includes(g), `gesture ${col("gesture")}`);
});

const gestures = (app: App) => {
  const t = app.flight.recording().frames!;
  return t.rows.map((r) => r[t.fields.indexOf("gesture")]);
};

test("a zoom drag ends its gesture in the frames", async () => {
  const app = phone();
  app.input.zoomDragStart({ x: 100, y: 300 });
  for (const dy of [20, 40, 60]) {
    app.input.zoomDrag(dy);
    await sleep(20);
  }
  app.input.zoomDragEnd();
  await still(app);
  await sleep(100);
  const g = gestures(app);
  assert.ok(g.includes(1) && g.includes(3) && g.at(-1) === 0, `gesture ${g}`);
});

test("a cancelled pinch ends its gesture in the frames", async () => {
  const app = phone();
  app.input.pinchStart({ x: 100, y: 300 });
  app.input.pinch({ x: 100, y: 300 }, 1.2);
  await sleep(20);
  app.input.pinchCancel();
  await still(app);
  await sleep(100);
  const g = gestures(app);
  assert.ok(g.includes(3) && g.at(-1) === 0, `gesture ${g}`);
});
