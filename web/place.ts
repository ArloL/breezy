// Which board this tab had open and where it left each: kept in this browser, never synced.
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

/** What a tab had open and where, by which it goes on: `n` counts its changes, and `gone` says that its page went.
 * A phone's is its board alone. */
interface Tab {
  tab: string;
  open: string | null;
  n?: number;
  drawer?: boolean;
  places?: { [board: string]: Place };
  gone?: true;
}

/** How many tabs the store keeps: a browser killed loses only the last seconds of a tab's sessionStorage. */
const TABS = 8;

/** Where a tab about to open finds what it begins with, by the number its address says: no board's id is in that, and as
 * numbers come again, few such addresses stay in the browser's history. */
const NEXT = "breezy.next:";

/** Has this tab begin with what the one that opened it chose, and takes that out of its address. */
export function begin() {
  const n = /^#tab=(\d)$/.exec(location.hash)?.[1];
  if (!n) return;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const tab = localStorage.getItem(NEXT + n);
    localStorage.removeItem(NEXT + n);
    if (tab) sessionStorage.setItem("breezy.tab", tab);
  } catch {}
}

/** What was open and where, beside the boards in IndexedDB: localStorage lost what was written half a second before
 * Chromium or Firefox was killed. Each tab goes on with its own, in its sessionStorage, which is there at once and also
 * while another tab has the boards and nothing else can be saved; a new one begins with the device's last. */
export class Left {
  private saved: { [key: string]: unknown };
  private save: StateStorage["save"];
  /** What wasn't saved, as another tab had the boards, by key. */
  private unsaved = new Map<string, unknown>();
  private tab: Tab;

  /** `saved` as `loadAll` gave it. A `phone` has one place a board, whichever tab left it. */
  constructor(saved: { [key: string]: unknown }, save: StateStorage["save"], phone = false) {
    this.saved = saved;
    this.save = save;
    const last = saved.open as Tab | undefined;
    let own: Tab | null = null;
    try {
      own = JSON.parse(sessionStorage.getItem("breezy.tab")!);
    } catch {}
    // a browser killed and its tab restored brings back an older sessionStorage
    const kept = own && (saved.tabs as { [tab: string]: Tab } | undefined)?.[own.tab];
    // a page that never went is still there: this tab is its copy, by Duplicate Tab, and gets a name of its own
    const tab = own && (phone || own.gone) ? own.tab : crypto.randomUUID();
    if (own && last?.tab === own.tab && (phone || !own.n)) own = last;
    else if (!phone && kept && kept.n! > (own!.n ?? 0)) own = kept;
    this.tab = { tab, open: (own ?? last)?.open ?? null };
    if (phone) return;
    Object.assign(this.tab, { n: own?.n ?? 0, drawer: own?.drawer ?? saved.drawer !== false, places: own?.places ?? {} });
    this.stay();
  }

  /** The board open last, null for the list. */
  get open(): string | null {
    return this.tab.open;
  }

  set open(open: string | null) {
    this.keep("open", { tab: this.tab.tab, open });
    this.change({ open });
  }

  /** Goes on with `saved`, what other tabs kept, as this one has the boards now, and keeps what it couldn't before. */
  join(saved: { [key: string]: unknown }) {
    const { unsaved } = this;
    this.unsaved = new Map();
    this.saved = saved;
    for (const [key, value] of unsaved) if (key !== "tabs") this.keep(key, value);
    if (unsaved.has("tabs")) this.change({});
  }

  /** Whether the drawer is open, where there is one: until it was first closed, too. */
  get drawer(): boolean {
    return this.tab.drawer !== false;
  }

  set drawer(drawer: boolean) {
    if (drawer === this.drawer) return;
    this.keep("drawer", drawer);
    this.change({ drawer });
  }

  /** Where this tab left board `id`, or else the device. */
  place(id: string) {
    return this.tab.places?.[id] ?? (this.saved[`place:${id}`] as Place | undefined);
  }

  keepPlace(id: string, p: Place) {
    this.keep(`place:${id}`, p);
    if (this.tab.places) this.change({ places: { ...this.tab.places, [id]: p } });
  }

  /** The address of a new tab that begins on board `id`, at `place` or else where the device left it, by `begin`. */
  another(id: string, place?: Place): string {
    const tab: Tab = { tab: crypto.randomUUID(), open: id, n: 0, drawer: this.drawer, places: place && { [id]: place } };
    let n = 1;
    try {
      // those still there are of tabs yet to begin, or never opened
      while (n < 9 && localStorage.getItem(NEXT + n)) n++;
      localStorage.setItem(NEXT + n, JSON.stringify(tab));
    } catch {}
    return `${location.pathname}${location.search}#tab=${n}`;
  }

  /** The page goes: whoever finds this in its sessionStorage is this tab, loaded again. */
  leave() {
    if (this.tab.places) this.stay({ ...this.tab, gone: true });
  }

  /** The page is there, again if it had gone into the browser's back-forward cache. */
  stay(tab = this.tab) {
    try {
      sessionStorage.setItem("breezy.tab", JSON.stringify(tab));
    } catch {}
  }

  private change(to: Partial<Tab>) {
    const { tab, n } = this.tab;
    this.tab = { ...this.tab, ...to };
    if (this.tab.places) {
      this.tab.n = n! + 1;
      const { [tab]: _, ...others } = (this.saved.tabs ?? {}) as { [tab: string]: Tab };
      this.keep("tabs", Object.fromEntries([...Object.entries(others).slice(1 - TABS), [tab, this.tab]]));
    }
    this.stay();
  }

  private keep(key: string, value: unknown) {
    this.saved[key] = value;
    this.unsaved.set(key, value);
    this.save(key, value).then(() => this.unsaved.get(key) === value && this.unsaved.delete(key), () => {});
  }
}
