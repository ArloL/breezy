// What stands below a card another is writing in makes room for it at once, on this screen alone (#645): the rule, by the
// cases of BreezyKit/Tests/Fixtures/other-grows.json, which BreezyKit's OtherGrowsTests play too, and two devices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../app.ts";
import { Binding } from "../binding.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import { encode } from "../sync/base64.ts";
import { Collab } from "../sync/collab.ts";
import { cardRecord } from "../sync/records.ts";
import { randomBytes } from "../sync/crypto.ts";
import { SyncEngine } from "../sync/engine.ts";
import { GestureHolds } from "../sync/gesture-holds.ts";
import { Live } from "../sync/live.ts";
import { emptyState, Store } from "../sync/store.ts";
import type { Group } from "../sync/spaces.ts";
import type { Board, Card } from "../types.ts";
import { fakeHeight, fakePorts, FakeView } from "./fakes.ts";
import { Clock, FakeRelay } from "./helpers/fake-relay.ts";
import { FakeServer, FakeTransport, SERVER } from "./helpers/fake-server.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

type Places = { [id: string]: number };
/** Cards by id, `[x, y, lines]`, and a lane `[w, h]` at the origin; `tall`: the lines another has typed into a card by
 * now; `held` in a drag here. `want`: each card's top as drawn, and `h` the lane's height. */
interface OtherGrows {
  name: string;
  lane: [number, number];
  cards: { [id: string]: [number, number, number] };
  tall: { [id: string]: number };
  held?: string[];
  /** Instead of `held`: where a card dragged here is let go, `[x, y]`; `want` and `h` are then what is stored. */
  drop?: { [id: string]: [number, number] };
  want: Places;
  h: number;
}

const text = (id: string, lines = 1) => [id, ...Array(lines - 1).fill("more")].join("\n");
const places = (b: Board): Places => Object.fromEntries(b.cards.map((c) => [c.id, c.y] as const).sort());

for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/other-grows.json", import.meta.url), "utf8")) as OtherGrows[]) {
  test(c.name, () => {
    const b: Board = {
      cards: Object.entries(c.cards).map(([id, [x, y, lines]]) => ({ id, x, y, w: 240, text: text(id, lines), color: 1 })),
      lanes: [{ id: "l", x: 0, y: 0, w: c.lane[0], h: c.lane[1], title: "L" }],
    };
    const was = structuredClone(b);
    const tall = new Map(Object.entries(c.tall).map(([id, lines]) => [id, fakeHeight(text(id, lines))]));
    const heightOf = (id: string) => fakeHeight(R.card(b, id)?.text), ids = new Set(Object.keys(c.drop ?? {}));
    if (c.drop) {
      // as App.room and Input.up
      const at = structuredClone(b);
      R.makeRoom(at, tall, heightOf, ids);
      const room = { base: R.layout(at, ids), heightOf: (id: string) => tall.get(id) ?? heightOf(id) };
      R.moveCards(b, Object.entries(c.drop).map(([id, [x, y]]) => ({ id, x, y })), 0, 0, room);
      R.landDrawn(b, ids, structuredClone(b), room.heightOf, was, heightOf);
    } else R.makeRoom(b, tall, heightOf, new Set(c.held));
    assert.deepEqual(places(b), Object.fromEntries(Object.entries(c.want).sort()));
    assert.equal(b.lanes[0].h, c.h);
    if (c.drop) return;
    assert.deepEqual(b.cards.map((x) => [x.x, x.text]), was.cards.map((x) => [x.x, x.text]));
  });
}

// the live layer takes ids as devices make them
const [A, B, C, L, FAR, BELOW, T] = [0xa1, 0xb2, 0xc3, 0x11, 0xf5, 0xe6, 0x77].map((n) => encode(new Uint8Array(16).fill(n)));
const NAMES: { [id: string]: string } = { [A]: "a", [B]: "b", [C]: "c", [FAR]: "far", [BELOW]: "below", [T]: "t" };
const card = (id: string, y: number): Card => ({ id, x: 24, y, w: 240, text: NAMES[id], color: 1 });
const named = (b: Board): Places => Object.fromEntries(b.cards.map((c) => [NAMES[c.id], c.y] as const).sort());
const AT = { a: 72, b: 144, c: 216 }, LOWER = { a: 72, b: 264, c: 336 };

