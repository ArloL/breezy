// The web's undo within an open card held to what the Mac's text view did with the same keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { History } from "../history.ts";
import { seen, UNDO_CASES, type Op } from "../../scenarios/contracts/undo.ts";

/** A text edited as a browser does: the history hears of each change with its type and caret. */
class Editor {
  history: History;
  at: [number, number];
  constructor(start: string) {
    this.history = new History(start);
    this.at = [start.length, start.length];
  }
  put(s: string, type: string, before = 0, after = 0) {
    const [a, b] = this.at, over = a !== b, text = this.history.text, from = over ? a : Math.max(0, a - before), to = over ? b : b + after;
    this.at = [from + s.length, from + s.length];
    this.history.note(text.slice(0, from) + s + text.slice(to), this.at[0], type, over ? a : undefined);
  }
  do(op: Op) {
    if (op === "Backspace") this.put("", "deleteContentBackward", 1);
    else if (op === "Delete") this.put("", "deleteContentForward", 0, 1);
    else if (op === "deleteWord") this.put("", "deleteWordBackward", /\S*\s*$/.exec(this.history.text.slice(0, this.at[0]))![0].length);
    else if (op === "cut") this.put("", "deleteByCut");
    else if (op === "undo" || op === "redo") this.at = this.history.step(op) ?? this.at;
    else if (op === "leftAndBack") return;
    else if ("paste" in op) this.put(op.paste, "insertFromPaste");
    else if ("select" in op) this.at = op.select;
    else for (const c of op.type) this.put(c, c === "\n" ? "insertLineBreak" : "insertText");
  }
  get seen() {
    return seen(this.history.text, this.at);
  }
}

for (const c of UNDO_CASES) test(`as on the Mac: ${c.name}`, () => {
  const e = new Editor(c.start), plain = (s: string) => s.replace(/[|[\]]/g, "");
  c.ops.forEach((op) => e.do(op));
  const back = [e.seen];
  while (e.history.undo.length) e.do("undo"), back.push(e.seen);
  assert.deepEqual(back, c.seen);
  const again = [];
  while (e.history.redo.length) e.do("redo"), again.push(plain(e.seen));
  assert.deepEqual(again, c.seen.slice(0, -1).reverse().map(plain));
});

test("a composed word is typing, whatever it was before it was done", () => {
  const h = new History("ab");
  h.note("abc", 3, "insertText");
  h.note("abcé", 4, "compositionend");
  h.note("abthe", 5, "compositionend");
  assert.deepEqual(h.step("undo"), [2, 2]);
  assert.equal(h.text, "ab");
});

test("a correction is taken back by itself, the word as typed selected", () => {
  const h = new History("");
  h.note("teh", 3, "insertText");
  h.note("the", 3, "insertReplacementText", 0);
  h.note("the ", 4, "insertText");
  h.step("undo");
  assert.deepEqual([h.step("undo"), h.text], [[0, 3], "teh"]);
  h.step("undo");
  assert.equal(h.text, "");
});

test("an emoji that begins as the one it replaced is taken back whole", () => {
  const h = new History("a😀");
  h.note("a😁", 3, "insertReplacementText");
  assert.deepEqual([h.step("undo"), h.text], [[1, 3], "a😀"]);
});
