// A board opened on its cards, in headless Chromium, Firefox and WebKit: first opened, with nothing where it was left,
// opened empty, and as its first sync comes. They were left.test.ts's, whose 97 cases took 267 s of a file's 300 on CI.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { doubleClick } from "./page.ts";
import { each, loaded, move, origin, pick, reload, start, toList } from "./left.ts";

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
