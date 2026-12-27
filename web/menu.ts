import { closed, maybeBack, opened } from "./back.ts";
import { step, tabWithin } from "./focus.ts";
import { animate } from "./motion.ts";

const OPEN = { type: "spring", visualDuration: 0.35, bounce: 0.2 };
const CLOSE = { type: "spring", visualDuration: 0.22, bounce: 0 };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Pull-down menus as UIKit has them: a menu opens on touch-down and grows out of its button; the finger that opened
 * it can slide onto an item and lift to pick it; a tap anywhere outside only closes it, as its finger comes down but at the
 * screen's sides, where it may be Android's swipe back. `pick(item)` runs an item;
 * `hover(item)` hears each item the finger slides onto; `place(opener, menu)` puts a menu as it opens. A list's menu opens to a finger only at its click, which the
 * browser sends for neither a scroll nor a tap that stops the list's glide. Enter or Space on its button opens any, with
 * the focus in it: the arrow keys, Home, End and Tab then move there, and the focus goes back to the button as it closes.
 */
type Item = (item: HTMLElement) => void;

/** Keeps the next click from what lies under what just closed, up to another press or key. */
export function eatClicks() {
  const done = new AbortController(), o = { capture: true, signal: done.signal };
  addEventListener("click", (e) => {
    done.abort();
    e.preventDefault();
    e.stopPropagation();
  }, o);
  for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => done.abort(), o);
}

export class Menus {
  pick: Item;
  hover: Item;
  place: (opener: HTMLElement, menu: HTMLElement) => void;
  menu: HTMLElement | null;
  opener: HTMLElement | null;
  hot: HTMLElement | null;

  constructor({ pick, hover = () => {}, place = () => {} }: { pick: Item; hover?: Item; place?: Menus["place"] }) {
    this.pick = pick;
    this.hover = hover;
    this.place = place;
    this.menu = null;
    this.opener = null;
    this.hot = null;
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (!this.menu || this.menu.contains(e.target as Node) || this.opener?.contains(e.target as Node)) return;
        e.preventDefault();
        e.stopPropagation();
        const { menu } = this, close = () => {
          if (this.menu !== menu) return;
          // the pointer has gone elsewhere: not back to the button
          if (menu.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
          this.close();
          // the press's click still comes, and a list's row acts on it
          eatClicks();
        };
        if (!maybeBack(e)) return close();
        // at its end, which a swipe back has none of
        const ended = new AbortController();
        for (const type of ["pointerup", "pointercancel"] as const) addEventListener(type, (end) => {
          if (end.pointerId !== e.pointerId) return;
          ended.abort();
          if (type === "pointerup") close();
        }, { capture: true, signal: ended.signal });
      },
      true,
    );
    document.addEventListener("keydown", (e) => {
      const at = document.activeElement;
      // a card being written, or Find, has its keys though a mouse opened a menu
      if (!this.menu || e.defaultPrevented || at?.matches("input, textarea, [contenteditable]") || tabWithin(this.menu, e)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      if (e.key === "Home" || e.key === "End") (at as HTMLElement | null)?.blur();
      step(this.menu, e.key === "ArrowDown" || e.key === "Home" ? 1 : -1);
    }, true);
  }

  /** Wires `opener` to open `menu` on touch-down and to pick by sliding while that finger stays down. With `aim`, for a
   * button in a list, called as the menu opens. */
  attach(opener: HTMLButtonElement, menu: HTMLElement, aim?: () => void) {
    let sliding: number | null = null;
    /** Whether the last press was a mouse's, which acted ahead of its click. */
    let acted = false;
    const show = () => {
      aim?.();
      this.open(opener, menu);
    };
    const toggle = () => (this.menu === menu ? this.close() : show());
    opener.addEventListener("pointerdown", (e) => {
      if (opener.disabled || e.button !== 0) return;
      acted = e.pointerType === "mouse";
      if (aim && !acted) return;
      toggle();
      if (this.menu === menu) sliding = e.pointerId;
    });
    opener.addEventListener("pointermove", (e) => {
      if (e.pointerId === sliding) this.slide(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== sliding) return;
      sliding = null;
      const item = this.hot;
      this.highlight(null);
      if (item && e.type === "pointerup") this.pick(item);
    };
    opener.addEventListener("pointerup", end);
    opener.addEventListener("pointercancel", end);
    opener.addEventListener("click", (e) => {
      // a key's click says 0
      const again = e.detail && (acted || !aim);
      acted = false;
      if (again) return;
      toggle();
      if (!e.detail && this.menu === menu) step(menu, 1);
    });
  }

  open(opener: HTMLElement, menu: HTMLElement) {
    this.close(true);
    this.menu = menu;
    this.opener = opener;
    opened("menu", () => this.close());
    this.place(opener, menu);
    menu.hidden = false;
    if (!reduced()) animate(menu, { scale: [0.35, 1], opacity: [0, 1], filter: ["blur(10px)", "blur(0px)"] }, OPEN);
  }

  /** Closes the open menu, shrinking it back into its button unless `now`. */
  close(now = false) {
    const m = this.menu, { opener } = this;
    if (!m) return;
    this.menu = this.opener = null;
    if (m.contains(document.activeElement)) opener?.focus();
    closed("menu");
    this.highlight(null);
    if (now || reduced()) {
      m.hidden = true;
      return;
    }
    animate(m, { scale: 0.35, opacity: 0, filter: "blur(10px)" }, CLOSE).then(() => {
      if (this.menu !== m) m.hidden = true;
    });
  }

  slide(x: number, y: number) {
    const b = document.elementFromPoint(x, y)?.closest("button");
    this.highlight(b && this.menu?.contains(b) ? b : null);
  }

  highlight(item: HTMLElement | null) {
    if (item === this.hot) return;
    this.hot?.classList.remove("hot");
    item?.classList.add("hot");
    this.hot = item;
    if (item) this.hover(item);
  }
}
