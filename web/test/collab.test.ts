// Mirrored in BreezyKit's CollabTests.swift: the same cases, so that both apps' glue behaves alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Collab } from "../sync/collab.ts";
import { GestureHolds } from "../sync/gesture-holds.ts";
import { Live, LEAVE_MS } from "../sync/live.ts";
import { emptyState, Store } from "../sync/store.ts";
import { SyncEngine } from "../sync/engine.ts";
import { encode, decode } from "../sync/base64.ts";
import { randomBytes } from "../sync/crypto.ts";
import { Model } from "../model.ts";
import { Binding } from "../binding.ts";
import * as R from "../rules.ts";
import { FakeRelay, Clock } from "./helpers/fake-relay.ts";
import { FakeServer, FakeTransport, SERVER } from "./helpers/fake-server.ts";
import { overlaid } from "../sync/overlay.ts";
import { cardRecord } from "../sync/records.ts";
import type { LiveItem } from "../sync/overlay.ts";
import type { Edit } from "../sync/records.ts";
import type { Board, Card } from "../types.ts";
import type { Group } from "../sync/spaces.ts";
import { App } from "../app.ts";
import { Mouse } from "../mouse.ts";
import { perform } from "../keys.ts";
import { fakePorts } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const id = (n: number) => encode(new Uint8Array(16).fill(n));
const [C1, C2, C3] = [0xc1, 0xc2, 0xc3].map(id);
const card = (cid: string, x: number): Card => ({ id: cid, x, y: 0, w: 240, text: "t", color: 0 });

/** A device in a space with boards `b1` (cards C1, C2) and `b2` (C3), its Collab, and another device watching `b1`. */
async function setup() {
  const clock = new Clock(), relay = new FakeRelay({ now: clock.now }), server = new FakeServer();
  const store = new Store();
  store.startSyncing(SERVER);
  const b1 = store.createBoard("One", { cards: [card(C1, 0), card(C2, 480)], lanes: [] });
  const b2 = store.createBoard("Two", { cards: [card(C3, 0)], lanes: [] });
  const transport = new FakeTransport(server);
  const engine = new SyncEngine(store, { transport: () => transport, now: clock.now });
  await engine.sync();
  const keys = await engine.keysOf(store.state);
  const live = (name: string) =>
    new Live({ relay: "wss://relay.example/", space: store.state.space!, keys, me: { device: encode(randomBytes(16)), name }, socket: () => relay.connect(), now: clock.now, clock: clock.now, schedule: clock.schedule });
  const mine = live("Ana"), other = live("Bo");
  engine.onPushing = () => mine.pushing();
  engine.onPushed = (p) => mine.sendPushed(p);
  engine.onPulled = (cursor) => mine.noteCursor(cursor, store.state.epoch);
  mine.onWelcome = () => engine.retryNow(false);
  for (const l of [mine, other]) {
    l.connect();
    await relay.run();
  }
  mine.setPresence({ board: b1, selection: [] });
  other.setPresence({ board: b1, selection: [] });
  await relay.run();
  const group = { space: store.state.space, store, engine, live: mine } as Group;
  const collab = new Collab(group, new GestureHolds());
  /** Board `b` open, as the apps open it. */
  const open = (b: string) => {
    const model = new Model(store.board(b));
    const binding = new Binding(store, model, b, () => {});
    const session = collab.open(b, model, binding);
    model.onChange = () => {
      binding.changed();
      session.edited();
    };
    return { model, binding, session };
  };
  const pushes = () => transport.log.filter((x) => x === "push").length;
  /** Lets syncs, finishes and the relay run. */
  const settle = async () => {
    await engine.running;
    await relay.run();
  };
  return { clock, relay, store, transport, engine, group, live: mine, other, collab, b1, b2, open, pushes, settle };
}

/** Card C1 of `d` open for typing, as the apps open it, its text now "t mine"; `ended` once the edit ended by itself. */
async function editing(d: Awaited<ReturnType<typeof setup>>) {
  const { model, binding, session } = d.open(d.b1);
  const e = { ended: false, model, type: (text: string) => model.update((b) => (R.card(b, C1)!.text = text)) };
  binding.editing = () => (e.ended || !model.inGesture ? null : C1);
  binding.blocked = (b) => {
    e.ended = true;
    model.cancel(b);
  };
  d.engine.flushLocal = () => binding.flush();
  d.store.onChange = (_, remote) => remote && binding.pull();
  d.live.onChange = () => binding.held();
  model.begin();
  session.hold([C1]);
  await d.settle();
  return e;
}

