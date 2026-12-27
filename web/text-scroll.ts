import { DOUBLE_MS, DOUBLE_SLOP, HOLD_MS, SLOP } from "./gestures.ts";
import type { App } from "./app.ts";
import type { Point } from "./types.ts";

/** What the page tells of the text being written: `selection`, compared part by part, and whether at `p` a finger takes
 * hold of the caret or of a selection's end. */
export interface TextPorts {
  selection(): readonly unknown[];
  onMark(p: Point): boolean;
}

/**
 * One finger on the text of a card being written, taller than what shows, scrolls it. All else a finger does there is the
 * system's, and it gets every event as before: a tap sets the caret, a hold and a double tap select, their drags select
 * on. So a finger that moves only after HOLD_MS, or is the second of a double tap, or moves the selection, scrolls nothing.
 */
export class TextScroll {
  private readonly app: App;
  private readonly ports: TextPorts;
  private finger: { id: number; start: Point; y: number; t: number; selection: readonly unknown[]; scrolls: boolean } | null = null;
  private tap: { p: Point; t: number } | null = null;

  constructor(app: App, ports: TextPorts) {
    this.app = app;
    this.ports = ports;
  }

  /** A finger came down, `inText` or elsewhere: a second one ends what the first does. */
  down(id: number, p: Point, t: number, inText: boolean) {
    const { tap } = this, alone = !this.finger;
    this.end();
    this.tap = null;
    if (!inText || !alone || !this.app.textScrolls() || this.ports.onMark(p)) return;
    if (tap && t - tap.t <= DOUBLE_MS && Math.hypot(p.x - tap.p.x, p.y - tap.p.y) <= DOUBLE_SLOP) return;
    this.finger = { id, start: p, y: p.y, t, selection: this.ports.selection(), scrolls: false };
  }

  move(id: number, p: Point, t: number) {
    const f = this.finger;
    if (f?.id !== id) return;
    const now = this.ports.selection();
    if (now.some((v, i) => v !== f.selection[i])) return this.end();
    if (!f.scrolls) {
      if (t - f.t >= HOLD_MS) return this.end();
      if (Math.abs(p.y - f.start.y) < SLOP) return;
      f.scrolls = true;
      this.app.flight.note("input", "text scroll", { y: Math.round(f.start.y) });
    }
    this.app.scrollText(p.y - f.y);
    f.y = p.y;
  }

  up(id: number, p: Point, t: number) {
    const f = this.finger;
    if (f?.id !== id) return;
    if (!f.scrolls) this.tap = { p, t };
    this.end();
  }

  /** The finger scrolls no more; the text stays where it is. */
  end() {
    if (this.finger?.scrolls) this.app.scrolledText();
    this.finger = null;
  }
}
