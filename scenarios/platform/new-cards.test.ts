// What the other added or changed shows so and is led to (F7, quality goal 1d), in headless Chromium, Firefox and WebKit: two
// people on one server, the other in Node.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BrowserContextOptions, Page } from "playwright-core";
import { newID } from "../../web/rules.ts";
import { device, FakeServer } from "../../web/test/helpers/fake-server.ts";
import { onMac } from "../../web/keys.ts";
import type { Card } from "../../web/types.ts";
import type { Invite } from "../../web/sync/crypto.ts";
import { back, ENGINES, still } from "./page.ts";
import { goTo, owns } from "./owner.ts";
import { loaded, open, pick, toList } from "./left.ts";

const PHONE: BrowserContextOptions = { viewport: { width: 375, height: 664 }, hasTouch: true };
const LONG = "Wohnungsübergabeprotokoll und Nebenkostenabrechnung";

/** `page` on `server`, from its next load on. */
async function serve(page: Page, server: FakeServer) {
  await page.exposeFunction("answer", (since: number, body: string | null) => {
    const { writes, since: from, epoch } = JSON.parse(body ?? "{}");
    return body ? server.push(writes, from, epoch) : server.pull(since);
  });
  await page.addInitScript(() => {
    // a push goes plain without it
    delete (window as { CompressionStream?: unknown }).CompressionStream;
    const { answer } = window as unknown as { answer: (since: number, body: unknown) => Promise<unknown> }, { fetch } = window;
    window.fetch = async (to, init) => {
      const url = new URL(String(to), location.href);
      return url.pathname.endsWith("/sync.php") ? Response.json(await answer(Number(url.searchParams.get("since")), init?.body ?? null)) : fetch(to, init);
    };
  });
}

/** Robin's device, `page`, on the boards Kitchen and Garden, each with a lane and a card of theirs and left there; and
 * Kim's, which `adds` a card to a board. */
async function couple(page: Page, at = { x: 170, y: 300, zoom: 1 }) {
  const server = new FakeServer(), origin = new URL("/", page.url()).href;
  await serve(page, server);
  await page.goto(new URL("/place.js", origin).href);
  const { invite, ids } = await page.evaluate(async ([origin, lane, at]) => {
    const { storage } = (await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts");
    const { Store } = (await import("/sync/store.js" as string)) as typeof import("../../web/sync/store.ts");
    const { newID } = (await import("/rules.js" as string)) as typeof import("../../web/rules.ts");
    const s = new Store(), ids: Record<string, string> = {};
    for (const title of ["Kitchen", "Garden"]) {
      ids[title] = s.createBoard(title, { lanes: [{ id: newID(), x: 0, y: 0, w: 288, h: 576, title: lane! }], cards: [{ id: newID(), x: 24, y: 72, w: 240, text: `${title} card`, color: 1 }] });
      await storage.save(`place:${ids[title]}`, at);
    }
    s.startSyncing(`${origin}sync.php`);
    await storage.save(`space:${s.state.space}`, s.state);
    await storage.save("me", { device: newID(), name: "Robin" });
    return { invite: s.invite!, ids };
  }, [origin, LONG, at] as const);
  const launch = async () => {
    await page.goto(origin);
    await loaded(page);
  };
  /** The app closed. */
  const away = () => page.goto(new URL("/place.js", origin).href);
  await launch();
  const kim = device(server, invite as Invite);
  kim.store.maker = () => "Kim";
  for (let tries = 0; !server.version && tries < 100; tries++) await page.waitForTimeout(50);
  assert.ok(server.version, "Robin’s boards are on the server");
  await kim.engine.sync();
  /** Their card `text` at `x`, `y` of board `title`, which open tabs hear of at once, as by the relay. */
  const adds = async (title: string, text: string, x: number, y: number) => {
    kim.edit(ids[title]!, (b) => b.cards.push({ id: newID(), x, y, w: 240, text, color: 2 }));
    await kim.engine.sync();
    for (const p of page.context().pages()) await p.evaluate(() => void dispatchEvent(new Event("online")));
  };
  /** They change the card there from the start on board `title`. */
  const changes = async (title: string, to: Partial<Card>) => {
    kim.edit(ids[title]!, (b) => void Object.assign(b.cards[0]!, to));
    await kim.engine.sync();
    for (const p of page.context().pages()) await p.evaluate(() => void dispatchEvent(new Event("online")));
  };
  return { launch, away, adds, changes, kim, server, ids };
}

const count = (page: Page, title: string) => page.locator(".boards-list li[data-board]", { hasText: title }).locator(".new-count");
const button = (page: Page) => page.locator("#to-new");
const tags = (page: Page) => page.evaluate(() => [...document.querySelectorAll(".card.new")].map((c) => [c.querySelector(".new-tag")!.textContent, c.querySelector(".front")!.textContent].join(" ")).sort());
const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
/** Until `read` gives `want`, for at most 5 s. */
async function comes<T>(page: Page, read: () => Promise<T>, want: T, what: string) {
  let got = await read();
  for (let tries = 0; tries < 100 && JSON.stringify(got) !== JSON.stringify(want); tries++) {
    await page.waitForTimeout(50);
    got = await read();
  }
  assert.deepEqual(got, want, what);
}
/** Whether card `text` is whole on the screen, clear of the bars and the button. */
const whole = (page: Page, text: string) => page.evaluate((text) => {
  const card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text))!.getBoundingClientRect();
  const top = document.querySelector("#top")!.getBoundingClientRect().bottom, bottom = document.querySelector("#to-new")!.getBoundingClientRect().top || document.querySelector("#bottom")!.getBoundingClientRect().top;
  return card.x >= 0 && card.right <= innerWidth && card.y >= top && card.bottom <= bottom;
}, text);
const texts = (page: Page) => page.locator(".cards > .card").count();

