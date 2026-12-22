// The browser killed while its person types (docs/platform-expectations.md, F3), in headless Chromium, Firefox and
// WebKit on macOS, each with a profile on disk that the next launch opens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, firefox, webkit, type BrowserContext } from "playwright-core";
import { buildSite, serveStatic } from "../browser.ts";
import { endsWithin } from "../exit.ts";
import { inTime } from "./held.ts";
import { doubleClick } from "./page.ts";

const dir = mkdtempSync(join(tmpdir(), "breezy-killed-")), site = join(dir, "site");
buildSite(site);
const server = serveStatic(site, 0);
await once(server, "listening");
const url = `http://localhost:${(server.address() as AddressInfo).port}/`;
endsWithin();
test.after(() => {
  server.close();
  server.closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** The app's own boards, as it keeps them: the sample one open, from the list on a first launch alone. */
async function board(context: BrowserContext, first = false) {
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector(".boards-list .open"));
  if (first) await page.click(".boards-list .open");
  await page.waitForSelector(".cards .card");
  return page;
}

for (const type of [chromium, firefox, webkit]) test(`F3 what was typed is there after the browser was killed, in ${type.name()}`, () => inTime(async () => {
  const profile = join(dir, type.name());
  const first = await type.launchPersistentContext(profile, { viewport: { width: 1200, height: 800 } });
  try {
    const page = await board(first, true);
    const title = (await page.locator(".headline", { hasText: "Plan the offsite" }).boundingBox())!;
    await doubleClick(page, { x: title.x + title.width / 2, y: title.y + title.height / 2 });
    await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
    await page.keyboard.type(" kept to the last key");
    // the write a key starts, done well within it
    await page.waitForTimeout(500);
    assert.ok(await page.evaluate(() => !!document.querySelector(".card.editing")), "killed while editing");
    const closed = new Promise((r) => first.on("close", r));
    // the browser's own process, by the profile it was given: no page hears of it
    for (const pid of execFileSync("pgrep", ["-f", profile], { encoding: "utf8" }).trim().split("\n")) try { process.kill(Number(pid), "SIGKILL"); } catch { /* gone with its parent */ }
    await closed;
  } finally {
    await first.close().catch(() => {});
  }
  const again = await type.launchPersistentContext(profile, { viewport: { width: 1200, height: 800 } });
  try {
    const kept = await board(again);
    assert.match(await kept.evaluate(() => document.querySelector(".cards")!.textContent!), /Venue, dates, budget kept to the last key/);
  } finally {
    await again.close();
  }
}));
