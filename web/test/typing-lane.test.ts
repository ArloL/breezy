// What a full lane does as a card in it is typed in and that is taken back and brought back, alone and while another changes
// the lane: the cases of BreezyKit/Tests/Fixtures/typing-lane.json, which BreezyKit's TypingLaneTests play too (#640, #652).
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import * as R from "../rules.ts";
import { cardRecord, laneRecord } from "../sync/records.ts";
import { Store } from "../sync/store.ts";
import type { Board } from "../types.ts";
import { fakeHeight, fakePorts, FakeView } from "./fakes.ts";
import { fixture } from "./helpers/fixture.ts";
import { settle } from "./helpers/store.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** Each step with each card's place, and the lane's height, after it, "/" a line's end; `undos` steps are left on the board. */
interface TypingLane {
  name: string;
  steps: [string, Record<string, number>][];
  undos: number;
}

for (const c of fixture("typing-lane.json") as TypingLane[]) {
  test(c.name, () => {
    const card = (id: string, y: number) => ({ id, x: 24, y, w: 240, text: id, color: 1 }), store = new Store();
    const id = store.createBoard("B", { cards: [card("a", 72), card("b", 144), card("loose", 264)], lanes: [{ id: "lane", x: 0, y: 0, w: 288, h: 216, title: "L" }] });
    settle(store);
    const app = new App(store.board(id), { ...fakePorts, view: (a) => new FakeView(a) }), { model } = app;
    const binding = new Binding(store, model, id, (b) => R.gravity(b, (i) => fakeHeight(R.card(b, i)?.text), model.beside)), shown = model.onChange;
    model.onChange = () => (shown(), binding.changed());
    Object.assign(binding, { editing: () => app.state.editing?.id ?? null, blocked: (b: Board) => app.blocked(b), under: app.follow.bind(app) });
    const field = () => (app.view as FakeView).focused!;
    let made = "", version = 9;
    const layout = (b: Board) => Object.fromEntries([...b.cards.map((x) => [x.id === made ? "n" : x.id, x.y]), ...b.lanes.map((l) => [l.id, l.h])]);
    const does: Record<string, (on: string, to: number) => void> = {
      open: (on) => app.beginEdit(on),
      new: (y) => (app.newCard({ x: 24, y: Number(y) }, "corner"), made = app.state.editing!.id),
      type: (text) => field().type(text.replaceAll("/", "\n")),
      cut: () => (field().key("a", true), field().copy(true)),
      erase: (n) => { for (let i = 0; i < Number(n); i++) field().key("Backspace", false); },
      undo: () => app.undo(),
      redo: () => app.redo(),
      done: () => app.endEditing(),
      // another's change of a height or a place
      their: (on, to) => {
        const b = store.board(id), l = R.lane(b, on);
        store.merge([{ id: on, version: ++version, record: l ? laneRecord({ ...l, h: to }, id) : cardRecord({ ...R.card(b, on)!, y: to }, id, store.orders(id)[on]!) }]);
        binding.pull();
      },
    };
    for (const [n, [step, want]] of c.steps.entries()) {
      const [what, on = "", to] = step.split(" ");
      does[what!]!(on, Number(to));
      binding.flush();
      if (process.env.PRINT) console.log("PRINT", c.name, "|", step, JSON.stringify(layout(model.board)), model.undos.length);
      else assert.deepEqual(layout(model.board), want, `${n + 1}: ${step}`);
    }
    if (process.env.PRINT) return;
    assert.equal(model.undos.length, c.undos);
    const other = store.board(id);
    binding.restack(other);
    assert.deepEqual(layout(other), c.steps.at(-1)![1], "on another device");
  });
}
