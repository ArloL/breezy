/** Not in every browser, nor in TypeScript's DOM yet. */
interface CloseWatcher extends EventTarget {
  onclose: (() => void) | null;
  destroy(): void;
}
declare global {
  var CloseWatcher: { new (): CloseWatcher } | undefined;
}

/** What Android's Back closes before it goes back a page. */
type What = "sheet" | "menu" | "find";

/** What is open over the page, the last opened last, with what closes it: null where only its own buttons do. */
const open = new Map<What, (() => void) | null>();
/** One for all that is open, made again after each Back: a browser lets a page have one at any time, but closes those made
 * with nothing pressed in between together. */
let watcher: CloseWatcher | null = null;

/** `what` opened, over all else that is open; Back now calls `close`. */
export function opened(what: What, close: (() => void) | null) {
  open.delete(what);
  open.set(what, close);
  watch();
}

export function closed(what: What) {
  if (open.delete(what)) watch();
}

/** How far from the screen's sides, in px, Android may take a touch for its Back, at its most sensitive. */
const EDGE = 48;

/** Whether touch `e` may turn out to be Android's Back, a swipe from a side, with something open for it to close. The
 * page gets its pointerdown, then a pointercancel, and what it closed by then Back would no longer find. */
export function maybeBack(e: PointerEvent) {
  return watcher !== null && e.pointerType === "touch" && Math.min(e.clientX, innerWidth - e.clientX) < EDGE;
}

/** Tells the browser whether Back has something to close. One without CloseWatcher goes back a page, and so does a phone's
 * under a sheet that only its buttons close. Not on a computer, where Esc, which the app takes itself, asks the same. */
function watch() {
  const Watcher = globalThis.CloseWatcher;
  if (![...open.values()].at(-1)) {
    watcher?.destroy();
    watcher = null;
  } else if (!watcher && Watcher && matchMedia("(pointer: coarse)").matches) {
    watcher = new Watcher();
    watcher.onclose = () => {
      watcher = null;
      [...open.values()].at(-1)?.();
      watch();
    };
  }
}
