// Two people change one board, one or both cut off, and meet again: the cases of
// BreezyKit/Tests/Fixtures/offline-move.json, which BreezyKit's OfflineMoveTests play too. Whoever syncs first, both end
// the same, and a card taken to another column stays there though its old lane closed up around it meanwhile.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Binding } from "../binding.ts";
import { Model } from "../model.ts";
import * as R from "../rules.ts";
import { Store } from "../sync/store.ts";
import type { Item } from "../sync/store.ts";
import type { Board } from "../types.ts";
import { fixture } from "./helpers/fixture.ts";
import { settle } from "./helpers/store.ts";

/** Lane a has cards x, y and z, lane b has p, lane c none; `want`: where every card rests on both. */
interface OfflineMove {
  name: string;
  offline: string[];
  online: string[];
  /** Once both have it all, by whom. */
  then?: string[];
  want: { [id: string]: [number, number] };
}

const height = () => 48;
const places = (b: Board) => Object.fromEntries(b.cards.map((c): [string, number[]] => [c.id, [c.x, c.y]]).sort());

function device(store: Store, id: string) {
  const model = new Model(store.board(id)), binding = new Binding(store, model, id, (b) => R.gravity(b, height));
  const play = (step: string) => {
    const [what, on, ...at] = step.split(" ") as [string, string], [x, y] = at.map(Number) as [number, number];
    if (what === "undo") model.undo();
    else model.perform(what, (b) => {
      if (what === "delete") R.remove(b, new Set([on]));
      else if (what === "move") Object.assign(R.card(b, on)!, { x, y });
      else {
        const l = R.lane(b, on)!, [dx, dy] = [x - l.x, y - l.y];
        for (const c of R.cardsInLane(b, on, height)) [c.x, c.y] = [c.x + dx, c.y + dy];
        [l.x, l.y] = [x, y];
      }
      R.gravity(b, height);
    });
    binding.flush();
  };
  return { store, model, binding, play };
}

for (const c of fixture("offline-move.json") as OfflineMove[]) for (const first of ["online", "offline"] as const) {
  test(`${c.name}; the one ${first} syncs first`, () => {
    const store = new Store(), card = (id: string, x: number, y: number) => ({ id, x, y, w: 240, text: id, color: 1 });
    const id = store.createBoard("B", {
      cards: [card("x", 24, 72), card("y", 24, 144), card("z", 24, 216), card("p", 336, 72)],
      lanes: ["a", "b", "c"].map((l, i) => ({ id: l, x: 312 * i, y: 0, w: 288, h: 720, title: l })),
    });
    settle(store);
    const all = { online: device(store, id), offline: device(new Store(structuredClone(store.state)), id) };
    const server = new Map<string, Item>();
    let version = 1;
    /** Pulls, then pushes, as a cycle does; → how much it pushed. */
    const sync = (d: ReturnType<typeof device>) => {
      d.store.merge([...server.values()]);
      d.binding.pull();
      const sent = d.store.pending().map((p) => ({ id: p.id, version: ++version, record: p.record }));
      for (const p of sent) d.store.accepted(p.id, p.version, p.record), server.set(p.id, p);
      return sent.length;
    };
    const meet = () => {
      const second = first === "online" ? "offline" : "online";
      for (const who of [first, second, first] as const) sync(all[who]);
      assert.deepEqual([sync(all[second]), sync(all[first])], [0, 0], "nothing goes back and forth");
    };
    for (const who of ["offline", "online"] as const) for (const step of c[who]) all[who].play(step);
    meet();
    for (const step of c.then ?? []) {
      const [who, ...rest] = step.split(" ");
      all[who as "online"].play(rest.join(" "));
      meet();
    }
    for (const [who, d] of Object.entries(all)) assert.deepEqual(places(d.model.board), places({ cards: Object.entries(c.want).map(([i, [x, y]]) => card(i, x, y)), lanes: [] }), who);
    assert.deepEqual(all.online.model.board.lanes, all.offline.model.board.lanes);
    assert.deepEqual(all.online.store.current(), all.offline.store.current());
  });
}
