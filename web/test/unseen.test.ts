// What the other person added or changed and this device has not seen: the cases of BreezyKit/Tests/Fixtures/unseen.json, which
// BreezyKit's UnseenTests play too. A step does one thing, then says what is kept (`unseen`), what shows as new
// (`new`), which cards do on a board (`cards`), what is kept of
// the sides the other changed (`changed`), which show so (`sides`), who wrote a card's front and back (`writers`) and what
// waits to be pushed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Store } from "../sync/store.ts";
import type { Look, StoreState } from "../sync/store.ts";
import type { SyncRecord } from "../sync/records.ts";
import { PAGE_SIZE } from "../sync/engine.ts";
import { newID } from "../rules.ts";
import type { Card } from "../types.ts";
import { device, FakeServer, SERVER } from "./helpers/fake-server.ts";

interface Step {
  join?: true;
  begin?: true;
  /** Records from the server, each newer than any before. */
  pull?: { [id: string]: SyncRecord };
  caughtUp?: true;
  /** Records made or brought back here. */
  make?: { [id: string]: SyncRecord };
  /** Fields changed here, or records made or brought back. */
  edit?: { [id: string]: SyncRecord };
  /** What is deleted here, by kind. */
  delete?: { [id: string]: "card" | "board" };
  seen?: string[];
  looked?: Look[];
  /** The server's epoch is this one from now on. */
  epoch?: string;
  resynced?: true;
  /** What waits is sent, */
  push?: true;
  /** and the server took it. */
  taken?: true;
  /** The cards being typed in and held here, from now on. */
  typing?: string[];
  /** The app is started again on what was saved. */
  reload?: true;
  unseen?: string[];
  new?: string[];
  cards?: { [board: string]: string[] };
  changed?: StoreState["changed"];
  sides?: { [card: string]: string[] };
  writers?: { [id: string]: [string | null, string | null] };
  pending?: string[];
}

const cases = JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/unseen.json", import.meta.url), "utf8")) as { name: string; me: string; state?: StoreState; steps: Step[] }[];

for (const c of cases) test(c.name, () => {
  const open = (state?: StoreState) => Object.assign(new Store(state), { maker: () => c.me });
  let s = open(c.state), version = 10, sent: { id: string; record: SyncRecord }[] = [];
  for (const [i, step] of c.steps.entries()) {
    const at = `step ${i + 1}`;
    if (step.join) s.join({ server: SERVER, space: newID(), secret: newID() });
    if (step.begin) s.startSyncing(SERVER);
    if (step.join || step.begin) s.noteEpoch("e1");
    if (step.typing) s.keeps = (id) => step.typing!.includes(id);
    if (step.pull) s.merge(Object.entries(step.pull).map(([id, record]) => ({ id, version: ++version, record })));
    if (step.caughtUp) s.caughtUp();
    const edit = step.edit ?? step.make;
    if (edit) s.apply(Object.fromEntries(Object.entries(edit).map(([id, fields]) => [id, { fields }])));
    if (step.delete) s.apply(Object.fromEntries(Object.entries(step.delete).map(([id, deleted]) => [id, { deleted }])));
    if (step.push) {
      sent = s.pending();
      s.sending(new Map(sent.map(({ id, record }) => [id, record])));
    }
    if (step.taken) for (const { id, record } of sent) s.accepted(id, ++version, record);
    if (step.seen) s.seen(step.seen);
    if (step.looked) s.looked(step.looked);
    if (step.epoch) s.noteEpoch(step.epoch);
    if (step.resynced) s.resynced();
    if (step.reload) s = open(JSON.parse(JSON.stringify(s.state)));
    if (step.unseen) assert.deepEqual(Object.keys(s.state.unseen).sort(), step.unseen, at);
    if (step.new) assert.deepEqual(Object.keys(s.state.records).filter((id) => s.isNew(id)).sort(), step.new, at);
    for (const [b, ids] of Object.entries(step.cards ?? {})) assert.deepEqual(s.newCards(b).sort(), ids, `${at}, on ${b}`);
    if (step.changed) assert.deepEqual(s.state.changed, step.changed, at);
    for (const [id, sides] of Object.entries(step.sides ?? {})) assert.deepEqual(s.changedSides(id), sides, `${at}, ${id}`);
    for (const [id, by] of Object.entries(step.writers ?? {})) {
      const { textBy = null, notesBy = null } = s.state.records[id]!.current;
      assert.deepEqual([textBy, notesBy], by, `${at}, ${id}`);
    }
    if (step.pending) assert.deepEqual(s.pending().map((p) => p.id), step.pending, at);
  }
});

const card = (id: string): Card => ({ id, x: 0, y: 0, w: 240, text: "t", color: 1 });

test("a space joined whose boards take two pages has nothing new, then what the other adds; nothing of it is pushed", async () => {
  const server = new FakeServer(), [ben, ada] = [device(server), device(server)];
  ben.store.maker = () => "Ben";
  ada.store.maker = () => "Ada";
  const invite = ben.store.startSyncing(SERVER)!;
  const id = ben.store.createBoard("Trip", { cards: Array.from({ length: PAGE_SIZE + 20 }, () => card(newID())), lanes: [] });
  await ben.engine.sync();
  ada.store.join(invite);
  await ada.engine.sync();
  assert.equal(ada.transport.log.filter((l) => l === "pull").length, 2);
  assert.deepEqual([ada.store.board(id).cards.length, ada.store.state.unseen], [PAGE_SIZE + 20, {}]);
  const c = newID();
  ben.edit(id, (b) => void b.cards.push(card(c)));
  await ben.engine.sync();
  await ada.engine.sync();
  assert.deepEqual(ada.store.newCards(id), [c]);
  let saves = 0;
  ada.store.onDirty = () => saves++;
  ada.store.seen([c]);
  ada.store.seen([c]);
  assert.deepEqual([ada.store.newCards(id), saves, ada.store.pending()], [[], 1, []]);
});

test("a side the other changed is saved once as it is looked at, and nothing of it is pushed", async () => {
  const server = new FakeServer(), [ben, ada] = [device(server), device(server)], c = newID();
  ben.store.maker = () => "Ben";
  ada.store.maker = () => "Ada";
  const invite = ben.store.startSyncing(SERVER)!, id = ben.store.createBoard("Trip", { cards: [card(c)], lanes: [] });
  await ben.engine.sync();
  ada.store.join(invite);
  await ada.engine.sync();
  ben.edit(id, (b) => void (b.cards[0]!.notes = "theirs"));
  await ben.engine.sync();
  await ada.engine.sync();
  assert.deepEqual([ada.store.changedSides(c), ben.store.state.changed], [["notes"], {}]);
  let saves = 0;
  ada.store.onDirty = () => saves++;
  const look: Look = { id: c, side: "notes", text: "theirs" };
  ada.store.looked([look]);
  ada.store.looked([look]);
  assert.deepEqual([ada.store.changedSides(c), saves, ada.store.pending()], [[], 1, []]);
});
