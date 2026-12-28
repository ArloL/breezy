import { test } from "node:test";
import assert from "node:assert/strict";
import { Spaces } from "../sync/spaces.ts";
import type { Group } from "../sync/spaces.ts";
import { Store } from "../sync/store.ts";
import { MemoryStorage } from "./helpers/storage.ts";
import { FakeServer, FakeTransport, SERVER, device, mulberry } from "./helpers/fake-server.ts";
import { TransportError } from "../sync/engine.ts";
import { FakeRelay } from "./helpers/fake-relay.ts";
import { newID } from "../rules.ts";
import { changes } from "../sync/records.ts";
import * as R from "../rules.ts";
import type { Card } from "../types.ts";
import type { StoreState } from "../sync/store.ts";

const SECRET = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const card = (id: string, text: string): Card => ({ id, x: 0, y: 0, w: 240, text, color: 1 });

/** A fake server per space, made on first use. */
function servers() {
  const all = new Map<string | null, FakeServer>();
  const server = (space: string | null) => all.get(space) ?? all.set(space, new FakeServer()).get(space)!;
  return { server, transport: (state: StoreState) => new FakeTransport(server(state.space)) };
}

test("a store from before spaces becomes its space", async () => {
  const old = new Store();
  old.startSyncing(SERVER);
  const id = old.createBoard("Plans");
  old.advance(7);
  const storage = new MemoryStorage({ space: old.state });
  const spaces = await Spaces.open(storage);
  assert.equal(storage.data.has("space"), false);
  assert.deepEqual(storage.data.get(`space:${old.state.space}`), old.state);
  assert.equal(spaces.spaces.length, 1);
  assert.equal(spaces.spaces[0].store.state.cursor, 7);
  assert.equal(spaces.groupOf(id), spaces.spaces[0]);
  assert.deepEqual(spaces.local.store.boards(), []);
  assert.equal(spaces.fresh, false);
});

test("a store that never synced becomes On this device", async () => {
  const old = new Store();
  old.createBoard("Plans");
  const spaces = await Spaces.open(new MemoryStorage({ space: old.state }));
  assert.deepEqual(spaces.spaces, []);
  assert.deepEqual(spaces.local.store.boards().map((b) => b.title), ["Plans"]);
  assert.equal(spaces.local.name, "On this device");
});

test("an interrupted migration runs again", async () => {
  const old = new Store();
  old.startSyncing(SERVER);
  old.createBoard("Plans");
  const spaces = await Spaces.open(new MemoryStorage({ space: old.state, [`space:${old.state.space}`]: old.state }));
  assert.equal(spaces.spaces.length, 1);
  assert.deepEqual(spaces.spaces[0].store.boards().map((b) => b.title), ["Plans"]);
});

test("an old store reappearing does not overwrite the migrated group", async () => {
  const old = new Store();
  old.createBoard("Old");
  const now = new Store();
  now.createBoard("New");
  const storage = new MemoryStorage({ space: old.state, local: now.state });
  const spaces = await Spaces.open(storage);
  assert.deepEqual(spaces.local.store.boards().map((b) => b.title), ["New"]);
  assert.equal((await storage.loadAll()).space, undefined);
});

test("spaces number-aware sort by name", async () => {
  const spaces = await Spaces.open(new MemoryStorage());
  spaces.newSpace(SERVER, "Space 10");
  spaces.newSpace(SERVER, "Space 2");
  assert.deepEqual(spaces.groups().map((g) => g.name), ["On this device", "Space 2", "Space 10"]);
});

test("spaces named alike but for case go by space id", async () => {
  for (let i = 0; i < 20; i++) {
    const spaces = await Spaces.open(new MemoryStorage());
    const a = spaces.newSpace(SERVER, "abe"), b = spaces.newSpace(SERVER, "Abe");
    assert.deepEqual(spaces.groups().slice(1).map((g) => g.space), [a.space, b.space].sort());
  }
});

test("a device with nothing stored is fresh", async () => {
  assert.equal((await Spaces.open(new MemoryStorage())).fresh, true);
});

