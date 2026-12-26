// The keys a desktop browser is sent for ⌘, against what the board makes of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { command, onMac } from "../web/keys.ts";
import { chord, chordOf } from "./chord.ts";

const WEBKIT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15";
const CHROMIUM_LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

function pressed(keys: string) {
  const parts = keys.split("+"), key = parts.pop()!;
  return { key, code: "", keyCode: 0, isComposing: false, altKey: false, metaKey: parts.includes("Meta"), ctrlKey: parts.includes("Control"), shiftKey: parts.includes("Shift") };
}

for (const [name, macOS, ua] of [["WebKit off the Mac", false, WEBKIT], ["Chromium off the Mac", false, CHROMIUM_LINUX], ["WebKit on the Mac", true, WEBKIT]] as const) {
  test(`⌘Z and ⇧⌘Z undo and redo in ${name}`, () => {
    const mac = onMac(ua);
    assert.equal(command(pressed(chord("z", { meta: true }, { macOS, pageMac: mac })), { mac, typing: null, chosen: null }), "undo");
    assert.equal(command(pressed(chord("z", { meta: true, shift: true }, { macOS, pageMac: mac })), { mac, typing: "card", chosen: null }), "redo");
  });
}

test("⌘A selects every card while the board has the keyboard, on and off the Mac", () => {
  for (const [macOS, ua] of [[false, WEBKIT], [false, CHROMIUM_LINUX], [true, WEBKIT]] as const) {
    const mac = onMac(ua);
    assert.equal(command(pressed(chordOf("Meta+a", { macOS, pageMac: mac, board: true })), { mac, typing: null, chosen: null }), "select-all");
  }
});

test("off the Mac, ⌘A in a field and ⌘↑ are the OS's own Ctrl+A and Ctrl+Home, whatever the page says it is on", () => {
  assert.equal(chord("a", { meta: true }, { macOS: false, pageMac: true }), "Control+a");
  assert.equal(chord("ArrowUp", { meta: true, shift: true }, { macOS: false, pageMac: true }), "Shift+Control+Home");
  assert.equal(chord("ArrowRight", { meta: true }, { macOS: false, pageMac: false }), "End");
});

test("off the Mac, ⌘C, ⌘X and ⌘V are the OS's Ctrl+C, Ctrl+X and Ctrl+V, whatever the page says it is on", () => {
  for (const k of ["c", "x", "v"]) {
    assert.equal(chord(k, { meta: true }, { macOS: false, pageMac: true }), `Control+${k}`);
    assert.equal(chord(k, { meta: true }, { macOS: true, pageMac: true }), `Meta+${k}`);
  }
});

test("off the Mac, ⌥ by a word is the OS's Ctrl, and ⌘⌫ its Ctrl+⇧⌫, whatever the page says it is on", () => {
  assert.equal(chordOf("Alt+Shift+ArrowLeft", { macOS: false, pageMac: true }), "Control+Shift+ArrowLeft");
  assert.equal(chordOf("Alt+Backspace", { macOS: false, pageMac: false }), "Control+Backspace");
  assert.equal(chordOf("Meta+Backspace", { macOS: false, pageMac: true }), "Control+Shift+Backspace");
  assert.equal(chordOf("Alt+Delete", { macOS: true, pageMac: true }), "Alt+Delete");
  assert.equal(chordOf("Meta+Backspace", { macOS: true, pageMac: true }), "Meta+Backspace");
});

test("a key without ⌘ or ⌥ is pressed as it is, and ⌥⌘L as the page takes it", () => {
  assert.equal(chordOf("Shift+Tab", { macOS: false, pageMac: false }), "Shift+Tab");
  assert.equal(chordOf("Control+z", { macOS: false, pageMac: true }), "Control+z");
  assert.equal(chordOf("Meta+Alt+l", { macOS: false, pageMac: false }), "Control+Alt+l");
  assert.equal(chordOf("Meta+f", { macOS: false, pageMac: true }), "Meta+f");
});
