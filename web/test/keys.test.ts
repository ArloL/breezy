import { test } from "node:test";
import assert from "node:assert/strict";
import { adds, command, keyName, perform } from "../keys.ts";
import type { Chosen, KeyEvent, Typing } from "../keys.ts";

const key = (k: string, mods: Partial<KeyEvent> = {}, ctx: { mac?: boolean; typing?: Typing; chosen?: Chosen } = {}) =>
  command({ key: k, code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0, ...mods }, { mac: true, typing: null, chosen: null, ...ctx });

test("a click adds to the selection with ⇧, and with ⌘ on the Mac, Ctrl elsewhere", () => {
  const none = { shiftKey: false, metaKey: false, ctrlKey: false };
  for (const [mods, mac, elsewhere] of [[{}, false, false], [{ shiftKey: true }, true, true], [{ metaKey: true }, true, false], [{ ctrlKey: true }, false, true]] as const) {
    assert.deepEqual([adds({ ...none, ...mods }, true), adds({ ...none, ...mods }, false)], [mac, elsewhere], JSON.stringify(mods));
  }
});

test("⌘ shortcuts on the Mac, Ctrl elsewhere", () => {
  assert.equal(key("z", { metaKey: true }), "undo");
  assert.equal(key("z", { metaKey: true, shiftKey: true }), "redo");
  assert.equal(key("Z", { metaKey: true, shiftKey: true }), "redo");
  assert.equal(key("z", { ctrlKey: true }), null);
  assert.equal(key("z", { ctrlKey: true }, { mac: false }), "undo");
  assert.equal(key("a", { metaKey: true }), "select-all");
  assert.equal(key("f", { metaKey: true }), "find");
  assert.equal(key("g", { metaKey: true }), "find-next");
  assert.equal(key("g", { metaKey: true, shiftKey: true }), "find-previous");
  assert.equal(key("e", { metaKey: true }), "find-selection");
});

test("Ctrl+Y redoes off the Mac, where ⌘Y is the browser's", () => {
  assert.equal(key("y", { ctrlKey: true }, { mac: false }), "redo");
  assert.equal(key("y", { ctrlKey: true }, { mac: false, typing: "card" }), "redo");
  assert.equal(key("y", { ctrlKey: true }, { mac: false, typing: "field" }), null);
  assert.equal(key("y", { metaKey: true }), null);
  assert.equal(key("y", { ctrlKey: true }), null);
});

test("zoom keys: ⌘+ or ⌘=, ⌘-, ⌘0 and ⇧0 by position", () => {
  assert.equal(key("=", { metaKey: true }), "zoom-in");
  assert.equal(key("+", { metaKey: true, shiftKey: true }), "zoom-in");
  assert.equal(key("-", { metaKey: true }), "zoom-out");
  assert.equal(key("0", { metaKey: true }), "zoom-reset");
  assert.equal(command({ key: "=", code: "Digit0", metaKey: false, ctrlKey: false, altKey: false, shiftKey: true, isComposing: false, keyCode: 0 }, { mac: true, typing: null, chosen: null }), "zoom-reset");
});

test("board keys", () => {
  assert.equal(key(" "), "turn");
  assert.equal(key("Escape"), "escape");
  assert.equal(key("Backspace"), "delete");
  assert.equal(key("Delete"), "delete");
  assert.equal(key("3"), "colour-3");
  assert.equal(key("6"), null);
  assert.equal(key("l"), "new-lane");
  assert.equal(key("L", { shiftKey: true }), "new-lane");
});

