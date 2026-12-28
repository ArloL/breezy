// Two tabs of one device: one with the boards, the other hearing its news, as their Libraries do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Binding } from "../binding.ts";
import { inHand, Ledger, Said, SAID_MS } from "../follow.ts";
import type { InHand, News } from "../follow.ts";
import { Histories, Model, UNDO_LIMIT } from "../model.ts";
import * as R from "../rules.ts";
import { Spaces } from "../sync/spaces.ts";
import type { StoreState } from "../sync/store.ts";
import type { Card } from "../types.ts";
import { MemoryStorage } from "./helpers/storage.ts";
import { device, FakeServer, FakeTransport, SERVER } from "./helpers/fake-server.ts";

const card = (id: string, y: number, text = id): Card => ({ id, x: 0, y, w: 240, text, color: 1 });

class Tab {
  ledger = new Ledger();
  histories = new Histories();
  spaces: Spaces;

  constructor(spaces: Spaces) {
    this.spaces = spaces;
  }

  noted() {
    return this.spaces.groups().map((g) => ({ key: g.key, about: g.about, records: g.store.state.records }));
  }

  tell(): News | null {
    const news = this.ledger.note(this.noted(), this.histories.boards);
    // as a message is
    return structuredClone(news);
  }

  hear(news: News | null) {
    const heard = this.ledger.hear(news!, this.histories.boards);
    if (heard === "heard") this.spaces.heard(news!.groups, news!.whole);
    return heard;
  }
}

/** A tab with the boards, one of three cards, and one that follows it, both on one storage. */
async function two() {
  const storage = new MemoryStorage(), servers = new Map<string, FakeServer>();
  const transport = (s: StoreState) => new FakeTransport(servers.get(s.space!) ?? servers.set(s.space!, new FakeServer()).get(s.space!)!);
  const a = new Tab(await Spaces.open(storage, { transport })), board = a.spaces.local.store.createBoard("Plans", { cards: [card("a", 0), card("b", 96), card("c", 192)], lanes: [] });
  await a.spaces.flushAll();
  const b = new Tab(await Spaces.open(storage, { transport, following: true }));
  a.ledger.begin();
  a.tell();
  assert.equal(b.hear(structuredClone(a.ledger.whole())), "heard");
  return { storage, a, b, board };
}

test("a tab that follows has what is told, and only what changed is told", async () => {
  const { a, b, board } = await two(), { store } = a.spaces.local;
  assert.equal(a.tell(), null);
  store.apply({ b: { fields: { text: "written" } } });
  const news = a.tell()!;
  assert.deepEqual(Object.keys(news.groups.local!.records), ["b"]);
  const changed: [string[], boolean][] = [];
  b.spaces.onChange = (_g, boards, remote) => changed.push([[...boards], remote]);
  assert.equal(b.hear(news), "heard");
  assert.deepEqual([b.spaces.local.store.board(board), changed], [store.board(board), [[[board], true]]]);
  assert.equal(b.hear(news), "old");
});

test("a tab that missed news says so, and has all with the whole, what is gone from it too", async () => {
  const { a, b, board } = await two(), { store } = a.spaces.local, stray = b.spaces.local.store;
  store.apply({ a: { fields: { text: "one" } } });
  a.tell();
  store.apply({ b: { fields: { text: "two" } } });
  assert.equal(b.hear(a.tell()), "missed");
  // as a tab stolen from has what it could not save
  stray.state.records.x = { base: { kind: "card", board }, version: 1, current: { kind: "card", board } };
  stray.state.records.x.current = stray.state.records.x.base!;
  assert.equal(b.hear(structuredClone(a.ledger.whole())), "heard");
  assert.deepEqual(b.spaces.local.store.board(board), store.board(board));
});

test("a tab that follows saves nothing and pushes nothing, whatever is changed in it", async () => {
  const { storage, a, b, board } = await two(), before = storage.data.get("local");
  const g = a.spaces.newSpace(SERVER, "Work");
  await g.engine.sync();
  const shared = g.store.createBoard("Shared");
  await g.engine.sync();
  await a.spaces.flushAll();
  b.hear(a.tell());
  const theirs = b.spaces.groupFor(g.space!)!, saved = storage.data.get(g.key);
  b.spaces.local.store.renameBoard(board, "Lost?");
  theirs.store.renameBoard(shared, "Lost?");
  await theirs.engine.sync();
  await b.spaces.flushAll();
  assert.deepEqual([storage.data.get("local"), storage.data.get(g.key)], [before, saved]);
  await g.engine.sync();
  assert.equal(g.store.title(shared), "Shared");
});

