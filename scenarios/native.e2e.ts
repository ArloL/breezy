// Native panning, ?pan=native, in headless Chromium, Firefox and WebKit on the web app as it ships, with the demo board: the
// browser scrolls the board; Breezy's zoom, find and layout sit on top. Run with
//   node --test scenarios/native.e2e.ts
// A failing case leaves the page's flight recording in build/scenarios/native-<browser>-<case>/.
import { before, beforeEach, describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright-core";
import { buildSite, readFlight, serveStatic } from "./browser.ts";
import { exitsAfter } from "./exit.ts";
import { browsersOf } from "./platform/browsers.ts";
import { RECORDS } from "./record.ts";
import type { Cam } from "../web/types.ts";

// apart from browsers.e2e.ts's, which another run may hold
const PORT = 58575;
const MS = 60_000;
const WINDOW = { width: 1200, height: 800 };

const site = new URL("../build/web-native", import.meta.url).pathname;
buildSite(site);
const web = serveStatic(site, PORT);
const browsers: Browser[] = [];
const closeAll = async () => {
  await Promise.all(browsers.map((b) => b.close()));
  web.close();
};

declare global {
  var nativeCamera: () => Cam;
  var nativeFind: (q: string) => void;
  var nativeFound: () => number;
  var atWheel: { cam: Cam; found: number } | undefined;
  var afterWheel: Cam;
  var nativeFingers: (type: "touchstart" | "touchmove" | "touchend", at: [number, number][], lifted?: [number, number][]) => void;
  var nativeShown: (mid: { x: number; y: number }) => { zoom: number; x: number; y: number };
  var nativeFrames: (n: number) => Promise<void>;
  var nativeSpreadOut: () => void;
  var nativeLaidOut: () => string;
  var fingersOn: Element | undefined;
  var peakZoom: number;
}

/** The camera as drawn: where the world's origin is on screen, through the scroll position. Runs in the page. */
function camera(): Cam {
  const content = document.querySelector<HTMLElement>(".native-content")!.getBoundingClientRect();
  const m = document.querySelector<HTMLElement>(".world")!.style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/)!;
  return { x: content.left + Number(m[1]), y: content.top + Number(m[2]), zoom: Number(m[3]) };
}

