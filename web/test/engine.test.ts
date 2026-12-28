import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeServer, FakeTransport, SERVER, device, pair, mulberry, seededIDs } from "./helpers/fake-server.ts";
import { kept, statusLines, TransportError, validRelay, HttpTransport, SyncEngine } from "../sync/engine.ts";
import type { Page } from "../sync/engine.ts";
import { SpaceKeys } from "../sync/crypto.ts";
import type { StoreState } from "../sync/store.ts";
import { encode, decode } from "../sync/base64.ts";
import { inflateRawSync } from "node:zlib";
import { newID } from "../rules.ts";
import * as R from "../rules.ts";
import type { Board, Card } from "../types.ts";
import type { Edits, SyncRecord } from "../sync/records.ts";

type Sent = { headers: Record<string, string>; body: string | ArrayBuffer };

test("a joining device gets the boards", async () => {
  const { a, b, id } = await pair(newID);
  assert.deepEqual(b.store.boards().map((x) => x.title), ["Plans"]);
  assert.deepEqual(b.store.board(id), a.store.board(id));
  assert.equal(a.engine.status.state, "synced");
  assert.deepEqual(a.store.pending(), []);
});

test("edits to different fields of a card combine", async () => {
  const { a, b, id } = await pair(newID);
  a.edit(id, (x) => (x.cards[0].color = 3));
  b.edit(id, (x) => (x.cards[0].text = "y"));
  await a.engine.sync();
  await b.engine.sync();
  await a.engine.sync();
  for (const d of [a, b]) assert.deepEqual(d.store.board(id).cards.map((c) => [c.color, c.text]), [[3, "y"]]);
});

test("text edited on both sides ends as two cards", async () => {
  const { a, b, id } = await pair(newID);
  a.edit(id, (x) => (x.cards[0].text = "from a"));
  b.edit(id, (x) => (x.cards[0].text = "from b"));
  await a.engine.sync();
  await b.engine.sync();
  await a.engine.sync();
  for (const d of [a, b]) assert.deepEqual(d.store.board(id).cards.map((c) => c.text).sort(), ["from a", "from b"]);
});

/** `a` and `b` with card `c` changed by both, `b` also having changed what is around it, and synced. */
async function parted(at: [number, number], lanes: Board["lanes"], around: (b: Board) => void) {
  const p = await pair(newID), c = p.a.store.board(p.id).cards[0].id;
  p.a.edit(p.id, (x) => (Object.assign(x.cards[0], { x: at[0], y: at[1] }), x.lanes.push(...lanes)));
  await p.a.engine.sync();
  await p.b.engine.sync();
  p.a.edit(p.id, (x) => (x.cards[0].text = "mine"));
  p.b.edit(p.id, (x) => (around(x), (x.cards.find((k) => k.id === c)!.text = "theirs")));
  await p.b.engine.sync();
  return { ...p, c };
}
const other = (x: number, y: number) => ({ id: newID(), x, y, w: 240, text: "new", color: 1 });
/** The other adds a card above one near the end of its lane. */
const added = () => parted([24, 168], [{ id: newID(), x: 0, y: 0, w: 288, h: 240, title: "" }], (b) => {
  Object.assign(b.cards[0], { y: 240 });
  Object.assign(b.lanes[0], { h: 312 });
  b.cards.push(other(24, 72));
});

test("the copy of a refused card is placed among all that came with it", async () => {
  for (const [p, want] of [
    [await added(), [24, 264]],
    [await parted([0, 0], [], (b) => b.cards.push(other(264, 0))), [264, -72]],
  ] as const) {
    await p.a.engine.sync();
    const copy = p.a.store.board(p.id).cards.find((c) => c.text === "mine")!;
    assert.deepEqual([copy.x, copy.y], want);
    assert.deepEqual(p.a.store.pending(), []);
  }
});

test("a device ended at any point of a push refused keeps both texts, once each", async () => {
  const { server, a, id } = await added(), ends: StoreState[] = [], before = server.snapshot();
  const end = () => void ends.push(structuredClone(a.store.state));
  a.engine.flushLocal = a.engine.persist = end as () => any;
  await a.engine.sync();
  assert.ok(ends.length > 4);
  const { epoch } = server;
  for (const state of ends.filter((s) => s.cursor <= before.version)) {
    // as if nothing sent after that had come
    Object.assign(server, { records: new Map(before.records), written: new Map(before.written), version: before.version, epoch });
    const again = device(server);
    again.store.state = state;
    await again.engine.sync();
    assert.deepEqual(again.store.board(id).cards.map((c) => c.text).sort(), ["mine", "new", "theirs"]);
    assert.deepEqual(again.store.pending(), []);
  }
});

test("a refused card beyond the page that came with the refusal is merged once", async () => {
  const p = await parted([0, 0], [], () => {}), fill = () => p.b.store.createBoard("Big", { cards: Array.from({ length: 600 }, (_, i) => other(0, i * 24)), lanes: [] });
  fill();
  await p.b.engine.sync();
  p.b.edit(p.id, (x) => (x.cards[0].text = "theirs still"));
  await p.b.engine.sync();
  await p.a.engine.sync();
  assert.deepEqual(p.a.store.board(p.id).cards.map((c) => c.text).sort(), ["mine", "theirs still"]);
  assert.equal(p.a.store.state.cursor, p.server.version);
});

test("a card refused three times is merged before the engine backs off", async () => {
  const { a, b, id } = await pair(newID);
  let n = 0;
  a.transport.beforePush = async () => {
    b.edit(id, (x) => (x.cards[0].x = 24 * ++n));
    await b.engine.sync();
  };
  a.edit(id, (x) => (x.cards[0].color = 3));
  await a.engine.sync();
  assert.equal(a.engine.status.state, "unreachable");
  assert.deepEqual(a.store.board(id).cards.map((c) => [c.x, c.color]), [[72, 3]]);
  assert.equal(a.store.pending().length, 1);
});

test("offline changes wait and are counted", async () => {
  const { a, id } = await pair(newID);
  a.transport.online = false;
  a.edit(id, (x) => R.addCard(x, 0, 0));
  await a.engine.sync();
  assert.deepEqual(statusLines(a.engine.status), ["Offline — 1 change waiting"]);
  a.transport.online = true;
  const calls = a.transport.calls;
  await a.engine.sync();
  assert.equal(a.transport.calls, calls);
  a.engine.reset();
  await a.engine.sync();
  assert.deepEqual(statusLines(a.engine.status), ["Synced just now"]);
  assert.deepEqual(a.store.pending(), []);
});

