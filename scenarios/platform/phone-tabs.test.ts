// Two pages of Breezy on a phone, as a browser's tab and the Home Screen app: the one in front has the boards.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BrowserContextOptions, Page } from "playwright-core";
import { ENGINES } from "./page.ts";
import { boardIn, newCard, open, shows } from "./owner.ts";

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 780 }, hasTouch: true };
const USE_HERE = "Breezy is open in another tab";

/** Headless pages are all in sight and in focus: here each is as it was last told, also loaded again. */
const sights = () => {
  const says = (key: string) => sessionStorage.getItem(key) === "1";
  Object.defineProperty(document, "hidden", { configurable: true, get: () => says("test.hidden") });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (says("test.hidden") ? "hidden" : "visible") });
  document.hasFocus = () => !says("test.hidden") && !says("test.beside");
  sessionStorage.setItem("test.loads", String(Number(sessionStorage.getItem("test.loads")) + 1));
  // what it said, however briefly
  new MutationObserver(() => {
    const title = document.querySelector("#sheet:not([hidden]) .sheet-title")?.textContent;
    if (title) sessionStorage.setItem("test.said", title);
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"], characterData: true });
};
/** The person puts `page` away, or has it in front again. */
const sight = (page: Page, seen: boolean) => page.evaluate((seen) => {
  sessionStorage.setItem("test.hidden", seen ? "0" : "1");
  document.dispatchEvent(new Event("visibilitychange"));
}, seen);
const kept = (page: Page, key: string) => page.evaluate((key) => sessionStorage.getItem(`test.${key}`), key);
/** Once `page` has loaded for the `n`th time. */
const loads = async (page: Page, n: number) => {
  for (let tries = 0; tries < 100 && await kept(page, "loads").catch(() => "") !== String(n); tries++) await page.waitForTimeout(50);
  assert.equal(await kept(page, "loads"), String(n));
};
/** Once `page` is in line for the boards. */
const waits = (page: Page) => page.waitForFunction(async () => (await navigator.locks.query()).pending!.some((l) => l.name === "breezy-boards"));

/** A phone's page `a` on the sample board; `b` opens another. */
const phone = (name: string, body: (a: Page, b: () => Promise<Page>) => Promise<void>) => {
  for (const engine of ENGINES) test(`${name}, in ${engine}`, () => open(engine, "?demo", async (first) => {
    const site = new URL("/", first.url()).href, context = first.context();
    await context.addInitScript(sights);
    const thrown: string[] = [], page = async () => {
      const p = await context.newPage();
      p.setDefaultTimeout(10_000);
      p.on("pageerror", (e) => thrown.push(e.message));
      await p.goto(site);
      return p;
    };
    const a = await page();
    assert.equal(await a.evaluate(() => matchMedia("(pointer: coarse)").matches), true);
    await a.locator(".boards-list .open").first().click();
    await boardIn(a);
    await body(a, page);
    assert.deepEqual(thrown, []);
  }, PHONE));
};

phone("a phone's page takes the boards as it is opened or gone back to, asking nothing, with the card being written in the one left", async (a, another) => {
  await newCard(a, "written in a");
  await sight(a, false);
  const b = await another();
  await boardIn(b);
  await shows(b, ["written in a"]);
  await loads(a, 2);
  await newCard(b, "written in b");
  await sight(b, false);
  await sight(a, true);
  await boardIn(a);
  await shows(a, ["written in a", "written in b"]);
  await newCard(a, "written last");
  await sight(a, false);
  await sight(b, true);
  await boardIn(b);
  await shows(b, ["written in a", "written in b", "written last"]);
  await b.waitForTimeout(3500);
  assert.deepEqual([await kept(a, "loads"), await kept(b, "loads")], ["3", "2"]);
  assert.deepEqual([await kept(a, "said"), await kept(b, "said")], [null, null]);
});

phone("a phone's page told of its focus between getting the boards and opening them asks nothing over them", async (a, another) => {
  // out of sight as it loads again, it asks for nothing yet: with both in sight the sheet would be right
  await sight(a, false);
  const b = await another();
  await boardIn(b);
  await loads(a, 2);
  await a.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      if (args[1] === "owner") {
        dispatchEvent(new Event("focus"));
        sessionStorage.setItem("test.told", "1");
      }
      return put.apply(this, args);
    };
  });
  await sight(b, false);
  await sight(a, true);
  await boardIn(a);
  await a.waitForTimeout(3500);
  assert.deepEqual([await kept(a, "told"), await kept(a, "said")], ["1", null]);
});

