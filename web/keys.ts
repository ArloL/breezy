import { composingKey } from "./ime.ts";
import type { Card, Point } from "./types.ts";

export type Command =
  | "undo" | "redo" | "select-all" | "find" | "find-next" | "find-previous" | "find-selection"
  | "zoom-in" | "zoom-out" | "zoom-reset" | "end-edit" | "switch-side" | "turn" | "escape" | "delete" | "new-lane" | "write" | "looked-off"
  | `colour-${string}`;

export type Typing = "card" | "lane" | "field" | "refused" | null;

/** What is selected, as far as a letter cares: one card, which it is written in, or more or a lane. */
export type Chosen = "card" | "other" | null;

export type KeyEvent = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing" | "keyCode"> & Partial<Pick<KeyboardEvent, "repeat" | "getModifierState">>;

/** What `perform` uses of the app. */
export interface KeyApp {
  state: { selection: ReadonlySet<string>; turned: string | null };
  chosen: Chosen;
  losing: string | null;
  library?: { lookedOff(): Promise<boolean> };
  ui: { openFind(text?: string): void; findStep(d: number): void; menuOpen(): boolean; closeMenu(): void };
  view: { toWorld(p: Point): Point };
  undo(): void;
  redo(): void;
  selectAll(): void;
  endEditing(): void;
  selectedCards(): Card[];
  zoomBy(f: number): void;
  input: { drag: { action: string } | null; dragCancel(): void };
  zoomTo(z: number): void;
  switchSide(): void;
  flip(id: string | null): void;
  turnedAt(at: Point | null): void;
  scrolledFrom(at: Point | null): string | null;
  select(ids: string[]): void;
  removeSelection(): void;
  newLane(p?: Point): void;
  writeOn(): void;
  colour(n: number): void;
}

export interface KeyMouse {
  pointer: Point | null;
  hoveredCard(): string | null;
}

/** Whether a browser of user agent `ua` takes ⌘ rather than Ctrl for the board's commands. */
export const onMac = (ua: string) => /Mac|iPhone|iPad/.test(ua);

/** Whether a click adds to what is selected: with ⇧, or with ⌘, Ctrl off a Mac. */
export const adds = (e: Pick<MouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, mac = onMac(navigator.userAgent)) => e.shiftKey || (mac ? e.metaKey : e.ctrlKey);

/** What key `e` types on a Latin layout where its own types another script's letter or digit, by its place, as menus take
 * shortcuts there: я on Z's key is z. Else what it types, é and ł too. */
function latin(e: KeyEvent) {
  if (!/^[\p{L}\p{Nd}]$/u.test(e.key) || /^[\p{Script=Latin}0-9]$/u.test(e.key)) return e.key;
  return /^(?:Key|Digit)(.)$/.exec(e.code)?.[1] ?? e.key;
}

const ANYWHERE = new Set<Command>(["find", "find-next", "find-previous", "zoom-in", "zoom-out", "zoom-reset"]);

/** Whether `e` types a character and is no shortcut: ⌥ types on the Mac (German's ⌥L is @), and
 * AltGr elsewhere, which Windows hands to the page as Ctrl and Alt too. */
function types(e: KeyEvent, mac: boolean) {
  if (/^\s$/.test(e.key) || [...e.key].length !== 1) return false;
  const plain = !e.ctrlKey && !e.altKey;
  return !e.metaKey && (plain || (mac ? !e.ctrlKey : !!e.getModifierState?.("AltGraph")));
}

/**
 * The command for key event `e`, as the Mac app's keys and menus have them, or null to leave the key alone. `typing` is
 * what has the keyboard: null for the board, "card", "lane" or "field" (the find field); `chosen`, what is selected.
 */
