import { onMac } from "./keys.ts";

/** What the buttons with a key do and it, on the Mac and elsewhere, by their `data-act`; an icon without one says its label. */
const KEYS: Record<string, [does: string, mac: string, other: string]> = {
  undo: ["Undo", "⌘Z", "Ctrl+Z"],
  redo: ["Redo", "⇧⌘Z", "Ctrl+Shift+Z"],
  search: ["Find", "⌘F", "Ctrl+F"],
  prev: ["Previous", "⇧⌘G", "Ctrl+Shift+G"],
  next: ["Next", "⌘G", "Ctrl+G"],
  "new-lane": ["New lane", "L", "L"],
  turn: ["Turn over", "Space", "Space"],
  delete: ["Delete", "⌫", "Del"],
};

/** The tooltip of a button that does `act`, labelled `label`; "" for one whose text says it all. */
export function tip({ act }: { act?: string }, label: string | null, mac: boolean) {
  const k = KEYS[act ?? ""];
  return k ? `${k[0]} (${mac ? k[1] : k[2]})` : label ?? "";
}

/** Gives button `b` its tooltip where a pointer can rest on it: on a phone a long press might show it. */
export function tipped(b: HTMLElement) {
  if (!matchMedia("(hover: hover)").matches) return;
  b.title = tip(b.dataset, b.getAttribute("aria-label"), onMac(navigator.userAgent));
}
