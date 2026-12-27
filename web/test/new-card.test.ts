// + → Card (#526): a new card goes where one let go at the view's centre would: into a lane there, else in a free spot,
// never on another card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import { sampleBoard } from "../sample.ts";
import { overlaid, type Fields } from "../sync/overlay.ts";
import type { Board, Card, Lane, Point } from "../types.ts";
import { fakePorts, FakeView, PHONE } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const app = (board: Board) => new App(board, { ...fakePorts, view: (app) => new FakeView(app) });

/** + → Card with the view's centre at `at`, a word typed, the edit ended; the new card as the board has it. */
function plus(a: App, at: Point) {
  a.newCard(at, "open");
  const id = a.model.board.cards.at(-1)!.id;
  a.model.update((b) => R.setText(b, id, "word"));
  a.endEditing();
  return R.card(a.model.board, id)!;
}

const lane = { id: "l", x: 0, y: 0, w: 480, h: 480, title: "Lane" };
const inLane = (a: App, c: Card, l: Lane = lane) => R.inLane(R.laneRect(l), R.cardRect(c, a.heightOf(c.id)));
const overlaps = (a: App) => {
  const rs = a.model.board.cards.map((c) => R.cardRect(c, a.heightOf(c.id)));
  return rs.flatMap((p, i) => rs.slice(i + 1).filter((q) => R.intersects(p, q)));
};

test("the centre over an empty part of a lane: the card joins the lane", () => {
  const a = app({ cards: [], lanes: [{ ...lane }] });
  assert.ok(inLane(a, plus(a, { x: 240, y: 240 })));
});

test("the centre over a lane's cards: the card joins the lane and covers none", () => {
  const a = app({ cards: [{ id: "k", x: 120, y: 72, w: 240, text: "a", color: 1 }, { id: "m", x: 120, y: 144, w: 240, text: "b", color: 1 }], lanes: [{ ...lane }] });
  assert.ok(inLane(a, plus(a, { x: 240, y: 120 })));
  assert.deepEqual(overlaps(a), []);
});

test("the centre over a loose card: the card is beside it, not on it", () => {
  const a = app({ cards: [{ id: "k", x: 600, y: 600, w: 240, text: "a", color: 1 }], lanes: [{ ...lane }] });
  const c = plus(a, { x: 720, y: 624 });
  assert.ok(!inLane(a, c));
  assert.deepEqual(overlaps(a), []);
});

test("the centre over nothing: the card is there", () => {
  const a = app({ cards: [], lanes: [{ ...lane }] });
  const c = plus(a, { x: 1200, y: 600 });
  assert.deepEqual([c.x, c.y], [R.snap(1200 - R.CARD_W / 2), R.snap(600 - R.GRID)]);
});

test("three times on a new board, three cards that do not overlap", () => {
  const a = app({ cards: [], lanes: [] });
  for (let i = 0; i < 3; i++) plus(a, a.view.toWorld(a.view.centre()));
  assert.equal(a.model.board.cards.length, 3);
  assert.deepEqual(overlaps(a), []);
});

test("on a phone, the demo board's centre over a lane: the card is in sight and the view moves no further than for a double-click's", async () => {
  const run = async (open: boolean) => {
    const a = app(sampleBoard());
    (a.view as FakeView).screen = { ...PHONE, w: 393, h: 727, top: 0, bottom: 727 };
    const before = a.view.cam.x;
    a.newCard(a.view.toWorld(a.view.centre()), open ? "open" : "centre");
    for (let t = 0; !(a.view as FakeView).still(); t += 20) {
      assert.ok(t < 3000, "never stood still");
      await sleep(20);
    }
    const id = a.model.board.cards.at(-1)!.id, w = a.view.rectOf(R.card(a.model.board, id)!), z = a.view.cam.zoom, ar = a.view.area();
    const tl = a.view.toScreen(w);
    return { moved: Math.abs(a.view.cam.x - before), sight: tl.x >= ar.left && tl.x + w.w * z <= ar.right && tl.y >= ar.top && tl.y + w.h * z <= ar.bottom };
  };
  const [open, centre] = [await run(true), await run(false)];
  assert.ok(open.sight, "out of sight");
  assert.ok(open.moved <= centre.moved, `the view moved ${open.moved} where it moves ${centre.moved} on main`);
});