/** Another device of the space that has what the server has, and pushes what `change` does to its store. */
async function elsewhere(d: Awaited<ReturnType<typeof setup>>, change: (s: Store) => void = () => {}) {
  const { server, space, secret } = d.store.state;
  const store = new Store({ ...emptyState(), server, space, secret });
  const engine = new SyncEngine(store, { transport: () => new FakeTransport(d.transport.server), now: d.clock.now });
  await engine.sync();
  change(store);
  await engine.sync();
  return store.board(d.b1).cards.filter((c) => c.id !== C2).map((c) => [c.id === C1 ? "C1" : "copy", c.text]).sort();
}

const colorOf = (store: Store, b: string, cid: string) => store.board(b).cards.find((c: Card) => c.id === cid)!.color;
const xOf = (store: Store, b: string, cid: string) => store.board(b).cards.find((c: Card) => c.id === cid)!.x;
const move = (cid: string, x: number) => (b: Board) => (R.card(b, cid)!.x = x);

test("a recolour outside a gesture flushes, pushes at once and sends one keyframe when the push goes now, and none behind a back-off", async () => {
  const d = await setup();
  const { model } = d.open(d.b1);
  const before = d.pushes();
  model.perform("Color", (b) => R.setColor(b, new Set([C1]), 3));
  assert.equal(colorOf(d.store, d.b1, C1), 3);
  await d.settle();
  assert.equal(d.pushes(), before + 1);
  assert.deepEqual(Object.fromEntries(d.other.overlay(d.b1)), { [C1]: { color: 3 } });
  d.transport.online = false;
  await d.engine.sync();
  d.transport.online = true;
  model.perform("Color", (b) => R.setColor(b, new Set([C2]), 4));
  assert.equal(colorOf(d.store, d.b1, C2), 4);
  await d.settle();
  assert.equal(d.pushes(), before + 1);
  assert.equal(d.other.overlay(d.b1).has(C2), false);
});

test("a press holds; moves send live bodies; nothing is pushed until the end; the end flushes, pushes, then releases", async () => {
  const d = await setup();
  const { model, session } = d.open(d.b1);
  const held: number[] = [];
  d.transport.beforePush = async () => held.push(d.live.mine.size);
  const before = d.pushes();
  model.begin();
  session.hold(new Set([C1]));
  await d.relay.run();
  assert.deepEqual([...d.other.taken()], [C1]);
  for (const x of [24, 48, 72]) {
    d.clock.advance(30);
    model.update(move(C1, x));
    await d.relay.run();
  }
  d.clock.advance(200);
  assert.deepEqual(d.other.overlay(d.b1).get(C1), { pos: [72, 0] });
  assert.equal(d.pushes(), before);
  model.end("Move");
  await d.settle();
  assert.equal(xOf(d.store, d.b1, C1), 72);
  assert.equal(d.pushes(), before + 1);
  assert.deepEqual(held, [1]);
  assert.equal(d.live.mine.size, 0);
  assert.equal(d.other.taken().size, 0);
});

test("a gesture's end lets go of its card alone while the next gesture is open (#704)", async () => {
  const d = await setup();
  const one = d.open(d.b1), two = d.open(d.b2);
  one.model.begin();
  one.session.hold(new Set([C1]));
  one.model.update(move(C1, 24));
  one.model.end("Move");
  two.model.begin();
  two.session.hold(new Set([C3]));
  await d.settle();
  assert.deepEqual([...d.live.mine], [C3]);
  assert.deepEqual([...d.other.taken()], [C3]);
  two.model.end("Move");
  await d.settle();
  assert.equal(d.live.mine.size, 0);
  assert.equal(d.other.taken().size, 0);
});

