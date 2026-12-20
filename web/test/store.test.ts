import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, withFreshIDs } from "../sync/store.ts";
import { deletedRecord, spaceRecord } from "../sync/records.ts";
import { newID } from "../rules.ts";
import { settle } from "./helpers/store.ts";
import type { Card } from "../types.ts";
import type { StoreState } from "../sync/store.ts";

const card = (id: string, text = "t"): Card => ({ id, x: 0, y: 0, w: 240, text, color: 1 });

test("a new board waits to be pushed", () => {
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [card("c")], lanes: [] });
  assert.deepEqual(s.boards(), [{ id, title: "Plans" }]);
  assert.deepEqual(s.board(id), { cards: [card("c")], lanes: [] });
  assert.deepEqual(s.pending().map((p) => p.id).sort(), [id, "c"].sort());
});

test("accepted records stop waiting unless changed since", () => {
  const s = new Store();
  s.createBoard("Plans", { cards: [card("c")], lanes: [] });
  const sent = s.pending();
  s.apply({ c: { fields: { color: 2 } } });
  for (const p of sent) s.accepted(p.id, 1, p.record);
  assert.deepEqual(s.pending().map((p) => p.id), ["c"]);
});

test("edits and merges combine field by field", () => {
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [card("c", "x")], lanes: [] });
  settle(s);
  s.apply({ c: { fields: { color: 3 } } });
  const heard: [string[], boolean][] = [];
  s.onChange = (boards, remote) => heard.push([[...boards], remote]);
  s.merge([{ id: "c", version: 2, record: { ...s.state.records.c.base, text: "theirs" } }]);
  assert.equal(s.board(id).cards[0].color, 3);
  assert.equal(s.board(id).cards[0].text, "theirs");
  assert.deepEqual(heard, [[[id], true]]);
});

test("an older version is ignored", () => {
  const s = new Store();
  s.createBoard("Plans", { cards: [card("c", "now")], lanes: [] });
  settle(s, 5);
  s.merge([{ id: "c", version: 4, record: { ...s.state.records.c.current, text: "old" } }]);
  assert.equal(s.state.records.c.current.text, "now");
});

test("a text conflict adds a copy card", () => {
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [card("c", "x")], lanes: [] });
  settle(s);
  s.apply({ c: { fields: { text: "mine" } } });
  s.merge([{ id: "c", version: 2, record: { ...s.state.records.c.base, text: "theirs" } }]);
  assert.deepEqual(s.board(id).cards.map((c) => c.text).sort(), ["mine", "theirs"]);
});

test("a card whose push's answer was lost, then changed by another device, is merged against what was sent, not copied", () => {
  // row F4, headless WebKit and Chromium with sync.php hung 100–200 s (#506): the server took the new card as it came back
  // and another device rewrote its order before this one heard; the text typed since came back as a second card
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [], lanes: [] });
  settle(s);
  s.apply({ c: { fields: { format: 1, kind: "card", board: id, text: "card", color: 1, order: "l" } } });
  const sent = s.pending();
  s.sending(new Map(sent.map((p) => [p.id, p.record])));
  s.apply({ c: { fields: { text: "card typed on" } } });
  s.merge([{ id: "c", version: 3, record: { ...sent[0].record, order: "d" } }]);
  assert.deepEqual(s.board(id).cards.map((c) => c.text), ["card typed on"]);
});

test("edits to a deleted record are dropped", () => {
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [card("c")], lanes: [] });
  settle(s);
  s.merge([{ id: "c", version: 2, record: deletedRecord("card") }]);
  s.apply({ c: { fields: { color: 3 } } });
  assert.deepEqual(s.board(id).cards, []);
});

test("a new record on a deleted board is dropped", () => {
  const s = new Store();
  const id = s.createBoard("Plans");
  s.deleteBoard(id);
  let heard = 0;
  s.onChange = () => heard++;
  s.apply({ c: { fields: { kind: "card", board: id, text: "t" } } });
  assert.equal(s.state.records.c, undefined);
  assert.equal(heard, 0);
});

test("deleting a board deletes what is on it", () => {
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [card("c")], lanes: [] });
  s.deleteBoard(id);
  assert.deepEqual(s.boards(), []);
  assert.equal(s.title(id), null);
  assert.equal(s.state.records.c.current.deleted, true);
});

