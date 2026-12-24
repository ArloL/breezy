// Links in a card's text (web/links.ts), in headless Chromium, Firefox and WebKit: where they are drawn, what opens, and
// that a card with one is drawn as without. No page is loaded: every address but the app's is answered here.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { CARD, demo, doubleClick, editor, ENGINES, ends, middleOf, press, still, TEXT } from "./page.ts";

const open = demo();
const LINK = "https://example.invalid/a/long/enough/address/to-wrap-onto-a-second-line";
const WITH = `${TEXT}\nSee ${LINK}.`;

const LAST = "https://example.invalid/last";

/** Has the demo's open card hold a link, and answers what the page opens. The function given back waits for `expected`
 * tabs, each however late the browser tells of it, and gives all that opened since it was last asked: a tab the page opens
 * itself, 300 ms and a frame later by its own clock, comes after them. */
async function linked(page: Page) {
  const tabs: Page[] = [];
  await page.context().route(/example\.invalid/, (r) => r.fulfill({ contentType: "text/html", body: "" }));
  page.context().on("page", (p) => tabs.push(p));
  const next = async () => {
    if (!tabs.length) await page.context().waitForEvent("page", { timeout: 10_000 });
    const p = tabs.shift()!;
    await p.waitForURL(/example\.invalid/, { timeout: 10_000 });
    const tab = { url: p.url(), ...await p.evaluate(() => ({ opener: !!opener, referrer: document.referrer })) };
    await p.close();
    return tab;
  };
  await page.keyboard.type(`\nSee ${LINK}.`);
  const editing = await page.evaluate(() => document.querySelectorAll(".link").length);
  assert.equal(await ends(page), WITH);
  assert.equal(editing, 0, "no link in an open editor");
  return async (expected = 0) => {
    const opened: Awaited<ReturnType<typeof next>>[] = [];
    while (opened.length < expected) opened.push(await next());
    await page.evaluate((url) => void setTimeout(() => requestAnimationFrame(() => window.open(url, "_blank", "noopener,noreferrer")), 300), LAST);
    for (let tab = await next(); tab.url !== LAST; tab = await next()) opened.push(tab);
    return opened;
  };
}
const selection = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".card.selected")].map((c) => c.dataset.id));
const cursor = (page: Page) => page.evaluate(() => getComputedStyle(document.getElementById("board")!).cursor);