test("R3 with one card selected a character opens it, but for the keys the board has", () => {
  const card = { chosen: "card" as const }, off = { ...card, mac: false };
  for (const k of ["l", "L", "a", "é", "6", "0", "?", "'", "/", "д", "😀"]) assert.equal(key(k, {}, card), "write", k);
  // by its place L's and Digit3's: a letter is the card's text, a digit still a colour
  assert.equal(key("д", { code: "KeyL" }, card), "write");
  assert.equal(key("\u0663", { code: "Digit3" }, card), "colour-3");
  for (const [k, cmd] of [[" ", "turn"], ["1", "colour-1"], ["5", "colour-5"], ["Backspace", "delete"], ["Delete", "delete"], ["Escape", "escape"]] as const) assert.equal(key(k, {}, card), cmd, k);
  assert.equal(key(")", { shiftKey: true, code: "Digit0" }, card), "zoom-reset");
  for (const k of ["Enter", "Tab", "ArrowLeft", "F5", "Dead", "Shift", "\u00a0"]) assert.equal(key(k, {}, card), null, k);
  // shortcuts stay
  assert.equal(key("z", { metaKey: true }, card), "undo");
  assert.equal(key("l", { metaKey: true }, card), null);
  assert.equal(key("l", { ctrlKey: true }, card), null);
  assert.equal(key("f", { altKey: true }, off), null, "Alt opens a menu off the Mac");
  // ⌥ types on the Mac, as German's ⌥L, and AltGr elsewhere, with which Windows says Ctrl and Alt
  assert.equal(key("@", { altKey: true, code: "KeyL" }, card), "write");
  assert.equal(key("@", { ctrlKey: true, altKey: true, code: "KeyQ", getModifierState: (m) => m === "AltGraph" }, off), "write");
  assert.equal(key("@", { ctrlKey: true, altKey: true, code: "KeyQ" }, off), null);
  // a key held since before, and an input method's
  assert.equal(key("a", { repeat: true }, card), null);
  assert.equal(key("a", { isComposing: true }, card), null);
  assert.equal(key("a", { keyCode: 229 }, card), null);
  // what is being written has its keys
  for (const typing of ["card", "lane", "field", "refused"] as const) assert.equal(key("a", {}, { ...card, typing }), null, typing);
});

test("R3 L makes a lane only with nothing selected; with several cards or a lane a letter does nothing", () => {
  for (const k of ["l", "L", "a", "6"]) assert.equal(key(k, {}, { chosen: "other" }), null, k);
  assert.equal(key("3", {}, { chosen: "other" }), "colour-3");
  assert.equal(key("a"), null);
  assert.equal(key("l"), "new-lane");
});

test("⇧1 types '!' and colours nothing; ⌥ and ⌘ leave board keys alone", () => {
  assert.equal(key("!", { shiftKey: true, code: "Digit1" }), null);
  assert.equal(key("3", { altKey: true }), null);
  assert.equal(key("l", { metaKey: true }), null);
});

test("typing into a card types, except the keys that end or turn it", () => {
  const card = { typing: "card" as const };
  for (const k of [" ", "3", "l", "Backspace", "Enter"]) assert.equal(key(k, {}, card), null, k);
  assert.equal(key("a", { metaKey: true }, card), null);
  assert.equal(key("Escape", {}, card), "end-edit");
  assert.equal(key("Enter", { metaKey: true }, card), "end-edit");
  assert.equal(key("Tab", {}, card), "switch-side");
  assert.equal(key("Tab", { shiftKey: true }, card), null);
  assert.equal(key("z", { metaKey: true }, card), "undo");
  assert.equal(key("f", { metaKey: true }, card), "find");
  assert.equal(key("=", { metaKey: true }, card), "zoom-in");
});

test("a lane title ends on Tab; the find field keeps its own keys", () => {
  assert.equal(key("Tab", {}, { typing: "lane" }), "end-edit");
  assert.equal(key(" ", {}, { typing: "lane" }), null);
  const field = { typing: "field" as const };
  assert.equal(key("z", { metaKey: true }, field), null);
  assert.equal(key("a", { metaKey: true }, field), null);
  assert.equal(key("g", { metaKey: true }, field), "find-next");
  assert.equal(key("Backspace", {}, field), null);
});

test("keys an input method is composing with are left to it", () => {
  assert.equal(key("Escape", { isComposing: true }, { typing: "card" }), null);
  assert.equal(key("Tab", { isComposing: true }, { typing: "card" }), null);
  assert.equal(key("Escape", { keyCode: 229 }), null);
  assert.equal(key("Escape", {}, { typing: "card" }), "end-edit");
});

test("the recorder keeps a named key, and only that a typing key was pressed", () => {
  for (const k of ["Backspace", "Delete", "Escape", "Tab", "ArrowLeft", "F12"]) assert.equal(keyName(k), k);
  for (const k of ["d", "A", "é", "😀", "👩‍💻", " ", "=", "Ω"]) assert.equal(keyName(k), "char");
});

test("⌥⌘L is That Looked Off on the Mac, Ctrl+Alt+L elsewhere, by the key's place as ⌥L types ¬", () => {
  assert.equal(key("¬", { metaKey: true, altKey: true, code: "KeyL" }), "looked-off");
  assert.equal(key("l", { ctrlKey: true, altKey: true, code: "KeyL" }, { mac: false }), "looked-off");
  assert.equal(key("l", { ctrlKey: true, altKey: true, code: "KeyL" }), null);
  assert.equal(key("¬", { metaKey: true, altKey: true, code: "KeyL" }, { typing: "card" }), "looked-off");
  assert.equal(key("l", { metaKey: true, altKey: true, shiftKey: true, code: "KeyL" }), null);
});

