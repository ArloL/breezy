// The zoom on a phone with larger text: what a board first opened is shown at, and what an edit zooms to. Cards keep
// their size, so the zoom alone makes them larger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "../app.ts";
import { fakePorts, MINI, type FakeView } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

/** A phone's board of one card, shown at `zoom`, with the phone's text `text` times its default. */
function phone(text: number, { zoom = 0.75, w = 360, touching = true } = {}) {
  const app = new App({ cards: [{ id: "a", x: 0, y: 0, w: 240, text: "a", color: 1 }], lanes: [] }, fakePorts);
  const view = app.view as FakeView;
  app.touching = touching;
  view.screen = { ...MINI, w, text };
  view.setCamera({ x: 20, y: 100, zoom });
  return { app, view };
}

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a}, not ${b}`);

test("editing a card zooms to 100 % times the phone's text size, no further than shows the card's width", () => {
  for (const [text, w, zoom] of [[1, 360, 1], [1.15, 360, 1.15], [1.5, 360, 328 / 240], [1.5, 375, 343 / 240], [1.5, 430, 1.5], [1.5, 260, 1]] as const) {
    const { app, view } = phone(text, { w });
    app.beginEdit("a");
    near(view.camera.goal().zoom, zoom);
    app.endEditing();
    near(view.camera.goal().zoom, zoom);
  }
});

test("a turned card's back zooms as its front does, and fits the screen there", () => {
  const { app, view } = phone(1.5);
  app.turn("a");
  app.beginEdit("a");
  const { zoom } = view.camera.goal();
  near(zoom, 328 / 240);
  view.setCamera(view.camera.goal());
  near(view.rectOf(app.model.board.cards[0]!).w * zoom, 328);
});

test("a zoom beyond the edit's is left as set, as are a pointer's and a lane's naming", () => {
  for (const [at, options] of [[2, {}], [1.45, {}], [0.5, { touching: false }]] as const) {
    const { app, view } = phone(1.5, { zoom: at, ...options });
    app.beginEdit("a");
    near(view.camera.goal().zoom, at);
  }
  const { app, view } = phone(1.5);
  app.newLane();
  near(view.camera.goal().zoom, 0.75);
});

test("the text size changed with a board open or a card in hand moves nothing until the next edit", () => {
  const { app, view } = phone(1);
  app.beginEdit("a");
  view.setCamera(view.camera.goal());
  const cam = { ...view.cam };
  view.screen = { ...view.screen, text: 1.3 };
  view.focused!.type("!");
  app.endEditing();
  assert.deepEqual(view.camera.goal(), cam);
  app.beginEdit("a");
  near(view.camera.goal().zoom, 1.3);
});

test("a board first opened is shown at 75 % times the phone's text size, unless all of it shows as large as that", () => {
  const { app, view } = phone(1.3);
  app.load({ cards: [], lanes: [] });
  near(view.cam.zoom, 0.975);
  app.load({ cards: [{ id: "a", x: 0, y: 0, w: 240, text: "a", color: 1 }], lanes: [] });
  near(view.cam.zoom, 1);
  // kept, its zoom is what it was left at
  app.load(app.model.board, { x: 0, y: 0, zoom: 0.5 });
  near(view.cam.zoom, 0.5);
});