for (const engine of ENGINES) {
  for (const pan of ["camera", "native"]) test(`a click on a link opens it in a tab that knows nothing of the board, and a drag moves the card, panning ${pan}, in ${engine}`, () => open(engine, `?demo=edit&pan=${pan}`, async (page) => {
    const opened = await linked(page), at = await middleOf(page, "second-line"), other = await middleOf(page, "See");
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".link")].map((l) => l.textContent)), [LINK]);
    await page.mouse.move(at.x, at.y);
    assert.equal(await cursor(page), "pointer");
    await page.mouse.click(at.x, at.y, { button: "right" });
    await page.mouse.move(other.x, other.y);
    assert.notEqual(await cursor(page), "pointer");
    await page.mouse.click(other.x, other.y);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 200, at.y + 300, { steps: 5 });
    await page.mouse.up();
    assert.deepEqual(await opened(), []);
    const moved = await middleOf(page, "second-line");
    assert.ok(moved.x > at.x + 100, `the card stayed at ${at.x}, ${moved.x}`);
    await page.mouse.click(moved.x, moved.y);
    assert.deepEqual(await opened(1), [{ url: LINK, opener: false, referrer: "" }]);
    assert.deepEqual(await selection(page), [CARD]);
  }));

  test(`a double-click beside a link edits the card's text as it was, a click in it setting the caret, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    const opened = await linked(page);
    await doubleClick(page, await middleOf(page, "See"));
    assert.deepEqual(await editor(page), { text: WITH, at: WITH.length, kind: "front", editing: true });
    const at = await middleOf(page, "second-line");
    await page.mouse.click(at.x, at.y);
    const caret = (await editor(page)).at!;
    assert.ok(caret > WITH.indexOf("second-line") && caret < WITH.length - 1, `the caret is at ${caret}`);
    assert.deepEqual(await opened(), []);
  }));

  test(`a link takes no more room than its text, and another's caret stands where it would without, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await linked(page);
    const boxes = await page.evaluate(() => {
      const front = document.querySelector<HTMLElement>(".front:has(.link)")!, plain = front.cloneNode(true) as HTMLElement;
      for (const l of plain.querySelectorAll(".link")) l.replaceWith(l.textContent!);
      front.after(plain);
      return [front, plain].map((e) => [e.offsetWidth, e.offsetHeight]);
    });
    assert.deepEqual(boxes[0], boxes[1]);
    const carets = await page.evaluate(async (id) => {
      const { View } = (await import("/view.js" as string)) as typeof import("../../web/view.ts");
      const el = document.querySelector<HTMLElement>(`[data-id="${id}"]`)!, front = el.querySelector(".front")!;
      front.nextElementSibling!.remove();
      const all = () => Array.from({ length: front.textContent!.length + 1 }, (_, at) => {
        const r = View.prototype.caretRect.call({ els: new Map([[id, { el }]]), state: { turned: null }, cam: { x: 0, y: 0, zoom: 1 } } as never, id, false, at)!;
        return [r.x, r.y, r.h].map(Math.round);
      });
      // every box of the text as it is drawn, unrounded
      const boxes = () => {
        const range = document.createRange();
        range.selectNodeContents(front);
        return [...range.getClientRects()].map((r) => [r.x, r.y, r.width, r.height].join());
      };
      const spans = [...front.querySelectorAll(".link")], r = spans[0]!.getClientRects()[0]!, link = [r.x, r.y, r.height].map(Math.round);
      const links = all(), drawn = boxes();
      // the text split where the link splits it, so that only the link's own style can move it
      for (const l of spans) l.removeAttribute("class");
      const unstyled = boxes();
      for (const l of spans) l.replaceWith(l.textContent!);
      front.normalize();
      return { texts: [links, all()], link, drawn, unstyled };
    }, CARD);
    assert.deepEqual(carets.drawn, carets.unstyled);
    // WebKit answers a caret in whole pixels, counted from where its run of text starts, which a link's end moves: each is
    // within a pixel of its glyph, so two of the same one are at most 1 apart. Measured with DejaVu Sans on Ubuntu 26.04,
    // where the period after this link was drawn at the same 210.75 either way, its caret at 210 and 211
    const near = engine === "webkit" ? 1 : 0;
    const apart = (a: number[], b: number[]) => Math.abs(a[0]! - b[0]!) > near || a[1] !== b[1] || a[2] !== b[2];
    // where the link starts a line of its own, Chromium puts the text's caret at the end of the line above
    const at = WITH.indexOf(LINK), [start] = carets.texts[0]!.splice(at, 1);
    carets.texts[1]!.splice(at, 1);
    assert.equal(carets.texts[0]!.length, carets.texts[1]!.length);
    assert.deepEqual(carets.texts[0]!.flatMap((c, i) => apart(c, carets.texts[1]![i]!) ? [{ i, linked: c, plain: carets.texts[1]![i] }] : []), []);
    assert.ok(!apart(start!, carets.link), `the caret before the link is at ${start}, its start at ${carets.link}`);
  }));
}

for (const engine of ENGINES.filter((e) => e !== "firefox")) for (const pan of ["camera", "native"]) test(`a tap on a link opens it, panning ${pan}, in ${engine}`, () => open(engine, `?demo=edit&pan=${pan}`, async (page) => {
  const opened = await linked(page), at = await middleOf(page, "second-line");
  await page.touchscreen.tap(at.x, at.y);
  assert.deepEqual(await opened(1), [{ url: LINK, opener: false, referrer: "" }]);
}, { hasTouch: true, isMobile: true, viewport: { width: 402, height: 812 } }));

