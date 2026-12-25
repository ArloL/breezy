// The app opened again, on the board it had open and where that was left, in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { doubleClick, ENGINES, NARROW } from "./page.ts";
import { alike, CARD, each, keeping, kept, loaded, move, open, origin, pick, reload, rested, seen, site, start, toList } from "./left.ts";

each("a board opens where it was left, after the list and after a reload, and the list if that was open", async (page) => {
  const first = await start(page);
  // its 1248 pt and 48 pt around them, in the window's 700
  assert.ok(Math.abs(first.w! - (240 * 700) / 1344) < 1, `a first opening shows all of the board, its card ${first.w} wide`);
  const left = await move(page, 130, 90);
  await toList(page);
  await pick(page, "Sample");
  alike(await rested(page), left, "after the list");
  await reload(page);
  alike(await rested(page), left, "after a reload");
  // unmoved, it stays there however often
  for (let i = 0; i < 3; i++) await reload(page);
  alike(await rested(page), left, "after four reloads");
  await toList(page);
  await reload(page);
  assert.equal((await rested(page)).screen, "boards", "the list was open");
  await pick(page, "Sample");
  alike(await rested(page), left, "from the list after a reload");
}, NARROW);

each("in a window of another size, what was in the middle is in the middle", async (page) => {
  await start(page);
  const left = await move(page, 130, 90);
  await toList(page);
  await page.setViewportSize({ width: 560, height: 700 });
  await page.waitForFunction(() => innerWidth === 560);
  await pick(page, "Sample");
  alike(await rested(page), left, "in a smaller window", { x: -70, y: -50 });
  await page.setViewportSize({ width: 700, height: 800 });
  await page.waitForFunction(() => innerWidth === 700);
}, NARROW);

each("a board with nothing where it was left opens as at first", async (page) => {
  const first = await start(page);
  // left where its cards have since moved away
  await kept(page, (id) => [`place:${id}`, { x: 50000, y: 50000, zoom: 1 }]);
  alike(await rested(page), first, "nothing in sight");
});

// the browser's own panning, which More switched to until 2026-12-25 and this key kept
each("a device that had chosen native panning opens its board where it was left, moved by the camera, with what was being typed", async (page) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await start(page);
  await move(page, 130, 90);
  // WebKit loses a place written only as the page goes
  await toList(page);
  await pick(page, "Sample");
  const box = (await page.locator(".headline", { hasText: CARD }).boundingBox())!;
  await doubleClick(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  await page.keyboard.type(" typed");
  // the write a key starts, done well within it
  await page.waitForTimeout(500);
  const left = await rested(page);
  const board = () => page.evaluate(() => ({
    scrolled: [document.getElementById("board")!.scrollLeft, document.getElementById("board")!.scrollTop], drawn: document.querySelector<HTMLElement>(".world")!.style.transform,
    typed: document.querySelector(".cards")!.textContent!.includes("budget typed"), kept: localStorage.getItem("breezy.pan"),
  }));
  for (const how of ["stored", "asked for in the address"]) {
    await page.evaluate((v) => (v ? localStorage.setItem("breezy.pan", v) : localStorage.removeItem("breezy.pan")), how === "stored" ? "native" : "");
    if (how === "stored") await reload(page);
    else {
      await page.goto(new URL("/?pan=native", page.url()).href);
      await loaded(page);
    }
    alike(await rested(page), left, how);
    const was = await board();
    assert.deepEqual([was.typed, was.kept, was.scrolled], [true, null, [0, 0]], how);
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, 60);
    await page.waitForFunction(([t]) => document.querySelector<HTMLElement>(".world")!.style.transform !== t || document.getElementById("board")!.scrollTop, [was.drawn]);
    const y = left.y!;
    left.y = (await rested(page)).y;
    assert.ok(Math.abs(y - 60 - left.y!) < 1.5, `${how}: a wheel of 60 moved the board from ${y} to ${left.y}`);
    assert.deepEqual((await board()).scrolled, [0, 0], `${how}: the browser scrolled the board`);
    await toList(page);
    await pick(page, "Sample");
  }
  assert.deepEqual(errors, []);
}, NARROW);

