// A search hit that a loose card covers (#549), in headless Chromium, Firefox and WebKit: while it is the hit it is drawn
// over the others, on this page alone: the order the board has, what is stored and the undo steps are as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, doubleClick, ENGINES, ends, middleOf, press, still } from "./page.ts";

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
  // the bar comes in moving, on a board that stays; the board's own way there would take a second more
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("Escape");
  await page.waitForSelector("#find", { state: "hidden" });
  await page.click('[data-act="search"]');
  await inSight("opened again");
}, size));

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

/** Once the hit's card, turned if it must, has stood still for 100 ms. */
async function rested(page: Page) {
  await page.waitForFunction(() => !document.querySelector(".turning") && document.querySelector("#find")!.getAnimations().length === 0);
  // the board's spring draws its first frame after the hit is ringed
  await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))));
  await page.evaluate(() => void delete (window as unknown as { at?: string }).at);
  await page.waitForFunction(() => {
    const w = window as unknown as { at?: string; since: number }, now = JSON.stringify(document.querySelector(".card.found")!.getBoundingClientRect());
    if (now !== w.at) [w.at, w.since] = [now, performance.now()];
    return performance.now() - w.since >= 100;
  });
}

// 61 lines, every third of which wraps, on both sides of a card. The page made shorter stands in for a phone's keyboard.
const ID = "c-hiring", LONG = Array.from({ length: 61 }, (_, i) => `line ${i + 10} of it${i % 3 ? "" : ", which goes on for longer than the card is wide"}`).join("\n");
const SIZES = { "a wide window": { viewport: { width: 1600, height: 1000 } }, "an iPhone 13 mini": { viewport: { width: 375, height: 664 }, hasTouch: true } };
// a wide window differs from a phone's in no more than what fits, so that one browser does for it
const VIEWS = [["chromium", "a wide window", "camera"], ...ENGINES.flatMap((e) => ["camera", "native"].map((pan) => [e, "an iPhone 13 mini", pan] as const))] as const;
for (const [engine, where, pan] of VIEWS) test(`a search shows its hit wherever it is in a card longer than the window, on its front and its back, on ${where}, panning ${pan}, in ${engine}`, () => open(engine, `?demo&pan=${pan}`, async (page) => {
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
    await rested(page);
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
  await finds("line 65");
  // the board and the card's turn move for this one; the rest come at once, which is a second quicker each
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await finds("note 14");
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const q of ["line 14", "line 40", "note 70", "note 40"]) await finds(q);
  const from = await finds("line 66");
  const to = await finds("line 65");
  // WebKit's native board settles a pixel off
  if (from !== undefined && to !== undefined) assert.ok(Math.abs(to - from) <= 1, `the board went from ${from} to ${to} for a hit in view`);
  if (where !== "a wide window") {
    await page.setViewportSize({ width: 375, height: 352 });
    for (const q of ["note 14", "note 65", "line 14"]) await finds(q, " with the keyboard up");
    await page.setViewportSize({ width: 375, height: 664 });
    await finds("line 40");
    await page.setViewportSize({ width: 375, height: 352 });
    await finds("line 40", " as the keyboard comes");
  }
  assert.deepEqual(missed, []);
}, SIZES[where]));

