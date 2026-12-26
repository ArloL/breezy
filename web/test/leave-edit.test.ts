// What an edit's end leaves selected, which the next swipe begun on the card would move (#610).
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { fakePorts, type FakeView } from "./fakes.ts";
import { command, perform } from "../keys.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** Card `a` tapped twice and open, "a" its text, and `b` below it. */
function editing(touching = true) {
  const app = new App({ cards: [{ id: "a", x: 0, y: 0, w: 240, text: "a", color: 1 }, { id: "b", x: 0, y: 200, w: 240, text: "b", color: 1 }], lanes: [] }, fakePorts);
  const view = app.view as FakeView;
  app.touching = touching;
  view.setCamera({ x: 20, y: 100, zoom: 1 });
  const at = (id: string) => {
    const s = view.toScreen(app.model.board.cards.find((c) => c.id === id)!);
    return { x: s.x + 40, y: s.y + 20 };
  };
  const tap = (id: string) => {
    app.input.touchStart(at(id));
    app.input.tap(at(id));
  };
  tap("a");
  app.beginEdit("a");
  return {
    app, view, tap,
    type: (keys: string) => view.focused!.type(keys),
    text: () => app.model.board.cards.find((c) => c.id === "a")!.text,
    /** What a swipe begun on card `id` does. */
    swipe(id: string) {
      const p = at(id), to = { x: p.x, y: p.y - 60 };
      app.input.touchStart(p);
      app.input.dragStart(p, to, false);
      const did = app.input.drag!.action;
      app.input.dragCancel();
      return did;
    },
  };
}

test("a swipe on the card just written scrolls the board once the keyboard was put away", () => {
  const e = editing();
  e.type("!");
  e.view.focus(null);
  assert.equal(e.app.state.editing, null);
  assert.equal(e.swipe("a"), "pan");
  assert.equal(e.text(), "a!");
});

test("Undo takes back what was typed and leaves the card open, and once it has ended a swipe on the card scrolls the board", () => {
  const e = editing();
  e.type("!?");
  e.app.undo();
  assert.equal(e.text(), "a");
  assert.equal(e.app.state.editing?.id, "a");
  assert.deepEqual([...e.app.state.selection], ["a"]);
  e.view.focus(null);
  assert.equal(e.app.state.editing, null);
  assert.equal(e.swipe("a"), "pan");
});

test("Undo in an edit nothing was typed in leaves it open and takes back no earlier step, and its end leaves a swipe to the board", () => {
  const e = editing();
  e.type("!");
  e.view.focus(null);
  e.tap("a");
  e.app.beginEdit("a");
  e.app.undo();
  assert.equal(e.app.state.editing?.id, "a");
  assert.equal(e.text(), "a!");
  e.view.focus(null);
  assert.equal(e.swipe("a"), "pan");
  e.app.undo();
  assert.equal(e.text(), "a");
});

test("a mouse's card stays selected for the keys however its edit ends", () => {
  for (const end of [(e: ReturnType<typeof editing>) => e.view.focus(null), (e: ReturnType<typeof editing>) => e.app.leaveEditing()]) {
    const e = editing(false);
    e.type("!");
    end(e);
    assert.deepEqual([...e.app.state.selection], ["a"]);
  }
});

test("a tap on another card while editing selects that one, and a tap on the card itself goes on editing it", () => {
  const e = editing();
  e.tap("a");
  assert.equal(e.app.state.editing?.id, "a");
  e.tap("b");
  assert.equal(e.app.state.editing, null);
  assert.deepEqual([...e.app.state.selection], ["b"]);
  assert.equal(e.swipe("a"), "pan");
});

test("Turn while editing goes on editing the other side, the card selected, and Undo after it takes both sides back", () => {
  const e = editing();
  e.type("!");
  e.app.switchSide();
  assert.equal(e.app.state.editing?.back, true);
  assert.deepEqual([...e.app.state.selection], ["a"]);
  e.type("note");
  e.view.focus(null);
  e.app.undo();
  assert.equal(e.text(), "a");
  assert.ok(!e.app.model.board.cards.find((c) => c.id === "a")!.notes);
  assert.equal(e.swipe("a"), "pan");
});

test("a page hidden in mid-edit ends a finger's edit as the keyboard put away does: a swipe on the card scrolls the board", () => {
  const e = editing();
  e.type("!");
  e.app.hidden();
  assert.equal(e.app.state.editing, null);
  assert.equal(e.view.focused, null);
  assert.deepEqual([...e.app.state.selection], []);
  assert.equal(e.swipe("a"), "pan");
  assert.equal(e.text(), "a!");
  const mouse = editing(false);
  mouse.app.hidden();
  assert.deepEqual([mouse.app.state.editing, [...mouse.app.state.selection]], [null, ["a"]]);
});

test("a page hidden with no edit open leaves an edit that ended by itself, or was refused, as it was: keys typed after its return do nothing", () => {
  const e = editing(false);
  e.type(" mine");
  const theirs = structuredClone(e.app.model.board);
  theirs.cards[0]!.text = "theirs";
  e.app.blocked(theirs);
  e.app.hidden();
  assert.equal(e.app.state.blocked, true);
  for (const key of ["Backspace", "l", "3"]) {
    const cmd = command({ key, code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0 }, { mac: true, typing: e.app.typing, chosen: e.app.chosen });
    if (cmd) perform(e.app, cmd, null as never);
  }
  assert.deepEqual(e.app.model.board, theirs);
  e.app.endEditing();
  e.app.state.taken.set("b", {} as never);
  e.app.beginEdit("b");
  assert.equal(e.app.state.refused, "b");
  e.app.hidden();
  assert.equal(e.app.state.refused, "b");
});
