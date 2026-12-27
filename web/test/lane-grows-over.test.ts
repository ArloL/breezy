// A loose card that a lane grows over is centred as those let go in it, by the cases of
// BreezyKit/Tests/Fixtures/lane-grows-over.json, which LaneGrowsOverTests.swift plays too, and by two devices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { Model } from "../model.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import { Store } from "../sync/store.ts";
import type { Board, Card } from "../types.ts";
import { fakePorts, FakeView } from "./fakes.ts";
import { fixture } from "./helpers/fixture.ts";
import { settle } from "./helpers/store.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

type Places = { [id: string]: [x: number, y: number] };
/** Lanes `[x, y, w, h]`; cards 48 high; `drag`: a card and where its corner is let go. `want`: where every card then
 * rests, and `h` how high the lanes are. */
interface GrowsOver {
  name: string;
  lanes: [number, number, number, number][];
  cards: Places;
  drag: [string, number, number];
  want: Places;
  h: number[];
}

const card = (id: string, x: number, y: number, text = "x"): Card => ({ id, x, y, w: 240, text, color: 1 });
const places = (b: Board): Places => Object.fromEntries(b.cards.map((c): [string, [number, number]] => [c.id, [c.x, c.y]]).sort());

for (const c of fixture("lane-grows-over.json") as GrowsOver[]) {
  test(c.name, () => {
    const app = new App({ cards: Object.entries(c.cards).map(([id, [x, y]]) => card(id, x, y)), lanes: c.lanes.map(([x, y, w, h], i) => ({ id: `l${i}`, x, y, w, h, title: "L" })) }, fakePorts);
    const { model } = app, was = structuredClone(model.board), mouse = new Mouse(app), [id, x, y] = c.drag, [x0, y0] = c.cards[id]!;
    app.view.setCamera({ x: 0, y: 0, zoom: 1 });
    mouse.down({ x: x0 + 100, y: y0 + 20, shiftKey: false, altKey: false }, 0);
    mouse.move({ x: x + 100, y: y + 20 });
    mouse.move({ x: x0 + 100, y: y0 + 20 });
    assert.deepEqual(model.board, was, "dragged there and back, not let go");
    mouse.move({ x: x + 100, y: y + 20 });
    mouse.up({ x: x + 100, y: y + 20 });
    assert.deepEqual([places(model.board), model.board.lanes.map((l) => l.h)], [c.want, c.h]);
    const again = structuredClone(model.board);
    app.stack(again);
    assert.deepEqual(again, model.board, "stacked again, as on the other device");
    model.undo();
    assert.deepEqual(model.board, was, "one undo step");
  });
}

test("typing that grew a lane over a loose card, taken back and brought on, takes the card back to where it stood across too", () => {
  const app = new App({ cards: [card("a", 24, 72), card("loose", 80, 264)], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 240, title: "L" }] }, { ...fakePorts, view: (a) => new FakeView(a) });
  const was = structuredClone(app.model.board), across = () => R.card(app.model.board, "loose")!.x;
  app.beginEdit("a");
  (app.view as FakeView).focused!.type("\n1\n2\n3\n4\n5\n6");
  assert.equal(across(), 24);
  app.undo();
  assert.equal(across(), 80);
  app.redo();
  assert.equal(across(), 24);
  app.undo();
  app.endEditing();
  assert.deepEqual(app.model.board, was);
});