test("what waits while the server is out of reach is counted, at each change", async () => {
  const { a, id } = await pair(newID);
  a.transport.failure = "unreachable";
  a.engine.reset();
  await a.engine.sync();
  assert.deepEqual(statusLines(a.engine.status), ["Can’t reach server"]);
  assert.equal(kept(a.engine.status.state), "Kept here, sent when the server is back");
  const told: string[] = [];
  a.engine.onStatus = (s) => told.push(statusLines(s)[0]);
  // no try in between, as while it backs off
  a.edit(id, (x) => R.addCard(x, 0, 0));
  a.engine.changed();
  a.edit(id, (x) => R.addCard(x, 0, 96));
  a.engine.changed();
  a.engine.changed();
  clearTimeout(a.engine.timer);
  assert.deepEqual(told, ["Can’t reach server — 1 change waiting", "Can’t reach server — 2 changes waiting"]);
  a.transport.failure = null;
  a.transport.online = false;
  a.engine.reset();
  await a.engine.sync();
  assert.deepEqual(statusLines(a.engine.status), ["Offline — 2 changes waiting"]);
  assert.equal(kept(a.engine.status.state), "Kept here, sent when you’re back online");
  a.transport.online = true;
  a.engine.reset();
  await a.engine.sync();
  assert.deepEqual(statusLines(a.engine.status), ["Synced just now"]);
  assert.equal(kept(a.engine.status.state), null);
});

test("a refused token stops syncing", async () => {
  const { a } = await pair(newID);
  a.transport.failure = "unauthorized";
  await a.engine.sync();
  assert.deepEqual(statusLines(a.engine.status), ["Not in this space any more"]);
  const calls = a.transport.calls;
  await a.engine.sync();
  assert.equal(a.transport.calls, calls);
});

test("an unreadable record is skipped and counted", async () => {
  const { server, a } = await pair(newID);
  server.put(newID(), "AAAA");
  await a.engine.sync();
  assert.equal(a.store.state.unreadable, 1);
  assert.equal(a.store.state.cursor, server.version);
  assert.ok(statusLines(a.engine.status).includes("1 unreadable change"));
});

test("a record from a newer Breezy waits", async () => {
  const { server, a } = await pair(newID);
  const keys = await SpaceKeys.create(decode(a.store.state.space)!, decode(a.store.state.secret)!);
  const id = newID();
  const plain = new TextEncoder().encode(JSON.stringify({ format: 2, kind: "board", title: "Later" }));
  server.put(id, encode(await keys.seal(plain, decode(id)!)));
  await a.engine.sync();
  assert.ok(a.store.state.held[id]);
  assert.ok(!a.store.boards().some((x) => x.title === "Later"));
  assert.ok(statusLines(a.engine.status).includes("Update Breezy to see all changes"));
});

test("a card too long to sync stays here", async () => {
  const { a, id } = await pair(newID);
  const c = a.store.board(id).cards[0].id;
  a.edit(id, (x) => (x.cards[0].text = "x".repeat(70_000)));
  await a.engine.sync();
  assert.ok(statusLines(a.engine.status).includes("Card too long to sync"));
  assert.deepEqual(a.store.pending().map((p) => p.id), [c]);
});

test("pulls come in pages", async () => {
  const server = new FakeServer();
  const a = device(server);
  const invite = a.store.startSyncing(SERVER);
  const cards = Array.from({ length: 600 }, (_, i) => ({ id: newID(), x: 0, y: i * 24, w: 240, text: "t", color: 1 }));
  const id = a.store.createBoard("Big", { cards, lanes: [] });
  await a.engine.sync();
  const b = device(server, invite);
  await b.engine.sync();
  assert.equal(b.store.board(id).cards.length, 600);
});

test("four devices end the same", async () => {
  const server = new FakeServer();
  const first = device(server);
  const invite = first.store.startSyncing(SERVER);
  const id = first.store.createBoard("Plans");
  await first.engine.sync();
  const devices = [first, device(server, invite), device(server, invite), device(server, invite)];
  const rnd = mulberry(42);
  const int = (n: number) => Math.floor(rnd() * n);
  for (let step = 0; step < 300; step++) {
    const d = devices[int(4)];
    const roll = int(10);
    if (roll === 0) d.transport.online = !d.transport.online;
    else if (roll <= 3) {
      d.engine.reset();
      await d.engine.sync();
    } else {
      const pick = int(6), n = int(1000);
      d.edit(id, (b) => {
        const i = b.cards.length ? n % b.cards.length : -1;
        if (pick === 0) R.addCard(b, (n % 20) * 24, 0);
        else if (i < 0) return;
        else if (pick === 1) b.cards[i].text = `t${n}`;
        else if (pick === 2) b.cards[i].color = (n % 5) + 1;
        else if (pick === 3) Object.assign(b.cards[i], { x: b.cards[i].x + 24, y: b.cards[i].y + 24 });
        else if (pick === 4) b.cards.splice(i, 1);
        else b.cards.push(...b.cards.splice(i, 1));
      });
    }
  }
  for (const d of devices) {
    d.transport.online = true;
    d.engine.reset();
  }
  for (let round = 0; round < 3; round++) for (const d of devices) await d.engine.sync();
  const expected = devices[0].store.board(id);
  for (const d of devices) {
    assert.deepEqual(d.store.pending(), []);
    assert.deepEqual(d.store.board(id), expected);
  }
});

test("a refusal we cannot read leaves the edit waiting", async () => {
  const { server, a, id } = await pair(newID);
  const c = a.store.board(id).cards[0].id;
  a.edit(id, (x) => (x.cards[0].text = "mine"));
  const keys = await SpaceKeys.create(decode(a.store.state.space)!, decode(a.store.state.secret)!);
  const plain = new TextEncoder().encode(JSON.stringify({ format: 2, kind: "card" }));
  server.put(c, encode(await keys.seal(plain, decode(c)!)));
  await a.engine.sync();
  const unreadable = a.store.state.unreadable;
  await a.engine.sync();
  assert.equal(a.engine.status.state, "synced");
  assert.ok(statusLines(a.engine.status).includes("Update Breezy to see all changes"));
  assert.deepEqual(a.store.pending().map((p) => p.id), [c]);
  assert.equal(a.store.state.unreadable, unreadable);
});

test("a space joined mid-cycle gets nothing from the old one", async () => {
  const other = new FakeServer();
  const o = device(other);
  const invite = o.store.startSyncing(SERVER);
  o.store.createBoard("New space board");
  await o.engine.sync();
  const server = new FakeServer();
  const a = device(server);
  const old = a.store.startSyncing(SERVER);
  a.store.createBoard("Old space board");
  await a.engine.sync();
  const joiner = device(server, old);
  let calls = 0;
  joiner.engine.flushLocal = () => {
    if (++calls === 2) joiner.store.join(invite!);
  };
  await joiner.engine.sync();
  assert.equal(joiner.store.state.cursor, 0);
  assert.deepEqual(joiner.store.boards(), []);
});

/**
 * Two synced devices, a backup, edits on both, the backup restored, more edits on both, then syncs in `order`
 * ("ab" or "ba"). When `behind`, a edits the card before the backup and b sees nothing after pairing until the restore.
 */
