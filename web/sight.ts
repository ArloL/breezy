// Whether the card being edited is in sight, as a person sees it: what the board shows of the screen, the edited card
// and its caret, read from the page (readSight), and what is wrong with that (outOfSight). The scenarios check it
// after every step (scenarios/sight.ts, B1 in TESTING.md), and the app on its own once the board stands still.
import type { Rect } from "./types.ts";

/** What the board shows of the screen, the edited card and its caret, in screen points: for a scenario to check the card
 * is in sight. */
export interface Sight {
  focus: Rect | null;
  caret: Rect | null;
  visible: Rect;
  /** On a real device, the bar at the top of the screen, the find bar's or the top bar's, and the screen: iOS scrolled
   * the page under the keyboard, and the top bar with it. */
  bar?: Rect | null;
  screen?: Rect;
  /** How a real device read `visible`, for a failure to explain itself. */
  how?: string;
  /** The search match the find bar shows, card or lane, while it shows one. */
  found?: Rect | null;
  /** Each selected card and lane by id, for a scenario to check that what a step selected is in sight. */
  selected?: Record<string, Rect>;
}

const inside = (a: Rect, b: Rect) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
/** Whether the app shows `a` whole in `b`: within 16 pt of each edge, else only the caret's line (app.ts, revealEditing). */
const fits = (a: Rect, b: Rect) => a.w + 32 <= b.w + 1 && a.h + 32 <= b.h + 1;
const say = (b: Rect | null) => b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)}` : "none";
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Whether `a` shows in `b`: whole where it fits, else any of it, as the app centres a search match too big to show whole. */
const shows = (a: Rect, b: Rect) => fits(a, b) ? inside(a, b) : overlaps(a, b);
const bounds = (rs: Rect[]) => {
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
};

/** What is wrong with `s`, or null: the edited card shows whole, or of one too big to, its caret does, and the bar at
 * the top of the screen shows. */
export function outOfSight(s: Sight): string | null {
  const { focus, caret, visible, bar, screen } = s;
  if (!focus) return null;
  if (bar && screen && bar.y < screen.y - 1) return `the top bar at ${say(bar)}, above the screen at ${say(screen)}${s.how ? ` (${s.how})` : ""}`;
  if (fits(focus, visible) ? inside(focus, visible) : caret && inside(caret, visible)) return null;
  return `the edited card at ${say(focus)}, its caret at ${say(caret)}, the board showing ${say(visible)}${s.how ? ` (${s.how})` : ""}`;
}

/** What is wrong with the search match `s` shows, or null: it shows whole, or of one too big to, some of it. */
export function matchOutOfSight(s: Sight): string | null {
  if (!s.found || shows(s.found, s.visible)) return null;
  return `the search match at ${say(s.found)}, the board showing ${say(s.visible)}${s.how ? ` (${s.how})` : ""}`;
}

/** What is wrong with the items `fresh` names, those a step just selected, or null: some of one of them shows. Not all
 * of it: the app reveals a paste's copies (app.ts, place), but not what its user picks, as a lane whose header they
 * pressed, its foot 26 pt under the bottom bar. What was selected before may be anywhere. */
export function selectionOutOfSight(s: Sight, fresh: ReadonlySet<string>): string | null {
  const rs = Object.entries(s.selected ?? {}).filter(([id]) => fresh.has(id)).map(([, r]) => r);
  if (!rs.length || rs.some((r) => overlaps(r, s.visible))) return null;
  return `${rs.length === 1 ? "the item" : `the ${rs.length} items`} just selected at ${say(bounds(rs))}, the board showing ${say(s.visible)}${s.how ? ` (${s.how})` : ""}`;
}

/**
 * What the sight check needs of the editor, and no more: the card being edited, its caret and what of the screen shows
 * the board, as readEditor reads them, without a box for each character, which made each key's check cost 120 ms on a
 * runner; and the search match and the selected items. Null when nothing is edited, found or selected. Runs in the page.
 */
export function readSight(): Sight | null {
  const active = document.activeElement as HTMLElement | null, el = active?.isContentEditable ? active : null;
  const box = (r: DOMRect) => ({ x: r.x, y: r.y, w: r.width, h: r.height });
  const found = document.querySelector(".cards > .found, .lanes > .found");
  const selected = Object.fromEntries([...document.querySelectorAll<HTMLElement>(".cards > .selected, .lanes > .selected")]
    .map((e) => [e.dataset.id!, box(e.getBoundingClientRect())]));
  if (!el && !found && !Object.keys(selected).length) return null;
  const card = el?.closest(".cards > [data-id]")?.getBoundingClientRect();
  const sel = getSelection();
  const range = el && sel?.rangeCount && el.contains(sel.focusNode) ? sel.getRangeAt(0) : null;
  let at = range?.getClientRects()[0] ?? range?.getBoundingClientRect();
  // a caret between an element's children, as Chrome on Android leaves it after a card's last text, has no box of its
  // own: the same place in the text beside it has
  if (!at?.height && range?.collapsed) {
    let [node, offset] = [range.startContainer, range.startOffset];
    if (node instanceof Element) {
      const before = node.childNodes[offset - 1], after = node.childNodes[offset];
      [node, offset] = before instanceof Text ? [before, before.length] : after instanceof Text ? [after, 0] : [node, offset];
    }
    // nor has one on an empty line, between two newlines: the newline after it is on that line, the one before it
    // ends the line above
    if (node instanceof Text) {
      const box = (from: number, to: number) => {
        if (from < 0 || to > node.length) return undefined;
        const r = document.createRange();
        r.setStart(node, from);
        r.setEnd(node, to);
        const b = r.getClientRects()[0];
        return b?.height ? b : undefined;
      };
      const next = box(offset, offset + 1), prev = box(offset - 1, offset);
      at = next ? new DOMRect(next.x, next.y, 0, next.height) : prev && node.data[offset - 1] === "\n" ? new DOMRect(prev.x, prev.bottom, 0, prev.height) : prev ? new DOMRect(prev.right, prev.y, 0, prev.height) : at;
    }
  }
  // nor has a caret in an empty editor, as the back of a card just turned: it is where the text would start, a line high
  if (el && !at?.height && range?.collapsed && !el.textContent) {
    const b = el.getBoundingClientRect(), cs = getComputedStyle(el), z = el.offsetHeight ? b.height / el.offsetHeight : 1;
    at = new DOMRect(b.left + Number.parseFloat(cs.paddingLeft) * z, b.top + Number.parseFloat(cs.paddingTop) * z, 0, (Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.2) * z);
  }
  const v = visualViewport!;
  const bar = (q: string) => {
    const b = document.querySelector<HTMLElement>(q);
    return b && !b.hidden && b.getClientRects().length ? b.getBoundingClientRect() : null;
  };
  const above = bar("#find") ?? bar("#unsaved:not(:empty)") ?? bar("#top"), below = [bar("#keys"), bar("#bottom")].filter((b) => b !== null);
  const pin = document.createElement("div");
  pin.style.cssText = "position:fixed;top:0;left:0;width:0;height:0";
  document.body.append(pin);
  const layout = pin.getBoundingClientRect();
  pin.remove();
  // the list of boards beside the board, as drawer.ts says; this runs in a page alone
  const drawer = Number.parseFloat(document.body.style.getPropertyValue("--drawer")) || 0;
  const vx = layout.left + v.offsetLeft, vy = layout.top + v.offsetTop;
  const top = Math.max(vy, above?.bottom ?? -Infinity), bottom = Math.min(vy + v.height, ...below.map((b) => b.top));
  return {
    focus: card ? box(card) : null,
    caret: at?.height ? { x: at.x, y: at.y, w: 0, h: at.height } : null,
    visible: { x: vx + drawer, y: top, w: v.width - drawer, h: bottom - top },
    bar: above && box(above),
    screen: { x: vx, y: vy, w: v.width, h: v.height },
    found: found && box(found.getBoundingClientRect()),
    selected,
    how: `visual viewport ${Math.round(vy)}+${Math.round(v.height)} in ${innerHeight}, layout from ${Math.round(layout.top)}, above ${above ? Math.round(above.bottom) : "none"}, below ${below.map((b) => Math.round(b.top)).join(" ") || "none"}`,
  };
}


/** Whether the page has had the resize event for the visual viewport it reads, which is all the app moves the board by:
 * Chrome on CI's Android emulator read the keyboard's height up to 1.7 s before it told, and the app's check judged in
 * between. As `told` in scenarios/device.ts. */
export function toldOf(v: EventTarget & { height: number }) {
  let told = Math.round(v.height);
  v.addEventListener("resize", () => { told = Math.round(v.height); });
  return () => told === Math.round(v.height);
}

/** Checks that the card being edited is in sight once nothing has moved what shows for `quietMs`, as a person sees it
 * once the board stops: each change `poke`s it, and a camera still moving puts the check off. What it finds wrong is
 * `broken`, once until the card was in sight again. */
export class SightWatch {
  private readonly read: () => Sight | null;
  private readonly moving: () => boolean;
  private readonly broken: (problem: string, s: Sight) => void;
  private readonly quietMs: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private last: string | null = null;

  constructor({ read, moving, broken, quietMs = 700 }: { read: () => Sight | null; moving: () => boolean; broken: (problem: string, s: Sight) => void; quietMs?: number }) {
    this.read = read;
    this.moving = moving;
    this.broken = broken;
    this.quietMs = quietMs;
  }

  poke() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), this.quietMs);
  }

  /** Its user moved the board, by a pan, a pinch or a wheel: a card they moved out of sight is theirs to bring back. */
  moved() {
    this.away = true;
  }

  /** Its user edited, which the board keeps in sight again. */
  edited() {
    this.away = false;
    this.poke();
  }

  private away = false;

  private check() {
    if (this.away) return;
    if (this.moving()) return this.poke();
    let s: Sight | null = null;
    try {
      s = this.read();
    } catch {}
    const problem = s && outOfSight(s);
    if (problem && !this.last) this.broken(problem, s!);
    this.last = problem;
  }
}