export function command(e: KeyEvent, { mac, typing, chosen }: { mac: boolean; typing: Typing; chosen: Chosen }): Command | null {
  if (composingKey(e)) return null;
  const write = !typing && chosen === "card" && !e.repeat && types(e, mac) ? "write" : null;
  const mod = mac ? e.metaKey : e.ctrlKey;
  const other = mac ? e.ctrlKey : e.metaKey;
  const key = latin(e);
  const k = key.length === 1 ? key.toLowerCase() : key;
  // ⌥⌘L, as the Mac app's Help ▸ That Looked Off, wherever the keyboard is: by its place, as ⌥L types ¬; elsewhere an
  // l too, as Windows hands AltGr to the page as Ctrl and Alt, and AltGr+L types ł; and once, not as the key repeats
  if (mod && e.altKey && !other && !e.shiftKey && e.code === "KeyL" && (mac || k === "l")) return e.repeat ? null : "looked-off";
  if (mod && !e.altKey && !other) {
    // Windows' other redo
    const cmd = k === "y" && !e.shiftKey && !mac ? "redo" : modified(k, e.shiftKey);
    if (!cmd) return null;
    if (ANYWHERE.has(cmd)) return cmd;
    if (cmd === "end-edit") return typing === "card" ? cmd : null;
    if (cmd === "undo" || cmd === "redo") return typing === "field" ? null : cmd;
    return typing ? null : cmd;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return write;
  if (typing === "refused") return k === "Escape" || k.startsWith("Arrow") ? "end-edit" : null;
  if (typing === "card") return k === "Escape" ? "end-edit" : k === "Tab" && !e.shiftKey ? "switch-side" : null;
  if (typing === "lane") return k === "Tab" || k === "Escape" ? "end-edit" : null;
  if (typing) return null;
  // by position, as ⇧0 types "=" on some layouts
  if (e.shiftKey && e.code === "Digit0") return "zoom-reset";
  if (k === " ") return "turn";
  if (k === "Escape") return "escape";
  if (k === "Backspace" || k === "Delete") return "delete";
  if (/^[1-5]$/.test(k)) return `colour-${k}`;
  if (k === "l" && !chosen) return "new-lane";
  return write;
}

/** A key as the recorder keeps it: its name, or "char" for a key that types, as what is typed into a card is its words. */
export const keyName = (key: string) => (/^[A-Z][A-Za-z0-9]+$/.test(key) ? key : "char");

function modified(k: string, shift: boolean): Command | null {
  if (k === "z") return shift ? "redo" : "undo";
  if (k === "g") return shift ? "find-previous" : "find-next";
  if (k === "=" || k === "+") return "zoom-in";
  if (k === "-" && !shift) return "zoom-out";
  if (k === "0" && !shift) return "zoom-reset";
  if (shift) return null;
  const plain: Record<string, Command> = { a: "select-all", f: "find", e: "find-selection", Enter: "end-edit" };
  return plain[k] ?? null;
}

/** Runs command `cmd`; `mouse` knows the card under the pointer and where the pointer is. */
export function perform(app: KeyApp, cmd: Command, mouse: KeyMouse) {
  const s = app.state;
  const ui = app.ui;
  switch (cmd) {
    case "looked-off": return void app.library?.lookedOff();
    case "undo": return app.undo();
    case "redo": return app.redo();
    case "select-all": return app.selectAll();
    case "find": app.endEditing(); return ui.openFind();
    case "find-next": app.endEditing(); return ui.findStep(1);
    case "find-previous": app.endEditing(); return ui.findStep(-1);
    case "find-selection": {
      const [c] = app.selectedCards();
      return c && ui.openFind(c.text.split("\n")[0]);
    }
    case "zoom-in": return app.zoomBy(1.25);
    case "zoom-out": return app.zoomBy(1 / 1.25);
    case "zoom-reset": return app.zoomTo(1);
    case "end-edit": return app.endEditing();
    case "switch-side": return app.switchSide();
    case "turn": {
      const sel = app.selectedCards();
      const id = app.scrolledFrom(mouse.pointer) ?? mouse.hoveredCard() ?? (sel.length === 1 && s.selection.size === 1 ? sel[0].id : null);
      app.flip(id === s.turned ? null : id);
      return app.turnedAt(mouse.pointer);
    }
    // a menu's Esc closes only the menu, a drag's only undoes the drag
    case "escape": {
      if (ui.menuOpen()) return ui.closeMenu();
      const d = app.input.drag;
      if (d && d.action !== "pan") return app.input.dragCancel();
      if (s.turned) return app.flip(null);
      app.losing = null;
      return app.select([]);
    }
    case "delete": return s.selection.size && app.removeSelection();
    // the key's character then goes to the card's field, which has the keyboard by now
    case "write": return app.writeOn();
    case "new-lane": return app.newLane(mouse.pointer ? app.view.toWorld(mouse.pointer) : undefined);
    default:
      if (cmd.startsWith("colour-")) return app.colour(Number(cmd.slice(7)));
  }
}
