/** The button that keys have reached, to go back to once what it opened is gone: none that a click or a finger left the
 * focus on. */
export const byKeys = () => document.querySelector<HTMLElement>("button:focus-visible");

/** Moves the focus by `by` among the buttons and fields of `box`, and round its ends; into it at its first, or going back
 * its last. By hand, as Tab in WebKit passes buttons by, and elsewhere leaves for the page behind. */
export function step(box: HTMLElement, by: 1 | -1) {
  const all = [...box.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input")].filter((e) => !e.disabled && e.checkVisibility());
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  const to = all.at(at < 0 ? Math.min(by, 0) : (at + by) % all.length);
  to?.focus();
  if (to instanceof HTMLInputElement) to.select();
}

/** Has Tab and ⇧Tab stay in `box`; whether `e` was one. */
export function tabWithin(box: HTMLElement, e: KeyboardEvent) {
  if (e.key !== "Tab" || e.metaKey || e.ctrlKey) return false;
  e.preventDefault();
  step(box, e.shiftKey ? -1 : 1);
  return true;
}

/** Whether key event `e` is a button's own, which presses it. One that is gone or grey since keys pressed it gives the
 * keyboard back to the page, and a held Enter presses nothing twice. */
export function pressesButton(e: KeyboardEvent) {
  const b = (e.target as Element).closest?.("button");
  if (!b || !["Enter", " "].includes(e.key) || e.metaKey || e.ctrlKey) return false;
  if (b.disabled || !b.checkVisibility({ visibilityProperty: true })) {
    b.blur();
    return false;
  }
  if (e.key === "Enter" && e.repeat) e.preventDefault();
  return true;
}

/** Where button `b` stands in the list of boards, as a selector that finds it once the list is drawn anew. */
export function placeInList(b: HTMLElement | null) {
  const group = b?.closest<HTMLElement>("[data-group]")?.dataset.group, board = b?.closest<HTMLElement>("[data-board]")?.dataset.board;
  if (group === undefined) return null;
  return `[data-group="${CSS.escape(group)}"] ${board === undefined ? "" : `[data-board="${CSS.escape(board)}"] `}${b!.closest("header") ? "header " : ""}.${b!.classList[0]}`;
}