each("a start on a board shows no list before it", async (page) => {
  await start(page);
  await page.addInitScript(() => {
    const frames: string[] = ((window as unknown as { frames: string[] }).frames = []);
    const look = () => {
      const list = document.getElementById("boards");
      if (list) frames.push(getComputedStyle(list).display === "none" ? "" : "list");
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const frames = async () => {
    await page.reload();
    await loaded(page);
    await page.waitForTimeout(100);
    return page.evaluate(() => (window as unknown as { frames: string[] }).frames);
  };
  for (let i = 0; i < 3; i++) {
    const seen = await frames();
    assert.ok(seen.length && !seen.includes("list"), `${seen.length} frames, the list in ${seen.filter((f) => f).length}`);
  }
  await toList(page);
  assert.equal((await frames()).at(-1), "list", "left on the list, it shows");
}, NARROW);

// what of the strip's colour (#655) a browser without that strip can show
each("the top bar is there from the first frame, empty but on a board", async (page) => {
  await start(page);
  await page.addInitScript(() => {
    const frames: string[] = ((window as unknown as { frames: string[] }).frames = []);
    const look = () => {
      const bar = document.getElementById("top");
      if (bar) frames.push([document.body.dataset.screen, bar.getClientRects().length, [...bar.querySelectorAll("button")].some((b) => getComputedStyle(b).visibility === "visible")].join());
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.reload();
  await loaded(page);
  await page.waitForFunction(() => document.body.dataset.screen === "board");
  await toList(page);
  await page.click(".boards-list .open");
  await page.waitForTimeout(100);
  const frames = new Set(await page.evaluate(() => (window as unknown as { frames: string[] }).frames));
  frames.delete("opening,1,false"); // over before the first frame on a fast start
  assert.deepEqual([...frames].sort(), ["board,1,true", "boards,1,false"]);
}, NARROW);

// iOS shortens the Home Screen app by the keyboard, 812 pt to 596. Playwright's Firefox is no phone, and its WebKit phone takes no wheel
test("a board left with a phone's keyboard up opens at the same place without it, in chromium", () => open("chromium", "?demo", async (page) => {
  site(page);
  await start(page);
  await page.setViewportSize({ width: 402, height: 596 });
  await page.waitForFunction(() => innerHeight === 596);
  const left = await move(page, 60, 40);
  await toList(page);
  await page.setViewportSize({ width: 402, height: 812 });
  await page.waitForFunction(() => innerHeight === 812);
  await pick(page, "Sample");
  alike(await rested(page), left, "opened again");
}, { viewport: { width: 402, height: 812 }, hasTouch: true, isMobile: true }));

for (const engine of ENGINES) test(`an invite's link shows the list and its question, and a board gone the list, in ${engine}`, () => open(engine, "?demo", async (page) => {
  site(page);
  await start(page);
  await page.goto("about:blank");
  await page.goto(`${origin}#join=nonsense`);
  await page.waitForSelector("#sheet:not([hidden])");
  assert.equal((await seen(page)).screen, "boards");
  await page.goto("about:blank");
  await page.goto(origin);
  await loaded(page);
  await pick(page, "Sample");
  await kept(page, () => ["open", { tab: "another", open: "a board deleted since" }]);
  assert.deepEqual(await rested(page), { screen: "boards" });
  assert.equal(await page.locator("#sheet:not([hidden])").count(), 0, "nothing is said of it");
}, NARROW));

for (const engine of ENGINES) test(`two tabs each come back to their own board, in ${engine}`, () => open(engine, "?demo", async (page) => {
  site(page);
  await start(page);
  const other = await page.context().newPage();
  const useHere = async (p: Page) => {
    await p.click('#sheet:not([hidden]) [data-sheet="ok"]');
    await loaded(p);
  };
  await other.goto(origin);
  await useHere(other);
  assert.equal((await rested(other)).screen, "board", "a new tab opens on the board open last");
  await toList(other);
  await other.click("button.new");
  await other.locator("#sheet input").fill("Other");
  await other.keyboard.press("Enter");
  await other.waitForFunction(() => document.body.dataset.screen === "board");
  // the first tab has loaded again, to ask for the boards back
  await page.waitForSelector('#sheet:not([hidden]) [data-sheet="ok"]');
  await useHere(page);
  assert.ok((await rested(page)).x !== undefined, "the first tab shows the sample again");
  await other.waitForSelector('#sheet:not([hidden]) [data-sheet="ok"]');
  await useHere(other);
  assert.deepEqual(await rested(other), { screen: "board" }, "the other tab its own, with no card on it");
}, NARROW));

each("one's cursor is taken off a board one leaves for the list", async (page) => {
  await keeping(page, [[0, 0]]);
  // the list's device is in no space: a live layer that only records
  await page.evaluate(async () => {
    const { Library } = (await import("/library.js" as string)) as typeof import("../../web/library.ts");
    const sent: boolean[] = [], none = () => [];
    const live = { sendCursor: (_: string, x: number | null) => void sent.push(x !== null), setPresence: () => {}, selections: () => new Map(), cursors: none, carets: none, people: none, taken: none, overlay: () => new Map(), animating: () => false };
    Object.assign(window, { sent });
    Object.defineProperty(Library.prototype, "live", { get: () => live });
  });
  await pick(page, "Kept");
  await page.mouse.move(600, 400);
  await page.mouse.move(610, 410);
  await toList(page);
  const sent = await page.evaluate(() => (window as unknown as { sent: boolean[] }).sent);
  assert.deepEqual([sent.includes(true), sent.at(-1)], [true, false]);
}, NARROW);

each("on a phone, a board opened again from the list has its steps to undo and redo", async (page) => {
  const button = (act: string) => page.locator(`#top [data-act="${act}"]`), cards = page.locator(".cards > .card");
  await start(page);
  const n = await cards.count(), first = (await cards.filter({ hasText: CARD }).boundingBox())!;
  await page.touchscreen.tap(first.x + first.width / 2, first.y + first.height / 2);
  await page.tap('#bottom [data-act="delete"]');
  await page.waitForFunction((n) => document.querySelectorAll(".cards > .card").length === n, n - 1);
  await toList(page);
  await page.click("button.new");
  await page.fill("#sheet input", "Other");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.title.startsWith("Other"));
  assert.ok(await button("undo").isDisabled(), "nothing done on the other board");
  await toList(page);
  await pick(page, "Sample");
  assert.deepEqual([await cards.count(), await button("undo").isEnabled(), await button("redo").isDisabled()], [n - 1, true, true]);
  await button("undo").tap();
  await page.waitForFunction((n) => document.querySelectorAll(".cards > .card").length === n, n);
  await toList(page);
  await pick(page, "Sample");
  assert.deepEqual([await cards.count(), await button("undo").isDisabled(), await button("redo").isEnabled()], [n, true, true]);
  await button("redo").tap();
  await page.waitForFunction((n) => document.querySelectorAll(".cards > .card").length === n, n - 1);
}, { viewport: { width: 390, height: 780 }, hasTouch: true });

// on a screen that takes both: no key begins an edit during a drag, and the bar has no + while what is dragged is selected
for (const what of ["a new card", "a card", "a lane's name"]) each(`what is typed into ${what} that a double tap opened while a mouse drags a card is kept as Back shows the list, and is one step`, async (page) => {
  await start(page);
  const cards = page.locator(".cards > .card"), n = await cards.count(), undo = page.locator('#top [data-act="undo"]');
  const was = (await cards.filter({ hasText: CARD }).boundingBox())!;
  /** Where the card is from its lane's corner, whatever the camera, which the edit moved. */
  const place = async () => {
    await rested(page);
    const c = (await cards.filter({ hasText: CARD }).boundingBox())!, l = (await page.locator(".lanes > .lane").first().boundingBox())!;
    return [c.x - l.x, c.y - l.y].map((v) => Math.round((v * 240) / c.width));
  };
  const lies = await place();
  await page.mouse.move(was.x + 30, was.y + 10);
  await page.mouse.down();
  await page.mouse.move(was.x + 30, was.y + 200, { steps: 3 });
  assert.ok((await cards.filter({ hasText: CARD }).boundingBox())!.y > was.y + 100, "the card is dragged");
  const on = what === "a new card" ? null : (await page.locator(what === "a card" ? ".cards > .card:not(.lifted)" : ".lanes > .lane .title").last().boundingBox())!;
  for (let i = 0; i < 2; i++) await page.touchscreen.tap(on ? on.x + 10 : 200, on ? on.y + 8 : 680);
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  await page.keyboard.type("Typed meanwhile");
  await page.evaluate(() => void setTimeout(() => history.back()));
  await page.waitForFunction(() => document.body.dataset.screen === "boards");
  await page.mouse.up();
  await pick(page, "Sample");
  const typed = page.locator(".cards > .card, .lanes > .lane").filter({ hasText: "Typed meanwhile" });
  assert.equal(await typed.count(), 1, "what was typed is kept");
  assert.deepEqual(await place(), lies, "the dragged card goes back");
  await undo.click();
  await typed.waitFor({ state: "detached" });
  assert.equal(await cards.count(), n);
  assert.deepEqual(await place(), lies, "undone");
  assert.ok(await undo.isDisabled(), "one step");
}, { viewport: { width: 700, height: 800 }, hasTouch: true });
