// What ⌘Z takes back while a card is open, stretch by stretch: what an NSTextView set up as the Mac app's did with the
// same keys (macOS 27), asked of the web's history in Node (web/test/history.test.ts) and of each browser with its own keys
// (scenarios/platform/undo.test.ts).

/** Text with its caret as |, or what is selected in []. */
export type Seen = string;

export type Op = { type: string } | { paste: string } | { select: [number, number] } | "Backspace" | "Delete" | "deleteWord" | "cut" | "leftAndBack" | "undo" | "redo";

export interface UndoCase {
  name: string;
  start: string;
  ops: Op[];
  /** The text after `ops`, then after each ⌘Z until none is left; ⇧⌘Z goes back through the same texts. */
  seen: Seen[];
}

const t = (type: string): Op => ({ type }), sel = (from: number, n = 0): Op => ({ select: [from, from + n] });
const B = "Backspace", D = "Delete";

export const UNDO_CASES: UndoCase[] = [
  { name: "typing is one stretch, spaces too", start: "ab", ops: [t("one two three")], seen: ["abone two three|", "ab|"] },
  { name: "typing with Return is one stretch", start: "", ops: [t("one\ntwo\nthree")], seen: ["one\ntwo\nthree|", "|"] },
  { name: "Return at the end of a body goes with its typing", start: "x\ny", ops: [t("one\ntwo")], seen: ["x\nyone\ntwo|", "x\ny|"] },
  { name: "typing elsewhere is another", start: "", ops: [t("one"), sel(2), t("X")], seen: ["onX|e", "on|e", "|"] },
  { name: "typing where the caret left and came back goes on", start: "", ops: [t("one"), "leftAndBack", t("X")], seen: ["oneX|", "|"] },
  { name: "typing in the title after typing in the body", start: "a\nb", ops: [t("c"), sel(0), t("d")], seen: ["d|a\nbc", "|a\nbc", "a\nb|"] },
  { name: "⌫ goes with the typing it takes back", start: "", ops: [t("one"), B, B, t("xy")], seen: ["oxy|", "|"] },
  { name: "⌫ past what was typed", start: "ab", ops: [t("cd"), B, B, B, t("x")], seen: ["ax|", "a[b]"] },
  { name: "⌫ is one stretch, what it took selected once back", start: "hello", ops: [B, B, sel(2), B], seen: ["h|l", "h[e]l", "hel[lo]"] },
  { name: "⌫ joining the title and the body, then typing", start: "T\nbody", ops: [sel(2), B, t("x")], seen: ["Tx|body", "T[\n]body"] },
  { name: "each ⌦ is its own", start: "hello", ops: [sel(1), D, D], seen: ["h|lo", "h[l]lo", "h[e]llo"] },
  { name: "⌦ between typing", start: "hello", ops: [sel(1), t("x"), D, t("y")], seen: ["hxy|llo", "hx|llo", "hx[e]llo", "h|ello"] },
  { name: "each deleted word is its own", start: "one two three", ops: ["deleteWord", "deleteWord"], seen: ["one |", "one [two ]", "one two [three]"] },
  { name: "a deleted word of what was typed", start: "one two", ops: [t(" three"), "deleteWord"], seen: ["one two |", "one two [three]", "one two|"] },
  { name: "a paste between typing", start: "", ops: [t("ab"), { paste: "PASTE" }, t("cd")], seen: ["abPASTEcd|", "abPASTE|", "ab|", "|"] },
  { name: "two pastes", start: "", ops: [{ paste: "P1" }, { paste: "P2" }], seen: ["P1P2|", "P1|", "|"] },
  { name: "a paste of two lines over a selection, then typing", start: "hello world", ops: [sel(0, 5), { paste: "P\nQ" }, t("z")], seen: ["P\nQz| world", "P\nQ| world", "[hello] world"] },
  { name: "typing over a selection that begins alike", start: "hello world", ops: [sel(0, 5), t("help")], seen: ["help| world", "[hello] world"] },
  { name: "a selection deleted, then typing", start: "hello world", ops: [sel(0, 5), B, t("bye")], seen: ["bye| world", "[hello] world"] },
  { name: "a selection cut, then typing", start: "hello world", ops: [sel(0, 5), "cut", t("x")], seen: ["x| world", "| world", "[hello] world"] },
  { name: "typing over part of what was typed", start: "ab", ops: [t("cd"), sel(3, 1), t("x")], seen: ["abcx|", "abc[d]", "ab|"] },
  { name: "all of it typed over", start: "one\ntwo", ops: [sel(0, 7), t("new\ntext")], seen: ["new\ntext|", "[one\ntwo]"] },
  { name: "typing after ⌘Z", start: "ab", ops: [t("cd"), "undo", t("ef")], seen: ["abef|", "ab|"] },
  { name: "typing after ⇧⌘Z", start: "abcd", ops: [t("X"), "undo", "redo", t("q")], seen: ["abcdXq|", "abcdX|", "abcd|"] },
  { name: "a last line emptied", start: "a\nb", ops: [B], seen: ["a\n|", "a\n[b]"] },
  // the Mac app keeps a ⌘Z here that changes nothing
  { name: "typing taken back by ⌫ leaves nothing", start: "ab", ops: [t("cd"), B, B], seen: ["ab|"] },
];

export const seen = (text: string, [a, b]: [number, number]): Seen => a === b ? `${text.slice(0, a)}|${text.slice(a)}` : `${text.slice(0, a)}[${text.slice(a, b)}]${text.slice(b)}`;