test("a card dropped and at once taken up again stays held throughout", async () => {
  const d = await setup();
  const { model, session } = d.open(d.b1);
  const taken: string[][] = [];
  d.other.onChange = () => taken.push([...d.other.taken()]);
  for (const x of [24, 48]) {
    model.begin();
    session.hold(new Set([C1]));
    model.update(move(C1, x));
    await d.settle();
    if (x === 24) model.end("Move");
  }
  await d.settle();
  assert.deepEqual([...new Set(taken.map(String))], [C1]);
  model.end("Move");
  await d.settle();
  assert.equal(d.other.taken().size, 0);
});

test("an edit ended in the turn the next gesture begins is pushed and its card let go while that one is open (#704)", async () => {
  const d = await setup();
  const { model, session } = d.open(d.b1);
  model.begin();
  session.hold(new Set([C1]));
  model.update((b) => (R.card(b, C1)!.text = "typed"));
  await d.settle();
  // a press on another card straight out of an edit
  model.end("Edit Card");
  model.begin();
  session.hold(new Set([C2]));
  model.update(move(C2, 504));
  await d.settle();
  await d.settle();
  assert.deepEqual([...d.other.taken()], [C2]);
  const there = new Store({ ...emptyState(), server: d.store.state.server, space: d.store.state.space, secret: d.store.state.secret });
  await new SyncEngine(there, { transport: () => new FakeTransport(d.transport.server), now: d.clock.now }).sync();
  assert.equal(R.card(there.board(d.b1), C1)!.text, "typed");
  assert.equal(xOf(there, d.b1, C2), 480);
  model.end("Move");
  await d.settle();
  assert.equal(d.other.taken().size, 0);
  assert.equal(model.undos.length, 2);
});

test("a drop that waited for a sync under way is pushed while the next gesture is open, without what that one holds, and then let go (#704)", async () => {
  const d = await setup();
  const { model, session, binding } = d.open(d.b1), two = d.open(d.b2);
  let go = () => {};
  const first = new Promise<void>((r) => (go = r));
  d.transport.beforePush = () => first;
  two.model.perform("Color", (b) => R.setColor(b, new Set([C3]), 3));
  model.begin();
  session.hold(new Set([C1]));
  model.update(move(C1, 24));
  model.end("Move");
  model.begin();
  session.hold(new Set([C2]));
  model.update(move(C2, 504));
  binding.flush();
  go();
  await d.settle();
  await d.settle();
  const there = new Store({ ...emptyState(), server: d.store.state.server, space: d.store.state.space, secret: d.store.state.secret });
  await new SyncEngine(there, { transport: () => new FakeTransport(d.transport.server), now: d.clock.now }).sync();
  assert.deepEqual([xOf(there, d.b1, C1), xOf(there, d.b1, C2)], [24, 480]);
  assert.deepEqual([...d.other.taken()], [C2]);
  assert.equal(d.engine.holdBack(), true);
  model.end("Move");
  await d.settle();
  assert.equal(xOf(d.store, d.b1, C2), 504);
  assert.equal(d.other.taken().size, 0);
});

/** `d`'s board `b1` open, a sync under way that waits at its push until `go`, and what the server has of the board. */
async function midSync(d: Awaited<ReturnType<typeof setup>>, one = d.open(d.b1)) {
  const two = d.open(d.b2);
  let go = () => {};
  const first = new Promise<void>((r) => (go = r));
  d.transport.beforePush = () => first;
  two.model.perform("Color", (b) => R.setColor(b, new Set([C3]), 3));
  const there = async () => {
    const store = new Store({ ...emptyState(), server: d.store.state.server, space: d.store.state.space, secret: d.store.state.secret });
    await new SyncEngine(store, { transport: () => new FakeTransport(d.transport.server), now: d.clock.now }).sync();
    return store.board(d.b1);
  };
  return { ...one, go, there };
}

