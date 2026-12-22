// A search hit that a loose card covers (#549), in headless Chromium, Firefox and WebKit: while it is the hit it is drawn
// over the others, on this page alone: the order the board has, what is stored and the undo steps are as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, doubleClick, ENGINES, ends, middleOf, still } from "./page.ts";

const open = demo();

const LOWER = "c-ideas";

/** The card drawn at the middle of `id`'s box, and the order of the board's cards in the document. */
const look = (page: Page, id: string) => page.evaluate((id) => {
  const r = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect();
  // the board's own layer takes the pointer, so what is drawn over what is read from the stacking, as drop.test.ts does
  const z = (e: Element) => Number(getComputedStyle(e).zIndex) || 0, all = [...document.querySelectorAll<HTMLElement>(".cards > .card")];
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  const top = all.filter((e) => { const b = e.getBoundingClientRect(); return b.left <= x && x <= b.right && b.top <= y && y <= b.bottom; })
    .sort((a, b) => z(a) - z(b) || all.indexOf(a) - all.indexOf(b)).at(-1);
  const undo = document.querySelector<HTMLButtonElement>('[data-act="undo"]')!;
  return { top: top!.dataset.id, order: all.map((e) => e.dataset.id), undo: undo.disabled };
}, id);

for (const engine of ENGINES) test(`a search hit under a loose card is drawn over it, and over no one else's screen, in ${engine}`, () => open(engine, "?demo", async (page) => {
  // a new card, made last, above the sample's loose ones and grown 8 lines over the first of them: it covers the hit
  const at = await page.evaluate((id) => {
    const r = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect();
    return { x: r.x + 30, y: r.y - 70 };
  }, LOWER);
  await doubleClick(page, at);
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  const upper = await page.evaluate(() => document.querySelector<HTMLElement>(".card.editing")!.dataset.id!);
  await page.keyboard.type("new\n1\n2\n3\n4\n5\n6\n7\n8");
  await ends(page, upper);
  await still(page);
  const before = await look(page, LOWER);
  assert.equal(before.top, upper, "the card above covers the one below");
  await page.click('[data-act="search"]');
  await page.keyboard.type("Arrows between");
  await page.waitForSelector(`.card.found[data-id="${LOWER}"]`);
  await still(page);
  const during = await look(page, LOWER);
  assert.equal(during.top, LOWER, "the hit shows in front");
  assert.deepEqual(during.order, before.order, "the cards stay in the order the board has");
  assert.equal(during.undo, before.undo, "the search made no undo step");
  await page.click('[data-act="close-find"]');
  await page.waitForFunction((id) => !document.querySelector(`[data-id="${id}"].found`), LOWER);
  assert.equal((await look(page, LOWER)).top, upper, "the hit goes back behind when the search closes");
}));

/** Makes a card above `LOWER`, last in the order, and grown over it; searches for `LOWER`, which is then the hit. Its id. */
async function covered(page: Page) {
  const at = await page.evaluate((id) => {
    const r = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect();
    return { x: r.x + 30, y: r.y - 70 };
  }, LOWER);
  await doubleClick(page, at);
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  const upper = await page.evaluate(() => document.querySelector<HTMLElement>(".card.editing")!.dataset.id!);
  await page.keyboard.type("new\n1\n2\n3\n4\n5\n6\n7\n8");
  await ends(page, upper);
  await still(page);
  await page.click('[data-act="search"]');
  await page.keyboard.type("Arrows between");
  await page.waitForSelector(`.card.found[data-id="${LOWER}"]`);
  await still(page);
  return upper;
}

/** Points on the screen: the middle of the hit, which the card above covers, and a spot of the card above clear of the hit. */
const spots = (page: Page, upper: string) => page.evaluate(([low, up]) => {
  const l = document.querySelector(`[data-id="${low}"]`)!.getBoundingClientRect(), u = document.querySelector(`[data-id="${up}"]`)!.getBoundingClientRect();
  return { overlap: { x: l.x + l.width / 2, y: l.y + l.height / 2 }, beside: { x: u.x + 20, y: u.y + 10 } };
}, [LOWER, upper]);

/** The selected cards as drawn, a frame later. */
const selection = (page: Page) => page.evaluate(() => new Promise((frame) => requestAnimationFrame(() => requestAnimationFrame(frame))).then(() => [...document.querySelectorAll(".card.selected")].map((e) => (e as HTMLElement).dataset.id)));

