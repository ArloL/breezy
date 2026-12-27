// How the app looks and what it tells a screen reader (docs/platform-expectations.md, G4, G6 and G7), in headless
// Chromium, Firefox and WebKit on Linux and macOS, told what a browser's zoom, the system's appearance and its setting for
// less motion tell a page.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { BrowserDevice } from "../browser.ts";
import { back, CARD, demo, ends, ENGINES, middleOf, NARROW, press } from "./page.ts";
import { DOUBLE_MS } from "../../web/mouse.ts";

const open = demo();

/** The darkest red of `selector` as drawn on white, and that of `--ink3` on it. */
async function greyOf(page: Page, selector: string) {
  await page.addStyleTag({ content: `:is(button, .field):has(> svg) { background: #fff !important; }` });
  const png = (await page.locator(selector).screenshot()).toString("base64");
  return page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const x = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d")!;
    x.drawImage(image, 0, 0);
    const drawn = x.getImageData(0, 0, image.width, image.height).data.filter((_, i) => i % 4 === 0).reduce((a, b) => Math.min(a, b));
    x.fillStyle = "#fff";
    x.fillRect(0, 0, 1, 1);
    x.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--ink3");
    x.fillRect(0, 0, 1, 1);
    return { drawn, ink3: x.getImageData(0, 0, 1, 1).data[0]! };
  }, png);
}

