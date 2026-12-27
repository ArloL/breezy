// Where cards cut go by the click since: the rule by the cases of BreezyKit/Tests/Fixtures/cut-goes.json, which
// CutGoesTests.swift plays too, and which clicks count, by a mouse and a finger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../app.ts";
import { clipHTML, readClip } from "../clip.ts";
import { Gestures } from "../gestures.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import type { Board, Clip } from "../types.ts";
import { fakePorts } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

type At = [x: number, y: number];
interface Case {
  name: string;
  clip: string[];
  click?: At;
  /** How wide lane m is, 288 if it does not say. */
  wide?: number;
  gone?: string[];
  moved?: Record<string, At>;
  times?: number;
  from?: string;
  undone?: true;
  /** Where cards are in the end, those of the clip by their last copy. */
  want: Record<string, At>;
}

const card = (id: string, x: number, y: number) => ({ id, x, y, w: 240, text: id, color: 1 });
/** Lane l with a, b and c, lane m with p and q, and f loose. */
function board(wide = 288): Board {
  const b: Board = {
    cards: [card("a", 24, 72), card("b", 24, 144), card("c", 24, 216), card("p", 432, 72), card("q", 432, 144), card("f", 1008, 24)],
    lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 720, title: "L" }, { id: "m", x: 408, y: 0, w: wide, h: 720, title: "M" }],
  };
  R.gravity(b, h48);
  return b;
}
const h48 = () => 48;

for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/cut-goes.json", import.meta.url), "utf8")) as Case[]) {
  test(`cut, then ${c.name}`, () => {
    const b = board(c.wide), clip = R.clip(b, c.from ?? "B", new Set(c.clip), h48)!;
    if (!c.undone) R.remove(b, new Set(c.clip));
    R.gravity(b, h48);
    const [x, y] = c.click ?? [0, 0], on = b.cards.find((k) => R.contains(R.cardRect(k, 48), x, y));
    const click = c.click && R.clicked(b, { x, y }, on?.id, h48);
    R.remove(b, new Set(c.gone));
    for (const [id, [x, y]] of Object.entries(c.moved ?? {})) Object.assign(R.card(b, id)!, { x, y });
    R.gravity(b, h48);
    let ids: string[] = [];
    for (let i = 0; i < (c.times ?? 1); i++) ids = R.paste(b, clip, { board: "B", centre: { x: 3000, y: 3000 }, click }, h48);
    const at = (id: string) => R.card(b, c.clip.includes(id) ? ids[clip.cards.findIndex((k) => k.id === id)] : id)!;
    assert.deepEqual(Object.fromEntries(Object.keys(c.want).map((id) => [id, [at(id).x, at(id).y]])), c.want);
  });
}

/** An app with that board, `cut` cut, the clip as the clipboard gives it back, and a mouse and a finger. */
function apped(...cut: string[]) {
  const app = new App(board(), fakePorts), mouse = new Mouse(app), finger = new Gestures(app.input);
  let t = 0;
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  app.select(cut);
  const clip = readClip(clipHTML(app.cutSelection()!))!;
  const down = (x: number, y: number, shiftKey = false) => mouse.down({ x, y, shiftKey, altKey: false }, (t += 1000));
  return {
    app, clip, mouse, finger, down,
    click: (x: number, y: number, shift = false) => { down(x, y, shift); mouse.up({ x, y }); },
    tap: (x: number, y: number) => { finger.down(1, x, y, (t += 1000)); finger.up(1, x, y, t + 50); },
    /** Where the one card pasted is. */
    paste(k: Clip = clip) {
      app.paste(k);
      const c = R.card(app.model.board, [...app.state.selection][0])!;
      return [c.x, c.y];
    },
  };
}
const home = [24, 72], end = [432, 216], below = [432, 144];

