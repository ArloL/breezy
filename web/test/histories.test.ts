// Undo after another board was shown: a board's steps outlast its being out of sight, and are taken back on the board as
// it has become meanwhile. As the Library wires it: the store read anew, stacked again, a new binding.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { Histories } from "../model.ts";
import * as R from "../rules.ts";
import { Store } from "../sync/store.ts";
import type { SyncRecord } from "../sync/records.ts";
import type { Card } from "../types.ts";
import { fakeHeight, fakePorts, FakeView } from "./fakes.ts";
import { settle } from "./helpers/store.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const card = (id: string, y: number, x = 24): Card => ({ id, x, y, w: 240, text: id, color: 1 });

/** An app with lane "l" of cards a, b and c, lane "m" beside it, and the loose card d on board `one`, and board `two`. */
function start() {
  const store = new Store(), histories = new Histories(), app = new App({ cards: [], lanes: [] }, fakePorts), { model } = app;
  const lane = (id: string, x: number) => ({ id, x, y: 0, w: 288, h: 720, title: id });
  const one = store.createBoard("One", { cards: [card("a", 72), card("b", 144), card("c", 216), card("d", 0, 900)], lanes: [lane("l", 0), lane("m", 480)] });
  const two = store.createBoard("Two", { cards: [card("e", 0)], lanes: [] });
  settle(store);
  let binding: Binding | undefined, shown = "";
  const drawn = model.onChange;
  model.onChange = () => (drawn(), binding?.changed());
  const open = (id: string) => {
    if (binding) app.endEditing(), binding.flush();
    binding = undefined;
    const b = store.board(id), restack = (b: Parameters<typeof R.gravity>[0]) => R.gravity(b, (i) => fakeHeight(R.card(b, i)?.text), model.beside);
    restack(b);
    app.load(b, null, histories.of(id));
    shown = id;
    binding = new Binding(store, model, id, restack);
    binding.editing = () => app.state.editing?.id ?? null;
  };
  let version = 10;
  return {
    store, histories, app, model, one, two, open,
    /** Someone else changes record `id`, pulled at once. */
    theirs(id: string, fields: SyncRecord) {
      binding!.flush();
      settle(store);
      store.merge([{ id, version: ++version, record: fields.deleted ? fields : { ...store.state.records[id]!.current, ...fields } }]);
      if (shown === one) binding!.pull();
    },
    colour: (id: string, c: number) => (app.select([id]), app.colour(c)),
    drag(id: string, dx: number, dy: number) {
      const r = app.view.rectOf(R.card(model.board, id)!), p = app.view.toScreen({ x: r.x + 30, y: r.y + 20 }), { zoom } = app.view.cam;
      app.input.beginDrag("move", { kind: "card", id }, p, p);
      app.input.dragMove({ x: p.x + dx * zoom, y: p.y + dy * zoom });
      app.input.dragEnd({ x: p.x + dx * zoom, y: p.y + dy * zoom }, { x: 0, y: 0 });
    },
    type(id: string, text: string) {
      app.beginEdit(id);
      (app.view as FakeView).focused!.type(text);
    },
    /** The cards of the board shown, by id. */
    look: () => [...model.board.cards].sort((p, q) => (p.id < q.id ? -1 : 1)).map((c) => `${c.id} ${c.x} ${c.y} ${c.color} ${c.text}`),
    can: () => [app.can("undo"), app.can("redo")],
    /** Writes what is still to be written. */
    end: () => void binding?.flush(),
  };
}

