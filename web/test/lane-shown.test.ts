// The lane named beside the + is the one its new card goes into (F6), wherever the view is and whatever was made before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import { overlaid, type Fields } from "../sync/overlay.ts";
import type { Board } from "../types.ts";
import { ANDROID, DESKTOP, fakePorts, FakeView, MINI } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const app = (board: Board) => new App(board, { ...fakePorts, view: (app) => new FakeView(app) });

/** + → Card and a word: the lane the card is in, by its centre as it is drawn. */
function plus(a: App) {
  a.newCard(a.view.toWorld(a.view.centre()), "open");
  const id = [...a.state.selection][0]!;
  a.model.update((b) => R.setText(b, id, "word"));
  a.endEditing();
  a.select([]);
  const b = a.view.shown(), c = R.card(b, id)!, r = R.cardRect(c, a.heightOf(id));
  return b.lanes.filter((l) => R.inLane(R.laneRect(l), r)).map((l) => l.id);
}

/** Numbers from 0 up to `n`, the same for the same seed. */
function drawing(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

test("the lane shown is where the card goes: over drawn boards, on each screen, panned and zoomed, card after card", () => {
  let inOne = 0, inNone = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const n = drawing(seed), lanes = Array.from({ length: n(6) }, (_, i) => ({ id: `l${i}`, x: i * 336 + n(3) * 24, y: n(4) * 48, w: 288 + n(2) * 264, h: 480 + n(12) * 48, title: `Lane ${i}` }));
    for (const [i, l] of lanes.entries()) if (i) l.x = Math.max(l.x, lanes[i - 1]!.x + lanes[i - 1]!.w + n(3) * 24);
    const cards = Array.from({ length: n(9) }, (_, i) => ({ id: `c${i}`, x: n(70) * 24, y: n(40) * 24, w: 240, text: "a\n".repeat(n(4)), color: 1 }));
    const a = app({ lanes, cards });
    (a.view as FakeView).screen = [DESKTOP, MINI, ANDROID][seed % 3]!;
    for (let i = 0; i < 6; i++) {
      // not each time, as the next card may go by the last one made
      const c = a.view.centre(), zoom = [0.25, 0.5, 1, 2][n(4)]!;
      if (n(3)) a.view.openAt({ x: c.x - (n(1500) - 100) * zoom, y: c.y - (n(900) - 100) * zoom, zoom });
      const l = a.laneForPlus(), where = `seed ${seed}, card ${i}`;
      const into = plus(a);
      assert.deepEqual(into, l ? [l.id] : [], where);
      l ? inOne++ : inNone++;
    }
  }
  assert.ok(inOne > 200 && inNone > 200, `${inOne} in a lane, ${inNone} in none`);
});

const lane = (id: string, x: number) => ({ id, x, y: 0, w: 288, h: 720, title: id });

test("it changes as one pans, and as the lane goes", () => {
  const a = app({ cards: [], lanes: [lane("l", 0), lane("m", 336)] });
  const over = (x: number) => (a.view.openAt({ x: 600 - x, y: 0, zoom: 1 }), a.laneForPlus()?.id);
  assert.deepEqual([over(144), over(480), over(1200)], ["l", "m", undefined]);
  assert.equal(over(480), "m");
  a.model.perform("Delete", (b) => R.remove(b, new Set(["m"])));
  assert.equal(a.laneForPlus(), undefined);
  a.model.undo();
  assert.equal(a.laneForPlus()?.id, "m");
});

test("after a card made with +, it is that card's lane while the card is seen, also with the middle beside the lane", () => {
  const a = app({ cards: [], lanes: [lane("l", 0)] });
  a.view.openAt({ x: 600 - 144, y: 0, zoom: 1 });
  assert.deepEqual(plus(a), ["l"]);
  a.view.openAt({ x: 600 - 500, y: 0, zoom: 1 });
  assert.equal(a.laneForPlus()?.id, "l");
  assert.deepEqual(plus(a), ["l"]);
  a.view.openAt({ x: 600 - 3000, y: 0, zoom: 1 });
  assert.equal(a.laneForPlus(), undefined);
});

test("a lane another moves counts where it is drawn", () => {
  const a = app({ cards: [], lanes: [lane("l", 0)] });
  a.view.openAt({ x: 600 - 1144, y: 0, zoom: 1 });
  assert.equal(a.laneForPlus(), undefined);
  const live = new Map<string, Fields>([["l", { pos: [1000, 0] }]]);
  a.overlay = () => live;
  assert.equal(overlaid(a.model.board, live).lanes[0]!.x, 1000);
  assert.equal(a.laneForPlus()?.id, "l");
});

test("on a board as it first opens, the label names the lane the card goes into, between two lanes too", () => {
  // the lane's number for one to six lanes
  for (const [screen, want] of [[MINI, [0, 0, 0, 0, 0, 0]], [DESKTOP, [0, 0, 1, 1, 2, 2]]] as const) {
    want.forEach((w, i) => {
      const a = app({ cards: [], lanes: Array.from({ length: i + 1 }, (_, j) => lane(`${j}`, j * 336)) });
      (a.view as FakeView).screen = screen;
      a.view.openAt(a.opening());
      assert.deepEqual([a.laneForPlus()?.id, plus(a)], [`${w}`, [`${w}`]], `${i + 1} lanes, ${screen.w} wide`);
    });
  }
});
