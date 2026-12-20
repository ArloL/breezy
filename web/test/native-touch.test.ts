import { test } from "node:test";
import assert from "node:assert/strict";
import { coastFromLift, followVelocity, pinchKind, stopsBrowserPan } from "../native/touch.ts";
import { wireTouch } from "../native/touch-wiring.ts";
import type { NativeSurface } from "../native/surface.ts";
import type { App } from "../app.ts";
import type { Gestures } from "../gestures.ts";

const none = { lifted: false, held: false, dragAction: null, doubleTapSecond: false, editing: false, inEditor: false };

test("stopsBrowserPan", () => {
  assert.equal(stopsBrowserPan({ ...none, lifted: true }), true);
  assert.equal(stopsBrowserPan({ ...none, held: true }), true, "a hold on the board, a lane or its corner, before it moves far enough to drag");
  assert.equal(stopsBrowserPan({ ...none, dragAction: "move" }), true);
  assert.equal(stopsBrowserPan({ ...none, dragAction: "pan" }), false);
  assert.equal(stopsBrowserPan({ ...none, doubleTapSecond: true }), true);
  assert.equal(stopsBrowserPan({ ...none, editing: true, inEditor: true }), true);
  assert.equal(stopsBrowserPan({ ...none, editing: true, inEditor: false }), false);
  assert.equal(stopsBrowserPan(none), false);
});

test("pinchKind", () => {
  assert.equal(pinchKind({ cancelable: true, pannedThisTouch: false }), "own");
  assert.equal(pinchKind({ cancelable: false, pannedThisTouch: false }), "taken");
  assert.equal(pinchKind({ cancelable: true, pannedThisTouch: true }), "taken");
  assert.equal(pinchKind({ cancelable: true, pannedThisTouch: false }), "own", "a coast that ended before this touch");
});

test("followVelocity smooths 0.7 new and 0.3 old, dt at least 1", () => {
  assert.deepEqual(followVelocity({ x: 0, y: 0 }, 10, 0, 10), { x: 0.7, y: 0 });
  const v = followVelocity({ x: 1, y: 1 }, 10, 10, 0);
  assert.ok(Math.abs(v.x - 7.3) < 1e-9 && Math.abs(v.y - 7.3) < 1e-9);
});

test("coastFromLift keeps v within 50 ms of the last move", () => {
  const v = { x: 1, y: 2 };
  assert.deepEqual(coastFromLift(v, 49), v);
  assert.deepEqual(coastFromLift(v, 51), { x: 0, y: 0 });
});

test("a pinch on a native board that a busy page hands over as one move, or two, zooms by nearly all of it, as in even frames", (t) => {
  const was = globalThis.document, page = new EventTarget();
  globalThis.document = page as Document;
  t.after(() => void (globalThis.document = was));
  for (const moves of [[8], [4, 8], [1, 2, 3, 4, 5, 6, 7, 8]]) {
    let zoom = 0;
    const board = Object.assign(new EventTarget(), { classList: { add() {}, remove() {} } });
    const surface = { springing: false, pinchStart() {}, pinchEnd() {}, pinchTo: (z: number) => void (zoom = z) };
    const app = { state: { lifted: new Set(), editing: null }, input: {}, view: { cam: { zoom: 1 }, camera: { stop() {} } }, ui: { haptic() {} }, flight: { note() {} } };
    const off = wireTouch(app as unknown as App, board as unknown as HTMLElement, surface as unknown as NativeSurface, { two: {} } as Gestures);
    const touch = (type: string, i: number) => {
      const touches = [150 - 6.25 * i, 250 + 6.25 * i].map((clientX, identifier) => ({ identifier, clientX, clientY: 300 }));
      for (const on of [page, board]) on.dispatchEvent(Object.defineProperty(Object.assign(new Event(type, { cancelable: true }), { touches, changedTouches: touches }), "timeStamp", { value: 16 * i }));
    };
    touch("touchstart", 0);
    for (const i of moves) touch("touchmove", i);
    off();
    assert.ok(zoom > 1.6 && zoom < 1.85, `×${zoom}, in ${moves.length}`);
  }
});