test("groups come On this device first, then spaces by name", async () => {
  const storage = new MemoryStorage();
  const spaces = await Spaces.open(storage);
  const zed = spaces.newSpace(SERVER, "Zed");
  const abe = spaces.newSpace(SERVER, "Abe");
  assert.deepEqual(spaces.groups().map((g) => g.name), ["On this device", "Abe", "Zed"]);
  const id = zed.store.createBoard("Plans");
  assert.equal(spaces.groupOf(id), zed);
  assert.equal(spaces.groupFor(abe.space!), abe);
  await spaces.flushAll();
  const again = await Spaces.open(storage);
  assert.deepEqual(again.groups().map((g) => g.name), ["On this device", "Abe", "Zed"]);
  assert.equal(again.lastServer, SERVER);
});

test("joining a space already joined gives its group", async () => {
  const spaces = await Spaces.open(new MemoryStorage());
  const invite = { server: SERVER, space: newID(), secret: SECRET, name: "Ours" };
  const g = spaces.join(invite);
  assert.equal(g.name, "Ours");
  assert.equal(spaces.join(invite), g);
  assert.equal(spaces.spaces.length, 1);
});

test("leaving removes the space's key for good", async () => {
  const storage = new MemoryStorage();
  const spaces = await Spaces.open(storage);
  const g = spaces.newSpace(SERVER, "Work");
  g.store.createBoard("Plans");
  await spaces.leave(g);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(storage.data.has(g.key), false);
  assert.deepEqual(spaces.spaces, []);
  assert.deepEqual((await Spaces.open(storage)).spaces, []);
});

test("stopping saves what is pending, then nothing more", async () => {
  const storage = new MemoryStorage();
  const spaces = await Spaces.open(storage);
  const id = spaces.local.store.createBoard("Plans");
  await spaces.stop();
  assert.equal(new Store(storage.data.get("local") as StoreState).title(id), "Plans");
  spaces.local.store.renameBoard(id, "Later");
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(new Store(storage.data.get("local") as StoreState).title(id), "Plans");
});

test("paused, the spaces save and sync nothing; resumed, they save what changed meanwhile and sync again", async () => {
  const { server, transport } = servers();
  const storage = new MemoryStorage();
  const spaces = await Spaces.open(storage, { transport });
  const g = spaces.newSpace(SERVER, "Work");
  await g.engine.sync();
  await spaces.flushAll();
  spaces.pause();
  const id = g.store.createBoard("Plans");
  await g.engine.sync();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(new Store(storage.data.get(g.key) as StoreState).title(id), null);
  const other = device(server(g.space), g.store.invite);
  await other.engine.sync();
  assert.equal(other.store.title(id), null);
  spaces.resume();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(new Store(storage.data.get(g.key) as StoreState).title(id), "Plans");
  await other.engine.sync();
  assert.equal(other.store.title(id), "Plans");
});

test("a space refused before a pause stays stopped after it", async () => {
  const spaces = await Spaces.open(new MemoryStorage());
  const g = spaces.newSpace(SERVER, "Work");
  g.engine.stopped = true;
  spaces.pause();
  spaces.resume();
  assert.equal(g.engine.stopped, true);
});

test("storage holding only the owner's stamp is fresh", async () => {
  assert.equal((await Spaces.open(new MemoryStorage({ owner: "a tab" }))).fresh, true);
});

test("moving a board copies it with new ids and deletes it where it was", async () => {
  const storage = new MemoryStorage();
  const spaces = await Spaces.open(storage);
  const work = spaces.newSpace(SERVER, "Work");
  const lane = { id: "l", x: 0, y: 0, w: 480, h: 720, title: "Doing" };
  const id = work.store.createBoard("Plans", { cards: [card("a", "first"), card("b", "second")], lanes: [lane] });
  for (const p of work.store.pending()) work.store.accepted(p.id, 1, p.record);
  const moved = (await spaces.move(id, spaces.local))!;
  const b = spaces.local.store.board(moved);
  assert.equal(spaces.local.store.title(moved), "Plans");
  assert.deepEqual(b.cards.map((c) => c.text), ["first", "second"]);
  assert.deepEqual(b.lanes.map((l) => l.title), ["Doing"]);
  for (const x of [moved, ...b.cards.map((c) => c.id), ...b.lanes.map((l) => l.id)]) assert.ok(!["a", "b", "l", id].includes(x));
  assert.equal(work.store.title(id), null);
  assert.deepEqual(work.store.pending().map((p) => p.id).sort(), [id, "a", "b", "l"].sort());
  assert.ok((storage.data.get("local") as StoreState).records[moved]);
});