/** The contrast of each kind of text on a card of each colour, as WCAG counts it, by the colours as they are drawn. */
const contrast = (page: Page) => page.evaluate(() => {
  const over = (...colours: string[]) => {
    const x = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
    for (const c of colours) {
      x.fillStyle = c;
      x.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = [...x.getImageData(0, 0, 1, 1).data].map((v) => v / 255).map((v) => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const of = (el: Element, name: "color") => getComputedStyle(el)[name];
  const root = getComputedStyle(document.documentElement), sheets = [1, 2, 3, 4, 5].map((n) => root.getPropertyValue(`--c${n}`));
  return [...document.querySelectorAll(".cards > .card")].flatMap((card) =>
    [".headline", ".front", ".notes:not(.placeholder)"].filter((part) => card.querySelector(part)).flatMap((part) => sheets.map((sheet) => {
      const [hi, lo] = [over(sheet), over(sheet, of(card.querySelector(part)!, "color"))].sort((a, b) => b - a);
      return { part, sheet, ratio: (hi! + 0.05) / (lo! + 0.05) };
    })));
});

/** The contrast of `selector`'s text, as WCAG counts it, on the backgrounds it stands in, `beneath` the lowest. */
const reads = (page: Page, selector: string, beneath?: string) => page.locator(selector).first().evaluate((el, beneath) => {
  const x = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
  const lay = (c: string) => {
    x.fillStyle = c;
    x.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...x.getImageData(0, 0, 1, 1).data].map((v) => v / 255).map((v) => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  let under = lay(getComputedStyle(document.body).backgroundColor);
  if (beneath) under = lay(getComputedStyle(document.documentElement).getPropertyValue(beneath));
  const within: Element[] = [];
  for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) within.unshift(e);
  for (const e of within) under = lay(getComputedStyle(e).backgroundColor);
  const [hi, lo] = [under, lay(getComputedStyle(el).color)].sort((a, b) => b - a);
  return (hi! + 0.05) / (lo! + 0.05);
}, beneath);

for (const engine of ENGINES) for (const colorScheme of ["light", "dark"] as const) test(`G6 ${colorScheme}: orange text, white on orange and the hint on a blank back read, under the mouse too, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
  const low: string[] = [], check = async (what: string, selector: string, beneath?: string) => {
    const ratio = await reads(page, selector, beneath);
    if (ratio < 4.5) low.push(`${what} is at ${ratio.toFixed(2)}`);
  };
  const hovered = async (what: string, selector: string, beneath?: string) => {
    await check(what, selector, beneath);
    await page.hover(selector);
    // the colours take 0.15 s
    await page.waitForTimeout(250);
    await check(`${what} under the mouse`, selector, beneath);
  };
  for (const c of [1, 2, 3, 4, 5]) await check(`the hint on colour ${c}`, ".cards .notes.placeholder", `--c${c}`);
  await page.locator("#keys:not([hidden])").waitFor();
  await hovered("Done", '[data-act="key-done"]');
  await listed(page);
  await hovered("New Board in the drawer", ".boards-list .new");
  await page.click(".boards-list .new");
  await hovered("Create", '[data-sheet="ok"]');
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 600, height: 800 });
  await hovered("New Board on the list's page", ".boards-list .new");
  assert.deepEqual(low, []);
}, { colorScheme }));

for (const engine of ENGINES) {
  for (const colorScheme of ["light", "dark"] as const) test(`G6 ${colorScheme}: cards and the board take its colours, their text clear of them, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const paper = await page.evaluate(() => getComputedStyle(document.querySelector("#board")!).backgroundColor);
    assert.equal(paper, colorScheme === "light" ? "rgb(241, 239, 234)" : "rgb(31, 30, 28)");
    const read = await contrast(page);
    assert.deepEqual([...new Set(read.map((r) => r.part))].sort(), [".front", ".headline", ".notes:not(.placeholder)"]);
    // WCAG's AA, which Apple and Android ask too, is 4.5
    const low = read.filter(({ part, ratio }) => ratio < (part === ".headline" ? 7 : 4.5));
    assert.deepEqual([...new Set(low.map((r) => `${r.part} on ${r.sheet} is at ${r.ratio.toFixed(2)}`))], []);
  }, { colorScheme }));

  for (const where of ["on its page", "in the drawer"]) for (const colorScheme of ["light", "dark"] as const) test(`G6 ${colorScheme}: the list's dots ${where} stand out 3:1, as WCAG asks of an icon, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await page.goto(new URL("/", page.url()).href);
    const ratio = await page.locator(".boards-list li .edit").first().evaluate((dots) => {
      const light = (...colours: string[]) => {
        const x = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
        for (const c of colours) {
          x.fillStyle = c;
          x.fillRect(0, 0, 1, 1);
        }
        const [r, g, b] = [...x.getImageData(0, 0, 1, 1).data].map((v) => v / 255).map((v) => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const paper = getComputedStyle(dots.closest(document.body.dataset.drawer ? "#boards" : "ul")!).backgroundColor;
      const [hi, lo] = [light(paper), light(paper, getComputedStyle(dots).color)].sort((a, b) => b - a);
      return (hi! + 0.05) / (lo! + 0.05);
    });
    assert.ok(ratio >= 3, ratio.toFixed(2));
  }, { colorScheme, ...(where === "on its page" && NARROW) }));

  test(`a faint icon is one even grey, where its strokes cross too, in ${engine}`, () => open(engine, "?demo", async (page) => {
    await press(page, "Meta+f");
    for (const icon of ['[data-act="undo"]:disabled svg', '[data-act="redo"]:disabled svg', "#find .field > svg"]) {
      const { drawn, ink3 } = await greyOf(page, icon);
      assert.ok(Math.abs(drawn - ink3) <= 4, `${icon}: ${drawn} at its darkest, where one stroke is ${ink3}`);
    }
  }, { deviceScaleFactor: 2 }));

  test(`G6 nothing moves by itself where less motion is asked for, in ${engine}`, async () => {
    // what goes somewhere or grows by steps; a fade may
    const moving = (reducedMotion: "reduce" | "no-preference") => new Promise<{ seen: string[]; how: string }>((done, failed) => open(engine, "?demo", async (page) => {
      const at = await middleOf(page, "Plan the offsite"), seen: string[] = [], how: string[] = [];
      // every place the cards, the lanes and the menus were drawn in over 24 frames, 0.4 s at 60 Hz: two, before and
      // after, where nothing moves. Frames, not time, as a busy runner's WebKit now and then draws none for a while (#479).
      const watch = async (what: string, act: () => Promise<void>) => {
        const was = await page.evaluate(() => {
          const w = window as unknown as { drawn?: Set<string>; frames: number }, drawn = w.drawn = new Set<string>();
          w.frames = 0;
          const look = () => {
            if (w.drawn !== drawn) return;
            drawn.add([...document.querySelectorAll(".card, .lane, .menu")].map((e) => Object.values(e.getBoundingClientRect().toJSON()).map((n) => Math.round(Number(n)))).join());
            w.frames++;
            requestAnimationFrame(look);
          };
          look();
          return document.querySelector<HTMLElement>(".world")!.style.transform;
        });
        const t0 = Date.now();
        await act();
        const from = await page.evaluate(() => (window as unknown as { frames: number }).frames);
        await page.waitForFunction((from) => (window as unknown as { frames: number }).frames >= from + 24, from, { polling: 50 });
        const { places, frames, now } = await page.evaluate(() => {
          const w = window as unknown as { drawn: Set<string>; frames: number };
          return { places: w.drawn.size, frames: w.frames, now: document.querySelector<HTMLElement>(".world")!.style.transform };
        });
        how.push(`${what}: ${places} places in ${frames} frames over ${Date.now() - t0} ms, the board from ${was} to ${now}`);
        if (places > 2) seen.push(what);
        return was !== now;
      };
      await page.mouse.move(at.x, at.y);
      await watch("turning a card", () => page.keyboard.press("Space"));
      await page.keyboard.press("Space");
      await page.waitForTimeout(300);
      await watch("a menu", () => page.click('[data-act="add"]'));
      // no key but Esc reaches the board behind a menu; hidden once it has shrunk away
      await page.keyboard.press("Escape");
      await page.waitForSelector(".menu:not([hidden])", { state: "detached" });
      assert.ok(await watch("zooming", () => page.keyboard.press("Shift+Digit0")), `no zoom: ${how.at(-1)}`);
      done({ seen, how: how.join("; ") });
    }, { reducedMotion }).catch(failed));
    const normal = await moving("no-preference"), reduced = await moving("reduce");
    assert.deepEqual(normal.seen, ["turning a card", "a menu", "zooming"], `they move otherwise: ${normal.how}`);
    assert.deepEqual(reduced.seen, [], reduced.how);
  });

  // a browser's zoom, as the page sees it: more pixels to the point and fewer points to the window; less motion, as a card
  // takes 200 ms to grow with its text
  for (const zoom of [0.8, 1.25, 2, 3]) test(`G4 at ${zoom * 100} % a card holds its text and every control is on screen, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await page.keyboard.insertText(" and a line long enough to wrap in a card of any width at all");
    const out = await page.evaluate(async (id) => {
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
      const card = document.querySelector(`[data-id="${id}"]`)!, sheet = card.querySelector(".sheet")!.getBoundingClientRect(), words = document.createRange();
      words.selectNodeContents(card.querySelector(".front")!);
      const text = words.getBoundingClientRect();
      // its padding is 12 pt above and below and 16 at the sides
      const off = [...document.querySelectorAll<HTMLElement>("#top button, #bottom button")].filter((b) => b.offsetParent).map((b) => ({ name: b.ariaLabel, r: b.getBoundingClientRect() }))
        .filter(({ r }) => r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight).map((b) => b.name);
      return { off, inside: text.left >= sheet.left + 15 && text.right <= sheet.right - 10 && text.bottom <= sheet.bottom - 10, ratio: +devicePixelRatio.toFixed(2) };
    }, CARD);
    assert.deepEqual(out, { off: [], inside: true, ratio: zoom });
  }, { reducedMotion: "reduce", deviceScaleFactor: zoom, viewport: { width: Math.round(1200 / zoom), height: Math.round(800 / zoom) } }));

  test(`G7 every control has a name a screen reader says, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await ends(page);
    const named = async () => {
      const controls = (await page.locator("body").ariaSnapshot()).split("\n").filter((l) => /- (button|searchbox|textbox|link|checkbox)\b/.test(l));
      assert.deepEqual(controls.filter((l) => !/- \w+ "[^"]+"/.test(l)), [], "without a name");
      return controls.join();
    };
    for (const name of ["Undo", "Find", "More", "Add"]) assert.ok((await named()).includes(`"${name}"`), name);
    await page.click('[data-act="add"]');
    assert.match(await named(), /"Card".*"Lane"/);
    await page.keyboard.press("Escape");
    await press(page, "Meta+f");
    assert.match(await named(), /searchbox "Find"/);
    await page.keyboard.press("Escape");
    // the sample has no boards to name: the sheet that asks for a name, on its own
    await page.evaluate(async () => void ((await import("/sheet.js" as string)) as typeof import("../../web/sheet.ts")).ask({ title: "Your Name", value: "" }));
    assert.match(await named(), /textbox "Your Name"/);
  }));
}

/** The site itself, on its list of boards, which the sample board's pages have none of. */
async function listed(page: Page) {
  await page.goto(new URL("/", page.url()).href);
  await page.locator(".boards-list .new").waitFor();
}

/** The contrast of `input`'s placeholder against the backgrounds of `under`, the lowest first, and whether any lets what is
 * below it through. */
const placeholder = (page: Page, input: string, under: string[]) => page.evaluate(([input, under]) => {
  const x = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
  const light = () => {
    const [r, g, b] = [...x.getImageData(0, 0, 1, 1).data].map((v) => v / 255).map((v) => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  for (const q of under as string[]) {
    x.fillStyle = getComputedStyle(document.querySelector(q)!).backgroundColor;
    x.fillRect(0, 0, 1, 1);
  }
  const behind = light(), style = getComputedStyle(document.querySelector(input as string)!, "::placeholder");
  x.globalAlpha = Number(style.opacity);
  x.fillStyle = style.color;
  x.fillRect(0, 0, 1, 1);
  const [hi, lo] = [behind, light()].sort((a, b) => b - a);
  return (hi! + 0.05) / (lo! + 0.05);
}, [input, under] as const);

for (const engine of ENGINES) for (const colorScheme of ["light", "dark"] as const) test(`${colorScheme}: board names in the text's colour, sheets let nothing through and placeholders read, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await press(page, "Meta+f");
  const find = await placeholder(page, "#find input", ["body", "#find", "#find .field"]);
  assert.ok(find >= 4.5, `Find's placeholder is at ${find.toFixed(2)}`);
  await listed(page);
  const colour = (q: string) => page.locator(q).first().evaluate((e) => getComputedStyle(e).color);
  assert.equal(await colour(".boards-list .open"), await colour(".boards-top h1"), "a board's name");
  await page.click(".boards-list .new");
  for (const q of [".sheet-card", "#boards", ".menu.more"]) assert.match(await page.locator(q).first().evaluate((e) => getComputedStyle(e).backgroundColor), /^rgb\(/, `${q} is opaque`);
  const sheet = await placeholder(page, "#sheet input", [".sheet-card", "#sheet input"]);
  assert.ok(sheet >= 4.5, `a sheet's placeholder is at ${sheet.toFixed(2)}`);
}, { colorScheme }));

