// ⌘Z while a card is open takes back typing first, as the Mac app does (docs/platform-expectations.md, D5), in headless
// Chromium, Firefox and WebKit with their own keys, clipboard and input method calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import type { Page } from "playwright-core";
import { CARD, demo, doubleClick, ENGINES, ends, still, TEXT } from "./page.ts";
import { seen, UNDO_CASES, type Op } from "../contracts/undo.ts";

const open = demo();
const UNDO = "ControlOrMeta+z", REDO = "ControlOrMeta+Shift+z";

/** The open field's text with its caret or selection, as the app reads it. */
const shows = async (page: Page) => {
  const [text, a, b] = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement, s = getSelection()!, at = document.createRange();
    if (!el.isContentEditable || !s.rangeCount) return ["not editing", 0, 0] as const;
    const r = s.getRangeAt(0);
    at.selectNodeContents(el);
    at.setEnd(r.startContainer, r.startOffset);
    const from = at.toString().length;
    // an empty last line is drawn from a second newline
    const raw = el.innerText, text = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
    return [text, Math.min(from, text.length), Math.min(from + r.toString().length, text.length)] as const;
  });
  return seen(text, [a, b]);
};

/** Selects from offset `from` of the open field's text to `to`. */
const select = (page: Page, from: number, to: number) => page.evaluate(([from, to]) => {
  const el = document.activeElement!, walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), points: [Node, number][] = [];
  for (const at of [from!, to!]) {
    walk.currentNode = el;
    let left = at, n = walk.nextNode() as Text | null;
    while (n && left > n.length) (left -= n.length), (n = walk.nextNode() as Text | null);
    points.push(n ? [n, left] : [el, 0]);
  }
  getSelection()!.setBaseAndExtent(...points[0]!, ...points[1]!);
}, [from, to]);

