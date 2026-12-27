// Lines written on a card's back, on a phone with its keyboard up (#654), in headless Chromium, Firefox and WebKit: the
// board follows the caret there as on the front, however many nodes the browser keeps the notes in. Return makes a text
// node of each line and of each newline in all three; an iPhone's keyboard a node a line; a <br> or a block are what
// older engines and pastes leave. A keyboard is a page made shorter.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { back, demo, doubleClick, editor, ENGINES, middleOf, still } from "./page.ts";

const open = demo();
const ID = "c-hiring";
/** An iPhone's screen, and what of it shows above its keyboard. */
const PHONE = { width: 375, height: 812 }, ABOVE = 430;
const lines = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `line ${i + from}`).join("\n");

/** The caret's line as the browser draws it, and what of the screen shows the board. */
const seen = (page: Page) => page.evaluate(() => {
  const s = getSelection()!, r = s.getRangeAt(0).cloneRange();
  let [n, at] = [s.focusNode!, s.focusOffset];
  // into the text, where the caret is between an element's children
  if (!(n instanceof Text)) [n, at] = n.childNodes[at] instanceof Text ? [n.childNodes[at]!, 0] : [n.childNodes[at - 1] ?? n, (n.childNodes[at - 1] as Text | undefined)?.length ?? 0];
  let line: DOMRect | undefined = r.getClientRects()[0];
  // the letter or newline after the caret, or the letter before it, as a caret itself has no box everywhere
  if (!line?.height && n instanceof Text) {
    const after = at < n.length;
    r.setStart(n, after ? at : Math.max(0, at - 1));
    r.setEnd(n, after ? at + 1 : at);
    line = after ? r.getClientRects()[0] : [...r.getClientRects()].at(-1);
  }
  const keys = document.querySelector("#keys")!.getBoundingClientRect();
  return { top: line?.top ?? NaN, bottom: line?.bottom ?? NaN, from: document.querySelector("#top")!.getBoundingClientRect().bottom, to: keys.height ? keys.top : innerHeight };
});

async function inView(page: Page, when: string) {
  await still(page);
  await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))));
  await still(page);
  const s = await seen(page);
  assert.ok(s.top >= s.from && s.bottom <= s.to, `the caret's line is out of view ${when}: ${JSON.stringify(s)}`);
}

/** Opens card `ID`'s side empty, the keyboard up. */
async function editing(page: Page, side: "front" | "back") {
  await doubleClick(page, await middleOf(page, "hiring", ID));
  await page.waitForSelector(".card.editing");
  if (side === "back") await page.keyboard.press("Tab");
  await page.waitForFunction((q) => document.activeElement === document.querySelector(q), `[data-id="${ID}"] .${side === "back" ? "notes" : "front"}`);
  if (side === "front") {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
  }
  await still(page);
  await page.setViewportSize({ width: PHONE.width, height: ABOVE });
  await page.waitForFunction((h) => innerHeight === h && document.querySelector("#keys")!.getBoundingClientRect().bottom <= h, ABOVE);
  await still(page);
}

/** The nodes the notes' lines are in. */
type Shape = "a text a line" | "a text a line, its newline first" | "a <br> between texts" | "a block a line";

/** Leaves `text` in the notes in nodes of `shape`, the caret at its end, as an edit of the browser's own would. */
const shaped = (page: Page, text: string, shape: Shape) => page.evaluate(([text, shape]) => {
  const el = document.activeElement as HTMLElement, all = text.split("\n"), nodes: Node[] = [];
  all.forEach((l, i) => {
    if (shape === "a text a line") nodes.push(new Text(i < all.length - 1 ? `${l}\n` : l));
    else if (shape === "a text a line, its newline first") nodes.push(new Text(i ? `\n${l}` : l));
    else if (shape === "a <br> between texts") nodes.push(...(i ? [document.createElement("br")] : []), new Text(l));
    else nodes.push(i ? Object.assign(document.createElement("div"), { textContent: l }) : new Text(l));
  });
  el.replaceChildren(...nodes);
  const last = nodes.at(-1)!;
  getSelection()!.collapse(last instanceof Text ? last : last.firstChild, last.textContent!.length);
  el.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
}, [text, shape] as const);

