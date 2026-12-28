// A tab closed: what was typed in it, and its steps, in the tabs left.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { inflateRawSync } from "node:zlib";
import type { Page } from "playwright-core";
import { device, FakeServer } from "../../web/test/helpers/fake-server.ts";
import { demo, doubleClick, ENGINES, press } from "./page.ts";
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

/** The site with a server on its own address, as in production, a relay, and the partner, who has the board and its card.
 * Without the relay nobody holds a card, and one written in is pushed a second after the last key. */
async function shared(page: Page, body: (at: string, partner: ReturnType<typeof device>, board: string, relay: { held: string[] }) => Promise<void>) {
  const from = new URL("/", page.url()).href, server = new FakeServer(), relay = { opened: 0, held: [] as string[] };
  server.relay = "ws://localhost:1/";
  await page.context().routeWebSocket((url) => url.href.startsWith(server.relay!), (ws) => {
    const tell = (m: object) => ws.send(JSON.stringify(m)), id = String(++relay.opened);
    ws.onMessage((data) => {
      if (data === "ping") return ws.send("pong");
      const m = typeof data === "string" ? JSON.parse(data) as { t?: string; ids?: string[] } : {};
      if (m.t === "auth") tell({ t: "welcome", id, peers: [], holds: {} });
      if (m.t !== "hold" && m.t !== "release") return;
      relay.held = m.t === "hold" ? m.ids! : [];
      tell({ t: "holds", holds: { [id]: relay.held } });
    });
  });
  const web = createServer(async (req, res) => {
    const url = new URL(req.url!, from);
    if (url.pathname === "/elsewhere") return void res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>elsewhere</title>");
    if (url.pathname !== "/sync.php") {
      // the host is the site's own, whatever the path asks for
      const { hostname, port } = new URL(from);
      return void request({ hostname, port, path: url.pathname + url.search }, (got) => got.pipe(res.writeHead(got.statusCode!, { "Content-Type": got.headers["content-type"] ?? "" }))).on("error", () => res.destroy()).end();
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const sent = Buffer.concat(chunks), { writes, since, epoch } = sent.length ? JSON.parse(String(req.headers["content-encoding"] ? inflateRawSync(sent) : sent)) : {} as never;
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(writes ? server.push(writes, since, epoch) : server.pull(Number(url.searchParams.get("since")))));
  }).listen(0, "127.0.0.1");
  try {
    await once(web, "listening");
    const at = `http://localhost:${(web.address() as AddressInfo).port}/`;
    await page.goto(`${at}elsewhere`);
    const invite = await page.evaluate(async (server) => {
      const { Spaces } = (await import("/sync/spaces.js" as string)) as typeof import("../../web/sync/spaces.ts");
      const { storage } = (await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts");
      const spaces = await Spaces.open(storage, { peerTransport: null }), g = spaces.newSpace(server, "Home");
      g.store.createBoard("Shared", { lanes: [], cards: [{ id: btoa(String.fromCharCode(...new Uint8Array(16).fill(9))).replace(/=/g, ""), x: 0, y: 0, w: 240, text: "written", color: 1 }] });
      await g.engine.sync();
      await spaces.flushAll();
      return g.store.invite!;
    }, `${at}sync.php`);
    const partner = device(server, invite);
    await partner.engine.sync();
    await body(at, partner, partner.store.boards()[0]!.id, relay);
  } finally {
    web.close();
    web.closeAllConnections();
  }
}

const openShared = async (page: Page, at: string) => {
  await page.goto(at);
  await page.locator(".boards-list .open", { hasText: "Shared" }).click();
  await page.waitForSelector(".cards .card");
};
/** Writes " too" after what the shared board's card says, and leaves it open. */
const writeOn = async (page: Page) => {
  const b = (await page.locator(".cards > .card").boundingBox())!;
  await doubleClick(page, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
  await page.waitForSelector(".card.editing");
  await page.keyboard.press("End");
  await page.keyboard.type(" too");
};

for (const engine of ENGINES) for (const way of ["closed", "left by a link"] as const) for (const made of [false, true]) test(`what was written in a ${made ? "new " : ""}card reaches the partner though its tab is ${way} with the card open, and is there once after, in ${engine}`, () => open(engine, "?demo", (a) => shared(a, async (at, partner, board, relay) => {
  const page = await a.context().newPage(), next = await a.context().newPage();
  for (const p of [page, next]) p.setDefaultTimeout(10_000);
  await openShared(page, at);
  if (made) await newCard(page, "written too");
  else await writeOn(page);
  const want = made ? ["written", "written too"] : ["written too"];
  await page.waitForTimeout(1500);
  assert.ok(relay.held.length, "the card is held");
  const has = () => partner.store.board(board).cards.map((c) => c.text).sort();
  await partner.engine.sync();
  assert.deepEqual(has(), ["written"], "not pushed while it is written in");
  if (way === "closed") await page.close({ runBeforeUnload: true });
  else await page.evaluate(() => void Object.assign(document.createElement("a"), { href: "/elsewhere" }).click());
  for (let i = 0; i < 40 && String(has()) !== String(want); i++) await new Promise((r) => setTimeout(r, 50)).then(() => partner.engine.sync());
  assert.deepEqual(has(), want, "at the partner's");
  await next.goto(at);
  await shows(next, want);
  await next.waitForFunction(() => document.body.dataset.waiting === "0");
  await partner.engine.sync();
  assert.deepEqual(has(), want, "once the owner is back");
  await shows(next, want);
})));

for (const engine of ENGINES) test(`a card is written on, as one, after its tab was asked to close and stayed, in ${engine}`, () => open(engine, "?demo", (a) => shared(a, async (at, partner, board) => {
  const page = await a.context().newPage();
  page.setDefaultTimeout(10_000);
  await openShared(page, at);
  await writeOn(page);
  await page.waitForTimeout(500);
  await page.evaluate(() => addEventListener("beforeunload", (e) => e.preventDefault()));
  const asked = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  await (await asked).dismiss();
  await page.keyboard.type(", and more");
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  const has = () => partner.store.board(board).cards.map((c) => c.text);
  for (let i = 0; i < 40 && !has()[0]?.endsWith("more"); i++) await new Promise((r) => setTimeout(r, 50)).then(() => partner.engine.sync());
  assert.deepEqual(has(), ["written too, and more"]);
  await shows(page, ["written too, and more"]);
  assert.ok(await page.locator("#sheet").isHidden(), "nothing is said of it");
})));

const hide = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

// Android kills Chrome, all of it, 15 to 60 ms after a page swiped out of recents is hidden: nothing is sealed any more,
// and no request handed to the browser is made
for (const engine of ENGINES) test(`what was written reaches the partner though the browser is swiped away with the card open, in ${engine}`, () => open(engine, "?demo", (a) => shared(a, async (at, partner, board, relay) => {
  await openShared(a, at);
  await writeOn(a);
  await a.waitForTimeout(1500);
  assert.ok(relay.held.length, "the card is held");
  await a.evaluate(() => {
    const { fetch } = window;
    SubtleCrypto.prototype.encrypt = () => new Promise(() => {});
    window.fetch = (url, init) => init?.keepalive ? Promise.reject(new TypeError("killed")) : fetch(url, init);
  });
  await a.evaluate(hide, true);
  const has = () => partner.store.board(board).cards.map((c) => c.text);
  for (let i = 0; i < 40 && has()[0] === "written"; i++) await new Promise((r) => setTimeout(r, 50)).then(() => partner.engine.sync());
  assert.deepEqual(has(), ["written too"]);
})));

// a new connection takes longer than that: the window loses the focus 400 ms before
for (const engine of ENGINES) for (const phone of [true, false]) test(`a card being written ${phone ? "goes as a phone's" : "stays as a computer's"} window loses the focus, and is written on as one, in ${engine}`, () => open(engine, "?demo", (a) => shared(a, async (at, partner, board, relay) => {
  await openShared(a, at);
  await writeOn(a);
  await a.waitForTimeout(1500);
  assert.ok(relay.held.length, "the card is held");
  await a.evaluate((phone) => {
    const was = window.matchMedia;
    window.matchMedia = (q) => q === "(pointer: coarse)" ? { matches: phone } as MediaQueryList : was.call(window, q);
    dispatchEvent(new Event("blur"));
  }, phone);
  await a.waitForTimeout(500);
  const has = async () => (await partner.engine.sync(), partner.store.board(board).cards.map((c) => c.text));
  assert.deepEqual(await has(), [phone ? "written too" : "written"]);
  await a.keyboard.type(", and more");
  await a.keyboard.press("Escape");
  await a.waitForTimeout(1500);
  assert.deepEqual(await has(), ["written too, and more"]);
  await shows(a, ["written too, and more"]);
  assert.ok(await a.locator("#sheet").isHidden(), "nothing is said of it");
})));

for (const engine of ENGINES) test(`a card open as the page is hidden is there once, and written on once it shows again, in ${engine}`, () => open(engine, "?demo", (a) => shared(a, async (at, partner, board) => {
  await openShared(a, at);
  await writeOn(a);
  await a.waitForTimeout(500);
  const has = async () => (await partner.engine.sync(), partner.store.board(board).cards.map((c) => c.text));
  const left: string[] = [];
  a.on("request", (r) => r.method() === "POST" && left.push(r.url()));
  await a.evaluate(hide, true);
  await a.waitForFunction(() => document.body.dataset.waiting === "0");
  assert.deepEqual(await has(), ["written too"]);
  await a.evaluate(hide, false);
  await a.waitForTimeout(1500);
  left.length = 0;
  await a.evaluate(hide, true);
  await a.waitForTimeout(300);
  assert.deepEqual(left, [], "nothing pending, nothing sent");
  await a.evaluate(hide, false);
  await writeOn(a);
  await a.keyboard.press("Escape");
  await a.waitForTimeout(1500);
  assert.deepEqual(await has(), ["written too too"]);
  await shows(a, ["written too too"]);
  assert.ok(await a.locator("#sheet").isHidden(), "nothing is said of it");
})));