test("joining replaces the boards here", () => {
  const s = new Store();
  s.createBoard("Mine");
  s.join({ server: "https://example.com/sync.php", space: "QEFCQ0RFRkdISUpLTE1OTw", secret: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8" });
  assert.deepEqual(s.boards(), []);
  assert.ok(s.syncing);
});

test("starting to sync pushes everything", () => {
  const s = new Store();
  s.createBoard("Plans", { cards: [card("c")], lanes: [] });
  settle(s);
  const invite = s.startSyncing("https://example.com/sync.php");
  assert.deepEqual(s.invite, invite);
  assert.ok(s.pending().length === 2 && s.pending().every((p) => p.base === 0));
});

test("fresh ids keep the board otherwise", () => {
  const b = withFreshIDs({ cards: [card("c")], lanes: [{ id: "l", x: 0, y: 0, w: 480, h: 720, title: "L" }] });
  assert.equal(b.cards[0].id.length, 22);
  assert.deepEqual({ ...b.cards[0], id: "c" }, card("c"));
});

test("a new epoch is taken and a changed one resyncs", () => {
  const s = new Store();
  s.createBoard("Plans");
  settle(s, 4);
  s.advance(4);
  assert.equal(s.noteEpoch("e1"), false);
  assert.equal(s.state.epoch, "e1");
  assert.equal(s.state.cursor, 4);
  assert.equal(s.noteEpoch("e1"), false);
  s.noteUnreadable();
  assert.equal(s.noteEpoch(null), true);
  assert.equal(s.state.unreadable, 0);
  assert.deepEqual([s.state.resync, s.state.cursor, s.state.epoch], [true, 0, null]);
  assert.ok(Object.values(s.state.records).every((r) => r.version === 0));
  s.resynced();
  assert.equal(s.state.resync, false);
  assert.deepEqual(s.pending().map((p) => p.base), [0]);
  assert.equal(s.noteEpoch("e2"), false);
  s.startSyncing("https://example.com/sync.php");
  assert.equal(s.state.epoch, null);
});

test("a state saved before epochs takes one without resyncing", () => {
  const s = new Store({ server: null, space: null, secret: null, cursor: 3, records: {}, held: {}, unreadable: 0 } as StoreState);
  assert.equal(s.noteEpoch("e1"), false);
  assert.equal(s.state.cursor, 3);
});

test("a resync takes a stale record as base and merges a fresh one", () => {
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [card("c", "mine")], lanes: [] });
  settle(s, 4);
  s.noteEpoch("e1");
  s.noteEpoch("e2");
  const backup = { ...s.state.records.c.current, text: "backup" };
  s.merge([{ id: "c", version: 2, record: backup, stale: true }]);
  assert.deepEqual(s.state.records.c.base, backup);
  assert.deepEqual(s.pending().map((p) => [p.id, p.base, p.record.text]), [["c", 2, "mine"]]);
  const fresh = { ...s.state.records[id].current, title: "Ideas" };
  s.merge([{ id, version: 7, record: fresh }]);
  assert.equal(s.title(id), "Ideas");
  assert.deepEqual([s.state.records[id].base, s.state.records[id].version], [fresh, 7]);
});

test("a resync merges a backup newer than this device", () => {
  const s = new Store();
  s.createBoard("Plans", { cards: [card("c", "old")], lanes: [] });
  settle(s, 2);
  s.noteEpoch("e1");
  s.noteEpoch("e2");
  const backup = { ...s.state.records.c.current, text: "newer" };
  s.merge([{ id: "c", version: 5, record: backup, stale: true }]);
  assert.deepEqual([s.state.records.c.current, s.state.records.c.base], [backup, backup]);
  s.resynced();
  assert.ok(Object.values(s.state.records).every((r) => r.prior === undefined));
  assert.ok(!s.pending().some((p) => p.id === "c"));
});

const SECRET = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

test("a space is named by its record, else its invite", () => {
  const s = new Store();
  assert.equal(s.name, null);
  const space = newID();
  s.join({ server: "https://example.com/sync.php", space, secret: SECRET, name: "Ours" });
  assert.equal(s.name, "Ours");
  assert.deepEqual(s.pending(), []);
  s.rename("Home");
  assert.equal(s.name, "Home");
  assert.equal(s.invite!.name, "Home");
  assert.deepEqual(s.boards(), []);
  assert.deepEqual(s.pending().map((p) => [p.id, p.record]), [[space, spaceRecord("Home")]]);
});

test("a merged name is reported", () => {
  const s = new Store();
  s.startSyncing("https://example.com/sync.php");
  const space = s.state.space;
  let heard: string[] | null = null;
  s.onChange = (boards) => (heard = [...boards]);
  s.merge([{ id: space!, version: 1, record: spaceRecord("Work") }]);
  assert.equal(s.name, "Work");
  assert.deepEqual(heard, [space]);
});

test("a store not syncing has no name to change", () => {
  const s = new Store();
  s.rename("Home");
  assert.equal(s.name, null);
  assert.deepEqual(s.state.records, {});
});
