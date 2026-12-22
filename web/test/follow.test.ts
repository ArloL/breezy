// The card one writes in stays where it is on the screen when another device changes what is above it: the camera goes
// with it (App.follow).
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { motionValue } from "../motion.ts";
import * as R from "../rules.ts";
import { outOfSight } from "../sight.ts";
import { cardRecord } from "../sync/records.ts";
import { Store } from "../sync/store.ts";
import type { Board, Cam, Card } from "../types.ts";
import { fakeHeight, fakePorts, FakeView, PHONE } from "./fakes.ts";
import { settle } from "./helpers/store.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
// the camera's clock, which the timers' mock leaves alone
performance.now = () => Date.now();
beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
afterEach(() => mock.timers.reset());

/** Lets `ms` pass a frame at a time. */
const run = (ms: number) => { for (let t = 0; t < ms; t += 16) mock.timers.tick(16); };
const card = (id: string, y: number, text = id): Card => ({ id, x: 24, y, w: 240, text, color: 1 });
type Theirs = { [id: string]: [y: number, text?: string] | null };
const CHANGES: { [what: string]: Theirs } = {
  adds: { n: [72], a: [144], b: [216] },
  lengthens: { a: [72, "a\nmore\nmore"], b: [192] },
  deletes: { a: null, b: [72] },
  "moves away": { b: [72], a: [288] },
  "moves in": { e: [72], a: [144], b: [216] },
};

/** Card c of a lane's five open for writing, "typed" in it, at `zoom`. */
function writing(phone = false, zoom = 1) {
  const store = new Store(), id = store.createBoard("B", { cards: ["a", "b", "c", "d", "e"].map((i, n) => card(i, 72 + 72 * n)), lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "L" }] });
  settle(store);
  const app = new App(store.board(id), fakePorts), view = app.view as FakeView;
  if (phone) view.screen = PHONE;
  app.touching = phone;
  view.setCamera({ x: 10, y: 100, zoom });
  const binding = new Binding(store, app.model, id, (b: Board) => R.gravity(b, (i) => fakeHeight(R.card(b, i)?.text)));
  app.model.onChange = () => binding.changed();
  binding.editing = () => app.state.editing?.id ?? null;
  binding.blocked = (b) => app.blocked(b);
  binding.under = (was, began) => app.follow(was, began);
  app.beginEdit("c");
  view.focused!.type("typed");
  binding.flush();
  return {
    app, view,
    top: () => view.topOf("c")!,
    y: () => R.card(app.model.board, "c")!.y,
    theirs(t: Theirs) {
      store.merge(Object.entries(t).map(([i, at]) => {
        const was = store.state.records[i]?.base;
        return { id: i, version: 9, record: !at ? { format: 1, kind: "card", deleted: true } : was ? { ...was, pos: [24, at[0]], ...(at[1] && { text: at[1] }) } : cardRecord(card(i, at[0]), id, `z${i}`) };
      }));
      binding.pull();
    },
  };
}

for (const [what, theirs] of Object.entries(CHANGES)) for (const phone of [false, true]) {
  test(`the card one writes in stays on the screen as another device ${what} a card above, ${phone ? "on a phone" : "zoomed out"}`, () => {
    const w = writing(phone, phone ? 1 : 0.75);
    run(3000);
    const top = w.top(), y = w.y();
    w.theirs(theirs);
    assert.notEqual(w.y(), y);
    assert.ok(Math.abs(w.top() - top) < 0.01, `${w.top() - top} pt off at once`);
    run(3000);
    assert.ok(Math.abs(w.top() - top) < 0.01, `${w.top() - top} pt off at rest`);
    assert.equal(outOfSight(w.view.sight()), null);
    assert.equal(w.view.focused!.text(), "ctyped");
  });
}

test("a camera on its way as the merge comes goes on to where it went, by as much more", () => {
  const w = writing();
  w.view.setCamera({ x: 10, y: 160, zoom: 1.25 }, true);
  run(48);
  const top = w.top();
  w.theirs(CHANGES.deletes!);
  assert.ok(Math.abs(w.top() - top) < 0.01);
  run(3000);
  assert.deepEqual([w.view.cam.zoom, w.top()].map((n) => Math.round(n * 100) / 100), [1.25, 160 + 216 * 1.25]);
});

test("the camera is left alone while a finger or a wheel moves it, or it coasts", () => {
  const busy: ((w: ReturnType<typeof writing>) => void)[] = [
    (w) => (w.view.wheeling = () => true),
    (w) => w.app.input.pinchStart({ x: 100, y: 100 }),
    (w) => (w.app.input.drag = { action: "pan" } as typeof w.app.input.drag),
    (w) => w.view.camera.coast({ x: 0, y: 1 }),
  ];
  for (const start of busy) {
    const w = writing();
    start(w);
    const cam = { ...w.view.cam };
    w.theirs(CHANGES.deletes!);
    assert.deepEqual(w.view.cam, cam, String(start));
  }
});