const middle = async (page: Page, of: string) => {
  const b = (await page.locator(of).first().boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

async function act(page: Page, op: Op) {
  const k = page.keyboard;
  if (op === "Backspace" || op === "Delete") return k.press(op);
  if (op === "deleteWord") return k.press("Alt+Backspace");
  if (op === "cut") return k.press("ControlOrMeta+x");
  if (op === "undo" || op === "redo") return k.press(op === "undo" ? UNDO : REDO);
  if (op === "leftAndBack") return void (await k.press("ArrowLeft"), await k.press("ArrowRight"));
  if ("select" in op) return select(page, ...op.select);
  if ("type" in op) return k.type(op.type);
  // the page's own ⌘C, holding what another program would have left on the clipboard
  await page.evaluate((text) => document.addEventListener("copy", (e) => {
    e.clipboardData!.setData("text/plain", text);
    e.preventDefault();
    e.stopImmediatePropagation();
  }, { once: true, capture: true }), op.paste);
  await k.press("ControlOrMeta+c");
  await k.press("ControlOrMeta+v");
}

/** Has the open side hold `text` with nothing to take back: Tab and back opens it afresh, in the same edit. */
async function start(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(text);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert.equal(await shows(page), `${text}|`);
}

const plain = (s: string) => s.replace(/[|[\]]/g, "");
/** Presses `key` once for each of `times`, and what shows after each. */
async function presses(page: Page, key: string, times: number) {
  const got: string[] = [];
  for (let i = 0; i < times; i++) await page.keyboard.press(key), got.push(await shows(page));
  return got;
}

for (const engine of ENGINES) for (const back of [false, true]) {
  test(`D5 ⌘Z and ⇧⌘Z go through ${back ? "the notes" : "a card"}'s typing stretch by stretch, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    if (back) await page.keyboard.press("Tab");
    for (const c of UNDO_CASES) {
      await start(page, c.start);
      for (const op of c.ops) await act(page, op);
      const steps = c.seen.length - 1;
      assert.deepEqual([await shows(page), ...await presses(page, UNDO, steps)], c.seen, c.name);
      assert.deepEqual(await presses(page, UNDO, 1), c.seen.slice(-1), `${c.name}: with nothing left, the card stays open as it is`);
      assert.deepEqual((await presses(page, REDO, steps)).map(plain), c.seen.slice(0, -1).reverse().map(plain), `${c.name}: ⇧⌘Z`);
      assert.deepEqual(await presses(page, REDO, 1), [(await shows(page))], `${c.name}: nothing left to bring back`);
    }
  }));
}

for (const engine of ENGINES) {
  test(`D5 once the edit has ended ⌘Z takes it all back, and an edit undone to nothing is no step, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await page.keyboard.type(" one");
    await page.keyboard.press("ControlOrMeta+ArrowUp");
    await page.keyboard.type("two ");
    assert.equal(await ends(page), `two ${TEXT} one`);
    await page.keyboard.press(UNDO);
    await page.waitForFunction(([id, text]) => document.querySelector(`[data-id="${id}"] .front`)!.textContent === text, [CARD, TEXT] as const);
    assert.ok(await page.locator('[data-act="undo"]').isDisabled(), "one step");
    await doubleClick(page, await middle(page, `[data-id="${CARD}"]`));
    await page.waitForSelector(".card.editing");
    await page.keyboard.type("x\ny");
    await page.keyboard.press(UNDO);
    assert.equal(await ends(page), TEXT);
    assert.ok(await page.locator('[data-act="undo"]').isDisabled(), "no step");
  }));

  test(`D5 the undo buttons do as the keys while a card is open, and leave it open, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    const button = (act: string) => page.locator(`[data-act="${act}"]`), press = async (act: string) => { const p = await middle(page, `[data-act="${act}"]`); await page.mouse.click(p.x, p.y); };
    assert.ok(await button("undo").isDisabled(), "nothing typed yet");
    await press("undo");
    assert.equal(await shows(page), `${TEXT}|`, "a press on a grey button leaves the card open");
    await page.keyboard.type(" one");
    await press("undo");
    assert.equal(await shows(page), `${TEXT}|`);
    assert.ok(await button("undo").isDisabled(), "nothing left");
    await press("redo");
    assert.equal(await shows(page), `${TEXT} one|`);
    assert.ok(await button("redo").isDisabled(), "nothing left to bring back");
    assert.equal(await ends(page), `${TEXT} one`);
  }));

  test(`D5 Edit ▸ Undo, which the browser asks the page about, goes by the same history, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    // the page's own ⌘Z out of the way, the browser's is what its menu does
    await page.evaluate(() => addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "z") e.stopImmediatePropagation(); }, { capture: true }));
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("new\ntext");
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await shows(page), `[${TEXT}]`);
  }));

  test(`D5 a lane's name undoes its typing first, then ⌘Z ends the rename, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const title = page.locator('[data-id="l-todo"] .title'), name = (await title.textContent())!;
    const box = (await title.boundingBox())!;
    await doubleClick(page, { x: box.x + 10, y: box.y + box.height / 2 });
    await page.waitForSelector('[data-id="l-todo"].renaming');
    await page.keyboard.press("ControlOrMeta+ArrowRight");
    await page.keyboard.type(" one");
    await page.keyboard.press("Home");
    await page.keyboard.press("ControlOrMeta+ArrowLeft");
    await page.keyboard.type("two ");
    assert.deepEqual(await presses(page, UNDO, 2), [`|${name} one`, `${name}|`]);
    assert.deepEqual(await presses(page, REDO, 1), [`${name} one|`]);
    await page.keyboard.press(UNDO);
    await page.keyboard.press(UNDO);
    await page.waitForFunction(() => !document.querySelector(".renaming"));
    assert.equal(await title.textContent(), name);
    assert.ok(await page.locator('[data-act="undo"]').isDisabled(), "no step");
  }));
}

for (const engine of ["chromium", "webkit"] as const) test(`D5 a phone's taps on the undo buttons keep the card open, one too many also, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
  const tap = async (act: string) => { const p = await middle(page, `[data-act="${act}"]`); await page.touchscreen.tap(p.x, p.y); };
  await page.keyboard.type(" one");
  for (const _ of [1, 2, 3]) await tap("undo");
  assert.equal(await shows(page), `${TEXT}|`);
  for (const _ of [1, 2, 3]) await tap("redo");
  assert.equal(await shows(page), `${TEXT} one|`);
}, { viewport: { width: 402, height: 812 }, hasTouch: true, isMobile: true }));

