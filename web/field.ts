import { History, type Way } from "./history.ts";
import { composingKey } from "./ime.ts";
import type { Field, FieldEvents } from "./ports.ts";
import type { Point } from "./types.ts";
import { planted } from "./sync/plant.ts";

function caretToEnd(el: HTMLElement) {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  const s = getSelection()!;
  s.removeAllRanges();
  s.addRange(r);
}

/**
 * Firefox draws an empty last line with a <br> after the newline, and the caret before that <br> at the end of the
 * line above. A second newline, as Chrome uses, draws the line; the caret goes at the start of its own text node, as
 * at the end of a text node it is drawn at the end of the line above.
 */
function newlineForBreak(el: HTMLElement) {
  const br = el.lastChild;
  if (br?.nodeName !== "BR") return;
  const sel = getSelection()!;
  const atEnd = sel.anchorNode === el && sel.anchorOffset >= el.childNodes.length - 1;
  const nl = document.createTextNode("\n");
  br.replaceWith(nl);
  if (atEnd) sel.collapse(nl, 0);
}

/**
 * Draws a card's front: its first line, the title, in a span of its own, so that it stays bold where it wraps, which
 * ::first-line does not; the rest, from the newline on, in a text node after it.
 */
export function fillFront(el: HTMLElement, text: string) {
  const nl = text.indexOf("\n");
  seeded.delete(el);
  const head = document.createElement("span");
  head.className = "headline";
  head.textContent = nl < 0 ? text : text.slice(0, nl);
  el.replaceChildren(head);
  if (nl >= 0) el.append(text.slice(nl));
}

/** Where offset `at` of a front that fillFront drew falls, ending the title rather than starting the rest. */
export function frontPoint(el: HTMLElement, at: number): [Node, number] {
  const [head, rest] = el.childNodes;
  if (!head) return [el, 0];
  const title = head.firstChild as Text | null;
  const n = title?.length ?? 0;
  if (at <= n || !(rest instanceof Text)) return title ? [title, Math.min(at, n)] : [head, 0];
  return [rest, Math.min(at - n, rest.length)];
}

/** Editors with composing's zero-width space in their title; any other is the person's own, as Thai and Khmer break lines
 * with it. */
const seeded = new WeakSet<HTMLElement>();

/** `s`, of `el`'s text from its start, without composing's zero-width space, which what is composed goes before. */
function unseeded(el: HTMLElement, s: string) {
  if (!seeded.has(el)) return s;
  const at = s.split("\n", 1)[0].lastIndexOf("\u200b");
  return at < 0 ? s : s.slice(0, at) + s.slice(at + 1);
}

function isDrawn(el: HTMLElement) {
  if (seeded.has(el)) return false;
  const [head, rest, ...more] = el.childNodes;
  if (!(head instanceof HTMLSpanElement) || head.className !== "headline" || more.length) return false;
  const [title, ...split] = head.childNodes;
  return !split.length && (!title || title instanceof Text && !/[\r\n]/.test(title.data))
    && (!rest || rest instanceof Text && /^\n[^\r]*$/.test(rest.data));
}

const isBlock = (n: Node | undefined) => n?.nodeName === "DIV" || n?.nodeName === "P";

/**
 * The text of `n` as drawn: a <br> as the newline it draws, and a block, which Chromium and WebKit make of each line
 * after the first of what a keyboard inserts, on a line of its own; a pasted carriage return, which Firefox keeps, as
 * the newline it stands for.
 */
function plain(n: Node): string {
  if (n instanceof Text) return n.data.replace(/\r\n?/g, "\n");
  if (n.nodeName === "BR") return "\n";
  let s = "";
  n.childNodes.forEach((c, i, all) => {
    if (i && (isBlock(all[i - 1]) || isBlock(c) && !s.endsWith("\n"))) s += "\n";
    const line = plain(c);
    // the <br> that draws an empty block
    s += isBlock(c) && i < all.length - 1 ? line.replace(/\n$/, "") : line;
  });
  return s;
}

/** Where the caret is in `el`'s text as `plain` reads it, null when it is elsewhere. */
function plainCaret(el: HTMLElement): string | null {
  const sel = getSelection()!;
  if (!sel.rangeCount || !el.contains(sel.focusNode)) return null;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(sel.focusNode!, sel.focusOffset);
  return plain(r.cloneContents());
}

/** What is before the last line of `el` when an edit is to replace all of that line, else null: Firefox drops the
 * newline before a line so emptied, and puts the caret and what is typed next on the line above. */
function beforeLastLine(el: HTMLElement, edit: StaticRange | undefined): string | null {
  if (!edit || !el.contains(edit.startContainer) || edit.collapsed) return null;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(edit.endContainer, edit.endOffset);
  if (plain(r.cloneContents()) !== plain(el)) return null;
  r.setEnd(edit.startContainer, edit.startOffset);
  const before = plain(r.cloneContents());
  return before.endsWith("\n") ? before : null;
}

/** Draws notes or a lane's title again as one text where an edit put lines or blocks in it that are not the app's: a
 * title's lines, as of a pasted text, go on one. */