test("a card dropped into a lane that is dragged at once is pushed with its lane, at the drag's end (#704)", async () => {
  const d = await setup();
  const L = id(0xa1);
  const one = d.open(d.b1);
  one.model.perform("New Lane", (b) => b.lanes.push({ id: L, x: 960, y: 0, w: 480, h: 720, title: "" }));
  await d.settle();
  const { model, session, binding, go, there } = await midSync(d, one);
  model.begin();
  session.hold(new Set([C1]));
  model.update(move(C1, 984));
  model.end("Move");
  model.begin();
  session.hold(new Set([L, C1]));
  model.update((b) => ((R.lane(b, L)!.x = 1440), (R.card(b, C1)!.x = 1464)));
  binding.flush();
  go();
  await d.settle();
  await d.settle();
  const at = (b: Board) => [R.card(b, C1)!.x, R.lane(b, L)!.x];
  assert.deepEqual(at(await there()), [0, 960]);
  assert.deepEqual([...d.other.taken()].sort(), [C1, L].sort());
  model.end("Move Lane");
  await d.settle();
  assert.deepEqual(at(await there()), [1464, 1440]);
  assert.equal(d.other.taken().size, 0);
});

test("a card dropped and opened at once is pushed where it was dropped while its edit is open (#704)", async () => {
  const d = await setup();
  const { model, session, go, there } = await midSync(d);
  model.begin();
  session.hold(new Set([C1]));
  model.update(move(C1, 24));
  model.end("Move");
  model.begin();
  session.hold(new Set([C1]));
  go();
  await d.settle();
  await d.settle();
  assert.equal(R.card(await there(), C1)!.x, 24);
  assert.deepEqual([...d.other.taken()], [C1]);
  model.end("Edit Card");
  await d.settle();
  assert.equal(d.other.taken().size, 0);
});

test("tick releases holds that no gesture or finish explains, on the second idle tick", async () => {
  const d = await setup();
  const { model, session } = d.open(d.b1);
  model.begin();
  session.hold(new Set([C1]));
  for (let i = 0; i < 3; i++) d.collab.tick();
  assert.equal(d.live.mine.size, 1);
  model.cancel();
  await d.settle();
  d.live.hold(new Set([C2]));
  d.collab.tick();
  assert.equal(d.live.mine.size, 1);
  d.collab.tick();
  assert.equal(d.live.mine.size, 0);
});

test("holdBack is true during a gesture that asked for a hold, the relay gone too, as someone else may hold it by then", async () => {
  const d = await setup();
  const { model, session } = d.open(d.b1);
  assert.equal(d.engine.holdBack(), false);
  d.live.hold(new Set([C2]));
  assert.equal(d.engine.holdBack(), false);
  d.live.release();
  model.begin();
  assert.equal(d.engine.holdBack(), false);
  session.hold(new Set([C1]));
  assert.equal(d.engine.holdBack(), true);
  d.relay.kick(d.relay.sockets[0], 1006);
  await d.relay.run();
  assert.equal(d.live.connected, false);
  assert.equal(d.engine.holdBack(), true);
  model.end("Move");
  assert.equal(d.engine.holdBack(), false);
});

test("an edit ending a gesture that held nothing counts as an edit outside a gesture", async () => {
  const d = await setup();
  const { model } = d.open(d.b1);
  const before = d.pushes();
  model.begin();
  model.update((b) => R.setColor(b, new Set([C1]), 5));
  model.end("Color");
  await d.settle();
  assert.equal(colorOf(d.store, d.b1, C1), 5);
  assert.equal(d.pushes(), before + 1);
  assert.deepEqual(Object.fromEntries(d.other.overlay(d.b1)), { [C1]: { color: 5 } });
});

test("holdBack is false without a live layer", async () => {
  const d = await setup();
  const { model } = d.open(d.b1);
  d.group.live = null;
  model.begin();
  assert.equal(d.engine.holdBack(), false);
});

test("a gesture that held nothing after one that held counts as an edit outside a gesture", async () => {
  const d = await setup();
  const { model, session } = d.open(d.b1);
  model.begin();
  session.hold(new Set([C1]));
  model.update(move(C1, 72));
  model.end("Move");
  await d.settle();
  const before = d.pushes();
  model.begin();
  model.update((b) => R.setColor(b, new Set([C2]), 5));
  model.end("Color");
  d.clock.advance(200);
  await d.settle();
  assert.equal(d.pushes(), before + 1);
  assert.deepEqual(d.other.overlay(d.b1).get(C2), { color: 5 });
});

test("a closed board no longer counts as busy, and the others still do", async () => {
  const d = await setup();
  const one = d.open(d.b1), two = d.open(d.b2);
  one.model.begin();
  one.session.close();
  assert.equal(d.collab.busy, false);
  two.model.begin();
  assert.equal(d.collab.busy, true);
});

