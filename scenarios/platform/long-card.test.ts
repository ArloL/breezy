// A card too tall for a phone's screen, opened by a double tap (#625), in headless Chromium, Firefox and WebKit: its caret
// goes where one tapped, so that the board stays there. A keyboard is a page made shorter, by as much as the phone's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import { readFlight } from "../device.ts";
import { ANDROID, MINI, SAFARI_MINI, type Screen } from "../../web/test/fakes.ts";
import type { Point } from "../../web/types.ts";
import { back, demo, doubleClick, editor, ends, ENGINES, middleOf, still, type Engine } from "./page.ts";

const open = demo();
const ID = "c-hiring";
const text = (lines: number) => Array.from({ length: lines }, (_, i) => `line ${i + 10} of it`).join("\n");

/** The caret's line, and what of the screen shows the board. */
const seen = (page: Page) => page.evaluate(() => {
  const s = getSelection()!, r = document.createRange();
  // the letter before or after the caret, as a caret itself has no box everywhere
  const n = s.focusNode as Text, at = s.focusOffset;
  r.setStart(n, Math.max(0, at - 1));
  r.setEnd(n, Math.max(1, at));
  const line = [...r.getClientRects()].at(-1)!, keys = document.querySelector("#keys")!.getBoundingClientRect();
  return { top: line.top, bottom: line.bottom, from: document.querySelector("#top")!.getBoundingClientRect().bottom, to: keys.height ? keys.top : innerHeight };
});

const inView = (s: Awaited<ReturnType<typeof seen>>, when: string) => assert.ok(s.top >= s.from && s.bottom <= s.to, `the caret's line is out of view ${when}: ${JSON.stringify(s)}`);

/** Gives card `ID` `lines` lines, and leaves the board where its first line shows, or line `top` near the top. */
async function grown(page: Page, lines: number, top = 0) {
  await doubleClick(page, await middleOf(page, "hiring", ID));
  await page.waitForSelector(".card.editing");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text(lines));
  await page.evaluate((id) => getSelection()!.collapse(document.querySelector(`[data-id="${id}"] .front`)!.firstChild!.firstChild, 0), ID);
  await still(page);
  await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))));
  assert.equal(await ends(page, ID), text(lines));
  await back(page);
  if (!top) return;
  const by = await middleOf(page, `line ${top + 10 - 5}`, ID);
  await page.mouse.move(by.x, 300);
  await page.mouse.wheel(0, by.y - 120);
  await page.waitForTimeout(300);
  await still(page);
}

/** The keyboard comes up: the page is as much shorter, and the board shows above its keys bar. */
async function keyboard(page: Page, s: Screen) {
  const height = s.h - s.keyboard;
  await still(page);
  await page.setViewportSize({ width: s.w, height });
  await page.waitForFunction((h) => innerHeight === h && document.querySelector("#keys")!.getBoundingClientRect().bottom <= h, height);
  await still(page);
}

const doubleTap = (engine: Engine, page: Page, p: Point) => new BrowserDevice(engine, page).gesture([[0, "down", [[0, p]]], [40, "up", [[0, p]]], [60, "down", [[0, p]]], [40, "up", [[0, p]]]]);

