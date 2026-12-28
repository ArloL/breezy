// What is new on the open board while one is there: when a card the other added, or a side of one they changed, counts as
// seen, and how long its mark stays. docs/ui-review/2026-12-26.md, F7.
import { ended } from "./sync/merge.ts";
import type { Look } from "./sync/store.ts";
import type { Area } from "./view.ts";
import type { Point, Rect } from "./types.ts";

/** How long a card must be in view to be seen, in ms. */
export const SEEN_MS = 1000;
/** How long the board must have stood still to look at what is in view, in ms. */
export const REST_MS = 150;
/** How long the window must have been without the focus for its return to begin a visit, in ms: a dialog or the
 * browser's bar takes the focus as another app does, and nothing tells them apart. */
export const AWAY_MS = 10_000;
/** Further out than this a card is not read. */
export const LEGIBLE = 0.5;

/** Whether `r`, in screen points, is in view in `area` at `zoom`: at least half of it, or of as much as there is room for. */
export function inView(r: Rect, area: Area, zoom: number): boolean {
  const w = Math.min(r.x + r.w, area.right) - Math.max(r.x, area.left), h = Math.min(r.y + r.h, area.bottom) - Math.max(r.y, area.top);
  const room = Math.min(r.w, area.right - area.left) * Math.min(r.h, area.bottom - area.top);
  return zoom >= LEGIBLE && w > 0 && h > 0 && w * h >= room / 2;
}

/** What there is to see: a new card, by its id, or a changed side, by its text too, so that one changed again is to be
 * seen again. */
export type Mark = string;
export const markOf = ({ id, side, text }: Look): Mark => JSON.stringify([id, side, ended(text)]);
/** The changed side `mark` is of; null for a new card's. */
export function lookOf(mark: Mark): Look | null {
  if (!mark.startsWith("[")) return null;
  const [id, side, text] = JSON.parse(mark) as [string, Look["side"], string];
  return { id, side, text };
}
export const cardOf = (mark: Mark): string => lookOf(mark)?.id ?? mark;

/** What the tag on a card says by its marks, `kept` those already seen, with its back shown if `turned`; "" for no tag. */
export function tagOf(marks: Iterable<Mark>, kept: (mark: Mark) => boolean, turned: boolean): string {
  let says = "";
  for (const m of marks) {
    const side = lookOf(m)?.side;
    if (!side) return "New";
    const shows = (side === "notes") === turned;
    // one seen stays on its own side
    if (shows || (side === "text" && !kept(m))) says = "Changed";
    else if (!kept(m)) says ||= "Back changed";
  }
  return says;
}

/** From opening a board, or coming back to the app on it, until leaving either. */
export class Visit {
  /** The marks not yet seen. */
  private unseen = new Set<string>();
  /** Those of them there as the visit began, or that came unwatched. */
  private waited = new Set<string>();
  /** Seen in this visit, and marked still. */
  private kept = new Set<string>();
  /** Since when each unseen card in view is. */
  private since = new Map<string, number>();
  /** The cards led to since all were. */
  private led = new Set<string>();

  /** It ends, and maybe another begins: what was seen is marked no more. */
  begin(): void {
    for (const s of [this.unseen, this.waited, this.kept, this.since, this.led]) s.clear();
  }

  /** What is new here is `ids` now. Those that come `unwatched`, from before the visit or with the app not in front,
   * count as there when it began. */
  now(ids: Iterable<string>, unwatched: boolean): void {
    // one seen here may still be told of as new by the tab with the boards
    const next = new Set([...ids].filter((id) => !this.kept.has(id)));
    for (const id of next) if (unwatched && !this.unseen.has(id)) this.waited.add(id);
    for (const id of this.since.keys()) if (!next.has(id)) this.since.delete(id);
    this.unseen = next;
  }

  /** Whether `id` was seen, and is marked still. */
  saw(id: Mark): boolean {
    return this.kept.has(id);
  }

  /** How many marks are yet to be seen. */
  get left(): number {
    return this.unseen.size;
  }

  /** What to mark. */
  marked(): Set<string> {
    return new Set([...this.unseen, ...this.kept]);
  }

  /** At `t`, the board at rest, `shows` says which are in view, none with the app not in front; → those now seen. */
  look(t: number, shows: (id: string) => boolean): string[] {
    const seen: string[] = [];
    for (const id of this.unseen) {
      if (!shows(id)) this.since.delete(id);
      else if (!this.since.has(id)) this.since.set(id, t);
      else if (t - this.since.get(id)! >= SEEN_MS) seen.push(id);
    }
    for (const id of seen) {
      this.see(id);
      // what came while one was here has been watched come
      if (this.waited.has(id)) this.kept.add(id);
    }
    return seen;
  }

  /** When to look again, by the cards in view; null for none. */
  due(): number | null {
    return this.since.size ? Math.min(...this.since.values()) + SEEN_MS : null;
  }

  /** The board moves: what was in view may not be. */
  moved(): void {
    this.since.clear();
  }

  /** `ids` were selected, so they are marked no more; → those that were yet to be seen. */
  select(ids: Iterable<string>): string[] {
    const seen: string[] = [];
    for (const id of ids) {
      this.kept.delete(id);
      if (this.unseen.has(id)) seen.push(id);
      this.see(id);
    }
    return seen;
  }

  /** The cards to lead to: those unseen that `shows` doesn't have in view. */
  away(shows: (id: string) => boolean): string[] {
    return [...this.unseen].filter((id) => !shows(id));
  }

  /** Which of `ids` to lead to next: the nearest to `from`, by its middle, that wasn't led to yet. */
  next(ids: string[], from: Point, middle: (id: string) => Point | null): string | null {
    const at = ids.flatMap((id) => {
      const m = middle(id);
      return m ? [{ id, by: Math.hypot(m.x - from.x, m.y - from.y) }] : [];
    }).sort((a, b) => a.by - b.by);
    if (at.every(({ id }) => this.led.has(id))) this.led.clear();
    const id = at.find(({ id }) => !this.led.has(id))?.id ?? null;
    if (id) this.led.add(id);
    return id;
  }

  private see(id: string): void {
    this.unseen.delete(id);
    this.since.delete(id);
  }
}