/** Where the caret is, by lines from the text's end, and that it shows; the keys act as a person's. */
async function written(page: Page, side: "front" | "back", n: number) {
  const kind = side === "back" ? "notes" : "front", line = async () => {
    const e = (await editor(page))!;
    assert.equal(e.kind, kind);
    return [e.text.split("\n").length, e.text.slice(0, e.at).split("\n").length];
  };
  assert.deepEqual(await line(), [n, n]);
  await inView(page, `at the end of ${n} lines`);
  await page.keyboard.type("x");
  await inView(page, "as a letter ends the last line");
  // moved back up, to the first line, which the top bar would cover
  for (let i = 1; i < n; i++) {
    await page.keyboard.press("ArrowUp");
    if (i % 4 === 0 || i === n - 1) {
      assert.deepEqual(await line(), [n, n - i]);
      await inView(page, `${i} lines back up`);
    }
  }
  // in the middle
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.type("y");
  assert.deepEqual(await line(), [n, 9]);
  await inView(page, "as a letter is put in the middle");
  // an empty last line, and lines on from it
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  for (let i = 1; i <= 4; i++) {
    await page.keyboard.press("Enter");
    assert.deepEqual(await line(), [n + i, n + i]);
    await inView(page, `on an empty line ${n + i}`);
    await page.keyboard.type(`more ${i}`);
    await inView(page, `as line ${n + i} is written`);
  }
}

const options = { hasTouch: true, viewport: PHONE };

for (const engine of ENGINES) for (const side of ["back", "front"] as const) {
  test(`lines typed on a card's ${side} stay in sight above the keyboard, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await editing(page, side);
    for (let i = 1; i <= 16; i++) {
      if (i > 1) await page.keyboard.press("Enter");
      if (i > 1) await inView(page, `on the empty line ${i}`);
      await page.keyboard.type(`line ${i}`);
      await inView(page, `as line ${i} is typed`);
    }
    await written(page, side, 16);
  }, options));

  test(`lines pasted into a card's ${side} leave the caret in sight above the keyboard, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await editing(page, side);
    // as the clipboard's text reaches the editor
    await page.evaluate((s) => document.execCommand("insertText", false, s), lines(8));
    await inView(page, "after a paste of 8 lines");
    await page.evaluate((s) => document.execCommand("insertText", false, s), `\n${lines(8, 9)}`);
    await written(page, side, 16);
  }, options));
}

for (const engine of ENGINES) for (const shape of ["a text a line", "a text a line, its newline first", "a <br> between texts", "a block a line"] as const) {
  test(`notes kept as ${shape} stay in sight above the keyboard as they are written, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await editing(page, "back");
    for (const n of [4, 12, 16]) {
      await shaped(page, lines(n), shape);
      assert.equal((await editor(page))!.text, lines(n));
      await inView(page, `at the end of ${n} lines`);
    }
    await written(page, "back", 16);
  }, options));
}

const LONG = Array.from({ length: 400 }, (_, i) => ["please", "bring", "the", "minutes", "of", "January"][i % 6]).join(" ");

/** Holds back every frame the page asks for while `held` is set, as a busy machine does; let go, they run in one frame,
 * in the order they were asked for, each a callback of its own. */
const holdsFrames = (page: Page) => page.addInitScript(() => {
  const real = requestAnimationFrame.bind(window), cancel = cancelAnimationFrame.bind(window), waiting = new Map<number, FrameRequestCallback>();
  let on = false, id = 0;
  window.requestAnimationFrame = (f) => on ? (waiting.set(--id, f), id) : real(f);
  window.cancelAnimationFrame = (n) => void (waiting.delete(n) || cancel(n));
  Object.defineProperty(window, "held", { set(to: boolean) {
    on = to;
    if (on) return;
    for (const f of waiting.values()) real(f);
    waiting.clear();
  } });
});

for (const engine of ENGINES) {
  test(`at a computer a letter typed as a turn's last frame is drawn, the ones before it held up, leaves the caret in sight on a long card's back, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await holdsFrames(page);
    await page.reload();
    await page.waitForSelector(`[data-id="${ID}"]`);
    await still(page, 30_000);
    await doubleClick(page, await middleOf(page, "hiring", ID));
    await page.waitForSelector(".card.editing");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(LONG);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".card.editing"));
    await back(page);
    await page.evaluate(() => void ((window as unknown as { held: boolean }).held = true));
    await page.keyboard.type(" and the keys");
    await page.waitForFunction(() => document.activeElement?.className === "notes", null, { polling: 50 });
    // past the turn's spring
    await page.waitForTimeout(1500);
    const width = await page.evaluate(() => new Promise<number[]>((done) => {
      const notes = document.activeElement as HTMLElement;
      (window as unknown as { held: boolean }).held = false;
      requestAnimationFrame(() => {
        document.execCommand("insertText", false, "!");
        const now = notes.offsetWidth;
        setTimeout(() => done([now, notes.offsetWidth]), 500);
      });
    }));
    await inView(page, "once turned");
    assert.equal(width[0], width[1], "the back's text is not laid out at its own width as the turn ends");
  }, { viewport: { width: 1280, height: 800 }, reducedMotion: "no-preference" }));
}