/** This device with cards a, b and c in a lane `h` long, and cards `more`, open as the app opens a board, and Bo's, who
 * writes in card a. */
async function two(h = 720, more: Card[] = []) {
  const clock = new Clock(), relay = new FakeRelay({ now: clock.now }), server = new FakeServer();
  const store = new Store();
  store.startSyncing(SERVER);
  const id = store.createBoard("B", { cards: [card(A, 72), card(B, 144), card(C, 216), ...more], lanes: [{ id: L, x: 0, y: 0, w: 288, h, title: "L" }] });
  const transport = new FakeTransport(server);
  const engine = new SyncEngine(store, { transport: () => transport, now: clock.now });
  await engine.sync();
  const keys = await engine.keysOf(store.state);
  const live = (name: string) =>
    new Live({ relay: "wss://relay.example/", space: store.state.space!, keys, me: { device: encode(randomBytes(16)), name }, socket: () => relay.connect(), now: clock.now, clock: clock.now, schedule: clock.schedule });
  const mine = live("Ana"), bo = live("Bo");
  engine.onPushing = () => mine.pushing();
  engine.onPushed = (p) => mine.sendPushed(p);
  engine.onPulled = (cursor) => mine.noteCursor(cursor, store.state.epoch);
  mine.onWelcome = () => engine.retryNow(false);
  for (const l of [mine, bo]) {
    l.connect();
    await relay.run();
    l.setPresence({ board: id, selection: [] });
  }
  await relay.run();
  const collab = new Collab({ space: store.state.space, store, engine, live: mine } as Group, new GestureHolds());
  const app = new App(store.board(id), fakePorts), { model } = app, view = app.view as FakeView;
  const restack = (b: Board) => R.gravity(b, (i) => fakeHeight(R.card(b, i)?.text));
  const binding = new Binding(store, model, id, restack), session = collab.open(id, model, binding), mouse = new Mouse(app);
  // as the Library wires them
  app.overlay = () => session.overlay();
  app.space = { hold: (ids) => session.hold(new Set(ids)), edited: () => session.edited() };
  model.onChange = () => {
    binding.changed();
    session.edited();
  };
  binding.taken = () => mine.taken();
  binding.editing = () => app.state.editing?.id ?? null;
  binding.blocked = (b) => app.blocked(b);
  binding.under = (was, began) => app.follow(was, began);
  engine.flushLocal = () => binding.flush();
  store.onChange = (_, remote) => remote && binding.pull();
  // as the Library: what came in is shown in the next frame, a hold and what its holder makes of it at once, and the card
  // one writes in is held only when what others hold or have selected changed, or while they edit (showPresence)
  const shown = () => JSON.stringify([[...mine.selections(id)].map(([item, p]) => [item, p.colour]), [...mine.taken()]]);
  let presence = shown(), edits = 0, dirty = false;
  mine.onChange = () => {
    binding.held();
    dirty = true;
  };
  const frame = () => {
    if (!dirty) return;
    dirty = false;
    const key = shown(), overlay = session.overlay().size;
    if (key !== presence || overlay || edits) app.stay();
    [presence, edits] = [key, overlay];
  };
  view.setCamera({ x: 0, y: 0, zoom: 1 });
  const settle = async () => {
    await engine.running;
    await relay.run();
    frame();
  };
  /** What this device has sent or would send of the cards' places, and has stored of them. */
  const kept = () => JSON.stringify([named(model.board), named(store.board(id)), model.board.lanes[0].h, store.board(id).lanes[0].h, store.pending().length, transport.log.filter((x) => x === "push").length]);
  return {
    app, model, view, mouse, store, session, settle, kept,
    drawn: () => named(view.shown()),
    lane: () => view.shown().lanes[0].h,
    /** The cards' places and the lane's length in the model, in the store and as a new device pulls them, with what is
     * yet to push, the pushes made and whether there is a step to undo. */
    async all() {
      await settle();
      const { server: at, space, secret } = store.state, new1 = new Store({ ...emptyState(), server: at, space, secret });
      await new SyncEngine(new1, { transport: () => new FakeTransport(server), now: clock.now }).sync();
      const of = (b: Board) => ({ ...named(b), lane: b.lanes[0].h });
      return { model: of(model.board), store: of(store.board(id)), sent: of(new1.board(id)), pending: store.pending().length, pushes: transport.log.filter((x) => x === "push").length, undo: model.canUndo };
    },
    /** Bo has typed `lines` lines into card a. */
    async types(lines: number) {
      bo.hold([A]);
      bo.sendLive(id, { [A]: { text: text("a", lines) } });
      await relay.run();
      frame();
      clock.advance(1000);
    },
    /** Bo has `items` in hand, as live fields. */
    async has(items: { [id: string]: { [field: string]: unknown } }) {
      bo.hold(Object.keys(items));
      bo.sendLive(id, items);
      await relay.run();
      frame();
      clock.advance(1000);
    },
    /** Bo's new card `t`, saved and pulled here while he still has it. */
    async sends(t: Card) {
      const { server: at, space, secret } = store.state, his = new Store({ ...emptyState(), server: at, space, secret });
      const e = new SyncEngine(his, { transport: () => new FakeTransport(server), now: clock.now });
      await e.sync();
      his.apply({ [t.id]: { fields: cardRecord(t, id, "z") } });
      await e.sync();
      await engine.sync();
      await settle();
    },
    /** Bo ends the edit without a change. */
    async givesUp() {
      bo.release();
      await settle();
      clock.advance(5000);
    },
    /** Bo's edit ends with `lines` lines in card a, saved and pulled here. */
    async saves(lines: number) {
      const { server: at, space, secret } = store.state, his = new Store({ ...emptyState(), server: at, space, secret });
      const e = new SyncEngine(his, { transport: () => new FakeTransport(server), now: clock.now });
      await e.sync();
      his.apply({ [A]: { fields: { text: text("a", lines) } } });
      await e.sync();
      await engine.sync();
      bo.release();
      await settle();
      clock.advance(5000);
      assert.equal(mine.overlay(id).size, 0);
    },
  };
}