const each = (name: string, run: (page: Page) => Promise<void>, options?: BrowserContextOptions) => {
  for (const engine of ENGINES) test(`${name}, in ${engine}`, () => open(engine, "?demo", run, options));
};

each("a card the other added while the app was closed is marked and reached in three taps, and is new no more once seen", async (page) => {
  const { launch, away, adds } = await couple(page), dot = () => page.locator("#elsewhere").textContent();
  await pick(page, "Kitchen");
  assert.equal(await dot(), "");
  await away();
  await adds("Garden", "Ask the landlord", 2400, 1800);
  await launch();
  await comes(page, dot, "New on another board", "the dot");
  assert.ok(await page.locator("#elsewhere").isVisible());
  await page.tap('#top [data-act="boards"]');
  assert.equal(await count(page, "Garden").textContent(), "1 new");
  assert.equal(await count(page, "Kitchen").textContent(), "");
  assert.equal(await page.getByRole("button", { name: "Garden", description: "1 new" }).count(), 1);
  await page.locator(".boards-list .open", { hasText: "Garden" }).tap();
  await button(page).waitFor();
  assert.equal(await button(page).textContent(), "1 new");
  await page.getByRole("button", { name: "1 new, show next new card" }).tap();
  await comes(page, () => whole(page, "Ask the landlord"), true, "the third tap shows it");
  assert.deepEqual(await tags(page), ["New Ask the landlord"]);
  await button(page).waitFor({ state: "hidden" });
  // its mark outlasts its being seen, for as long as one is there
  await page.waitForTimeout(1800);
  assert.deepEqual(await tags(page), ["New Ask the landlord"]);
  await toList(page);
  assert.equal(await count(page, "Garden").textContent(), "");
  await pick(page, "Garden");
  assert.deepEqual(await tags(page), []);
  await away();
  await launch();
  await page.waitForSelector(".cards > .card");
  await page.waitForTimeout(500);
  assert.deepEqual([await tags(page), await dot(), await texts(page)], [[], "", 2], "nor after it is opened again");
}, PHONE);

each("a card on the board the app opens on keeps its mark, though the sync brings it, and one that comes while one is there loses it once seen", async (page) => {
  const { launch, away, adds } = await couple(page);
  await pick(page, "Kitchen");
  await away();
  await adds("Kitchen", "While away", 24, 192);
  await launch();
  await comes(page, () => tags(page), ["New While away"], "the first");
  await page.waitForTimeout(1500);
  await adds("Kitchen", "While there", 24, 288);
  await comes(page, () => tags(page), ["New While away", "New While there"], "the second");
  await comes(page, () => tags(page), ["New While away"], "one watched come");
  // a finger on it, which selects it
  await page.locator(".card", { hasText: "While away" }).tap();
  await comes(page, () => tags(page), [], "one selected");
}, PHONE);