async function restored(order: string, { behind = false, ids = newID }: { behind?: boolean; ids?: () => string } = {}) {
  const { server, a, b, id } = await pair(ids);
  const c = a.store.board(id).cards[0].id;
  if (behind) {
    a.edit(id, (x) => (R.card(x, c)!.text = "seen by backup"));
    await a.engine.sync();
  }
  const backup = server.snapshot();
  const added = [ids(), ids()];
  const add = (n: number, y: number) => (x: Board) => x.cards.push({ id: added[n], x: 0, y, w: 240, text: "", color: 1 });
  a.edit(id, (x) => (x.cards[0].color = 3));
  b.edit(id, add(0, 100));
  for (const d of behind ? [a] : [a, b, a]) await d.engine.sync();
  server.restore(backup);
  a.edit(id, (x) => (R.card(x, c)!.text = "after"));
  b.edit(id, add(1, 200));
  for (let round = 0; round < 3; round++) for (const d of order === "ab" ? [a, b] : [b, a]) await d.engine.sync();
  return { a, b, id, c, added };
}

for (const order of ["ab", "ba"]) {
  test(`devices recover from a restored server (${order})`, async () => {
    const { a, b, id, c, added } = await restored(order);
    const expected = a.store.board(id);
    assert.deepEqual(b.store.board(id), expected);
    assert.equal(expected.cards.length, 3);
    assert.equal(R.card(expected, c)!.color, 3);
    assert.equal(R.card(expected, c)!.text, "after");
    for (const card of added) assert.ok(R.card(expected, card));
    for (const d of [a, b]) {
      assert.deepEqual(d.store.pending(), []);
      assert.equal(d.engine.status.state, "synced");
      assert.equal(d.store.state.resync, false);
    }
  });
}

test("a late resync keeps what others did since", async () => {
  const { server, a, b, id } = await pair(newID);
  const c = a.store.board(id).cards[0].id;
  let d: string | undefined;
  a.edit(id, (x) => (d = R.addCard(x, 0, 100)));
  for (const x of [a, b]) await x.engine.sync();
  const backup = server.snapshot();
  a.edit(id, (x) => (R.card(x, c)!.color = 3));
  for (const x of [a, b]) await x.engine.sync();
  server.restore(backup);
  for (let i = 0; i < 5; i++) await a.engine.sync();
  a.edit(id, (x) => {
    R.card(x, c)!.text = "after";
    x.cards = x.cards.filter((k) => k.id !== d);
  });
  await a.engine.sync();
  for (let round = 0; round < 2; round++) for (const x of [b, a]) await x.engine.sync();
  for (const x of [a, b]) {
    assert.deepEqual(x.store.board(id).cards.map((k) => [k.text, k.color]), [["after", 3]]);
    assert.deepEqual(x.store.pending(), []);
    assert.equal(x.engine.status.state, "synced");
  }
});

test("a device behind the backup keeps what it has", async () => {
  const { server, a, b, id } = await pair(newID);
  const c = a.store.board(id).cards[0].id;
  let d: string | undefined;
  a.edit(id, (x) => (d = R.addCard(x, 0, 100)));
  for (const x of [a, b]) await x.engine.sync();
  a.edit(id, (x) => {
    R.card(x, c)!.text = "seen by backup";
    x.cards = x.cards.filter((k) => k.id !== d);
  });
  await a.engine.sync();
  server.restore(server.snapshot());
  await a.engine.sync();
  for (let round = 0; round < 2; round++) for (const x of [b, a]) await x.engine.sync();
  for (const x of [a, b]) {
    assert.deepEqual(x.store.board(id).cards.map((k) => k.text), ["seen by backup"]);
    assert.deepEqual(x.store.pending(), []);
    assert.equal(x.engine.status.state, "synced");
  }
});

test("overlapping resyncs make no copies", async () => {
  const { server, a, b, id } = await pair(newID);
  const backup = server.snapshot();
  a.edit(id, (x) => (x.cards[0].text = "only a"));
  await a.engine.sync();
  server.restore(backup);
  let once = true;
  a.transport.beforePush = async () => {
    if (!once) return;
    once = false;
    await b.engine.sync();
  };
  await a.engine.sync();
  for (let round = 0; round < 2; round++) for (const x of [b, a]) await x.engine.sync();
  for (const x of [a, b]) {
    assert.deepEqual(x.store.board(id).cards.map((k) => k.text), ["only a"]);
    assert.deepEqual(x.store.pending(), []);
    assert.equal(x.engine.status.state, "synced");
  }
});

test("devices refill a lost space", async () => {
  const { server, a, b, id } = await pair(newID);
  server.wipe();
  b.edit(id, (x) => R.addCard(x, 0, 100));
  await b.engine.sync();
  assert.equal(server.records.size, 3);
  assert.equal(server.epoch, b.store.state.epoch);
  a.edit(id, (x) => R.addCard(x, 0, 200));
  for (let round = 0; round < 2; round++) for (const d of [a, b]) await d.engine.sync();
  assert.equal(a.store.board(id).cards.length, 3);
  assert.deepEqual(b.store.board(id), a.store.board(id));
  for (const d of [a, b]) {
    assert.deepEqual(d.store.pending(), []);
    assert.equal(d.engine.status.state, "synced");
  }
});

test("restores end the same whatever the ids", async () => {
  for (let run = 0; run < 200; run++) {
    const { a, b, id, c, added } = await restored(run % 2 ? "ba" : "ab", { behind: run % 4 >= 2, ids: seededIDs(run) });
    const expected = a.store.board(id);
    assert.deepEqual(b.store.board(id), expected, `run ${run}`);
    assert.equal(R.card(expected, c)!.text, "after", `run ${run}`);
    for (const card of added) assert.ok(R.card(expected, card), `run ${run}`);
    for (const d of [a, b]) {
      assert.deepEqual(d.store.pending(), [], `run ${run}`);
      assert.equal(d.engine.status.state, "synced", `run ${run}`);
      assert.equal(d.store.state.resync, false, `run ${run}`);
    }
  }
});

test("a failure in the old space leaves the new one free to sync", async () => {
  const other = new FakeServer();
  const o = device(other);
  const invite = o.store.startSyncing(SERVER);
  const a = device(new FakeServer());
  a.store.startSyncing(SERVER);
  a.transport.pull = async () => {
    a.store.join(invite!);
    throw new TransportError("unreachable");
  };
  await a.engine.sync();
  assert.equal(a.engine.failures, 0);
  assert.equal(a.engine.retryAt, 0);
  assert.notEqual(a.engine.status.state, "unreachable");
  let pulled = false;
  a.transport.pull = async () => {
    pulled = true;
    return { records: [], cursor: 0 } as Partial<Page> as Page;
  };
  await a.engine.sync();
  assert.ok(pulled);
});

