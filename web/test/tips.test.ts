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
  // no key: the swatch says Colour, and a colour's name stands beside it
  assert.equal(tip({ act: "colours" }, "Colour", true), "Colour");
  assert.equal(tip({ act: "colour" }, null, true), "");
  assert.equal(tip({ act: "duplicate" }, "Duplicate", true), "Duplicate");
  assert.equal(tip({ act: "share" }, null, true), "");
});