each("a card most of which shows is not seen while its tag is off the screen or under the button, which leads to it", async (page) => {
  // as a board opens on a phone this wide: the second lane's cards show by a little over half
  const { adds } = await couple(page, { x: 205, y: 300, zoom: 0.75 });
  await pick(page, "Kitchen");
  await page.waitForTimeout(300);
  await adds("Kitchen", "Cut off", 312, 72);
  await comes(page, () => tags(page), ["New Cut off"], "it comes");
  const x = await page.evaluate(() => document.querySelector(".card.new")!.getBoundingClientRect().x);
  assert.ok(x > 280 && x < 290, `it shows from ${x}`);
  await page.waitForTimeout(1800);
  assert.deepEqual([await tags(page), await button(page).textContent()], [["New Cut off"], "1 new"], "its tag off the screen");
  const y = await page.evaluate(() => {
    const b = document.querySelector("#to-new")!.getBoundingClientRect(), { d, f } = new DOMMatrix(getComputedStyle(document.querySelector(".world")!).transform);
    return Math.ceil((b.top - f) / d / 24) * 24;
  });
  await adds("Kitchen", "Covered", -24, y);
  await comes(page, () => button(page).textContent(), "2 new", "its tag under the button");
  await page.waitForTimeout(1800);
  assert.deepEqual([await tags(page), await button(page).textContent()], [["New Covered", "New Cut off"], "2 new"], "nor is that one seen");
  await button(page).tap();
  await comes(page, () => whole(page, "Cut off"), true, "led to the one");
  await comes(page, () => tags(page), ["New Covered"], "seen there");
  await button(page).tap();
  await comes(page, () => tags(page), [], "and the other");
  await button(page).waitFor({ state: "hidden" });
}, { viewport: { width: 411, height: 800 }, hasTouch: true });

each("a card that comes with another app in front is not seen, and keeps its mark once one is back, for that visit; after a dialog's while the visit goes on", async (page) => {
  const { adds } = await couple(page);
  // as another app, a dialog or the browser's bar takes the focus, `ms` ago as it comes back
  const focus = (on: boolean, ms = 0) => page.evaluate(([on, ms]) => {
    const { now } = performance;
    if (ms) performance.now = () => now.call(performance) + (ms as number);
    document.hasFocus = () => on as boolean;
    dispatchEvent(new Event(on ? "focus" : "blur"));
  }, [on, ms]);
  await pick(page, "Kitchen");
  // past the sync the visit began with
  await page.evaluate(() => void dispatchEvent(new Event("online")));
  await page.waitForTimeout(500);
  await focus(false);
  await adds("Kitchen", "Beside", 24, 192);
  await comes(page, () => tags(page), ["New Beside"], "it comes");
  await page.waitForTimeout(1800);
  assert.equal(await count(page, "Kitchen").textContent(), "1 new", "not seen from another app");
  await focus(true);
  await comes(page, () => count(page, "Kitchen").textContent(), "", "seen");
  assert.deepEqual(await tags(page), ["New Beside"], "marked still");
  await focus(false);
  await focus(true, 5000);
  await page.waitForTimeout(300);
  assert.deepEqual(await tags(page), ["New Beside"], "after a dialog");
  await focus(false);
  await adds("Kitchen", "Later", 24, 288);
  await comes(page, () => tags(page), ["New Beside", "New Later"], "the next");
  // its sync has ended
  await page.waitForTimeout(300);
  await focus(true, 11_000);
  await comes(page, () => tags(page), ["New Later"], "another visit");
  await adds("Kitchen", "Watched", 24, 384);
  await comes(page, () => tags(page), ["New Later", "New Watched"], "one more");
  await comes(page, () => tags(page), ["New Later"], "watched come");
  assert.equal(await count(page, "Kitchen").textContent(), "", "both seen");
});

each("a new board says so on its row, its cards not, and opening it clears both", async (page) => {
  const { launch, away, kim } = await couple(page);
  await away();
  kim.store.createBoard("Trip", { lanes: [], cards: [{ id: newID(), x: 0, y: 0, w: 240, text: "Tent", color: 1 }] });
  await kim.engine.sync();
  await launch();
  await comes(page, () => count(page, "Trip").textContent(), "New", "the row");
  // on the tag itself, which is no part of the button
  await count(page, "Trip").tap();
  await page.waitForSelector(".cards > .card");
  assert.deepEqual([await tags(page), await page.locator("#elsewhere").textContent()], [[], ""]);
  await toList(page);
  assert.equal(await count(page, "Trip").textContent(), "");
}, PHONE);

