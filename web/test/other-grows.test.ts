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
    R.makeRoom(b, tall, (id) => fakeHeight(R.card(b, id)?.text), new Set(c.held));
    assert.deepEqual(places(b), Object.fromEntries(Object.entries(c.want).sort()));
    assert.equal(b.lanes[0].h, c.h);
    assert.deepEqual(b.cards.map((x) => [x.x, x.text]), was.cards.map((x) => [x.x, x.text]));
  });
}

// the live layer takes ids as devices make them
const [A, B, C, L] = [0xa1, 0xb2, 0xc3, 0x11].map((n) => encode(new Uint8Array(16).fill(n))), NAMES: { [id: string]: string } = { [A]: "a", [B]: "b", [C]: "c" };
const card = (id: string, y: number): Card => ({ id, x: 24, y, w: 240, text: NAMES[id], color: 1 });
const named = (b: Board): Places => Object.fromEntries(b.cards.map((c) => [NAMES[c.id], c.y] as const).sort());
const AT = { a: 72, b: 144, c: 216 }, LOWER = { a: 72, b: 264, c: 336 };

/** This device with cards a, b and c in a lane `h` long, open as the app opens a board, and Bo's, who writes in card a. */
async function two(h = 720) {
  const clock = new Clock(), relay = new FakeRelay({ now: clock.now }), server = new FakeServer();
  const store = new Store();
  store.startSyncing(SERVER);
  const id = store.createBoard("B", { cards: [card(A, 72), card(B, 144), card(C, 216)], lanes: [{ id: L, x: 0, y: 0, w: 288, h, title: "L" }] });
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
  mine.onChange = () => {
    binding.held();
    app.stay();
  };
  view.setCamera({ x: 0, y: 0, zoom: 1 });
  const settle = async () => {
    await engine.running;
    await relay.run();
  };
  /** What this device has sent or would send of the cards' places, and has stored of them. */
  const kept = () => JSON.stringify([named(model.board), named(store.board(id)), model.board.lanes[0].h, store.board(id).lanes[0].h, store.pending().length, transport.log.filter((x) => x === "push").length]);
  return {
    app, model, view, mouse, store, session, settle, kept,
    drawn: () => named(view.shown()),
    lane: () => view.shown().lanes[0].h,
    /** Bo has typed `lines` lines into card a. */
    async types(lines: number) {
      bo.hold([A]);
      bo.sendLive(id, { [A]: { text: text("a", lines) } });
      await relay.run();
      clock.advance(1000);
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