for (const engine of ENGINES) for (const [phone, s] of [["a Pixel", ANDROID], ["an iPhone 13 mini", MINI]] as const) {
  const options = { hasTouch: true, viewport: { width: s.w, height: s.h } };
  // 18 lines fit until the keyboard is up
  for (const lines of [40, 18]) {
    test(`a double tap near the top of a card of ${lines} lines leaves the caret and the board there, on ${phone}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await grown(page, lines);
    const p = await middleOf(page, "line 13", ID);
    await doubleTap(engine, page, p);
    await page.waitForSelector(".card.editing");
    await keyboard(page, s);
    const now = await seen(page), { at } = (await editor(page))!;
    assert.equal(text(lines).slice(0, at).split("\n").length - 1, 3, `the caret is not in the line tapped, but at ${at}`);
    inView(now, "once the keyboard is up");
    // one that fits until then shows whole first; the board zooms from 75 % to 100 %
    if (lines === 40) assert.ok(Math.abs((now.top + now.bottom) / 2 - p.y) < 2, `the line went from ${p.y} to ${(now.top + now.bottom) / 2}`);
    await page.keyboard.press("End");
    await page.keyboard.insertText("\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12");
    await still(page);
    inView(await seen(page), "as one types");
  }, options));
  }

  test(`a double tap far down a card of 40 lines leaves the line under the finger, on ${phone}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await grown(page, 40, 30);
    const p = await middleOf(page, "line 38", ID);
    assert.ok(p.y > 80 && p.y < 260, `the line is at ${p.y}`);
    await doubleTap(engine, page, p);
    await page.waitForSelector(".card.editing");
    await keyboard(page, s);
    const now = await seen(page);
    assert.equal(text(40).slice(0, (await editor(page))!.at).split("\n").length - 1, 28);
    assert.ok(Math.abs((now.top + now.bottom) / 2 - p.y) < 2, `the line went from ${p.y} to ${(now.top + now.bottom) / 2}`);
  }, options));

  test(`a double tap on a card that fits above the keyboard puts the caret at its end, on ${phone}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await grown(page, 4);
    await doubleTap(engine, page, await middleOf(page, "line 11", ID));
    await page.waitForSelector(".card.editing");
    await keyboard(page, s);
    assert.equal((await editor(page))!.at, text(4).length);
    inView(await seen(page), "once the keyboard is up");
  }, options));
}

for (const engine of ENGINES) test(`a double tap near the top of a card's long notes leaves the caret and the line there, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const notes = `[data-id="${ID}"] .notes`;
  await doubleClick(page, await middleOf(page, "hiring", ID));
  await page.waitForSelector(".card.editing");
  await page.keyboard.press("Tab");
  await page.waitForFunction((q) => document.activeElement === document.querySelector(q), notes);
  await page.keyboard.insertText(text(40));
  await page.evaluate((q) => getSelection()!.collapse(document.querySelector(q)!.firstChild, 0), notes);
  await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))));
  await still(page);
  await page.keyboard.press("Escape");
  // its text moves by up to 12 pt while the card turns
  await page.waitForSelector(".card.turned:not(.turning, .editing)");
  await back(page);
  const p = await page.evaluate(([q, at]) => {
    const r = document.createRange(), n = document.querySelector(q)!.firstChild!;
    r.setStart(n, at);
    r.setEnd(n, at + 7);
    const b = r.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }, [notes, text(3).length + 1] as const);
  await doubleTap(engine, page, p);
  await page.waitForSelector(".card.editing");
  await keyboard(page, MINI);
  const now = await seen(page), { at, kind } = (await editor(page))!;
  assert.deepEqual([kind, text(40).slice(0, at).split("\n").length - 1], ["notes", 3]);
  assert.ok(Math.abs((now.top + now.bottom) / 2 - p.y) < 2, `the line went from ${p.y} to ${(now.top + now.bottom) / 2}`);
}, { hasTouch: true, viewport: { width: MINI.w, height: MINI.h } }));

// iOS Safari's keyboard over a card low on the screen, as an iPhone 13 mini's recording has it (run 52438100215): the page
// is shorter, then, some 120 ms on, drawn 312 pt further up, and the visual viewport says so only 260 ms after that
for (const engine of ENGINES) test(`a card that fits keeps its caret at the end while iOS scrolls the page under its keyboard, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await grown(page, 4);
  await doubleTap(engine, page, await middleOf(page, "line 11", ID));
  await page.waitForSelector(".card.editing");
  await keyboard(page, SAFARI_MINI);
  await page.evaluate((by) => {
    document.body.style.translate = `0 ${-by}px`;
    Object.defineProperty(visualViewport!, "pageTop", { configurable: true, get: () => scrollY - by });
    visualViewport!.dispatchEvent(new Event("scroll"));
  }, SAFARI_MINI.keyboard);
  assert.equal((await editor(page))!.at, text(4).length);
  const reveals = (await page.evaluate(readFlight))!.entries.filter((e) => e[1] === "decision" && e[2] === "reveal").map((e) => e[3]!.why);
  assert.ok(!reveals.includes("too tall"), `revealed as ${reveals.join(", ")}`);
}, { hasTouch: true, viewport: { width: SAFARI_MINI.w, height: SAFARI_MINI.h } }));

for (const engine of ENGINES) test(`a point is counted from the board's top, which iOS scrolls up under its keyboard, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await grown(page, 18);
  await doubleClick(page, await middleOf(page, "line 13", ID));
  await page.waitForSelector(".card.editing");
  await still(page);
  await page.evaluate(() => { document.querySelector<HTMLElement>("#board")!.style.translate = "0 -60px"; });
  const p = await middleOf(page, "line 13", ID);
  const at = await page.evaluate(async ([id, x, y]) => {
    const { DomField } = await import("/field.js" as string) as typeof import("../../web/field.ts");
    return new DomField(document.querySelector<HTMLElement>(`[data-id="${id}"] .front`)!, "front").offsetAt({ x, y });
  }, [ID, p.x, p.y + 60] as const);
  assert.equal(text(18).slice(0, at!).split("\n").length - 1, 3);
}));

for (const engine of ENGINES) test(`a double tap on a tall card puts the caret in the line tapped while the page is scrolled up under a keyboard, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await grown(page, 40);
  await page.evaluate(() => void (document.body.style.top = "-60px"));
  const p = await middleOf(page, "line 23", ID);
  await doubleTap(engine, page, p);
  await page.waitForSelector(".card.editing");
  await still(page);
  assert.equal(text(40).slice(0, (await editor(page))!.at).split("\n").length - 1, 13);
}, { hasTouch: true, viewport: { width: MINI.w, height: MINI.h } }));

for (const engine of ENGINES) test(`a mouse's double-click on a card too tall puts the caret at its end, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await grown(page, 40);
  await doubleClick(page, await middleOf(page, "line 13", ID));
  await page.waitForSelector(".card.editing");
  await still(page);
  assert.equal((await editor(page))!.at, text(40).length);
}));