each("the button leads to the new cards, and is out of the way of writing, selecting, finding and the + menu", async (page) => {
  const { adds } = await couple(page);
  await pick(page, "Kitchen");
  await page.waitForTimeout(300);
  await adds("Kitchen", "Near", 1200, 72);
  await adds("Kitchen", "Far", 2400, 72);
  await comes(page, () => button(page).textContent(), "2 new", "both");
  const gone = async (what: string, back: () => Promise<unknown>) => {
    await button(page).waitFor({ state: "hidden" });
    await back();
    await button(page).waitFor();
    assert.equal(await button(page).textContent(), "2 new", what);
  };
  await page.locator(".card", { hasText: "Kitchen card" }).tap();
  await gone("selecting", () => page.keyboard.press("Escape"));
  await page.tap('[data-act="search"]');
  await gone("finding", () => page.tap('[data-act="close-find"]'));
  await page.tap('[data-act="add"]');
  await gone("the menu", () => page.keyboard.press("Escape"));
  await page.locator(".lane .title").tap();
  await page.locator(".lane .title").tap();
  await page.waitForSelector(".lane.renaming");
  await gone("writing", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });
  await button(page).tap();
  await comes(page, () => whole(page, "Near"), true, "the nearest");
  assert.equal(await button(page).textContent(), "1 new");
  await still(page);
  await page.waitForTimeout(350);
  await button(page).tap();
  await comes(page, () => whole(page, "Far"), true, "the next");
}, PHONE);

each("tapped at any pace, the button leads to each card once and to the end, a changed back too, and its count never rises", async (page) => {
  const { launch, away, adds, changes } = await couple(page);
  await away();
  await changes("Kitchen", { notes: "Since Monday" });
  for (const [i, text] of ["One", "Two", "Three", "Four"].entries()) await adds("Kitchen", text, 1200 * (i + 1), 72);
  await launch();
  await pick(page, "Kitchen");
  await comes(page, () => button(page).textContent(), "4 new", "all");
  await page.waitForTimeout(400);
  const said = await page.evaluate(async () => {
    const b = document.querySelector<HTMLElement>("#to-new")!, said = [4], stops: string[] = [];
    // two at once, then at a pace that falls into the glide and out of it
    for (let i = 0; i < 40 && !b.hidden && !b.dataset.leaving; i++) {
      b.click();
      if (i % 5 === 0) b.click();
      await new Promise((r) => setTimeout(r, 450));
      const n = b.hidden || b.dataset.leaving ? 0 : parseInt(b.textContent!);
      if (n !== said.at(-1)) said.push(n);
      const mid = [...document.querySelectorAll<HTMLElement>(".card.new")].find((c) => { const r = c.getBoundingClientRect(); return Math.abs(r.x + r.width / 2 - innerWidth / 2) < 8; })?.innerText.match(/One|Two|Three|Four/)?.[0];
      if (mid && mid !== stops.at(-1)) stops.push(mid);
    }
    return { said, stops };
  });
  assert.deepEqual(said, { said: [4, 3, 2, 1, 0], stops: ["One", "Two", "Three", "Four"] });
  await page.waitForTimeout(1300);
  await toList(page);
  assert.equal(await count(page, "Kitchen").textContent(), "1 new", "the back is still to be turned to");
}, PHONE);

each("a tap as soon as the board looks still leads on, once one can have seen the card there, but no double tap, nor if one does something else", async (page) => {
  const { launch, away, adds } = await couple(page);
  await away();
  for (let i = 1; i <= 8; i++) await adds("Kitchen", `Card ${i}`, 1200 * i, 72);
  await launch();
  await pick(page, "Kitchen");
  await comes(page, () => button(page).textContent(), "8 new", "all");
  await page.waitForTimeout(400);
  /** Taps twice at once and, as soon as the board looks still, `times` more, then does `then`; → what the button says after. */
  const taps = (times: number, then?: "key" | "press" | "wheel" | "leave") => page.evaluate(async ([times, then]) => {
    const b = document.querySelector<HTMLElement>("#to-new")!, card = document.querySelector(".cards > .card")!, at: { t: number; x: number }[] = [];
    b.click();
    b.click();
    const t0 = performance.now();
    for (;;) {
      await new Promise(requestAnimationFrame);
      const t = performance.now(), { x } = card.getBoundingClientRect(), was = at.findLast((a) => t - a.t >= 80);
      at.push({ t, x });
      // past the time of a double click, too
      if (t - t0 > 520 && was && Math.abs(was.x - x) < 0.5) break;
    }
    for (let i = 0; i < times; i++) b.click();
    if (then === "key") document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
    if (then === "press") document.querySelector("#top")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    if (then === "wheel") document.querySelector("#board")!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 40 }));
    if (then === "leave") dispatchEvent(new Event("blur"));
    await new Promise((r) => setTimeout(r, 1300));
    return b.textContent;
  }, [times, then] as const);
  assert.equal(await taps(0), "7 new", "a double tap");
  assert.equal(await taps(1, "key"), "6 new", "a key");
  assert.equal(await taps(1, "press"), "5 new", "a press elsewhere");
  assert.equal(await taps(1, "wheel"), "4 new", "the wheel");
  assert.equal(await taps(1, "leave"), "3 new", "left");
  assert.equal(await taps(2), "1 new", "tapped as it looks still, twice");
  await comes(page, () => whole(page, "Card 7"), true, "the next but one");
}, { ...PHONE, reducedMotion: "no-preference" });

