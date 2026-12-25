import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, withFreshIDs } from "../sync/store.ts";
import { changes, deletedRecord, spaceRecord } from "../sync/records.ts";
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

/** Every text a store shows, on any of its boards. */
const texts = (s: Store) => s.boards().flatMap((b) => s.board(b.id).cards.map((c) => c.text)).sort();
/** Another device deleted board `id` with its cards, as the server tells it. */
const deleteElsewhere = (s: Store, id: string, cards: string[]) => s.merge([id, ...cards].map((r) => ({ id: r, version: 2, record: deletedRecord(r === id ? "board" : "card") })));

for (const held of [true, false]) {
  test(`what was typed into a card ${held ? "held here" : "while cut off"} shows on a board of its own once another device deleted its board (#551)`, () => {
    const s = new Store();
    const id = s.createBoard("Plans", { cards: [card("c", "x"), card("d", "other")], lanes: [] });
    settle(s);
    s.keeps = (c) => held && c === "c";
    s.apply({ c: { fields: { text: "x mine" } } });
    const heard: string[][] = [];
    s.onChange = (boards) => heard.push([...boards]);
    deleteElsewhere(s, id, ["c", "d"]);
    // what the editor had not written yet, as the open board closes
    if (held) s.apply({ c: { fields: { text: "x mine on" } } });
    const kept = s.rescue(id);
    assert.deepEqual(texts(s), [held ? "x mine on" : "x mine"]);
    assert.deepEqual(s.boards(), [{ id: kept, title: "Kept from a deleted board" }]);
    assert.deepEqual(heard.at(-1), [kept]);
    assert.equal(s.rescue(id), null, "kept twice");
    assert.deepEqual(texts(s), [held ? "x mine on" : "x mine"]);
  });
}

test("a deleted board whose cards nobody typed into here leaves no board, nor do its cards while the server has yet to tell of their end", () => {
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [card("c", "x"), card("d", "other")], lanes: [] });
  settle(s);
  s.apply({ d: { fields: { pos: [48, 48] } } });
  s.merge([{ id, version: 2, record: deletedRecord("board") }]);
  assert.equal(s.rescue(id), null);
  deleteElsewhere(s, id, ["c", "d"]);
  assert.equal(s.rescue(id), null);
  assert.deepEqual(s.boards(), []);
  const mine = s.createBoard("Mine", { cards: [card("e", "typed")], lanes: [] });
  assert.equal(s.rescue(mine), null, "a board that is there");
  s.deleteBoard(mine);
  assert.equal(s.rescue(mine), null, "a board deleted here");
});

test("a card made and finished while cut off shows on a board of its own, though the server took it before telling that its board was deleted (#551)", () => {
  const s = new Store();
  const id = s.createBoard("Plans", { cards: [card("c", "x")], lanes: [] });
  settle(s);
  s.apply(changes({ cards: [], lanes: [] }, { cards: [card("n", "new offline")], lanes: [] }, id, {}));
  // one request: the push is taken, then the pull tells of the board
  settle(s, 3);
  deleteElsewhere(s, id, ["c"]);
  const kept = s.rescue(id);
  assert.deepEqual(texts(s), ["new offline"]);
  assert.deepEqual(s.boards().map((b) => b.id), [kept]);
});

test("a card finished here before its board was deleted by a device that knew nothing of it shows on a board of its own once a pull has reached the server's end, and none that was deleted with the board", () => {
  for (const known of [false, true]) {
    const s = new Store();
    const id = s.createBoard("Plans", { cards: [card("c", "x")], lanes: [] });
    settle(s);
    s.apply(changes({ cards: [], lanes: [] }, { cards: [card("n", "new")], lanes: [] }, id, {}));
    settle(s, 2);
    const heard: string[][] = [];
    s.onChange = (boards) => heard.push([...boards]);
    // a full page ends on the board's marker: its cards' own may follow
    s.merge([{ id, version: 3, record: deletedRecord("board") }]);
    s.advance(3);
    assert.equal(s.rescue(id), null, "before the end");
    s.merge([{ id: "c", version: 4, record: deletedRecord("card") }, ...(known ? [{ id: "n", version: 5, record: deletedRecord("card") }] : [])]);
    s.advance(5);
    heard.length = 0;
    s.caughtUp();
    assert.deepEqual(heard, known ? [] : [[id]]);
    const kept = s.rescue(id);
    assert.equal(kept !== null, !known);
    assert.deepEqual(texts(s), known ? [] : ["new"]);
    s.caughtUp();
    assert.equal(heard.length, known ? 0 : 2, "told once, and of the new board");
  }
});

test("a card only held open as another device deleted its board makes no board, unless typed into before the board closed", () => {
  for (const typed of [false, true]) {
    const s = new Store();
    const id = s.createBoard("Plans", { cards: [card("c", "x")], lanes: [] });
    settle(s);
    s.keeps = (c) => c === "c";
    deleteElsewhere(s, id, ["c"]);
    if (typed) s.apply({ c: { fields: { text: "x mine" } } });
    assert.equal(s.rescue(id) !== null, typed);
    assert.deepEqual(texts(s), typed ? ["x mine"] : []);
  }
});