test("a double-click in the strip under a full lane's last card: the card is in the lane; a tap or click below the lane: it is not", () => {
  const made = (at: Point, anchor: "corner" | "centre") => {
    const a = app({ cards: [{ id: "k", x: 24, y: 72, w: 240, text: "a" + "\n".repeat(14), color: 1 }], lanes: [{ ...lane, w: 288 }] });
    a.newCard(at, anchor);
    return [a.model.board.cards.at(-1)!.y, a.model.board.lanes[0].h];
  };
  assert.deepEqual(made({ x: 24, y: 472 }, "corner"), [480, 552]);
  assert.deepEqual(made({ x: 144, y: 472 }, "centre"), [480, 552]);
  assert.deepEqual(made({ x: 24, y: 484 }, "corner"), [480, 480]);
  assert.deepEqual(made({ x: 144, y: 496 }, "centre"), [480, 480]);
});

test("a new card in a lane is fully inside it by finger, mouse and menu, and undone in one step", () => {
  for (const anchor of ["corner", "centre", "open"] as const) {
    for (const x of [300, 444, 586]) {
      const a = app({ cards: [], lanes: [{ ...lane, w: 288 }, { ...lane, id: "m", x: 288, w: 312 }] });
      const before = structuredClone(a.model.board);
      a.newCard({ x, y: 300 }, anchor);
      const c = a.model.board.cards[0];
      assert.ok(c.x >= 288 && c.x + c.w <= 600 && c.y === 72, `${anchor} at ${x}: ${c.x}, ${c.y}`);
      a.model.update((b) => R.setText(b, c.id, "word"));
      a.endEditing();
      a.model.undo();
      assert.deepEqual(a.model.board, before, `${anchor} at ${x}, undone`);
    }
  }
});

test("a tap by a lane: in its left or right half the card is in it, next to it the card is beside it, between two too close for a card in the nearer", () => {
  const tap = (x: number, ...xs: number[]) => {
    const a = app({ cards: [], lanes: xs.map((x) => ({ ...lane, id: `${x}`, x, w: 288 })) });
    a.newCard({ x, y: 300 });
    return [a.model.board.cards[0].x, a.model.board.cards[0].y];
  };
  assert.deepEqual(tap(20, 0), [24, 72]);
  assert.deepEqual(tap(100, 0), [24, 72]);
  assert.deepEqual(tap(268, 0), [24, 72]);
  assert.deepEqual(tap(-40, 0), [-240, 288]);
  assert.deepEqual(tap(328, 0), [288, 288]);
  assert.deepEqual(tap(328, 0, 528), [288, 288]);
  assert.deepEqual(tap(309, 0, 336), [24, 72]);
  assert.deepEqual(tap(315, 0, 336), [360, 72]);
});

test("a new card in a lane lines up with one dropped there, by finger, mouse and menu", () => {
  for (const w of [96, 288, 552, 840]) {
    for (const anchor of ["corner", "centre", "open"] as const) {
      for (let x = 30; x < w; x += 60) {
        const a = app({ cards: [{ id: "k", x: 2000, y: 0, w: 240, text: "a", color: 1 }], lanes: [{ ...lane, w }] });
        const b = a.model.board, room = { heightOf: a.heightOf, base: R.layout(b, new Set(["k"])) };
        a.model.update((b) => {
          R.card(b, "k")!.x = x - R.CARD_W / 2;
          R.card(b, "k")!.y = 200;
          R.land(b, new Set(["k"]), room);
        });
        a.newCard({ x, y: 300 }, anchor);
        assert.equal(a.model.board.cards[1].x, R.card(a.model.board, "k")!.x, `${anchor} at ${x} of ${w}`);
      }
    }
  }
});

