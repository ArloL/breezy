// What the selection bar acts on while a search shows its hit (#548), and what of the hit shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import { DESKTOP, fakePorts, MINI, type FakeView } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const board = () => ({
  cards: [
    { id: "a", x: 0, y: 0, w: 240, text: "milk", color: 1 },
    { id: "b", x: 0, y: 3000, w: 240, text: "bread", color: 1 },
  ],
  lanes: [],
});

test("a search hit shown leaves no other card selected for the bar and ⌫ to act on", () => {
  const app = new App(board(), fakePorts);
  app.select(["a"]);
  app.reveal({ id: "b", side: "front" } as never);
  assert.equal(app.state.found, "b");
  assert.deepEqual(app.selectedCards().map((c) => c.id), []);
  app.removeSelection();
  assert.deepEqual(app.model.board.cards.map((c) => c.id), ["a", "b"]);
});

test("a card selected while the hit shows stays selected when the hit is shown again", () => {
  const app = new App(board(), fakePorts);
  app.reveal({ id: "b", side: "front" } as never);
  app.select(["a"]);
  app.reveal({ id: "b", side: "front" } as never, true);
  assert.deepEqual(app.selectedCards().map((c) => c.id), ["a"]);
});

// Of a lane too big for the window the middle was shown, its name far above (#622).
const WINDOWS = { "a wide window": { ...DESKTOP, w: 1600, h: 1000, top: 114, bottom: 926 }, "an iPhone 13 mini": { ...MINI, top: 114 } };
for (const [where, screen] of Object.entries(WINDOWS)) {
  const shown = (rect: { w: number; h: number }, zoom: number) => {
    const app = new App({ cards: [], lanes: [{ id: "l", x: 480, y: 4800, title: "Garden", ...rect }] }, fakePorts), view = app.view as FakeView;
    view.screen = screen;
    view.setCamera({ x: 0, y: 0, zoom });
    app.reveal({ id: "l", side: "title" });
    const { x, y } = view.toScreen({ x: 480, y: 4800 });
    return { x, y, w: rect.w * zoom, h: rect.h * zoom };
  };

  test(`a search hit on a lane longer or wider than the window shows its name, on ${where}`, () => {
    for (const zoom of [0.5, 1, 2]) for (const rect of [{ w: 288, h: 4800 }, { w: 4800, h: 4800 }]) {
      const r = shown(rect, zoom), name = R.LANE_HEADER * zoom;
      assert.ok(r.y >= screen.top && r.y + name <= screen.bottom, `${rect.w}×${rect.h} at ${zoom}: its header at ${r.y}, the board from ${screen.top} to ${screen.bottom}`);
      assert.ok(r.x >= 0 && r.x < screen.w / 2, `${rect.w}×${rect.h} at ${zoom}: its left edge at ${r.x}`);
    }
  });

  test(`a search hit on a lane that only just fits the window's width is shown whole across, on ${where}`, () => {
    const zoom = 1.25, r = shown({ w: (screen.w - 8) / zoom, h: 4800 }, zoom);
    assert.equal(r.x + r.w / 2, screen.w / 2);
  });

  test(`a search hit on a lane that fits is centred, on ${where}`, () => {
    const r = shown({ w: 288, h: 240 }, 1);
    assert.deepEqual([r.x + r.w / 2, r.y + r.h / 2], [screen.w / 2, (screen.top + screen.bottom) / 2]);
  });
}

// Of a card taller than the window the middle was shown, wherever in it the hit was (#622).
const LINES = 120, line = (n: number) => `line ${n + 100}`;
const TALL = Array.from({ length: LINES }, (_, n) => line(n)).join("\n");
const SCREENS = { ...WINDOWS, "an iPhone 13 mini with its keyboard up": { ...MINI, up: true } };
for (const [where, screen] of Object.entries(SCREENS)) for (const side of ["front", "back"] as const) {
  const card = { id: "c", x: 480, y: 4800, w: 240, color: 1 };
  const finds = (text: string, zoom: number) => {
    const app = new App({ cards: [{ ...card, text: "title", [side === "back" ? "notes" : "text"]: text }], lanes: [] }, fakePorts), view = app.view as FakeView;
    view.screen = screen;
    view.keyboard = "up" in screen;
    view.setCamera({ x: 0, y: 0, zoom });
    /** Where the board goes for the hit `q`, and the hit's line there. */
    return (q: string) => {
      const [m] = R.search(app.model.board, q);
      app.reveal(m!);
      view.setCamera(view.camera.goal());
      const l = view.caretRect("c", side === "back", text.indexOf(q))!, a = view.area();
      return { cam: { ...view.cam }, r: view.rectOf(app.model.board.cards[0]!), top: l.y, bottom: l.y + l.h, x: l.x, a, shows: l.y >= a.top && l.y + l.h <= a.bottom && l.x >= a.left && l.x < a.right };
    };
  };

  test(`a search hit anywhere on the ${side} of a card taller than the window is in view, on ${where}`, () => {
    for (const zoom of [0.5, 1, 2]) for (const n of [0, 4, 60, 115, LINES - 1]) {
      const at = finds(TALL, zoom)(line(n));
      assert.ok(at.shows, `line ${n} at ${zoom}: ${JSON.stringify(at)}`);
    }
  });

  test(`the board stays for a hit in view already on the ${side} of a tall card, and goes no further than it must, on ${where}`, () => {
    const find = finds(TALL, 1), first = find(line(60)), next = find(line(61)), far = find(line(90));
    assert.ok(first.shows && next.shows && far.shows);
    // the second is a line further, the last far below: it comes in at the bottom
    assert.ok(Math.abs(next.cam.y - first.cam.y) <= 24, `from ${first.cam.y} to ${next.cam.y}`);
    assert.equal(far.a.bottom - far.bottom, 48);
    assert.deepEqual(find(line(89)).cam, far.cam);
  });

  test(`a search hit on the ${side} of a card that fits is shown with the card centred, on ${where}`, () => {
    const { r, cam, a } = finds("one\ntwo\nthree", 0.5)("three");
    assert.deepEqual([(r.x + r.w / 2) * 0.5 + cam.x, (r.y + r.h / 2) * 0.5 + cam.y], [(a.left + a.right) / 2, (a.top + a.bottom) / 2]);
  });
}