each("the button counts from where the board goes back to after writing, not from where one wrote", async (page) => {
  const { adds } = await couple(page);
  await pick(page, "Kitchen");
  await page.waitForTimeout(300);
  await page.mouse.move(187, 300);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 60);
  await page.keyboard.up("Control");
  await page.mouse.wheel(0, 90);
  await still(page);
  // below the lane, above the +: in view here, not at the 100 % one writes at
  const low = await page.evaluate(() => {
    const { a, f } = new DOMMatrix(getComputedStyle(document.querySelector(".world")!).transform);
    return { zoom: a, y: Math.ceil((innerHeight - 90 - f) / a / 24) * 24 - 72 };
  });
  assert.ok(low.zoom > 0.5 && low.zoom < 0.9 && low.y >= 576, JSON.stringify(low));
  const card = (await page.locator(".cards > .card", { hasText: "Kitchen card" }).boundingBox())!;
  for (let i = 0; i < 2; i++) await page.touchscreen.tap(card.x + 40, card.y + 16);
  await page.waitForSelector(".card.editing");
  await still(page);
  await adds("Kitchen", "Far", 2400, 72);
  await adds("Kitchen", "Low", 24, low.y);
  await comes(page, () => tags(page), ["New Far", "New Low"], "both came");
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const said: string[] = (window as unknown as { said: string[] }).said = [], b = document.querySelector<HTMLElement>("#to-new")!;
    const look = () => {
      const now = b.hidden ? "" : b.textContent!;
      if (now !== (said.at(-1) ?? "")) said.push(now);
      requestAnimationFrame(look);
    };
    look();
  });
  await page.locator('[data-act="key-done"]').tap();
  await back(page);
  await button(page).waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => (window as unknown as { said: string[] }).said), ["1 new"]);
}, PHONE);

each("the button lies over neither the +, the lane named beside it nor the bars, at a phone's width and larger text", async (page) => {
  const { adds } = await couple(page);
  await pick(page, "Kitchen");
  await adds("Kitchen", "Far", 2400, 72);
  await button(page).waitFor();
  await page.waitForSelector("#into:not([hidden])");
  for (const width of [320, 375]) for (const text of [1, 1.35, 2, 3]) {
    await page.setViewportSize({ width, height: 664 });
    await page.evaluate((text) => {
      document.documentElement.style.setProperty("--text", String(text));
      return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, text);
    const over = await page.evaluate(() => {
      const box = (q: string) => document.querySelector(q)!.getBoundingClientRect(), b = box("#to-new");
      const under = [".plus", "#into", "#top"].filter((q) => { const r = box(q); return r.x < b.right && r.right > b.x && r.y < b.bottom && r.bottom > b.y; });
      return { under, fits: b.x >= 0 && b.right <= innerWidth, tall: b.height >= 44 };
    });
    assert.deepEqual(over, { under: [], fits: true, tall: true }, `${width} wide, text × ${text}`);
  }
}, PHONE);

each("the mark is as large however far out the board is, and far out the button goes in to the card", async (page) => {
  const { adds } = await couple(page);
  await pick(page, "Kitchen");
  await adds("Kitchen", "Beside", 336, 72);
  await comes(page, () => tags(page), ["New Beside"], "marked");
  const size = () => page.evaluate(() => {
    const t = document.querySelector(".new-tag")!.getBoundingClientRect(), c = document.querySelector(".card")!.getBoundingClientRect();
    return { tag: [t.width, t.height].map(Math.round), card: Math.round(c.width) };
  });
  const was = await size();
  await page.mouse.move(600, 400);
  await page.keyboard.down("Control");
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 100);
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelector(".card")!.getBoundingClientRect().width < 120);
  const now = await size();
  assert.deepEqual(now.tag, was.tag);
  assert.ok(now.card < was.card / 2);
  await button(page).click();
  await comes(page, async () => (await size()).card, 240, "at 100 %");
  assert.ok(await whole(page, "Beside"));
});