/** Two devices on lane "l" of a and b, full, and a loose card below its end, not in its middle. */
function two() {
  const first = new Store(), other = new Store();
  const id = first.createBoard("B", { cards: [card("a", 24, 72), card("b", 24, 144), card("loose", 80, 264)], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 240, title: "L" }] });
  settle(first);
  other.merge(Object.entries(first.state.records).map(([id, r]) => ({ id, version: 1, record: r.current })));
  let version = 1;
  const device = (store: Store) => {
    const model = new Model(store.board(id)), restack = (b: Board) => R.gravity(b, (i) => 24 * (1 + R.card(b, i)!.text.split("\n").length));
    const binding = new Binding(store, model, id, restack), d = {
      store, model, binding, open: null as string | null,
      begin: (i: string) => { model.begin(); d.open = i; },
      /** Types, which is written at once. */
      type: (text: string) => { model.update((b) => (R.setText(b, d.open!, text), restack(b))); binding.flush(); },
      end: () => { d.open = null; model.end("Edit Card"); binding.flush(); },
      add: (c: Card) => { model.perform("New Card", (b) => (b.cards.push(c), restack(b))); binding.flush(); },
      /** How far across the loose card is, as shown here and as the board opened again shows it. */
      across: () => { const b = store.board(id); restack(b); return [model.board, b].map((b) => R.card(b, "loose")!.x); },
      all: () => [places(model.board), model.board.lanes[0]!.h],
    };
    binding.editing = () => d.open;
    return d;
  };
  const x = device(first), y = device(other);
  x.binding.taken = () => new Set(y.open ? [y.open] : []);
  y.binding.taken = () => new Set(x.open ? [x.open] : []);
  /** What each writes goes to the other, all of it at once; → the ids written. */
  const sync = () => {
    const sent = [x, y].map((d) => d.store.pending());
    for (const [i, [from, to]] of ([[x, y], [y, x]] as const).entries()) {
      for (const p of sent[i]!) {
        from.store.accepted(p.id, ++version, p.record);
        to.store.merge([{ id: p.id, version, record: p.record }]);
      }
    }
    for (const d of [x, y]) (d.binding.pull(), d.binding.held(), d.binding.flush());
    return sent.flat().map((p) => p.id).sort();
  };
  return { x, y, sync };
}

for (const by of ["x", "y"] as const) {
  test(`both devices store a card a lane grew over in its middle, whichever typed (${by}), and write no more`, () => {
    const all = two(), { x, y, sync } = all, d = all[by];
    d.begin("b");
    d.type("1\n2\n3\n4");
    sync();
    d.end();
    sync();
    for (const e of [x, y]) assert.deepEqual([e.across(), R.card(e.store.board(e.binding.id), "loose")!.x], [[24, 24], 24]);
    assert.deepEqual(x.all(), y.all());
    assert.deepEqual([sync(), sync()], [[], []]);
  });
}

test("a card a lane grows over by what each device added to it at once is in its middle on both, with no write for it until the next change", () => {
  const { x, y, sync } = two();
  // neither alone makes the lane reach it
  for (const d of [x, y]) d.model.perform("Move", (b) => (R.card(b, "loose")!.y = 312));
  sync();
  x.add(card("n", 24, 216));
  y.add(card("m", 24, 217));
  assert.deepEqual([x.across(), y.across()], [[80, 80], [80, 80]]);
  sync();
  assert.deepEqual([x.across(), y.across()], [[24, 24], [24, 24]]);
  assert.deepEqual(x.all(), y.all());
  assert.deepEqual([sync(), sync()], [[], []]);
  y.add(card("o", 24, 400));
  sync();
  assert.deepEqual([x.across(), y.across()], [[24, 24], [24, 24]]);
  assert.deepEqual(x.all(), y.all());
  assert.deepEqual([sync(), sync()], [[], []]);
});

for (const first of ["x", "y"] as const) {
  test(`a card another writes in stays where it is across as a lane grows over it, and is the same on both once ${first} ends first`, () => {
    const all = two(), { x, y, sync } = all;
    y.begin("loose");
    y.type("mine");
    sync();
    x.begin("b");
    for (const text of ["1\n2\n3", "1\n2\n3\n4", "1\n2\n3\n4\n5"]) {
      x.type(text);
      sync();
      assert.equal(y.across()[0], 80, text);
    }
    assert.ok(y.model.board.lanes[0]!.h > 300, "the lane has grown over it");
    y.type("mine too");
    assert.equal(y.across()[0], 80, "as it is typed into");
    for (const d of first === "x" ? [x, y] : [y, x]) {
      d.end();
      sync();
      if (y.open) assert.equal(y.across()[0], 80, "until its edit ends");
    }
    sync();
    // the lane stored as grown before the card was let go has it where it is; else it is loose in the store still
    const want = first === "x" ? 80 : 24;
    assert.deepEqual([x.across(), y.across()], [[want, want], [want, want]]);
    assert.deepEqual(x.all(), y.all());
    assert.deepEqual([sync(), sync()], [[], []]);
  });
}