test("a hit far along a line of a tall card wider than the window is in view", () => {
  const app = new App({ cards: [{ id: "c", x: 480, y: 4800, w: 240, text: TALL, color: 1 }], lanes: [] }, fakePorts), view = app.view as FakeView;
  view.screen = MINI;
  view.setCamera({ x: 0, y: 0, zoom: 2 });
  // the fake draws every caret at its line's start
  const drawn = view.caretRect.bind(view);
  view.caretRect = (...of) => ({ ...drawn(...of)!, x: view.toScreen({ x: 480 + 200, y: 0 }).x });
  app.reveal(R.search(app.model.board, line(60))[0]!);
  view.setCamera(view.camera.goal());
  const { x } = view.toScreen({ x: 480 + 200, y: 0 });
  assert.ok(x >= 0 && x + 40 <= MINI.w, `the hit is at ${x} of ${MINI.w}`);
});

/** A phone on a card as tall as TALL on both sides, line 60 of its `side` shown, and frames run by hand. */
function onLine60(side: "front" | "back") {
  const notes = TALL.replaceAll("line", "note"), app = new App({ cards: [{ id: "c", x: 480, y: 4800, w: 240, text: TALL, notes, color: 1 }], lanes: [] }, fakePorts), view = app.view as FakeView;
  let t = 0, frame: ((t: number) => void) | null = null;
  Object.assign(view.camera, { now: () => t, raf: (f: (t: number) => void) => (frame = f, 1), caf: () => (frame = null) });
  const run = (ms = 20_000) => {
    for (const end = t + ms; frame && t < end;) {
      const f = frame;
      frame = null;
      f(t += 16);
    }
  };
  view.screen = MINI;
  view.setCamera({ x: 0, y: 0, zoom: 1 });
  const find = (q: string) => app.reveal(R.search(app.model.board, q)[0]!);
  find(side === "back" ? "note 160" : line(60));
  run();
  // from where it came in, near the foot, to mid screen
  view.setCamera({ ...view.cam, y: view.cam.y - 200 });
  return { app, view, find, run };
}

for (const v of [-3, 3]) test(`a hit shown on a tall card while the board coasts ${v < 0 ? "up" : "down"} stops it, and stays in view`, () => {
  const { view, find, run } = onLine60("front");
  view.camera.coast({ x: 0, y: v });
  run(32);
  const { y } = view.cam;
  find(line(60));
  run();
  assert.equal(view.cam.y, y);
});

test("the next hit of a tall card, in view where the board glides to, leaves the glide as it is", () => {
  const { view, find, run } = onLine60("front");
  find(line(90));
  run(100);
  const { spring } = view.camera.axes!.y!, v = spring!.v;
  assert.notEqual(v, 0);
  find(line(89));
  assert.equal(view.camera.axes!.y!.spring!.v, v);
});

for (const [side, q] of [["front", "note 160"], ["back", line(60)]] as const) test(`a tall card turned from its ${side} for a hit already in view there moves the board no further up or down`, () => {
  const { app, view, find, run } = onLine60(side), { y } = view.cam;
  find(q);
  assert.equal(app.state.turned, side === "front" ? "c" : null);
  run();
  assert.ok(Math.abs(view.cam.y - y) <= 24, `from ${y} to ${view.cam.y}`);
});

test("a step to a hit after the text before it changed shows where the hit is now", () => {
  const { app, view, run } = onLine60("front"), [m] = R.search(app.model.board, line(60));
  const { cards: [c] } = app.model.board, text = `${"new\n".repeat(60)}${TALL}`;
  app.model.replace({ cards: [{ ...c!, text }], lanes: [] });
  app.reveal(m!);
  run();
  const l = view.caretRect("c", false, text.indexOf(line(60)))!, a = view.area();
  assert.ok(l.y >= a.top && l.y + l.h <= a.bottom, `the hit is at ${l.y}, the board from ${a.top} to ${a.bottom}`);
});
