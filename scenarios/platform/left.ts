// What the cases of a board opened again share, left.test.ts's and on-cards.test.ts's: the site, its list and its sample
// board, and what a person sees of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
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
export async function start(page: Page, pan: string) {
  await page.goto("about:blank");
  await page.goto(new URL(`/?pan=${pan}`, site(page)).href);
  await loaded(page);
  assert.equal((await seen(page)).screen, "boards", "a first launch shows the list");
  await pick(page, "Sample");
  return rested(page);
}
export let origin = "";
export const site = (page: Page) => (page.url().startsWith("http") ? (origin = new URL("/", page.url()).href) : origin);
const at = (run: (page: Page, pan: string) => Promise<void>) => (engine: (typeof ENGINES)[number], pan: string) =>
  open(engine, "?demo", async (page) => {
    site(page);
    await run(page, pan);
  });
export const each = (name: string, run: (page: Page, pan: string) => Promise<void>) => {
  for (const engine of ENGINES) for (const pan of ["camera", "native"]) test(`${name}, panning by ${pan}, in ${engine}`, () => at(run)(engine, pan));
};