phone("a phone's page of whose scripts the browser drops one loads again, three times at most", async (a, another) => {
  // of so many loads of b's, as a load may ask for a script more than once; a, which loads again once b has the boards,
  // may do so only now, and is neither counted nor dropped
  let drops = 1;
  await a.context().route((url) => url.pathname === "/" || url.pathname === "/main.js", (route) => {
    if (route.request().frame().page() === a) return route.continue();
    if (route.request().isNavigationRequest()) drops--;
    return !route.request().isNavigationRequest() && drops >= 0 ? route.abort() : route.continue();
  });
  await sight(a, false);
  const b = await another();
  await boardIn(b);
  assert.deepEqual([await kept(b, "loads"), await kept(b, "said")], ["2", null]);
  drops = 3;
  await b.reload().catch(() => {});
  await loads(b, 6);
  await boardIn(b);
  drops = Infinity;
  await b.reload().catch(() => {});
  await loads(b, 10);
  await b.waitForTimeout(1500);
  assert.equal(await kept(b, "loads"), "10");
});

phone("of two pages in sight on a phone the one gone to has the boards, and they stay there", async (a, another) => {
  await newCard(a, "written in a");
  await a.evaluate(() => sessionStorage.setItem("test.beside", "1"));
  const b = await another();
  await boardIn(b);
  await shows(b, ["written in a"]);
  await a.getByText(USE_HERE).waitFor();
  await newCard(b, "written in b");
  await b.waitForTimeout(3500);
  assert.deepEqual([await kept(a, "loads"), await kept(b, "loads")], ["2", "1"]);
  assert.equal(await b.locator(".card.editing").count(), 1);
  await b.evaluate(() => sessionStorage.setItem("test.beside", "1"));
  await a.evaluate(() => (sessionStorage.setItem("test.beside", "0"), void dispatchEvent(new Event("focus"))));
  await boardIn(a);
  await shows(a, ["written in a", "written in b"]);
  await b.getByText(USE_HERE).waitFor();
  await a.waitForTimeout(3500);
  assert.deepEqual([await kept(a, "loads"), await kept(b, "loads")], ["2", "2"]);
});

phone("a phone's page shown without the focus takes the boards once the one left is out of sight, a second later as on Android, asking nothing", async (a, another) => {
  await newCard(a, "written in a");
  await sight(a, false);
  const b = await another();
  await boardIn(b);
  await loads(a, 2);
  await newCard(b, "written in b");
  await a.evaluate(() => sessionStorage.setItem("test.beside", "1"));
  await sight(a, true);
  await a.waitForTimeout(1000);
  await sight(b, false);
  await boardIn(a);
  await shows(a, ["written in a", "written in b"]);
  await a.waitForTimeout(3500);
  assert.deepEqual([await kept(a, "loads"), await kept(b, "loads")], ["2", "2"]);
  assert.deepEqual([await kept(a, "said"), await kept(b, "said")], [null, null]);
});

phone("two pages in sight that both say they are in focus don't pass the boards to and fro", async (a, another) => {
  const b = await another();
  await boardIn(b);
  await a.getByText(USE_HERE).waitFor();
  await b.waitForTimeout(3500);
  assert.deepEqual([await kept(a, "loads"), await kept(b, "loads")], ["2", "1"]);
});

phone("a phone's page frozen as another took the boards writes nothing over them as it wakes, and loads again", async (a, another) => {
  await newCard(a, "written in a");
  await a.keyboard.press("Escape");
  await newCard(a, "begun");
  // it saves as it wakes, before it hears that the boards were taken
  const still = a.evaluate(() => {
    document.execCommand("insertText", false, " and more");
    sessionStorage.setItem("test.hidden", "1");
    for (const until = performance.now() + 6000; performance.now() < until;);
    document.dispatchEvent(new Event("visibilitychange"));
  }).catch(() => {});
  await a.context().pages()[0]!.waitForTimeout(100);
  const b = await another();
  await boardIn(b);
  await newCard(b, "written in b");
  await b.keyboard.press("Escape");
  await still;
  await loads(a, 2);
  await waits(a);
  // as b goes a has the boards, and loads a third time as it gives them back: asked anything meanwhile, it may be gone
  await b.reload();
  await shows(b, ["written in a", "written in b"]);
  await loads(a, 3);
  await sight(b, false);
  await sight(a, true);
  await boardIn(a);
  await shows(a, ["written in a", "written in b"]);
});

phone("a page of the version before that doesn't answer keeps the boards, and the phone asks its person", async (a, another) => {
  const old = await a.context().newPage();
  await old.goto(new URL("/?demo", a.url()).href);
  await a.close();
  await old.evaluate(async () => {
    await ((await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts")).saveState("owner", crypto.randomUUID());
    void navigator.locks.request("breezy-boards", () => new Promise(() => {}));
  });
  const b = await another();
  await b.getByText(USE_HERE).waitFor();
  await old.close();
  await boardIn(b);
});

phone("a phone whose storage doesn't take whose the boards are opens them all the same", async (a, another) => {
  await a.context().addInitScript(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (args[1] === "owner") this.transaction.abort();
      return request;
    };
  });
  await a.close();
  const b = await another();
  await boardIn(b);
  await newCard(b, "written in b");
  await sight(b, false);
  await b.reload();
  await sight(b, true);
  await boardIn(b);
  await shows(b, ["written in b"]);
});
