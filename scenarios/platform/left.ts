// What the cases of a board opened again share, left.test.ts's, on-cards.test.ts's and first-sync.test.ts's: the site, its list and its sample
// board, and what a person sees of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BrowserContextOptions, Page } from "playwright-core";
import { demo, ENGINES } from "./page.ts";

export const open = demo();
export const CARD = "Plan the offsite";

/** What a person sees: the board or the list, and on the board where the sample's first card lies, and how large. */
export const seen = (page: Page) => page.evaluate((text) => {
  const screen = document.body.dataset.screen!, card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text));
  if (screen !== "board" || !card) return { screen };
  const r = card.getBoundingClientRect();
  return { screen, x: r.x, y: r.y, w: r.width };
}, CARD);
export type Seen = { screen: string; x?: number; y?: number; w?: number };

/** `seen` once two looks 150 ms apart agree. */
export async function rested(page: Page): Promise<Seen> {
  for (let was = ""; ; await page.waitForTimeout(150)) {
    const now = await seen(page);
    if (JSON.stringify(now) === was) return now;
    was = JSON.stringify(now);
  }
}

export function alike(now: Seen, was: Seen, what: string, by = { x: 0, y: 0 }) {
  const near = (a?: number, b?: number, d = 0) => Math.abs(a! - b! - d) < 1.5;
  assert.ok(now.screen === was.screen && near(now.x, was.x, by.x) && near(now.y, was.y, by.y) && near(now.w, was.w), `${what}: ${JSON.stringify(now)}, left as ${JSON.stringify(was)}`);
}

/** Once the boards are read, the list drawn first, whichever is shown, and a frame has come: a board's cards are drawn in
 * its first, which WebKit on CI may be long in giving. */
export const loaded = (page: Page) => page.waitForFunction(() => document.querySelector(".boards-list .new") && new Promise((r) => requestAnimationFrame(() => r(true))));
export const toList = (page: Page) => page.click('[data-act="boards"]');
export const pick = async (page: Page, title: string) => {
  await page.locator(".boards-list .open", { hasText: title }).click();
  await page.waitForFunction(() => document.body.dataset.screen === "board" && new Promise((r) => requestAnimationFrame(() => r(true))));
};
export const reload = async (page: Page) => {
  await page.reload();
  await loaded(page);
};

/** The app opened again, by a new tab, once what it keeps under a key was changed; `change` gives both by the open board's id. */
export async function kept(page: Page, change: (id: string) => [string, unknown]) {
  const again = page.url();
  // a page of the site that the app does not run in
  await page.goto(new URL("/place.js", origin).href);
  const db = (f: string) => page.evaluate(`new Promise((done, no) => {
    const r = indexedDB.open("breezy");
    r.onerror = () => no(r.error);
    r.onsuccess = () => { const s = r.result.transaction("state", "readwrite").objectStore("state"), q = ${f}; q.onsuccess = () => { r.result.close(); done(q.result); }; };
  })`);
  const [key, value] = change((await db(`s.get("open")`) as { open: string }).open);
  await db(`s.put(${JSON.stringify(value)}, ${JSON.stringify(key)})`);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(again);
  await loaded(page);
}

/** Moves the board by a wheel, zooms out by a ⌃-wheel, and returns what then shows. */
export async function move(page: Page, x: number, y: number) {
  const from = await rested(page);
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(x, y);
  await page.waitForFunction(([text, x]) => {
    const card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text as string))!;
    return Math.abs(card.getBoundingClientRect().x - (x as number)) > 20;
  }, [CARD, from.x!]);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 20);
  await page.keyboard.up("Control");
  await page.waitForFunction(([text, w]) => {
    const card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text as string))!;
    return card.getBoundingClientRect().width < (w as number) - 1;
  }, [CARD, from.w!]);
  return rested(page);
}

