// Which board this device had open and where it left each: kept in this browser, never synced.
import { clampZoom, seenFrom } from "./camera.ts";
import type { StateStorage } from "./sync/spaces.ts";
import type { Area } from "./view.ts";
import type { Cam, Rect } from "./types.ts";

/** The world point in the middle of the window, and the zoom. */
export interface Place { x: number; y: number; zoom: number }
export interface Size { w: number; h: number }

export const placeOf = (c: Cam, s: Size): Place => ({ x: (s.w / 2 - c.x) / c.zoom, y: (s.h / 2 - c.y) / c.zoom, zoom: c.zoom });

/** The camera a board left at `p` opens with in a window of size `s`; null when none of `items` would be in sight in `area`. */
export function reopenAt(p: Place, s: Size, items: Rect[], area: Area): Cam | null {
  const zoom = clampZoom(p.zoom), cam = { x: s.w / 2 - p.x * zoom, y: s.h / 2 - p.y * zoom, zoom };
  return inSight(items, cam, area) ? cam : null;
}

export function inSight(items: Rect[], cam: Cam, area: Area): boolean {
  const v = seenFrom(cam, area);
  return items.some((r) => r.x < v.x + v.w && v.x < r.x + r.w && r.y < v.y + v.h && v.y < r.y + r.h);
}

/** What was open and where, beside the boards in IndexedDB: localStorage lost what was written half a second before
 * Chromium or Firefox was killed. The tab's own board is in its sessionStorage too, for two tabs on different boards. */
export class Left {
  private saved: { [key: string]: unknown };
  private save: StateStorage["save"];
  private tab: { tab: string; open: string | null } | null = null;

  /** `saved` as `loadAll` gave it. */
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

  place(id: string) {
    return this.saved[`place:${id}`] as Place | undefined;
  }

  keepPlace(id: string, p: Place) {
    this.keep(`place:${id}`, p);
  }

  private keep(key: string, value: unknown) {
    this.saved[key] = value;
    this.save(key, value).catch(() => {});
  }
}