test("a move whose copy can't be saved leaves the board where it was", async () => {
  const storage = new MemoryStorage();
  const spaces = await Spaces.open(storage);
  const work = spaces.newSpace(SERVER, "Work");
  const id = spaces.local.store.createBoard("Plans");
  await spaces.flushAll();
  storage.failing = true;
  assert.equal(await spaces.move(id, work), null);
  assert.equal(spaces.local.store.title(id), "Plans");
  assert.equal(spaces.saveFailed, true);
});

test("boards count as unsaved once a second write fails, are tried again without a change, and a tab that follows hears of it", async () => {
  const storage = new MemoryStorage(), spaces = await Spaces.open(storage), other = await Spaces.open(storage, { following: true }), told: unknown[] = [];
  spaces.onUnsaved = () => told.push(spaces.unsaved);
  const tell = (unsaved: "failing" | null) => other.heard(Object.fromEntries(spaces.groups().map((g) => [g.key, { about: { ...g.about, ...(unsaved && { unsaved }) }, records: {} }])));
  storage.failing = true;
  const id = spaces.local.store.createBoard("Plans");
  await spaces.flushAll();
  assert.equal(spaces.unsaved, null, "one alone may be made good");
  spaces.saveAgain();
  await spaces.flushAll();
  assert.equal(spaces.unsaved, "failing");
  tell(spaces.unsaved);
  assert.equal(other.unsaved, "failing");
  assert.ok(!("unsaved" in other.local.store.state), "it is no part of what is saved");
  storage.failing = false;
  spaces.saveAgain();
  await spaces.flushAll();
  assert.equal(spaces.unsaved, null);
  assert.ok((storage.data.get("local") as StoreState).records[id]);
  tell(spaces.unsaved);
  assert.equal(other.unsaved, null);
  assert.deepEqual(told, ["failing", null]);
});

test("boards that couldn't be read count as unsaved", () => {
  assert.equal(new Spaces(new MemoryStorage(), {}, { readOnly: true }).unsaved, "unread");
});

test("a device in two spaces moving boards ends like each space", async () => {
  const { server, transport } = servers();
  const a = await Spaces.open(new MemoryStorage(), { transport });
  const x = a.newSpace(SERVER, "X");
  const y = a.newSpace(SERVER, "Y");
  for (const [g, t] of [[x, "x"], [y, "y"]] as const) for (let n = 0; n < 3; n++) g.store.createBoard(`${t}${n}`, { cards: [card(newID(), t)], lanes: [] });
  await x.engine.sync();
  await y.engine.sync();
  const b = device(server(x.space), x.store.invite);
  const c = device(server(y.space), y.store.invite);
  await b.engine.sync();
  await c.engine.sync();
  const rnd = mulberry(7);
  const pick = <T>(list: T[]) => list[Math.floor(rnd() * list.length)];
  for (let step = 0; step < 200; step++) {
    const roll = Math.floor(rnd() * 6);
    if (roll === 0) {
      const from = rnd() < 0.5 ? x : y;
      const board = pick(from.store.boards());
      if (board) await a.move(board.id, from === x ? y : x);
    } else if (roll <= 4) {
      await [x.engine, y.engine, b.engine, c.engine][roll - 1].sync();
    } else {
      const d = rnd() < 0.5 ? b : c;
      const row = Math.floor(rnd() * 20) * 24;
      const board = pick(d.store.boards());
      if (board) d.edit(board.id, (bd) => R.addCard(bd, 0, row));
    }
  }
  for (let i = 0; i < 3; i++) for (const e of [x.engine, y.engine, b.engine, c.engine]) await e.sync();
  for (const [g, d] of [[x, b], [y, c]] as const) {
    assert.deepEqual(g.store.pending(), []);
    assert.deepEqual(d.store.pending(), []);
    assert.deepEqual(g.store.boards(), d.store.boards());
    for (const { id } of g.store.boards()) assert.deepEqual(g.store.board(id), d.store.board(id));
  }
});