test("the cards below one another writes in stand below it as it grows and shrinks, and nothing of it is kept or sent", async () => {
  const d = await two(), kept = d.kept();
  await d.types(6);
  assert.deepEqual(d.drawn(), LOWER, "five lines added");
  assert.equal(d.app.input.hit({ x: 144, y: 280 }).id, B, "a click hits b where it is drawn");
  assert.equal(d.app.input.hit({ x: 144, y: 160 }).id, A);
  await d.types(1);
  assert.deepEqual(d.drawn(), AT, "and removed");
  await d.types(6);
  assert.deepEqual(d.drawn(), LOWER);
  assert.equal(d.kept(), kept);
  await d.givesUp();
  assert.deepEqual(d.drawn(), AT, "given up");
  assert.equal(d.kept(), kept);
});

test("the cards below one another is making in a lane, or drags within it, stand below it, and nothing of it is kept or sent", async () => {
  const d = await two(), kept = d.kept();
  await d.has({ [T]: { kind: "card", pos: [24, 144], text: "" } });
  assert.deepEqual(d.drawn(), { a: 72, t: 144, b: 216, c: 288 }, "a new card");
  await d.has({ [T]: { kind: "card", pos: [24, 144], text: "x\ny\nz" } });
  assert.deepEqual(d.drawn(), { a: 72, t: 144, b: 264, c: 336 }, "three lines in it");
  assert.equal(d.app.input.hit({ x: 144, y: 280 }).id, B, "a click hits b where it is drawn");
  assert.equal(d.kept(), kept);
  await d.givesUp();
  assert.deepEqual(d.drawn(), AT, "given up");
  await d.has({ [A]: { pos: [30, 260] } });
  assert.deepEqual(d.drawn(), { b: 72, c: 144, a: 260 }, "a dragged below c");
  await d.has({ [A]: { pos: [30, 200] } });
  assert.deepEqual(d.drawn(), { b: 72, a: 200, c: 216 }, "and up to between b and c");
  assert.equal(d.kept(), kept);
  await d.givesUp();
  assert.deepEqual(d.drawn(), AT);
  assert.equal(d.kept(), kept);
});

