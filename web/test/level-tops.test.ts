// Two devices whose fonts wrap some texts differently show one order where cards' stored tops are level: the cases of
// BreezyKit/Tests/Fixtures/level-tops.json, which BreezyKit's LevelTopsTests play too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Binding } from "../binding.ts";
import { Model } from "../model.ts";
import * as R from "../rules.ts";
import { Store } from "../sync/store.ts";
import { fixture } from "./helpers/fixture.ts";
import { settle } from "./helpers/store.ts";

/** `heights`: of a card on the Mac and on the phone, where not 48. A step puts a card at the lane's end, a new one or the
 * `loose` one, and goes to the other; with "&", two at once. */
interface LevelTops {
  name: string;
  heights: { [id: string]: [number, number] };
  loose?: string;
  steps: string[];
  want: string;
}

for (const c of fixture("level-tops.json") as LevelTops[]) {
  test(`${c.name}: one order on both`, () => {
    const card = (id: string, x: number, y: number) => ({ id, x, y, w: 240, text: id, color: 1 });
    const first = new Store();
    const id = first.createBoard("B", { cards: c.loose ? [card(c.loose, 600, 72)] : [], lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 240, title: "L" }] });
    settle(first);
    const device = (store: Store, n: 0 | 1) => {
      const model = new Model(store.board(id));
      return { store, model, binding: new Binding(store, model, id, (b) => R.gravity(b, (i) => c.heights[i]?.[n] ?? 48)) };
    };
    const all = { mac: device(first, 0), phone: device(new Store(structuredClone(first.state)), 1) };
    let version = 1;
    for (const step of c.steps) {
      for (const one of step.split(" & ")) {
        const [who, on] = one.split(" ") as ["mac" | "phone", string], { model, binding } = all[who];
        model.perform("put", (b) => {
          const l = b.lanes[0]!, at = card(on, 24, l.y + l.h - 24), was = R.card(b, on);
          if (was) Object.assign(was, at);
          else b.cards.push(at);
        });
        binding.flush();
      }
      const sent = Object.values(all).map((d) => d.store.pending().map((p) => ({ id: p.id, version: ++version, record: p.record })));
      for (const [i, d] of Object.values(all).entries()) {
        for (const p of sent[i]!) d.store.accepted(p.id, p.version, p.record);
        d.store.merge(sent[1 - i]!);
        d.binding.pull();
      }
    }
    for (const [who, d] of Object.entries(all)) assert.equal([...d.model.board.cards].sort((p, q) => p.y - q.y).map((x) => x.id).join(" "), c.want, who);
  });
}
