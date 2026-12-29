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
/** How long the board must then have been looked at for the button to lead on, in ms, and what is in view to count as seen
 * by that: 0.3 s after its glide has ended, which is some 0.7 s after it looks still. */
export const PASS_MS = 150;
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

/** From a card's right edge to the middle of its tag "New", in screen points; a longer tag shows by more than half there. */
const TAG_IN = 14;

/** Whether the tag of the card at `r`, in screen points, is in view in `area`, by its middle, and not under `over`. */
export function tagInView(r: Rect, area: Area, over: Area | null = null): boolean {
  const x = r.x + r.w - TAG_IN, within = (a: Area) => x >= a.left && x <= a.right && r.y >= a.top && r.y <= a.bottom;
  return within(area) && !(over && within(over));
}

/** Where on the screen the top left of a card of this size goes to be seen in `area`: its middle in the middle, or with no
 * room for all of it the top or right edge in view, as its tag is there. */
export function leadTo({ w, h }: { w: number; h: number }, area: Area): Point {
  return {
    x: w + 32 > area.right - area.left ? area.right - 16 - w : (area.left + area.right - w) / 2,
    y: h + 32 > area.bottom - area.top ? area.top + 16 : (area.top + area.bottom - h) / 2,
  };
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

const ofBack = (mark: Mark) => lookOf(mark)?.side === "notes";

/** What the tag on a card says by its marks, with its back shown if `turned`: which side is changed of those `unread`, or
 * of all once none is. */
export function tagOf(marks: Mark[], turned: boolean, unread: (mark: Mark) => boolean = () => true): string {
  if (marks.some((m) => !lookOf(m))) return "New";
  const left = marks.filter(unread);
  return (left.length ? left : marks).every(ofBack) && !turned ? "Back changed" : "Changed";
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
  /** What the button led on from unseen, as its card showed its other side or the other held it. */
  private skipped = new Set<string>();
  /** Since when the board is looked at, at rest; null as it moves. */
  private still: number | null = null;
  /** Whether a tap on the button waits for the board to have rested. */
  private early = false;

  /** It ends, and maybe another begins: what was seen is marked no more. */
  begin(): void {
    for (const s of [this.unseen, this.waited, this.kept, this.since, this.led, this.skipped]) s.clear();
    this.still = null;
    this.early = false;
  }

  /** What is new here is `ids` now. Those that come `unwatched`, from before the visit or with the app not in front,
   * count as there when it began. What was seen is marked no more once `past`: its side has another text by now. */
  now(ids: Iterable<string>, unwatched: boolean, past: (look: Look) => boolean = () => false): void {
    for (const id of this.kept) {
      const look = lookOf(id);
      if (look && past(look)) this.kept.delete(id);
    }
    // one seen here may still be told of as new by the tab with the boards
    const next = new Set([...ids].filter((id) => !this.kept.has(id)));
    for (const id of next) if (unwatched && !this.unseen.has(id)) this.waited.add(id);
    for (const id of this.since.keys()) if (!next.has(id)) this.since.delete(id);
    this.unseen = next;
  }

  /** Whether `id` is yet to be seen. */
  unread(id: Mark): boolean {
    return this.unseen.has(id);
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
    this.still ??= t;
    const seen: string[] = [];
    for (const id of this.unseen) {
      if (!shows(id)) this.since.delete(id);
      else if (!this.since.has(id)) this.since.set(id, t);
      else if (t - this.since.get(id)! >= SEEN_MS) seen.push(id);
    }
    this.watched(seen);
    return seen;
  }

  /** Whether at `t` the board has been at rest for long enough to lead on from what it shows. */
  rested(t: number): boolean {
    return this.still !== null && t - this.still >= PASS_MS;
  }

  /** The button is tapped at `t`, the board still where it last led; → whether it leads on. Before one can have seen what is
   * there it doesn't, but such a tap is kept until then once the board `looks` still: one, however many come. */
  tap(t: number, looks: boolean): boolean {
    const now = this.rested(t);
    this.early = !now && (this.early || looks);
    return now;
  }

  /** Whether the tap kept is to be carried out at `t`: once. */
  tapped(t: number): boolean {
    const now = this.early && this.rested(t);
    if (now) this.early = false;
    return now;
  }

  /** One does something else: the tap kept is no more. */
  untap(): void {
    this.early = false;
  }

  /** At `t` the button leads on from what `shows` has in view; → those now seen. What can't be, for the side its card shows
   * or who holds it, stays unseen, but is `passed`. */
  pass(t: number, shows: (id: string) => boolean): string[] {
    if (!this.rested(t)) return [];
    const here = [...this.unseen].filter(shows), seen = here.filter((id) => t - (this.since.get(id) ?? t) >= PASS_MS);
    this.watched(seen);
    for (const id of here) if (this.unseen.has(id)) this.skipped.add(id);
    return seen;
  }

  /** Whether the button led on from `id` unseen: it leads back to it only once it can be seen. */
  passed(id: Mark): boolean {
    return this.skipped.has(id);
  }

  /** When to look again, by the cards in view and the tap kept; null for neither. */
  due(): number | null {
    const at = [...this.since.values()].map((t) => t + SEEN_MS);
    if (this.early && this.still !== null) at.push(this.still + PASS_MS);
    return at.length ? Math.min(...at) : null;
  }

  /** The board moves: what was in view may not be; or of `which` alone the time in view counts no more. */
  moved(which?: (id: Mark) => boolean): void {
    if (!which) this.still = null;
    for (const id of this.since.keys()) if (!which || which(id)) this.since.delete(id);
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

  /** `ids` were in view for long enough. */
  private watched(ids: string[]): void {
    for (const id of ids) {
      this.see(id);
      // what came while one was here has been watched come, and a back has been turned to
      if (this.waited.has(id) && !ofBack(id)) this.kept.add(id);
    }
  }

  private see(id: string): void {
    this.unseen.delete(id);
    this.since.delete(id);
  }
}
