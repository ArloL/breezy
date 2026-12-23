// The app opened again, on the board it had open and where that was left, in headless Chromium, Firefox and WebKit.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, doubleClick, ENGINES } from "./page.ts";

const open = demo();
const CARD = "Plan the offsite";

/** What a person sees: the board or the list, and on the board where the sample's first card lies, and how large. */
const seen = (page: Page) => page.evaluate((text) => {
  const screen = document.body.dataset.screen!, card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text));
  if (screen !== "board" || !card) return { screen };
  const r = card.getBoundingClientRect();
  return { screen, x: r.x, y: r.y, w: r.width };
}, CARD);
type Seen = { screen: string; x?: number; y?: number; w?: number };

/** `seen` once two looks 150 ms apart agree. */
async function rested(page: Page): Promise<Seen> {
  for (let was = ""; ; await page.waitForTimeout(150)) {
    const now = await seen(page);
    if (JSON.stringify(now) === was) return now;
    was = JSON.stringify(now);
  }
}

function alike(now: Seen, was: Seen, what: string, by = { x: 0, y: 0 }) {
  const near = (a?: number, b?: number, d = 0) => Math.abs(a! - b! - d) < 1.5;
  assert.ok(now.screen === was.screen && near(now.x, was.x, by.x) && near(now.y, was.y, by.y) && near(now.w, was.w), `${what}: ${JSON.stringify(now)}, left as ${JSON.stringify(was)}`);
}

/** Once the boards are read, the list drawn first, whichever is shown, and a frame has come: a board's cards are drawn in
 * its first, which WebKit on CI may be long in giving. */
const loaded = (page: Page) => page.waitForFunction(() => document.querySelector(".boards-list .new") && new Promise((r) => requestAnimationFrame(() => r(true))));
const toList = (page: Page) => page.click('[data-act="boards"]');
const pick = async (page: Page, title: string) => {
  await page.locator(".boards-list .open", { hasText: title }).click();
  await page.waitForFunction(() => document.body.dataset.screen === "board" && new Promise((r) => requestAnimationFrame(() => r(true))));
};
const reload = async (page: Page) => {
  await page.reload();
  await loaded(page);
};

/** The app opened again, by a new tab, once what it keeps under a key was changed; `change` gives both by the open board's id. */
async function kept(page: Page, change: (id: string) => [string, unknown]) {
  const again = page.url();
  // a page of the site that the app does not run in
  await page.goto(new URL("/place.js", origin).href);
  const db = (f: string) => page.evaluate(`new Promise((done, no) => {
    const r = indexedDB.open("breezy");
    r.onerror = () => no(r.error);
    r.onsuccess = () => { const s = r.result.transaction("state", "readwrite").objectStore("state"), q = ${f}; q.onsuccess = () => { r.result.close(); done(q.result); }; };
  })`);
  const [key, value] = change((await db(`s.get("open")`) as { open: string }).open);
  await db(`s.put(${JSON.stringify(value)}, ${JSON.stringify(key)})`);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(again);
  await loaded(page);
}

/** Moves the board by a wheel, zooms out by a ⌃-wheel, and returns what then shows. */
async function move(page: Page, x: number, y: number) {
  const from = await rested(page);
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(x, y);
  await page.waitForFunction(([text, x]) => {
    const card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text as string))!;
    return Math.abs(card.getBoundingClientRect().x - (x as number)) > 20;
  }, [CARD, from.x!]);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 20);
  await page.keyboard.up("Control");
  await page.waitForFunction(([text, w]) => {
    const card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text as string))!;
    return card.getBoundingClientRect().width < (w as number) - 1;
  }, [CARD, from.w!]);
  return rested(page);
}

/** The site itself, its sample board opened for the first time. */
async function start(page: Page, pan: string) {
  await page.goto("about:blank");
  await page.goto(new URL(`/?pan=${pan}`, site(page)).href);
  await loaded(page);
  assert.equal((await seen(page)).screen, "boards", "a first launch shows the list");
  await pick(page, "Sample");
  return rested(page);
}
let origin = "";
const site = (page: Page) => (page.url().startsWith("http") ? (origin = new URL("/", page.url()).href) : origin);
const at = (run: (page: Page, pan: string) => Promise<void>) => (engine: (typeof ENGINES)[number], pan: string) =>
  open(engine, "?demo", async (page) => {
    site(page);
    await run(page, pan);
  });
