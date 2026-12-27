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

test("Find closed by Esc selects the card or lane it shows, and else leaves the selection", () => {
  const app = new App({ ...board(), lanes: [{ id: "l", x: 600, y: 0, w: 288, h: 240, title: "Garden" }] }, fakePorts);
  for (const id of ["b", "l"]) {
    app.reveal({ id, side: "front" } as never);
    app.endFind(true);
    assert.deepEqual([...app.state.selection], [id]);
  }
  app.select(["a"]);
  app.unfind();
  app.endFind(true);
  assert.deepEqual([...app.state.selection], ["a"]);
});

test("a card turned by hand does not turn again for a search after Find closed and it was turned back", () => {
  const app = new App({ cards: board().cards.map((c) => ({ ...c, notes: "" })), lanes: [] }, fakePorts);
  app.turn("a");
  app.reveal({ id: "b", side: "front" } as never);
  app.endFind();
  app.turn(null);
  app.reveal({ id: "b", side: "front" } as never);
  app.unfind();
  assert.equal(app.state.turned, null);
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

/** `app`'s board once its camera rests, each frame drawn at once. */
const rests = (view: FakeView) => {
  for (let t = performance.now(); view.camera.moving; view.camera.stepNow(t += 16));
  return view.cam;
};
const tall = (more = {}) => {
  const app = new App({ cards: [{ id: "c", x: 480, y: 4800, w: 240, text: TALL, color: 1, ...more }], lanes: [] }, fakePorts), view = app.view as FakeView;
  view.screen = { ...MINI, top: 114 };
  return { app, view };
};

test("a board coasting stops for a hit in view already, which it carried on out of view", () => {
  for (const speed of [-3, 3]) for (const at of [240, 540]) {
    const { app, view } = tall();
    view.setCamera({ x: -420, y: at - (4800 + 12 + 24 * 60), zoom: 1 });
    const from = view.cam.y;
    view.camera.coast({ x: 0, y: speed });
    app.reveal(R.search(app.model.board, line(60))[0]!);
    assert.ok(Math.abs(rests(view).y - from) <= 1, `coasting at ${speed}, the hit at ${at} went on by ${view.cam.y - from}`);
  }
});

test("a board on its way to a hit still gets there when the next hit shows there too", () => {
  const { app, view } = tall(), hit = (n: number) => app.reveal(R.search(app.model.board, line(n))[0]!);
  hit(60);
  const to = view.camera.goal();
  hit(59);
  assert.deepEqual({ ...rests(view) }, to);
});

test("a card turned for a hit on its other side moves the board the least from what showed", () => {
  const { app, view } = tall({ notes: TALL.replaceAll("line", "note") }), hit = (q: string) => {
    app.reveal(R.search(app.model.board, q)[0]!);
    return { ...rests(view) };
  };
  // at the top of what shows, with room above it for the 48 kept clear
  view.setCamera({ x: -464, y: 300 - (4800 + 24 * 60), zoom: 1 });
  const from = { ...view.cam };
  assert.equal(hit("note 160").y, from.y, "front to back");
  assert.equal(hit("line 160").y, from.y, "back to front");
});

test("a hit is found where it is once someone else has changed the text before it", () => {
  const { app, view } = tall(), [m] = R.search(app.model.board, line(60));
  app.model.board.cards[0]!.text = "new\n".repeat(40) + TALL;
  app.reveal(m!);
  rests(view);
  const { y, h } = view.caretRect("c", false, app.model.board.cards[0]!.text.indexOf(line(60)))!;
  assert.ok(y >= 114 && y + h <= MINI.bottom, `the hit is at ${y}`);
});

test("a hit at a line's start is shown there, not at the end of the line before, where a browser may put a caret", () => {
  const { app, view } = tall(), drawn = view.caretRect.bind(view);
  view.setCamera({ x: 0, y: 0, zoom: 2 });
  view.caretRect = (id, back, at, char = false) => char ? drawn(id, back, at, char) : { ...drawn(id, back, at - 1)!, x: view.toScreen({ x: 480 + 200, y: 0 }).x };
  app.reveal(R.search(app.model.board, line(60))[0]!);
  rests(view);
  const l = drawn("c", false, TALL.indexOf(line(60)))!;
  assert.ok(l.x >= 0 && l.x < MINI.w / 2, `the hit's left edge is at ${l.x}`);
  assert.ok(l.y + l.h <= MINI.bottom - 48, `its bottom is at ${l.y + l.h} of ${MINI.bottom}`);
});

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

test("the next place on a tall card comes into view", () => {
  const { app, view } = tall({ text: `${TALL}\n${line(60)}` });
  view.setCamera({ x: 0, y: 0, zoom: 1 });
  const [, second] = R.search(app.model.board, line(60));
  app.reveal(second!);
  view.setCamera(view.camera.goal());
  const l = view.caretRect("c", false, app.model.board.cards[0]!.text.lastIndexOf(line(60)))!;
  assert.ok(l.y >= 114 && l.y + l.h <= MINI.bottom, `the second place is at ${l.y}`);
});

// F8: a card Find turned stayed turned when nothing matched any more.
const turnable = () => {
  const app = new App({ cards: ["a", "b"].map((id, i) => ({ id, x: 0, y: 200 * i, w: 240, text: `front ${id}`, notes: `back ${id}`, color: 1 })), lanes: [] }, fakePorts);
  const find = (q: string) => {
    const [m] = R.search(app.model.board, q);
    if (m) app.reveal(m);
    else app.unfind();
    return app.state.turned;
  };
  return { app, find };
};

test("a card Find turned turns back when nothing matches", () => {
  const { find } = turnable();
  assert.equal(find("back a"), "a");
  assert.equal(find("back b"), "b");
  assert.equal(find("back bx"), null);
});

test("a card turned by hand is turned again when nothing matches, whatever Find turned meanwhile", () => {
  for (const hit of ["back b", "front a"]) {
    const { app, find } = turnable();
    app.turn("a");
    assert.equal(find("piano"), "a");
    find(hit);
    assert.equal(find("piano"), "a", hit);
  }
});

test("Find closed turns back the card it turned, and leaves or has again the one turned by hand (F8)", () => {
  for (const byHand of [null, "a", "b"]) for (const hit of ["back b", "front b"]) for (const select of [false, true]) {
    const { app, find } = turnable();
    if (byHand) app.turn(byHand);
    find(hit);
    app.endFind(select);
    assert.equal(app.state.turned, byHand, `${byHand} by hand, then ${hit}`);
  }
});

test("a card Find turned over stays so once its person wrote on it, and Find turns none over on another board", () => {
  const { app, find } = turnable();
  find("back a");
  app.beginEdit("a");
  app.endFind();
  assert.equal(app.state.editing?.back, true);
  app.leaveEditing();
  assert.equal(app.state.turned, "a");
  find("front b");
  app.load(structuredClone(app.model.board));
  app.endFind();
  assert.equal(app.state.turned, null);
});

test("the front of a long back Find closes on is in sight, and the board stays where it is already", () => {
  for (const [notes, moves] of [[TALL, true], ["one\ntwo", false]] as const) {
    const { app, view } = tall({ text: "title", notes });
    app.reveal(R.search(app.model.board, notes.split("\n").at(-1)!)[0]!);
    view.setCamera(view.camera.goal());
    const from = { ...view.cam };
    app.endFind();
    const { y } = view.camera.goal(), top = 4800 + y;
    assert.ok(top >= MINI.top && top + 48 <= MINI.bottom, `the front at ${top}`);
    assert.equal(y !== from.y, moves);
  }
});

test("a card turned by hand after Find's turn stays as it was put", () => {
  const { app, find } = turnable();
  find("back a");
  app.turn("b");
  assert.equal(find("piano"), "b");
  find("back a");
  app.turn(null);
  assert.equal(find("piano"), null);
});

test("Find closed while its person writes turns no card over, where they had turned one by hand", () => {
  for (const hit of ["a", "b"]) {
    const { app, find } = turnable();
    app.turn("a");
    assert.equal(find(`front ${hit}`), null);
    app.beginEdit(hit);
    app.endFind();
    assert.deepEqual([app.state.turned, app.state.editing?.id, app.state.editing?.back], [null, hit, false], hit);
  }
});