test("back on a board, Undo and Redo go through its steps, and on another through that one's alone", () => {
  const s = start();
  s.open(s.one);
  const looks = [s.look()], did = () => looks.push(s.look());
  s.colour("d", 3), did();
  s.drag("d", 240, 96), did();
  s.app.newCard({ x: 1200, y: 600 }, "corner");
  (s.app.view as FakeView).focused!.type("new");
  // the other board, clicked while the card is open, ends its edit: one step
  s.open(s.two);
  assert.deepEqual(s.can(), [false, false], "nothing done there");
  s.app.undo();
  s.app.redo();
  s.colour("e", 4);
  assert.deepEqual(s.can(), [true, false]);
  s.open(s.one);
  looks.push(s.look());
  assert.deepEqual([looks[3]!.length, s.can()], [5, [true, false]]);
  for (const i of [2, 1, 0]) {
    s.app.undo();
    assert.deepEqual([s.look(), s.can()], [looks[i], [i > 0, true]], `undone to ${i}`);
    s.open(s.two);
    s.open(s.one);
    assert.deepEqual([s.look(), s.can()], [looks[i], [i > 0, true]], `${i} when back`);
  }
  for (const i of [1, 2, 3]) {
    s.app.redo();
    assert.deepEqual([s.look(), s.can()], [looks[i], [true, i < 3]], `redone to ${i}`);
    s.open(s.two);
    s.open(s.one);
  }
  s.open(s.two);
  assert.deepEqual([s.can(), s.model.board.cards[0]!.color], [[true, false], 4]);
  s.app.undo();
  assert.equal(s.model.board.cards[0]!.color, 1);
  s.end();
});

test("a new step on a board come back to drops what could be redone there", () => {
  const s = start();
  s.open(s.one);
  s.colour("a", 3);
  s.app.undo();
  s.open(s.two);
  s.open(s.one);
  s.colour("b", 2);
  s.open(s.two);
  s.open(s.one);
  assert.deepEqual(s.can(), [true, false]);
  s.end();
});

test("a gesture under way as its board goes leaves no step, there or on the next", () => {
  const s = start();
  s.open(s.one);
  s.app.input.beginDrag("lane", { kind: "header", id: "m" }, { x: 0, y: 0 }, { x: 60, y: 0 });
  s.app.load(s.store.board(s.two), null, s.histories.of(s.two));
  s.app.input.dragEnd({ x: 90, y: 0 }, { x: 0, y: 0 });
  assert.deepEqual(s.can(), [false, false]);
  assert.deepEqual(s.histories.of(s.one), { undos: [], redos: [] });
  s.end();
});

test("a board gone has no steps left, should it come back", () => {
  const s = start();
  s.open(s.one);
  s.colour("a", 3);
  s.open(s.two);
  s.colour("e", 3);
  s.histories.prune((id) => id === s.two);
  assert.deepEqual([s.histories.of(s.one).undos.length, s.histories.of(s.two).undos.length], [0, 1]);
  s.end();
});