test("the engine learns the relay and reports pushes and pulls", async () => {
  const { server, a, b, id } = await pair(newID);
  const relays: (string | null)[] = [], pushed: number[] = [], pulled: number[] = [];
  a.engine.onRelay = (r) => relays.push(r);
  a.engine.onPushed = (p) => pushed.push(p.version);
  a.engine.onPulled = (c) => pulled.push(c);
  server.relay = "wss://relay.example/";
  a.edit(id, (x) => (x.cards[0].color = 2));
  await a.engine.sync();
  assert.equal(a.engine.relay, "wss://relay.example/");
  assert.deepEqual(relays, ["wss://relay.example/"]);
  assert.deepEqual(pushed, [server.version]);
  assert.deepEqual(pulled, [server.version]);
  assert.ok(a.engine.lastCycle > 0);
  server.relay = "http://not-a-relay";
  await b.engine.sync();
  assert.equal(b.engine.relay, null);
});

test("only WebSockets over TLS, or to this computer, are relays", async () => {
  for (const r of ["wss://relay.example/", "ws://127.0.0.1:58568/", "ws://localhost:58568/"]) assert.ok(validRelay(r), r);
  for (const r of ["ws://relay.example/", "https://relay.example/", "wss:", ""]) assert.ok(!validRelay(r), r);
  const { server, a, id } = await pair(newID);
  server.relay = "ws://relay.example/";
  a.edit(id, (x) => (x.cards[0].color = 2));
  await a.engine.sync();
  assert.equal(a.engine.relay, null);
});

test("an edit syncs in one request", async () => {
  const { a, b, id } = await pair(newID);
  a.edit(id, (x) => (x.cards[0].color = 3));
  a.transport.calls = 0;
  await a.engine.sync();
  assert.equal(a.transport.calls, 1);
  await b.engine.sync();
  assert.equal(b.store.board(id).cards[0].color, 3);
});

test("a card moved again after a push whose answer was lost stays where it was moved last", async () => {
  const { server, a, b, id } = await pair(newID);
  a.transport.push = async (writes, since, epoch) => {
    server.push(writes, since, epoch);
    throw new TransportError("unreachable");
  };
  a.edit(id, (x) => (x.cards[0].x = 100));
  await a.engine.sync();
  a.transport.push = FakeTransport.prototype.push;
  a.engine.reset();
  a.edit(id, (x) => (x.cards[0].x = 200));
  await a.engine.sync();
  await b.engine.sync();
  for (const d of [a, b]) assert.deepEqual(d.store.board(id).cards.map((c) => c.x), [200]);
});

test("a card written on 30 times, a try each, after a push whose answer was lost and with the server away since, comes back as one card", async () => {
  // #508: the push the server took was no longer among the 16 sent that were kept, so its refusal merged against no
  // base and copied the text; at a try every 10 s that is under three minutes away
  const { server, a, b, id } = await pair(newID);
  a.transport.push = async (writes, since, epoch) => {
    server.push(writes, since, epoch);
    throw new TransportError("unreachable");
  };
  a.edit(id, (x) => (x.cards[0].text = "0"));
  await a.engine.sync();
  a.transport.push = FakeTransport.prototype.push;
  a.transport.failure = "unreachable";
  for (let i = 1; i <= 30; i++) {
    a.engine.reset();
    a.edit(id, (x) => (x.cards[0].text = `${i}`));
    await a.engine.sync();
  }
  a.transport.failure = null;
  a.engine.reset();
  await a.engine.sync();
  await b.engine.sync();
  for (const d of [a, b]) assert.deepEqual(d.store.board(id).cards.map((c) => c.text), ["30"]);
});

test("a device ended just after a push keeps what it changed since", async () => {
  const { server, a, b, id } = await pair(newID);
  let saved: StoreState | undefined;
  a.engine.persist = async () => void (saved = structuredClone(a.store.state));
  a.edit(id, (x) => (x.cards[0].x = 100));
  await a.engine.sync();
  const again = device(server);
  again.store.state = saved!;
  again.edit(id, (x) => (x.cards[0].x = 200));
  await again.engine.sync();
  await b.engine.sync();
  for (const d of [again, b]) assert.deepEqual(d.store.board(id).cards.map((c) => c.x), [200]);
});

test("a device never pulls back what it pushed", async () => {
  const { a, b, id } = await pair(newID);
  const mine = new Set<number>(), got: number[] = [];
  const t = a.transport as unknown as Record<"pull" | "push", (...args: unknown[]) => Promise<{ accepted?: { version: number }[]; records?: { version: number }[] }>>;
  for (const m of ["pull", "push"] as const) {
    const f = t[m].bind(a.transport);
    t[m] = async (...args) => {
      const r = await f(...args);
      for (const x of r.accepted ?? []) mine.add(x.version);
      for (const p of r.records ?? []) got.push(p.version);
      return r;
    };
  }
  a.edit(id, (x) => (x.cards[0].color = 3));
  await a.engine.sync();
  b.edit(id, (x) => (x.cards[0].text = "y"));
  await b.engine.sync();
  a.edit(id, (x) => (x.cards[0].color = 4));
  await a.engine.sync();
  await a.engine.sync();
  assert.ok(mine.size > 0);
  assert.ok(got.length > 0);
  assert.deepEqual(got.filter((v) => mine.has(v)), []);
});

test("what becomes pending during the pull is pushed in the same sync", async () => {
  const { server, a, b, id } = await pair(newID);
  b.edit(id, (x) => (x.cards[0].text = "y"));
  await b.engine.sync();
  let pulled = false, edited = false;
  const pull = a.transport.pull.bind(a.transport);
  a.transport.pull = async (since) => {
    pulled = true;
    return pull(since);
  };
  a.engine.flushLocal = () => {
    if (!pulled || edited) return;
    edited = true;
    a.edit(id, (x) => (x.cards[0].color = 3));
  };
  await a.engine.sync();
  assert.ok(edited);
  assert.deepEqual(a.store.pending(), []);
  a.engine.flushLocal = () => {};
  await b.engine.sync();
  assert.equal(b.store.board(id).cards[0].color, 3);
});

test("a device with an edit pending writes nothing to a restored server", async () => {
  const { server, a, b, id } = await pair(newID);
  const backup = server.snapshot();
  b.edit(id, (x) => (x.cards[0].text = "later"));
  await b.engine.sync();
  server.restore(backup);
  a.edit(id, (x) => (x.cards[0].color = 3));
  const before = server.version;
  const push = a.transport.push.bind(a.transport);
  let first = true;
  a.transport.push = async (...args) => {
    const r = await push(...args);
    if (first) assert.equal(server.version, before);
    first = false;
    return r;
  };
  await a.engine.sync();
  for (const x of [b, a, b, a]) await x.engine.sync();
  for (const x of [a, b]) {
    assert.equal(x.store.board(id).cards[0].color, 3);
    assert.deepEqual(x.store.pending(), []);
  }
});

test("a combined push that brings a full page goes on pulling", async () => {
  const { server, a, b, id } = await pair(newID);
  const other = b.store.createBoard("Big", { cards: Array.from({ length: 600 }, (_, i) => ({ id: newID(), x: 0, y: i * 24, w: 240, text: "t", color: 1 })), lanes: [] });
  await b.engine.sync();
  a.edit(id, (x) => (x.cards[0].color = 3));
  await a.engine.sync();
  assert.equal(a.store.board(other).cards.length, 600);
  assert.equal(a.store.state.cursor, server.version);
});