for (const engine of ENGINES) test(`each sheet's field asks for the keyboard that fits what it takes, in ${engine}`, () => open(engine, "?demo", async (page) => {
  await listed(page);
  const seen: string[] = [];
  /** Notes the sheet open, then fills it in with `value`, or leaves it. */
  const sheet = async (value?: string) => {
    await page.locator("#sheet:not([hidden])").waitFor();
    seen.push(await page.evaluate(() => {
      const field = document.querySelector<HTMLInputElement>("#sheet input")!;
      return `${document.querySelector(".sheet-title")!.textContent}: ${field.getAttribute("autocapitalize")}, ${field.getAttribute("inputmode")}`;
    }));
    if (value === undefined) return page.click('[data-sheet="cancel"]');
    await page.fill("#sheet input", value);
    await page.click('[data-sheet="ok"]');
    // the next sheet's OK is on the same spot, where a press this soon is eaten
    await page.waitForTimeout(DOUBLE_MS + 100);
  };
  const more = async (act: string) => {
    await page.click('#boards [data-act="more"]');
    await page.click(`.menu.more [data-act="${act}"]`);
  };
  await page.click(".boards-list .new");
  await sheet();
  await page.click(".boards-list .edit");
  await page.click('[data-act="rename-board"]');
  await sheet();
  await more("new-space");
  await sheet("Ada");
  await sheet("Home");
  await sheet("http://localhost:1/sync.php");
  await page.click('[aria-label="Home options"]');
  await page.click('[data-act="rename-space"]');
  await sheet();
  await more("join");
  await sheet();
  assert.deepEqual(seen, [
    "New Board: sentences, text", "Rename Board: sentences, text", "Your Name: words, text", "New Space: sentences, text",
    "Server: off, url", "Rename Space: sentences, text", "Join Space: off, url",
  ]);
}));