test("a move while read-only leaves the board where it was", async () => {
  const old = new Store();
  const id = old.createBoard("Plans");
  const spaces = new Spaces(new MemoryStorage(), { local: old.state }, { readOnly: true });
  const work = spaces.newSpace(SERVER, "Work");
  assert.equal(await spaces.move(id, work), null);
  assert.equal(spaces.local.store.title(id), "Plans");
  assert.deepEqual(work.store.boards(), []);
});

async function liveSpaces(srv: ReturnType<typeof servers>, relay: FakeRelay, storage = new MemoryStorage()) {
  return Spaces.open(storage, { transport: srv.transport, socket: () => relay.connect() });
}

/** Lets the live layer of each of `groups` appear, as it needs the space's keys, which take a moment, or 20 ms for none. */
async function settleLive(...groups: Group[]) {
  const wait = () => new Promise((r) => setTimeout(r, 5));
  if (!groups.length) return new Promise((r) => setTimeout(r, 20));
  for (let i = 0; i < 400 && groups.some((g) => !g.live); i++) await wait();
}

test("a device has a name and an id, kept", async () => {
  const storage = new MemoryStorage();
  const spaces = await Spaces.open(storage);
  assert.equal(spaces.me.name, "");
  assert.equal((storage.data.get("me") as { device: string }).device, spaces.me.device);
  await spaces.setName("Ana");
  const again = await Spaces.open(storage);
  assert.deepEqual(again.me, { device: spaces.me.device, name: "Ana" });
});

test("a board and its cards moved into a space are by this device, as it is named then, and by nobody once back among its own", async () => {
  const spaces = await Spaces.open(new MemoryStorage()), work = spaces.newSpace(SERVER, "Work");
  const by = (g: Group, id: string) => [id, ...g.store.board(id).cards.map((c) => c.id)].map((r) => g.store.state.records[r].current.by);
  const id = spaces.local.store.createBoard("Plans", { cards: [card("a", "first")], lanes: [] });
  assert.deepEqual(by(spaces.local, id), [undefined, undefined]);
  await spaces.setName("Ada");
  const there = (await spaces.move(id, work))!;
  assert.deepEqual(by(work, there), ["Ada", "Ada"]);
  await spaces.setName("Ada L.");
  assert.deepEqual(by(work, work.store.createBoard("More", { cards: [card("b", "x")], lanes: [] })), ["Ada L.", "Ada L."]);
  assert.deepEqual(by(work, there), ["Ada", "Ada"]);
  assert.deepEqual(by(spaces.local, (await spaces.move(there, spaces.local))!), [undefined, undefined]);
});

test("what a tab that follows makes and brings back is by the same names once it has the boards", async () => {
  const storage = new MemoryStorage(), first = await Spaces.open(storage);
  await first.setName("Ada");
  const work = first.newSpace(SERVER, "Work"), id = work.store.createBoard("Plans", { cards: [card("a", "first")], lanes: [] });
  // as if someone else had made it
  work.store.state.records.a.current = { ...work.store.state.records.a.current, by: "Ben" };
  for (const p of work.store.pending()) work.store.accepted(p.id, 1, p.record);
  await first.flushAll();
  const second = await Spaces.open(storage, { following: true }), g = second.spaces[0], before = g.store.board(id);
  g.store.apply(changes(before, { cards: [card("n", "new")], lanes: [] }, id, g.store.orders(id)));
  g.store.apply(changes({ cards: [], lanes: [] }, before, id, {}));
  await first.stop();
  second.own(await storage.loadAll());
  assert.deepEqual(["a", "n"].map((r) => g.store.state.records[r].current.by), ["Ben", "Ada"]);
});

test("a relay gives the space a live layer", async () => {
  const srv = servers(), relay = new FakeRelay();
  const spaces = await liveSpaces(srv, relay);
  await spaces.setName("Ana");
  let heard = 0;
  spaces.onLive = () => heard++;
  const g = spaces.newSpace(SERVER, "Work");
  srv.server(g.space).relay = "wss://relay.example/";
  await g.engine.sync();
  await settleLive(g);
  assert.equal(g.live!.relay, "wss://relay.example/");
  assert.equal(g.live!.me.name, "Ana");
  assert.ok(heard >= 1);
  await spaces.setName("Ana Lima");
  assert.equal(g.live!.me.name, "Ana Lima");
  srv.server(g.space).relay = null;
  await g.engine.sync();
  await settleLive();
  assert.equal(g.live, null);
});

