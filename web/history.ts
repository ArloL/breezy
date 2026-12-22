export type Way = "undo" | "redo";

/** Input that is typing; a paste, a cut, a deleted word and a correction are stretches of their own. */
const TYPING = /^(insert(Text|LineBreak|Paragraph|CompositionText|FromComposition)|deleteCompositionText|deleteContentBackward|compositionend)$/;

/**
 * What was typed into a field since it opened, in the stretches NSTextView takes back on the Mac: typing, Return and ⌫ at
 * one place are one, through pauses and a caret that left and came back, until something else is edited.
 */
export class History {
  text: string;
  /** Stretches of editing: `was`, at `at`, became `now`. */
  undo: { at: number; was: string; now: string }[] = [];
  redo: { at: number; was: string; now: string }[] = [];
  /** The last stretch goes on with what is typed at its end. */
  private open = false;

  constructor(text: string) {
    this.text = text;
  }

  /** The text became `text`, its caret at `caret`, by input of `type`; what was selected, if anything, began at `from`,
   * which the texts do not tell where they begin alike. */
  note(text: string, caret: number | null, type: string, from?: number) {
    const old = this.text, most = Math.min(old.length, text.length);
    if (text === old) return;
    let tail = text.length - (caret ?? 0), at = 0;
    if (tail > most || !old.endsWith(text.slice(text.length - tail))) for (tail = 0; tail < most && old.at(-1 - tail) === text.at(-1 - tail);) tail++;
    while (at < Math.min(most - tail, from ?? most) && old[at] === text[at]) at++;
    // not within an emoji
    if (at && /[\ud800-\udbff]/.test(old[at - 1]!)) at--;
    const end = old.length - tail, was = old.slice(at, end), now = text.slice(at, text.length - tail);
    const last = this.undo.at(-1), typing = TYPING.test(type);
    if (last && this.open && typing && from === undefined && end === last.at + last.now.length) {
      last.now = last.now.slice(0, Math.max(0, at - last.at)) + now;
      if (at < last.at) [last.was, last.at] = [was.slice(0, last.at - at) + last.was, at];
    } else this.undo.push({ at, was, now });
    this.open = typing;
    const top = this.undo.at(-1)!;
    // all of it taken back by ⌫
    if (top.was === top.now) this.open = !this.undo.pop();
    this.text = text;
    this.redo = [];
  }

  /** Goes one stretch back or on; → what to select: what a stretch taken back had replaced, or the end of one brought
   * back; null with none left. */
  step(way: Way): [number, number] | null {
    const s = this[way].pop(), undo = way === "undo";
    if (!s) return null;
    this[undo ? "redo" : "undo"].push(s);
    this.open = false;
    const [from, to] = undo ? [s.now, s.was] : [s.was, s.now], end = s.at + to.length;
    this.text = this.text.slice(0, s.at) + to + this.text.slice(s.at + from.length);
    return [undo ? s.at : end, end];
  }
}