// Zoomed past about 149 % a phone's window is narrower than a card, and a hit at a line's start was cut off at the left: a
// caret there may be measured at the end of the line before, after a line break in Firefox, and at a wrap in Chromium too.
const WORDS = Array.from({ length: 40 }, (_, i) => Array.from({ length: 9 }, (_, j) => `w${i + 10}${"abcdefghi"[j]}`).join(" ")).join("\n");
for (const engine of ENGINES) test(`a search shows a hit at a line's start and at a wrap, on either side of a long card at any zoom, and pans no more than it must, in ${engine}`, () => open(engine, "?demo&pan=camera", async (page) => {
  await doubleClick(page, await middleOf(page, "hiring", ID));
  for (const side of ["front", "notes"]) {
    if (side === "notes") await page.keyboard.press("Tab");
    await page.waitForFunction((side) => document.activeElement?.classList.contains(side), side);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(side === "front" ? WORDS : WORDS.replaceAll("w", "n"));
    await still(page);
  }
  await ends(page, ID);
  await page.waitForFunction(() => !document.querySelector(".turning"));
  await page.evaluate(() => void (document.querySelector("#board")!.scrollTop = 0));
  /** Each word's box on the side that shows, what shows of the board, and the zoom. */
  const look = () => page.evaluate((id) => {
    const card = document.querySelector<HTMLElement>(`[data-id="${id}"]`)!, box = card.getBoundingClientRect(), words: Record<string, { x: number; y: number; w: number; h: number }> = {};
    const walk = document.createTreeWalker(card.querySelector(card.classList.contains("turned") ? ".notes" : ".front")!, NodeFilter.SHOW_TEXT), r = document.createRange();
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) for (const m of n.data.matchAll(/\w+/g)) {
      r.setStart(n, m.index);
      r.setEnd(n, m.index + m[0].length);
      const { x, y, width: w, height: h } = r.getBoundingClientRect();
      words[m[0]] = { x, y, w, h };
    }
    return { words, zoom: box.width / card.offsetWidth, x: box.x, y: box.y, bar: document.querySelector("#find")!.getBoundingClientRect().bottom, foot: document.querySelector("#bottom")!.getBoundingClientRect().top };
  }, ID);
  const find = async (q: string) => {
    await page.fill("#find input", q);
    await page.waitForFunction(([id, back]) => document.querySelector(`.card.found[data-id="${id}"]`)?.classList.contains("turned") === Boolean(back), [ID, q.startsWith("n") ? "back" : ""]);
    await rested(page);
    const s = await look(), h = s.words[q]!;
    if (h.x < 0 || h.x + h.w > 390 || h.y < s.bar || h.y + h.h > s.foot - 16) missed.push(`${q} at ${s.zoom}: ${JSON.stringify({ ...h, bar: s.bar, foot: s.foot })}`);
    return s;
  };
  await page.click('[data-act="search"]');
  const missed: string[] = [];
  for (const zoom of [1, 2]) {
    for (let now = (await look()).zoom; Math.abs(now / zoom - 1) > 0.001; now = (await look()).zoom) {
      await page.evaluate((deltaY) => void document.querySelector("#board")!.dispatchEvent(new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: 195, clientY: 400, bubbles: true, cancelable: true })), -Math.max(-5, Math.min(5, Math.log(zoom / now) * 100)));
      await page.evaluate(() => new Promise((f) => requestAnimationFrame(f)));
    }
    for (const side of ["w", "n"]) {
      const { words } = await find(`${side}10a`), names = Object.keys(words), left = Math.min(...names.map((n) => words[n]!.x));
      const starts = names.filter((n) => words[n]!.x - left < 1), wraps = starts.filter((n) => !n.endsWith("a"));
      assert.ok(wraps.length > 10, `${wraps.length} lines wrap`);
      for (const q of [`${side}40a`, wraps[4]!]) await find(q);
      // turned for a word on the other side, as it moves; the rest at once, which is a second quicker each
      const from = await find(`${side}30a`), other = side === "w" ? "n" : "w";
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const to = await find(`${other}30a`), was = to.words[`${other}30a`]!.y - to.y + from.y;
      const least = Math.max(0, from.bar + 48 - was, was + to.words[`${other}30a`]!.h - (from.foot - 48));
      if (Math.abs(to.y - from.y) > least + 2) missed.push(`turned from ${side} at ${zoom} the board went ${to.y - from.y}, ${least} needed`);
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
  }
  assert.deepEqual(missed, []);
}, { viewport: { width: 390, height: 780 }, hasTouch: true }));

