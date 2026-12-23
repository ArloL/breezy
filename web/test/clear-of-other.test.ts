// What one puts on the board keeps clear of what another has not finished, which is only drawn: by the cases of
// BreezyKit/Tests/Fixtures/clear-of-other.json, which BreezyKit's ClearOfOtherTests play too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "../app.ts";
import * as R from "../rules.ts";
import type { Fields } from "../sync/overlay.ts";
import type { Board, Clip } from "../types.ts";
import { fakeHeight, fakePorts } from "./fakes.ts";

globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16) as unknown as number;
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

type Cards = { [id: string]: [number, number, number] };
type LiveOf = { [id: string]: Fields };
const text = (id: string, lines = 1) => [id, ...Array(lines - 1).fill("more")].join("\n");
const cards = (c: Cards) => Object.entries(c).map(([id, [x, y, lines]]) => ({ id, x, y, w: 240, text: text(id, lines), color: 1 }));
const fixtures = JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/clear-of-other.json", import.meta.url), "utf8"));

/** `copy` duplicated, or cut and pasted; or a card of another board pasted with the view's middle at `elsewhere`. */
interface Copy {
  name: string;
  cards: Cards;
  live: LiveOf;
  copy?: string[];
  cut?: boolean;
  elsewhere?: [number, number];
  want: [number, number];
}

for (const c of fixtures.copies as Copy[]) {
  test(c.name, () => {
    const app = new App({ cards: cards(c.cards), lanes: [] }, fakePorts), live = new Map(Object.entries(c.live));
    app.select(c.copy ?? []);
    const cut = c.cut ? app.cutSelection()! : null, was = structuredClone(app.model.board), steps = app.model.undos.length;
    app.overlay = () => live;
    let ids: string[];
    if (c.elsewhere) {
      const other: Clip = { v: 1, board: "other", cards: [{ id: "k", x: 0, y: 0, w: 240, h: fakeHeight("k"), text: "k", color: 1 }] };
      app.paste(other, { x: c.elsewhere[0], y: c.elsewhere[1] });
      ids = [...app.state.selection];
    } else if (cut) {
      app.paste(cut);
      ids = [...app.state.selection];
    } else ids = app.duplicateSelection();
    const copy = R.card(app.model.board, ids[0])!;
    assert.deepEqual([copy.x, copy.y], c.want);
    assert.deepEqual(app.model.board.cards.filter((x) => x.id !== copy.id), was.cards, "nothing else is changed");
    assert.equal(app.model.undos.length, steps + 1, "one step");
    app.model.undo();
    assert.deepEqual(app.model.board, was);
  });
}
