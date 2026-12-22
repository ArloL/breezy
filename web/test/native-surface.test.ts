import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeSurface } from "../native/surface.ts";
import type { Flight } from "../flight.ts";
import type { Grid } from "../grid.ts";
import type { View } from "../view.ts";

/** A native surface on a board of its own, laid out and never scrolled. */
function surface(t: { after(f: () => void): void }) {
  const was = { document: globalThis.document, ResizeObserver: globalThis.ResizeObserver };
  t.after(() => void Object.assign(globalThis, was));
  const element = () => ({ append() {}, className: "" });
  Object.assign(globalThis, { document: { createComment: () => ({}), createElement: element }, ResizeObserver: class { observe() {} } });
  const board = Object.assign(new EventTarget(), { querySelector: element, insertBefore() {}, classList: { add() {} }, clientWidth: 400, clientHeight: 800, scrollLeft: 0, scrollTop: 0 });
  const s = new NativeSurface(board as unknown as HTMLElement, { camera: { set() {} } } as unknown as View, { note() {} } as unknown as Flight, {} as Grid);
  s.shown = { board: { x: 0, y: 0, w: 400, h: 9000 }, zoom: 1, w: 400, h: 800 };
  s.settle = () => {};
  return { s, scroll: () => void (board.scrollTop += 10, board.dispatchEvent(new Event("scroll"))), end: () => void board.dispatchEvent(new Event("scrollend")) };
}

test("a finger that came down while the browser scrolled the board stopped it, though the page hears of the scroll's end first", (t) => {
  const now = t.mock.method(performance, "now", () => 0), at = (ms: number) => now.mock.mockImplementation(() => ms);
  const { s, scroll, end } = surface(t);
  assert.equal(s.coasting(0), false, "never scrolled");
  at(1000);
  scroll();
  assert.equal(s.coasting(1007), true, "the page hears of the finger first");
  at(1015);
  end();
  assert.equal(s.coasting(1007), true, "the page hears of the end first");
  assert.equal(s.coasting(1016), false, "a finger since");
  at(2000);
  scroll();
  assert.equal(s.coasting(2300), false, "a browser that tells of no end");
});
