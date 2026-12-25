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
const bar = (page: Page) => page.evaluate(() => [...document.querySelectorAll("#top button, #top .person")].map((b) => {
  const { x, y, width, height } = b.getBoundingClientRect();
  return { x, y, width, height };
}));

each("a board shows that its server is out of reach until it is back, not as it connects", async (page, pan) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await serve(page);
  await keeping(page, pan, [[0, 0]], undefined, true);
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
  await page.getByRole("img", { name: "Can’t reach server" }).waitFor();
  assert.deepEqual(await bar(page), before, "the bar stays as it was");
  const at = (await sign(page).boundingBox())!;
  const over = before.filter((b) => at.x < b.x + b.width && at.x + at.width > b.x);
  assert.deepEqual(over, [], "it lies over none of the bar");
  assert.ok(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)!.closest("#board"), { x: at.x + 12, y: at.y + 12 }), "a tap on it is the board's");
  await line(page, "up");
  await sign(page).waitFor({ state: "hidden" });
  assert.deepEqual(await bar(page), before);
});

each("a board on this device alone shows nothing of a server out of reach", async (page, pan) => {
  await serve(page);
  await keeping(page, pan, [[0, 0]]);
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