/** Finds `q` as typing it into the open find bar would. Runs in the page. */
function find(q: string) {
  const field = document.querySelector<HTMLInputElement>("#find input")!;
  field.value = q;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Where the match find shows is centred across the window, NaN before it shows. Runs in the page. */
function found() {
  const r = document.querySelector(".cards > .found")?.getBoundingClientRect();
  return r ? r.left + r.width / 2 : NaN;
}

/** A touch event made in the page, as a desktop browser has no touch screen: the fingers down `at`, by number, and on a
 * touchend those `lifted`, numbered after them. Desktop WebKit makes no `Touch`: there, what the app reads of one. Runs
 * in the page. */
function fingers(type: "touchstart" | "touchmove" | "touchend", at: [number, number][], lifted: [number, number][] = []) {
  const target = (globalThis.fingersOn ??= document.elementFromPoint(at[0]![0], at[0]![1])!);
  const inits = [...at, ...lifted].map(([x, y], i) => ({ identifier: i, target, clientX: x, clientY: y }));
  const how = { bubbles: true, cancelable: true }, changed = type === "touchend" ? at.length : 0;
  let e: Event;
  try {
    const ts = inits.map((t) => new Touch(t));
    e = new TouchEvent(type, { ...how, touches: ts.slice(0, at.length), changedTouches: ts.slice(changed) });
  } catch {
    e = Object.assign(new Event(type, how), { touches: inits.slice(0, at.length), changedTouches: inits.slice(changed) });
  }
  target.dispatchEvent(e);
  if (!at.length) globalThis.fingersOn = undefined;
}

/** The zoom as drawn, a pinch's scale included, and how far in board points the first card's corner is from screen point
 * `mid`: the same while the world point under `mid` stays there. Runs in the page. */
function shown(mid: { x: number; y: number }) {
  const el = document.querySelector<HTMLElement>(".cards > [data-id]")!, r = el.getBoundingClientRect(), zoom = r.width / el.offsetWidth;
  return { zoom, x: (mid.x - r.left) / zoom, y: (mid.y - r.top) / zoom };
}

/** Two fingers down 200 pt apart about 600, 420 and spread to five times that: from the demo's 75 %, a pinch asking for
 * 375 %. Runs in the page. */
function spreadOut() {
  nativeFingers("touchstart", [[500, 420], [700, 420]]);
  for (let half = 150; half <= 500; half += 50) nativeFingers("touchmove", [[600 - half, 420], [600 + half, 420]]);
}

/** The size the content is laid out at. Runs in the page. */
function laidOut() {
  return document.querySelector<HTMLElement>(".native-content")!.style.width;
}

/** `n` frames on. Runs in the page. */
function frames(n: number): Promise<void> {
  return new Promise((done) => {
    const frame = () => (n-- > 0 ? requestAnimationFrame(frame) : done());
    frame();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not within ${by} of ${b}`);

/** The camera once it has stood still for 200 ms, no pinch scaling the content: `nativeCamera` reads the layout's zoom,
 * which stays the pinch's first until it has sprung back, however long a stalled runner takes to draw that. */
async function settled(page: Page): Promise<Cam> {
  let last = await page.evaluate(() => nativeCamera());
  for (const end = Date.now() + 5000; Date.now() < end;) {
    await sleep(200);
    const [now, pinching] = await page.evaluate(() => [nativeCamera(), document.getElementById("board")!.classList.contains("pinching")] as const);
    if (!pinching && Math.abs(now.x - last.x) < 0.01 && Math.abs(now.y - last.y) < 0.01 && now.zoom === last.zoom) return now;
    last = now;
  }
  throw new Error("the camera did not stand still in 5 s");
}

/** The wheel turned by `dx`, `dy`, and the camera at rest after it: the browser may begin its scroll past the 200 ms that
 * `settled` takes for rest, 2.5 s after on a busy Mac. Turned again where nothing moved for longer: WebKit drops a turn
 * it gets right after one the page took for a zoom. */
async function wheeled(page: Page, dx: number, dy: number): Promise<Cam> {
  const from = await page.evaluate(() => nativeCamera());
  for (let tries = 1; ; tries++) {
    await page.mouse.wheel(dx, dy);
    try {
      await page.waitForFunction(({ x, y }) => nativeCamera().x !== x || nativeCamera().y !== y, from, { timeout: 4000 });
      return settled(page);
    } catch (e) {
      if (tries === 3) throw e;
    }
  }
}

const foundX = (page: Page) => page.evaluate(() => nativeFound());

/** Finds `q` from the page, and the camera as drawn on every frame until it has stood still for 10, within 5 s. */
const glide = (page: Page, q: string) => page.evaluate((q) => new Promise<Cam[]>((done, fail) => {
  const seen = [nativeCamera()], t0 = performance.now();
  let still = 0;
  nativeFind(q);
  const frame = () => {
    const c = nativeCamera(), last = seen.at(-1)!;
    seen.push(c);
    still = Math.abs(c.x - last.x) < 0.01 && Math.abs(c.y - last.y) < 0.01 ? still + 1 : 0;
    if (still >= 10) done(seen);
    else if (performance.now() - t0 > 5000) fail(new Error("the camera did not stand still in 5 s"));
    else requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}), q);

/** The flight recording's notes from entry `from` on. */
/** The demo board afresh, the window its usual size and the pointer over the board. */
async function open(page: Page) {
  await page.setViewportSize(WINDOW);
  await page.goto(`http://127.0.0.1:${PORT}/?pan=native&demo`);
  await page.waitForSelector(".native-content .cards > [data-id]", { timeout: 10_000 });
  await page.mouse.move(600, 420);
}

const notes = async (page: Page, from = 0) => (await page.evaluate(readFlight))!.entries.slice(from);

async function zoomBy(page: Page, dy: number, times = 1) {
  await page.keyboard.down("Meta");
  for (let i = 0; i < times; i++) await page.mouse.wheel(0, dy);
  await page.keyboard.up("Meta");
}

const types = { chromium, firefox, webkit };
for (const kind of browsersOf(process.argv[1]!)) {
  const type = types[kind];
  describe(kind, () => {
    let page: Page;
    before(async () => {
      const browser = await type.launch();
      browsers.push(browser);
      const context = await browser.newContext({ viewport: WINDOW });
      await context.addInitScript(`globalThis.nativeCamera = ${camera}; globalThis.nativeFind = ${find}; globalThis.nativeFound = ${found}; globalThis.nativeFingers = ${fingers}; globalThis.nativeShown = ${shown}; globalThis.nativeFrames = ${frames}; globalThis.nativeSpreadOut = ${spreadOut}; globalThis.nativeLaidOut = ${laidOut};`);
      if (process.env.BREEZY_PLANT) await context.addInitScript(`globalThis.__breezyPlant = ${JSON.stringify(process.env.BREEZY_PLANT)};`);
      page = await context.newPage();
    }, { timeout: MS });
    beforeEach(() => open(page), { timeout: MS });

    /** On failure, the page's flight recording, into build/scenarios/, which the desktop job uploads. */
    const kept = async (t: TestContext, f: () => Promise<void>) => {
      try {
        await f();
      } catch (e) {
        const dir = join(RECORDS, `native-${kind}-${t.name.replace(/\W+/g, "-").slice(0, 60)}/`);
        mkdirSync(dir, { recursive: true });
        await page.evaluate(readFlight).then((r) => writeFileSync(`${dir}flight.json`, JSON.stringify(r)), () => {});
        throw e;
      }
    };

    test("a wheel pans the native board", { timeout: MS }, (t) => kept(t, async () => {
      const from = await settled(page), to = await wheeled(page, 0, 300);
      near(to.y, from.y - 300, 2, "y");
      near(to.x, from.x, 0.5, "x");
    }));

    test("a wheel pans the board while a card is edited", { timeout: MS }, (t) => kept(t, async () => {
      const c = await page.evaluate(() => {
        const r = document.querySelector(".cards > [data-id]")!.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      // again when the clicks came too far apart to be one double-click, as on a busy runner
      for (let tries = 1; !await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.isContentEditable); tries++) {
        if (tries > 3) throw new Error("a double-click opened no editor, three times");
        await page.mouse.dblclick(c.x, c.y);
        await sleep(300);
      }
      // over the board, clear of the keyboard bar the edit shows
      await page.mouse.move(600, 420);
      const from = await settled(page), to = await wheeled(page, 0, 300);
      near(to.y, from.y - 300, 2, "y");
      assert.ok(await page.evaluate(() => !!(document.activeElement as HTMLElement | null)?.isContentEditable), "the edit ended");
    }));

    test("⌘-scroll zooms around the pointer, and the board stays put under it", { timeout: MS }, (t) => kept(t, async () => {
      const p = { x: 500, y: 420 };
      await page.mouse.move(p.x, p.y);
      const from = await settled(page);
      await zoomBy(page, -100);
      const to = await settled(page);
      assert.ok(to.zoom > from.zoom * 1.05, `zoom ${from.zoom} → ${to.zoom}`);
      const w = { x: (p.x - from.x) / from.zoom, y: (p.y - from.y) / from.zoom };
      near(w.x * to.zoom + to.x, p.x, 2, "x under the pointer");
      near(w.y * to.zoom + to.y, p.y, 2, "y under the pointer");
    }));

    test("a ⌃-wheel pinch past 200 % stretches the native board, and springs back to 200 % around the pointer", { timeout: MS }, (t) => kept(t, async () => {
      const p = { x: 500, y: 420 };
      await page.mouse.move(p.x, p.y);
      const from = await settled(page);
      // the largest zoom drawn, read on every frame: the steps come a round trip apart, the spring back 120 ms after one
      await page.evaluate(() => {
        globalThis.peakZoom = 0;
        const frame = () => {
          globalThis.peakZoom = Math.max(globalThis.peakZoom, nativeCamera().zoom);
          requestAnimationFrame(frame);
        };
        frame();
      });
      await page.keyboard.down("Control");
      for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -10);
      await page.keyboard.up("Control");
      // not settled yet, though still for 200 ms: the spring waits 120 ms, then for a frame, late on a busy runner
      await page.waitForFunction(() => nativeCamera().zoom === 2, null, { timeout: 5000 });
      const to = await settled(page), peak = await page.evaluate(() => globalThis.peakZoom);
      assert.ok(peak > 2.02 && peak < 2 * Math.exp(0.26), `peaked at ${peak}`);
      assert.equal(to.zoom, 2);
      const w = { x: (p.x - from.x) / from.zoom, y: (p.y - from.y) / from.zoom };
      near(w.x * to.zoom + to.x, p.x, 2, "x under the pointer");
      near(w.y * to.zoom + to.y, p.y, 2, "y under the pointer");
    }));

    test("find glides to a match", { timeout: MS }, (t) => kept(t, async () => {
      await settled(page);
      await page.click('[data-act="search"]');
      const path = await glide(page, "plan"), end = await settled(page), at = path.at(-1)!;
      near(at.x, end.x, 1, "x at rest");
      near(at.y, end.y, 1, "y at rest");
      const steps = new Set(path.map((c) => `${Math.round(c.x)} ${Math.round(c.y)}`));
      assert.ok(steps.size > 2, `moved in ${steps.size - 1} steps`);
      near(await foundX(page), WINDOW.width / 2, 2, "the match's centre");
    }));

    // its view reaches past the board as it last rested, where the browser held the scroll position short of it
    test("find glides to an outermost card at 25 %, every frame where the camera asked", { timeout: MS }, (t) => kept(t, async () => {
      await page.mouse.move(1100, 420);
      for (let i = 0; i < 40 && (await page.evaluate(() => nativeCamera())).zoom > 0.2501; i++) await zoomBy(page, 400);
      await settled(page);
      await page.click('[data-act="search"]');
      const from = (await notes(page)).length;
      const path = await glide(page, "less but"), end = await settled(page);
      const refused = (await notes(page, from)).filter((e) => e[2] === "native scroll refused");
      assert.deepEqual(refused, []);
      const steps = new Set(path.map((c) => `${Math.round(c.x)} ${Math.round(c.y)}`));
      assert.ok(steps.size > 2, `moved in ${steps.size - 1} steps`);
      near(path.at(-1)!.x, end.x, 1, "x at rest");
      near(path.at(-1)!.y, end.y, 1, "y at rest");
      near(await foundX(page), WINDOW.width / 2, 2, "the match's centre");
    }));

    // the wheel goes a round trip after the glide sets off: should the glide have ended or nearly by then, as Firefox's
    // timers on a busy runner can make it, the case says nothing of the wheel, and is run again on a page of its own
    test("a wheel during find's glide wins, and the glide stops where the wheel found it", { timeout: MS }, (t) => kept(t, async () => {
      for (let tries = 1; ; tries++) {
        if (tries > 1) await open(page);
        await settled(page);
        await page.click('[data-act="search"]');
        // the find from the page, the wheel sent once the camera is on its way
        await page.evaluate(() => new Promise<void>((done, fail) => {
          const from = nativeCamera(), t0 = performance.now();
          addEventListener("wheel", () => void (globalThis.atWheel = { cam: nativeCamera(), found: nativeFound() }), { capture: true, once: true });
          // after the app's own listener: the wheel's scroll is taken by then, as Chromium could lose one it was to begin
          addEventListener("wheel", () => void (globalThis.afterWheel = nativeCamera()), { once: true });
          nativeFind("plan");
          const frame = () => {
            if (Math.abs(nativeCamera().x - from.x) > 1) done();
            else if (performance.now() - t0 > 5000) fail(new Error("find's glide did not set off in 5 s"));
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }));
        await page.mouse.wheel(0, 300);
        const end = await settled(page), at = (await page.evaluate(() => globalThis.atWheel))!;
        const left = Math.abs(at.found - WINDOW.width / 2);
        if (left <= 20 && tries < 3) {
          t.diagnostic(`try ${tries}: the glide had ${left} pt left when the wheel came; again`);
          continue;
        }
        assert.ok(left > 20, `not judged in ${tries} tries: the glide had ${left} pt left when the wheel came`);
        near((await page.evaluate(() => globalThis.afterWheel)).y, at.cam.y - 300, 2, "y as the wheel was heard");
        near(end.x, at.cam.x, 1, "x");
        near(end.y, at.cam.y - 300, 2, "y");
        return;
      }
    }));

    // the touches made in the page, as a desktop Firefox has none: iOS can lose a lift, whose sequence pans on unheard
    test("a touch whose lift went unheard leaves its pan out of the next touch's pinch", { timeout: MS, skip: kind === "firefox" && "no touch events" }, (t) => kept(t, async () => {
      const touch = (type: "touchstart" | "touchmove" | "touchend", at: [number, number][]) =>
        page.evaluate(({ type, at }) => (type === "touchend" ? nativeFingers(type, [], at) : nativeFingers(type, at)), { type, at });
      await settled(page);
      await touch("touchstart", [[600, 420]]);
      await wheeled(page, 0, 200);
      const from = (await notes(page)).length;
      await touch("touchstart", [[500, 420], [700, 420]]);
      await touch("touchmove", [[480, 420], [720, 420]]);
      await touch("touchend", [[480, 420], [720, 420]]);
      const kinds = (await notes(page, from)).filter((e) => e[2] === "native pinch start").map((e) => (e[3] as { kind: string }).kind);
      assert.deepEqual(kinds, ["own"]);
    }));

    test("a touch pinch past 200 % stretches, and springs back around the fingers once one lifts", { timeout: MS, skip: kind === "firefox" && "no touch events" }, (t) => kept(t, async () => {
      await settled(page);
      const got = await page.evaluate(async () => {
        const mid = { x: 600, y: 420 }, from = nativeShown(mid);
        nativeSpreadOut();
        const held = nativeShown(mid), path: number[] = [], laid = [nativeLaidOut()];
        // the haptic's switch, which each one toggles
        const haptics = document.querySelector<HTMLInputElement>("label > input[switch]")?.checked ? 1 : 0;
        // the finger left moves on before it lifts, as fingers do
        const lifted = performance.now();
        let back = 0;
        nativeFingers("touchend", [[100, 420]], [[1100, 420]]);
        nativeFingers("touchmove", [[100, 450]]);
        for (let still = 0, t0 = performance.now(); still < 10 && performance.now() - t0 < 5000;) {
          await nativeFrames(1);
          if (path.length === 2) nativeFingers("touchend", [], [[100, 450]]);
          const z = nativeShown(mid).zoom;
          if (nativeLaidOut() !== laid.at(-1)) laid.push(nativeLaidOut());
          still = z === path.at(-1) ? still + 1 : 0;
          path.push(z);
          if (z <= 2.001) back ||= performance.now() - lifted;
        }
        return { from, held, haptics, path, back, laid, end: nativeShown(mid), pinching: document.getElementById("board")!.classList.contains("pinching") };
      });
      assert.ok(got.held.zoom > 2.05 && got.held.zoom < 4, `stretched to ${got.held.zoom}`);
      assert.equal(got.haptics, 1, "haptics as the zoom crossed 200 %");
      near(got.held.x, got.from.x, 1, "x under the fingers, stretched");
      near(got.held.y, got.from.y, 1, "y under the fingers, stretched");
      // it takes 215 ms, however few frames a busy runner draws of it
      assert.ok(got.back > 150, `sprang back in ${got.back} ms: ${got.path.slice(0, 12)}`);
      got.path.forEach((z, i) => assert.ok(i === 0 || z <= got.path[i - 1]! + 1e-6, `zoomed in again at frame ${i}: ${got.path.slice(0, i + 1)}`));
      near(got.end.zoom, 2, 1e-6, "zoom at rest");
      near(got.end.x, got.from.x, 1, "x under the fingers, at rest");
      near(got.end.y, got.from.y, 1, "y under the fingers, at rest");
      // iOS shows grey where it has not painted a new size
      assert.equal(got.laid.length, 2, `laid out once, at rest: ${got.laid}`);
      assert.equal(got.pinching, false);
      assert.equal((await settled(page)).zoom, 2);
    }));

    test("a touch pinch held still past 200 % holds its stretch until the fingers lift", { timeout: MS, skip: kind === "firefox" && "no touch events" }, (t) => kept(t, async () => {
      await settled(page);
      const got = await page.evaluate(async () => {
        const mid = { x: 600, y: 420 };
        nativeSpreadOut();
        const stretched = nativeShown(mid).zoom;
        await new Promise((r) => setTimeout(r, 700));
        const held = nativeShown(mid).zoom;
        // the spring back's frames come a second late, as on a stalled runner
        const raf = requestAnimationFrame.bind(window), until = performance.now() + 1000;
        const late = (f: FrameRequestCallback): number => raf((t) => (performance.now() < until ? void late(f) : f(t)));
        window.requestAnimationFrame = late;
        nativeFingers("touchend", [], [[100, 420], [1100, 420]]);
        return { stretched, held };
      });
      assert.equal(got.held, got.stretched);
      assert.equal((await settled(page)).zoom, 2);
    }));

    test("the finger left from a touch pinch held still pans the board", { timeout: MS, skip: kind === "firefox" && "no touch events" }, (t) => kept(t, async () => {
      await settled(page);
      const { from, to } = await page.evaluate(async () => {
        nativeFingers("touchstart", [[500, 420], [700, 420]]);
        nativeFingers("touchmove", [[480, 420], [720, 420]]);
        // past the 400 ms that end a pinch held still
        await new Promise((r) => setTimeout(r, 700));
        nativeFingers("touchend", [[480, 420]], [[720, 420]]);
        const from = nativeCamera();
        nativeFingers("touchmove", [[480, 470]]);
        nativeFingers("touchmove", [[480, 520]]);
        const to = nativeCamera();
        nativeFingers("touchend", [], [[480, 520]]);
        return { from, to };
      });
      const ends = (await notes(page)).filter((e) => e[2] === "native pinch end").map((e) => (e[3] as { how: string }).how);
      assert.deepEqual(ends, ["still"]);
      near(to.y - from.y, 100, 2, "the board's move under the finger left");
      near(to.x, from.x, 2, "the camera's x");
    }));

    test("the cards stay under the top bar in a touch pinch on a pan the browser had taken", { timeout: MS, skip: kind === "firefox" && "no touch events" }, (t) => kept(t, async () => {
      await settled(page);
      await page.evaluate(() => nativeFingers("touchstart", [[600, 420], [700, 420]]));
      await wheeled(page, 0, 200);
      const got = await page.evaluate(() => {
        nativeFingers("touchmove", [[580, 420], [720, 420]]);
        // told by a hit test, which goes by what is painted on top, once the overlay takes hits too
        const overlay = document.querySelector<HTMLElement>(".native-overlay");
        overlay?.style.setProperty("pointer-events", "auto");
        const on = [...document.querySelectorAll("#top button")].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0)
          .map((r) => !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("#top"));
        overlay?.style.removeProperty("pointer-events");
        nativeFingers("touchend", [], [[580, 420], [720, 420]]);
        return { overlaid: !!overlay, on };
      });
      assert.ok(got.overlaid, "the pinch took no overlay");
      assert.ok(got.on.length > 0 && got.on.every(Boolean), `the cards paint over the top bar: ${got.on}`);
    }));

    test("a finger that comes as the zoom springs back pans the board under it, and its flick coasts", { timeout: MS, skip: kind === "firefox" && "no touch events" }, (t) => kept(t, async () => {
      await settled(page);
      const got = await page.evaluate(async () => {
        nativeSpreadOut();
        const held = nativeShown({ x: 600, y: 420 });
        nativeFingers("touchend", [], [[100, 420], [1100, 420]]);
        // at once: the spring takes 215 ms, and a busy runner's next frame once came 448 ms later
        nativeFingers("touchstart", [[600, 500]]);
        const zooms: number[] = [];
        for (let i = 1; i <= 8; i++) {
          nativeFingers("touchmove", [[600, 500 - 10 * i]]);
          await nativeFrames(1);
          zooms.push(nativeShown({ x: 0, y: 0 }).zoom);
        }
        const panned = nativeShown({ x: 600, y: 340 });
        // the last move and the lift at once: a slow frame between them is a finger at rest, which does not flick
        nativeFingers("touchmove", [[600, 390]]);
        nativeFingers("touchend", [], [[600, 390]]);
        return { held, zooms, panned };
      });
      got.zooms.forEach((z, i) => assert.ok(i === 0 || z <= got.zooms[i - 1]! + 1e-6, `the spring back turned: ${got.zooms}`));
      // the point the pinch had under the fingers, 80 pt up with the one that came
      near(got.panned.x, got.held.x, 1.5, "x of the board's pan");
      near(got.panned.y, got.held.y, 1.5, "y of the board's pan");
      assert.equal((await settled(page)).zoom, 2);
      const end = await page.evaluate(() => nativeShown({ x: 600, y: 310 }));
      assert.ok((end.y - got.held.y) * 2 > 5, `the flick went on ${(end.y - got.held.y) * 2} pt`);
    }));

    test("a touch pinch begun in the spring back takes the stretch up where it stands", { timeout: MS, skip: kind === "firefox" && "no touch events" }, (t) => kept(t, async () => {
      await settled(page);
      const got = await page.evaluate(async () => {
        const mid = { x: 500, y: 300 };
        let held = 0, before = nativeShown(mid);
        // until a frame shows it on its way, the pinch made again where a busy runner drew none
        for (let t0 = performance.now(); !(before.zoom > 2.01 && before.zoom < held - 0.001) && performance.now() - t0 < 5000;) {
          if (before.zoom <= 2.01) {
            nativeSpreadOut();
            held = nativeShown(mid).zoom;
            nativeFingers("touchend", [], [[100, 420], [1100, 420]]);
          }
          await nativeFrames(1);
          before = nativeShown(mid);
        }
        nativeFingers("touchstart", [[400, 300], [600, 300]]);
        // far enough apart to zoom, from there
        nativeFingers("touchmove", [[395, 300], [605, 300]]);
        const after = nativeShown(mid);
        nativeFingers("touchmove", [[390, 300], [610, 300]]);
        const wider = nativeShown(mid).zoom;
        await nativeFrames(3);
        const kept = nativeShown(mid).zoom;
        nativeFingers("touchend", [], [[390, 300], [610, 300]]);
        for (let t0 = performance.now(); nativeShown(mid).zoom > 2 + 1e-6 && performance.now() - t0 < 5000;) await nativeFrames(1);
        return { held, before, after, wider, kept, end: nativeShown(mid) };
      });
      assert.ok(got.before.zoom > 2.01 && got.before.zoom < got.held - 0.001, `in the spring back at ${got.before.zoom}, from ${got.held}`);
      near(Math.log(got.after.zoom), Math.log(got.before.zoom), 1e-3, "log zoom as the pinch began");
      near(got.after.x, got.before.x, 1, "x under the fingers as the pinch began");
      near(got.after.y, got.before.y, 1, "y under the fingers as the pinch began");
      assert.ok(got.wider > got.after.zoom, `spread on, ${got.after.zoom} → ${got.wider}`);
      assert.equal(got.kept, got.wider, "the stretch while the fingers are down");
      near(got.end.zoom, 2, 1e-6, "zoom at rest");
      near(got.end.x, got.before.x, 1, "x under the fingers, at rest");
      near(got.end.y, got.before.y, 1, "y under the fingers, at rest");
    }));

    test("zoomed out to 25 %, the board still covers the window", { timeout: MS }, (t) => kept(t, async () => {
      for (let i = 0; i < 40 && (await page.evaluate(() => nativeCamera())).zoom > 0.2501; i++) await zoomBy(page, 400);
      assert.equal((await settled(page)).zoom, 0.25);
      const size = await page.evaluate(() => {
        const r = document.querySelector(".native-content")!.getBoundingClientRect();
        return { w: r.width, h: r.height, iw: innerWidth, ih: innerHeight };
      });
      assert.ok(size.w >= size.iw + 1 && size.h >= size.ih + 1, JSON.stringify(size));
    }));

    test("a pan's end lets the board go of what a zoom out showed past it, where the camera is", { timeout: MS, skip: kind === "firefox" && "headless Firefox tells no scrollend of a synthetic wheel" }, (t) => kept(t, async () => {
      const laid = () => page.evaluate(() => document.querySelector<HTMLElement>(".native-content")!.offsetWidth / nativeCamera().zoom);
      const board = await laid();
      // at the board's right edge, zoomed out about the window's left: the board takes in what shows past the edge
      await wheeled(page, 5000, 0);
      await page.mouse.move(20, 420);
      while ((await page.evaluate(() => nativeCamera())).zoom > 0.5) await zoomBy(page, 50);
      const out = await settled(page), grown = await laid();
      assert.ok(grown > board + 300, `the board took in ${grown - board} pt`);
      const back = await wheeled(page, -5000, 0);
      assert.ok(back.x > out.x + 200, `the pan went from ${out.x} to ${back.x}`);
      for (const end = Date.now() + 3000; Date.now() < end && (await laid()) > board + 5;) await sleep(50);
      near(await laid(), board, 5, "the board's width at rest");
      near((await settled(page)).x, back.x, 0.5, "x");
    }));

    test("a larger window leaves the camera where it was, the board still past the window", { timeout: MS }, (t) => kept(t, async () => {
      const from = await settled(page);
      await page.setViewportSize({ width: 2600, height: 1800 });
      const to = await settled(page);
      near(to.x, from.x, 0.5, "x");
      near(to.y, from.y, 0.5, "y");
      const size = await page.evaluate(() => {
        const b = document.getElementById("board")!;
        return { w: b.scrollWidth, h: b.scrollHeight, cw: b.clientWidth, ch: b.clientHeight };
      });
      assert.ok(size.w >= size.cw + 1 && size.h >= size.ch + 1, JSON.stringify(size));
    }));
  });
}

exitsAfter(closeAll);