// as iOS scrolls the page under its keyboard, which no headless browser has, and the page made shorter for the keyboard
for (const engine of ENGINES) for (const pan of ["camera", "native"]) test(`a search shows its hit in a long card while the page is scrolled up under its keyboard, panning ${pan}, in ${engine}`, () => open(engine, `?demo&pan=${pan}`, async (page) => {
  await doubleClick(page, await middleOf(page, "hiring", ID));
  await page.waitForFunction(() => document.activeElement?.classList.contains("front"));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(LONG);
  await still(page);
  await ends(page, ID);
  await page.evaluate(() => void (document.querySelector("#board")!.scrollTop = 0));
  await page.click('[data-act="search"]');
  await page.setViewportSize({ width: 375, height: 352 });
  await page.evaluate(() => void (document.body.style.top = "-150px"));
  const missed: string[] = [];
  for (const q of ["line 65", "line 14", "line 40"]) {
    await page.fill("#find input", q);
    await page.waitForFunction((id) => document.querySelector(`.card.found[data-id="${id}"]`), ID);
    await rested(page);
    const { y } = await middleOf(page, q, ID), [bar, foot] = await page.evaluate(() => [document.querySelector("#find")!.getBoundingClientRect().bottom, Math.min(document.querySelector("#bottom")!.getBoundingClientRect().top, innerHeight)]);
    if (y < bar! + 6 || y > foot! - 6) missed.push(`${q} is at ${y}, between ${bar} and ${foot}`);
  }
  assert.deepEqual(missed, []);
}, { ...SIZES["an iPhone 13 mini"] }));

// F8: with no match only a small grey 0 said so, the last match's card stayed turned, and the arrows looked usable.
const MINI = { viewport: { width: 375, height: 664 }, hasTouch: true };

/** Find's line saying nothing matches, and whether each arrow is off. */
const none = (page: Page) => page.evaluate(() => [
  document.querySelector("#find-none")?.textContent,
  ...["prev", "next"].map((act) => document.querySelector<HTMLButtonElement>(`#find [data-act="${act}"]`)!.disabled),
]);
const nothing = (q: string) => [`No card or lane has “${q}”.`, true, true];

for (const engine of ENGINES) test(`Find says in words when nothing matches, its arrows off, in ${engine}`, () => open(engine, "?demo", async (page) => {
  assert.equal(await page.getAttribute("#find-none", "role"), "status");
  await page.click('[data-act="search"]');
  await page.waitForFunction(() => document.querySelector("#find")!.getAnimations().length === 0);
  assert.deepEqual(await none(page), ["", true, true], "nothing typed");
  await page.keyboard.type("  piano ");
  assert.deepEqual(await none(page), nothing("piano"));
  const at = await page.evaluate(() => {
    const line = document.querySelector("#find-none")!, r = line.getBoundingClientRect();
    return { top: r.top, bar: document.querySelector("#find")!.getBoundingClientRect().bottom, opacity: getComputedStyle(line).opacity, over: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)!.closest("#find-none, #board")?.id };
  });
  assert.ok(at.top >= at.bar && at.opacity === "1" && at.over === "board", JSON.stringify(at));
  // a press on an arrow that is off leaves the field its keyboard
  const arrow = (await page.locator('#find [data-act="next"]').boundingBox())!;
  await page.mouse.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
  assert.equal(await page.evaluate(() => document.activeElement?.matches("#find input")), true, "the field lost the keyboard");

  const long = `<b>${"piano".repeat(30)}</b>`;
  await page.fill("#find input", long);
  assert.deepEqual(await none(page), nothing(long));
  const box = (await page.locator("#find-none").boundingBox())!;
  assert.ok(box.x >= 12 && box.x + box.width <= 363 && box.height < 48, JSON.stringify(box));
  assert.equal(await page.locator("#find-none b").count(), 0);

  await page.fill("#find input", "goals");
  assert.deepEqual(await none(page), ["", false, false], "a match");
  await page.fill("#find input", "piano");
  await page.click('[data-act="clear-find"]');
  assert.deepEqual(await none(page), ["", true, true], "cleared");
  await page.keyboard.type("piano");
  await page.click('[data-act="close-find"]');
  assert.equal(await page.textContent("#find-none"), "", "closed");
  await press(page, "Meta+f");
  assert.deepEqual(await none(page), nothing("piano"), "opened again on the same search");
}, MINI));

