// What the cases of two tabs share, owner.test.ts's and closed.test.ts's: the site, its two tabs on the sample board, and
// what a person sees and does in them.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo } from "./page.ts";

export const open = demo();

/** The text of each card that says `written`, sorted. */
const cards = (page: Page) => page.evaluate(() => [...document.querySelectorAll(".cards > .card .front")].map((c) => c.textContent!).filter((t) => t.includes("written")).sort());
/** Once `page` has drawn them, or 2 s at most. */
export async function shows(page: Page, written: string[], when = "") {
  for (let tries = 0; tries < 40 && String(await cards(page)) !== String(written); tries++) await page.waitForTimeout(50);
  assert.equal(String(await cards(page)), String(written), when);
}

/** The person goes to `page`'s window: headless pages are all in front and in focus, and none hears of it. */
export const goTo = (page: Page) => page.evaluate(() => void dispatchEvent(new Event("focus")));
export const boardIn = (page: Page) => page.waitForFunction(() => document.body.dataset.screen === "board" && document.getElementById("sheet")!.hidden && document.querySelector(".card"));
export const newCard = async (page: Page, text: string) => {
  // the + is there once no card is selected
  await page.keyboard.press("Escape");
  await page.click('[data-act="add"]');
  await page.click('[data-act="new-card"]');
  await page.waitForSelector(".card.editing");
  await page.keyboard.type(text);
};
export const writeCard = async (page: Page, text: string) => {
  await newCard(page, text);
  await page.keyboard.press("Escape");
};
/** Whether `page` has the boards: its flight says so last. */
export const has = (page: Page) => page.evaluate(() => (window as unknown as { breezyFlight: { recording(): { entries: [number, string, string][] } } }).breezyFlight.recording().entries.map((e) => e[2]).filter((w) => /^boards (given|lost|back|not taken)$/.test(w)).at(-1) ?? "none");
export const owns = async (page: Page) => {
  for (let tries = 0; tries < 60 && await has(page) !== "boards back"; tries++) await page.waitForTimeout(50);
  assert.equal(await has(page), "boards back");
};

/** Two tabs on the sample board, the second opened last, and so with the boards; what either threw. */
export async function two(a: Page) {
  const site = new URL("/", a.url()).href, b = await a.context().newPage(), thrown: string[] = [];
  for (const page of [a, b]) {
    page.on("pageerror", (e) => thrown.push(e.message));
    page.setDefaultTimeout(10_000);
  }
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  await a.waitForSelector(".cards .card");
  await b.goto(site);
  await boardIn(b);
  for (let tries = 0; tries < 60 && await has(a) !== "boards given"; tries++) await a.waitForTimeout(50);
  assert.equal(await has(a), "boards given");
  for (const page of [a, b]) await page.evaluate(() => void ((window as unknown as { loaded: string }).loaded = "once"));
  return { b, thrown, site };
}
