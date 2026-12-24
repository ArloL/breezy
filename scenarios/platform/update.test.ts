// A new version deployed while a card is edited (docs/quality-goals.md, 1e), in headless Chromium, Firefox and WebKit on
// macOS, with the app's own service worker: the edit goes on, and the version comes once the app was away.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, firefox, webkit } from "playwright-core";
import { serveStatic } from "../browser.ts";
import { endsWithin } from "../exit.ts";
import { RELOAD_AFTER_MS } from "../../web/update.ts";
import { inTime, recorded } from "./held.ts";
import { doubleClick } from "./page.ts";

const dir = mkdtempSync(join(tmpdir(), "breezy-update-")), live = join(dir, "live");
for (const v of ["one", "two"]) execFileSync(new URL("../../scripts/build-site.sh", import.meta.url).pathname, [join(dir, v), v], { cwd: new URL("../..", import.meta.url).pathname, stdio: ["ignore", "ignore", "inherit"] });
/** Serves version `v` from now on. */
const deploy = (v: string) => {
  symlinkSync(join(dir, v), join(dir, "next"));
  renameSync(join(dir, "next"), live);
};
deploy("one");
const server = serveStatic(live, 0);
await once(server, "listening");
const url = `http://localhost:${(server.address() as AddressInfo).port}/`;
endsWithin();
test.after(() => {
  server.close();
  server.closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

for (const type of [chromium, firefox, webkit]) test(`1e a version deployed during an edit waits for the app to have been away, in ${type.name()}`, () => inTime(async () => {
  deploy("one");
  const browser = await type.launch(), said: string[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(15_000);
    page.on("console", (m) => m.type() === "warning" && said.push(m.text()));
    await recorded(page, async () => {
      /** What the service worker runs and has ready. */
      const versions = () => page.evaluate(() => new Promise<{ current: string | null; next: string | null }>((done) => void navigator.serviceWorker.ready.then((reg) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (e) => done(e.data);
        reg.active!.postMessage({ type: "status" }, [channel.port2]);
      })));
      const reads = async (want: { current: string; next: string | null }) => {
        for (let i = 0; ; i++, await page.waitForTimeout(100)) {
          const got = await versions();
          if (got.current === want.current && got.next === want.next) return;
          if (i > 100) assert.deepEqual(got, want);
        }
      };
      /** The page hidden or shown, which a headless one never is of itself, `after` ms later by its clock. */
      const shown = (visible: boolean, after = 0) => page.evaluate(([visible, after]) => {
        const now = Date.now;
        Date.now = () => now() + (after as number);
        Object.defineProperty(document, "hidden", { configurable: true, value: !visible });
        document.dispatchEvent(new Event("visibilitychange"));
      }, [visible, after]);
      const running = () => page.evaluate(() => document.querySelector<HTMLElement>('[data-act="version"]')!.dataset.version);

      await page.goto(url);
      // the boards first: storage silent for 5 s at a launch loads the page once more (web/silence.ts), as on CI's slow
      // disk, and what is asked of the page then is lost with it
      await page.waitForSelector(".boards-list .open");
      await reads({ current: "one", next: null });
      await page.click(".boards-list .open");
      await page.waitForSelector(".cards .card");
      const title = (await page.locator(".headline", { hasText: "Plan the offsite" }).boundingBox())!;
      await doubleClick(page, { x: title.x + title.width / 2, y: title.y + title.height / 2 });
      await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
      await page.keyboard.type(" before");

      deploy("two");
      // shown again, as far as the page knows after hours: it asks for the new version
      await shown(true);
      await reads({ current: "one", next: "two" });
      await shown(true);
      await page.waitForTimeout(500);
      await page.keyboard.type(" and after");
      assert.equal(await running(), "one");
      assert.match(await page.evaluate(() => document.querySelector(".card.editing .front")!.textContent!), /budget before and after$/);

      // away in the middle of the edit, for longer than a version waits
      await shown(false);
      const reloaded = page.waitForEvent("load");
      await shown(true, RELOAD_AFTER_MS);
      await reloaded;
      assert.equal(await running(), "two");
      // on the board it was on
      await page.waitForSelector(".cards .card");
      assert.match(await page.evaluate(() => document.querySelector(".cards")!.textContent!), /budget before and after/);
    });
  } catch (error) {
    // what the page warned of, which says why it loaded again
    console.log(`the page warned: ${said.join("; ") || "nothing"}`);
    throw error;
  } finally {
    await browser.close();
  }
}));