for (const engine of ENGINES) {
  test(`a click on the hit under a covering card selects the hit, and beside it the covering card, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const upper = await covered(page), at = await spots(page, upper);
    await page.mouse.click(at.overlap.x, at.overlap.y);
    assert.deepEqual(await selection(page), [LOWER]);
    await page.mouse.click(at.beside.x, at.beside.y);
    assert.deepEqual(await selection(page), [upper]);
  }));

  test(`a double click on the hit under a covering card edits the hit, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const upper = await covered(page), at = await spots(page, upper);
    await doubleClick(page, at.overlap);
    await page.waitForFunction(() => document.querySelector(".card.editing"));
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>(".card.editing")!.dataset.id), LOWER);
    assert.ok(upper);
  }));

  test(`a drag from the hit under a covering card moves the hit, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const upper = await covered(page), at = await spots(page, upper);
    await page.mouse.move(at.overlap.x, at.overlap.y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(at.overlap.x + 30 * i, at.overlap.y + 100 + 20 * i);
    await page.waitForSelector(".card.lifted");
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>(".card.lifted")?.dataset.id), LOWER);
    await page.mouse.up();
  }));
}

for (const engine of ENGINES) test(`a card dragged over the hit, earlier in the board's order, is drawn over it, and a click there takes it, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await page.click('[data-act="search"]');
  await page.keyboard.type("Arrows between");
  await page.waitForSelector(`.card.found[data-id="${LOWER}"]`);
  await still(page);
  const to = await page.evaluate((id) => {
    const r = document.querySelector(`[data-id="${id}"]`)!.getBoundingClientRect(), b = document.querySelector("[data-id=c-retro]")!.getBoundingClientRect();
    return { from: { x: b.x + 20, y: b.y + 10 }, to: { x: r.x + 40, y: r.y + 10 } };
  }, LOWER);
  await page.mouse.move(to.from.x, to.from.y);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(to.from.x + (to.to.x - to.from.x) * i / 5, to.from.y + (to.to.y - to.from.y) * i / 5);
  await page.waitForSelector("[data-id=c-retro].lifted");
  const z = await page.evaluate(() => ["c-retro", "c-ideas"].map((id) => Number(getComputedStyle(document.querySelector(`[data-id="${id}"]`)!).zIndex)));
  assert.ok(z[0]! > z[1]!, `the dragged card's z-index ${z[0]} is over the hit's ${z[1]}`);
  await page.mouse.up();
}));

// The demo's lanes are 720 tall, longer than either window shows.
const WINDOWS = { "a wide window": { viewport: { width: 1600, height: 600 } }, "an iPhone 13 mini's size": { viewport: { width: 375, height: 629 } } };
for (const engine of ENGINES) for (const [where, size] of Object.entries(WINDOWS)) test(`a search for a long lane's name shows it under Find's bar, also as the bar comes in on the last search, on ${where} in ${engine}`, () => open(engine, "?demo", async (page) => {
  const inSight = async (how: string) => {
    await page.waitForSelector('.lane.found[data-id="l-done"]');
    await still(page);
    await page.waitForFunction(() => document.querySelector("#find")!.getAnimations().length === 0);
    const at = await page.evaluate(() => {
      const box = (q: string) => document.querySelector(q)!.getBoundingClientRect(), name = box(".lane.found .title"), lane = box(".lane.found");
      return { name: { left: name.left, right: name.right, top: name.top, bottom: name.bottom }, lane: { top: lane.top, h: lane.height }, bar: box("#find").bottom, foot: box("#bottom").top, w: innerWidth };
    });
    assert.ok(at.lane.h > at.foot - at.bar, `the lane is longer than what shows: ${JSON.stringify(at)}`);
    assert.ok(at.lane.top >= at.bar && at.name.bottom <= at.foot && at.name.left >= 0 && at.name.right <= at.w, `${how}: ${JSON.stringify(at)}`);
  };
  await page.click('[data-act="search"]');
  await page.keyboard.type("Done");
  await inSight("typed");
  await page.keyboard.press("Escape");
  await page.waitForSelector("#find", { state: "hidden" });
  await page.click('[data-act="search"]');
  await inSight("opened again");
}, { ...size, reducedMotion: "no-preference" }));