test("a tab that follows works out nothing as new itself, has what it is told, or was saved once it has the boards, and makes cards by the name told to it", async () => {
  const { storage, a, b } = await two();
  await a.spaces.setName("Ada");
  b.spaces.heardName("Ada");
  const g = a.spaces.newSpace(SERVER, "Work"), id = g.store.createBoard("Shared");
  b.hear(a.tell());
  const theirs = b.spaces.groupFor(g.space!)!, made = { kind: "card", board: id, text: "x" };
  g.store.merge(["c", "d"].map((c, i) => ({ id: c, version: i + 1, record: { ...made, by: "Ben" } })));
  const news = a.tell()!, told = news.groups[g.key]!;
  // from a tab that doesn't say, as one of before
  b.spaces.heard({ [g.key]: { about: { ...told.about, unseen: {} }, records: told.records } });
  assert.deepEqual([g.store.newCards(id), theirs.store.board(id).cards.length, theirs.store.state.unseen], [["c", "d"], 2, {}]);
  assert.equal(b.hear(news), "heard");
  assert.deepEqual(theirs.store.newCards(id), ["c", "d"]);
  // what was seen alone is news too
  g.store.seen(["d"]);
  b.hear(a.tell());
  assert.deepEqual(theirs.store.newCards(id), ["c"]);
  theirs.store.apply({ e: { fields: made }, d: { deleted: "card" } });
  assert.equal(theirs.store.state.records.e.current.by, "Ada");
  await a.spaces.stop();
  a.spaces.heardName("Not while it has them");
  assert.equal(a.spaces.me.name, "Ada");
  b.spaces.own(structuredClone(await storage.loadAll()));
  assert.deepEqual(theirs.store.newCards(id), ["c"]);
  a.spaces.follow();
  assert.deepEqual(a.spaces.groupFor(g.space!)!.store.newCards(id), ["c"], "it follows from what it had");
});

test("a tab that follows has the changed sides told to it, lets go of one written on in it, and tells what text it looked at", async () => {
  const { storage, a, b } = await two();
  await a.spaces.setName("Ada");
  b.spaces.heardName("Ada");
  const g = a.spaces.newSpace(SERVER, "Work"), id = g.store.createBoard("Shared");
  let version = 0;
  const theirs = (c: string, text: string) => g.store.merge([{ id: c, version: ++version, record: { kind: "card", board: id, text, by: "Ada", ...(version > 3 && { textBy: "Ben" }) } }]);
  for (const c of ["c", "d", "e"]) theirs(c, "x");
  b.hear(a.tell());
  const follows = b.spaces.groupFor(g.space!)!.store, sides = (s: typeof follows) => ["c", "d", "e"].filter((c) => s.changedSides(c).length);
  for (const c of ["c", "d", "e"]) theirs(c, "y");
  const news = a.tell()!, told = news.groups[g.key]!, { changed: _, ...before } = told.about;
  // from a tab of before this was kept
  b.spaces.heard({ [g.key]: { about: before as typeof told.about, records: told.records } });
  assert.deepEqual([follows.board(id).cards.map((c) => c.text), sides(follows)], [["y", "y", "y"], []]);
  b.hear(news);
  assert.deepEqual([sides(g.store), sides(follows)], [["c", "d", "e"], ["c", "d", "e"]]);
  follows.apply({ e: { fields: { text: "mine" } } });
  assert.deepEqual(sides(follows), ["c", "d"]);
  // the other's next change comes before the tab with the boards hears what was looked at
  theirs("d", "z");
  const looks = ["c", "d"].map((c) => ({ id: c, side: "text" as const, text: "y" }));
  g.store.looked(structuredClone(looks));
  follows.looked(looks);
  assert.deepEqual([sides(g.store), sides(follows)], [["d", "e"], []]);
  b.hear(a.tell());
  assert.deepEqual(sides(follows), ["d"], "the one written on here stays let go");
  await a.spaces.stop();
  b.spaces.own(structuredClone(await storage.loadAll()));
  const owned = b.spaces.groupFor(g.space!)!;
  assert.deepEqual(owned.store.state.changed, { d: { text: "x" } });
  b.spaces.follow();
  assert.deepEqual(sides(owned.store), ["d"], "it follows from what it had");
});

test("what was changed as the boards were on their way is changed once in them, beside what was changed meanwhile", async () => {
  const { storage, a, b, board } = await two(), group = b.spaces.local;
  group.store.apply({ a: { fields: { text: "in b" } }, d: { fields: { ...group.store.state.records.c!.current, text: "new in b" } } });
  a.spaces.local.store.apply({ a: { fields: { color: 3 } }, c: { fields: { text: "in a" } } });
  b.hear(a.tell());
  await a.spaces.stop();
  a.spaces.follow();
  b.spaces.own(await Spaces.load(storage));
  assert.equal(b.spaces.local, group, "the group whoever holds it has");
  const now = Object.fromEntries(group.store.board(board).cards.map((c) => [c.id, [c.text, c.color]]));
  assert.deepEqual(now, { a: ["in b", 3], b: ["b", 1], c: ["in a", 1], d: ["new in b", 1] });
  await b.spaces.flushAll();
  assert.equal((storage.data.get("local") as StoreState).records.d!.current.text, "new in b");
  // and told to the tab before
  assert.deepEqual(Object.keys(b.tell()!.groups.local!.records).sort(), ["a", "d"]);
});

