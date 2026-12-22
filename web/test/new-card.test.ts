// + → Card (#526): a new card goes where one let go at the view's centre would: into a lane there, else in a free spot,
// never on another card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import { sampleBoard } from "../sample.ts";
import { overlaid, type Fields } from "../sync/overlay.ts";
import type { Board, Card, Point } from "../types.ts";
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
const inLane = (a: App, c: Card) => R.inLane(R.laneRect(lane), R.cardRect(c, a.heightOf(c.id)));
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
    await sleep(500);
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