const each = (name: string, run: (page: Page, pan: string) => Promise<void>) => {
  for (const engine of ENGINES) for (const pan of ["camera", "native"]) test(`${name}, panning by ${pan}, in ${engine}`, () => at(run)(engine, pan));
};

each("a board opens where it was left, after the list and after a reload, and the list if that was open", async (page, pan) => {
  const first = await start(page, pan);
  // its lanes' 720 pt and 48 pt around them, in the 666 between the bars
  assert.ok(Math.abs(first.w! - (240 * 666) / 816) < 1, `a first opening shows all of the board, its card ${first.w} wide`);
  const left = await move(page, 130, 90);
  await toList(page);
  await pick(page, "Sample");
  alike(await rested(page), left, "after the list");
  await reload(page);
  alike(await rested(page), left, "after a reload");
  // unmoved, it stays there however often
  for (let i = 0; i < 3; i++) await reload(page);
  alike(await rested(page), left, "after four reloads");
  await toList(page);
  await reload(page);
  assert.equal((await rested(page)).screen, "boards", "the list was open");
  await pick(page, "Sample");
  alike(await rested(page), left, "from the list after a reload");
});

each("in a window of another size, what was in the middle is in the middle", async (page, pan) => {
  await start(page, pan);
  const left = await move(page, 130, 90);
  await toList(page);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForFunction(() => innerWidth === 900);
  await pick(page, "Sample");
  alike(await rested(page), left, "in a smaller window", { x: -150, y: -50 });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForFunction(() => innerWidth === 1200);
});

each("a board with nothing where it was left opens as at first", async (page, pan) => {
  const first = await start(page, pan);
  // left where its cards have since moved away
  await kept(page, (id) => [`place:${id}`, { x: 50000, y: 50000, zoom: 1 }]);
  alike(await rested(page), first, "nothing in sight");
});

type Item = [x: number, y: number];
/** The site opened on the list, its device holding one board, "Kept", with a card at each of `cards`, left at `place`; of
 * a space whose server does not answer when `shared`. */
