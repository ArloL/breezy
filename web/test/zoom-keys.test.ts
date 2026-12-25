// ⌘0, ⌘+ and ⌘− zoom about the selected card (#648): it stays where it is on the screen, wholly in view if it fits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { zoomPoint } from "../camera.ts";
import { perform } from "../keys.ts";
import { Mouse } from "../mouse.ts";
import * as R from "../rules.ts";
import type { Cam, Point, Rect } from "../types.ts";
import { DESKTOP, fakePorts, type FakeView } from "./fakes.ts";
import { fixture } from "./helpers/fixture.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

type V = [number, number, number, number];
const near = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);

test("where a zoom by a key holds still", () => {
  type Case = { name: string; view: V; selected: V[]; by: number; point: [number, number] | null; ends: V | null };
  for (const c of (fixture("zoom-point.json") as { cases: Case[] }).cases) {
    const [x, y, w, h] = c.view;
    const p = zoomPoint(c.selected.map(([x, y, w, h]) => ({ x, y, w, h })), { left: x, top: y, right: x + w, bottom: y + h }, c.by);
    if (!c.point) assert.equal(p, null, c.name);
    else {
      assert.ok(p && near([p.x, p.y], c.point), `${c.name}: ${JSON.stringify(p)}`);
      const r = c.selected[0]!;
      const ends = [p.x + (r[0] - p.x) * c.by, p.y + (r[1] - p.y) * c.by, r[2] * c.by, r[3] * c.by];
      assert.ok(near(ends, c.ends!), `${c.name}: ends at ${ends}`);
    }
  }
});

const card = (id: string, x: number, y: number) => ({ id, x, y, w: 240, text: id, color: 1 });

function desk(cam: Cam) {
  const app = new App({ cards: [card("a", 0, 0), card("b", 600, 300), card("far", 9000, 0)], lanes: [{ id: "l", x: 0, y: 600, w: 288, h: 240, title: "" }] }, fakePorts);
  const view = app.view as FakeView, mouse = new Mouse(app);
  view.screen = DESKTOP;
  view.setCamera(cam);
  const goal = () => view.camera.goal();
  const middle = (r: Rect, { x, y, zoom } = goal()): Point => ({ x: (r.x + r.w / 2) * zoom + x, y: (r.y + r.h / 2) * zoom + y });
  const rect = (id: string) => view.rectOf(R.card(app.model.board, id)!);
  /** How far `f`'s zooms move the middle of world rect `r` on the screen. */
  const moves = (r: Rect, f: () => void) => {
    const was = middle(r);
    f();
    const now = middle(r);
    return Math.hypot(now.x - was.x, now.y - was.y);
  };
  return { app, view, goal, middle, rect, moves, key: (k: "zoom-in" | "zoom-out" | "zoom-reset") => perform(app, k, mouse) };
}

for (const [name, sel] of [["card", "a"], ["lane", "l"]] as const) {
  test(`⌘0, ⌘+ and ⌘− leave the selected ${name} where it is, each pressed again before the zoom is done`, () => {
    const d = desk({ x: 300, y: 200, zoom: 0.4 });
    d.app.select([sel]);
    const r = sel === "a" ? d.rect("a") : R.laneRect(d.app.model.board.lanes[0]!);
    for (const [k, zoom] of [["zoom-in", 0.5], ["zoom-in", 0.625], ["zoom-out", 0.5], ["zoom-reset", 1]] as const) {
      assert.ok(d.moves(r, () => d.key(k)) < 1e-6, k);
      assert.ok(Math.abs(d.goal().zoom - zoom) < 1e-9, `${k}: ${d.goal().zoom}`);
    }
  });
}

test("with several selected, the middle of those in view stays", () => {
  const d = desk({ x: 300, y: 200, zoom: 0.4 });
  d.app.select(["a", "b", "far"]);
  assert.ok(d.moves({ x: 0, y: 0, w: 840, h: 300 + d.rect("b").h }, () => d.key("zoom-in")) < 1e-6);
});

test("a card written in counts as selected", () => {
  const d = desk({ x: 300, y: 200, zoom: 0.4 });
  // a finger's edit has zoomed to 100 % already
  d.app.touching = false;
  d.app.beginEdit("a");
  d.app.select([]);
  assert.equal(d.app.state.editing?.id, "a");
  assert.ok(d.moves(d.rect("a"), () => d.key("zoom-reset")) < 1e-6);
  assert.equal(d.goal().zoom, 1);
});

test("with nothing selected, or that out of view, the view's middle stays", () => {
  for (const sel of [[], ["far"]]) {
    const d = desk({ x: 300, y: 200, zoom: 0.4 }), c = d.view.centre(), w = d.view.toWorld(c);
    d.app.select(sel);
    assert.ok(d.moves({ ...w, w: 0, h: 0 }, () => d.key("zoom-reset")) < 1e-6);
  }
});

test("a selected card at the window's edge ends wholly in it", () => {
  const d = desk({ x: 2, y: 200, zoom: 0.4 });
  d.app.select(["a"]);
  d.key("zoom-reset");
  assert.ok(Math.abs(d.goal().x - d.view.area().left) < 1e-6, `${d.goal().x}`);
});
