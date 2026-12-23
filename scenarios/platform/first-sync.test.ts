// A board open as its first sync comes, in headless Chromium, Firefox and WebKit: on-cards.test.ts's, split off.
import assert from "node:assert/strict";
import { each, move, pick, start, toList, keeping, slowSync, arrive, shows, FAR } from "./left.ts";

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
