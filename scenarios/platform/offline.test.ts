// An open board while its space's server is out of reach (F21), in headless Chromium, Firefox and WebKit.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { FakeServer } from "../../web/test/helpers/fake-server.ts";
import { each, keeping, pick } from "./left.ts";

type Line = "held" | "dead" | "up";

/** From the next page on, requests to the server wait, fail or are answered, as `line` says. */
async function serve(page: Page) {
  const server = new FakeServer();
  await page.exposeFunction("answer", (since: number, body: string | null) => {
    const { writes, since: from, epoch } = JSON.parse(body ?? "{}");
    return body ? server.push(writes, from, epoch) : server.pull(since);
  });
  await page.addInitScript(() => {
    const w = window as unknown as { line: string; answer: (since: number, body: unknown) => Promise<unknown> }, { fetch } = window;
    w.line = "held";
    window.fetch = async (to, init) => {
      const url = new URL(String(to), location.href);
      if (!url.pathname.endsWith("/sync.php")) return fetch(to, init);
      while (w.line === "held") await new Promise((r) => setTimeout(r, 20));
      if (w.line === "dead") throw new TypeError("no server");
      return Response.json(await w.answer(Number(url.searchParams.get("since")), init?.body ?? null));
    };
  });
}

/** Puts the line so and has the app try it, as once the network changed. */
const line = (page: Page, to: Line) => page.evaluate((to) => {
  (window as unknown as { line: string }).line = to;
  dispatchEvent(new Event("online"));
}, to);

const sign = (page: Page) => page.locator("#top .offline");
/** Where the bar's buttons are. */
const bar = (page: Page) => page.evaluate(() => [...document.querySelectorAll("#top button:not(.offline), #top .person")].map((b) => {
  const { x, y, width, height } = b.getBoundingClientRect();
  return { x, y, width, height };
}));

each("a board shows that its server is out of reach until it is back, not as it connects", async (page) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await serve(page);
  await keeping(page, [[0, 0]], undefined, true);
  await pick(page, "Kept");
  await page.evaluate(async () => {
    const { chip } = (await import("/presence.js" as string)) as typeof import("../../web/presence.ts");
    const row = document.querySelector<HTMLElement>("#top .people")!;
    row.hidden = false;
    row.replaceChildren(chip({ device: "b", name: "Mo", colour: "#c33" }));
  });
  await page.waitForTimeout(500);
  assert.ok(await sign(page).isHidden(), "nothing while the first request waits");
  const before = await bar(page);
  await line(page, "dead");
  await page.getByRole("button", { name: "Can’t reach server — 2 changes waiting" }).waitFor();
  assert.deepEqual(await bar(page), before, "the bar stays as it was");
  const at = (await sign(page).boundingBox())!;
  const over = before.filter((b) => at.x < b.x + b.width && at.x + at.width > b.x);
  assert.deepEqual(over, [], "it lies over none of the bar");
  assert.deepEqual([at.width, at.height], [24, 24], "small");
  // what takes a finger: 44 by 44 at least, and none of the bar's buttons
  const taken = await page.evaluate(({ x, y }) => {
    const on = (dx: number, dy: number) => document.elementFromPoint(x + dx, y + dy)?.closest(".offline") ? 1 : 0;
    let [w, h] = [0, 0];
    for (let d = -40; d < 40; d++) [w, h] = [w + on(d, 0), h + on(0, d)];
    return { w, h };
  }, { x: at.x + 12, y: at.y + 12 });
  assert.ok(taken.w >= 44 && taken.h >= 44, JSON.stringify(taken));
  for (const b of before.filter((b) => b.width === 44)) assert.ok(await page.evaluate(({ x, y, width, height }) => [1, width - 1].every((dx) => !document.elementFromPoint(x + dx, y + height / 2)?.closest(".offline")), b), "the bar's buttons keep their presses");
  await line(page, "up");
  await sign(page).waitFor({ state: "hidden" });
  assert.deepEqual(await bar(page), before);
});

const KEPT = "Kept here, sent when the server is back", AWAY = "Kept here, sent when you’re back online";
const note = (page: Page) => page.locator("#kept");
/** Where the last board is in the drawer. */
const rows = (page: Page) => page.evaluate(() => [...document.querySelectorAll(".boards-list li[data-board]")].at(-1)!.getBoundingClientRect().y);
const says = (page: Page, text: string) => page.waitForFunction((text) => document.querySelector("#kept")!.textContent === text, text, { timeout: 3000 });

each("the sign of a server out of reach says that what one writes is kept", async (page) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await serve(page);
  await keeping(page, [[0, 0]], undefined, true);
  await pick(page, "Kept");
  await line(page, "dead");
  await sign(page).waitFor();
  assert.equal(await note(page).textContent(), "", "nothing unasked");
  await sign(page).click();
  await says(page, KEPT);
  assert.equal(await note(page).getAttribute("role"), "status");
  const box = (await note(page).boundingBox())!, at = (await sign(page).boundingBox())!;
  assert.ok(box.x >= 12 && box.x + box.width <= 348 && box.y > at.y + at.height, `under the sign, on the screen: ${JSON.stringify(box)}`);
  await sign(page).click();
  await says(page, "");
  await sign(page).click();
  await says(page, KEPT);
  // the device itself loses its network, which the next try finds
  await page.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }));
  await line(page, "dead");
  await says(page, AWAY);
  await page.mouse.click(180, 600);
  await says(page, "");
  // by keys, which are not the board's there
  await sign(page).focus();
  for (const [key, text] of [["Enter", AWAY], ["Space", ""], ["Space", AWAY]] as const) {
    await page.keyboard.press(key);
    await says(page, text);
  }
  await line(page, "up");
  await sign(page).waitFor({ state: "hidden" });
  await says(page, "");
});

each("a card written while the server is out of reach counts at once", async (page) => {
  await serve(page);
  await keeping(page, [], undefined, true);
  await pick(page, "Kept");
  await line(page, "up");
  await page.locator(".boards-group .status", { hasText: "Synced just now" }).waitFor({ state: "attached" });
  await line(page, "dead");
  await page.getByRole("button", { name: "Can’t reach server", exact: true }).waitFor();
  const listed = await rows(page);
  await page.click('[data-act="add"]');
  await page.click('[data-act="new-card"]');
  await page.keyboard.type("Milk");
  await page.getByRole("button", { name: "Can’t reach server — 1 change waiting" }).waitFor({ timeout: 2000 });
  assert.equal(await rows(page), listed, "the longer line pushes no board down");
  await page.locator(".boards-group .status", { hasText: "Can’t reach server — 1 change waiting" }).waitFor({ state: "attached" });
  await line(page, "up");
  await sign(page).waitFor({ state: "hidden" });
});

each("a board on this device alone shows nothing of a server out of reach", async (page) => {
  await serve(page);
  await keeping(page, [[0, 0]]);
  // a space beside it, whose server is out of reach
  await page.evaluate(async () => {
    const { storage } = (await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts");
    const { Store } = (await import("/sync/store.js" as string)) as typeof import("../../web/sync/store.ts");
    const s = new Store();
    s.startSyncing("http://localhost:1/sync.php");
    s.rename("Home");
    await storage.save(`space:${s.state.space}`, s.state);
  });
  await page.reload();
  await page.locator(".boards-list .open", { hasText: "Kept" }).waitFor();
  await line(page, "dead");
  await page.locator(".boards-group .status", { hasText: "Can’t reach server" }).waitFor();
  await pick(page, "Kept");
  assert.ok(await sign(page).isHidden());
});