for (const engine of ENGINES) test(`the card Find turned turns back when nothing matches, and stays turned on Cancel with a match, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const turned = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".card.turned[data-id]")].map((c) => c.dataset.id));
  await page.click('[data-act="search"]');
  await page.keyboard.type("Lisbon");
  await page.waitForSelector('.card.turned[data-id="c-offsite"]');
  await page.keyboard.type("x");
  await page.waitForFunction(() => !document.querySelector(".card.turned[data-id], .turning"));
  await page.keyboard.press("Backspace");
  await page.waitForSelector('.card.turned[data-id="c-offsite"]');
  await still(page);
  const where = () => page.evaluate(() => document.querySelector<HTMLElement>(".world")!.style.transform), from = await where();
  await page.click('[data-act="close-find"]');
  await page.waitForSelector("#find", { state: "hidden" });
  assert.deepEqual([await turned(), await where()], [["c-offsite"], from]);
}, MINI));

for (const engine of ENGINES) test(`after Esc in Find ⌫ takes the card found, and after Cancel nothing, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const cards = () => page.locator(".cards > .card").count(), all = await cards();
  const find = async () => {
    await page.click('[data-act="search"]');
    await page.fill("#find input", "Arrows between");
    await page.waitForSelector(`.card.found[data-id="${LOWER}"]`);
  };
  await find();
  await page.click('[data-act="close-find"]');
  await page.waitForSelector("#find", { state: "hidden" });
  await page.keyboard.press("Backspace");
  assert.equal(await cards(), all);
  await find();
  await page.keyboard.press("Escape");
  await page.waitForSelector("#find", { state: "hidden" });
  await page.keyboard.press("Backspace");
  await page.waitForSelector(`.cards > .card[data-id="${LOWER}"]`, { state: "detached" });
}));

for (const engine of ENGINES) test(`Find's count, line and arrows follow the board while the view stays, in ${engine}`, () => open(engine, "?demo&pan=camera", async (page) => {
  const bar = () => page.evaluate(() => ({
    count: document.querySelector("#find .count")!.textContent,
    none: Boolean(document.querySelector("#find-none")!.textContent),
    off: document.querySelector<HTMLButtonElement>('#find [data-act="next"]')!.disabled,
  }));
  const view = () => page.evaluate(() => ({ world: document.querySelector<HTMLElement>(".world")!.style.transform, turned: [...document.querySelectorAll<HTMLElement>(".card.turned")].map((e) => e.dataset.id) }));
  const found = () => page.evaluate(() => document.querySelector<HTMLElement>(".card.found")?.dataset.id);
  await page.click('[data-act="search"]');
  await page.keyboard.type("zebra");
  assert.deepEqual(await bar(), { count: "0", none: true, off: true });
  await still(page);
  const before = await view();
  await doubleClick(page, { x: 900, y: 650 });
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  await page.keyboard.type("zebra");
  const id = await page.evaluate(() => document.querySelector<HTMLElement>(".card.editing")!.dataset.id!);
  await ends(page, id);
  assert.deepEqual(await bar(), { count: "1", none: false, off: false }, "a card added");
  await press(page, "Meta+z");
  assert.deepEqual(await bar(), { count: "0", none: true, off: true }, "its adding undone");
  await press(page, "Meta+Shift+z");
  assert.deepEqual(await bar(), { count: "1", none: false, off: false }, "and redone");
  assert.deepEqual(await view(), before);

  // on three cards of the sample, and no other
  await page.fill("#find input", "be");
  await page.click('#find [data-act="next"]');
  assert.equal((await bar()).count, "2/3");
  await still(page);
  const shown = (await found())!;
  const box = (await page.locator(`[data-id="${shown}"]`).boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + 10);
  await still(page);
  const then = await view();
  await press(page, "Backspace");
  await page.waitForSelector(`[data-id="${shown}"]`, { state: "detached" });
  await still(page);
  assert.equal((await bar()).count, "2", "the match on show deleted");
  assert.equal(await found(), undefined);
  assert.deepEqual(await view(), then);
  await page.click('#find [data-act="next"]');
  assert.equal((await bar()).count, "2/2", "on to the one after it");
  await still(page);
  const next = await found();
  assert.equal(next, "c-rams");
  await press(page, "Meta+z");
  await page.waitForSelector(`[data-id="${shown}"]`);
  assert.equal((await bar()).count, "3/3", "the match on show stays it, the deleted one before it");
  assert.equal(await found(), next);
}));