async function keeping(page: Page, pan: string, cards: Item[], place?: { x: number; y: number; zoom: number }, shared = false) {
  await page.goto(new URL("/place.js", origin).href);
  await page.evaluate(() => new Promise<void>((done, no) => {
    sessionStorage.clear();
    const r = indexedDB.deleteDatabase("breezy");
    r.onsuccess = () => done();
    r.onerror = () => no(r.error);
  }));
  await page.evaluate(async ([cards, place, shared]) => {
    const { storage } = (await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts");
    const { Store } = (await import("/sync/store.js" as string)) as typeof import("../../web/sync/store.ts");
    const s = new Store(), id = s.createBoard("Kept", { lanes: [], cards: cards.map(([x, y], i) => ({ id: crypto.randomUUID(), x, y, w: 240, text: `Card ${i}`, color: 1 })) });
    if (shared) s.startSyncing("http://localhost:1/sync.php");
    await storage.save(shared ? `space:${s.state.space}` : "local", s.state);
    if (place) await storage.save(`place:${id}`, place);
  }, [cards, place, shared] as const);
  await page.goto(`${origin}?pan=${pan}`);
  await loaded(page);
}

/** From here on a sync waits for `arrive`, which then brings a card at each of `cards`; `failing`, the first finds no
 * server and the next one waits. */
const slowSync = (page: Page, cards: Item[], failing = false) => page.evaluate(async ([cards, failing]) => {
  const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
  const { changes } = (await import("/sync/records.js" as string)) as typeof import("../../web/sync/records.ts");
  let fail = failing;
  SyncEngine.prototype.cycle = async function () {
    if (fail) {
      fail = false;
      setTimeout(() => this.sync(), 100);
      return this.update("offline");
    }
    await new Promise<void>((r) => ((window as unknown as { arrive: () => void }).arrive = r));
    SyncEngine.prototype.cycle = async () => {};
    const { store } = this, change = store.onChange;
    store.onChange = (boards) => change(boards, true);
    store.apply(changes({ cards: [], lanes: [] }, { lanes: [], cards: cards.map(([x, y], i) => ({ id: crypto.randomUUID(), x, y, w: 240, text: `New ${i}`, color: 2 })) }, store.boards()[0]!.id, {}));
    store.onChange = change;
    this.lastCycle = this.clock();
    this.update("synced");
  };
}, [cards, failing] as const);
const arrive = async (page: Page) => {
  await page.waitForFunction(() => "arrive" in window);
  await page.evaluate(() => (window as unknown as { arrive: () => void }).arrive());
};

/** How many of the board's cards the window shows, between the bars, of how many, and how wide each is, once that stands still. */
async function shows(page: Page) {
  const look = () => page.evaluate(() => {
    const top = document.querySelector("#top")!.getBoundingClientRect().bottom, all = [...document.querySelectorAll(".cards > .card")].map((c) => c.getBoundingClientRect());
    return { shown: all.filter((r) => r.right > 0 && r.x < innerWidth && r.bottom > top && r.y < innerHeight).length, of: all.length, wide: Math.round(all[0]?.width ?? 0), x: Math.round(all[0]?.x ?? 0) };
  });
  for (let was = ""; ; await page.waitForTimeout(150)) {
    const now = await look();
    if (JSON.stringify(now) === was) return now;
    was = JSON.stringify(now);
  }
}
/** Where each lane and card is on the screen, from the left, once they stand still for 150 ms. */
async function lies(page: Page) {
  const look = () => page.evaluate(() => [...document.querySelectorAll(".lanes > .lane, .cards > .card")].map((e) => {
    const r = e.getBoundingClientRect();
    return [r.x, r.y, r.width].map(Math.round) as [number, number, number];
  }).sort((a, b) => a[0] - b[0]));
  for (let was = ""; ; await page.waitForTimeout(150)) {
    const now = await look();
    if (JSON.stringify(now) === was) return now;
    was = JSON.stringify(now);
  }
}
const FAR: Item[] = [[6000, -4000], [6000, -3856], [6264, -4000]];

each("a board first opened, or with nothing where it was left, shows its cards wherever they are, with no server too", async (page, pan) => {
  for (const [place, shared] of [[undefined, false], [{ x: 50000, y: 50000, zoom: 1 }, false], [undefined, true], [{ x: 50000, y: 50000, zoom: 1 }, true]] as const) {
    await keeping(page, pan, FAR, place, shared);
    await pick(page, "Kept");
    const now = await shows(page);
    assert.deepEqual([now.shown, now.of, now.wide], [3, 3, 240], `left at ${JSON.stringify(place)}, shared ${shared}`);
    assert.ok(await page.locator("#zoom-level").isHidden(), "the zoom it opens at is no change to show, as on the Mac");
    // opened again it is where it was
    await reload(page);
    assert.deepEqual(await shows(page), now);
  }
});

async function twoLanes(page: Page) {
  for (let i = 1; i <= 2; i++) {
    await page.click('[data-act="add"]');
    await page.click('[data-act="new-lane"]');
    await page.keyboard.type(`Lane ${i}`);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await page.waitForFunction((n) => document.querySelectorAll(".lanes > .lane").length === n, i);
  }
}
async function oneCard(page: Page) {
  await doubleClick(page, { x: 400, y: 400 });
  await page.keyboard.type("Card");
  await page.keyboard.press("Escape");
}
const listAndBack = async (page: Page) => {
  await toList(page);
  await pick(page, "Kept");
};
each("a board filled where it opened empty opens there again, after the list and after a reload", async (page, pan) => {
  // the last was left before where its cards have since been deleted
  for (const [fill, again, place] of [[twoLanes, reload], [oneCard, listAndBack], [twoLanes, listAndBack, { x: 50000, y: 50000, zoom: 1 }]] as const) {
    await keeping(page, pan, [], place);
    await pick(page, "Kept");
    await fill(page);
    const left = await lies(page);
    assert.ok(left.length);
    await again(page);
    assert.deepEqual(await lies(page), left, `${fill.name}, ${again.name}, left before at ${JSON.stringify(place)}`);
  }
});

each("a board opened empty and left before its cards came opens on all of them", async (page, pan) => {
  await keeping(page, pan, []);
  await slowSync(page, [[0, 0], [3000, 0]]);
  await pick(page, "Kept");
  await shows(page);
  await toList(page);
  await arrive(page);
  await page.waitForTimeout(100);
  await pick(page, "Kept");
  const now = await shows(page);
  assert.deepEqual([now.shown, now.of], [2, 2]);
});

/** The open board's first sync brings nothing; from then on `push` brings lanes and cards as the relay's pushed records
 * do, with no word of the sync's own. */
async function emptySync(page: Page) {
  await page.evaluate(async () => {
    const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
    const { changes } = (await import("/sync/records.js" as string)) as typeof import("../../web/sync/records.ts");
    let first = true;
    SyncEngine.prototype.cycle = async function () {
      this.lastCycle = this.clock();
      // a later one, as at a reopening, says so too
      if (!first) return this.update("synced");
      first = false;
      const { store } = this, change = store.onChange;
      (window as unknown as { push: (lanes: Item[], cards: Item[]) => void }).push = (lanes, cards) => {
        const id = store.boards()[0]!.id, was = store.board(id);
        store.onChange = (boards) => change(boards, true);
        store.apply(changes(was, {
          lanes: [...was.lanes, ...lanes.map(([x, y]) => ({ id: crypto.randomUUID(), x, y, w: 264, h: 480, title: "Theirs" }))],
          cards: [...was.cards, ...cards.map(([x, y]) => ({ id: crypto.randomUUID(), x, y, w: 240, text: "Theirs", color: 2 }))],
        }, id, {}));
        store.onChange = change;
      };
      this.update("synced");
    };
  });
}
const push = async (page: Page, lanes: Item[], cards: Item[]) => {
  await page.waitForFunction(() => "push" in window);
  await page.evaluate(([lanes, cards]) => (window as unknown as { push: (l: Item[], c: Item[]) => void }).push(lanes!, cards!), [lanes, cards]);
};
/** An empty shared board, opened, its first sync in. */
async function emptyShared(page: Page, pan: string) {
  await keeping(page, pan, [], undefined, true);
  await emptySync(page);
  await pick(page, "Kept");
  await page.waitForFunction(() => "push" in window);
}

each("the first things of the other on a board opened empty are gone to, once", async (page, pan) => {
  await emptyShared(page, pan);
  await push(page, [[6000, -4000]], []);
  await page.waitForSelector(".lanes > .lane");
  const lane = await lies(page);
  assert.ok(lane[0]![0] > 0 && lane[0]![0] < 1200 && lane[0]![1] > 0 && lane[0]![1] < 800, `the lane at ${lane[0]}`);
  assert.ok(await page.locator("#zoom-level").isHidden(), "the zoom it goes to is no change to show");
  await push(page, [], [[6012, -3940]]);
  await page.waitForSelector(".cards > .card");
  assert.equal((await shows(page)).shown, 1);
  const was = await lies(page);
  await push(page, [], [[12000, -4000]]);
  await page.waitForFunction(() => document.querySelectorAll(".cards > .card").length === 2);
  assert.deepEqual((await lies(page)).slice(0, 2), was, "a second thing of theirs");
});

each("a board opened empty stays where its person panned, or writes their first card", async (page, pan) => {
  const touches = {
    panned: () => page.mouse.wheel(0, 60),
    writing: async () => {
      await doubleClick(page, { x: 400, y: 400 });
      await page.keyboard.type("Mine");
    },
  };
  for (const [what, touch] of Object.entries(touches)) {
    await emptyShared(page, pan);
    await page.mouse.move(600, 400);
    await touch();
    const before = await lies(page);
    await push(page, [], [[6000, -4000]]);
    await page.waitForFunction((n) => document.querySelectorAll(".cards > .card").length === n, before.length + 1);
    assert.equal((await shows(page)).shown, before.length, what);
    if (before.length) assert.ok((await lies(page)).some((c) => String(c) === String(before[0])), `${what}: mine stays`);
  }
});

each("a board opened empty, left and opened again still goes to the first things, and keeps that place", async (page, pan) => {
  await emptyShared(page, pan);
  await toList(page);
  await pick(page, "Kept");
  await push(page, [], FAR);
  await page.waitForSelector(".cards > .card");
  assert.equal((await shows(page)).shown, 3);
  const went = await lies(page);
  await listAndBack(page);
  assert.deepEqual(await lies(page), went);
});

each("cards that come with the first sync are shown, once", async (page, pan) => {
  for (const failing of [false, true]) {
    await keeping(page, pan, []);
    await slowSync(page, FAR, failing);
    await pick(page, "Kept");
    assert.equal((await shows(page)).of, 0);
    await arrive(page);
    await page.waitForSelector(".cards > .card");
    const now = await shows(page);
    assert.ok(await page.locator("#zoom-level").isHidden(), "the zoom it goes to is no change to show");
    assert.deepEqual([now.shown, now.of], [3, 3], `the first sync failing: ${failing}`);
  }
});

each("cards that come with the first sync move no view its person has touched", async (page, pan) => {
  const touches: { [what: string]: () => Promise<void> } = {
    "panned and back": async () => {
      await page.mouse.wheel(0, 60);
      await page.waitForTimeout(300);
      await page.mouse.wheel(0, -60);
      await page.waitForTimeout(300);
    },
    tapped: () => page.mouse.click(600, 400),
    typed: () => page.keyboard.press("a"),
  };
  for (const [what, touch] of Object.entries(touches)) {
    await keeping(page, pan, []);
    await page.mouse.move(600, 400);
    await slowSync(page, FAR);
    await pick(page, "Kept");
    await shows(page);
    await touch();
    await arrive(page);
    await page.waitForSelector(".cards > .card");
    assert.deepEqual([(await shows(page)).shown, (await shows(page)).of], [0, 3], what);
  }
});

each("deleting the cards in view, a slow first sync moves nothing", async (page, pan) => {
  await keeping(page, pan, [[0, 0], [9000, 9000]], { x: 9120, y: 9024, zoom: 1 });
  await slowSync(page, []);
  await pick(page, "Kept");
  assert.equal((await shows(page)).shown, 1);
  await page.mouse.click(600, 400);
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => document.querySelectorAll(".cards > .card").length === 1);
  await arrive(page);
  assert.deepEqual([(await shows(page)).shown, (await shows(page)).of], [0, 1]);
});