/** + → Card `n` times, each given its number, the view's centre where the view is by then; the cards as they stand, top first. */
function numbered(a: App, n: number, text = (i: number) => `${i}`) {
  const made: string[] = [];
  for (let i = 1; i <= n; i++) {
    a.newCard(a.view.toWorld(a.view.centre()), "open");
    made.push([...a.state.selection][0]!);
    a.model.update((b) => R.setText(b, made.at(-1)!, text(i)));
    a.endEditing();
  }
  const cards = made.map((id) => R.card(a.model.board, id)!);
  return { cards, order: [...cards].sort((p, q) => p.y - q.y).map((c) => c.text[0]).join("") };
}

test("cards made one after another with + stand in the order made, in a lane and without one, on a phone too (#630)", () => {
  for (const phone of [false, true]) for (const lanes of [[], [{ ...lane, w: 288, h: 720 }], [{ ...lane, w: 552, h: 720 }]]) {
    const a = app({ cards: [], lanes });
    if (phone) (a.view as FakeView).screen = PHONE;
    const at = a.view.toWorld(a.view.centre());
    for (const l of a.model.board.lanes) l.x = R.snap(at.x - 144);
    // of one line and of five
    const { cards, order } = numbered(a, 7, (i) => i + "\nmore".repeat(i % 2 * 4)), what = `${phone ? "phone" : "desktop"}, lane of ${lanes[0]?.w}`;
    assert.equal(order, "1234567", what);
    assert.equal(new Set(cards.map((c) => c.x)).size, 1, what);
    assert.deepEqual(overlaps(a), [], what);
    assert.equal(cards.every((c) => a.model.board.lanes.some((l) => inLane(a, c, l))), lanes.length > 0, what);
  }
});

test("a card made with + goes right below the last one, before what stood below that, and past a loose card in its way", () => {
  const k = (id: string, x: number, y: number) => ({ id, x, y, w: 240, text: id, color: 1 });
  const inA = app({ cards: [k("a", 24, 72), k("b", 24, 144)], lanes: [{ ...lane, w: 288 }] });
  plus(inA, { x: 144, y: 170 });
  // one put below it by hand
  inA.model.update((b) => void b.cards.push(k("c", 24, 300)));
  plus(inA, { x: 144, y: 440 });
  const text = [...inA.model.board.cards].sort((p, q) => p.y - q.y).map((c) => c.text).join(" ");
  assert.equal(text, "a b word word c");
  const loose = app({ cards: [k("a", 500, 300)], lanes: [] });
  const first = plus(loose, { x: 620, y: 200 }), second = plus(loose, { x: 620, y: 200 });
  assert.deepEqual([first.x, second.x, second.y], [504, 504, 384]);
});

/** As many lines as `n` says. */
const lines = (n: number) => Array.from({ length: n }, (_, i) => `${n}.${i}`).join("\n");

test("cards of up to seven lines made with +, each after a reload, never come to lie on one another as they are written", () => {
  for (const phone of [false, true]) for (const order of [[1, 2, 3, 4, 5, 6, 7], [7, 6, 5, 4, 3, 2, 1], [1, 7, 1, 7, 1, 7], [1, 3, 1, 5, 2, 7]]) {
    let board: Board = { cards: [], lanes: [] };
    for (const n of order) {
      const a = app(board);
      if (phone) (a.view as FakeView).screen = PHONE;
      numbered(a, 1, () => lines(n));
      assert.deepEqual(overlaps(a), [], `${phone ? "phone" : "desktop"}, ${order}, at ${n}`);
      board = structuredClone(a.model.board);
    }
  }
});