test("once the other's lines are saved the cards are where they were drawn, as without the room made for them", async () => {
  const d = await two(), kept = d.kept();
  await d.types(6);
  assert.deepEqual(d.drawn(), LOWER);
  assert.equal(d.kept(), kept);
  await d.saves(6);
  assert.deepEqual(d.drawn(), LOWER);
  assert.deepEqual(named(d.model.board), LOWER);
  assert.equal(d.store.pending().length, 0);
});

test("a lane no longer than its cards is drawn longer while another writes in it, and is so once it is saved", async () => {
  const d = await two(288);
  await d.types(6);
  assert.equal(d.lane(), 408);
  assert.equal(d.model.board.lanes[0].h, 288);
  await d.types(1);
  assert.equal(d.lane(), 288);
  await d.types(6);
  await d.saves(6);
  assert.equal(d.lane(), 408);
});

test("the card one writes in goes lower on the board with those another's lines push, and stays where it is on the screen", async () => {
  const d = await two();
  d.app.beginEdit(C);
  d.view.focused!.type("typed");
  await d.settle();
  const top = d.view.topOf(C)!, kept = d.kept();
  await d.types(6);
  assert.deepEqual(d.drawn(), LOWER);
  assert.equal(d.view.topOf(C), top, "five lines added");
  assert.equal(d.kept(), kept);
  d.view.focused!.type("typed on");
  assert.deepEqual(d.drawn(), LOWER);
  assert.equal(d.view.topOf(C), top, "typed on");
  await d.types(3);
  assert.equal(d.view.topOf(C), top, "three removed");
  assert.deepEqual(d.drawn(), { a: 72, b: 192, c: 264 });
  await d.types(6);
  await d.saves(6);
  assert.deepEqual(named(d.model.board), LOWER);
  assert.equal(d.view.topOf(C), top, "saved");
  assert.equal(d.app.state.editing?.id, C);
  await d.givesUp();
  assert.equal(d.view.topOf(C), top);
});

test("a card dragged below one another writes in is taken where it is drawn and lands where it is let go", async () => {
  const d = await two();
  await d.types(6);
  // c, drawn at 336, to between a and b, drawn at 264
  d.mouse.down({ x: 144, y: 360, shiftKey: false, altKey: false }, 0);
  d.mouse.move({ x: 144, y: 264 });
  assert.deepEqual([...d.app.state.held], [C], "taken up where it was drawn");
  assert.deepEqual(d.drawn(), { a: 72, b: 336, c: 240 }, "b makes room below a's lines");
  await d.types(8);
  d.mouse.move({ x: 144, y: 265 });
  assert.deepEqual(d.drawn(), { a: 72, b: 384, c: 240 }, "and for more of them, at the mouse's next move");
  await d.types(6);
  d.mouse.up({ x: 144, y: 264 });
  assert.deepEqual(d.drawn(), { a: 72, b: 336, c: 264 }, "let go");
  assert.deepEqual(named(d.model.board), { a: 72, b: 216, c: 144 }, "stored as without the other's lines");
  await d.settle();
  await d.saves(6);
  assert.deepEqual(named(d.model.board), { a: 72, b: 336, c: 264 });
  assert.deepEqual(d.drawn(), { a: 72, b: 336, c: 264 });
});

const far: Card = { ...card(FAR, 144), x: 960 }, below = card(BELOW, 312), at = { shiftKey: false, altKey: false };
type Two = Awaited<ReturnType<typeof two>>;

test("two cards held by the lower one go into the lane together above a card another writes in", async () => {
  const d = await two(720, [far, { ...below, x: 960, y: 216 }]);
  await d.types(6);
  d.app.select([FAR, BELOW]);
  // by the lower one to the lane's top, the other above the lane
  d.mouse.down({ x: 1080, y: 240, ...at }, 0);
  d.mouse.move({ x: 144, y: 48 });
  assert.deepEqual(d.drawn(), { far: -48, below: 24, a: 216, b: 408, c: 480 }, "room for both");
  d.mouse.up({ x: 144, y: 48 });
  assert.deepEqual(d.drawn(), { far: 72, below: 144, a: 216, b: 408, c: 480 }, "let go");
  assert.deepEqual(named(d.model.board), { far: 72, below: 144, a: 216, b: 288, c: 360 }, "stored as without the other's lines");
});