/** `two` with a shared board of one card, `id`, on the server; `ends`: the cards another device has of it. */
async function shared() {
  const t = await two(), g = t.a.spaces.newSpace(SERVER, "Work"), server = (g.engine.makeTransport(g.store.state, null!) as FakeTransport).server;
  const board = g.store.createBoard("Shared", { cards: [card(R.newID(), 0, "as it was")], lanes: [] });
  await g.engine.sync();
  await t.a.spaces.flushAll();
  t.b.hear(t.a.tell());
  const id = g.store.board(board).cards[0]!.id, added = R.newID(), other = device(server, g.store.invite);
  const ends = async () => (await other.engine.sync(), other.store.board(board).cards.map((c) => c.text).sort());
  /** Writing ends in `a` as it gives the boards: `id` changed, and `added` new. */
  const give = async () => {
    const { current } = g.store.state.records[id]!;
    g.store.apply({ [id]: { fields: { text: "changed" } }, [added]: { fields: { ...current, text: "new" } } });
    void g.engine.sync();
    const saved = t.a.spaces.stop();
    t.a.spaces.follow();
    await saved;
  };
  return { ...t, g, id, added, ends, give };
}

test("what was written until a tab gave the boards is undone in the one that takes them, on the server too", async () => {
  const { storage, b, g, id, added, ends, give } = await shared();
  await give();
  b.spaces.own(await Spaces.load(storage));
  const { store, engine } = b.spaces.groupFor(g.space!)!;
  assert.equal(store.state.records[id]!.current.text, "changed");
  store.apply({ [id]: { fields: { text: "as it was" } }, [added]: { deleted: "card" } });
  await engine.sync();
  assert.deepEqual(await ends(), ["as it was"]);
});

test("what was written until a tab gave the boards is on the server once, whoever has them next and whether that tab's push got through", async () => {
  for (const taker of ["b", "a"] as const) for (const through of [true, false]) {
    const t = await shared(), what = `${taker}, ${through ? "" : "not "}through`;
    if (!through) t.g.engine.makeTransport = () => Object.assign(new FakeTransport(new FakeServer()), { online: false });
    await t.give();
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(await t.ends(), through ? ["changed", "new"] : ["as it was"], what);
    const { spaces } = t[taker];
    spaces.own(await Spaces.load(t.storage));
    const { store, engine } = spaces.groupFor(t.g.space!)!;
    // written on at once, before a pull
    store.apply({ [t.added]: { fields: { text: "new, and on" } } });
    await engine.sync();
    assert.deepEqual([await t.ends(), store.pending()], [["changed", "new, and on"], []], what);
  }
});

test("a space joined and a board moved in one tab are so in the other", async () => {
  const { a, b, board } = await two(), g = a.spaces.newSpace(SERVER, "Work");
  b.hear(a.tell());
  assert.deepEqual(b.spaces.groups().map((g) => g.name), ["On this device", "Work"]);
  const moves: string[][] = [];
  a.spaces.onMoved = (id, to) => moves.push([id, to]);
  const to = (await a.spaces.move(board, g))!;
  b.hear(a.tell());
  assert.deepEqual([moves, b.spaces.groupOf(board), b.spaces.groupOf(to)?.name], [[[board, to]], null, "Work"]);
  await a.spaces.leave(g);
  b.hear(a.tell());
  assert.deepEqual(b.spaces.groups().map((g) => g.name), ["On this device"]);
});

test("steps are told one by one, undone and redone too, and either tab goes on with them", async () => {
  const { a, b } = await two(), model = new Model({ cards: [], lanes: [] });
  model.steps = a.histories.of("x");
  const texts = (t: Tab) => [t.histories.of("x").undos, t.histories.of("x").redos].map((steps) => steps.map((s) => s.name));
  const add = (name: string) => model.perform(name, (b) => void b.cards.push(card(name, 0)));
  for (let i = 0; i < UNDO_LIMIT + 2; i++) {
    add(`${i}`);
    const news = a.tell()!;
    assert.equal(news.steps.x!.undos.add.length, 1);
    b.hear(news);
  }
  assert.deepEqual(texts(b), texts(a));
  model.undo();
  model.undo();
  const undone = a.tell()!;
  assert.deepEqual([undone.steps.x!.undos.add.length, undone.steps.x!.redos.add.length], [0, 2]);
  b.hear(undone);
  assert.deepEqual(texts(b), texts(a));
  // on in the other, the same steps, told back
  const there = new Model(structuredClone(model.board));
  there.steps = b.histories.of("x");
  there.redo();
  const back = b.tell()!;
  assert.equal(back.n, a.ledger.n + 1);
  a.hear(back);
  assert.deepEqual(texts(a), texts(b));
  assert.equal(a.histories.of("x"), model.steps, "the open board's");
  // a step made as the last news is on its way comes after what that tells
  add("late");
  there.perform("before it", (b) => void b.cards.pop());
  a.hear(b.tell());
  assert.deepEqual(texts(a).map((s) => s.slice(-2)), [["before it", "late"], []]);
  a.histories.prune(() => false);
  b.hear(a.tell());
  assert.equal(b.histories.boards.size, 0);
});