test("the next card made with + has room for seven lines below the last one, with a loose card close below that too", () => {
  for (const gap of [72, 144, 216, 240, 264]) {
    const a = app({ cards: [], lanes: [] }), first = plus(a, { x: 620, y: 200 });
    a.model.update((b) => void b.cards.push({ id: "k", x: first.x, y: first.y + 48 + gap, w: 240, text: "k", color: 1 }));
    const { cards: [next] } = numbered(a, 1, () => lines(7));
    assert.deepEqual(overlaps(a), [], `${gap}`);
    assert.ok(next!.x === first.x && next!.y > first.y, `${gap}: below`);
  }
});

test("a card by a double-click or a double tap goes where one points, after one by + too, and + goes on from its own last", () => {
  const a = app({ cards: [], lanes: [] });
  const first = plus(a, { x: 620, y: 200 });
  for (const anchor of ["corner", "centre"] as const) {
    a.newCard({ x: 960, y: 480 }, anchor);
    const c = a.model.board.cards.at(-1)!;
    assert.deepEqual([c.x, c.y], anchor === "corner" ? [960, 480] : [840, 456]);
    a.model.update((b) => R.setText(b, c.id, "word"));
    a.endEditing();
  }
  const next = plus(a, { x: 620, y: 600 });
  assert.deepEqual([next.x, next.y], [first.x, first.y + 72]);
});

test("with the last card made with + deleted, out of view or on another board, the next goes to the middle of the view", () => {
  for (const gone of ["deleted", "left blank", "out of view", "another board"]) {
    const a = app({ cards: [], lanes: [] });
    const c = plus(a, { x: 620, y: 200 });
    if (gone === "deleted") a.removeSelection();
    if (gone === "left blank") {
      a.model.perform("Edit Card", (b) => {
        R.setText(b, c.id, "");
        R.finishEdit(b, c.id);
      });
    }
    if (gone === "out of view") a.view.setCamera({ x: 0, y: -5000, zoom: 1 });
    if (gone === "another board") {
      const b = structuredClone(a.model.board);
      a.load({ cards: [], lanes: [] });
      a.load(b);
    }
    const n = plus(a, { x: 620, y: 5600 });
    assert.deepEqual([n.x, n.y], [504, 5568], gone);
  }
});

test("with no card just made by +, the next goes to the end of the lane in view, and the view glides to show it, after Find too (#668)", async () => {
  for (const phone of [false, true]) for (const found of [false, true]) {
    const cards = Array.from({ length: 20 }, (_, i) => ({ id: `k${i}`, x: 24, y: 72 + i * 72, w: 240, text: `k${i}`, color: 1 }));
    const a = app({ cards, lanes: [{ ...lane, w: 288, h: 1536 }] });
    if (phone) (a.view as FakeView).screen = PHONE;
    lookAt(a, 144);
    if (found) a.reveal({ id: "k8", side: "title" });
    const c = plus(a, a.view.toWorld(a.view.centre())), what = `${phone} ${found}`;
    assert.deepEqual([c.x, c.y], [24, 1512], what);
    for (let t = 0; !(a.view as FakeView).still(); t += 20) {
      assert.ok(t < 3000, "never stood still");
      await sleep(20);
    }
    const tl = a.view.toScreen(c), area = a.view.area();
    assert.ok(tl.y >= area.top && tl.y + a.heightOf(c.id) * a.view.cam.zoom <= area.bottom, `${what}: out of sight`);
  }
});

const TWO: Lane[] = [{ id: "shop", x: 480, y: 24, w: 288, h: 720, title: "Shop" }, { id: "todo", x: 792, y: 24, w: 288, h: 720, title: "Todo" }];
/** The words of the cards in each lane, top first. */
const lanes = (a: App) => Object.fromEntries(a.model.board.lanes.map((l) =>
  [l.title, a.model.board.cards.filter((c) => inLane(a, c, l)).sort((p, q) => p.y - q.y).map((c) => c.text).join(" ")]));
/** Pans until world x `x` is at the middle of the view. */
const lookAt = (a: App, x: number) => a.view.setCamera({ ...a.view.cam, x: a.view.centre().x - x * a.view.cam.zoom });