each("a board whose cards all turn out to have moved away goes to them", async (page, pan) => {
  await start(page, pan);
  await move(page, 130, 90);
  await toList(page);
  // the first sync after opening brings the others' changes
  await page.evaluate(async () => {
    const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
    SyncEngine.prototype.cycle = async function () {
      SyncEngine.prototype.cycle = async () => {};
      await new Promise((r) => setTimeout(r, 300));
      const { store } = this, change = store.onChange, b = store.board(store.boards()[0]!.id);
      store.onChange = (boards) => change(boards, true);
      store.apply(Object.fromEntries([...b.cards, ...b.lanes].map((i) => [i.id, { fields: { pos: [i.x - 24000, i.y] } }])) as never);
      store.onChange = change;
      this.lastCycle = this.clock();
      this.update("synced");
    };
  });
  await pick(page, "Sample");
  assert.ok((await shows(page)).shown, "where it was left, before the changes come");
  await page.waitForTimeout(500);
  const now = await shows(page);
  assert.deepEqual([now.shown, now.wide], [now.of, 196]);
});

each("a start on a board shows no list before it", async (page, pan) => {
  await start(page, pan);
  await page.addInitScript(() => {
    const frames: string[] = ((window as unknown as { frames: string[] }).frames = []);
    const look = () => {
      const list = document.getElementById("boards");
      if (list) frames.push(getComputedStyle(list).display === "none" ? "" : "list");
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const frames = async () => {
    await page.reload();
    await loaded(page);
    await page.waitForTimeout(100);
    return page.evaluate(() => (window as unknown as { frames: string[] }).frames);
  };
  for (let i = 0; i < 3; i++) {
    const seen = await frames();
    assert.ok(seen.length && !seen.includes("list"), `${seen.length} frames, the list in ${seen.filter((f) => f).length}`);
  }
  await toList(page);
  assert.equal((await frames()).at(-1), "list", "left on the list, it shows");
});

// what of the strip's colour (#655) a browser without that strip can show
each("the top bar is there from the first frame, empty but on a board", async (page, pan) => {
  await start(page, pan);
  await page.addInitScript(() => {
    const frames: string[] = ((window as unknown as { frames: string[] }).frames = []);
    const look = () => {
      const bar = document.getElementById("top");
      if (bar) frames.push([document.body.dataset.screen, bar.getClientRects().length, [...bar.querySelectorAll("button")].some((b) => getComputedStyle(b).visibility === "visible")].join());
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.reload();
  await loaded(page);
  await page.waitForFunction(() => document.body.dataset.screen === "board");
  await toList(page);
  await page.click(".boards-list .open");
  await page.waitForTimeout(100);
  const frames = new Set(await page.evaluate(() => (window as unknown as { frames: string[] }).frames));
  frames.delete("opening,1,false"); // over before the first frame on a fast start
  assert.deepEqual([...frames].sort(), ["board,1,true", "boards,1,false"]);
});

// iOS shortens the Home Screen app by the keyboard, 812 pt to 596. Playwright's Firefox is no phone, and its WebKit phone takes no wheel
test("a board left with a phone's keyboard up opens at the same place without it, in chromium", () => open("chromium", "?demo", async (page) => {
  site(page);
  await start(page, "camera");
  await page.setViewportSize({ width: 402, height: 596 });
  await page.waitForFunction(() => innerHeight === 596);
  const left = await move(page, 60, 40);
  await toList(page);
  await page.setViewportSize({ width: 402, height: 812 });
  await page.waitForFunction(() => innerHeight === 812);
  await pick(page, "Sample");
  alike(await rested(page), left, "opened again");
}, { viewport: { width: 402, height: 812 }, hasTouch: true, isMobile: true }));

for (const engine of ENGINES) test(`an invite's link shows the list and its question, and a board gone the list, in ${engine}`, () => open(engine, "?demo", async (page) => {
  site(page);
  await start(page, "camera");
  await page.goto("about:blank");
  await page.goto(`${origin}#join=nonsense`);
  await page.waitForSelector("#sheet:not([hidden])");
  assert.equal((await seen(page)).screen, "boards");
  await page.goto("about:blank");
  await page.goto(origin);
  await loaded(page);
  await pick(page, "Sample");
  await kept(page, () => ["open", { tab: "another", open: "a board deleted since" }]);
  assert.deepEqual(await rested(page), { screen: "boards" });
  assert.equal(await page.locator("#sheet:not([hidden])").count(), 0, "nothing is said of it");
}));

for (const engine of ENGINES) test(`two tabs each come back to their own board, in ${engine}`, () => open(engine, "?demo", async (page) => {
  site(page);
  await start(page, "camera");
  const other = await page.context().newPage();
  const useHere = async (p: Page) => {
    await p.click('#sheet:not([hidden]) [data-sheet="ok"]');
    await loaded(p);
  };
  await other.goto(origin);
  await useHere(other);
  assert.equal((await rested(other)).screen, "board", "a new tab opens on the board open last");
  await toList(other);
  await other.click("button.new");
  await other.locator("#sheet input").fill("Other");
  await other.keyboard.press("Enter");
  await other.waitForFunction(() => document.body.dataset.screen === "board");
  // the first tab has loaded again, to ask for the boards back
  await page.waitForSelector('#sheet:not([hidden]) [data-sheet="ok"]');
  await useHere(page);
  assert.ok((await rested(page)).x !== undefined, "the first tab shows the sample again");
  await other.waitForSelector('#sheet:not([hidden]) [data-sheet="ok"]');
  await useHere(other);
  assert.deepEqual(await rested(other), { screen: "board" }, "the other tab its own, with no card on it");
}));