test("a space's live layer comes back at launch before any sync", async () => {
  const srv = servers(), relay = new FakeRelay(), storage = new MemoryStorage();
  const spaces = await liveSpaces(srv, relay, storage);
  const g = spaces.newSpace(SERVER, "Work");
  srv.server(g.space).relay = "wss://relay.example/";
  await g.engine.sync();
  await spaces.flushAll();
  const again = await liveSpaces(srv, relay, storage);
  await settleLive(again.spaces[0]);
  assert.equal(again.spaces[0].live?.relay, "wss://relay.example/");
});

test("without a relay there is no live layer", async () => {
  const srv = servers(), relay = new FakeRelay();
  const spaces = await liveSpaces(srv, relay);
  const g = spaces.newSpace(SERVER, "Work");
  await g.engine.sync();
  await settleLive();
  assert.equal(g.live, null);
  const before = g.engine.lastCycle;
  await new Promise((r) => setTimeout(r, 5));
  spaces.syncAll({ polling: true });
  await g.engine.running;
  assert.ok(g.engine.lastCycle > before);
});

test("while live is connected, polling waits 30 s", async () => {
  const srv = servers(), relay = new FakeRelay();
  let now = 1_000_000;
  const spaces = await Spaces.open(new MemoryStorage(), { transport: srv.transport, socket: () => relay.connect(), now: () => now });
  const g = spaces.newSpace(SERVER, "Work");
  srv.server(g.space).relay = "wss://relay.example/";
  await g.engine.sync();
  await settleLive(g);
  g.live!.connect();
  await relay.run();
  assert.ok(g.live!.connected);
  const before = g.engine.lastCycle;
  now += 10_000;
  spaces.syncAll({ polling: true });
  assert.equal(g.engine.running, null);
  now += 21_000;
  spaces.syncAll({ polling: true });
  await g.engine.running;
  assert.ok(g.engine.lastCycle > before);
});

test("while live is connected, a change made during a back-off is pushed by the first poll after it", async () => {
  // feel's nightly of 2026-11-30: a push the server took came back a network error, a delete was made in the back-off,
  // and nothing went out for the 30 s a connected space waits between polls
  const srv = servers(), relay = new FakeRelay();
  let now = 1_000_000, lose = false;
  const transport = (s: StoreState) => {
    const t = srv.transport(s);
    const push = t.push.bind(t);
    t.push = async (...args) => {
      const taken = await push(...args);
      if (lose) throw ((lose = false), new TransportError("unreachable"));
      return taken;
    };
    return t;
  };
  const spaces = await Spaces.open(new MemoryStorage(), { transport, socket: () => relay.connect(), now: () => now });
  const g = spaces.newSpace(SERVER, "Work");
  srv.server(g.space).relay = "wss://relay.example/";
  await g.engine.sync();
  await settleLive(g);
  g.live!.connect();
  await relay.run();
  await g.engine.running;
  const id = g.store.createBoard("Plans");
  lose = true;
  await g.engine.sync();
  assert.equal(g.engine.status.state, "unreachable");
  g.store.deleteBoard(id);
  await g.engine.sync();
  assert.ok(g.store.pending().length);
  now += 10_000;
  spaces.syncAll({ polling: true });
  await g.engine.running;
  assert.deepEqual(g.store.pending(), []);
  assert.equal(g.engine.status.state, "synced");
});

test("within 10 s of the server answering again after minutes, a change made meanwhile is pushed, the relay never having gone", async () => {
  // row F4: sync.php alone hung on 2026-12-20 (#506); the back-off had grown to 60 s, and nothing but time ended it
  const srv = servers(), relay = new FakeRelay();
  let now = 1_000_000, down = false;
  const transport = (s: StoreState) => {
    const t = srv.transport(s);
    if (down) t.failure = "unreachable";
    return t;
  };
  const spaces = await Spaces.open(new MemoryStorage(), { transport, socket: () => relay.connect(), now: () => now });
  const g = spaces.newSpace(SERVER, "Work");
  srv.server(g.space).relay = "wss://relay.example/";
  await g.engine.sync();
  await settleLive(g);
  g.live!.connect();
  await relay.run();
  await g.engine.running;
  /** The app's poll, every 5 s. */
  const poll = async () => {
    now += 5000;
    spaces.syncAll({ polling: true });
    await g.engine.running;
  };
  down = true;
  g.store.createBoard("Plans");
  await g.engine.sync();
  for (let s = 0; s < 200; s += 5) await poll();
  assert.equal(g.engine.status.state, "unreachable");
  down = false;
  let took = 0;
  for (; g.store.pending().length && took < 120; took += 5) await poll();
  assert.ok(took <= 10, `pushed ${took} s after the server answered again`);
});

