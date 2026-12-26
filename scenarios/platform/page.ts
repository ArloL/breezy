// The app's demo board in headless Chromium, Firefox and WebKit (in fewer on a pull request: browsers.ts), for the rows of docs/platform-expectations.md that a
// browser's own keys, mouse and clipboard answer. They are Playwright's, as the browser takes them: no operating
// system's keyboard, input method, picker or menu is in them.
import { after, before } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, firefox, webkit, type Browser, type BrowserContextOptions, type LaunchOptions, type Page } from "playwright-core";
import { buildSite, serveStatic } from "../browser.ts";
import { chordOf } from "../chord.ts";
import { endsWithin } from "../exit.ts";
import { inTime, recorded } from "./held.ts";
import { browsersOf, type Engine } from "./browsers.ts";
import { DOUBLE_MS as TAP_MS } from "../../web/gestures.ts";
import { DOUBLE_MS } from "../../web/mouse.ts";
import { onMac } from "../../web/keys.ts";
import type { EditorState } from "../../web/record.ts";

const types = { chromium, firefox, webkit };
export type { Engine };
/** The browsers this test file plays in. */
export const ENGINES = browsersOf(process.argv[1]!);

/** A computer's window with no room for the drawer: its list is a page of its own, as a phone's. */
export const NARROW: BrowserContextOptions = { viewport: { width: 700, height: 800 } };

/** The sample board's first card, which ?demo=edit has open, its caret at the end. */
export const CARD = "c-offsite";
export const TEXT = "Plan the offsite\nVenue, dates, budget";

/** The editor the page has open, as web/record.ts reads it. */
export const editor = (page: Page): Promise<EditorState> =>
  page.evaluate(async () => ((await import("/record.js" as string)) as typeof import("../../web/record.ts")).editorState());

/** Whether this machine is a Mac, whose keys the cases are written in. */
export const MACOS = process.platform === "darwin";

/** `keys`, written as a Mac's (⌘ Meta, ⌥ Alt), as this machine's browser edits and as its page takes a command
 * (`chord`): on Linux Ctrl, Home and End, and ⌘ only where the page says it is on a Mac, as Playwright's WebKit does. */
export const keysHere = async (page: Page, keys: string) => {
  const { ua, board } = await page.evaluate(() => ({ ua: navigator.userAgent, board: !document.activeElement?.closest("input, textarea, [contenteditable=plaintext-only]") }));
  return chordOf(keys, { macOS: MACOS, pageMac: onMac(ua), board });
};

/** Presses each of `keys`, written as a Mac's, as `keysHere` has them. */
export async function press(page: Page, ...keys: string[]) {
  for (const key of keys) await page.keyboard.press(await keysHere(page, key));
}

/** For a case only macOS can play, for `why`: skipped elsewhere, saying so, and with `node --test --test-only` the only
 * kind that runs, as main's desktop job runs them on its Mac. */
export const needsMac = (why: string, needs = true) => needs ? { only: process.execArgv.includes("--test-only"), skip: !MACOS && `needs macOS: ${why}` } : {};

export const selected = (page: Page) => page.evaluate(() => getSelection()!.toString());

/** The text of card `id`'s front as the board has it, once its edit has ended, which draws it afresh. */
export async function ends(page: Page, id = CARD): Promise<string> {
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".card.editing"));
  return page.evaluate((id) => document.querySelector(`[data-id="${id}"] .front`)!.textContent!, id);
}