each("an answer on a card's back, written while the app was closed, is said on its front and reached, until the card is turned", async (page) => {
  const { launch, away, changes } = await couple(page);
  await pick(page, "Garden");
  await away();
  await changes("Garden", { x: 2400, notes: "Yes, at nine" });
  await launch();
  await comes(page, () => page.locator("#elsewhere").textContent().then(async (dot) => [dot, await tags(page)]), ["", ["Back changed Garden card"]], "marked");
  await button(page).tap();
  await comes(page, () => whole(page, "Garden card"), true, "reached");
  await button(page).waitFor({ state: "hidden" });
  assert.equal(await page.locator(".cards > .card.turned").count(), 0, "not turned by it");
  await page.waitForTimeout(1800);
  await toList(page);
  assert.equal(await count(page, "Garden").textContent(), "1 new", "its front in view says nothing of its back");
  await pick(page, "Garden");
  await page.locator(".cards > .card").tap();
  await page.waitForSelector(".card.selected");
  assert.deepEqual(await tags(page), ["Back changed Garden card"], "nor does selecting it");
  await page.tap('[data-act="turn"]');
  await page.waitForSelector(".cards > .card.turned");
  await frames(page);
  assert.deepEqual(await tags(page), [], "turned while selected, it is seen at once");
  await page.tap('[data-act="turn"]');
  await comes(page, () => tags(page), [], "its front again");
  await away();
  await launch();
  await page.waitForSelector(".cards > .card");
  await page.waitForTimeout(500);
  assert.deepEqual([await tags(page), await page.locator(".cards .back .notes").textContent()], [[], "Yes, at nine"], "nor after the app is opened again");
}, PHONE);

each("a card changed on both sides counts once and says which is left to see, and one changed again in it is marked again", async (page) => {
  const { launch, away, changes } = await couple(page), n = () => count(page, "Kitchen").textContent();
  await pick(page, "Kitchen");
  await away();
  await changes("Kitchen", { x: 2400, text: "Electrician at ten", notes: "Ring twice" });
  await launch();
  await comes(page, () => tags(page), ["Changed Electrician at ten"], "marked");
  assert.deepEqual([await n(), await button(page).textContent()], ["1 new", "1 new"]);
  await button(page).click();
  await comes(page, () => whole(page, "Electrician"), true, "reached");
  assert.match((await page.locator(".cards > .card").textContent())!, /^Changed\s*Electrician/, "a screen reader says it first");
  await comes(page, () => tags(page), ["Back changed Electrician at ten"], "the front seen, the back is what is left");
  assert.equal(await n(), "1 new");
  const at = (await page.locator(".cards > .card").boundingBox())!;
  await page.mouse.click(at.x + 40, at.y + 20);
  await comes(page, () => tags(page), ["Back changed Electrician at ten"], "the front selected");
  await page.keyboard.press("Escape");
  await page.mouse.move(at.x + 45, at.y + 20);
  // the one under the pointer, not selected
  await page.keyboard.press("Space");
  await page.waitForSelector(".cards > .card.turned");
  await frames(page);
  assert.deepEqual([await tags(page), await n()], [["Changed Electrician at ten"], "1 new"], "turned");
  await comes(page, () => tags(page), [], "its back seen");
  assert.equal(await n(), "");
  await page.keyboard.press("Space");
  await page.waitForSelector(".cards > .card:not(.turned)");
  await page.waitForTimeout(300);
  assert.deepEqual(await tags(page), [], "its front again");
  for (const text of ["Electrician at noon", "Electrician at one"]) {
    await changes("Kitchen", { text });
    await comes(page, () => tags(page), [`Changed ${text}`], text);
    assert.equal(await n(), "1 new");
    await comes(page, () => tags(page), [], `${text}, watched`);
    assert.equal(await n(), "");
  }
});

/** Tab `a` on Kitchen without the boards, and `b`, which has them, on Garden, not looked at. */
async function twoTabs(a: Page) {
  const world = await couple(a), { server, ids } = world;
  await pick(a, "Kitchen");
  const b = await a.context().newPage(), looks = (on: boolean) => a.evaluate((on) => void (document.hasFocus = () => on), on);
  await serve(b, server);
  await b.goto(new URL("/", a.url()).href);
  await loaded(b);
  await b.waitForTimeout(500);
  await pick(b, "Garden");
  await b.evaluate(() => void (document.hasFocus = () => false));
  /** The other holds card `id`, or none, as the tab with the boards tells it. */
  const holds = (id: string | null) => b.evaluate(([board, id]) => {
    const w = window as unknown as { posts?: (m: unknown) => void };
    if (!w.posts) {
      const { postMessage } = BroadcastChannel.prototype, wire = new BroadcastChannel("breezy-boards");
      w.posts = (m) => postMessage.call(wire, m);
      BroadcastChannel.prototype.postMessage = function (m) {
        if (!m.live) postMessage.call(this, m);
      };
    }
    w.posts({ live: { [board!]: { items: {}, taken: id ? { [id]: { device: "k", name: "Kim", colour: "#c33" } } : {} } } });
  }, [ids.Kitchen!, id] as const);
  return { ...world, b, looks, holds };
}