test("+ → Card goes to the lane under the middle of the view, not the last card's, once one pans there, and back", () => {
  for (const phone of [false, true]) {
    const a = app({ cards: [], lanes: structuredClone(TWO) });
    if (phone) (a.view as FakeView).screen = PHONE;
    lookAt(a, 624);
    numbered(a, 3);
    lookAt(a, 936);
    numbered(a, 2, (i) => `t${i}`);
    assert.deepEqual(lanes(a), { Shop: "1 2 3", Todo: "t1 t2" });
    lookAt(a, 624);
    numbered(a, 1, () => "4");
    assert.deepEqual(lanes(a), { Shop: "1 2 3 4", Todo: "t1 t2" });
  }
});

test("a lane made after the last card takes the next ones, in the order made, wherever the view is on it", () => {
  for (const phone of [false, true]) for (const before of [0, 2]) {
    const a = app({ cards: [], lanes: [] });
    if (phone) (a.view as FakeView).screen = PHONE;
    const add = (title: string) => { a.newLane(); (a.view as FakeView).focused!.type(`${title}\n`); };
    add("Shop");
    numbered(a, before);
    add("Todo");
    // one put there by hand meanwhile: the next goes below it
    const todo = a.model.board.lanes[1]!;
    a.newCard({ x: todo.x + 144, y: todo.y + 72 });
    a.model.update((b) => R.setText(b, b.cards.at(-1)!.id, "hand"));
    a.endEditing();
    numbered(a, 3, (i) => `t${i}`);
    assert.deepEqual(lanes(a), { Shop: ["", "", "1 2"][before], Todo: "hand t1 t2 t3" }, `${phone} ${before}`);
  }
});

test("a lane made beside the one in the middle takes the cards until another comes under the middle, and not once one is back", () => {
  const find = (a: App, id: string) => a.reveal({ id, side: "title" });
  const scroll = (a: App, id: string) => {
    const from = a.view.toWorld(a.view.centre()).x, to = R.lane(a.model.board, id)!.x + 144;
    for (let i = 1; i <= 20; i++) lookAt(a, from + (to - from) * i / 20);
  };
  const third = { id: "done", x: 168, y: 24, w: 288, h: 720, title: "Done" };
  const ways: [string, (a: App, made: string) => void, string][] = [
    ["scrolled to it and back", (a, made) => { scroll(a, made); scroll(a, "shop"); }, "shop"],
    ["found it and went back", (a, made) => { find(a, made); find(a, "shop"); }, "shop"],
    ["scrolled past a third and back", (a) => { scroll(a, "done"); scroll(a, "shop"); }, "shop"],
    ["found a third and went back", (a) => { find(a, "done"); find(a, "shop"); }, "shop"],
    ["there, back, and the card made there undone", (a, made) => { numbered(a, 1); scroll(a, made); scroll(a, "shop"); a.undo(); }, "shop"],
    ["scrolled to it", (a, made) => scroll(a, made), "made"],
    ["scrolled a little", (a) => { lookAt(a, 700); lookAt(a, 600); }, "made"],
    ["zoomed a little", (a) => { for (const f of [1.1, 1 / 1.1, 1 / 1.1]) (a.view as FakeView).wheelZoom(a.view.centre(), f); }, "made"],
  ];
  for (const [way, go, want] of ways) {
    const a = app({ cards: [], lanes: structuredClone([TWO[0]!, third]) });
    lookAt(a, 624);
    a.newLane();
    (a.view as FakeView).focused!.type("Made\n");
    const made = a.model.board.lanes.at(-1)!;
    lookAt(a, 624);
    go(a, made.id);
    numbered(a, 2);
    assert.deepEqual(lanes(a), { Shop: "", Done: "", Made: "", [want === "shop" ? "Shop" : "Made"]: "1 2" }, way);
  }
});