test("a card held here stays as typed here, what others did to it unawares beside it once the edit ends", async () => {
  for (const [what, edit, beside] of [["typed", { fields: { text: "theirs" } }, [["copy", "theirs"]]], ["deleted", { deleted: "card" }, []]] as const) {
    for (const typed of [false, true]) {
      const d = await setup();
      const e = await editing(d);
      if (typed) e.type("t mine");
      await elsewhere(d, (s) => s.apply({ [C1]: edit }));
      await d.engine.sync();
      await d.settle();
      assert.equal(e.ended, false, what);
      e.type("t mine on");
      e.model.end("Edit Card");
      await d.settle();
      await d.engine.sync();
      assert.deepEqual(await elsewhere(d), [["C1", "t mine on"], ...beside], `${what}, ${typed ? "" : "nothing "}typed here`);
    }
  }
});

test("a card changed while this device was away is not this one's, though it asks for its hold again first", async () => {
  const d = await setup();
  const e = await editing(d);
  d.transport.online = false;
  d.relay.kick(d.relay.sockets[0], 1006);
  await d.relay.run();
  e.type("t mine");
  await elsewhere(d, (s) => s.apply({ [C1]: { fields: { text: "theirs" } } }));
  d.live.check(true);
  await d.relay.run();
  d.transport.online = true;
  await d.engine.retryNow();
  await d.settle();
  assert.equal(e.ended, true);
  await d.engine.sync();
  assert.deepEqual(await elsewhere(d), [["C1", "theirs"], ["copy", "t mine"]]);
});

test("an edit open while the app is out of sight is pushed only once it has its hold back", async () => {
  const d = await setup();
  const e = await editing(d);
  const before = d.pushes();
  d.live.close();
  await d.relay.run();
  e.type("t mine");
  assert.equal(d.engine.holdBack(), true);
  await d.engine.sync();
  d.live.connect();
  await d.settle();
  assert.deepEqual([...d.other.taken()], [C1]);
  assert.equal(e.ended, false);
  assert.equal(d.pushes(), before);
});

/** `d` typing "t mine" into C1, and what the other device's overlay said of C1 as each `pushed` reached it. */
async function typingWatched(d: Awaited<ReturnType<typeof setup>>) {
  const e = await editing(d);
  d.clock.advance(30);
  e.type("t mine");
  await d.relay.run();
  d.clock.advance(200);
  assert.deepEqual(d.other.overlay(d.b1).get(C1), { text: "t mine" });
  const told: unknown[] = [];
  d.other.onPushed = (_, extra) => told.push({ shown: d.other.overlay(d.b1).get(C1), records: extra?.records.length });
  return { e, told };
}

test("text typed as the app is hidden is pushed and told to others before the live layer closes, their overlay showing it until then", async () => {
  const d = await setup();
  const { e, told } = await typingWatched(d);
  e.model.end("Edit");
  d.collab.hidden();
  // the hold is not let go before the push, nor the socket closed
  assert.deepEqual([d.live.connected, d.live.mine.size], [true, 1]);
  await d.settle();
  await d.settle();
  assert.deepEqual(told, [{ shown: { text: "t mine" }, records: 1 }]);
  assert.equal(d.live.connected, false);
  assert.deepEqual([d.other.taken().size, d.other.people(d.b1).length], [0, 0]);
  assert.deepEqual(await elsewhere(d), [["C1", "t mine"]]);
});

test("a hidden app whose push is not answered closes its live layer 2 s on, and pushes once when it is", async () => {
  const d = await setup();
  const { e, told } = await typingWatched(d);
  const before = d.pushes();
  let answer = () => {};
  d.transport.beforePush = () => new Promise<void>((r) => (answer = r));
  e.model.end("Edit");
  d.collab.hidden();
  await d.relay.run();
  d.clock.advance(LEAVE_MS - 1);
  assert.equal(d.live.connected, true);
  d.clock.advance(1);
  await d.relay.run();
  assert.equal(d.live.connected, false);
  assert.deepEqual([d.other.taken().size, d.other.people(d.b1).length, told.length], [0, 0, 0]);
  answer();
  await d.settle();
  await d.settle();
  assert.equal(d.pushes(), before + 1);
  assert.deepEqual(await elsewhere(d), [["C1", "t mine"]]);
});