/** The middle of `text` as drawn in card `id`'s front. */
export const middleOf = (page: Page, text: string, id = CARD) => page.evaluate(([text, id]) => {
  const walk = document.createTreeWalker(document.querySelector(`[data-id="${id}"] .front`)!, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const at = n.data.indexOf(text!);
    if (at < 0) continue;
    const r = document.createRange();
    r.setStart(n, at);
    r.setEnd(n, at + text!.length);
    const b = r.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  throw new Error(`no ${text} in ${id}`);
}, [text, id]);

/** Once the camera has stood still for 100 ms and through two frames drawn since it was asked, or since it last moved:
 * a camera yet to move stands still as well, and CI's Chromium drew no frame while 25 lines were typed, the caret then
 * read 527 pt under the screen (run 51385946884). Opening an edit at the sample's 75 % zooms to 100 %, at once here, as
 * the pages ask for less motion, which took the spring's second off each test. */
let asked = 0;
const stands = (page: Page, timeout?: number) => page.waitForFunction((ask) => {
  const w = window as unknown as { shows?: () => string; cam?: string; since?: number; ask?: number; count?: number; frames?: number };
  // left on the window for the message of a `still` that gives up
  const shows = w.shows = () => document.querySelector<HTMLElement>(".world")!.style.transform;
  const now = shows();
  if (now !== w.cam || ask !== w.ask) {
    if (now !== w.cam) [w.cam, w.since] = [now, performance.now()];
    const count = w.count = (w.count ?? 0) + 1, frame = () => void (w.count === count && ++w.frames! < 2 && requestAnimationFrame(frame));
    [w.ask, w.frames] = [ask, 0];
    requestAnimationFrame(frame);
  }
  return w.frames! >= 2 && performance.now() - w.since! >= 100;
}, ++asked, { timeout });

export async function still(page: Page, timeout?: number) {
  try {
    await stands(page, timeout);
  } catch (e) {
    // a second of what the page does now: frames drawn, the cameras they showed, timers run
    const seen = page.evaluate(() => new Promise<string>((done) => {
      let frames = 0, ticks = 0;
      const cameras = new Set<string>(), t0 = performance.now(), tick = setInterval(() => ticks++, 50);
      const shows = (window as unknown as { shows: () => string }).shows;
      const frame = () => { frames++; cameras.add(document.querySelector(".world") ? shows() : "no .world"); requestAnimationFrame(frame); };
      requestAnimationFrame(frame);
      setTimeout(() => { clearInterval(tick); done(`${frames} frames and ${ticks} of 20 timers in ${Math.round(performance.now() - t0)} ms, ${document.visibilityState}, cameras: ${[...cameras].join(" | ")}`); }, 1000);
    })).catch((e: Error) => e.message);
    const late = new Promise<string>((r) => setTimeout(r, 5000, "no answer in 5 s").unref());
    // a new error, as the old one's stack holds its message as it was
    throw new Error(`${(e as Error).message}\nthe camera did not stand: ${await Promise.race([seen, late])}`);
  }
}

/** Double-clicks at `at`. Presses the page gets more than the app's DOUBLE_MS apart, as a loaded runner's first in Firefox
 * may come, are two clicks, and are made again; `press` makes them. */
export async function doubleClick(page: Page, at: { x: number; y: number }, press = (_again: number) => page.mouse.dblclick(at.x, at.y)) {
  const gaps: number[] = [];
  for (let again = 0; again < 3; again++) {
    await page.evaluate(() => {
      const seen: number[] = (window as unknown as { presses: number[] }).presses = [];
      const down = (e: PointerEvent) => seen.push(e.timeStamp) === 2 && removeEventListener("pointerdown", down, { capture: true });
      addEventListener("pointerdown", down, { capture: true });
    });
    await press(again);
    const [first, second] = await page.evaluate(() => (window as unknown as { presses: number[] }).presses);
    if (first === undefined || second === undefined) throw new Error("the page did not see both presses of a double-click");
    gaps.push(Math.round(second - first));
    if (second - first <= DOUBLE_MS) return;
    // so that its first press is none of the last try's
    await page.waitForTimeout(DOUBLE_MS + 100);
  }
  throw new Error(`no double-click: its presses came ${gaps.join(", ")} ms apart`);
}

/** Three taps, which `tap` makes. Those that come further apart than the app's TAP_MS, as a loaded runner's may, are
 * no quick ones, and are made again. */
export async function quickTaps(page: Page, tap: () => Promise<void>) {
  const tries: string[] = [];
  for (let again = 0; again < 3; again++) {
    await page.evaluate(() => {
      const w = window as unknown as { presses: number[]; pressed?: (e: PointerEvent) => void };
      const seen: number[] = w.presses = [];
      if (w.pressed) removeEventListener("pointerdown", w.pressed, { capture: true });
      addEventListener("pointerdown", w.pressed = (e) => void seen.push(e.timeStamp), { capture: true });
    });
    await tap();
    const at = await page.evaluate(() => (window as unknown as { presses: number[] }).presses);
    if (at.length !== 3) throw new Error(`the page saw ${at.length} of three taps`);
    const gaps = at.slice(1).map((t, i) => Math.round(t - at[i]!));
    if (gaps.every((g) => g <= TAP_MS)) return;
    tries.push(gaps.join(" and "));
    // the board as before them, and past a double tap's time
    await page.keyboard.press("Escape");
    await page.waitForTimeout(DOUBLE_MS + 100);
  }
  throw new Error(`no quick taps: they came ${tries.join(", then ")} ms apart`);
}

/** Three lines of the card being edited, of which the second alone begins left to right, each ending in an exclamation
 * mark: that is drawn left of the letter before it, or right, and the line set from that side. */
export async function linesGoTheirWay(page: Page) {
  const lines = await page.evaluate(() => {
    const box = document.querySelector(".card.editing .front")!.getBoundingClientRect(), out: { letter: number; mark: number; left: number; right: number }[] = [];
    const walk = document.createTreeWalker(document.querySelector(".card.editing .front")!, NodeFilter.SHOW_TEXT), drawn: { c: string; r: DOMRect }[] = [];
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) for (let i = 0; i < n.length; i++) {
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 1);
      drawn.push({ c: n.data[i]!, r: r.getBoundingClientRect() });
    }
    for (const line of [0, 1, 2]) {
      const from = line ? drawn.findIndex((d, i) => drawn.slice(0, i).filter((e) => e.c === "\n").length === line) : 0, to = drawn.findIndex((d, i) => i > from && d.c === "!");
      const r = drawn.slice(from, to + 1).map((d) => d.r);
      out.push({ letter: r.at(-2)!.x, mark: r.at(-1)!.x, left: Math.min(...r.map((b) => b.left)) - box.left, right: box.right - Math.max(...r.map((b) => b.right)) });
    }
    return out;
  });
  const [rtl, ltr, mixed] = lines as [typeof lines[0], typeof lines[0], typeof lines[0]];
  for (const line of [rtl, mixed]) assert.ok(line!.mark < line!.letter && Math.abs(line!.right - 16) < 2, `${JSON.stringify(line)} is not set from the right`);
  assert.ok(ltr!.mark > ltr!.letter && Math.abs(ltr!.left - 16) < 2, `${JSON.stringify(ltr)} is not set from the left`);
}

