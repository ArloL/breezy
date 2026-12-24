// The app opened again, on the board it had open and where that was left, in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { ENGINES } from "./page.ts";
import { alike, each, keeping, kept, loaded, move, open, origin, pick, reload, rested, seen, site, start, toList } from "./left.ts";

each("a board opens where it was left, after the list and after a reload, and the list if that was open", async (page, pan) => {
  const first = await start(page, pan);
  // its lanes' 720 pt and 48 pt around them, in the 666 between the bars
  assert.ok(Math.abs(first.w! - (240 * 666) / 816) < 1, `a first opening shows all of the board, its card ${first.w} wide`);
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
});

each("in a window of another size, what was in the middle is in the middle", async (page, pan) => {
  await start(page, pan);
  const left = await move(page, 130, 90);
  await toList(page);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForFunction(() => innerWidth === 900);
  await pick(page, "Sample");
  alike(await rested(page), left, "in a smaller window", { x: -150, y: -50 });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForFunction(() => innerWidth === 1200);
});

each("a board with nothing where it was left opens as at first", async (page, pan) => {
  const first = await start(page, pan);
  // left where its cards have since moved away
  await kept(page, (id) => [`place:${id}`, { x: 50000, y: 50000, zoom: 1 }]);
  alike(await rested(page), first, "nothing in sight");
});

each("a start on a board shows no list before it", async (page, pan) => {
  await start(page, pan);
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
});

// what of the strip's colour (#655) a browser without that strip can show
each("the top bar is there from the first frame, empty but on a board", async (page, pan) => {
  await start(page, pan);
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
});

// iOS shortens the Home Screen app by the keyboard, 812 pt to 596. Playwright's Firefox is no phone, and its WebKit phone takes no wheel
test("a board left with a phone's keyboard up opens at the same place without it, in chromium", () => open("chromium", "?demo", async (page) => {
  site(page);
  await start(page, "camera");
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
  await start(page, "camera");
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
}));

for (const engine of ENGINES) test(`two tabs each come back to their own board, in ${engine}`, () => open(engine, "?demo", async (page) => {
  site(page);
  await start(page, "camera");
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
}));

each("one's cursor is taken off a board one leaves for the list", async (page, pan) => {
  await keeping(page, pan, [[0, 0]]);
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
});
