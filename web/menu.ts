import { animate } from "./motion.ts";

const OPEN = { type: "spring", visualDuration: 0.35, bounce: 0.2 };
const CLOSE = { type: "spring", visualDuration: 0.22, bounce: 0 };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Pull-down menus as UIKit has them: a menu opens on touch-down and grows out of its button; the finger that opened
 * it can slide onto an item and lift to pick it; a tap anywhere outside only closes it. `pick(item)` runs an item;
 * `hover(item)` hears each item the finger slides onto.
 */
type Item = (item: HTMLElement) => void;

/**
 * Keeps clicks from what lies under what just closed: the next one, up to another press or key; with `repeats`, those
 * that make a double or triple click of the one that closed it.
 */
export function eatClicks(repeats = false) {
  const done = new AbortController(), o = { capture: true, signal: done.signal };
  addEventListener("click", (e) => {
    if (repeats && e.detail < 2) return done.abort();
    if (!repeats) done.abort();
    e.preventDefault();
    e.stopPropagation();
  }, o);
  if (!repeats) for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => done.abort(), o);
}

export class Menus {
  pick: Item;
  hover: Item;
  menu: HTMLElement | null;
  opener: HTMLElement | null;
  hot: HTMLElement | null;

  constructor({ pick, hover = () => {} }: { pick: Item; hover?: Item }) {
    this.pick = pick;
    this.hover = hover;
    this.menu = null;
    this.opener = null;
    this.hot = null;
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (!this.menu || this.menu.contains(e.target as Node) || this.opener?.contains(e.target as Node)) return;
        e.preventDefault();
        e.stopPropagation();
        this.close();
        // the press's click still comes, and a list's row acts on it
        eatClicks();
      },
      true,
    );
  }

  /** Wires `opener` to open `menu` on touch-down and to pick by sliding while that finger stays down. */
  attach(opener: HTMLButtonElement, menu: HTMLElement) {
    let sliding: number | null = null;
    opener.addEventListener("pointerdown", (e) => {
      if (opener.disabled) return;
      if (this.menu === menu) return this.close();
      this.open(opener, menu);
      sliding = e.pointerId;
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
  }

  open(opener: HTMLElement, menu: HTMLElement) {
    this.close(true);
    this.menu = menu;
    this.opener = opener;
    menu.hidden = false;
    if (!reduced()) animate(menu, { scale: [0.35, 1], opacity: [0, 1], filter: ["blur(10px)", "blur(0px)"] }, OPEN);
  }

  /** Closes the open menu, shrinking it back into its button unless `now`. */
  close(now = false) {
    const m = this.menu;
    if (!m) return;
    this.menu = this.opener = null;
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
