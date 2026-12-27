// People writing in one lane at once, one a new card and one an old, while another moves, deletes and undoes there: the
// cases of BreezyKit/Tests/Fixtures/both-write.json, which BreezyKit's BothWriteTests play too. Each has a store, and
// sees the others' open cards live; what each step wrote reaches the others before the next, an open card at its end.
// What one holds, a card written or dragged, is let go only once its last change is merged and pulled, as GestureHolds does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import { Store } from "../sync/store.ts";
import { liveFields, overlaid, type Fields } from "../sync/overlay.ts";
import type { Board } from "../types.ts";
import { fakeHeight, fakePorts, FakeView } from "./fakes.ts";
import { fixture } from "./helpers/fixture.ts";
import { settle } from "./helpers/store.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** `want`: the lane's cards from the top, each with its text; "/" is a line's end. The lane is `from` high and ends `to`; card
 * `loose` lies right under it. */
interface BothWrite {
  name: string;
  steps: string[];
  want: string[];
  from?: number;
  to?: number;
  loose?: number;
  /** Not held to drawing one order at each rest. */
  apart?: boolean;
  /** Held to drawing no card on another at each rest, others' unfinished cards among them, and what the
   * people of the steps see to staying at an edit's end. */
  clear?: boolean;
}

const lines = (s: string) => s.replaceAll("/", "\n");

/** A device with the board open. */
function device(store: Store, id: string, others: () => ReturnType<typeof device>[]) {
  const app = new App(store.board(id), { ...fakePorts, view: (a) => new FakeView(a) }), { model } = app;
  const binding = new Binding(store, model, id, (b) => R.gravity(b, (i) => fakeHeight(R.card(b, i)?.text), model.beside)), shown = model.onChange;
  // as Collab does at a gesture's end
  model.onChange = () => (shown(), binding.changed(), model.inGesture || binding.flush());
  const editing = () => app.state.editing?.id ?? null;
  // what it showed of a card stays over the others' boards until they pulled what it then pushed, as Live keeps it
  let last: [string, Fields][] = [];
  const live = () => (editing() ? (last = Object.entries(liveFields(model.start!, model.board, new Set([editing()!]), id))) : last);
  const pulled = () => void (editing() || (last = []));
  Object.assign(binding, { editing, blocked: (b: Board) => app.blocked(b), under: app.follow.bind(app), taken: () => new Set(others().flatMap((o) => [...o.holds])) });
  // as the Library wires them
  app.overlay = () => new Map(others().flatMap((o) => o.live()));
  binding.shown = () => overlaid(model.board, app.overlay());
  /** What the others see it hold, and what it has in hand now. */
  const holds = new Set<string>(), inHand = () => [...(editing() ? [editing()!] : []), ...app.state.held];
  return { store, app, mouse: new Mouse(app), model, binding, editing, live, pulled, holds, inHand, type: (s: string) => s && (app.view as FakeView).focused!.type(lines(s)) };
}

/** Where a press on card `id` is, and where it goes for the card's top to come to `y`. */
const grip = (d: ReturnType<typeof device>, id: string, y = R.card(d.model.board, id)!.y) => ({ ...d.app.view.toScreen({ x: 144, y: y + 24 }), shiftKey: false, altKey: false });