test("with the last card undone, deleted, cut or left blank, the next goes below the one before it, in a lane and without one", () => {
  for (const gone of ["undone", "deleted", "cut", "left blank", "two undone"]) for (const l of [[], TWO]) {
    const a = app({ cards: [], lanes: structuredClone(l) });
    lookAt(a, 624);
    const { cards } = numbered(a, 6);
    if (gone === "left blank") {
      a.newCard(a.view.toWorld(a.view.centre()), "open");
      a.endEditing();
    }
    if (gone.endsWith("undone")) a.undo();
    if (gone === "two undone") a.undo();
    if (gone === "deleted") a.removeSelection();
    if (gone === "cut") a.cutSelection();
    const { cards: [next] } = numbered(a, 1, () => "NEW");
    const order = [...a.model.board.cards].sort((p, q) => p.y - q.y).map((c) => c.text).join(" ");
    assert.equal(order, { "left blank": "1 2 3 4 5 6 NEW", "two undone": "1 2 3 4 NEW" }[gone] ?? "1 2 3 4 5 NEW", gone);
    assert.equal(next!.x, cards[0]!.x, gone);
  }
});

test("the last card counts while half of it shows, not with a sliver left at any edge", () => {
  // the view is 1280 wide and shows from `top` down to `bottom`; where the card's top left is put, and whether it counts
  const a0 = app({ cards: [], lanes: [] }), { top, bottom, right } = a0.view.area();
  const at: [string, number, number, boolean][] = [
    ["5 px at the left", -235, 300, false], ["5 px at the right", right - 5, 300, false],
    ["5 px at the top", 480, top - 43, false], ["5 px at the bottom", 480, bottom - 5, false],
    ["half at the left", -120, 300, true], ["half at the right", right - 120, 300, true],
    ["half at the top", 480, top - 24, true], ["half at the bottom", 480, bottom - 24, true],
  ];
  for (const [where, x, y, counts] of at) {
    const a = app({ cards: [], lanes: [] });
    const c = plus(a, { x: 620, y: 300 });
    a.view.setCamera({ x: x - c.x, y: y - c.y, zoom: 1 });
    const { cards: [n] } = numbered(a, 1);
    assert.equal(n!.x === c.x && n!.y === c.y + 72, counts, where);
  }
});

/** An app whose view shows `theirs`, what another writes and has not finished, over its board, as the library sets it. */
function beside(board: Board, theirs: { [id: string]: Fields }) {
  const a = app(board), over = new Map(Object.entries(theirs));
  a.view.shown = () => overlaid(a.model.board, over);
  return { a, over, last: () => a.model.board.cards.at(-1)! };
}
const oneCard = (): Board => ({ cards: [{ id: "k", x: 24, y: 72, w: 240, text: "a", color: 1 }], lanes: [{ ...lane, w: 288 }] });
const written = (x: number, y: number, text = "") => ({ kind: "card", pos: [x, y], text });

test("a new card below one another is writing stays below it while it is typed into and once it is done, however theirs grows meanwhile", () => {
  for (const anchor of ["corner", "centre", "open"] as const) {
    const { a, over, last } = beside(oneCard(), { t: written(24, 144) });
    a.newCard({ x: 144, y: 230 }, anchor);
    const at = [last().x, last().y], id = last().id;
    assert.deepEqual(at, [24, 216], anchor);
    const type = (text: string) => {
      (a.view as FakeView).focused!.type(text);
      return [last().x, last().y];
    };
    assert.deepEqual(type("w"), at);
    over.set("t", written(24, 144, "one\ntwo\nthree"));
    assert.deepEqual(type("ord"), at, "typing goes on where it began");
    a.endEditing();
    assert.deepEqual([R.card(a.model.board, id)!.text, last().y], ["word", 216]);
    assert.deepEqual(a.model.board.cards.map((c) => c.id), ["k", id], "theirs is not on this board");
  }
});

