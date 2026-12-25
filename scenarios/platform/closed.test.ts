// A tab closed: what was typed in it, and its steps, in the tabs left.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, ENGINES, press } from "./page.ts";
import { boardIn, goTo, newCard, open, owns, shows, two, writeCard } from "./owner.ts";

// a save that reads who owns the boards first lost all 24 of these in Firefox and 17 in Chromium; headless WebKit keeps
// none of what a page writes as it goes, checked or not
for (const engine of ENGINES.filter((e) => e !== "webkit")) test(`what was typed right before a tab is closed or loaded again is there, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const site = new URL("/", a.url()).href, context = a.context();
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  let page = a;
  for (let i = 0; i < 6; i++) {
    await page.waitForSelector(".cards .card");
    await page.click('[data-act="add"]');
    await page.click('[data-act="new-card"]');
    await page.waitForSelector(".card.editing");
    await page.keyboard.type(`written ${i}`);
    if (i % 2) await page.reload();
    else {
      const next = await context.newPage();
      next.setDefaultTimeout(10_000);
      if (page === a) await page.goto("about:blank");
      else await page.close();
      page = next;
      await page.goto(site);
    }
    await shows(page, Array.from({ length: i + 1 }, (_, n) => `written ${n}`));
  }
}));

// Firefox alone aborts the script that runs as a process's last tab closes. On a busy machine that hit a listener of
// `pagehide` in the midst of its save, 19 closes of 1,275 on CI (run 51853531725); here it hits typing's own save, held up
for (const at of ["transaction", "put", "add", "commit"] as const) for (const on of [false, true]) test(`what was typed is there though the save under way as the tab closes is cut short, at ${at}${on ? ", and typed on meanwhile" : ""}, in firefox`, () => open("firefox", "?demo", async (a) => {
  const site = new URL("/", a.url()).href, context = a.context();
  await a.goto(site);
  await a.locator(".boards-list .open").first().click();
  await a.waitForSelector(".cards .card");
  await a.goto("about:blank");
  const page = await context.newPage(), next = await context.newPage();
  for (const p of [page, next]) p.setDefaultTimeout(10_000);
  await page.goto(site);
  await newCard(page, "writte");
  // the save held up is that of the last letter, or that of those before it, 300 ms after the first
  if (!on) await page.waitForTimeout(700);
  await page.evaluate((at) => {
    const has = (at === "transaction" ? IDBDatabase : at === "commit" ? IDBTransaction : IDBObjectStore).prototype as unknown as { [at: string]: (...args: unknown[]) => unknown };
    const was = has[at]!;
    has[at] = function (...args) {
      has[at] = was;
      for (const t = performance.now(); performance.now() - t < 5000;);
      return was.apply(this, args);
    };
  }, at);
  if (on) await a.waitForTimeout(400);
  const typed = page.keyboard.type("n").catch(() => {});
  await a.waitForTimeout(300);
  await page.close();
  await typed;
  await next.goto(site);
  await shows(next, ["written"]);
}));

for (const engine of ENGINES) test(`undo outlives the tab the step was made in, closed or loaded again, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown, site } = await two(a);
  await writeCard(b, "written in b");
  await shows(a, ["written in b"]);
  await b.reload();
  await boardIn(b);
  await writeCard(b, "written later");
  await shows(a, ["written in b", "written later"]);
  await b.close();
  // the tab left is not even gone to, but in WebKit, which on a busy Linux frees the lock 4 s on, as in the next test
  if (engine === "webkit") await goTo(a);
  await owns(a);
  await press(a, "Meta+z");
  await shows(a, ["written in b"]);
  await press(a, "Meta+z");
  await shows(a, []);
  await press(a, "Meta+Shift+z");
  await shows(a, ["written in b"]);
  await a.goto(site);
  await shows(a, ["written in b"]);
  assert.deepEqual(thrown, []);
}));

for (const engine of ENGINES) test(`a card being written as its tab is closed is the last step in the other, in ${engine}`, () => open(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a);
  await writeCard(b, "written older");
  await newCard(b, "written last");
  await b.waitForTimeout(500);
  await b.close();
  // WebKit on a busy Linux frees a closed page's lock only as it kills the process, 4 s on; one gone to waits 2 s at most
  await goTo(a);
  await owns(a);
  await shows(a, ["written last", "written older"]);
  await press(a, "Meta+z");
  await shows(a, ["written older"]);
  assert.deepEqual(thrown, []);
}));

// Firefox aborts the script that runs as a process's last tab closes, and runs the listeners after it: `pagehide`'s was so
// ended in 180 of 450 closes on a busy CI (run 51857658895). Here an error ends it, in each browser, and Firefox aborts
// nothing: its one abort may come after the error, and end the listener that makes up for it
const unaborted = demo({ firefoxUserPrefs: { "dom.abort_script_on_child_shutdown": false } });
for (const engine of ENGINES) for (const at of ["blur", "structuredClone", "postMessage", "posted"] as const) test(`a card being written as its tab is closed is the last step in the other, once, though what the closing tab does is cut short, at ${at}, in ${engine}`, () => unaborted(engine, "?demo", async (a) => {
  const { b, thrown } = await two(a);
  await writeCard(b, "written older");
  await newCard(b, "written last");
  await b.waitForTimeout(500);
  await b.evaluate((at) => {
    const on = (at === "blur" ? HTMLElement.prototype : at === "structuredClone" ? globalThis : BroadcastChannel.prototype) as unknown as { [name: string]: (...args: any[]) => unknown };
    const name = at === "posted" ? "postMessage" : at, was = on[name]!;
    addEventListener("pagehide", () => {
      on[name] = function (...args) {
        if (name === "postMessage" && !args[0].news) return was.apply(this, args);
        on[name] = was;
        if (at === "posted") was.apply(this, args);
        throw new Error("cut short");
      };
    }, { capture: true });
  }, at);
  await b.close();
  await goTo(a);
  await owns(a);
  await shows(a, ["written last", "written older"]);
  for (const left of [["written older"], []]) {
    await press(a, "Meta+z");
    await shows(a, left);
  }
  assert.deepEqual(thrown.filter((e) => !e.includes("cut short")), []);
}));