for (const engine of ENGINES) test(`Enter in Find goes to the next hit and Shift+Enter back to the one before, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const count = () => page.textContent("#find .count"), hit = () => page.evaluate(() => document.querySelector<HTMLElement>(".card.found")?.dataset.id);
  await page.click('[data-act="search"]');
  // the iPhone keyboard's Search key reports Shift while the automatic capital is on, and Search went back
  assert.equal(await page.getAttribute("#find input", "autocapitalize"), "off");
  await page.keyboard.type("the");
  const n = Number((await count())!.split("/")[1]), first = await page.waitForSelector(".card.found").then(hit);
  assert.ok(n > 2, `${n} hits`);
  await page.keyboard.press("Enter");
  assert.equal(await count(), `2/${n}`);
  await page.keyboard.press("Shift+Enter");
  assert.equal(await count(), `1/${n}`);
  await page.waitForFunction((id) => document.querySelector<HTMLElement>(".card.found")?.dataset.id === id, first);
  await page.keyboard.press("Shift+Enter");
  assert.equal(await count(), `${n}/${n}`, "back from the first is the last");
}));

// 61 lines, every third of which wraps, on both sides of a card. The page made shorter stands in for a phone's keyboard.
const ID = "c-hiring", LONG = Array.from({ length: 61 }, (_, i) => `line ${i + 10} of it${i % 3 ? "" : ", which goes on for longer than the card is wide"}`).join("\n");
const SIZES = { "a wide window": { viewport: { width: 1600, height: 1000 } }, "an iPhone 13 mini": { viewport: { width: 375, height: 664 }, hasTouch: true } };
for (const engine of ENGINES) for (const [where, size] of Object.entries(SIZES)) for (const pan of ["camera", "native"]) test(`a search shows its hit wherever it is in a card longer than the window, on its front and its back, on ${where}, panning ${pan}, in ${engine}`, () => open(engine, `?demo&pan=${pan}`, async (page) => {
  const write = async (side: "front" | "notes", text: string) => {
    await page.waitForFunction((side) => document.activeElement?.classList.contains(side), side);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(text);
  };
  await doubleClick(page, await middleOf(page, "hiring", ID));
  await write("front", LONG);
  await page.keyboard.press("Tab");
  await write("notes", LONG.replaceAll("line", "note"));
  await ends(page, ID);
  // typed on as fast as here, before the board and the turn rest, Chromium and Firefox scroll the board's own element, and
  // it stays so: a bug of its own
  if (pan === "camera") await page.evaluate(() => void (document.querySelector("#board")!.scrollTop = 0));
  /** Where the card's top is once the hit `q` shows, and that it does. */
  const find = async (q: string, how = "") => {
    await page.fill("#find input", q);
    await page.waitForFunction(([id, back]) => document.querySelector(`.card.found[data-id="${id}"]`)?.classList.contains("turned") === Boolean(back), [ID, q.startsWith("note") ? "back" : ""]);
    await page.waitForFunction(() => !document.querySelector(".turning") && document.querySelector("#find")!.getAnimations().length === 0);
    // the board's spring draws its first frame after the hit is ringed; a native board scrolls, which `still` does not see
    await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))));
    await page.evaluate(() => void delete (window as unknown as { at?: string }).at);
    await page.waitForFunction(() => {
      const w = window as unknown as { at?: string; since: number }, now = JSON.stringify(document.querySelector(".card.found")!.getBoundingClientRect());
      if (now !== w.at) [w.at, w.since] = [now, performance.now()];
      return performance.now() - w.since >= 100;
    });
    const at = await page.evaluate((q) => {
      const walk = document.createTreeWalker(document.querySelector(`.card.found ${q.startsWith("note") ? ".notes" : ".front"}`)!, NodeFilter.SHOW_TEXT), r = document.createRange();
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        const i = n.data.indexOf(q);
        if (i < 0) continue;
        r.setStart(n, i);
        r.setEnd(n, i + q.length);
      }
      const hit = r.getBoundingClientRect(), card = document.querySelector(".card.found")!.getBoundingClientRect(), foot = document.querySelector("#bottom")!.getBoundingClientRect();
      return { hit: { top: hit.top, bottom: hit.bottom, left: hit.left, right: hit.right }, card: card.height, bar: document.querySelector("#find")!.getBoundingClientRect().bottom, foot: Math.min(foot.top, innerHeight), w: innerWidth, top: card.top };
    }, q);
    assert.ok(at.card > at.foot - at.bar, `the card is longer than what shows: ${JSON.stringify(at)}`);
    assert.ok(at.hit.bottom > at.hit.top && at.hit.top >= at.bar && at.hit.bottom <= at.foot && at.hit.left >= 0 && at.hit.right <= at.w, `${q}${how}: ${JSON.stringify(at)}`);
    return at.top;
  };
  await page.click('[data-act="search"]');
  // each on its own, so that one case names every hit out of view
  const missed: string[] = [];
  const finds = (q: string, how?: string) => find(q, how).catch((e: Error) => void missed.push(e.message));
  for (const n of [14, 65, 40, 70]) for (const side of ["line", "note"]) await finds(`${side} ${n}`);
  const from = await finds("line 66");
  const to = await finds("line 65");
  // WebKit's native board settles a pixel off
  if (from !== undefined && to !== undefined) assert.ok(Math.abs(to - from) <= 1, `the board went from ${from} to ${to} for a hit in view`);
  if (where !== "a wide window") {
    await page.setViewportSize({ width: 375, height: 352 });
    for (const q of ["line 65", "note 14", "note 65", "line 14"]) await finds(q, " with the keyboard up");
    await page.setViewportSize({ width: 375, height: 664 });
    await finds("line 40");
    await page.setViewportSize({ width: 375, height: 352 });
    await finds("line 40", " as the keyboard comes");
  }
  assert.deepEqual(missed, []);
}, { ...size, reducedMotion: "no-preference" }));

// Each line's start and, as a word too long for the rest of that line comes between, the start of a wrapped one. A caret
// there can be measured at the end of the line before.
const starts = (row: string, wrap: string, m: number) => Array.from({ length: 41 }, (_, i) => `${row} ${i + 10} ${"m".repeat(m)} ${wrap} ${i + 10}`).join("\n");
for (const engine of ENGINES) for (const zoom of [1, 1.6, 2]) test(`a hit at the start of a line of a tall card is shown whole, on a phone at ${zoom * 100} %, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await doubleClick(page, await middleOf(page, "hiring", ID));
  for (const side of ["front", "notes"]) {
    if (side === "notes") await page.keyboard.press("Tab");
    await page.waitForFunction((side) => document.activeElement?.classList.contains(side), side);
    // typed in a card still turning, Chromium and Firefox scroll its sheet, and what is in it is measured off by that
    await page.waitForFunction(() => !document.querySelector(".turning"));
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(side === "front" ? starts("row", "wrap", 12) : starts("nor", "fold", zoom === 1 ? 18 : 12));
  }
  await ends(page, ID);
  await still(page);
  // a wheel zooms e^(-d / 100) times, for a d up to 25
  await page.evaluate((zoom) => {
    const from = Number(/scale\((.+?)\)/.exec(document.querySelector<HTMLElement>(".world")!.style.transform)![1]);
    for (let left = Math.log(zoom / from) * 100; left > 1e-9; left -= 20) document.querySelector("#board")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -Math.min(20, left), ctrlKey: true, clientX: 195, clientY: 390, bubbles: true, cancelable: true }));
  }, zoom);
  await still(page);
  await page.click('[data-act="search"]');
  const missed: string[] = [];
  // the 30s turn the card, whose faces are drawn up to 12 off as it begins to: of those only that they show
  for (const q of ["row 30", "row 11", "row 40", "wrap 20", "wrap 40", "nor 30", "nor 11", "nor 40", "fold 20", "fold 40"]) {
    await page.fill("#find input", q);
    await page.waitForFunction((back) => document.querySelector(".card.found")?.classList.contains("turned") === back, /nor|fold/.test(q));
    await page.waitForFunction(() => !document.querySelector(".turning") && document.querySelector("#find")!.getAnimations().length === 0);
    await still(page);
    const at = await page.evaluate((q) => {
      const side = document.querySelector(".card.found.turned .notes, .card.found:not(.turned) .front")!, walk = document.createTreeWalker(side, NodeFilter.SHOW_TEXT), r = document.createRange();
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        const i = n.data.indexOf(q);
        if (i < 0) continue;
        r.setStart(n, i);
        r.setEnd(n, i + q.length);
      }
      const hit = r.getBoundingClientRect(), box = document.querySelector(".card.found")!.getBoundingClientRect(), foot = document.querySelector("#bottom")!.getBoundingClientRect().top;
      const zoom = Number(/scale\((.+?)\)/.exec(document.querySelector<HTMLElement>(".world")!.style.transform)![1]);
      return { left: hit.left, right: innerWidth - hit.right, above: hit.top - document.querySelector("#find")!.getBoundingClientRect().bottom, below: foot - hit.bottom, h: hit.height, inset: hit.left - box.left, zoom };
    }, q);
    assert.ok(Math.abs(at.zoom - zoom) < 0.001, `the board is at ${at.zoom}`);
    assert.ok(at.inset < 32 * zoom, `${q} does not start its line: ${JSON.stringify(at)}`);
    if (at.left < -0.5 || at.right < 0 || Math.min(at.above, at.below) < (q.endsWith("30") ? 0 : 40)) missed.push(`${q}: ${JSON.stringify(at)}`);
  }
  assert.deepEqual(missed, []);
}, { viewport: { width: 390, height: 780 }, hasTouch: true }));