for (const engine of ENGINES) test(`a finger scrolls the text one writes in to its last line and its first, and a key brings the caret's line back, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await grown(page, 40);
  await doubleTap(engine, page, await middleOf(page, "line 13", ID));
  await page.waitForSelector(".card.editing");
  await keyboard(page, ANDROID);
  const device = new BrowserDevice(engine, page), { at } = (await editor(page))!, x = (await middleOf(page, "line 13", ID)).x + 60;
  const swipe = async (from: number, to: number) => {
    const steps = 6, y = (i: number) => from + ((to - from) * i) / steps;
    await device.gesture([[0, "down", [[0, { x, y: from }]]], ...Array.from({ length: steps }, (_, i): [number, "move", [number, Point][]] => [16, "move", [[0, { x, y: y(i + 1) }]]]), [16, "up", [[0, { x, y: to }]]]]);
  };
  const shows = async (line: string) => {
    const { y } = await middleOf(page, line, ID), { from, to } = await seen(page);
    return y > from && y < to;
  };
  assert.ok(!(await shows("line 49")));
  const { y } = await middleOf(page, "line 20", ID);
  await swipe(300, 200);
  await still(page);
  assert.ok(Math.abs((await middleOf(page, "line 20", ID)).y - (y - 100)) < 2, "the text did not follow the finger");
  for (let i = 0; i < 6; i++) await swipe(320, 80);
  await still(page);
  assert.ok(await shows("line 49"), "the last line is out of sight");
  for (let i = 0; i < 7; i++) await swipe(80, 320);
  await still(page);
  assert.ok(await shows("line 10"), "the first line is out of sight");
  assert.equal((await editor(page))!.at, at, "the caret moved");
  for (let i = 0; i < 6; i++) await swipe(320, 80);
  await page.keyboard.insertText("x");
  await still(page);
  assert.equal((await editor(page))!.at, at + 1);
  inView(await seen(page), "after a key");
}, { hasTouch: true, viewport: { width: ANDROID.w, height: ANDROID.h } }));

for (const engine of ENGINES) test(`a swipe begun on the caret or just beside it scrolls the text one writes in, a selection's end does not, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await grown(page, 40);
  await doubleTap(engine, page, await middleOf(page, "line 13", ID));
  await page.waitForSelector(".card.editing");
  await keyboard(page, MINI);
  const device = new BrowserDevice(engine, page), { at } = (await editor(page))!;
  /** Where the caret or the selection's end is drawn, in the middle of its line. */
  const mark = () => page.evaluate(() => {
    const s = getSelection()!, r = s.getRangeAt(0).cloneRange(), n = s.focusNode as Text;
    // a caret itself has no box everywhere
    if (s.isCollapsed) r.setStart(n, s.focusOffset - 1);
    const b = [...r.getClientRects()].at(-1)!;
    return { x: b.right, y: b.y + b.height / 2 };
  });
  /** How far the text went as a finger moved up by 60 pt from `by` beside the mark. */
  const swipe = async (by: Point) => {
    const m = await mark(), x = m.x + by.x, y = m.y + by.y;
    await device.gesture([[0, "down", [[0, { x, y }]]], ...[1, 2, 3, 4, 5].map((i): [number, "move", [number, Point][]] => [16, "move", [[0, { x, y: y - 12 * i }]]]), [16, "up", [[0, { x, y: y - 60 }]]]]);
    await still(page);
    return Math.round(m.y - (await mark()).y);
  };
  const back = async () => {
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await still(page);
  };
  for (const by of [{ x: 0, y: 0 }, { x: 10, y: 20 }]) {
    await page.waitForTimeout(400);
    assert.equal(await swipe(by), 60, `from ${by.x}, ${by.y} beside the caret`);
    assert.equal((await editor(page))!.at, at, "the caret moved");
    await back();
  }
  // a finger iOS takes over: the page hears of its coming down, and of its end only as the next one comes
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const e = document.activeElement!, b = e.getBoundingClientRect();
    e.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", pointerId: 99, clientX: b.x + 10, clientY: 200 }));
    e.dispatchEvent(new Event("touchend", { bubbles: true }));
  });
  assert.equal(await swipe({ x: 0, y: 0 }), 60, "after a finger taken over");
  await back();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  await still(page);
  await page.waitForTimeout(400);
  const moved = await swipe({ x: 0, y: 0 });
  // where iOS has the page's finger drag the selection's end
  if (await page.evaluate(() => /Mac|iPhone/.test(navigator.userAgent))) assert.equal(moved, 0, "the text scrolled from the selection's end");
}, { hasTouch: true, viewport: { width: MINI.w, height: MINI.h } }));