// as iOS scrolls the page under its keyboard, here Search's, which no headless browser has
for (const engine of ENGINES) test(`a tap on a link opens it while the page is scrolled up under Search's keyboard, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
  const opened = await linked(page);
  await press(page, "Meta+f");
  await page.waitForFunction(() => document.activeElement instanceof HTMLInputElement);
  await page.evaluate(() => void (document.body.style.top = "-60px"));
  await still(page);
  const at = await middleOf(page, "second-line");
  await page.touchscreen.tap(at.x, at.y);
  assert.deepEqual((await opened(1)).map((o) => o.url), [LINK]);
  // the board's own point for it, which on the page is beside the link
  await page.touchscreen.tap(at.x, at.y + 60);
  assert.deepEqual(await opened(), []);
}, { hasTouch: true, viewport: { width: 402, height: 812 } }));

// Chromium alone, as Playwright gives no other browser fingers that flick; a busy page may be told that the flick ended before
// it is told of the finger that ended it
for (const first of ["the tap", "the flick's end"]) test(`a tap that stops a native board's flick opens nothing, and the next one the link under it, the page told of ${first} first, in chromium`, () => open("chromium", "?demo=edit&pan=native", async (page) => {
  const opened = await linked(page), finger = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number, timestamp = Date.now() / 1000) => finger.send("Input.dispatchTouchEvent", { type, timestamp, touchPoints: y === undefined ? [] : [{ x: at.x, y }] });
  const tap = async () => {
    await touch("touchStart", 400);
    await touch("touchEnd");
  };
  await doubleClick(page, await middleOf(page, "See"));
  // the caret's end shows: links alone above it, with no gap between their lines, so that one is under the finger wherever the board stops
  await page.addStyleTag({ content: ".link { padding: 6px 0; }" });
  await page.keyboard.insertText(`\n${`${LINK}\n`.repeat(100)}`);
  await ends(page);
  await still(page);
  const at = await middleOf(page, "second-line");
  await page.evaluate((endFirst) => {
    const board = document.getElementById("board")!;
    let runs = false, ended = -Infinity;
    board.addEventListener("scroll", () => (runs = true));
    board.addEventListener("scrollend", () => ([runs, ended] = [false, performance.now()]));
    addEventListener("pointerdown", (e) => {
      document.body.dataset.ran = String(runs || e.timeStamp < ended);
      if (runs && endFirst) board.dispatchEvent(new Event("scrollend"));
    }, { capture: true });
  }, first === "the flick's end");
  // again where the flick was over before the page got the tap
  for (let i = 0, ran = false; !ran; i++) {
    assert.ok(i < 5, "no tap came while the board ran");
    // beside the card, as a selected one's drag moves it
    await page.touchscreen.tap(380, 400);
    // stamped for when each is meant: each waits for a frame, and at CI's 21 a second Chromium took the finger as at rest before it lifted
    const t = Date.now() / 1000;
    await touch("touchStart", 300, t);
    for (let i = 1; i <= 6; i++) await touch("touchMove", 300 + 30 * i, t + 0.03 * i);
    await touch("touchEnd", undefined, t + 0.185);
    await page.waitForTimeout(200);
    await tap();
    ran = await page.evaluate(() => document.body.dataset.ran === "true");
    if (ran) assert.deepEqual(await opened(), []);
    else await opened();
    await page.waitForTimeout(500);
  }
  await tap();
  assert.deepEqual((await opened(1)).map((o) => o.url), [LINK]);
}, { hasTouch: true, isMobile: true, viewport: { width: 402, height: 812 } }));

// headless Firefox tells no scrollend of a wheel, and a tap on a board long still must not be taken for one that stops it
test("a tap on a link opens it on a native board scrolled a moment ago, in firefox", () => open("firefox", "?demo=edit&pan=native", async (page) => {
  const opened = await linked(page), from = await middleOf(page, "second-line");
  await page.mouse.move(from.x, from.y);
  await page.mouse.wheel(0, 40);
  await page.waitForTimeout(500);
  const at = await middleOf(page, "second-line");
  assert.notEqual(at.y, from.y, "the board did not scroll");
  await page.touchscreen.tap(at.x, at.y);
  assert.deepEqual((await opened(1)).map((o) => o.url), [LINK]);
}, { hasTouch: true, viewport: { width: 402, height: 812 } }));