test("a resync does not combine", async () => {
  const { server, a, id } = await pair(newID);
  const backup = server.snapshot();
  a.edit(id, (x) => (x.cards[0].color = 3));
  await a.engine.sync();
  server.restore(backup);
  a.edit(id, (x) => (x.cards[0].color = 2));
  a.transport.log = [];
  const sinces: (number | undefined)[] = [];
  const push = a.transport.push.bind(a.transport);
  a.transport.push = (w, since, epoch) => (sinces.push(since), push(w, since, epoch));
  await a.engine.sync();
  assert.deepEqual(a.transport.log.slice(0, 2), ["push", "pull"]);
  assert.equal(sinces[1], undefined);
  assert.deepEqual(a.store.pending(), []);
});

test("big requests go deflated and small ones plain", async () => {
  const sent: Sent[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init: Sent) => {
    sent.push(init);
    return { ok: true, status: 200, json: async () => ({}) };
  }) as unknown as typeof fetch;
  try {
    const t = new HttpTransport("https://example.com/s.php", "sp", "tok");
    const big = [{ id: "a", base: 0, blob: "x".repeat(3000) }];
    await t.push(big, 7);
    await t.push([{ id: "a", base: 0, blob: "y" }]);
    const [first, second] = sent;
    assert.equal(first.headers["Content-Encoding"], "deflate");
    assert.deepEqual(JSON.parse(inflateRawSync(Buffer.from(first.body as ArrayBuffer)).toString()), { writes: big, since: 7 });
    assert.equal(second.headers["Content-Encoding"], undefined);
    assert.equal(second.body, JSON.stringify({ writes: [{ id: "a", base: 0, blob: "y" }] }));
  } finally {
    globalThis.fetch = real;
  }
});

test("a full page that held this push's own write goes on pulling", async () => {
  const { server, a, id } = await pair(newID);
  server.afterWrites = () => {
    server.afterWrites = () => {};
    for (let i = 0; i < 500; i++) server.put(encode(Uint8Array.from({ length: 16 }, (_, j) => (j ? i >> ((j - 1) * 8) : 7))), "AAAA");
  };
  a.edit(id, (x) => (x.cards[0].color = 3));
  await a.engine.sync();
  assert.equal(a.store.state.cursor, server.version);
});

/** What `a` pushes for an edit, as `onPushed` reports it. */
async function pushedBy(a: ReturnType<typeof device>, id: string, color = 3) {
  let out: Parameters<SyncEngine["onPushed"]>[0] | undefined;
  a.engine.onPushed = (p) => (out = p);
  a.edit(id, (x) => (x.cards[0].color = color));
  await a.engine.sync();
  return out!;
}

test("records another device just pushed are applied without a pull", async () => {
  const { server, a, b, id } = await pair(newID);
  const p = await pushedBy(a, id);
  assert.equal(p.epoch, server.epoch);
  assert.deepEqual(p.records.map((r) => r.version), [server.version]);
  const pulled: number[] = [];
  b.engine.onPulled = (c) => pulled.push(c);
  const calls = b.transport.calls;
  assert.equal(await b.engine.receivePushed(p), true);
  assert.equal(b.transport.calls, calls);
  assert.equal(b.store.state.cursor, server.version);
  assert.deepEqual(pulled, [server.version]);
  assert.equal(b.store.board(id).cards[0].color, 3);
});

test("pushed records that do not follow on are not applied", async () => {
  const { a, b, id } = await pair(newID);
  const p = await pushedBy(a, id);
  const cursor = b.store.state.cursor, calls = b.transport.log.length;
  const color = b.store.board(id).cards[0].color;
  const second = await pushedBy(a, id, 4);
  for (const bad of [
    { ...p, epoch: "other" },
    { ...second, records: second.records.map((r) => ({ ...r, version: r.version + 5 })) },
    { ...second, records: [...p.records, ...second.records].map((r, i) => ({ ...r, version: r.version + i * 2 })) },
    second,
    { epoch: p.epoch, records: [] },
    { epoch: p.epoch },
  ]) {
    assert.equal(await b.engine.receivePushed(bad), false);
    assert.equal(b.store.state.cursor, cursor);
    assert.equal(b.store.board(id).cards[0].color, color);
  }
  assert.equal(b.transport.log.length, calls);
});

test("an unreadable pushed record is counted as in a pull", async () => {
  const { a, b, id } = await pair(newID);
  const p = await pushedBy(a, id);
  const bad = { ...p, records: [{ ...p.records[0], blob: "AAAA" }] };
  assert.equal(await b.engine.receivePushed(bad), true);
  assert.equal(b.store.state.unreadable, 1);
  assert.equal(b.store.state.cursor, p.version);
});

test("pushed records this device already has still report its cursor", async () => {
  const { a, b, id } = await pair(newID);
  const p = await pushedBy(a, id);
  await b.engine.sync();
  const pulled: number[] = [];
  b.engine.onPulled = (c) => pulled.push(c);
  assert.equal(await b.engine.receivePushed(p), true);
  assert.deepEqual(pulled, [b.store.state.cursor]);
});

test("a combined cycle reports the cursor of the page it took before a later round fails", async () => {
  const { server, a, id } = await pair(newID);
  const pulled: number[] = [];
  a.engine.onPulled = (c) => pulled.push(c);
  const push = a.transport.push.bind(a.transport);
  let n = 0;
  a.transport.push = async (...args) => {
    if (n++) throw new TransportError("unreachable");
    const r = await push(...args);
    a.edit(id, (x) => (x.cards[0].color = 5));
    return r;
  };
  a.edit(id, (x) => (x.cards[0].color = 3));
  await a.engine.sync();
  assert.equal(n, 2);
  assert.equal(a.engine.status.state, "unreachable");
  assert.deepEqual(pulled, [server.version]);
});

test("big requests go plain where deflate-raw is missing or fails", async () => {
  const sent: Sent[] = [];
  const [realFetch, realStream] = [globalThis.fetch, globalThis.CompressionStream];
  globalThis.fetch = (async (url: unknown, init: Sent) => {
    sent.push(init);
    return { ok: true, status: 200, json: async () => ({}) };
  }) as unknown as typeof fetch;
  const big = [{ id: "a", base: 0, blob: "x".repeat(3000) }];
  try {
    const t = new HttpTransport("https://example.com/s.php", "sp", "tok");
    delete (globalThis as { CompressionStream?: unknown }).CompressionStream;
    await t.push(big, 7);
    globalThis.CompressionStream = class {
      constructor(format: string) {
        throw new TypeError(`unsupported ${format}`);
      }
    } as unknown as typeof CompressionStream;
    await t.push(big, 7);
    // one that fails while it deflates
    globalThis.CompressionStream = class {
      readable: ReadableStream;
      writable: WritableStream;
      constructor() {
        const t = new TransformStream({ transform: () => Promise.reject(new Error("broken")) });
        [this.readable, this.writable] = [t.readable, t.writable];
      }
    } as unknown as typeof CompressionStream;
    await t.push(big, 7);
  } finally {
    globalThis.fetch = realFetch;
    globalThis.CompressionStream = realStream;
  }
  assert.equal(sent.length, 3);
  for (const s of sent) {
    assert.equal(s.headers["Content-Encoding"], undefined);
    assert.equal(s.body, JSON.stringify({ writes: big, since: 7 }));
  }
});