test("+ → Card and + → Lane go to the free place beside what another is writing or naming", () => {
  for (const theirs of [written(600, 600, "one\ntwo\nthree"), { kind: "lane", pos: [600, 600], size: [288, 720], title: "" }]) {
    for (const make of ["newCard", "newLane"] as const) {
      const { a } = beside({ cards: [], lanes: [] }, { t: theirs });
      if (make === "newCard") a.newCard({ x: 700, y: 640 }, "open");
      else a.newLane({ x: 700, y: 640 });
      const { cards: [c], lanes: [l] } = a.model.board, mine = c ? R.cardRect(c, 48) : R.laneRect(l);
      const t = a.view.shown(), its = t.cards.find((x) => x.id === "t"), r = its ? a.view.rectOf(its) : R.laneRect(t.lanes.find((x) => x.id === "t")!);
      // a card over a lane joins it
      if (make === "newCard" && !its) assert.deepEqual([mine.x, mine.y], [624, 672]);
      else assert.ok(!R.intersects(mine, r), `${make} at ${mine.x}, ${mine.y}`);
    }
  }
});

test("cards made with + keep the order made below what another is writing under the last one, in a lane and without one, and once theirs is done", () => {
  for (const l of [[], [{ ...TWO[0]!, h: 240 }], [TWO[0]!]]) for (const text of ["", "one\ntwo\nthree"]) for (const phone of [false, true]) {
    const { a, over } = beside({ cards: [], lanes: structuredClone(l) }, {}), what = `${l[0]?.h} ${text.length} ${phone}`;
    if (phone) (a.view as FakeView).screen = PHONE;
    lookAt(a, 624);
    const { cards: [first] } = numbered(a, 1, () => "1");
    const theirs = written(first!.x, first!.y + 72, text);
    over.set("t", theirs);
    numbered(a, 1, () => "2");
    numbered(a, 1, () => "3");
    const order = () => [...a.view.shown().cards].sort((p, q) => p.y - q.y).map((c) => (c.id === "t" ? "t" : c.text)).join("");
    const clear = () => {
      const rs = a.view.shown().cards.map((c) => a.view.rectOf(c));
      return rs.every((r, i) => rs.slice(i + 1).every((s) => !R.intersects(r, s)));
    };
    assert.deepEqual([order(), clear()], ["1t23", true], what);
    over.clear();
    a.model.update((b) => {
      b.cards.push({ id: "t", x: theirs.pos[0]!, y: theirs.pos[1]!, w: 240, text, color: 1 });
      a.stack(b);
    });
    assert.deepEqual([order(), clear(), R.card(a.model.board, "t")!.y], ["1t23", true, theirs.pos[1]], `${what}, done`);
  }
});

test("a lane made while another names one goes right of the last made and clear of theirs, and takes the cards though theirs is in the middle, until one pans", () => {
  const { a, over } = beside({ cards: [], lanes: [] }, {});
  const add = (title: string) => { a.newLane(); (a.view as FakeView).focused!.type(`${title}\n`); };
  lookAt(a, 624);
  add("Mon");
  const mon = a.model.board.lanes[0]!;
  over.set("t", { kind: "lane", pos: [mon.x + 312, mon.y], size: [288, 720], title: "" });
  add("Tue");
  const tue = a.model.board.lanes[1]!;
  assert.deepEqual([tue.x, tue.y], [mon.x + 624, mon.y]);
  // the view goes on just far enough to show it, which leaves theirs in the middle
  const { x, zoom } = a.view.camera.goal(), middle = (a.view.centre().x - x) / zoom;
  assert.equal(R.laneUnder(a.view.shown(), { x: middle, y: mon.y + 72, w: 0, h: 0 }), "t");
  numbered(a, 1);
  assert.deepEqual(lanes(a), { Mon: "", Tue: "1" });
  lookAt(a, mon.x + 144);
  lookAt(a, mon.x + 312 + 144);
  const { cards: [c] } = numbered(a, 1, () => "2");
  assert.ok(R.inLane(R.laneRect(R.lane(a.view.shown(), "t")!), R.cardRect(c!, 48)), "in theirs, once one came back to it");
});