test("the last click since the cut counts, a mouse's or a finger's, and is one step to undo", () => {
  for (const how of ["click", "tap"] as const) {
    const s = apped("a"), was = structuredClone(s.app.model.board), steps = s.app.model.undos.length;
    s[how](500, 90);
    s[how](500, 600);
    assert.deepEqual(s.paste(), end, how);
    assert.equal(s.app.model.undos.length, steps + 1);
    s.app.undo();
    assert.deepEqual(s.app.model.board, was);
    s[how](500, 90);
    assert.deepEqual(s.paste(), below, how);
  }
});

test("a click on a lane's header and one with Shift count too", () => {
  const s = apped("a");
  s.click(500, 20);
  assert.deepEqual(s.paste(), end);
  const u = apped("a");
  u.click(500, 90, true);
  assert.deepEqual(u.paste(), below);
});

test("a click before the cut, a drag, a pan, a hold and a press called off are none", () => {
  const app = new App(board(), fakePorts), mouse = new Mouse(app);
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  mouse.down({ x: 500, y: 600, shiftKey: false, altKey: false }, 0);
  mouse.up({ x: 500, y: 600 });
  app.select(["a"]);
  app.paste(app.cutSelection()!);
  const c = R.card(app.model.board, [...app.state.selection][0])!;
  assert.deepEqual([c.x, c.y], home);

  const box = apped("a");
  box.down(500, 600);
  box.mouse.move({ x: 520, y: 640 });
  box.mouse.up({ x: 520, y: 640 });
  assert.deepEqual(box.paste(), home, "a box drawn");

  const off = apped("a");
  off.down(500, 600);
  off.mouse.cancel();
  assert.deepEqual(off.paste(), home, "called off");

  const pan = apped("a");
  pan.finger.down(1, 500, 600, 0);
  pan.finger.move(1, 500, 500, 50);
  pan.finger.up(1, 500, 500, 100);
  pan.app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  assert.deepEqual(pan.paste(), home, "a pan");

  const held = apped("a");
  held.finger.down(1, 500, 90, 0);
  held.finger.tick(400);
  held.finger.up(1, 500, 90, 500);
  assert.deepEqual(held.paste(), home, "a hold");
});

test("a box let go within the slop of its press is a click too", () => {
  for (const [slip, want] of [[1, end], [3, end], [20, home]] as const) {
    const s = apped("a");
    s.down(500, 600);
    s.mouse.move({ x: 500 + slip, y: 600 });
    s.mouse.up({ x: 500 + slip, y: 600 });
    assert.deepEqual(s.paste(), want, `${slip} pt`);
  }
});

test("a copy, and another program's text, go where they went before, whatever was clicked", () => {
  const s = apped("a");
  s.app.select(["b"]);
  const copy = s.app.copySelection()!;
  s.click(500, 600);
  assert.deepEqual(s.paste(copy), [24, 144], "below its original");
  assert.deepEqual(s.paste(), home, "what was cut before the copy has no click");

  const t = apped("a"), u = apped("a");
  t.click(500, 600);
  for (const x of [t, u]) x.app.pasteText("Milk", { x: 2000, y: 1000 });
  const at = ({ app }: typeof t) => { const c = R.card(app.model.board, [...app.state.selection][0])!; return [c.x, c.y]; };
  assert.deepEqual(at(t), at(u));
});

test("a click counts on the board it was on, that of the cut or another", () => {
  const s = apped("a"), first = structuredClone(s.app.model.board);
  const on = (id: string, b: Board) => { s.app.library = { id } as App["library"]; s.app.load(structuredClone(b)); s.app.view.setCamera({ x: 0, y: 0, zoom: 1 }); };
  const clip = { ...s.clip };
  s.click(500, 90);
  const other = board();
  R.remove(other, new Set(["a"]));
  on("other", other);
  const none = s.paste();
  assert.notDeepEqual(none, below, "clicked on the first board only");
  s.app.undo();
  s.click(500, 600);
  assert.deepEqual(s.paste(clip), end);
  on("", first);
  assert.deepEqual(s.paste(clip), below, "back on the first board");
});
