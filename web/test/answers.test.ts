// Two people add to one lane with + → Card: an answer goes below what it answers, at the lane's end, while one's own
// run stays together. Each has a store and sees the other's open card live, as in both-write.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import * as R from "../rules.ts";
import { Store } from "../sync/store.ts";
import { liveFields, type Fields } from "../sync/overlay.ts";
import type { Board } from "../types.ts";
import { DESKTOP, fakePorts, FakeView, PHONE, type Screen } from "./fakes.ts";
import { settle } from "./helpers/store.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** Kim and Robin with a lane of `cards` open. */
function pair(cards: string[] = [], screen: Screen = DESKTOP, h = 720) {
  const first = new Store();
  const id = first.createBoard("B", { cards: cards.map((text, i) => ({ id: text, x: 24, y: 72 + 72 * i, w: 240, text, color: 1 })), lanes: [{ id: "l", x: 0, y: 0, w: 288, h, title: "L" }] });
  settle(first);
  let version = 1;
  const all: ReturnType<typeof person>[] = [];
  const person = (store: Store) => {
    const app = new App(store.board(id), { ...fakePorts, view: (a) => new FakeView(a) }), { model } = app, view = app.view as FakeView;
    view.screen = screen;
    view.setCamera({ x: view.centre().x - 144, y: view.area().top, zoom: 1 });
    const binding = new Binding(store, model, id, (b) => app.stack(b)), shown = model.onChange;
    model.onChange = () => (shown(), binding.changed());
    const editing = () => app.state.editing?.id ?? null;
    Object.assign(binding, { editing, under: app.follow.bind(app), shown: () => app.view.shown() });
    const live = (): [string, Fields][] => (editing() ? Object.entries(liveFields(model.start!, model.board, new Set([editing()!]), id)) : []);
    app.overlay = () => new Map(all.filter((p) => p.app !== app).flatMap((p) => p.live()));
    const me = {
      app, model, live,
      /** Sends what is done here to the other. */
      send() {
        binding.flush();
        const sent = store.pending().map((p) => ({ id: p.id, version: ++version, record: p.record }));
        for (const p of sent) store.accepted(p.id, p.version, p.record);
        for (const p of all) if (p.app !== app) p.take(sent);
      },
      take: (sent: Parameters<Store["merge"]>[0]) => (store.merge(sent), binding.pull()),
      begin(text: string) {
        app.newCard(view.toWorld(view.centre()), "open");
        view.focused!.type(text);
      },
      done: () => (app.endEditing(), me.send()),
      add: (...texts: string[]) => texts.forEach((t) => (me.begin(t), me.done())),
      /** Puts card `text` right below card `under`, as a drag does. */
      put(text: string, under: string) {
        const at = (b: Board, t: string) => b.cards.find((c) => c.text === t)!;
        model.perform("Move", (b) => void (at(b, text).y = at(b, under).y + 1));
        me.send();
      },
      remove(text: string) {
        app.select(model.board.cards.filter((c) => c.text === text).map((c) => c.id));
        app.removeSelection();
        me.send();
      },
      undo: () => (app.undo(), me.send()),
    };
    return me;
  };
  const kim = person(first), robin = person(new Store(structuredClone(first.state)));
  all.push(kim, robin);
  /** The cards of the lane, top first, the same on both screens. */
  const order = () => {
    const [a, b] = all.map((p) => {
      const shown = p.app.view.shown();
      return shown.cards.filter((c) => R.inLane(R.laneRect(shown.lanes[0]!), R.cardRect(c, 48))).sort((p, q) => p.y - q.y).map((c) => c.text).join(" ");
    });
    assert.equal(a, b, "the two screens");
    return a;
  };
  return { kim, robin, order };
}

