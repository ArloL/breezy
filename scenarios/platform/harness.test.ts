import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { broadcastArgs, imeListed } from "./harness.ts";
import { inTime, recorded } from "./held.ts";
import { chromium } from "playwright-core";
import { still } from "./page.ts";

test("a broadcast quotes each extra for the device's shell", () => {
  assert.deepEqual(broadcastArgs("commit", { text: "hello world" }),
    ["shell", "am", "broadcast", "-a", "de.k5d.breezy.ime.OP", "--es", "op", "'commit'", "--es", "text", "'hello world'"]);
  assert.deepEqual(broadcastArgs("commit", { text: "it's" }).at(-1), "'it'\\''s'");
  assert.deepEqual(broadcastArgs("region", { start: 3, end: 9 }).slice(-6), ["--ei", "start", "3", "--ei", "end", "9"]);
});

test("an input method is waited for until Android lists it, and no longer than the deadline", async () => {
  let asked = 0;
  const list = () => `com.google.android.inputmethod.latin/.LatinIME\n${++asked < 3 ? "" : "de.k5d.breezy.ime/.Ime\n"}`;
  await imeListed(list, "de.k5d.breezy.ime/.Ime", 5000);
  assert.equal(asked, 3);
  await assert.rejects(imeListed(() => "", "de.k5d.breezy.ime/.Ime", 20), /did not list the input method de\.k5d\.breezy\.ime\/\.Ime in 20 ms/);
});

test("a case that never ends fails at its deadline, what the machine did meanwhile kept", async () => {
  assert.equal(await inTime(async () => 3, 1000), 3);
  // the failures made here leave no record to upload
  const unrecorded = (e: Error & { folder?: string }) => rmSync(e.folder!, { recursive: true });
  const own = new Error("the case's own");
  await assert.rejects(inTime(() => Promise.reject(own), 1000), /the case's own/);
  unrecorded(own);
  let dir = "";
  const began = Math.floor(Date.now() / 1000) * 1000;
  await assert.rejects(inTime(() => new Promise(() => {}), 2500), (e: Error) => {
    unrecorded(e);
    dir = /^still running after 2\.5 s; what the machine did meanwhile is in (.*)$/.exec(e.message)?.[1] ?? "";
    return dir !== "";
  });
  const kept = (file: string) => readFileSync(join(dir, file), "utf8");
  assert.match(kept("runner.txt"), /runner {2}load [\d.]+ of \d+ CPUs/);
  assert.match(kept("processes.txt"), /\bnode\b/);
  if (process.platform === "darwin") {
    // Lines of the window go missing, all of them while the log is flooded (#568): ask that `log show` ran, and for nothing from before
    const log = kept("system.log");
    assert.match(log, /^Timestamp +Ty +Process/);
    const lines = log.split("\n").filter((l) => /^\d{4}-\d\d-\d\d /.test(l));
    assert.ok(lines.every((l) => +new Date(l.slice(0, 23).replace(" ", "T")) >= began), "the kept system.log has a line from before the window");
  }
  rmSync(dir, { recursive: true });
});

test("a failing page case leaves its error and its page's flight recording for CI to upload", () => inTime(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage(), error = new Error("the case's own");
    await assert.rejects(inTime(() => recorded(page, () => Promise.reject(error))), /the case's own/);
    const { folder } = error as Error & { folder?: string };
    assert.match(folder!, /build\/scenarios\/[^/]+ harness$/);
    assert.match(readFileSync(join(folder!, "error.txt"), "utf8"), /the case's own/);
    assert.equal(readFileSync(join(folder!, "flight.json"), "utf8"), "null");
    rmSync(folder!, { recursive: true });
  } finally {
    await browser.close();
  }
}, 30_000));

test("a camera whose browser draws no frame has not stood still", () => inTime(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div class="world" style="transform: translate(0px, -48px)"></div>');
    await still(page);
    // the camera moves with a frame, as the app's does, and for 300 ms none comes, as on a runner while 25 lines were typed
    await page.evaluate(() => {
      const real = requestAnimationFrame, waiting: FrameRequestCallback[] = [];
      window.requestAnimationFrame = (f) => waiting.push(f);
      setTimeout(() => {
        window.requestAnimationFrame = real;
        for (const f of waiting) real(f);
      }, 300);
      requestAnimationFrame(() => void (document.querySelector<HTMLElement>(".world")!.style.transform = "translate(0px, -609px)"));
    });
    await still(page);
    assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>(".world")!.style.transform), "translate(0px, -609px)");
  } finally {
    await browser.close();
  }
}, 30_000));

test("a native board still scrolling has not stood still", () => inTime(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div class="native" style="overflow: auto; height: 100px"><div class="world" style="height: 1000px"></div></div>');
    await still(page);
    // as a coast, which leaves the camera's transform alone
    await page.evaluate(() => {
      const board = document.querySelector(".native")!, step = () => void (++board.scrollTop < 30 && requestAnimationFrame(step));
      step();
    });
    await still(page);
    assert.equal(await page.evaluate(() => document.querySelector(".native")!.scrollTop), 30);
  } finally {
    await browser.close();
  }
}));