each("of two tabs, what is looked at in the one without the boards is changed in neither, but for a later change it never showed; a card says nothing while the other holds it", async (a) => {
  const { changes, b, looks, holds } = await twoTabs(a);
  const n = async () => [await count(a, "Kitchen").textContent(), await count(b, "Kitchen").textContent()];
  await looks(false);
  await changes("Kitchen", { text: "At ten" });
  await comes(a, n, ["1 new", "1 new"], "both say so");
  await comes(a, () => tags(a), ["Changed At ten"], "marked in the tab that shows it");
  await looks(true);
  await comes(a, n, ["", ""], "seen for both");

  // what the first says it looked at waits
  await a.evaluate(() => {
    const { postMessage } = BroadcastChannel.prototype, w = window as unknown as { late: (() => void)[] };
    w.late = [];
    BroadcastChannel.prototype.postMessage = function (m) {
      if (m.looked) w.late.push(() => postMessage.call(this, m));
      else postMessage.call(this, m);
    };
  });
  await changes("Kitchen", { text: "At noon" });
  await comes(a, n, ["", "1 new"], "seen in the one alone");
  await looks(false);
  await changes("Kitchen", { text: "At one" });
  await comes(a, () => tags(a), ["Changed At one"], "the later one");
  await a.evaluate(() => (window as unknown as { late: (() => void)[] }).late.splice(0).forEach((go) => go()));
  await a.waitForTimeout(500);
  assert.deepEqual(await n(), ["1 new", "1 new"], "not seen by what was looked at before");

  const id = await a.locator(".cards > .card").getAttribute("data-id");
  await holds(id);
  await a.waitForSelector(".cards > .card.taken");
  await frames(a);
  assert.deepEqual(await tags(a), [], "held");
  await comes(a, () => count(a, "Kitchen").textContent(), "", "nor counted");
  const said = await a.evaluate(() => {
    const w = window as unknown as { said: number };
    w.said = 0;
    new MutationObserver(() => (w.said += document.querySelectorAll(".new-tag").length)).observe(document.querySelector(".cards")!, { childList: true, subtree: true });
    return w.said;
  });
  assert.equal(said, 0);
  await looks(true);
  for (const text of ["At t", "At tw", "At two"]) {
    await changes("Kitchen", { text });
    await holds(id);
    await a.locator(".cards .front", { hasText: text }).waitFor();
    await a.waitForTimeout(500);
  }
  assert.equal(await a.evaluate(() => (window as unknown as { said: number }).said), 0, "no tag as they write");
  await looks(false);
  await holds(null);
  await comes(a, () => tags(a), ["Changed At two"], "let go");
  await looks(true);
  await comes(a, () => count(a, "Kitchen").textContent(), "", "seen");
  assert.equal(await count(b, "Kitchen").textContent(), "1 new", "the other tab was not told");
  await goTo(a);
  await owns(a);
  await a.waitForTimeout(300);
  assert.equal(await count(a, "Kitchen").textContent(), "", "seen still, with the boards itself");
});

each("a card the other is still writing stays new until they let go, and is seen a second after", async (a) => {
  const { adds, changes, looks, holds, kim, ids } = await twoTabs(a);
  await a.evaluate(() => {
    const said: string[] = (window as unknown as { said: string[] }).said = [];
    new MutationObserver(() => {
      const now = [...document.querySelectorAll(".new-tag")].map((t) => t.textContent!).join();
      if (now !== said.at(-1)) said.push(now);
    }).observe(document.querySelector(".cards")!, { childList: true, subtree: true, characterData: true });
  });
  const writes = async (text: string) => {
    kim.edit(ids.Kitchen!, (b) => void (b.cards.find((c) => c.text.startsWith("Elec"))!.text = text));
    // what they do to another card has the tabs hear of both
    await changes("Kitchen", {});
  };
  await looks(false);
  await holds(null);
  await looks(true);
  await adds("Kitchen", "Elec", 24, 192);
  const id = kim.store.board(ids.Kitchen!).cards.find((c) => c.text === "Elec")!.id;
  await holds(id);
  await comes(a, () => tags(a), ["New Elec"], "it comes");
  await a.waitForTimeout(1800);
  assert.deepEqual([await tags(a), await count(a, "Kitchen").textContent()], [["New Elec"], "1 new"], "held");
  await holds(id);
  await writes("Electrician");
  await comes(a, () => tags(a), ["New Electrician"], "written on");
  await a.waitForTimeout(1300);
  await holds(null);
  await a.waitForFunction(() => !document.querySelector(".cards > .card.taken"));
  await a.waitForTimeout(600);
  assert.deepEqual([await tags(a), await count(a, "Kitchen").textContent()], [["New Electrician"], "1 new"], "let go, for less than a second");
  await comes(a, () => tags(a), [], "watched come");
  assert.equal(await count(a, "Kitchen").textContent(), "");
  assert.deepEqual(await a.evaluate(() => (window as unknown as { said: string[] }).said), ["New", ""]);
});