/** What is marked on the faces that show: each mark's card and the text over it, and whether it is the one on show. */
const marks = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".front, .heading, .notes, .title")].flatMap((el) => {
  const box = el.getBoundingClientRect(), by = box.width / el.offsetWidth, { backgroundImage: image, backgroundPosition: at, backgroundSize: size } = el.style;
  if (!image || !box.width) return [];
  const chars: { c: string; r: DOMRect }[] = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) for (let i = 0; i < n.length; i++) {
    range.setStart(n, i);
    range.setEnd(n, i + 1);
    chars.push({ c: n.data[i]!, r: range.getBoundingClientRect() });
  }
  return image.split(/,\s*(?=linear-gradient)/).map((layer, i) => {
    const [x, y] = at.split(", ")[i]!.split(" ").map(parseFloat), [w, h] = size.split(", ")[i]!.split(" ").map(parseFloat);
    const under = chars.filter(({ r }) => {
      const cx = (r.x + r.width / 2 - box.x) / by, cy = (r.y + r.height / 2 - box.y) / by;
      return cx > x! && cx < x! + w! && cy > y! && cy < y! + h!;
    }).map(({ c }) => c).join("");
    return `${el.closest<HTMLElement>("[data-id]")!.dataset.id} ${under}${layer.includes("shown") ? " shown" : ""}`;
  });
}).sort());

for (const engine of ENGINES) test(`Find marks each place its text stands in, the one on show apart, and goes place by place, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const count = () => page.textContent("#find .count"), card = page.locator(`[data-id="${LOWER}"]`);
  const heights = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > .card")].map((e) => [e.offsetHeight, e.querySelector<HTMLElement>(".front")!.scrollHeight]));
  await doubleClick(page, await middleOf(page, "Arrows", LOWER));
  await page.waitForSelector(".card.editing");
  await press(page, "Meta+a");
  await page.keyboard.insertText("Zebra, zebra\nand a ZEBRA");
  await ends(page, LOWER);
  await still(page);
  const before = await heights();
  await page.click('[data-act="search"]');
  await page.keyboard.type("zebra");
  await page.waitForSelector(".card.found");
  await still(page);
  assert.equal(await count(), "1/3");
  assert.deepEqual(await marks(page), [`${LOWER} ZEBRA`, `${LOWER} Zebra shown`, `${LOWER} zebra`]);
  assert.deepEqual(await heights(), before);
  const painted = await card.screenshot();
  await page.keyboard.press("Enter");
  assert.equal(await count(), "2/3");
  await still(page);
  assert.deepEqual(await marks(page), [`${LOWER} ZEBRA`, `${LOWER} Zebra`, `${LOWER} zebra shown`]);
  assert.notDeepEqual(await card.screenshot(), painted, "the mark on show is drawn elsewhere");
  // what is being written is not marked
  await doubleClick(page, await middleOf(page, "and", LOWER));
  await page.waitForSelector(".card.editing");
  await still(page);
  assert.deepEqual(await marks(page), []);
  await ends(page, LOWER);
  await page.click('[data-act="close-find"]');
  await page.waitForSelector("#find", { state: "hidden" });
  await still(page);
  assert.deepEqual(await marks(page), []);
}));

for (const engine of ENGINES) test(`a mark on a card's back stays on its word as the back widens, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await press(page, "Meta+0");
  await still(page);
  await page.click('[data-act="search"]');
  await page.keyboard.type("possible");
  await page.waitForSelector(".card.turned");
  await still(page);
  await page.waitForFunction(() => !document.querySelector(".turning"));
  // the width eases, and the text wraps only on the way
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 600, height: 700 });
  await page.waitForFunction(() => parseFloat(document.querySelector<HTMLElement>(".card.turned")!.style.width) > 400 && document.getAnimations().length === 0);
  await still(page);
  assert.deepEqual(await marks(page), ["c-rams possible shown"]);
}, { viewport: { width: 320, height: 700 } }));
