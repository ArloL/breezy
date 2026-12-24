// The name at another's pointer covered half a line of the card they were writing in, on a phone, in headless Chromium,
// Firefox and WebKit. A demo page has nobody else: presence is told what a live layer would tell it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD, demo, ENGINES } from "./page.ts";

const open = demo();
const TEXT = "Saturday: market at nine\nBread, plums and cheese\nThen the train to the lake\nSwim if it is warm\nHome before six";

for (const engine of ENGINES) test(`the name at another's pointer covers no text of the card they write in, and stays at a pointer alone, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await page.evaluate(async ([id, text]) => {
    const { Presence } = (await import("/presence.js" as string)) as typeof import("../../web/presence.ts");
    const { place } = Presence.prototype;
    await new Promise<void>((seen) => {
      Presence.prototype.place = function () {
        Presence.prototype.place = place;
        (window as unknown as { presence: InstanceType<typeof Presence> }).presence = this;
        seen();
        place.call(this);
      };
      dispatchEvent(new Event("resize"));
    });
    const view = (window as unknown as { presence: { view: import("../../web/view.ts").View } }).presence.view, board = view.shown;
    view.shown = () => ({ ...board(), cards: board().cards.map((c) => c.id === id ? { ...c, text: text! } : c) });
    view.invalidate();
  }, [CARD, TEXT] as const);
  await page.waitForFunction((id) => document.querySelector(`[data-id="${id}"] .front`)!.textContent!.includes("Home"), CARD);

  /** The other's pointer on line `line` of the card: whether their name shows, how much of the card's text it covers,
   * and where their arrow is. */
  const point = (name: string, line: number, writing: boolean) => page.evaluate(([id, name, line, writing]) => {
    const { presence } = window as unknown as { presence: InstanceType<typeof import("../../web/presence.ts").Presence> };
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(`[data-id="${id}"] .front`)!);
    const rects = [...range.getClientRects()].filter((r) => r.width > 1);
    const lines = rects.filter((r, i) => rects.findIndex((q) => Math.abs(q.y - r.y) < 6) === i);
    const at = lines[line < 0 ? lines.length + line : line]!, board = document.querySelector("#board")!.getBoundingClientRect();
    const person = { device: "b", name, colour: "#c33" };
    presence.show({
      cursors: [{ key: "b", person, ...presence.view.toWorld({ x: at.x + 20 - board.x, y: at.y + at.height / 2 - board.y }) }],
      carets: writing ? [{ key: "b", person, id, back: false, at: 0 }] : [],
      people: [person],
    });
    const label = document.querySelector<HTMLElement>(".presence .cursor span")!, l = label.getBoundingClientRect();
    const covered = rects.filter((r) => Math.min(r.right, l.right) > Math.max(r.left, l.left) && Math.min(r.bottom, l.bottom) > Math.max(r.top, l.top)).length;
    const arrow = document.querySelector(".presence .cursor svg")!.getBoundingClientRect();
    return { named: l.width > 0, covered, arrow: [arrow.x, arrow.y, arrow.width] };
  }, [CARD, name, line, writing] as const);

  for (const zoom of ["75 %", "100 %"]) {
    if (zoom === "100 %") {
      // ⇧0 is the reset on either platform; Ctrl+0 is none where the page takes itself for a Mac, as WebKit does on Linux too
      await page.keyboard.press("Shift+Digit0");
      await page.waitForFunction(() => new DOMMatrix(document.querySelector<HTMLElement>(".world")!.style.transform).a === 1);
    }
    for (const name of ["Mo", "Alexandra Bartholomew"]) for (const line of [0, 2, -1]) {
      const what = `${name}, line ${line}, at ${zoom}`;
      const alone = await point(name, line, false), writing = await point(name, line, true);
      assert.ok(alone.named, `${what}: a pointer alone has no name`);
      assert.equal(writing.covered, 0, `${what}: lines under the name`);
      assert.deepEqual(writing.arrow, alone.arrow, `${what}: the arrow moved`);
    }
  }
}, { viewport: { width: 375, height: 812 }, hasTouch: true }));

for (const engine of ENGINES) test(`another's caret is drawn in its line while iOS has the board scrolled up under one's keyboard, in ${engine}`, () => open(engine, "?demo", async (page) => {
  const off = await page.evaluate(async (id) => {
    const { Presence } = (await import("/presence.js" as string)) as typeof import("../../web/presence.ts");
    const { place } = Presence.prototype;
    const presence = await new Promise<InstanceType<typeof Presence>>((seen) => {
      Presence.prototype.place = function () {
        Presence.prototype.place = place;
        seen(this);
        place.call(this);
      };
      dispatchEvent(new Event("resize"));
    });
    document.querySelector<HTMLElement>("#board")!.style.translate = "0 -60px";
    presence.show({ cursors: [], carets: [{ key: "b", person: { device: "b", name: "Mo", colour: "#c33" }, id: id!, back: false, at: 0 }], people: [] });
    const caret = document.querySelector(".presence .caret")!.getBoundingClientRect(), text = document.createRange();
    text.selectNodeContents(document.querySelector(`[data-id="${id}"] .front`)!);
    const line = text.getClientRects()[0]!;
    return (caret.top + caret.bottom - line.top - line.bottom) / 2;
  }, CARD);
  assert.ok(Math.abs(off) < 3, `the caret is ${off} px from its line`);
}, { viewport: { width: 375, height: 812 }, hasTouch: true }));