each("a card left selected keeps the mark of what comes to it, with no one there and another taken from the selection, and one selected out of view loses it as it comes into view", async (a) => {
  const { adds, changes, b, looks, holds, kim, ids } = await twoTabs(a);
  await adds("Kitchen", "Spare", 24, 192);
  await comes(a, () => tags(a), ["New Spare"], "it comes");
  await comes(a, () => tags(a), [], "watched");
  const all = onMac(await a.evaluate(() => navigator.userAgent)) ? "Meta+a" : "Control+a", chosen = () => a.locator(".cards > .card.selected").count();
  await a.keyboard.press(all);
  await comes(a, chosen, 2, "both selected");
  // a tab one acts in has the boards
  await owns(a);
  await looks(false);
  await goTo(b);
  await owns(b);
  await changes("Kitchen", { text: "At ten" });
  await comes(a, () => tags(a), ["Changed At ten"], "marked");
  await holds(kim.store.board(ids.Kitchen!).cards[1]!.id);
  await comes(a, chosen, 1, "the other takes one");
  await a.waitForTimeout(1500);
  assert.deepEqual([await tags(a), await count(a, "Kitchen").textContent()], [["Changed At ten"], "1 new"], "not looked at");
  await looks(true);
  await comes(a, () => count(a, "Kitchen").textContent(), "", "seen by who is back");
  assert.deepEqual(await tags(a), ["Changed At ten"], "marked still");

  await holds(null);
  await a.keyboard.press("Escape");
  await looks(false);
  await changes("Kitchen", { x: 2400, text: "At noon" });
  await comes(a, () => count(a, "Kitchen").textContent(), "1 new", "out of view");
  await looks(true);
  await a.keyboard.press(all);
  await a.waitForTimeout(1500);
  assert.deepEqual([await tags(a), await count(a, "Kitchen").textContent()], [["Changed At noon"], "1 new"], "selected out of view");
  await a.mouse.move(700, 600);
  await a.mouse.wheel(2000, 0);
  await still(a);
  // before the second it takes to be seen
  await a.waitForFunction(() => !document.querySelector(".new-tag"), null, { timeout: 700 });
});

each("of two tabs, the one without the boards marks what is new too, and what is seen in it is new in neither", async (a) => {
  const { adds, server } = await couple(a);
  await pick(a, "Kitchen");
  const b = await a.context().newPage();
  await serve(b, server);
  await b.goto(new URL("/", a.url()).href);
  await loaded(b);
  // `b` has the boards; both show the drawer
  await b.waitForTimeout(500);
  await pick(b, "Garden");
  await a.evaluate(() => void (document.hasFocus = () => false));
  await b.evaluate(() => void (document.hasFocus = () => false));
  await adds("Kitchen", "Seen in the other", 24, 192);
  for (const page of [a, b]) await comes(page, () => count(page, "Kitchen").textContent(), "1 new", "both say so");
  await comes(a, () => tags(a), ["New Seen in the other"], "marked in the tab that shows it");
  await a.evaluate(() => void (document.hasFocus = () => true));
  for (const page of [a, b]) await comes(page, () => count(page, "Kitchen").textContent(), "", "seen for both");
  // and once this one has the boards itself, though the other went on without having heard of the next
  await a.evaluate(() => {
    const { postMessage } = BroadcastChannel.prototype;
    BroadcastChannel.prototype.postMessage = function (m) {
      if (!m.seen) postMessage.call(this, m);
    };
  });
  await adds("Kitchen", "Not told of", 24, 288);
  await comes(b, () => count(b, "Kitchen").textContent(), "1 new", "it comes");
  await a.waitForTimeout(1500);
  assert.deepEqual([await count(a, "Kitchen").textContent(), await count(b, "Kitchen").textContent()], ["", "1 new"], "seen in the one alone");
  await goTo(a);
  await owns(a);
  await a.waitForTimeout(300);
  assert.equal(await count(a, "Kitchen").textContent(), "");
});