// Android kills Chrome tens of ms after its page is hidden: what was sealed had reached the server, the push after it
// failed as the browser died, and the page let go of the card before it was dead itself
test("a page whose push fails as it is hidden leaves with its card held, on which the others pull", async () => {
  const d = await setup(), { e } = await typingWatched(d);
  let pulls = 0;
  d.other.onLeft = () => pulls++;
  d.transport.online = false;
  e.model.end("Edit");
  d.collab.hidden();
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 1)).then(d.settle);
  assert.deepEqual([d.live.connected, d.live.mine.size, d.other.taken().size], [false, 0, 0]);
  d.clock.advance(150);
  assert.equal(pulls, 1);
});

test("a page shown again just before it left says then what it let go of", async () => {
  const d = await setup(), { e } = await typingWatched(d), { live } = d, announce = live.sendPushed.bind(live);
  let sent = () => {};
  live.sendPushed = (p) => (live.out = new Promise<void>((r) => (sent = r)), announce(p));
  e.model.end("Edit");
  d.collab.hidden();
  for (let i = 0; i < 20 && live.mine.size; i++) await new Promise((r) => setTimeout(r, 1));
  assert.deepEqual([live.connected, live.mine.size, d.other.taken().size], [true, 0, 1]);
  live.connect();
  sent();
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 1)).then(d.settle);
  assert.deepEqual([live.connected, d.other.taken().size], [true, 0]);
});

test("an app shown again before its push is answered keeps its live layer, and one hidden with nothing to push closes it at once", async () => {
  const d = await setup();
  const { e, told } = await typingWatched(d);
  let answer = () => {};
  d.transport.beforePush = () => new Promise<void>((r) => (answer = r));
  e.model.end("Edit");
  d.collab.hidden();
  d.live.connect();
  await d.relay.run();
  answer();
  await d.settle();
  await d.settle();
  d.clock.advance(LEAVE_MS);
  assert.equal(d.live.connected, true);
  assert.equal(told.length, 1);
  d.collab.hidden();
  assert.equal(d.live.connected, false);
});

test("a card another device took while the app was out of sight ends this one's edit alone", async () => {
  const d = await setup();
  const e = await editing(d);
  d.live.close();
  await d.relay.run();
  e.type("t mine");
  d.other.hold([C1]);
  await d.relay.run();
  await d.engine.sync();
  d.live.connect();
  await d.settle();
  assert.equal(e.ended, true);
  await d.engine.sync();
  assert.deepEqual(await elsewhere(d), [["C1", "t"], ["copy", "t mine"]]);
});

test("what another was seen to finish stays while an edit is open here, and gives way to the merge at its end", async () => {
  const d = await setup();
  const C4 = id(0xc4);
  const { model, session } = d.open(d.b1);
  d.store.onChange = (_, remote) => remote && [...d.collab.sessions].forEach((s) => (s.binding as Binding).pull());
  model.begin();
  session.hold([C1]);
  await d.settle();
  const shown = () => overlaid(model.board, session.overlay()).cards.map((c) => [c.id, c.text, c.x]);
  /** Bo does `live` to `cid` in a gesture seen here, and `edit` is what his push brings. */
  const bo = async (cid: string, live: LiveItem, edit: Edit, saw: unknown[][]) => {
    d.other.hold([cid]);
    d.other.sendLive(d.b1, { [cid]: live });
    await d.relay.run();
    d.clock.advance(1000);
    assert.deepEqual(shown(), saw, "while he does it");
    await elsewhere(d, (s) => s.apply({ [cid]: edit }));
    await d.engine.sync();
    d.other.release();
    await d.settle();
    d.clock.advance(5000);
    assert.equal(d.live.overlay(d.b1).size, 0);
    assert.deepEqual(shown(), saw, "once he is done");
  };
  await bo(C2, { text: "th" }, { fields: { text: "th" } }, [[C1, "t", 0], [C2, "th", 480]]);
  await bo(C2, { pos: [960, 0] }, { fields: { pos: [960, 0] } }, [[C1, "t", 0], [C2, "th", 960]]);
  await bo(C4, { kind: "card", pos: [0, 480], text: "new" }, { fields: { ...cardRecord({ ...card(C4, 0), text: "new" }, d.b1, "z") } }, [[C1, "t", 0], [C2, "th", 960], [C4, "new", 0]]);
  await bo(C2, { gone: true }, { deleted: "card" }, [[C1, "t", 0], [C4, "new", 0]]);
  // a card he changed unseen waits
  await elsewhere(d, (s) => s.apply({ [C3]: { fields: { ...cardRecord(card(C3, 0), d.b1, "zz") } } }));
  await d.engine.sync();
  assert.deepEqual(shown(), [[C1, "t", 0], [C4, "new", 0]]);
  model.update((b) => (R.card(b, C1)!.text = "t mine"));
  model.end("Edit Card");
  assert.deepEqual(shown(), [[C1, "t mine", 0], [C4, "new", 0], [C3, "t", 0]]);
  model.update((b) => (R.card(b, C4)!.text = "newer"));
  assert.deepEqual(shown()[1], [C4, "newer", 0]);
});