test("nothing is pushed while a gesture others follow is under way, and its changes wait for its end", async () => {
  const { a, b, id } = await pair(newID);
  let busy = true;
  a.engine.holdBack = () => busy;
  a.edit(id, (x) => (x.cards[0].color = 3));
  a.transport.log = [];
  await a.engine.sync();
  assert.ok(!a.transport.log.includes("push"));
  busy = false;
  await a.engine.sync();
  assert.deepEqual(a.transport.log.slice(-1), ["push"]);
  await b.engine.sync();
  assert.equal(b.store.board(id).cards[0].color, 3);
});

test("a stalled request is sent again at once, twice, then backs off", async () => {
  const { a, id } = await pair(newID);
  a.edit(id, (x) => (x.cards[0].color = 3));
  a.transport.failure = "stalled";
  a.transport.calls = 0;
  await a.engine.sync();
  assert.equal(a.transport.calls, 3);
  assert.equal(a.engine.status.state, "unreachable");
  a.transport.failure = null;
  await a.engine.sync();
  assert.equal(a.transport.calls, 3);
  // the network came back: no waiting out the back-off
  await a.engine.retryNow();
  assert.equal(a.engine.status.state, "synced");
  assert.deepEqual(a.store.pending(), []);
});

test("a server that cannot be reached is asked again by the second poll after each failure, however many, told offline or not, and however long the failure took", async () => {
  // #507, #523: nothing tells of a server's return, or of a dead line's; the wait grew to a minute
  for (const told of [false, true]) {
    for (const silent of [0, 5000]) {
      const { a, id } = await pair(newID);
      let steady = 0;
      const engine = new SyncEngine(a.store, { transport: () => a.transport, now: () => 1_000_000, clock: () => steady });
      if (told) a.transport.online = false;
      else a.transport.failure = "unreachable";
      // unanswered for 5 s, as on a dead line: the poll that came meanwhile asks for another cycle
      a.transport.beforePush = async () => {
        if (silent) void engine.sync();
        steady += silent;
      };
      a.edit(id, (x) => R.addCard(x, 0, 0));
      await engine.sync();
      for (let i = 0; i < 8; i++) {
        a.transport.calls = 0;
        if (!silent) {
          steady += 5000;
          await engine.sync();
          assert.equal(a.transport.calls, 0, "the first poll after");
        }
        steady += 5000;
        await engine.sync();
        assert.equal(a.transport.calls, 1, "the second, and no cycle at once for the poll that came meanwhile");
      }
    }
  }
});

test("a cycle that was long in failing, as a large push on a slow line, is followed by the next 2.5 s after it failed at the soonest", async () => {
  // 7.5 s after it began had long passed, and the poll that came meanwhile sent the push again at once, without end
  const { a, id } = await pair(newID);
  let steady = 0;
  const engine = new SyncEngine(a.store, { transport: () => a.transport, now: () => 1_000_000, clock: () => steady });
  a.transport.failure = "unreachable";
  let polled = false;
  a.transport.beforePush = async () => {
    if (!polled) void engine.sync();
    polled = true;
    steady += 20_000;
  };
  a.edit(id, (x) => R.addCard(x, 0, 0));
  a.transport.calls = 0;
  await engine.sync();
  assert.equal(a.transport.calls, 1, "none at once for the poll that came meanwhile");
  steady += 2400;
  await engine.sync();
  assert.equal(a.transport.calls, 1);
  steady += 100;
  await engine.sync();
  assert.equal(a.transport.calls, 2);
});

test("a back-off waits on the steady clock: a wall clock set back holds back no retry", async () => {
  const { a, id } = await pair(newID);
  let wall = 1_000_000, steady = 0;
  const engine = new SyncEngine(a.store, { transport: () => a.transport, now: () => wall, clock: () => steady });
  a.transport.online = false;
  a.edit(id, (x) => R.addCard(x, 0, 0));
  await engine.sync();
  assert.equal(engine.status.state, "offline");
  a.transport.online = true;
  wall -= 3_600_000;
  steady += 10_000;
  await engine.sync();
  assert.deepEqual(a.store.pending(), []);
});

/** Card 0 on `a` written in and held, with each of `texts` in turn, sealed ahead. */
const typing = async ({ a, id }: Awaited<ReturnType<typeof pair>>, ...texts: string[]) => {
  a.engine.holdBack = () => true;
  a.store.onChange = (_, remote) => remote || a.engine.changed();
  for (const text of texts) {
    a.edit(id, (x) => (x.cards[0].text = text));
    await sealed(a);
  }
};
const sealed = async (d: ReturnType<typeof device>) => {
  for (let i = 0; i < 200 && [...d.engine.ready?.sent ?? []].some(([id, r]) => d.store.state.records[id]!.current !== r); i++) await new Promise((r) => setTimeout(r, 1));
  for (let i = 0; i < 200 && !d.engine.ready; i++) await new Promise((r) => setTimeout(r, 1));
};
const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 1));
  assert.ok(done());
};
const texts = (d: ReturnType<typeof device>, id: string) => d.store.board(id).cards.map((c) => c.text).sort();
/** The device of `d` opened again on what it had saved. */
const opened = (d: ReturnType<typeof device>, server: FakeServer) => {
  const next = device(server);
  next.store.state = structuredClone(d.store.state);
  return next;
};

test("a card held as the page goes is sent as last sealed, and known for its own at the next start", async () => {
  const p = await pair(newID), { server, a, b, id } = p, was = a.transport.log.length;
  await typing(p, "x o", "x one", "x one tw");
  assert.deepEqual(a.transport.log.slice(was), [], "nothing goes while it is written in");
  // typed, saved, and not sealed yet
  a.edit(id, (x) => (x.cards[0].text = "x one two"));
  const again = opened(a, server);
  a.engine.leave();
  assert.deepEqual(a.transport.log.slice(was), ["leave"]);
  await b.engine.sync();
  assert.deepEqual(texts(b, id), ["x one tw"]);
  await again.engine.sync();
  await b.engine.sync();
  for (const d of [again, b]) assert.deepEqual(texts(d, id), ["x one two"]);
});

