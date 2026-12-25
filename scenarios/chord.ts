type On = { macOS: boolean; pageMac: boolean; board?: boolean };

/** What Playwright presses in a desktop browser for `key` with ⌘ (`meta`), ⌥ (`alt`) or ⇧. On the Mac, ⌘ and ⌥. Off it,
 * the caret's moves, a field's select-all, and copy, cut and paste, as the OS fires no copy event for Meta+C, go as the
 * OS edits, whatever the page says: Ctrl, with Ctrl+Home and Ctrl+End for ⌘↑ and ⌘↓, Home and End for ⌘← and ⌘→,
 * Ctrl+⇧⌫ for ⌘⌫, which Chromium and Firefox delete to the line's start by and WebKit has no key for, and Ctrl for
 * ⌥ by a word; and the board's commands as the page takes them, by whether it says it is on a Mac (`pageMac`), as
 * Playwright's WebKit does on every OS. Select-all is one of those while the board has the keyboard (`board`), not a field. */
export function chord(key: string, mods: { meta?: boolean; alt?: boolean; shift?: boolean }, { macOS, pageMac, board }: On) {
  const shift = mods.shift ? "Shift+" : "";
  if (mods.alt && !mods.meta) return `${macOS ? "Alt" : "Control"}+${shift}${key}`;
  if (!mods.meta) return `${shift}${key}`;
  const alt = mods.alt ? "Alt+" : "";
  const ends: Record<string, string> = { ArrowUp: "Control+Home", ArrowDown: "Control+End", ArrowLeft: "Home", ArrowRight: "End", Backspace: "Control+Shift+Backspace" };
  if (!macOS && !alt && (key in ends || ["c", "x", "v"].includes(key) || (key === "a" && !board))) return `${shift}${ends[key] ?? `Control+${key}`}`;
  return `${macOS || pageMac ? "Meta" : "Control"}+${alt}${shift}${key}`;
}

/** `keys` as a Mac's, "Meta+Shift+ArrowLeft", as `chord` has them pressed; without ⌘ and ⌥, as they are. */
export function chordOf(keys: string, on: On) {
  const parts = keys.split("+"), key = parts.pop()!;
  if (!parts.includes("Meta") && !parts.includes("Alt")) return keys;
  return chord(key, { meta: parts.includes("Meta"), alt: parts.includes("Alt"), shift: parts.includes("Shift") }, on);
}
