// Clicks on a card's text (docs/platform-expectations.md, D6 and E6), in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, doubleClick, editor, ENGINES, ends, MACOS, middleOf, selected, still, TEXT } from "./page.ts";

const open = demo();

for (const engine of ENGINES) {
  // on the words themselves: the cases on real devices double-click a card's middle, which is below its title
  for (const on of ["offsite", "dates"]) test(`D6 a double-click on ${on} in a card opens the card with its caret at the end, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const at = await middleOf(page, on);
    await doubleClick(page, at);
    await page.keyboard.type("!");
    assert.deepEqual(await editor(page), { text: `${TEXT}!`, at: TEXT.length + 1, kind: "front", editing: true });
  }));

  test(`D6 in a card being edited a double-click selects the word and a triple-click the line, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    const word = await middleOf(page, "dates");
    await doubleClick(page, word);
    assert.equal(await selected(page), "dates");
    await page.keyboard.type("days");
    assert.equal((await editor(page)).text, TEXT.replace("dates", "days"));
    // another place, so no more clicks on the word
    const title = await middleOf(page, "offsite");
    await page.mouse.click(title.x, title.y, { clickCount: 3 });
    // Chromium and WebKit take the line's newline too, as AppKit does
    assert.equal((await selected(page)).replace(/\n$/, ""), "Plan the offsite");
    assert.equal(await ends(page), TEXT.replace("dates", "days"));
  }));

  test(`⇧-click and ⌘-click, Ctrl off a Mac, add a card to the selection and take it out, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const chosen = (want: string) => page.waitForFunction((want) =>
      [...document.querySelectorAll<HTMLElement>(".card.selected")].map((c) => c.dataset.id).sort().join() === want, want, { timeout: 3000 });
    const first = await middleOf(page, "dates"), other = await middleOf(page, "hiring", "c-hiring");
    // the page's word for its Mac, as WebKit on Linux says it is one
    const command = await page.evaluate(() => /Mac/.test(navigator.userAgent)) ? "Meta" : "Control";
    for (const mod of ["Shift", command]) {
      await page.mouse.click(first.x, first.y);
      await chosen("c-offsite");
      for (const want of ["c-hiring,c-offsite", "c-offsite"]) {
        await page.keyboard.down(mod);
        await page.mouse.click(other.x, other.y);
        await page.keyboard.up(mod);
        await chosen(want);
        // or the next is a double-click
        await page.waitForTimeout(600);
      }
    }
  }));

  test(`a right or middle click on a button presses nothing, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const card = (await page.locator('[data-id="c-offsite"]').boundingBox())!;
    await page.mouse.click(card.x + 5, card.y + 5);
    for (const button of ["right", "middle"] as const) {
      await page.click('[data-act="delete"]', { button });
      await page.click('#top [data-act="more"]', { button });
    }
    assert.equal(await page.locator('[data-id="c-offsite"]').count(), 1);
    assert.equal(await page.locator(".menu.more").isHidden(), true);
  }));

  test(`a mouse's triple click on a closed card opens it with the line selected, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const at = await middleOf(page, "dates");
    await page.mouse.click(at.x, at.y, { clickCount: 3 });
    await page.waitForSelector(".card.editing");
    assert.equal((await selected(page)).replace(/\n$/, ""), "Venue, dates, budget");
  }));

  // Chromium alone counts taps as clicks, and only CDP's touches are the browser's own gesture
  if (engine === "chromium") test(`a third quick tap on a card selects no text, in ${engine}`, {
    skip: MACOS && "no Mac has a touch screen, and GitHub's brings the taps too far apart",
  }, () => open(engine, "?demo", async (page) => {
    const at = await middleOf(page, "dates"), touch = await page.context().newCDPSession(page);
    for (let i = 0; i < 3; i++) {
      await touch.send("Input.synthesizeTapGesture", { x: at.x, y: at.y, tapCount: 1, gestureSourceType: "touch" });
      await page.waitForTimeout(80);
    }
    await page.waitForSelector(".card.editing");
    assert.equal(await selected(page), "");
    await page.keyboard.type("!");
    assert.equal((await editor(page)).text, `${TEXT}!`);
  }, { hasTouch: true }));

  // as iOS scrolls the page to keep an edited card above its keyboard, which no headless browser has
  test(`a tap on another card selects it while the page is scrolled up under an edit, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await page.evaluate(() => void (document.body.style.top = "-60px"));
    const at = await middleOf(page, "hiring", "c-hiring");
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForFunction(() => !document.querySelector(".card.editing"));
    await still(page);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".card.selected")].map((c) => c.dataset.id)), ["c-hiring"]);
  }, { hasTouch: true }));

  // Safari and Firefox zoom the page to the element a trackpad's two-finger double tap hits, and no test can make one
  // headless: what they would zoom to
  test(`E9 over a card, a lane and the board a double tap finds nothing smaller than the window to zoom to, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const card = await middleOf(page, "dates"), lane = (await page.locator('[data-id="l-doing"]').boundingBox())!;
    for (const p of [card, { x: lane.x + 5, y: lane.y + 100 }, { x: lane.x - 20, y: lane.y + 100 }]) {
      const hit = await page.evaluate(({ x, y }) => {
        const e = document.elementFromPoint(x, y)!, r = e.getBoundingClientRect();
        return { is: e.id || e.className, fills: r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight };
      }, p);
      assert.equal(hit.fills, true, `hit ${hit.is}`);
    }
  }));

  test(`E6 a right-click gets the browser's menu in a card being edited, and none on the board, in ${engine}`, () => open(engine, "?demo=edit", async (page) => {
    await page.evaluate(() => {
      const seen: string[] = (window as unknown as { menus: string[] }).menus = [];
      // after the app's own listeners
      addEventListener("contextmenu", (e) => seen.push(`${(e.target as HTMLElement).closest(".card, .lane, #board")!.className || "board"} ${e.defaultPrevented ? "none" : "menu"}`));
    });
    const menus = () => page.evaluate(() => (window as unknown as { menus: string[] }).menus.splice(0).map((m) => m.replace(/^(card|lane)\b.* /, "$1 ")));
    const word = await middleOf(page, "dates"), other = await middleOf(page, "hiring", "c-hiring");
    const lane = (await page.locator('[data-id="l-doing"]').boundingBox())!;
    await page.mouse.click(word.x, word.y, { button: "right" });
    assert.deepEqual(await menus(), ["card menu"]);
    assert.equal((await editor(page)).editing, true);
    for (const p of [other, { x: lane.x + 5, y: lane.y + 100 }, { x: lane.x - 20, y: lane.y + 100 }]) await page.mouse.click(p.x, p.y, { button: "right" });
    // the board is hit wherever its cards and lanes are (E9)
    assert.deepEqual(await menus(), ["board none", "board none", "board none"]);
    assert.equal(await ends(page), TEXT);
  }));
}

test("a double-click whose presses came too far apart is made again", () => open("chromium", "?demo", async (page) => {
  const at = await middleOf(page, "offsite");
  let tries = 0;
  await doubleClick(page, at, async (again) => {
    tries++;
    if (again) return page.mouse.dblclick(at.x, at.y);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(600);
    await page.mouse.click(at.x, at.y);
  });
  assert.equal(tries, 2);
  assert.equal((await editor(page)).editing, true);
}));