test("a card taken here as its other holder finished it follows this device's hand", async () => {
  const d = await setup();
  const { model, session } = d.open(d.b1);
  const x = () => R.card(overlaid(model.board, session.overlay()), C2)!.x;
  d.store.onChange = (_, remote) => remote && [...d.collab.sessions].forEach((s) => (s.binding as Binding).pull());
  d.other.hold([C2]);
  d.other.sendLive(d.b1, { [C2]: { pos: [960, 0] } });
  await d.relay.run();
  d.clock.advance(1000);
  assert.equal(x(), 960);
  d.other.release();
  await elsewhere(d, (s) => s.apply({ [C2]: { fields: { pos: [960, 0] } } }));
  model.begin();
  session.hold([C2]);
  model.update(move(C2, 720));
  await d.engine.sync();
  await d.settle();
  assert.equal(x(), 720);
});

test("the binding sees a card another is making, which is not on the board yet", async () => {
  const d = await setup(), C4 = id(0xc4);
  const { model, binding } = d.open(d.b1);
  d.other.hold([C4]);
  d.other.sendLive(d.b1, { [C4]: { kind: "card", pos: [0, 480], text: "new" } });
  await d.relay.run();
  d.clock.advance(1000);
  assert.deepEqual(binding.shown().cards.map((c) => c.id), [C1, C2, C4]);
  assert.equal(R.card(model.board, C4), undefined);
});

test("a card just opened is held with its caret, so that others have it before anything is typed", () => {
  const app = new App({ cards: [{ id: "a", x: 0, y: 0, w: 240, text: "a", color: 1 }], lanes: [] }, fakePorts);
  let sent: unknown;
  app.hold = () => void (sent = app.caret());
  app.beginEdit("a");
  assert.deepEqual(sent, { id: "a", back: false, at: 1 });
});

test("a drag cancelled by Esc lets go of its card on the other device too", async () => {
  const d = await setup();
  const a = new App(d.store.board(d.b1), fakePorts);
  const binding = new Binding(d.store, a.model, d.b1, () => {}), session = d.collab.open(d.b1, a.model, binding);
  a.space = session;
  a.model.onChange = () => (binding.changed(), session.edited());
  const p = a.view.toScreen({ x: 100, y: 10 }), mouse = new Mouse(a);
  mouse.down({ ...p, shiftKey: false, altKey: false }, 0);
  mouse.move({ x: p.x + 96, y: p.y + 96 });
  await d.settle();
  assert.deepEqual([...d.other.taken()], [C1]);
  assert.ok(d.other.overlay(d.b1).has(C1));
  perform(a, "escape", mouse);
  await d.settle();
  await d.settle();
  assert.deepEqual([d.other.taken().size, d.other.overlay(d.b1).size, xOf(d.store, d.b1, C1)], [0, 0, 0]);
});