function redrawText(el: HTMLElement, kind: "notes" | "title") {
  // the <br> a browser leaves in a title emptied, which would hide its hint
  if (kind === "title" && !el.textContent) return el.replaceChildren();
  const stray = [...el.children].some((c) => c.nodeName !== "BR");
  if (!stray && !(kind === "title" ? /[\r\n]/ : /\r/).test(el.textContent)) return;
  const line = (s: string) => kind === "title" ? s.replace(/\n+/g, " ") : s;
  const before = plainCaret(el);
  el.textContent = line(plain(el));
  const text = el.firstChild;
  if (before !== null && text instanceof Text) getSelection()!.collapse(text, Math.min(line(before).length, text.length));
}

/**
 * Draws the front again as fillFront does when an edit has put a newline in the title, text before it, a <br> or
 * composing's zero-width space in it, as Return, joining two lines, typing into an empty card or an input method do; the
 * caret stays where it was in the text.
 */
function redrawFront(el: HTMLElement) {
  if (isDrawn(el)) return;
  const before = plainCaret(el), at = before === null ? null : unseeded(el, before).length;
  fillFront(el, unseeded(el, plain(el)));
  if (at !== null) getSelection()!.collapse(...frontPoint(el, at));
}

/**
 * Gives an empty title a zero-width space for an input method's text to go before, as it starts composing: browsers
 * put the caret after an empty span, and text composed there stays regular until the input method is done with it, as
 * Samsung Keyboard is only once the edit ends.
 */
function composeInTitle(el: HTMLElement) {
  const head = el.firstChild;
  if (!(head instanceof HTMLSpanElement) || head.textContent) return;
  const sel = getSelection()!;
  const r = document.createRange();
  r.selectNodeContents(el);
  if (sel.rangeCount) r.setEnd(sel.focusNode!, sel.focusOffset);
  // the caret in the first line
  if (r.toString()) return;
  head.textContent = "\u200b";
  seeded.add(el);
  sel.collapse(head.firstChild, 0);
}

/** A card side's text or a lane's title, edited in place as plain text. */
export class DomField implements Field {
  el: HTMLElement;
  /** A card's front, whose first line is its title; its notes; or a lane's title, which Return ends. */
  kind: "front" | "notes" | "title";
  history = new History("");
  /** Where what is selected as an edit begins starts, which it replaces. */
  from: number | undefined;
  /** The browser's own undo was just asked for. */
  asked = false;
  /** Draws the text again as the app does, once an input method is done with it, and notes it for undo. */
  composed: (ev: Event) => void;
  composing: () => void;
  /** `beforeLastLine` of the edit under way. */
  above: string | null = null;
  editing = (ev: InputEvent) => {
    if (ev.inputType.startsWith("history")) {
      // the browser's Edit ▸ Undo or a phone's shake, whose own history is wrong once the app has drawn the text again;
      // WebKit asks once for each of its commands that one undo takes back
      ev.preventDefault();
      if (!this.asked) this.step(ev.inputType === "historyUndo" ? "undo" : "redo");
      this.asked = true;
      setTimeout(() => (this.asked = false));
      return;
    }
    if (!ev.isComposing) this.replacing(ev.inputType === "insertReplacementText" ? ev.getTargetRanges()[0] : undefined);
    if (!ev.isComposing || this.above === null) this.above = beforeLastLine(this.el, ev.getTargetRanges()[0]);
  };
  /** Keeps where `range`, by default what is selected, begins. */
  replacing = (range: AbstractRange | undefined = getSelection()!.rangeCount ? getSelection()!.getRangeAt(0) : undefined) => {
    this.from = range && !range.collapsed ? this.offset(range.startContainer, range.startOffset) ?? undefined : undefined;
  };
  /** Keeps a front's caret off the newline that only draws an empty last line, past the text's end, where Firefox's ↓ and
   * ⌘↓ put it a line below the last. */
  clamp: () => void;
  /** Ends the edit once the page is hidden, which can last hours and would hold the card from other devices. */
  hidden: () => void = () => {};
  on: FieldEvents | null = null;

  constructor(el: HTMLElement, kind: "front" | "notes" | "title") {
    this.el = el;
    this.kind = kind;
    this.composed = (ev) => {
      if (this.above !== null) this.keepLastLine(this.above);
      this.above = null;
      if (kind === "front") redrawFront(el);
      else redrawText(el, kind);
      this.note((ev as InputEvent).inputType ?? ev.type);
    };
    this.composing = () => {
      this.replacing();
      if (kind === "front") composeInTitle(el);
    };
    this.clamp = () => {
      const sel = getSelection()!;
      const at = sel.isCollapsed ? this.caret() : null;
      const end = at === null ? 0 : this.text().length;
      if (at !== null && at > end) sel.collapse(...frontPoint(el, end));
    };
  }

  /** Puts the last line back on its own below `above` where the browser joined the two, the caret at its end. */
  keepLastLine(above: string) {
    const now = plain(this.el), kept = now.startsWith(above);
    const last = now.slice(kept ? above.length : above.length - 1);
    if (kept && last) return;
    this.fill(above + last);
    this.caretToEnd(above + last);
  }