test("a page that stays after all goes on as if it had not been about to go", async () => {
  const p = await pair(newID), { a, b, id } = p;
  await typing(p, "x one");
  a.engine.leave();
  a.engine.leave();
  assert.equal(a.transport.log.filter((x) => x === "leave").length, 1);
  a.edit(id, (x) => (x.cards[0].text = "x one two"));
  await sealed(a);
  const { ready } = a.engine;
  await a.engine.running;
  await a.engine.sync();
  // on what the server has now
  for (let i = 0; i < 200 && a.engine.ready === ready; i++) await new Promise((r) => setTimeout(r, 1));
  assert.ok(!a.transport.log.slice(-2).includes("push"), "held as before");
  a.engine.leave();
  await b.engine.sync();
  assert.deepEqual(texts(b, id), ["x one two"], "and goes once more as it does go");
  a.edit(id, (x) => (x.cards[0].text = "x one two three"));
  a.engine.holdBack = () => false;
  await a.engine.sync();
  await b.engine.sync();
  for (const d of [a, b]) assert.deepEqual(texts(d, id), ["x one two three"]);
  assert.deepEqual(a.store.pending(), []);
});

test("of what is sealed ahead, only the newest and what may still go are kept, and what went for good", async () => {
  const p = await pair(newID), { a, id } = p, card = a.store.board(id).cards[0].id;
  const sent = () => a.store.state.records[card]!.sent!.map((r) => r.text);
  await typing(p, ...Array.from({ length: 20 }, (_, i) => `x ${i}`));
  assert.deepEqual(sent(), ["x 19"]);
  a.edit(id, (x) => (x.cards[0].text = "x 20"));
  assert.deepEqual(sent(), ["x 19", "x 20"], "until the newest is sealed");
  await sealed(a);
  a.transport.online = false;
  a.engine.leave();
  await typing(p, "x a", "x b", "x c");
  assert.deepEqual(sent(), ["x 20", "x c"]);
});

type Pair = Awaited<ReturnType<typeof pair>>;
const change = (d: Pair["a"], id: string, to: Partial<Card>) => d.edit(id, (x) => void Object.assign(x.cards[0], to));
/** What a card is made, and how that is taken back. */
const TAKEN_BACK: [string, (d: Pair["a"], id: string) => void, (d: Pair["a"], id: string, was: [string, SyncRecord]) => void][] = [
  ["text", (d, id) => change(d, id, { text: "x\nEggs" }), (d, id) => change(d, id, { text: "x" })],
  ["place", (d, id) => change(d, id, { x: 288 }), (d, id) => change(d, id, { x: 0 })],
  ["a delete, undone", (d, id) => d.edit(id, (x) => x.cards.splice(0)), (d, id, [card, fields]) => d.store.apply({ [card]: { fields } } as Edits)],
];

for (const [what, make, back] of TAKEN_BACK) for (const how of ["held", "offline", "with another card still held", "then opened again"]) test(`what was sealed ahead and taken back is the other's once they make it: ${what}, ${how}`, async () => {
  const p = await pair(newID), { server, a, b, id } = p, card = a.store.board(id).cards[0]!.id;
  const was = a.store.state.records[card]!.current;
  const allSealed = () => until(() => a.store.pending().every((x) => a.engine.ready?.sent.has(x.id)));
  await typing(p);
  a.transport.online = how !== "offline";
  make(a, id);
  await allSealed();
  if (how === "with another card still held") a.edit(id, (x) => x.cards.push({ id: newID(), x: 0, y: 480, w: 240, text: "new", color: 1 }));
  await allSealed();
  back(a, id, [card, was]);
  await until(() => !a.engine.ready?.sent.has(card));
  const d = how === "then opened again" ? opened(a, server) : a;
  d.engine.holdBack = () => false;
  d.transport.online = true;
  await d.engine.sync();
  await b.engine.sync();
  make(b, id);
  await b.engine.sync();
  const theirs = b.store.board(id);
  for (const x of [d, d, b]) await x.engine.sync();
  clearTimeout(a.engine.timer);
  for (const x of [d, b]) assert.deepEqual(x.store.board(id), theirs);
});

test("what was sealed ahead and written on is the other's once they write it, and both are kept", async () => {
  const p = await pair(newID), { a, b, id } = p;
  await typing(p, "x milk", "x eggs");
  change(b, id, { text: "x milk" });
  await b.engine.sync();
  a.engine.holdBack = () => false;
  await a.engine.sync();
  await b.engine.sync();
  clearTimeout(a.engine.timer);
  for (const d of [a, b]) assert.deepEqual(texts(d, id), ["x eggs", "x milk"]);
});

for (const [what, first, second, then] of [
  ["deleted, and that undone", (d, id) => change(d, id, { text: "x milk" }), (d, id) => d.edit(id, (x) => x.cards.splice(0)), (d, _, [card, fields]) => d.store.apply({ [card]: { fields } } as Edits)],
  ["written on, and once more", (d, id) => change(d, id, { text: "x m" }), (d, id) => change(d, id, { text: "x mi" }), (d, id) => change(d, id, { text: "x milk" })],
] as [string, ...((d: Pair["a"], id: string, was: [string, SyncRecord]) => void)[]][]) test(`a change made during a push, which goes right after it with its answer lost, is known for this device's own: a card ${what}`, async () => {
  const p = await pair(newID), { a, b, id } = p, card = a.store.board(id).cards[0]!.id, push = a.transport.push.bind(a.transport);
  a.store.onChange = (_, remote) => remote || a.engine.changed();
  const allSealed = () => until(() => a.store.pending().every((x) => a.engine.ready?.sent.get(x.id) === x.record));
  let was: [string, SyncRecord], pushes = 0;
  a.transport.push = async (...args) => {
    const result = await push(...args);
    if (++pushes === 1) {
      was = [card, a.store.state.records[card]!.current];
      second!(a, id, was);
      await allSealed();
    } else if (pushes === 2) {
      then!(a, id, was);
      await allSealed();
      throw new TransportError("unreachable");
    }
    return result;
  };
  first!(a, id, [card, a.store.state.records[card]!.current]);
  await a.engine.sync();
  assert.equal(pushes, 2);
  a.engine.reset();
  for (const d of [a, b, a, b]) await d.engine.sync();
  clearTimeout(a.engine.timer);
  for (const d of [a, b]) assert.deepEqual(texts(d, id), ["x milk"]);
});

test("what is taken back just as the page goes with it is taken back at the next start", async () => {
  const p = await pair(newID), { server, a, b, id } = p;
  await typing(p, "x one");
  a.edit(id, (x) => x.cards.push({ id: newID(), x: 0, y: 480, w: 240, text: "new", color: 1 }));
  await until(() => a.engine.ready?.sent.size === 2);
  // the other card is being sealed anew, and what was ready goes
  change(a, id, { text: "x" });
  const again = opened(a, server);
  a.engine.leave();
  a.engine.stopped = true;
  await b.engine.sync();
  assert.deepEqual(texts(b, id), ["new", "x one"]);
  await again.engine.sync();
  await b.engine.sync();
  for (const d of [again, b]) assert.deepEqual(texts(d, id), ["new", "x"]);
});