/** A drag here that has nothing to do with the lines another adds, c standing at `cy`. */
const drags: { [name: string]: (d: Two, cy: number) => void } = {
  "c pressed, moved and let go where it was": (d, cy) => {
    d.mouse.down({ x: 144, y: cy + 24, ...at }, 0);
    d.mouse.move({ x: 144, y: cy + 28 });
    assert.deepEqual([...d.app.state.held], [C]);
    d.mouse.move({ x: 144, y: cy + 24 });
    d.mouse.up({ x: 144, y: cy + 24 });
  },
  "a card far from the lane moved and let go where it was": (d) => {
    d.mouse.down({ x: 1080, y: 168, ...at }, 0);
    d.mouse.move({ x: 1080, y: 172 });
    assert.deepEqual([...d.app.state.held], [FAR]);
    d.mouse.move({ x: 1080, y: 168 });
    d.mouse.up({ x: 1080, y: 168 });
  },
  "a card far from the lane dragged farther": (d) => {
    d.mouse.down({ x: 1080, y: 168, ...at }, 0);
    d.mouse.move({ x: 1200, y: 600 });
    d.mouse.up({ x: 1200, y: 600 });
  },
};

for (const [name, drag] of Object.entries(drags))
  for (const more of [[far], [far, below]])
    test(`${name} while another adds lines in a lane no longer than its cards${more.length > 1 ? ", a card right below it" : ""}, leaves all as without them once they are taken out`, async () => {
      const alone = await two(288, more);
      drag(alone, 216);
      const want = await alone.all();
      assert.equal(want.model.lane, 288);
      const d = await two(288, more);
      await d.types(6);
      assert.equal(d.lane(), more.length > 1 ? 480 : 408);
      drag(d, 336);
      await d.settle();
      await d.givesUp();
      assert.deepEqual(await d.all(), want);
      assert.deepEqual({ ...d.drawn(), lane: d.lane() }, want.model);
    });

for (const more of [[far], [far, below]])
  test(`a card let go in the part of a lane that is only drawn lands in the lane, which is then as long as its cards need${more.length > 1 ? ", and takes the card below it" : ""}`, async () => {
    // as let go at the lane's end without the other's lines
    const alone = await two(288, more);
    alone.mouse.down({ x: 1080, y: 168, ...at }, 0);
    alone.mouse.move({ x: 144, y: 288 });
    alone.mouse.up({ x: 144, y: 288 });
    const want = await alone.all();
    assert.deepEqual(want.model, more.length > 1 ? { a: 72, b: 144, c: 216, far: 288, below: 360, lane: 432 } : { a: 72, b: 144, c: 216, far: 288, lane: 360 });
    const d = await two(288, more);
    await d.types(6);
    d.mouse.down({ x: 1080, y: 168, ...at }, 0);
    d.mouse.move({ x: 144, y: 384 });
    d.mouse.up({ x: 144, y: 384 });
    assert.deepEqual(d.drawn(), more.length > 1 ? { a: 72, b: 264, c: 336, far: 408, below: 480 } : { a: 72, b: 264, c: 336, far: 408 }, "let go below c as drawn");
    await d.settle();
    await d.givesUp();
    assert.deepEqual(await d.all(), want);
  });

test("a selection box takes the cards where they are drawn, below the lines another is adding", async () => {
  const d = await two();
  await d.types(6);
  const box = (y0: number, y1: number) => {
    d.mouse.down({ x: 400, y: y0, ...at }, 0);
    d.mouse.move({ x: 100, y: y1 });
    const ids = [...d.app.state.selection].map((id) => NAMES[id]).sort();
    d.mouse.up({ x: 100, y: y1 });
    return ids;
  };
  assert.deepEqual(box(270, 300), ["b"], "b is drawn there, and nothing stored");
  assert.deepEqual(box(200, 230), ["a"], "a's lines as typed, where b and c are stored");
  assert.deepEqual(box(150, 400), ["a", "b", "c"]);
});