test("at the board's edge the camera goes as far as it can, and the card is brought into sight", () => {
  const w = writing(true);
  run(3000);
  const { cam } = w.view, top = w.top(), y = w.y();
  // the camera can go up by 20 pt only, the card grows down past the keyboard
  w.view.limits = () => ({ x0: -Infinity, x1: Infinity, y0: cam.y - 20, y1: Infinity });
  w.theirs({ a: [72, "a" + "\nmore".repeat(12)], b: [408] });
  assert.equal(Math.round(w.top() - top), w.y() - y - 20);
  assert.notEqual(outOfSight(w.view.sight()), null);
  run(3000);
  assert.equal(outOfSight(w.view.sight()), null);
});

const AWAY: { [where: string]: Partial<Cam> } = { "up past the top": { y: -1000 }, "down past the bottom": { y: 900 }, "left past the side": { x: -400 }, "right past the side": { x: 1300 } };
for (const [where, at] of Object.entries(AWAY)) for (const edge of [false, true]) for (const phone of [false, true]) {
  test(`a card scrolled ${where} moves no camera as a merge moves it, ${edge ? "at the board's edge" : "amid the board"}, ${phone ? "on a phone" : "on a desktop"}`, () => {
    const w = writing(phone);
    run(3000);
    w.view.setCamera({ ...w.view.cam, ...at });
    const cam = { ...w.view.cam }, y = w.y();
    if (edge) w.view.limits = () => ({ x0: cam.x, x1: cam.x, y0: cam.y, y1: cam.y });
    for (const theirs of [CHANGES.adds!, { n: null, a: [72], b: [144] } satisfies Theirs]) {
      w.theirs(theirs);
      assert.deepEqual(w.view.cam, cam, "at once");
      run(3000);
      assert.deepEqual(w.view.cam, cam, "at rest");
    }
    w.theirs(CHANGES.deletes!);
    assert.notEqual(w.y(), y);
    assert.deepEqual(w.view.cam, cam);
  });
}

test("a card of which a strip shows, at any side, stays where it is", () => {
  for (const at of [{ y: -230 }, { y: 580 }, { x: -260 }, { x: 1172 }]) {
    const w = writing();
    w.view.setCamera({ ...w.view.cam, ...at });
    const top = w.top();
    w.theirs(CHANGES.adds!);
    assert.equal(w.top(), top, JSON.stringify(at));
  }
});

test("a card behind the keyboard moves no camera, and comes into sight at the next key", () => {
  const w = writing(true);
  run(3000);
  w.view.setCamera({ ...w.view.cam, y: w.view.area().bottom + 20 - w.y() });
  const cam = { ...w.view.cam };
  w.theirs(CHANGES.adds!);
  run(3000);
  assert.deepEqual(w.view.cam, cam);
  w.view.focused!.type("x");
  run(3000);
  assert.equal(outOfSight(w.view.sight()), null);
});

for (const edge of [false, true]) test(`the zoom as an edit opens arrives at a card not in sight yet that a merge moves${edge ? ", at the board's edge" : ""}`, () => {
  const w = writing(true);
  run(3000);
  w.app.endEditing();
  run(3000);
  w.view.setCamera({ x: 10, y: 900, zoom: 0.75 });
  w.app.beginEdit("c");
  run(32);
  const cam = { ...w.view.cam }, { y } = w.view.camera.goal();
  if (edge) w.view.limits = () => ({ x0: -Infinity, x1: Infinity, y0: y - 20, y1: Infinity });
  w.theirs({ a: [72, "a" + "\nmore".repeat(12)], b: [408] });
  assert.deepEqual(w.view.cam, cam, "what one sees now stays");
  // before the keyboard has come, which reveals the card again
  const to = w.view.camera.goal(), a = w.view.area(), top = w.y() * to.zoom + to.y;
  assert.ok(top >= a.top && top + 48 <= a.bottom, `on its way to the card at ${top}, the board from ${a.top} to ${a.bottom}`);
  run(3000);
  assert.equal(w.view.cam.zoom, 1);
  assert.equal(outOfSight(w.view.sight()), null);
});

test("a camera on its way off a card still in sight goes with it", () => {
  const w = writing();
  w.view.setCamera({ x: 10, y: -1000, zoom: 1 }, true);
  run(32);
  const top = w.top();
  w.theirs(CHANGES.adds!);
  assert.ok(Math.abs(w.top() - top) < 0.01);
  run(3000);
  assert.equal(w.view.cam.y, -1072);
});

test("the others, and the card itself, are drawn where they were as the camera goes, to spring from there", () => {
  const w = writing(false, 0.75), { view } = w;
  for (const c of w.app.model.board.cards) {
    view.els.set(c.id, { el: null as unknown as HTMLElement, key: "drawn", mx: motionValue(c.x), my: motionValue(c.y), to: { x: c.x, y: c.y, scale: 1 } });
  }
  const drawn = () => [...view.els].map(([id, e]) => ({ id, ...view.toScreen({ x: e.mx!.get(), y: e.my!.get() }) }));
  const was = drawn();
  w.theirs(CHANGES.adds!);
  assert.equal(drawn().length, 5);
  drawn().forEach((d, i) => assert.ok(Math.hypot(d.x - was[i]!.x, d.y - was[i]!.y) < 0.01, `${d.id} jumped by ${d.y - was[i]!.y} pt`));
  // and the next drawing places each again
  for (const e of view.els.values()) assert.deepEqual([e.key, e.to!.x, e.to!.y], ["", NaN, NaN]);
});