test("a page that goes sends nothing it can't, and does no harm", async () => {
  for (const [what, change, want] of [
    ["the card changed elsewhere", async (p) => (p.b.edit(p.id, (x) => (x.cards[0].text = "theirs")), p.b.engine.sync()), ["theirs"]],
    ["the card deleted elsewhere", async (p) => (p.b.edit(p.id, (x) => x.cards.splice(0)), p.b.engine.sync()), []],
    ["the server restored", async (p) => p.server.restore(p.server.snapshot()), ["x"]],
    ["signed out", async (p) => void (p.a.engine.stopped = true), ["x"]],
    ["no network", async (p) => void (p.a.transport.online = false), ["x"]],
    ["the card emptied", async (p) => (p.a.edit(p.id, (x) => (x.cards[0].text = "")), sealed(p.a)), ["x"]],
    ["the text taken back", async (p) => (p.a.edit(p.id, (x) => (x.cards[0].text = "x")), sealed(p.a)), ["x"]],
    ["too long a card", async (p) => (p.a.edit(p.id, (x) => (x.cards[0].text = "x".repeat(47_000))), sealed(p.a)), ["x"]],
  ] as [string, (p: Awaited<ReturnType<typeof pair>>) => Promise<unknown>, string[]][]) {
    const p = await pair(newID);
    await typing(p, "x one");
    await change(p);
    p.a.engine.leave();
    p.a.engine.stopped = true;
    await p.b.engine.sync();
    assert.deepEqual(texts(p.b, p.id), want, what);
  }
});

test("a new card goes with the page too, and comes back as one", async () => {
  const p = await pair(newID), { server, a, b, id } = p;
  await typing(p, "x");
  a.edit(id, (x) => x.cards.push({ id: newID(), x: 300, y: 0, w: 240, text: "new", color: 1 }));
  await sealed(a);
  const again = opened(a, server);
  a.engine.leave();
  await b.engine.sync();
  await again.engine.sync();
  for (const d of [b, again]) assert.deepEqual(texts(d, id), ["new", "x"]);
});

/** What was typed as the page went, and the card as the edit's end leaves it; undefined for none. */
const AS_IT_GOES: [string, Partial<Card>, Partial<Card> | undefined][] = [
  ["a word", { text: "x one" }, { text: "x one" }],
  ["a space", { text: "x one " }, { text: "x one" }],
  ["empty lines", { text: "x one\n\n" }, { text: "x one" }],
  ["a list's next mark", { text: "x one\n- " }, { text: "x one\n-" }],
  ["a space on the back", { text: "x", notes: "one " }, { text: "x", notes: "one" }],
  ["nothing but a space", { text: " " }, undefined],
];
for (const [what, typed, end] of AS_IT_GOES) for (const stored of ["its end stored", "its end lost"]) for (const [then, act, knows] of [
  ["moved", (c: Card[]) => void (c[0]!.x = 480), true],
  ["deleted", (c: Card[]) => void c.splice(0), true],
  ["deleted before the words were there", (c: Card[]) => void c.splice(0), false],
] as [string, (cards: Card[]) => void, boolean][]) test(`a card closed on ${what}, ${stored}, then ${then} by the other, comes back once`, async () => {
  const p = await pair(newID), { server, a, b, id } = p;
  a.engine.holdBack = () => true;
  a.store.onChange = (_, remote) => remote || a.engine.changed();
  change(a, id, typed);
  if (end) await sealed(a);
  else await new Promise((r) => setTimeout(r, 20));
  a.engine.leave();
  if (stored === "its end stored") a.edit(id, (x) => void (end ? Object.assign(x.cards[0]!, end) : x.cards.splice(0)));
  const again = opened(a, server);
  a.engine.stopped = true;
  clearTimeout(a.engine.timer);
  if (knows) await b.engine.sync();
  b.edit(id, (x) => act(x.cards));
  for (const d of [b, again, b, again]) await d.engine.sync();
  for (const d of [again, b]) {
    const { cards } = d.store.board(id);
    if (!end) assert.ok(cards.length <= (then === "moved" && stored === "its end lost" ? 1 : 0), JSON.stringify(cards));
    else {
      assert.deepEqual(cards.map((c) => [c.text.trimEnd(), (c.notes ?? "").trimEnd()]), [[end.text, end.notes ?? ""]]);
      if (then === "moved") assert.equal(cards[0]!.x, 480);
    }
  }
});

test("a card opened here stays as it is as the other's page goes on no more than a space in it", async () => {
  for (const mine of ["x", "x ", "x mine"]) {
    const p = await pair(newID), { a, b, id } = p, card = b.store.board(id).cards[0]!.id;
    b.store.keeps = (k) => k === card;
    if (mine !== "x") change(b, id, { text: mine });
    b.engine.holdBack = () => true;
    await typing(p, "x ");
    change(a, id, { x: 480 });
    await sealed(a);
    a.engine.leave();
    a.engine.stopped = true;
    clearTimeout(a.engine.timer);
    await b.engine.sync();
    assert.deepEqual(b.store.board(id).cards.map((c) => [c.text, c.x]), [[mine, 480]]);
  }
});

test("what was sealed goes as the page is hidden, and the push right after it doubles nothing", async () => {
  for (const [typed, end] of [["x one", "x one"], ["x one ", "x one"]] as const) for (const late of [false, true]) {
    const p = await pair(newID), { a, b, id } = p, leave = a.transport.leave.bind(a.transport);
    let gone = () => {};
    if (late) a.transport.leave = async (...args) => (await new Promise<void>((r) => (gone = r)), leave(...args));
    await typing(p, typed);
    a.engine.leave(false);
    // the edit ends, and its push is on its way beside
    a.engine.holdBack = () => false;
    change(a, id, { text: end });
    await a.engine.sync();
    gone();
    await new Promise((r) => setTimeout(r, 5));
    clearTimeout(a.engine.timer);
    await a.engine.sync();
    await b.engine.sync();
    for (const d of [a, b]) assert.deepEqual(texts(d, id), [end]);
    assert.deepEqual([a.store.pending(), a.engine.status.state], [[], "synced"]);
  }
});

test("a request made as the page goes is begun at once, to outlive it where asked", async () => {
  const { fetch } = globalThis;
  for (const keepalive of [true, false]) {
    const sent: [string, RequestInit][] = [];
    globalThis.fetch = (async (url: URL, init: RequestInit) => (sent.push([String(url), init]), Response.json({}))) as typeof fetch;
    try {
      void new HttpTransport("https://example.com/sync.php?a=b", "s p", "token").leave([{ id: "i", base: 2, blob: "b".repeat(2000) }], "e", keepalive);
      const [[url, init]] = sent as [[string, RequestInit]];
      assert.equal(url, "https://example.com/sync.php?a=b&space=s+p");
      assert.equal(init.keepalive, keepalive);
      assert.equal((init.headers as Record<string, string>).Authorization, "Bearer token");
      assert.deepEqual(JSON.parse(init.body as string), { writes: [{ id: "i", base: 2, blob: "b".repeat(2000) }], epoch: "e" });
    } finally {
      globalThis.fetch = fetch;
    }
  }
});
