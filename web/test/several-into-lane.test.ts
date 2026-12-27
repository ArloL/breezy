// What goes into a lane with the card one holds of several, by the cases of
// BreezyKit/Tests/Fixtures/several-into-lane.json, which SeveralIntoLaneTests.swift plays too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../app.ts";
import { Gestures } from "../gestures.ts";
import { Mouse } from "../mouse.ts";
import { gravity } from "../rules.ts";
import type { Board, Point } from "../types.ts";
import { fakePorts } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** Lanes `[x, y, w, h]`; cards by id, `[x, y, height]`, 48 high unless they say. The `pick`ed ones, or with `alt` the pile
 * of the one held, are dragged `by` a card whose corner is let go at `to`. `held`: the tops of the others just before;
 * `want`: where every card rests, and `h` how high the lanes are then. */
interface Several {
  name: string;
  lanes: [number, number, number, number][];
  cards: { [id: string]: [number, number, number?] };
  pick: string[];
  alt?: true;
  by: string;
  to: [number, number];
  held: { [id: string]: number };
  want: { [id: string]: [number, number] };
  h: number[];
}

const sorted = <T>(entries: (readonly [string, T])[]) => Object.fromEntries(entries.sort());
const places = (b: Board) => sorted(b.cards.map((c) => [c.id, [c.x, c.y]] as const));

function play(c: Several, how: "mouse" | "finger") {
  const app = new App({
    cards: Object.entries(c.cards).map(([id, [x, y, h = 48]]) => ({ id, x, y, w: 240, text: Array(h / 24 - 1).fill(id).join("\n"), color: 1 })),
    lanes: c.lanes.map(([x, y, w, h], i) => ({ id: `l${i}`, x, y, w, h, title: "L" })),
  }, fakePorts);
  const was = structuredClone(app.model.board), mouse = new Mouse(app), finger = new Gestures(app.input);
  app.view.setCamera({ x: 0, y: 0, zoom: 1 });
  if (!c.alt) app.select(c.pick);
  const [x, y] = c.cards[c.by], from: Point = { x: x + 100, y: y + 20 }, to: Point = { x: c.to[0] + 100, y: c.to[1] + 20 };
  if (how === "mouse") {
    mouse.down({ ...from, shiftKey: false, altKey: !!c.alt }, 0);
    mouse.move(to);
  } else {
    finger.down(1, from.x, from.y, 0);
    finger.tick(400);
    finger.move(1, to.x, to.y, 401);
  }
  const { held } = app.state, b = () => app.model.board;
  const others = sorted(b().cards.filter((k) => !held.has(k.id)).map((k) => [k.id, k.y] as const));
  if (how === "mouse") mouse.up(to);
  else finger.up(1, to.x, to.y, 500);
  const got = { held: others, want: places(b()), h: b().lanes.map((l) => l.h) };
  gravity(b(), app.heightOf);
  assert.deepEqual(places(b()), got.want, "stacked again, as on the other device");
  app.undo();
  assert.deepEqual(b(), was, "one undo step");
  assert.equal(app.model.canUndo, false);
  return got;
}

for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/several-into-lane.json", import.meta.url), "utf8")) as Several[]) {
  for (const how of ["mouse", "finger"] as const) {
    if (c.alt && how === "finger") continue;
    test(`${c.name}, by ${how}`, () => {
      const got = play(c, how);
      if (process.env.PRINT) return console.log("GOT" + JSON.stringify({ name: c.name, how, ...got }));
      assert.deepEqual(got, { held: sorted(Object.entries(c.held)), want: sorted(Object.entries(c.want)), h: c.h });
    });
  }
}