/** How dark each of the first two lines of the card being edited is drawn, in one colour. */
export async function ink(page: Page): Promise<number[]> {
  await page.addStyleTag({ content: ".front, .headline { color: #000 !important; caret-color: transparent !important; }" });
  const box = (await page.locator(".card.editing .front").boundingBox())!;
  const png = await page.screenshot({ clip: { x: box.x, y: box.y + 12, width: box.width - 34, height: 48 } });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), to = canvas.getContext("2d")!;
    to.drawImage(image, 0, 0);
    const of = (y: number) => {
      const px = to.getImageData(0, y, image.width, image.height / 2).data, paper = px[0]! + px[1]! + px[2]!;
      let dark = 0;
      for (let i = 0; i < px.length; i += 4) dark += Math.max(0, paper - px[i]! - px[i + 1]! - px[i + 2]!);
      return dark;
    };
    return [of(0), of(image.height / 2)];
  }, png.toString("base64"));
}

/** Goes to `url`, and where that fails says what had loaded. 30 s, not the 10 of all else: on CI's Linux, Firefox was
 * late, not stuck. The page came after 10.8 s twice, and three times its readyState read complete just after 10 s had
 * passed (run 51455790149). Why it is late is not known. */
async function loads(page: Page, url: string) {
  const t0 = Date.now(), seen: string[] = [], note = (what: string) => seen.push(`${Date.now() - t0} ms ${what}`);
  const path = (u: string) => new URL(u).pathname;
  page.on("request", (r) => note(`asked ${path(r.url())}`));
  page.on("requestfinished", (r) => note(`got ${path(r.url())}`));
  page.on("requestfailed", (r) => note(`failed ${path(r.url())}: ${r.failure()?.errorText}`));
  page.once("domcontentloaded", () => note("DOMContentLoaded"));
  try {
    await page.goto(url, { timeout: 30_000 });
  } catch (e) {
    // a page that answers nothing keeps evaluate waiting without end
    const state = await Promise.race([page.evaluate(() => document.readyState).catch((e: Error) => e.message), new Promise<string>((r) => setTimeout(r, 5000, "no answer in 5 s").unref())]);
    // a new error, as the old one's stack holds its message as it was
    throw new Error(`${(e as Error).message}\nthe page: ${state}\n${seen.join("\n")}`);
  }
  page.removeAllListeners("request").removeAllListeners("requestfinished").removeAllListeners("requestfailed");
}

/** One build of the app and one browser of each kind for a test file; the function opens a page of one on `query`, runs
 * `body` with it, and fails on any error the page threw. */
export function demo(launch: LaunchOptions = {}) {
  endsWithin();
  const browsers = new Map<Engine, Browser>(), dir = mkdtempSync(join(tmpdir(), "breezy-page-"));
  let site: ReturnType<typeof serveStatic>;
  before(async () => {
    buildSite(dir);
    site = serveStatic(dir, 0);
  });
  after(async () => {
    for (const b of browsers.values()) await b.close();
    site.close();
    site.closeAllConnections();
    rmSync(dir, { recursive: true, force: true });
  });
  // launched by its first test, so that one test alone starts one browser
  const browser = async (engine: Engine) => {
    if (!browsers.has(engine)) browsers.set(engine, await types[engine].launch(launch));
    return browsers.get(engine)!;
  };
  return async (engine: Engine, query: string, body: (page: Page) => Promise<void>, options: BrowserContextOptions = {}) => inTime(async () => {
    const context = await (await browser(engine)).newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: "block", reducedMotion: "reduce", ...options });
    try {
      const page = await context.newPage(), thrown: string[] = [];
      page.setDefaultTimeout(10_000);
      page.on("pageerror", (e) => thrown.push(e.message));
      if (process.env.BREEZY_PLANT) await page.addInitScript((p) => void (globalThis.__breezyPlant = p), process.env.BREEZY_PLANT);
      await recorded(page, async () => {
        await loads(page, `http://localhost:${(site.address() as AddressInfo).port}/${query}`);
        await page.waitForFunction((edit) => edit ? (document.activeElement as HTMLElement | null)?.isContentEditable : document.querySelector(".card"), query.includes("demo=edit"));
        // 30 s in WebKit alone, whose first page with no caches yet drew no frame for seconds (docs/escapes.md)
        await still(page, engine === "webkit" ? 30_000 : undefined);
        await body(page);
        if (thrown.length) throw new Error(`the page threw ${thrown.join("; ")}`);
      });
    } finally {
      await context.close();
    }
  });
}