/** The site itself, its sample board opened for the first time. */
export async function start(page: Page) {
  await page.goto("about:blank");
  await page.goto(new URL("/", site(page)).href);
  await loaded(page);
  assert.equal((await seen(page)).screen, "boards", "a first launch opens no board");
  await pick(page, "Sample");
  return rested(page);
}
export let origin = "";
export const site = (page: Page) => (page.url().startsWith("http") ? (origin = new URL("/", page.url()).href) : origin);
export const each = (name: string, run: (page: Page) => Promise<void>, options?: BrowserContextOptions) => {
  for (const engine of ENGINES) test(`${name}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    site(page);
    await run(page);
  }, options));
};

export type Item = [x: number, y: number];
/** The site opened on the list, its device holding one board, "Kept", with a card at each of `cards`, left at `place`; of
 * a space whose server does not answer when `shared`. */
export async function keeping(page: Page, cards: Item[], place?: { x: number; y: number; zoom: number }, shared = false) {
  await page.goto(new URL("/place.js", origin).href);
  await page.evaluate(() => new Promise<void>((done, no) => {
    sessionStorage.clear();
    const r = indexedDB.deleteDatabase("breezy");
    r.onsuccess = () => done();
    r.onerror = () => no(r.error);
  }));
  await page.evaluate(async ([cards, place, shared]) => {
    const { storage } = (await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts");
    const { Store } = (await import("/sync/store.js" as string)) as typeof import("../../web/sync/store.ts");
    const s = new Store(), id = s.createBoard("Kept", { lanes: [], cards: cards.map(([x, y], i) => ({ id: crypto.randomUUID(), x, y, w: 240, text: `Card ${i}`, color: 1 })) });
    if (shared) s.startSyncing("http://localhost:1/sync.php");
    await storage.save(shared ? `space:${s.state.space}` : "local", s.state);
    if (place) await storage.save(`place:${id}`, place);
  }, [cards, place, shared] as const);
  await page.goto(origin);
  await loaded(page);
}

/** From here on a sync waits for `arrive`, which then brings a card at each of `cards`; `failing`, the first finds no
 * server and the next one waits. */
export const slowSync = (page: Page, cards: Item[], failing = false) => page.evaluate(async ([cards, failing]) => {
  const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
  const { changes } = (await import("/sync/records.js" as string)) as typeof import("../../web/sync/records.ts");
  let fail = failing;
  SyncEngine.prototype.cycle = async function () {
    if (fail) {
      fail = false;
      setTimeout(() => this.sync(), 100);
      return this.update("offline");
    }
    // as if none had been tried: the server of `keeping` refuses every request
    this.status = { ...this.status, state: "local" };
    await new Promise<void>((r) => ((window as unknown as { arrive: () => void }).arrive = r));
    SyncEngine.prototype.cycle = async () => {};
    const { store } = this, change = store.onChange;
    store.onChange = (boards) => change(boards, true);
    store.apply(changes({ cards: [], lanes: [] }, { lanes: [], cards: cards.map(([x, y], i) => ({ id: crypto.randomUUID(), x, y, w: 240, text: `New ${i}`, color: 2 })) }, store.boards()[0]!.id, {}));
    store.onChange = change;
    this.lastCycle = this.clock();
    this.update("synced");
  };
}, [cards, failing] as const);
/** Has the next sync begin, which then waits for `arrive`. */
export const syncing = async (page: Page) => {
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await page.waitForFunction(() => "arrive" in window);
};
export const arrive = async (page: Page) => {
  await page.waitForFunction(() => "arrive" in window);
  await page.evaluate(() => (window as unknown as { arrive: () => void }).arrive());
};

/** How many of the board's cards the window shows, between the bars, of how many, and how wide each is, once that stands still. */
export async function shows(page: Page) {
  const look = () => page.evaluate(() => {
    const top = document.querySelector("#top")!.getBoundingClientRect().bottom, all = [...document.querySelectorAll(".cards > .card")].map((c) => c.getBoundingClientRect());
    return { shown: all.filter((r) => r.right > 0 && r.x < innerWidth && r.bottom > top && r.y < innerHeight).length, of: all.length, wide: Math.round(all[0]?.width ?? 0), x: Math.round(all[0]?.x ?? 0) };
  });
  for (let was = ""; ; await page.waitForTimeout(150)) {
    const now = await look();
    if (JSON.stringify(now) === was) return now;
    was = JSON.stringify(now);
  }
}
/** Where each lane and card is on the screen, from the left, once they stand still for 150 ms. */
export async function lies(page: Page) {
  const look = () => page.evaluate(() => [...document.querySelectorAll(".lanes > .lane, .cards > .card")].map((e) => {
    const r = e.getBoundingClientRect();
    return [r.x, r.y, r.width].map(Math.round) as [number, number, number];
  }).sort((a, b) => a[0] - b[0]));
  for (let was = ""; ; await page.waitForTimeout(150)) {
    const now = await look();
    if (JSON.stringify(now) === was) return now;
    was = JSON.stringify(now);
  }
}
export const FAR: Item[] = [[6000, -4000], [6000, -3856], [6264, -4000]];