for (const [name, screen] of [["computer", DESKTOP], ["phone", PHONE]] as const) {
  test(`cards added in turns stand in the order written, on a ${name}`, () => {
    const { kim, robin, order } = pair([], screen);
    for (const n of [1, 3, 5]) kim.add(`${n}`), robin.add(`${n + 1}`);
    assert.equal(order(), "1 2 3 4 5 6");
    kim.add("7", "8");
    robin.add("9");
    assert.equal(order(), "1 2 3 4 5 6 7 8 9");
  });

  test(`after three of the other's, the next goes below them, and one's run goes on from there, on a ${name}`, () => {
    const { kim, robin, order } = pair([], screen);
    kim.add("1");
    robin.add("2", "3", "4");
    kim.add("5", "6");
    assert.equal(order(), "1 2 3 4 5 6");
  });
}

test("in a lane longer than the screen the next goes to its end, and in sight", () => {
  for (const screen of [DESKTOP, PHONE]) {
    const { kim, robin, order } = pair([], screen);
    const want = ["1", ...Array.from({ length: 20 }, (_, i) => `r${i}`), "2"];
    kim.add("1");
    robin.add(...want.slice(1, -1));
    kim.begin("2");
    const { view, model } = kim.app, c = model.board.cards.at(-1)!, { x, y, zoom } = view.camera.goal(), a = view.area();
    assert.ok(c.y * zoom + y >= a.top && (c.y + 48) * zoom + y <= a.bottom && c.x * zoom + x > -120, "in sight");
    kim.done();
    assert.equal(order(), want.join(" "));
  }
});

test("one's run into the middle of a lane stays together, whatever the other adds at its end or stood below before", () => {
  const { kim, robin, order } = pair(["a", "b", "c"]);
  robin.add("r");
  kim.add("1");
  kim.put("1", "a");
  kim.add("2");
  assert.equal(order(), "a 1 2 b c r");
  robin.add("s");
  kim.add("3");
  assert.equal(order(), "a 1 2 3 b c r s");
});

test("the other's card moved up by oneself is none they put there, one they moved there is", () => {
  for (const mine of [true, false]) {
    const { kim, robin, order } = pair(["a", "b"]);
    kim.add("1");
    kim.put("1", "a");
    robin.add("r");
    (mine ? kim : robin).put("r", "1");
    assert.equal(order(), "a 1 r b");
    kim.add("2");
    assert.equal(order(), mine ? "a 1 2 r b" : "a 1 r b 2");
  }
});

test("cards deleted or undone since don't count, and leave the rest as they were put", () => {
  const { kim, robin, order } = pair(["a", "b"]);
  kim.add("1");
  kim.put("1", "a");
  robin.add("r");
  robin.put("r", "1");
  robin.remove("r");
  kim.add("2");
  assert.equal(order(), "a 1 2 b", "theirs gone");
  const two = pair();
  two.kim.add("1");
  two.robin.add("2", "3");
  two.robin.remove("2");
  two.kim.add("4");
  assert.equal(two.order(), "1 3 4", "the first of theirs gone");
  two.kim.undo();
  two.kim.add("5");
  assert.equal(two.order(), "1 3 5", "one's own undone");
  two.kim.remove("3");
  two.kim.undo();
  two.robin.add("6");
  two.kim.add("7");
  assert.equal(two.order(), "1 3 5 6 7");
});

test("while the other writes, the next goes below theirs, whoever is done first", () => {
  for (const first of ["kim", "robin"]) {
    const { kim, robin, order } = pair();
    kim.add("1");
    robin.add("2");
    robin.begin("3");
    kim.begin("4");
    for (const p of first === "kim" ? [kim, robin] : [robin, kim]) p.done();
    assert.equal(order(), "1 2 3 4", first);
    kim.add("5");
    assert.equal(order(), "1 2 3 4 5", first);
  }
  // theirs came as one wrote
  const { kim, robin, order } = pair();
  kim.begin("1");
  robin.add("2");
  kim.done();
  const before = order()!;
  kim.add("3");
  assert.equal(order(), `${before} 3`);
});
