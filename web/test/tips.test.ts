import { test } from "node:test";
import assert from "node:assert/strict";
import { tip } from "../tips.ts";

test("a button's tooltip says what it does and its key, ⌘ on the Mac and Ctrl elsewhere", () => {
  for (const [act, mac, other] of [
    ["undo", "Undo (⌘Z)", "Undo (Ctrl+Z)"],
    ["redo", "Redo (⇧⌘Z)", "Redo (Ctrl+Shift+Z)"],
    ["turn", "Turn over (Space)", "Turn over (Space)"],
    ["new-lane", "New lane (L)", "New lane (L)"],
  ] as const) {
    assert.equal(tip({ act }, "", true), mac);
    assert.equal(tip({ act }, "", false), other);
  }
  assert.equal(tip({ act: "colour", colour: "3" }, "Blue", true), "Blue (3)");
  assert.equal(tip({ act: "duplicate" }, "Duplicate", true), "Duplicate");
  assert.equal(tip({ act: "share" }, null, true), "");
});
