import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { textSize } from "../text-size.ts";

test("the controls' text follows the phone's from its default to one and a half times that", () => {
  // iOS's steps from Large on, as 17 px is its default
  assert.deepEqual([17, 19, 21, 23, 28, 53].map((px) => textSize((px / 17) * 100)), [1, 1.12, 1.24, 1.35, 1.5, 1.5]);
  // Android's
  assert.deepEqual([85, 100, 115, 130, 200].map(textSize), [1, 1, 1.15, 1.3, 1.5]);
  assert.equal(textSize(0), 1, "told nothing");
});

test("no size in the stylesheet is in rem, which Chrome scales by the phone's text size as well", () => {
  assert.doesNotMatch(readFileSync(new URL("../style.css", import.meta.url), "utf8"), /[\d.]rem\b/);
});

test("no :has() in the stylesheet looks for [hidden], as each card added has hidden parts", () => {
  // Chromium then looks through a card's ancestors at each: two such rules had 500 cards open 30 and 20 ms later on a Mac
  // slowed 4×, and `> [hidden]`, `button[hidden]` and `#find:not([hidden])` cost as much
  assert.doesNotMatch(readFileSync(new URL("../style.css", import.meta.url), "utf8"), /:has\([^{,]*\[hidden\]/);
});
