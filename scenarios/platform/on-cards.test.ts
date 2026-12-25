// A board opened on its cards, in headless Chromium, Firefox and WebKit: first opened, with nothing where it was left, and
// opened empty. They were left.test.ts's, whose 97 cases took 267 s of a file's 300 on CI, and then 60 of one file, which
// took 312 s there (run 51457242539), so those of the first sync are first-sync.test.ts's.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { doubleClick, NARROW } from "./page.ts";
import { each, move, pick, reload, toList, keeping, slowSync, arrive, shows, lies, FAR, type Item } from "./left.ts";


each("a board first opened, or with nothing where it was left, shows its cards wherever they are, with no server too", async (page) => {
  for (const [place, shared] of [[undefined, false], [{ x: 50000, y: 50000, zoom: 1 }, false], [undefined, true], [{ x: 50000, y: 50000, zoom: 1 }, true]] as const) {
    await keeping(page, FAR, place, shared);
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
async function filled(page: Page, fill: (page: Page) => Promise<void>, again: (page: Page) => Promise<void>, place?: { x: number; y: number; zoom: number }) {
  await keeping(page, [], place);
  await pick(page, "Kept");
  await fill(page);
  const left = await lies(page);
  assert.ok(left.length);
  await again(page);
  assert.deepEqual(await lies(page), left, `${fill.name}, ${again.name}, left before at ${JSON.stringify(place)}`);
}
// at once, so its place is to be kept with its first thing. In a window its two lanes fit: for the second, a narrower one moves the board
each("a board filled where it opened empty opens there again after a reload", (page) => filled(page, twoLanes, reload));

each("a board filled where it opened empty opens there again after the list", async (page) => {
  await filled(page, oneCard, listAndBack);
  // left before where its cards have since been deleted
  await filled(page, twoLanes, listAndBack, { x: 50000, y: 50000, zoom: 1 });
}, NARROW);

each("a board opened empty and left before its cards came opens on all of them", async (page) => {
  await keeping(page, []);
  await slowSync(page, [[0, 0], [2000, 0]]);
  await pick(page, "Kept");
  await shows(page);
  await toList(page);
  await arrive(page);
  await page.waitForTimeout(100);
  await pick(page, "Kept");
  const now = await shows(page);
  assert.deepEqual([now.shown, now.of], [2, 2]);
}, NARROW);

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
async function emptyShared(page: Page) {
  await keeping(page, [], undefined, true);
  await emptySync(page);
  await pick(page, "Kept");
  await page.waitForFunction(() => "push" in window);
}

each("the first things of the other on a board opened empty are gone to, once", async (page) => {
  await emptyShared(page);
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

each("a board opened empty stays where its person panned, or writes their first card", async (page) => {
  const touches = {
    panned: () => page.mouse.wheel(0, 60),
    writing: async () => {
      await doubleClick(page, { x: 400, y: 400 });
      await page.keyboard.type("Mine");
    },
  };
  for (const [what, touch] of Object.entries(touches)) {
    await emptyShared(page);
    await page.mouse.move(600, 400);
    await touch();
    const before = await lies(page);
    await push(page, [], [[6000, -4000]]);
    await page.waitForFunction((n) => document.querySelectorAll(".cards > .card").length === n, before.length + 1);
    assert.equal((await shows(page)).shown, before.length, what);
    if (before.length) assert.ok((await lies(page)).some((c) => String(c) === String(before[0])), `${what}: mine stays`);
  }
});

each("a board opened empty, left and opened again still goes to the first things, and keeps that place", async (page) => {
  await emptyShared(page);
  await toList(page);
  await pick(page, "Kept");
  await push(page, [], FAR);
  await page.waitForSelector(".cards > .card");
  assert.equal((await shows(page)).shown, 3);
  const went = await lies(page);
  await listAndBack(page);
  assert.deepEqual(await lies(page), went);
}, NARROW);