/** Chromium takes an input method's calls. */
const composer = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
  return {
    compose: (text: string, from = text.length) => cdp.send("Input.imeSetComposition", { text, selectionStart: from, selectionEnd: text.length }),
    commit: (text: string) => cdp.send("Input.insertText", { text }),
  };
};

for (const back of [false, true]) test(`D5 composed words are typing, in an empty ${back ? "back" : "card"} too, in chromium`, () => open("chromium", "?demo=edit", async (page) => {
  const ime = await composer(page);
  if (back) await page.keyboard.press("Tab");
  await start(page, "");
  await page.keyboard.type("a");
  await ime.compose("に");
  await ime.compose("日本", 0);
  await ime.commit("日本");
  await page.keyboard.type("!");
  assert.deepEqual([await shows(page), ...await presses(page, UNDO, 1), ...await presses(page, REDO, 1)], ["a日本!|", "|", "a日本!|"]);
  await start(page, "");
  await ime.compose("に");
  await ime.commit("日");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b");
  assert.deepEqual([await shows(page), ...await presses(page, UNDO, 1), ...await presses(page, REDO, 1)], ["日\nb|", "|", "日\nb|"]);
  // over a selection that begins as what is composed
  await start(page, "hello you");
  await select(page, 0, 5);
  await ime.compose("h");
  await ime.compose("he");
  await ime.commit("hey");
  assert.deepEqual([await shows(page), ...await presses(page, UNDO, 1)], ["hey| you", "[hello] you"]);
}));

test("D5 the undo button while a phone's keyboard composes a word takes it back, and typing goes on, in chromium", () => open("chromium", "?demo=edit", async (page) => {
  const ime = await composer(page), undo = page.locator('[data-act="undo"]');
  for (const text of ["w", "wo", "wor"]) await ime.compose(text);
  assert.ok(await undo.isEnabled());
  const at = await middle(page, '[data-act="undo"]');
  await page.mouse.click(at.x, at.y);
  assert.equal(await shows(page), `${TEXT}|`);
  await ime.compose("n");
  await ime.commit("new");
  assert.equal(await shows(page), `${TEXT}new|`);
  assert.deepEqual(await presses(page, UNDO, 1), [`${TEXT}|`]);
  assert.equal(await ends(page), TEXT);
}));

for (const engine of ENGINES) test(`D5 Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y do so where the browser says it is not on a Mac, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
  await page.keyboard.type(" one");
  assert.deepEqual(await presses(page, "Control+z", 2), [`${TEXT}|`, `${TEXT}|`]);
  assert.deepEqual(await presses(page, "Control+Shift+z", 1), [`${TEXT} one|`]);
  assert.deepEqual([...await presses(page, "Control+z", 1), ...await presses(page, "Control+y", 1)], [`${TEXT}|`, `${TEXT} one|`]);
}, { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" }));

for (const engine of ENGINES) test(`D5 a correction is taken back by itself, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
  await start(page, "");
  await page.keyboard.type("👍🏽 teh");
  // as a browser's own correction comes: it asks, then puts the word in and says so
  await select(page, 5, 8);
  await page.evaluate(() => {
    const el = document.activeElement!, { startContainer: node } = getSelection()!.getRangeAt(0), event = (type: string) => {
      const e = new InputEvent(type, { inputType: "insertReplacementText", data: "the", bubbles: true });
      return el.dispatchEvent(e);
    };
    event("beforeinput");
    (node as Text).replaceData((node as Text).length - 3, 3, "the");
    getSelection()!.collapse(node, (node as Text).length);
    event("input");
  });
  await page.keyboard.type(" cat");
  assert.deepEqual([await shows(page), ...await presses(page, UNDO, 3)], ["👍🏽 the cat|", "👍🏽 the|", "👍🏽 [teh]", "|"]);
}));

for (const how of ["a click elsewhere", "a lost focus"]) test(`D5 a word being composed after ⌘Z stays when ${how} ends the edit, in chromium`, () => open("chromium", "?demo=edit", async (page) => {
  const ime = await composer(page), front = () => page.evaluate((id) => document.querySelector(`[data-id="${id}"] .front`)!.textContent, CARD);
  await start(page, "");
  await page.keyboard.type("gone");
  await page.keyboard.press(UNDO);
  await ime.compose("日本");
  if (how === "a lost focus") await page.evaluate(() => document.querySelector<HTMLElement>(".card.editing .front")!.blur());
  else await page.mouse.click(700, 700);
  await page.waitForFunction(() => !document.querySelector(".card.editing"));
  await still(page);
  assert.equal(await front(), "日本");
  await page.keyboard.press(UNDO);
  await page.waitForFunction(([id, text]) => document.querySelector(`[data-id="${id}"] .front`)!.textContent === text, [CARD, TEXT] as const);
}));

