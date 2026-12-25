// Which board this device had open and where it left each: kept in this browser, never synced.
import { clampZoom, extent, MIN_ZOOM, seenFrom } from "./camera.ts";
import { inLane } from "./rules.ts";
import type { StateStorage } from "./sync/spaces.ts";
import type { Area } from "./view.ts";
import type { Cam, Rect } from "./types.ts";

export interface Size { w: number; h: number }
/** The world point in the middle of the window, the zoom, and the window's size; places kept before have none. */
export interface Place { x: number; y: number; zoom: number; size?: Size }

/** How much a window's height can differ by bars alone: the status bar, a browser's toolbars. */
const BARS = 100;

export const placeOf = (c: Cam, s: Size): Place => ({ x: (s.w / 2 - c.x) / c.zoom, y: (s.h / 2 - c.y) / c.zoom, zoom: c.zoom, size: { ...s } });

/** The camera a board left at `p` opens with in a window of size `s`: its middle in the window's, but its top where it was
 * where the window differs by no more than bars do, as an iPhone's does from one start to the next; null when none of `items` would be in sight in `area`. */
export function reopenAt(p: Place, s: Size, items: Rect[], area: Area): Cam | null {
  const zoom = clampZoom(p.zoom), h = p.size?.w === s.w && Math.abs(p.size.h - s.h) <= BARS ? p.size.h : s.h;
  const cam = { x: s.w / 2 - p.x * zoom, y: h / 2 - p.y * zoom, zoom };
  return inSight(items, cam, area) ? cam : null;
}

export function inSight(items: Rect[], cam: Cam, area: Area): boolean {
  const v = seenFrom(cam, area);
  return items.some((r) => r.x < v.x + v.w && v.x < r.x + r.w && r.y < v.y + v.h && v.y < r.y + r.h);
}

/** A phone, either way up, by the shorter side its board shows through; below READABLE its cards are too small to read. */
const PHONE = 450, READABLE = 0.5;

/** The zoom a board first opens at where it does not show whole, `text` the phone's text size as a factor. */
const CORNER = 0.75;

/** The camera at which `r` begins 16 pt inside `area`, at 75 % times `text`. */
export const cornerOn = (r: { x: number; y: number }, area: Area, text = 1): Cam => {
  const zoom = CORNER * text;
  return { x: area.left + 16 - r.x * zoom, y: area.top + 16 - r.y * zoom, zoom };
};

/** The zoom an edit of a card `w` wide begins at on a touch screen, at least: 100 % times `text`, as far as the card, with
 * 16 pt beside it, shows across `area`, 100 % at least. */
export const editZoom = (w: number, area: Area, text: number) => Math.max(1, Math.min(text, (area.right - area.left - 32) / w));

/** The camera a board opens with that was not left anywhere: all of it at no more than 100 %, 48 pt around it, as the Mac
 * app's `fit`. Where a phone could not read that, or 25 % does not show it all, the first card from the top left, with the
 * lane it is in. With larger text, all of it only where that shows it at 75 % times `text` or more. Null when the board is
 * empty. */
export function fitted(cards: Rect[], lanes: Rect[], area: Area, text = 1): Cam | null {
  const items = cards.length ? cards : lanes;
  if (!items.length) return null;
  const all = extent([...cards, ...lanes]), w = area.right - area.left, h = area.bottom - area.top;
  const fit = Math.min(1, w / (all.w + 96), h / (all.h + 96)), zoom = Math.max(MIN_ZOOM, fit);
  const cam = { x: area.left + w / 2 - (all.x + all.w / 2) * zoom, y: area.top + h / 2 - (all.y + all.h / 2) * zoom, zoom };
  const large = text === 1 || fit >= CORNER * text;
  if (large && (Math.min(w, h) < PHONE ? fit >= READABLE : all.w * zoom <= w && all.h * zoom <= h)) return cam;
  const first = items.reduce((a, b) => (b.x + b.y < a.x + a.y ? b : a)), lane = lanes.find((l) => inLane(l, first));
  const whole = lane && cornerOn(lane, area, text);
  return whole && inSight([first], whole, area) ? whole : cornerOn(first, area, text);
}

/** What was open and where, beside the boards in IndexedDB: localStorage lost what was written half a second before
 * Chromium or Firefox was killed. The tab's own board is in its sessionStorage too, for two tabs on different boards. */
export class Left {
  private saved: { [key: string]: unknown };
  private save: StateStorage["save"];
  /** What this tab kept itself, by key. */
  private own = new Set<string>();
  private tab: { tab: string; open: string | null } | null = null;

  /** `saved` as `loadAll` gave it; `save` may keep nothing, while another tab has the boards. */
  constructor(saved: { [key: string]: unknown }, save: StateStorage["save"]) {
    this.saved = saved;
    this.save = save;
    try {
      this.tab = JSON.parse(sessionStorage.getItem("breezy.tab")!);
    } catch {}
  }

  /** The board open last, null for the list. The device's, if this tab wrote it: a browser killed and its tab restored
   * brings back an older sessionStorage. */
  get open(): string | null {
    const last = this.saved.open as typeof this.tab | undefined;
    return (this.tab && this.tab.tab !== last?.tab ? this.tab : last)?.open ?? null;
  }

  set open(open: string | null) {
    this.tab = { tab: this.tab?.tab ?? crypto.randomUUID(), open };
    this.keep("open", this.tab);
    try {
      sessionStorage.setItem("breezy.tab", JSON.stringify(this.tab));
    } catch {}
  }

  /** Goes on with `saved`, what other tabs kept, but for what this one did. */
  join(saved: { [key: string]: unknown }) {
    this.saved = { ...saved, ...Object.fromEntries(Object.entries(this.saved).filter(([key]) => this.own.has(key))) };
    for (const key of this.own) if (key !== "open") this.save(key, this.saved[key]).catch(() => {});
  }

  /** Whether the drawer is open, where there is one: until it was first closed, too. */
  get drawer(): boolean {
    return this.saved.drawer !== false;
  }

  set drawer(open: boolean) {
    if (open !== this.drawer) this.keep("drawer", open);
  }

  place(id: string) {
    return this.saved[`place:${id}`] as Place | undefined;
  }

  keepPlace(id: string, p: Place) {
    this.keep(`place:${id}`, p);
  }

  private keep(key: string, value: unknown) {
    this.own.add(key);
    this.saved[key] = value;
    this.save(key, value).catch(() => {});
  }
}
