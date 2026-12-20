// The iPhone's touch strokes (scripts/touch-strokes.ts) are ones a hand could make on its screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STROKES } from "../touch-strokes.ts";

test("every finger comes down once, moves from where it was and lifts", () => {
  for (const [name, { frames }] of Object.entries(STROKES)) {
    const on = new Map<number, [number, number]>();
    for (const [ms, fingers] of frames) {
      assert.ok(ms >= 0, name);
      assert.ok([...on.keys()].every((i) => fingers.some(([f]) => f === i)), `${name}: a frame left out a finger on the glass`);
      for (const [i, phase, x, y] of fingers) {
        assert.equal(on.has(i), phase !== "down", `${name}: finger ${i} ${phase}`);
        // clear of the bars and of the screen's edges, whose swipes are iOS's own
        assert.ok(x >= 30 && x <= 345 && y >= 60 && y <= 600, `${name}: finger ${i} at ${x},${y}`);
        const was = on.get(i);
        if (was) assert.ok(Math.hypot(x - was[0], y - was[1]) < 40, `${name}: finger ${i} leapt`);
        if (phase === "up") on.delete(i);
        else on.set(i, [x, y]);
      }
    }
    assert.equal(on.size, 0, `${name}: a finger never lifted`);
  }
});