type Start = ReturnType<typeof start>;
/** What one did, what someone else did after, and what an Undo then leaves of the cards both touched. */
const MEANWHILE: { [what: string]: [mine: (s: Start) => void, theirs: (s: Start) => void, want: (look: string[]) => unknown, wanted: unknown] } = {
  "deleted the card": [(s) => s.colour("b", 3), (s) => s.theirs("b", { format: 1, kind: "card", deleted: true }), (l) => l.map((c) => c[0]).join(""), "acd"],
  "wrote in the card recoloured here": [(s) => s.colour("b", 3), (s) => s.theirs("b", { text: "theirs\nmore" }), (l) => l[1], "b 24 144 1 theirs\nmore"],
  "wrote in the card written in here": [(s) => (s.type("b", " mine"), s.app.endEditing()), (s) => s.theirs("b", { text: "theirs" }), (l) => l[1], "b 24 144 1 theirs"],
  "moved the card dragged here to another lane": [(s) => s.drag("d", 0, 240), (s) => s.theirs("d", { pos: [504, 72] }), (l) => l[3], "d 504 72 1 d"],
  "moved the card recoloured here to another lane": [(s) => s.colour("b", 3), (s) => s.theirs("b", { pos: [504, 72] }), (l) => [l[1], l[2]], ["b 504 72 1 b", "c 24 144 1 c"]],
  "grew the card above the one deleted here": [(s) => (s.app.select(["b"]), s.app.removeSelection()), (s) => s.theirs("a", { text: "a\na\na" }), (l) => l.slice(0, 3).map((c) => c.split(" ")[2]), ["72", "192", "264"]],
  "wrote in the card made here": [(s) => (s.app.newCard({ x: 1200, y: 600 }, "corner"), (s.app.view as FakeView).focused!.type("n"), s.app.endEditing()),
    (s) => s.theirs(s.model.board.cards.find((c) => c.text === "n")?.id ?? s.store.board(s.one).cards.find((c) => c.text === "n")!.id, { text: "theirs" }), (l) => l.filter((c) => c.endsWith("theirs")).length, 1],
};
for (const [what, [mine, theirs, want, wanted]] of Object.entries(MEANWHILE)) {
  test(`someone else ${what} while another board was shown: Undo and Redo leave that, as on an open board`, () => {
    const ways = [false, true].map((away) => {
      const s = start();
      s.open(s.one);
      mine(s);
      if (away) s.open(s.two);
      theirs(s);
      if (away) s.open(s.one);
      const looks = [s.look()];
      assert.deepEqual(s.can(), [true, false]);
      s.app.undo();
      looks.push(s.look());
      assert.deepEqual(want(looks[1]!), wanted, away ? "away" : "open");
      s.app.redo();
      looks.push(s.look());
      s.end();
      // ids of cards made here differ
      return looks.map((l) => l.map((c) => c.replace(/^\S{8,}/, "new")).sort());
    });
    assert.deepEqual(ways[1], ways[0]);
  });
}

/** Numbers in [0, n) that `seed` gives again. */
const draws = (seed: number) => (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;

test("drawn steps are taken back and brought back alike with another board shown before each, whatever someone else does meanwhile", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const runs = [false, true].map((away) => {
      const s = start(), int = draws(seed), looks: string[] = [];
      s.open(s.one);
      // by place, as the ids of cards made here differ
      const cards = () => [...s.model.board.cards].sort((p, q) => p.x - q.x || p.y - q.y || (p.text < q.text ? -1 : 1));
      const look = () => looks.push(JSON.stringify([cards().map((c) => [c.x, c.y, c.color, c.text]), s.model.board.lanes, s.can()]));
      for (let i = 0; i < 12; i++) {
        const c = cards()[int(s.model.board.cards.length || 1)], what = int(6), dx = (int(21) - 10) * 48, dy = (int(9) - 4) * 48, n = int(4);
        if (!c || what === 0) s.app.newCard({ x: int(40) * 24, y: int(20) * 24 }, "corner"), (s.app.view as FakeView).focused!.type(`n${i}${"\nx".repeat(n)}`), s.app.endEditing();
        else if (what === 1) s.colour(c.id, 1 + n);
        else if (what === 2) s.app.select([c.id]), s.app.removeSelection();
        else if (what === 3) s.type(c.id, "\nmore".repeat(n)), s.app.endEditing();
        else s.drag(c.id, dx, dy);
        s.end();
      }
      const steps = s.model.undos.length;
      for (let i = 0; i < 2 * steps + 2; i++) {
        const c = cards()[int(s.model.board.cards.length || 1)], what = int(12), at = [int(40) * 24, int(20) * 24];
        if (away) s.open(s.two);
        if (c && what === 0) s.theirs(c.id, { format: 1, kind: "card", deleted: true });
        if (c && what === 1) s.theirs(c.id, { text: `theirs ${i}\nmore` });
        if (c && what === 2) s.theirs(c.id, { pos: at });
        if (c && what === 3) s.theirs(c.id, { pos: [at[0]! < 480 ? 24 : 504, 72 + at[1]!] });
        if (away) s.open(s.one);
        if (i <= steps) s.app.undo();
        else s.app.redo();
        // as 300 ms later
        s.end();
        look();
      }
      return looks;
    });
    assert.deepEqual(runs[1], runs[0], `seed ${seed}`);
  }
});
