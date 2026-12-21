import { test } from "node:test";
import assert from "node:assert/strict";
import { cancels, closes } from "../sheet.ts";

const key = (key: string, more: { isComposing?: boolean; keyCode?: number } = {}) => ({ key, isComposing: false, keyCode: 0, ...more });

test("Esc cancels a sheet that has Cancel", () => {
  assert.equal(cancels(key("Escape"), true), true);
});

test("Esc leaves a sheet without Cancel showing", () => {
  assert.equal(cancels(key("Escape"), false), false);
});

test("an Esc that ends an input method's composition is the input method's", () => {
  assert.equal(cancels(key("Escape", { isComposing: true }), true), false);
  assert.equal(cancels(key("Escape", { keyCode: 229 }), true), false);
});

test("other keys leave the sheet", () => {
  for (const k of ["Enter", "Tab", "a", "Backspace"]) assert.equal(cancels(key(k), true), false);
});

test("a notice closes on Esc and on Enter, as its OK does; a sheet that is no notice keeps its Esc", () => {
  for (const k of ["Escape", "Enter"]) assert.equal(closes(key(k), { notice: true, canCancel: false }), true);
  assert.equal(closes(key("Escape"), { notice: false, canCancel: false }), false);
  assert.equal(closes(key("Enter"), { notice: false, canCancel: true }), false);
  assert.equal(closes(key("Escape"), { notice: false, canCancel: true }), true);
  assert.equal(closes(key("Escape", { isComposing: true }), { notice: true, canCancel: false }), false);
  assert.equal(closes(key("Enter", { keyCode: 229 }), { notice: true, canCancel: false }), false);
  assert.equal(closes(key("a"), { notice: true, canCancel: false }), false);
});
