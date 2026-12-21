// + → Card (#526): each new card is put in a free spot near the view's centre, not on the last one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import { fakePorts, FakeView, PHONE } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const plus = (app: App) => {
  app.newCard(app.view.toWorld(app.view.centre()), "open");
  type(app);
};

/** Types a word and leaves the card, as an empty card would be dropped. */
const type = (app: App) => {
  app.model.update((b) => R.setText(b, b.cards.at(-1)!.id, "word"));
  app.endEditing();
};

test("+ → Card three times leaves three cards that do not overlap", () => {
  const app = new App({ cards: [], lanes: [] }, { ...fakePorts, view: (app) => new FakeView(app) });
  for (let i = 0; i < 3; i++) plus(app);
  const rs = app.model.board.cards.map((c) => R.cardRect(c, app.heightOf(c.id)));
  assert.equal(rs.length, 3);
  for (const [i, p] of rs.entries()) for (const q of rs.slice(i + 1)) assert.ok(!R.intersects(p, q), `${JSON.stringify(p)} on ${JSON.stringify(q)}`);
});

test("+ → Card on a phone's narrow screen puts each new card in sight", async () => {
  const app = new App({ cards: [], lanes: [] }, { ...fakePorts, view: (app) => new FakeView(app) });
  (app.view as FakeView).screen = { ...PHONE, w: 375, h: 812, top: 120, bottom: 712 };
  for (let i = 0; i < 4; i++) {
    app.newCard(app.view.toWorld(app.view.centre()), "open");
    await sleep(400);
    const id = app.model.board.cards.at(-1)!.id;
    const w = app.view.rectOf(R.card(app.model.board, id)!), z = app.view.cam.zoom, a = app.view.area();
    const tl = app.view.toScreen(w), r = { left: tl.x, top: tl.y, right: tl.x + w.w * z, bottom: tl.y + w.h * z };
    assert.ok(r.left >= a.left && r.right <= a.right && r.top >= a.top && r.bottom <= a.bottom, `card ${i} out of sight: ${JSON.stringify([r, a])}`);
    type(app);
  }
});