test("once the server answers again, a relay waiting out its back-off is tried at once", async () => {
  // #523: a connection dead without a word, as on a train; the relay's back-off, up to 30 s, was the last to end
  const srv = servers(), relay = new FakeRelay();
  let now = 1_000_000, down = false;
  const transport = (s: StoreState) => {
    const t = srv.transport(s);
    if (down) t.failure = "unreachable";
    return t;
  };
  const spaces = await Spaces.open(new MemoryStorage(), { transport, socket: () => relay.connect(), now: () => now });
  const g = spaces.newSpace(SERVER, "Work");
  srv.server(g.space).relay = "wss://relay.example/";
  await g.engine.sync();
  await settleLive(g);
  g.live!.connect();
  await relay.run();
  await g.engine.running;
  const poll = async () => {
    now += 5000;
    spaces.syncAll({ polling: true });
    await g.engine.running;
  };
  // its back-off never ends by itself here
  g.live!.schedule = () => {};
  down = true;
  relay.kick(relay.sockets[0]!, 1006);
  await relay.run();
  await poll();
  assert.equal(g.engine.status.state, "unreachable");
  assert.equal(g.live!.connected, false);
  const opened = relay.opened;
  down = false;
  await poll();
  await poll();
  assert.equal(g.engine.status.state, "synced");
  assert.equal(relay.opened, opened + 1);
  await relay.run();
  assert.equal(g.live!.connected, true);
  // a cycle that follows a synced one asks nothing of the relay
  const pings = relay.pings;
  now += 30_000;
  await poll();
  await relay.run();
  assert.equal(relay.opened, opened + 1);
  assert.equal(relay.pings, pings);
});

test("a push is announced, and an announced push is pulled at once", async () => {
  const srv = servers(), relay = new FakeRelay();
  const a = await liveSpaces(srv, relay), b = await liveSpaces(srv, relay);
  const ga = a.newSpace(SERVER, "Work");
  srv.server(ga.space).relay = "wss://relay.example/";
  await ga.engine.sync();
  const gb = b.join(ga.store.invite!);
  await gb.engine.sync();
  await settleLive(ga, gb);
  ga.live!.connect();
  gb.live!.connect();
  await relay.run();
  const id = ga.store.createBoard("Plans");
  await ga.engine.sync();
  await relay.run();
  await gb.engine.running;
  assert.equal(gb.store.title(id), "Plans");
});