for (const c of fixture("both-write.json") as BothWrite[]) {
  test(`${c.name}: all that was written is kept, and the boards end the same`, () => {
    const first = new Store(), places = [..."abcde"].map((i, n): [string, number] => [i, 72 + 72 * n]);
    if (c.loose) places.push(["loose", c.loose]);
    const id = first.createBoard("B", { cards: places.map(([i, y]) => ({ id: i, x: 24, y, w: 240, text: i, color: 1 })), lanes: [{ id: "l", x: 0, y: 0, w: 288, h: c.from ?? 720, title: "L" }] });
    settle(first);
    const all: { [who: string]: ReturnType<typeof device> } = {}, names = new Map<string, string>();
    for (const who of "ABC") {
      const store = who === "A" ? first : new Store(structuredClone(first.state));
      all[who] = device(store, id, () => Object.values(all).filter((o) => o.store !== store));
    }
    const name = (i: string) => [...names].find(([, x]) => x === i)?.[0] ?? i, column = (b: Board) => [...b.cards].sort((p, q) => p.y - q.y).map((x) => [name(x.id), x.y, x.text]);
    const clear = (b: Board, what: string) => {
      const rs = [...b.cards].sort((p, q) => p.y - q.y);
      for (const [n, r] of rs.slice(1).entries()) assert.ok(r.y >= rs[n]!.y + fakeHeight(rs[n]!.text), `${what}: ${name(r.id)} on ${name(rs[n]!.id)}, ${JSON.stringify(column(b))}`);
    };
    let version = 1, cardsOf: Set<string>[] = [];
    const drawn = (o: ReturnType<typeof device>) => [...o.app.view.shown().cards].filter((x) => cardsOf.every((s) => s.has(x.id))).sort((p, q) => p.y - q.y).map((x) => name(x.id)).join(" ");
    const writers = Object.entries(all).filter(([n]) => c.steps.some((s) => s[0] === n)).map(([, o]) => o);
    for (const step of c.steps) {
      const d = all[step[0]!]!, before = writers.map((o) => column(o.app.view.shown()));
      // `then`: at once
      for (const one of step.slice(2).split(" then ")) {
        const [, what, on = "", rest = ""] = /^(\w+) ?(\w*) ?(.*)$/.exec(one)!, card = names.get(on) ?? on, [, y, text] = /^(\d*) ?(.*)$/.exec(rest)!;
        if (what === "new") {
          d.app.newCard({ x: 24, y: Number(y) }, "corner");
          names.set(on, d.editing()!);
          d.type(text!);
        } else if (what === "write") {
          if (!d.editing()) d.app.beginEdit(card);
          d.type(rest);
        } else if (what === "done") d.app.endEditing();
        else if (what === "undo") d.app.undo();
        else if (what === "press") d.mouse.down(grip(d, card), 0);
        else if (what === "drag") d.mouse.move(grip(d, card, Number(rest)));
        else if (what === "release") d.mouse.up(d.mouse.pointer!);
        else if (what === "cancel") d.mouse.cancel();
        else d.model.perform(what!, (b) => {
          if (what === "delete") R.remove(b, new Set([card]));
          else R.card(b, card)!.y = Number(rest);
          d.app.stack(b);
        });
      }
      for (const o of Object.values(all)) for (const x of o.inHand()) o.holds.add(x);
      for (const o of Object.values(all)) o.live();
      for (const o of Object.values(all)) {
        o.binding.flush();
        if (o.model.inGesture) continue;
        const sent = o.store.pending().map((p) => ({ id: p.id, version: ++version, record: p.record }));
        if (!sent.length) continue;
        for (const p of sent) o.store.accepted(p.id, p.version, p.record);
        for (const x of Object.values(all)) if (x !== o) x.store.merge(sent), x.binding.pull();
      }
      const stays = () => c.clear && step.endsWith(" done") && assert.deepEqual(writers.map((o) => column(o.app.view.shown())), before, `nothing jumps at "${step}"`);
      stays();
      // let go after the push, as in the app
      for (const o of Object.values(all)) o.pulled();
      for (const o of Object.values(all)) [...o.holds].filter((x) => !o.inHand().includes(x)).forEach((x) => o.holds.delete(x));
      for (const o of Object.values(all)) o.binding.held();
      // but under a drag, which floats over them
      for (const [n, o] of Object.entries(all)) o.app.state.held.size || clear(o.model.board, `${n} after "${step}"`);
      if (c.clear) for (const [n, o] of Object.entries(all)) clear(o.app.view.shown(), `${n} draws after "${step}"`);
      stays();
      // at each rest all draw one order (#694)
      if (c.apart || Object.values(all).some((o) => o.app.state.held.size) || Object.values(all).filter((o) => o.model.inGesture).length > 1) continue;
      // of the cards all have: one made and done at once in a step is not sent before its end
      cardsOf = Object.values(all).map((o) => new Set(o.app.view.shown().cards.map((x) => x.id)));
      for (const [n, o] of Object.entries(all)) assert.equal(drawn(o), drawn(all.A!), `${n} draws as A after "${step}"`);
    }
    for (const [n, o] of Object.entries(all)) {
      assert.deepEqual(column(o.model.board).map(([i, , t]) => `${i} ${t}`), c.want.map(lines), n);
      assert.deepEqual([column(o.model.board), o.model.board.lanes[0]!.h], [column(all.A!.model.board), c.to ?? c.from ?? 720], `${n} as A`);
      const stored = o.store.board(id);
      assert.equal(stored.lanes[0]!.h, o.model.board.lanes[0]!.h, `${n}'s lane stored`);
      o.binding.restack(stored);
      assert.deepEqual(column(stored), column(o.model.board), `${n}'s stored`);
      clear(o.app.view.shown(), n);
    }
    // and all draw them so, nothing held
    cardsOf = [];
    for (const [n, o] of Object.entries(all)) assert.equal(drawn(o), drawn(all.A!), `${n} draws as A at the end`);
  });
}
