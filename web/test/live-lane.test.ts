// What another device does in a lane while a card there is written or held in a drag here: the cases of
// BreezyKit/Tests/Fixtures/live-lane.json, which BreezyKit's LiveLaneTests play too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import { Store } from "../sync/store.ts";
import { cardRecord } from "../sync/records.ts";
import type { Board, Card } from "../types.ts";
import { fakeHeight, fakePorts } from "./fakes.ts";
import { settle } from "./helpers/store.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

type Places = { [id: string]: number };
/** Cards a to e, a line each, in a lane, a's top at 72. `write`s in a card, "n" a new one made between b and c, or
 * `drag`s e by so much, when `theirs` comes: each card's y and lines, or its deletion. `dragged`: e was just let go at
 * that y.
 * `tied`: their new cards have the order key of the one made here, and they still hold them. */
interface LiveLane {
  name: string;
  write?: string;
  lines?: number;
  drag?: number;
  dragged?: number;
  tied?: boolean;
  theirs: { [id: string]: [y: number, lines?: number] | null };
  want: Places;
  after?: Places;
  undone?: Places;
}

const text = (id: string, lines = 1) => [id, ...Array(lines - 1).fill("more")].join("\n");
const card = (id: string, y: number, lines?: number): Card => ({ id, x: id === "far" ? 960 : 24, y, w: 240, text: text(id, lines), color: 1 });
const places = (b: Board, name = (id: string) => id): Places =>
  Object.fromEntries(b.cards.filter((c) => c.id !== "far").map((c) => [name(c.id), c.y] as const).sort());
const sorted = (p: Places): Places => Object.fromEntries(Object.entries(p).sort());

for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/live-lane.json", import.meta.url), "utf8")) as LiveLane[]) {
  test(c.name, () => {
    const store = new Store();
    const id = store.createBoard("B", { cards: ["a", "b", "c", "d", "e"].map((i, n) => card(i, 72 + 72 * n)), lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "L" }] });
    settle(store);
    const restack = (b: Board) => R.gravity(b, (i) => fakeHeight(R.card(b, i)?.text));
    const app = new App(store.board(id), fakePorts), { model } = app, binding = new Binding(store, model, id, restack), mouse = new Mouse(app);
    model.onChange = () => binding.changed();
    binding.editing = () => app.state.editing?.id ?? null;
    binding.blocked = (b) => app.blocked(b);
    app.view.setCamera({ x: 0, y: 0, zoom: 1 });

    if (c.dragged) {
      model.perform("Move", (b) => {
        R.card(b, "e")!.y = c.dragged!;
        restack(b);
      });
      binding.flush();
      settle(store);
    }
    const before = store.board(id);
    let open = c.write;
    if (c.write === "n") {
      app.newCard({ x: 24, y: 200 }, "corner");
      open = app.state.editing!.id;
    } else if (c.write) app.beginEdit(c.write);
    if (open) {
      model.update((b) => {
        R.setText(b, open!, text("typed", c.lines));
        R.gravity(b, app.heightOf);
      });
    } else {
      mouse.down({ x: 144, y: 384, shiftKey: false, altKey: false }, 0);
      mouse.move({ x: 144, y: 384 + c.drag! });
    }
    // as after a pause
    binding.flush();
    for (const i of ["a", "b", "d"]) assert.equal(R.card(store.board(id), i)!.y, R.card(before, i)!.y, `${i}'s place written before the end`);

    const name = (i: string) => (i === open ? c.write! : i);
    if (c.theirs.n) settle(store);
    // typed since, the first key written at once, the second not yet
    if (open) for (const more of [",", ",,"]) model.update((b) => R.setText(b, open!, text("typed", c.lines) + more));
    store.merge(Object.entries(c.theirs).map(([n, at]) => {
      const i = n === "n" ? open! : n;
      const was = store.state.records[i]?.base;
      const record = !at ? { format: 1, kind: "card", deleted: true } : was ? { ...was, pos: [24, at[0]], ...(at[1] && { text: text(i, at[1]) }) } : cardRecord(card(i, at[0]), id, c.tied ? store.orders(id)[open!]! : `z${i}`);
      return { id: i, version: 9, record };
    }));
    if (c.tied) binding.taken = () => new Set(Object.keys(c.theirs));
    binding.pull();
    assert.deepEqual(places(model.board, name), sorted(c.want), "while it goes on");
    assert.ok(model.inGesture);
    if (c.theirs.far) assert.ok(R.card(model.board, "far"));

    // typed on, and written, before the end
    binding.taken = () => new Set();
    if (open) model.update((b) => R.setText(b, open!, `${text("typed", c.lines)}!`));
    binding.flush();
    if (open) app.endEditing();
    else mouse.up({ x: 144, y: 384 + c.drag! });
    binding.flush();
    assert.deepEqual(places(model.board, name), sorted(c.after ?? c.want), "once it ended");
    if (open) assert.equal(R.card(model.board, open)!.text, `${text("typed", c.lines)}!`);
    const other = store.board(id);
    restack(other);
    assert.deepEqual(places(other, name), sorted(c.after ?? c.want), "on another device");

    if (!c.undone) {
      // what is moved next lies alike on both, whatever places the gesture left unwritten
      for (const [n, { id: i }] of [...model.board.cards].filter((x) => x.id !== "far").sort((p, q) => p.y - q.y).slice(1, 4).entries()) {
        model.perform("Move", (b) => {
          R.card(b, i)!.y = n % 2 ? 73 : 300;
          restack(b);
        });
        binding.flush();
        const next = store.board(id);
        restack(next);
        assert.deepEqual(places(next), places(model.board), `on another device, move ${n + 1} later`);
      }
      return;
    }
    app.undo();
    assert.deepEqual(places(model.board), sorted(c.undone), "undone");
    if (c.write && c.write !== "n") assert.equal(R.card(model.board, c.write)!.text, c.write);
  });
}
