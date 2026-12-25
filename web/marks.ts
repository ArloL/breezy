// Find's marks, painted behind the text as its element's background: WebKit paints no CSS highlight on text that can't
// be selected, and a span around a place moves its line breaks there.
import type { State } from "./app.ts";
import { places } from "./rules.ts";

/** What each card's or lane's element was last marked for; "" or nothing is unmarked. */
const drawn = new WeakMap<HTMLElement, string>();

export const forgetMarks = (el: HTMLElement) => void drawn.delete(el);

/** Marks card or lane `id`, drawn in `el` as `key` says, wherever Find's query stands in it, but not in what is being
 * written; anew only where that changes. */
export function markItem(id: string, el: HTMLElement, state: State, key: string) {
  const { query: q, found, hit, editing, renaming } = state;
  const on = found === id ? hit : null, now = q ? JSON.stringify([key, q, on]) : "";
  if ((drawn.get(el) ?? "") === now) return;
  drawn.set(el, now);
  const written = editing?.id === id ? editing.back ? "back" : "front" : renaming === id ? "title" : "";
  // the back's heading says the title again, whose place is the front's
  for (const [side, face] of [["front", ".front"], ["", ".heading"], ["back", ".notes"], ["title", ".title"]]) {
    const f = el.querySelector<HTMLElement>(face!);
    if (f) mark(f, side === written && written || f.classList.contains("placeholder") ? "" : q, on && on.side === side ? on.nth ?? 0 : -1);
  }
}

/** Marks each place `q`, given folded, stands in `el`'s text, the `shown`th as the one on show, in place of its marks
 * before; "" marks none. */
function mark(el: HTMLElement, q: string, shown = -1) {
  const found = q ? places(q, el.textContent!) : [];
  const images: string[] = [], at: string[] = [], sizes: string[] = [];
  if (found.length) {
    const box = el.getBoundingClientRect(), by = el.offsetWidth / box.width;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node = walk.nextNode() as Text, before = 0;
    /** The node holding offset `o`, and the offset in it; an end stays in the node it ends. */
    const point = (o: number, end: boolean): [Text, number] => {
      while (o - before > node.length || !end && o - before === node.length) {
        before += node.length;
        node = walk.nextNode() as Text;
      }
      return [node, o - before];
    };
    const range = document.createRange();
    found.forEach(([start, end], i) => {
      range.setStart(...point(start, false));
      range.setEnd(...point(end, true));
      for (const r of range.getClientRects()) {
        images.push(i === shown ? "linear-gradient(var(--mark-shown) calc(100% - 2px), var(--accent) 0)" : "linear-gradient(var(--mark), var(--mark))");
        at.push(`${(r.left - box.left) * by}px ${(r.top - box.top) * by}px`);
        sizes.push(`${r.width * by}px ${r.height * by}px`);
      }
    });
  }
  // a face not shown has no rects; an unmarked element is left as it is
  if (!images.length && !el.style.backgroundImage) return;
  Object.assign(el.style, { backgroundImage: images.join(), backgroundPosition: at.join(), backgroundSize: sizes.join(), backgroundRepeat: images.length ? "no-repeat" : "" });
}