  /** Draws `text`, an empty last line from a second newline. */
  fill(text: string) {
    const drawn = text.endsWith("\n") && this.kind !== "title" ? `${text}\n` : text;
    if (this.kind === "front") fillFront(this.el, drawn);
    else this.el.textContent = drawn;
  }

  /** The caret at the end of `text` as `fill` drew it. */
  caretToEnd(text: string) {
    if (!text.endsWith("\n")) return caretToEnd(this.el);
    const [node, at] = this.kind === "front" ? frontPoint(this.el, text.length) : [this.el.firstChild, text.length];
    getSelection()!.collapse(node, at);
  }

  note(type: string) {
    const text = this.text();
    this.history.note(text, this.caret(), type, this.from);
    this.from = undefined;
  }

  depth() {
    // what an input method is not done with is the next
    return this.history.undo.length + Number(this.text() !== this.history.text);
  }

  can(way: Way) {
    // what an input method is not done with counts
    return this.history[way].length > 0 || way === "undo" && this.text() !== this.history.text;
  }

  step(way: Way) {
    this.note("compositionend");
    const range = this.history.step(way);
    if (!range) return;
    this.above = null;
    this.fill(this.history.text);
    const [from, to] = range.map((at): [Node, number] => this.kind === "front" ? frontPoint(this.el, at) : [this.el.firstChild ?? this.el, at]);
    getSelection()!.setBaseAndExtent(...from, ...to);
    this.on?.input(true);
  }

  /** Focus stays synchronous, so that iOS shows the keyboard. */
  open(text: string, on: FieldEvents) {
    const el = this.el;
    this.on = on;
    this.fill(text);
    this.history = new History(this.text());
    el.classList.remove("placeholder");
    el.contentEditable = "plaintext-only";
    el.oninput = (ev) => {
      // An input method's text is redrawn once it is done with it, and a dragged one once it is dropped: Chromium drops
      // it on the text it was lifted from, and nowhere once that was drawn afresh.
      const { isComposing, inputType } = ev as InputEvent;
      if (!isComposing && inputType !== "deleteByDrag") this.composed(ev);
      on.input();
    };
    el.addEventListener("beforeinput", this.editing);
    el.addEventListener("compositionend", this.composed);
    el.addEventListener("dragend", this.composed);
    el.addEventListener("compositionstart", this.composing);
    if (this.kind === "front") document.addEventListener("selectionchange", this.clamp);
    // Focus that leaves the window, for the emoji picker, another app or a notification, comes back to the editor.
    el.onblur = () => (document.hasFocus() || planted("focus-away")) && on.done();
    this.hidden = () => document.hidden && on.done();
    document.addEventListener("visibilitychange", this.hidden);
    if (on.enter) {
      const enter = on.enter;
      el.onkeydown = (ev) => {
        if (ev.key !== "Enter" || composingKey(ev)) return;
        ev.preventDefault();
        enter();
      };
    }
    el.focus({ preventScroll: true });
    this.caretToEnd(text);
  }

  text() {
    if (this.kind === "title") return this.el.textContent;
    if (this.kind === "notes") newlineForBreak(this.el);
    // An empty last line is drawn from two newlines; the last one is not part of the text.
    const raw = unseeded(this.el, this.el.innerText);
    return raw.endsWith("\n") ? raw.slice(0, -1) : raw;
  }

  caret() {
    const sel = getSelection()!;
    return sel.rangeCount ? this.offset(sel.focusNode, sel.focusOffset) : null;
  }

  /** Where a point is in `text()`, or null when it is not in the element. */
  offset(node: Node | null | undefined, at: number) {
    if (!node || !this.el.contains(node)) return null;
    const r = document.createRange();
    r.selectNodeContents(this.el);
    r.setEnd(node, at);
    return unseeded(this.el, r.toString()).length;
  }

  offsetAt(p: Point) {
    // on the page, where iOS may have scrolled the board up under its keyboard
    const y = p.y + (this.el.closest("#board")?.getBoundingClientRect().top ?? 0);
    // an older Safari has only the range
    const c = document.caretPositionFromPoint?.(p.x, y), r = c ? null : document.caretRangeFromPoint?.(p.x, y);
    const at = c ? this.offset(c.offsetNode, c.offset) : r ? this.offset(r.startContainer, r.startOffset) : null;
    return at === null ? null : Math.min(at, this.text().length);
  }

  moveTo(at: number) {
    const [node, offset] = this.kind === "front" ? frontPoint(this.el, at) : [this.el.firstChild ?? this.el, at];
    getSelection()!.collapse(node, offset);
  }

  detach() {
    this.el.onblur = this.el.oninput = this.el.onkeydown = null;
    this.el.removeEventListener("beforeinput", this.editing);
    this.el.removeEventListener("compositionstart", this.composing);
    this.el.removeEventListener("compositionend", this.composed);
    this.el.removeEventListener("dragend", this.composed);
    document.removeEventListener("selectionchange", this.clamp);
    document.removeEventListener("visibilitychange", this.hidden);
  }

  close() {
    this.detach();
    this.el.blur();
    this.el.contentEditable = "false";
  }
}