test("what a page sent as it ended in mid-card shows at the others within a second, without the old words in between", async () => {
  const srv = servers(), relay = new FakeRelay(), c = newID();
  const a = await liveSpaces(srv, relay), b = await liveSpaces(srv, relay);
  const ga = a.newSpace(SERVER, "Work"), id = ga.store.createBoard("Plans", { cards: [card(c, "at six")], lanes: [] });
  const server = srv.server(ga.space);
  server.relay = "wss://relay.example/";
  await ga.engine.sync();
  const gb = b.join(ga.store.invite!);
  await gb.engine.sync();
  await settleLive(ga, gb);
  ga.live!.connect();
  gb.live!.connect();
  await relay.run();
  gb.live!.setPresence({ board: id, selection: [] });
  await relay.run();
  await Promise.all([ga.engine.running, gb.engine.running]);
  ga.engine.holdBack = () => true;
  ga.live!.hold([c]);
  const ready = new Promise<void>((r) => (ga.engine.onReady = () => ga.engine.ready && r()));
  ga.store.apply(changes(ga.store.board(id), { cards: [card(c, "no, at seven")], lanes: [] }, id, ga.store.orders(id)));
  ga.live!.sendLive(id, { [c]: { text: "no, at seven" } });
  await ready;
  await relay.run();
  const seen = new Set<unknown>();
  const see = () => seen.add(gb.live!.overlay(id).get(c)?.text ?? gb.store.board(id).cards[0].text);
  b.onLive = b.onChange = see;
  see();
  ga.engine.leave();
  ga.engine.stopped = true;
  ga.live!.close();
  await relay.run();
  for (let i = 0; i < 100 && gb.store.board(id).cards[0].text !== "no, at seven"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(gb.store.board(id).cards[0].text, "no, at seven");
  assert.deepEqual([...seen], ["no, at seven"]);
  gb.live!.close();
});

test("leaving a space closes its live layer", async () => {
  const srv = servers(), relay = new FakeRelay();
  const spaces = await liveSpaces(srv, relay);
  const g = spaces.newSpace(SERVER, "Work");
  srv.server(g.space).relay = "wss://relay.example/";
  await g.engine.sync();
  await settleLive(g);
  g.live!.connect();
  await relay.run();
  await spaces.leave(g);
  await relay.run();
  assert.equal(relay.sockets.length, 0);
});

test("a push sent again after its answer was lost, refused as held, is announced as if new", async () => {
  // feel's nightly of 2026-11-30: b took a's card only at its own poll, as the push a sent again was refused
  const srv = servers(), relay = new FakeRelay();
  let now = 1_000_000, lose = false;
  const transport = (s: StoreState) => {
    const t = srv.transport(s);
    const push = t.push.bind(t);
    t.push = async (...args) => {
      const taken = await push(...args);
      if (lose) throw ((lose = false), new TransportError("unreachable"));
      return taken;
    };
    return t;
  };
  const a = await Spaces.open(new MemoryStorage(), { transport, socket: () => relay.connect(), now: () => now });
  const b = await liveSpaces(srv, relay);
  const ga = a.newSpace(SERVER, "Work");
  const server = srv.server(ga.space);
  server.relay = "wss://relay.example/";
  await ga.engine.sync();
  const gb = b.join(ga.store.invite!);
  await gb.engine.sync();
  await settleLive(ga, gb);
  ga.live!.connect();
  gb.live!.connect();
  await relay.run();
  await Promise.all([ga.engine.running, gb.engine.running]);
  const id = ga.store.createBoard("Plans");
  lose = true;
  await ga.engine.sync();
  assert.equal(ga.engine.status.state, "unreachable");
  await relay.run();
  assert.equal(gb.store.title(id), null);
  const seen: number[] = [];
  const pull = server.pull.bind(server);
  server.pull = (since) => (seen.push(since), pull(since));
  now += 10_000;
  await ga.engine.sync();
  assert.equal(ga.engine.status.state, "synced");
  await relay.run();
  await gb.engine.running;
  assert.equal(gb.store.title(id), "Plans");
  assert.deepEqual(seen, []);
});

test("a push refused for another device's record is not announced", async () => {
  const srv = servers(), relay = new FakeRelay();
  const a = await liveSpaces(srv, relay), b = await liveSpaces(srv, relay);
  const ga = a.newSpace(SERVER, "Work");
  srv.server(ga.space).relay = "wss://relay.example/";
  const id = ga.store.createBoard("Plans");
  await ga.engine.sync();
  const gb = b.join(ga.store.invite!);
  await gb.engine.sync();
  await settleLive(ga, gb);
  ga.live!.connect();
  gb.live!.connect();
  await relay.run();
  await Promise.all([ga.engine.running, gb.engine.running]);
  const out: string[] = [];
  a.onSyncNote = (_, what) => void out.push(what);
  gb.live!.close();
  await relay.run();
  gb.store.renameBoard(id, "Ideas");
  await gb.engine.sync();
  ga.store.renameBoard(id, "Notes");
  await ga.engine.sync();
  assert.equal(ga.store.title(id), "Ideas");
  assert.ok(out.includes("pushed"));
  assert.ok(!out.includes("relay pushed out"));
});

test("an announced push with its records is taken without a request, and with a gap is pulled", async () => {
  const srv = servers(), relay = new FakeRelay();
  const a = await liveSpaces(srv, relay), b = await liveSpaces(srv, relay);
  const ga = a.newSpace(SERVER, "Work");
  const server = srv.server(ga.space);
  server.relay = "wss://relay.example/";
  await ga.engine.sync();
  const gb = b.join(ga.store.invite!);
  await gb.engine.sync();
  await settleLive(ga, gb);
  ga.live!.connect();
  gb.live!.connect();
  await relay.run();
  // the welcomes' catch-up syncs, which would otherwise pull while the test counts pulls
  await Promise.all([ga.engine.running, gb.engine.running]);
  const id = ga.store.createBoard("Plans");
  const seen: number[] = [];
  const pull = server.pull.bind(server);
  server.pull = (since) => (seen.push(since), pull(since));
  await ga.engine.sync();
  await relay.run();
  await gb.engine.running;
  assert.equal(gb.store.title(id), "Plans");
  assert.deepEqual(seen, []);
  gb.live!.close();
  await relay.run();
  const id2 = ga.store.createBoard("More");
  await ga.engine.sync();
  await relay.run();
  const id3 = ga.store.createBoard("Later");
  gb.live!.connect();
  await relay.run();
  await ga.engine.sync();
  await relay.run();
  await gb.engine.running;
  assert.equal(gb.store.title(id2), "More");
  assert.equal(gb.store.title(id3), "Later");
  assert.ok(seen.length > 0);
});

for (const arrived of [true, false]) test(`a push under way as another tab gets the boards is neither lost nor doubled, ${arrived ? "its answer lost" : "never having arrived"}`, async () => {
  const srv = servers(), storage = new MemoryStorage();
  const [c1, c2] = [newID(), newID()];
  let hang = false, pushing = () => {};
  const under = new Promise<void>((r) => (pushing = r));
  const a = await Spaces.open(storage, { transport: (s) => {
    const t = srv.transport(s), push = t.push.bind(t);
    t.push = async (...args) => {
      if (!hang) return push(...args);
      if (arrived) await push(...args);
      pushing();
      return new Promise(() => {});
    };
    return t;
  } });
  const ga = a.newSpace(SERVER, "Work"), id = ga.store.createBoard("Plans", { cards: [card(c1, "one")], lanes: [] });
  await ga.engine.sync();
  hang = true;
  ga.store.apply(changes(ga.store.board(id), { cards: [card(c1, "two"), card(c2, "new")], lanes: [] }, id, ga.store.orders(id)));
  void ga.engine.sync();
  await under;
  await a.stop();
  // what the tab left does after is kept nowhere
  ga.store.deleteBoard(id);
  await new Promise((r) => setTimeout(r, 10));

  const b = await Spaces.open(storage, { transport: srv.transport }), gb = b.spaces[0];
  await gb.engine.sync();
  assert.deepEqual([gb.engine.status.state, gb.store.pending()], ["synced", []]);
  const other = (await Spaces.open(new MemoryStorage(), { transport: srv.transport })).join(gb.store.invite!);
  await other.engine.sync();
  for (const g of [gb, other]) assert.deepEqual(g.store.board(id).cards.map((c) => c.text).sort(), ["new", "two"]);
});

test("the tab that goes on with the boards takes the place of the one before at the relay, its holds let go", async () => {
  const srv = servers(), relay = new FakeRelay(), storage = new MemoryStorage();
  const a = await liveSpaces(srv, relay, storage), other = await liveSpaces(srv, relay);
  const ga = a.newSpace(SERVER, "Work");
  srv.server(ga.space).relay = "wss://relay.example/";
  await ga.engine.sync();
  const theirs = other.join(ga.store.invite!);
  await theirs.engine.sync();
  await settleLive(ga, theirs);
  ga.live!.connect();
  theirs.live!.connect();
  await relay.run();
  const before = ga.live!.id!, relays = a.connections();
  assert.deepEqual(relays, { [ga.space!]: before });
  // the relay doesn't hear that it closed
  Object.assign(relay.sockets.find((s) => s.id === before)!, { halfOpen: true, close() {} });
  await a.stop();

  const b = await Spaces.open(storage, { transport: srv.transport, socket: () => relay.connect(), relays }), gb = b.spaces[0];
  await settleLive(gb);
  gb.live!.connect();
  await relay.run();
  assert.deepEqual([...theirs.live!.roster.keys()], [gb.live!.id]);
});