test("That Looked Off sends what the app recorded", () => {
  let sent = 0;
  const app = { library: { lookedOff: async () => (sent++, true) } } as unknown as Parameters<typeof perform>[0];
  perform(app, "looked-off", {} as Parameters<typeof perform>[2]);
  assert.equal(sent, 1);
});

test("AltGr+L types ł into a card off the Mac, not That Looked Off", () => {
  // Windows hands AltGr to the page as Ctrl and Alt: on Polish, Czech, Slovak and Hungarian keyboards it types ł
  assert.equal(key("ł", { ctrlKey: true, altKey: true, code: "KeyL" }, { mac: false, typing: "card" }), null);
});

test("⌥⌘L held down sends once, not at the keyboard's repeat rate", () => {
  assert.equal(key("¬", { metaKey: true, altKey: true, code: "KeyL", repeat: true }), null);
});

test("D8 on a layout of another script the keys work by their place", () => {
  const off = { mac: false }, ctrl = { ctrlKey: true };
  // Russian, Greek, Hebrew and Arabic, as Windows and Linux hand them to the page
  assert.equal(key("\u044f", { ...ctrl, code: "KeyZ" }, off), "undo");
  assert.equal(key("\u042f", { ...ctrl, code: "KeyZ", shiftKey: true }, off), "redo");
  assert.equal(key("\u03c6", { ...ctrl, code: "KeyF" }, { ...off, typing: "card" }), "find");
  assert.equal(key("\u05e9", { ...ctrl, code: "KeyA" }, off), "select-all");
  assert.equal(key("\u0660", { ...ctrl, code: "Digit0" }, off), "zoom-reset");
  assert.equal(key("\u0434", { ctrlKey: true, altKey: true, code: "KeyL" }, off), "looked-off");
  assert.equal(key("\u0434", { code: "KeyL" }), "new-lane");
  assert.equal(key("\u0663", { code: "Digit3" }), "colour-3");
  // typed into a card they are its text
  for (const k of ["\u0434", "\u044f", "\u0663"]) assert.equal(key(k, { code: "KeyL" }, { typing: "card" }), null, k);
});

test("D8 on a Latin layout they work by what they type", () => {
  // Dvorak's ; is on Z's key, and its z on /'s; German's z is on Y's
  assert.equal(key(";", { metaKey: true, code: "KeyZ" }), null);
  assert.equal(key("z", { metaKey: true, code: "Slash" }), "undo");
  assert.equal(key("y", { metaKey: true, code: "KeyZ" }), null);
  // Polish's ł and French's é are Latin letters
  assert.equal(key("\u0142", { code: "KeyL" }), null);
  assert.equal(key("\u00e9", { code: "Digit2" }), null);
});

test("Esc ends a lane's rename as it ends a card's edit", () => {
  assert.equal(key("Escape", {}, { typing: "lane" }), "end-edit");
  assert.equal(key("Escape", { isComposing: true }, { typing: "lane" }), null);
});

test("an Esc that closes a menu does nothing else: what is selected stays selected", () => {
  const calls: string[] = [];
  const mk = (open: boolean) =>
    ({
      state: { selection: new Set(["a"]), turned: null },
      input: { drag: null },
      ui: { menuOpen: () => open, closeMenu: () => calls.push("close") },
      select: () => calls.push("select"),
      turn: () => calls.push("turn"),
    }) as unknown as Parameters<typeof perform>[0];
  perform(mk(true), "escape", {} as Parameters<typeof perform>[2]);
  assert.deepEqual(calls, ["close"]);
  perform(mk(false), "escape", {} as Parameters<typeof perform>[2]);
  assert.deepEqual(calls, ["close", "select"]);
});

test("the Mac's editing and clipboard keys are left to the browser", () => {
  const meta = { metaKey: true }, alt = { altKey: true };
  const left = [
    ["Backspace", meta], ["ArrowUp", meta], ["ArrowDown", meta], ["ArrowLeft", alt], ["ArrowRight", alt],
    ["Backspace", alt], ["Delete", alt], ["c", meta], ["x", meta], ["v", meta],
  ] as const;
  for (const typing of [null, "card", "lane"] as const) {
    for (const [k, mods] of left) assert.equal(key(k, mods, { typing }), null, `${"metaKey" in mods ? "⌘" : "⌥"}${k} with ${typing ?? "the board"}`);
  }
});