test("a search hit is shown where its card is drawn", async () => {
  const d = await two();
  await d.types(6);
  d.view.setCamera({ x: 0, y: -2000, zoom: 1 });
  d.app.reveal({ id: B, side: "front" });
  const hit = d.view.toWorld(d.view.centre()).y;
  d.view.setCamera({ x: 0, y: -2000, zoom: 1 });
  d.app.reveal({ id: C, side: "front" });
  assert.equal(d.view.toWorld(d.view.centre()).y - hit, 72, "c is drawn one card below b");
  await d.types(1);
  d.view.setCamera({ x: 0, y: -2000, zoom: 1 });
  d.app.reveal({ id: B, side: "front" });
  assert.equal(hit - d.view.toWorld(d.view.centre()).y, 120, "and b five lines lower than it is stored");
});

const order = (p: Places) => Object.keys(p).sort((a, z) => p[a] - p[z]).join(" ");

test("a card another writes in stays below the card before it, which lines added above push past its stored place (#694)", async () => {
  const d = await two();
  await d.has({ [C]: { text: "c\ntyped" } });
  d.app.beginEdit(A);
  d.view.focused!.type("\n1\n2\n3\n4");
  d.app.endEditing();
  await d.settle();
  assert.equal(order(d.drawn()), "a b c", "at the edit's end");
  assert.equal(order(named(d.model.board)), "a b c");
  await d.has({ [C]: { text: "c\ntyped\non" } });
  assert.equal(order(d.drawn()), "a b c", "as the other types on");
});

for (const [what, at] of [["above it", 144], ["at its place", 216]] as const) {
  test(`the card one writes in stays where it is on the screen as another makes a card ${what}, writes in it and saves it`, async () => {
    const d = await two();
    d.app.beginEdit(C);
    d.view.focused!.type("typed");
    await d.settle();
    const top = d.view.topOf(C)!, t = { id: T, x: 24, y: at, w: 240, text: "", color: 1 };
    await d.has({ [T]: { kind: "card", pos: [24, at], text: "" } });
    assert.equal(d.drawn().c, 288);
    assert.equal(d.view.topOf(C), top, "made");
    await d.has({ [T]: { kind: "card", pos: [24, at], text: "x\ny\nz" } });
    assert.equal(d.view.topOf(C), top, "three lines in it");
    await d.sends({ ...t, text: "x\ny\nz" });
    assert.equal(d.view.topOf(C), top, "sent");
    await d.givesUp();
    assert.equal(d.view.topOf(C), top, "done");
    assert.equal(d.app.state.editing?.id, C);
    assert.equal(d.view.focused!.text(), "ctyped");
  });
}

test("another's new card, moved down on this screen by the new one written above it, stays there as it is sent and done", async () => {
  const d = await two();
  d.app.newCard({ x: 24, y: 288 }, "corner");
  const mine = d.app.state.editing!.id, t = { id: T, x: 24, y: 360, w: 240, text: "x", color: 1 };
  await d.has({ [T]: { kind: "card", pos: [24, 360], text: "x" } });
  const tops = () => [mine, T].map((id) => R.card(d.view.shown(), id)!.y);
  assert.deepEqual(tops(), [288, 360]);
  d.view.focused!.type("1\n2\n3");
  await d.settle();
  assert.deepEqual(tops(), [288, 408], "three lines in it");
  await d.sends(t);
  assert.deepEqual(tops(), [288, 408], "sent, and still in the other's hand");
  await d.givesUp();
  assert.deepEqual(tops(), [288, 408], "done");
});

test("the card one writes in again stays where it is on the screen, though another wrote above it the last time", async () => {
  const d = await two();
  d.app.beginEdit(C);
  await d.types(6);
  d.app.endEditing();
  await d.givesUp();
  d.app.beginEdit(C);
  d.view.focused!.type("typed");
  await d.settle();
  const top = d.view.topOf(C)!;
  await d.types(3);
  assert.equal(d.view.topOf(C), top);
});