test("a card typed in as its page goes is sent under its hold, and one that stays is written on with no copy", async () => {
  const d = await setup(), e = await editing(d), { onChange } = d.store;
  d.store.onChange = (boards, remote) => {
    if (!remote) d.engine.changed();
    onChange(boards, remote);
  };
  const before = d.pushes();
  e.type("t mine");
  for (let i = 0; i < 200 && !d.engine.ready; i++) await new Promise((r) => setTimeout(r, 1));
  assert.ok(d.engine.ready, "sealed");
  assert.equal(d.pushes(), before, "held");
  d.engine.leave();
  assert.deepEqual(await elsewhere(d), [["C1", "t mine"]]);
  await d.settle();
  assert.equal(e.ended, false);
  e.type("t mine, more");
  e.model.end("Edit");
  await d.settle();
  await d.settle();
  assert.deepEqual(await elsewhere(d), [["C1", "t mine, more"]]);
});

/** `d`'s device types in C1, sends it as its page may go, by `leave`, and has what `then` does before Done or with it.
 * What the other is told: the text it shows as each `pushed` comes, and the versions. */
async function leftOnce(then: { early?: "taken" | "lost" | "answer lost" | "refused" | "late" | "taken late"; polls?: boolean; more?: boolean; hidden?: boolean }) {
  const d = await setup(), { e } = await typingWatched(d), { onChange } = d.store, leave = d.transport.leave.bind(d.transport);
  const told: number[] = [], shown: unknown[] = [];
  d.other.onPushed = (version, extra) => void (told.push(version), shown.push([d.other.overlay(d.b1).get(C1)?.text, extra?.records.map((r) => [r.id, r.version])]));
  d.store.onChange = (boards, remote) => {
    if (!remote) d.engine.changed();
    onChange(boards, remote);
  };
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 2)).then(d.settle);
  };
  let answer = () => {};
  if (then.early === "lost") d.transport.leave = async () => Promise.reject(new Error("lost"));
  if (then.early === "answer lost") d.transport.leave = async (...args) => (await leave(...args), Promise.reject(new Error("lost")));
  if (then.early === "late") d.transport.leave = async (...args) => (await leave(...args), new Promise<void>((r) => (answer = r)));
  if (then.early === "taken late") d.transport.leave = async (...args) => (await new Promise<void>((r) => (answer = r)), leave(...args));
  d.engine.changed();
  for (let i = 0; i < 200 && !d.engine.ready; i++) await new Promise((r) => setTimeout(r, 1));
  assert.ok(d.engine.ready, "sealed");
  if (then.early === "refused") await elsewhere(d, (s) => s.apply({ [C1]: { fields: { color: 5 } } }));
  const taken = d.transport.server.version + 1;
  d.engine.leave(false);
  if (!then.early?.endsWith("late")) await settle();
  const early = [...told];
  if (then.polls !== false) await d.engine.sync();
  await settle();
  const polled = [...told];
  if (then.more) e.type("t mine, more");
  e.model.end("Edit");
  if (then.hidden) {
    d.collab.hidden();
    d.live.connect();
  }
  await settle();
  answer();
  await settle();
  clearTimeout(d.engine.timer);
  assert.deepEqual([d.live.connected, d.live.mine.size, d.other.taken().size, d.store.pending().length], [true, 0, 0, 0]);
  return { taken, early, polled, told, shown };
}

// the others drew the card from its live text alone, which the hold's end took away with nothing to push (#871)
for (const hidden of [false, true]) test(`what went as the ${hidden ? "page was hidden and shown again" : "window lost the focus"} is told to the others once, before the hold ends`, async () => {
  const { taken, early, told, shown } = await leftOnce({ hidden });
  assert.deepEqual([early, told], [[taken], [taken]]);
  assert.deepEqual(shown, [["t mine", [[C1, taken]]]]);
});

test("what went early is told once however late its answer, and not as taken where it was not", async () => {
  for (const early of ["late", "answer lost"] as const) {
    const { taken, polled, told } = await leftOnce({ early });
    assert.deepEqual([polled, told], [[taken], [taken]], early);
  }
  // the edit's end pushes beside it
  for (const early of ["late", "taken late"] as const) {
    const { taken, polled, told } = await leftOnce({ early, polls: false });
    assert.deepEqual([polled, told], [[], [taken]], early);
  }
  for (const early of ["lost", "refused"] as const) {
    const { polled, told } = await leftOnce({ early });
    assert.deepEqual([polled, told.length], [[], 1], early);
  }
  const { taken, told } = await leftOnce({ more: true });
  assert.deepEqual(told, [taken, taken + 1]);
});