test("news whose telling is cut short, before it went out or right after, is told by the next, and heard once", async () => {
  for (const out of [false, true]) {
    const { a, b } = await two(), model = new Model({ cards: [], lanes: [] }), heard: string[] = [];
    model.steps = a.histories.of("x");
    const add = (name: string) => model.perform(name, (b) => void b.cards.push(card(name, 0)));
    const tell = (post: (news: News) => void) => a.ledger.tell(a.noted(), a.histories.boards, {}, post);
    const send = (news: News) => void heard.push(b.hear(structuredClone(news)));
    add("one");
    assert.throws(() => tell((news) => {
      if (out) send(news);
      throw new Error("cut short");
    }), /cut short/);
    add("two");
    tell(send);
    tell(send);
    assert.deepEqual([heard, b.histories.of("x").undos.map((s) => s.name)], [out ? ["heard", "old", "heard"] : ["heard", "heard"], ["one", "two"]]);
  }
});

test("a card opened as its last words from the other tab were on their way is opened again with them, no copy made", async () => {
  const { a, b, board } = await two(), { store } = b.spaces.local, model = new Model(store.board(board));
  const binding = new Binding(store, model, board, () => {});
  let open: string | null = "b";
  const left: boolean[] = [];
  binding.editing = () => open;
  binding.blocked = (b, kept) => (left.push(kept), (open = null), model.cancel(b));
  binding.afresh = (now, id) => {
    model.cancel(now);
    model.begin();
    open = id;
  };
  model.begin();
  a.spaces.local.store.apply({ b: { fields: { text: "b, to its end" } } });
  b.hear(a.tell());
  binding.pull();
  assert.deepEqual([left, open, R.card(model.board, "b")!.text, model.board.cards.length], [[], "b", "b, to its end", 3]);
  // typed into, it is as another's
  model.update((x) => R.setText(x, "b", "typed here"));
  binding.flush();
  a.spaces.local.store.apply({ b: { fields: { text: "typed there" } } });
  b.hear(a.tell());
  binding.pull();
  assert.deepEqual([left, model.board.cards.map((c) => c.text).sort()], [[true], ["a", "c", "typed here", "typed there"]]);
});

test("what a tab said counts for a while, unless it says it again", () => {
  let now = 0;
  const said = new Said<string>(() => now);
  said.hear("a", "one");
  said.hear("b", "two");
  now = SAID_MS - 1;
  said.hear("b", "three");
  assert.deepEqual([said.all(), said.sweep()], [["one", "three"], false]);
  now++;
  assert.deepEqual([said.get("a"), said.all(), said.sweep(), said.sweep()], [null, ["three"], true, false]);
});

test("what others have in hand goes on as it was said until the new connection has heard all of it, and no longer", () => {
  const mara = { device: "m", name: "Mara", colour: "#8e4ec6" }, nobody = { device: "", name: "", colour: "" };
  const said: InHand = { items: { a: { text: "as said" } }, taken: { a: mara } };
  const live = (current: boolean, unheard: boolean, items: [string, { text: string }][], taken: string[], holder = mara) =>
    ({ current, unheard: () => unheard, overlay: () => new Map(items), taken: () => new Set(taken), holderOf: () => holder });
  assert.deepEqual(inHand("x", null, said), said, "not connected");
  assert.equal(inHand("x", null, null), null, "nothing known");
  assert.deepEqual(inHand("x", live(false, false, [], []), said), said, "not pulled yet");
  assert.deepEqual(inHand("x", live(true, true, [], ["a"], nobody), said), said, "held, by one not heard from");
  assert.equal(inHand("x", live(true, true, [], []), null), null, "not all known");
  assert.deepEqual(inHand("x", live(true, false, [["a", { text: "heard" }]], ["a"]), said), { items: { a: { text: "heard" } }, taken: { a: mara } });
  // finished, or gone, meanwhile
  assert.deepEqual(inHand("x", live(true, false, [], []), said), { items: {}, taken: {} });
});