test("a card's blank back says how a desk writes on it, and how a phone does", async () => {
  const says = (options: object) => new Promise<string[]>((done, failed) => open("chromium", "?demo", async (page) => {
    done(await page.evaluate(() => [...new Set([...document.querySelectorAll(".cards .notes.placeholder")].map((e) => e.textContent!))]));
  }, options).catch(failed));
  assert.deepEqual(await says({}), ["Double-click to write on the back"]);
  assert.deepEqual(await says({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } }), ["Double-tap to write on the back"]);
});

/** What of the top bar the zoom's capsule is drawn over, by name. */
const underZoom = (page: Page) => page.evaluate(() => {
  const zoom = document.querySelector("#zoom-level:not([hidden])")!.getBoundingClientRect();
  return [...document.querySelectorAll<HTMLElement>("#top button, #top .person, #find:not([hidden])")].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width && zoom.left < r.right && zoom.right > r.left && zoom.top < r.bottom && zoom.bottom > r.top;
  }).map((e) => e.ariaLabel || e.textContent || e.id);
});

for (const engine of ENGINES) test(`on a narrow phone, the zoom a card opens to is shown over nothing in the top bar, in ${engine}`, () => open(engine, "?demo", async (page) => {
  // as in a space another is in: the way back to the boards, and their initials
  await page.evaluate(async () => {
    const { chip } = (await import("/presence.js" as string)) as typeof import("../../web/presence.ts");
    document.querySelector<HTMLElement>('[data-act="boards"]')!.hidden = false;
    const row = document.querySelector<HTMLElement>("#top .people")!;
    row.hidden = false;
    row.replaceChildren(chip({ device: "b", name: "Mo", colour: "#c33" }));
  });
  const at = (await page.locator(`[data-id="${CARD}"]`).boundingBox())!, finger = new BrowserDevice(engine, page);
  const p = { x: at.x + 40, y: at.y + at.height / 2 };
  await finger.gesture([[0, "down", [[0, p]]], [40, "up", [[0, p]]], [60, "down", [[0, p]]], [40, "up", [[0, p]]]]);
  await page.waitForSelector("#zoom-level:not([hidden])");
  assert.deepEqual(await underZoom(page), []);
  // and with Find open, which is under the top bar
  await ends(page);
  await back(page);
  await page.waitForSelector("#zoom-level", { state: "hidden" });
  await page.tap('[data-act="search"]');
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await press(page, "Meta+Minus");
  await page.waitForSelector("#zoom-level:not([hidden])");
  assert.deepEqual(await underZoom(page), []);
  // which has nothing: the line that says so lies over the zoom
  await page.fill("#find input", "Something nobody wrote");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await press(page, "Meta+Minus");
  await page.waitForSelector("#zoom-level:not([hidden])");
  assert.equal(await page.evaluate(() => {
    const zoom = document.querySelector<HTMLElement>("#zoom-level")!, none = document.querySelector<HTMLElement>("#find-none")!;
    // neither takes a tap, by which the page tells what is on top
    for (const e of [zoom, none]) e.style.pointerEvents = "auto";
    const r = zoom.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("#zoom-level, #find-none")?.id;
  }), "find-none");
}, { hasTouch: true, viewport: { width: 375, height: 812 } }));