/** Where each card and lane is on the board, from the first lane's corner, and how high, whatever the camera. */
const places = async (page: Page) => (await still(page), page.evaluate(() => {
  const of = (e: Element) => e.getBoundingClientRect(), lane = of(document.querySelector('[data-id="l-todo"]')!), zoom = lane.width / 288;
  return Object.fromEntries([...document.querySelectorAll<HTMLElement>(".lanes > [data-id], .cards > [data-id]")].map((e) => {
    const r = of(e), loose = e.querySelector(".front")?.textContent === "loose";
    return [loose ? "loose" : e.dataset.id!, [r.x - lane.x, r.y - lane.y, r.height].map((v) => Math.round(v / zoom))];
  }));
}));

/** That all comes to stand at `want`, which is drawn some frames after the key. */
async function stands(page: Page, want: Awaited<ReturnType<typeof places>>, what: string) {
  let got = await places(page);
  for (let i = 0; i < 20 && !isDeepStrictEqual(got, want); i++) await page.waitForTimeout(100), (got = await places(page));
  assert.deepEqual(got, want, what);
}

for (const engine of ENGINES) for (const touch of [false, true]) {
  test(`#640 typing that made a lane grow over a loose card, taken back, puts all as it was, and leaves no step, ${touch ? "by touch at 390 × 780" : "by keys at a desktop's size"}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const double = async (x: number, y: number) => {
      if (touch) await page.touchscreen.tap(x, y), await page.touchscreen.tap(x, y);
      else await doubleClick(page, { x, y });
      await page.waitForSelector(".card.editing");
    };
    const lane = async () => (await page.locator('[data-id="l-todo"]').boundingBox())!;
    const press = (way: "undo" | "redo") => touch ? page.tap(`[data-act="${way}"]`) : page.keyboard.press(way === "undo" ? UNDO : REDO);
    const done = async () => {
      await (touch ? page.tap('[data-act="key-done"]') : page.keyboard.press("Escape"));
      await page.waitForFunction(() => !document.querySelector(".card.editing"));
    };
    // the lane's end in the middle of the screen, and a card right below it
    let at = await lane();
    await page.mouse.move(at.x + at.width / 2, 300);
    await page.mouse.wheel(0, at.y + at.height - 400);
    await still(page);
    at = await lane();
    await double(at.x + at.width / 2, at.y + at.height + 40);
    await page.keyboard.type("loose");
    await done();
    await page.mouse.wheel(0, (await lane()).y - 100);
    await still(page);
    const before = await places(page), first = await middle(page, `[data-id="${CARD}"]`);
    assert.ok(before.loose![1]! >= 720, `below the lane, ${before.loose}`);
    await double(first.x, first.y);
    const lines = "\nline".repeat(14);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type(lines);
    let grown = await places(page);
    for (let i = 0; i < 20 && grown[CARD]![2]! < before[CARD]![2]! + 14 * 24; i++) await page.waitForTimeout(100), (grown = await places(page));
    assert.ok(grown["l-todo"]![2]! > grown.loose![1]!, `the lane took the loose card in: ${grown["l-todo"]}, ${grown.loose}`);
    await press("undo");
    assert.equal(await shows(page), `${TEXT}|`);
    await stands(page, before, "after ⌘Z");
    await press("redo");
    assert.equal(await shows(page), `${TEXT}${lines}|`);
    await stands(page, grown, "after ⇧⌘Z");
    await press("undo");
    await done();
    await stands(page, before, "once the edit has ended");
    // the last step is still the one that made the loose card; by the button, as Playwright's key for ⌘ on Linux is not
    // the one the board takes where WebKit says it is on a Mac
    await page.click('[data-act="undo"]');
    const { loose: _, ...rest } = before;
    await stands(page, rest, "no step of the edit");
  }, touch ? { viewport: { width: 390, height: 780 }, hasTouch: true } : {}));
}
