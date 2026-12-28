#!/usr/bin/env node
// How collaborating feels between two headless Chromiums on this Mac, against server/dev.sh and the relay under wrangler
// dev, each behind a proxy that delays every chunk: how far a cursor and a dragged card trail, how long a recolour takes
// to show on the other screen, and how long both take again after the network drops. Needs what direct-e2e.ts needs.
// With --app, the web app, relay and server of that checkout, as the nightly measures its reference in turns with this one;
// without it, BREEZY_PLANT plants a past bug in both pages, as scripts/plants.ts does.
//   node scripts/feel.ts [--direct] [--relay-ms 25] [--server-ms 40] [--runs 10] [--only cursor,drag,colour,outage] [--app DIR]
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer, connect } from "node:net";
import type { Server, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, extname, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium as playwright } from "playwright-core";
import { parseArgs } from "node:util";
import { inviteLink } from "../web/sync/crypto.ts";
import { delayLine, networkFailures } from "./feel-network.ts";
import type { Failure } from "./feel-network.ts";

type Message = {
  id?: number;
  method?: string;
  params?: { args: { value?: unknown; description?: string }[] };
  result?: { result?: { value?: unknown; objectId?: string }; exceptionDetails?: { text: string; exception?: { description?: string } } };
  error?: unknown;
};
type Browser = Awaited<ReturnType<typeof browser>>;
type Point = { x: number; y: number };
type Frame = [t: number, cursor: number | null, card: number | null, colour: number, text: number, fronts: number];
type Sample = [number, ...(number | null)[]];

const { values: opt } = parseArgs({ options: {
  direct: { type: "boolean", default: false },
  "relay-ms": { type: "string", default: "25" },
  "server-ms": { type: "string", default: "40" },
  "jitter-ms": { type: "string", default: "0" },
  "stall-ms": { type: "string", default: "0" },
  runs: { type: "string", default: "10" },
  app: { type: "string" },
  only: { type: "string", default: "cursor,drag,colour,type,create,delete,open,launch,resume,outage,silent,passive" },
} });
const JITTER = Number(opt["jitter-ms"]);
// every 2 s nothing gets through for --stall-ms, as when TCP waits to resend a lost packet
let stallUntil = 0;
if (Number(opt["stall-ms"])) setInterval(() => (stallUntil = Date.now() + Number(opt["stall-ms"])), 2000).unref();
const RUNS = Number(opt.runs), only = new Set(opt.only.split(","));
const root = new URL("..", import.meta.url).pathname, app = opt.app ? resolve(opt.app) : root;
// the web app as browsers load it, built afresh by its own checkout
const site = join(app, "build", "web-e2e");
execFileSync("node", [join(app, "scripts/build-web.ts"), site], { cwd: app, stdio: ["ignore", "ignore", "inherit"] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const b64 = (n: number) => randomBytes(n).toString("base64url");
const children: ChildProcess[] = [], dirs: string[] = [];
let done = false;
process.on("exit", () => {
  for (const c of children) try { process.kill(-c.pid!, "SIGKILL"); } catch {}
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));
process.on("uncaughtException", (e) => { console.error(e); process.exit(1); });
process.on("unhandledRejection", (e) => { console.error(e); process.exit(1); });
/** Where `name`, a server or browser this starts, logs: the reference's apart from this one's. */
const logOf = (name: string) => join(root, "build", `feel-${opt.app ? "ref-" : ""}${name}.log`);
/** Where a wait that timed out keeps what each page saw, emptied as this starts. */
const failed = join(root, "build", `feel-${opt.app ? "ref-" : ""}failure`);
rmSync(failed, { recursive: true, force: true });
/** What `name` says, its end told when it fails. */
const said = (name: string) => readFileSync(logOf(name), "utf8").split("\n").slice(-30).join("\n");
const spawnGroup = (name: string, cmd: string, args: string[], opts: SpawnOptions) => {
  mkdirSync(join(root, "build"), { recursive: true });
  const log = openSync(logOf(name), "w");
  const c = spawn(cmd, args, { ...opts, stdio: ["ignore", log, log], detached: true });
  c.on("exit", (code, signal) => { if (!done) { console.error(`${name} exited early (${code ?? signal}):\n${said(name)}`); process.exit(1); } });
  return c;
};

// Ubuntu's AppArmor takes away the user namespaces Chromium's sandbox needs, so Playwright passes this on Linux too
const LINUX_NO_SANDBOX = process.platform === "linux" ? ["--no-sandbox"] : [];

function chromium() {
  const app = process.env.BREEZY_CHROMIUM ?? playwright.executablePath();
  if (!existsSync(app)) throw new Error(`no Chromium at ${app}: npx playwright-core install chromium, or set BREEZY_CHROMIUM`);
  return app;
}

async function waitFor(what: string, test: () => unknown, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await test()) return;
  await keep(what);
  throw new Error(`timed out: ${what}`);
}

/** The group being measured, "setup" until the first: each page's listener reads it from the page's start. */
let group = "setup";
/** The measures that take a page's network away themselves. */
const OUTAGES = new Set(["outage", "silent", "passive"]);
const pages: { name: string; failures: (Failure & { group: string })[]; run<T = unknown>(expression: string): Promise<T>; send(method: string, params?: object): Promise<Message> }[] = [];
/** A page's own state, as its flight recording does not hold it: what has the keyboard, and each card's classes, editor
 * and text length, never its words. */
const STATE = `(() => {
  const f = document.activeElement;
  return {
    screen: document.body.dataset.screen ?? null,
    focus: f && { tag: f.tagName, cls: String(f.className), editable: f.isContentEditable, card: f.closest?.(".card")?.dataset.id ?? null },
    sheet: document.querySelector("#sheet")?.hidden === false,
    cards: [...document.querySelectorAll(".card")].map((c) => ({
      id: c.dataset.id ?? null, cls: c.className, editor: c.querySelector("[contenteditable]")?.getAttribute("contenteditable") ?? null, ghost: c.style.pointerEvents === "none",
      front: c.querySelector(".front")?.textContent.length ?? null, box: [c.getBoundingClientRect()].map((r) => [r.x, r.y, r.width, r.height].map(Math.round))[0],
    })),
    frames: globalThis.__frames?.slice(-300) ?? null,
    keys: globalThis.__keys?.slice(-50) ?? null,
  };
})()`;

/** What each page saw and showed when `what` never came, in build/feel-failure/: its flight recording, its state, a
 * screenshot, and each request Chrome failed for it, with Chrome's own error, where the flight says "unreachable". A
 * page not answering in 5 s is noted, as a hung page must not hang the failure. */
async function keep(what: string) {
  mkdirSync(failed, { recursive: true });
  const notes = [`timed out: ${what} at ${new Date().toISOString()}`];
  const within = <T>(p: Promise<T>) => Promise.race([p, sleep(5000).then(() => { throw new Error("no answer in 5 s"); })]);
  for (const p of pages) {
    const files: [string, () => Promise<string | Buffer>][] = [
      ["flight.json", async () => `${JSON.stringify(await p.run("globalThis.breezyFlight?.recording() ?? null"))}\n`],
      ["state.json", async () => `${JSON.stringify(await p.run(STATE))}\n`],
      ["screen.png", async () => Buffer.from(((await p.send("Page.captureScreenshot", { format: "png" })).result as { data: string }).data, "base64")],
      ["network.json", async () => `${JSON.stringify(p.failures)}\n`],
    ];
    for (const [file, get] of files) {
      try {
        writeFileSync(join(failed, `${p.name} ${file}`), await within(get()));
      } catch (e) {
        notes.push(`${p.name} ${file}: ${(e as Error).message}`);
      }
    }
  }
  writeFileSync(join(failed, "wait.txt"), `${notes.join("\n")}\n`);
  console.log(`  kept what the pages saw in ${failed}`);
}

/** A TCP proxy from `port` to `to` that delays each chunk by `ms` one way, keeping order. `cut()` drops every
 * connection open now without a word, as a network change does: they hear nothing more, and new ones go through. */
function delayProxy(port: number, to: number, ms: number) {
  const conns = new Set<{ down: Socket; up: Socket; dead: boolean }>();
  const proxy: { until?: number } = {};
  const pipe = (from: Socket, into: Socket, c: { dead: boolean }) => {
    const line = delayLine(() => Math.max(Date.now() + Math.random() * JITTER, stallUntil) + ms);
    const later = (fn: () => void) => line(() => c.dead || into.destroyed || fn());
    from.on("data", (chunk: Buffer) => c.dead || later(() => into.write(chunk)));
    // a side's end reaches the other after what it sent before
    from.on("end", () => c.dead || later(() => into.end()));
    from.on("error", () => c.dead || later(() => into.destroy()));
  };
  const server = createServer({ allowHalfOpen: true }, (down) => {
    const up = connect({ port: to, host: "127.0.0.1", allowHalfOpen: true });
    const c = { down, up, dead: Date.now() < (proxy.until ?? 0) };
    conns.add(c);
    const gone = () => down.destroyed && up.destroyed && conns.delete(c);
    down.on("close", gone);
    up.on("close", gone);
    pipe(down, up, c);
    pipe(up, down, c);
  }).listen(port, "127.0.0.1");
  return Object.assign(proxy, {
    server,
    /** New connections go nowhere for `ms`. */
    down(this: { until?: number }, ms: number) {
      const until = Date.now() + ms;
      this.until = until;
    },
    cut() {
      for (const c of conns) c.dead = true;
      conns.clear();
    },
  });
}

for (const port of [58565, 58566, 58567, 58568, 58569, 58570, 58571]) {
  const used = await new Promise<boolean>((r) => createServer().once("error", () => r(true)).listen(port, "127.0.0.1", function (this: Server) { this.close(() => r(false)); }));
  if (used) throw new Error(`port ${port} is already in use`);
}

const types: Record<string, string> = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
createHttp((req, res) => {
  const path = join(site, new URL(req.url!, "http://x").pathname.replace(/\/$/, "/index.html"));
  if (!existsSync(path)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" }).end(readFileSync(path));
}).listen(58565, "127.0.0.1");

const relayState = mkdtempSync(join(tmpdir(), "breezy-feel-relay-"));
dirs.push(relayState);
children.push(spawnGroup("relay", "npx", ["--prefix", join(app, "relay"), "wrangler", "dev", "--port", "58568", "--persist-to", relayState], { cwd: join(app, "relay") }));
children.push(spawnGroup("server", join(app, "server/dev.sh"), [], { env: { ...process.env, BREEZY_DEV_RELAY: "ws://127.0.0.1:58569/" } }));
// a's own way to the relay and the server, so that its network can go alone: its page rewrites the relay's port
const proxies = {
  a: { relay: delayProxy(58570, 58568, Number(opt["relay-ms"])), server: delayProxy(58571, 58566, Number(opt["server-ms"])) },
  b: { relay: delayProxy(58569, 58568, Number(opt["relay-ms"])), server: delayProxy(58567, 58566, Number(opt["server-ms"])) },
};
await waitFor("relay", () => fetch("http://127.0.0.1:58568/").then(() => true, () => false), 60_000).catch((e: Error) => Promise.reject(new Error(`${e.message}; it said:\n${said("relay")}`)));
await waitFor("server", () => fetch("http://127.0.0.1:58566/sync.php").then(() => true, () => false)).catch((e: Error) => Promise.reject(new Error(`${e.message}; it said:\n${said("server")}`)));

// both pages share this Mac's clock: performance.timeOrigin + performance.now()
const PROBE = `
window.__now = () => performance.timeOrigin + performance.now();
window.__moves = [];
addEventListener("pointermove", (e) => __moves.push([__now(), e.clientX, e.clientY]), true);
window.__keys = [];
addEventListener("keydown", (e) => __keys.push([__now(), e.key]), true);
window.__frames = [];
(function frame() {
  const c = document.querySelector(".presence .cursor")?.style.transform.match(/translate\\((-?[\\d.]+)px, (-?[\\d.]+)px/);
  const card = document.querySelector(".card")?.getBoundingClientRect();
  const fronts = [...document.querySelectorAll(".card:not([style*='pointer-events: none']) .front")];
  __frames.push([__now(), c ? +c[1] : null, card ? card.x : null, document.querySelectorAll(".sheet.c2").length, document.querySelector(".card .front")?.textContent.length ?? 0, fronts.length]);
  if (__frames.length > 20000) __frames.splice(0, 10000);
  requestAnimationFrame(frame);
})();
`;

async function browser(name: string) {
  const dir = mkdtempSync(join(tmpdir(), `breezy-feel-${name}-`));
  dirs.push(dir);
  children.push(spawnGroup(`chromium-${name}`, chromium(), ["--headless=new", "--use-mock-keychain", ...LINUX_NO_SANDBOX, "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--webrtc-ip-handling-policy=default", "--window-size=1200,800", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "about:blank"], {}));
  // a macOS runner checks a browser it has not run before for a while first
  await waitFor(`${name} DevTools`, () => existsSync(join(dir, "DevToolsActivePort")), 60_000);
  const port = readFileSync(join(dir, "DevToolsActivePort"), "utf8").split("\n")[0];
  let page: { type: string; webSocketDebuggerUrl: string } | undefined;
  await waitFor(`${name} page`, async () => (page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((p: { type: string }) => p.type === "page")));
  const ws = new WebSocket(page!.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let next = 0;
  const pending = new Map<number, (m: Message) => void>(), listeners: ((m: Message) => void)[] = [];
  ws.onmessage = (e) => {
    const m: Message = JSON.parse(e.data);
    if (m.id === undefined) for (const l of listeners) l(m);
    else {
      const r = pending.get(m.id);
      if (typeof r === "function") r(m);
    }
  };
  const send = (method: string, params: object = {}) => new Promise<Message>((r) => {
    const id = ++next;
    pending.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const value = <T>({ result, error }: Message): T => {
    if (error || result?.exceptionDetails) throw new Error(`${name}: ${JSON.stringify(error ?? result?.exceptionDetails?.exception?.description ?? result?.exceptionDetails?.text)}`);
    return result?.result?.value as T;
  };
  const run = async <T = unknown>(expression: string): Promise<T> => value<T>(await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }));
  let calls = 0;
  /** fn called in the page with args passed as values, not spliced into code. */
  const call = async <T = unknown>(fn: string, ...args: unknown[]): Promise<T> => {
    const objectGroup = `call-${++calls}`;
    const global = await send("Runtime.evaluate", { expression: "globalThis", objectGroup });
    value(global);
    const objectId = global.result?.result?.objectId;
    try {
      return value<T>(await send("Runtime.callFunctionOn", { objectId, functionDeclaration: fn, arguments: args.map((value) => ({ value })), awaitPromise: true, returnByValue: true }));
    } finally {
      void send("Runtime.releaseObjectGroup", { objectGroup });
    }
  };
  await send("Page.enable");
  // a request Chrome fails that the page did not give up itself, outside an outage, is told as it happens, as no wait
  // need time out for it
  const failures: (Failure & { group: string })[] = [], failure = networkFailures();
  listeners.push((m) => {
    const f = failure(m);
    if (!f) return;
    failures.push({ group, ...f });
    if (!f.canceled && !OUTAGES.has(group)) console.log(`  ${name}'s ${f.method} ${f.url} failed ${f.ms} ms after it was sent, in ${group}: ${[f.errorText, f.blockedReason, f.corsError].filter(Boolean).join(", ")}${f.status === null ? "" : `, answered ${f.status}`}`);
  });
  await send("Network.enable");
  if (process.env.FEEL_DEBUG) {
    await send("Runtime.enable");
    listeners.push((m) => m.method === "Runtime.consoleAPICalled" && console.log(`  [${name} ${Date.now() % 100000}]`, m.params!.args.map((x) => x.value ?? x.description).join(" ")));
  }
  const plant = !opt.app && process.env.BREEZY_PLANT ? `globalThis.__breezyPlant = ${JSON.stringify(process.env.BREEZY_PLANT)};` : "";
  const own = name === "a" ? "const W = WebSocket; window.WebSocket = function (u, p) { return new W(String(u).replace(':58569/', ':58570/'), p); }; WebSocket.prototype = W.prototype; Object.assign(WebSocket, { OPEN: 1, CLOSED: 3, CONNECTING: 0, CLOSING: 2 });" : "";
  await send("Page.addScriptToEvaluateOnNewDocument", { source: (opt.direct ? "" : "delete window.RTCPeerConnection;") + plant + own + PROBE });
  const go = async (url: string) => {
    const loaded = new Promise<void>((r) => listeners.push(function l(m: Message) { if (m.method === "Page.loadEventFired") { listeners.splice(listeners.indexOf(l), 1); r(); } }));
    await send("Page.navigate", { url });
    await loaded;
  };
  const click = (selector: string) => call<boolean>(`(selector) => { const e = document.querySelector(selector); e?.click(); return !!e; }`, selector);
  const mouse = (type: string, x: number, y: number, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", ...extra });
  /** Stamped 100 ms apart, as a person's are: the app tells a double-click by the presses' times, which a slow round trip
   * to the browser must not stretch. */
  const doubleClick = async (x: number, y: number) => {
    const t = Date.now() / 1000;
    for (const clickCount of [1, 2]) {
      const at = t + (clickCount - 1) * 0.1;
      await mouse("mousePressed", x, y, { clickCount, timestamp: at });
      await mouse("mouseReleased", x, y, { clickCount, timestamp: at + 0.05 });
    }
  };
  const key = (k: string) => send("Input.dispatchKeyEvent", { type: "keyDown", key: k, text: k, code: /\d/.test(k) ? `Digit${k}` : undefined });
  const self = { name, failures, send, run, call, go, click, mouse, doubleClick, key };
  pages.push(self);
  return self;
}

const space = b64(16), secret = b64(32);
const hashFor = (port: number) => { const link = inviteLink({ server: `http://127.0.0.1:${port}/sync.php`, space, secret, name: "Feel" }); return link.slice(link.indexOf("#join=")); };
async function joinSpace(b: Browser, name: string) {
  const hash = hashFor(b.name === "a" ? 58571 : 58567);
  await b.go("http://localhost:58565/");
  await waitFor(`${name} app`, () => b.run(`document.querySelector(".boards-groups")?.children.length > 0`));
  await b.call(`(device, name) => import("/sync/idb.js").then((m) => m.saveState("me", { device, name }))`, b64(16), name);
  await b.go("about:blank");
  await b.go(`http://localhost:58565/${hash}`);
  // not "Breezy is open in another tab", which shows until the page before lets go of the boards
  await waitFor(`${name} join prompt`, () => b.run(`(() => {
    const sheet = document.querySelector("#sheet:not([hidden])");
    if (!sheet?.querySelector(".sheet-title").textContent.startsWith("Join")) return false;
    sheet.querySelector('[data-sheet="ok"]').click();
    return true;
  })()`));
}

/** The row of the space's board `title` in the list, in the page. */
const ROW = (title: string) => `[...document.querySelectorAll('.boards-group[data-group^="space:"] li[data-board] .open')].find((e) => e.textContent === "${title}")`;
/** Clicks the element at `selector` with the mouse. */
const press = async (br: Browser, selector: string) => {
  const at = await br.run<Point>(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await br.mouse("mousePressed", at.x, at.y, { clickCount: 1 });
  await br.mouse("mouseReleased", at.x, at.y, { clickCount: 1 });
};
/** Hides the drawer, where the app has one, for the board to have the window; its list is clicked by scripts all the same. */
const alone = async (br: Browser) => {
  if (!await br.run(`document.body.dataset.drawer === "open"`)) return;
  await press(br, '#top [data-act="boards"]');
  await waitFor("the drawer gone", () => br.run(`document.body.dataset.drawer === "closed" && !("sliding" in document.body.dataset)`));
};
/** Makes the space's board `title` on `br`, which then shows it. */
const make = async (br: Browser, title: string) => {
  await waitFor("New Board", () => br.click("section.boards-group:has(header .edit) button.new"));
  await waitFor("the board name prompt", () => br.run(`!document.querySelector("#sheet").hidden`));
  await br.run(`document.querySelector("#sheet input").value = "${title}"`);
  await br.click('#sheet [data-sheet="ok"]');
};

const a = await browser("a"), b = await browser("b");
await joinSpace(a, "Ana");
await make(a, "Feel");
await waitFor("the board on a", () => a.run(`${ROW("Feel")} ? (${ROW("Feel")}.click(), true) : false`));
await alone(a);
await joinSpace(b, "Bo");
await waitFor("the board on b", () => b.run(`${ROW("Feel")} ? (${ROW("Feel")}.click(), true) : false`));
await waitFor("the board open on b", () => b.run(`document.body.dataset.screen === "board"`));
await alone(b);
// one camera on both screens, which the measures take them to share: a board first opened is fitted to its cards, and one
// opened empty again as its first sync brings some, unless its camera has moved. So both open it empty and zoom to
// 100 % about the same middle, ⇧0, before it has a card
for (const br of [a, b]) await br.send("Input.dispatchKeyEvent", { type: "keyDown", key: ")", code: "Digit0", modifiers: 8 });
await sleep(1000);
// one card, made and left on a
await a.mouse("mouseMoved", 300, 300);
await a.doubleClick(300, 300);
await waitFor("a card in edit", () => a.run(`!!document.querySelector("[contenteditable]")`));
await a.send("Input.dispatchKeyEvent", { type: "char", text: "x" });
await a.run(`document.activeElement.blur()`);
await a.mouse("mousePressed", 900, 700, { clickCount: 1 }); await a.mouse("mouseReleased", 900, 700, { clickCount: 1 });
await waitFor("the card on b", () => b.run(`!!document.querySelector(".card")`), 20_000);
await sleep(opt.direct ? 4000 : 1500);

const now = () => a.run<number>("__now()");

const pct = (xs: number[], p: number) => { const s = [...xs].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p + 0.5))]; };
/** Mean with a 95 % CI over runs (t for small n). */
const T = [12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.20, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.10, 2.09, 2.09];
function ci(xs: number[]) {
  const n = xs.length, m = xs.reduce((s, x) => s + x, 0) / n;
  if (n < 2) return `${m.toFixed(0)}`;
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1));
  return `${m.toFixed(0)} ± ${((T[n - 2] ?? 1.96) * sd / Math.sqrt(n)).toFixed(0)}`;
}
const results: Record<string, number[]> = {};
/** Each measure's group, the --only that measures it again. */
const groups: Record<string, string> = {};
const report = (k: string, xs: number[], unit = "ms") => {
  results[k] = xs;
  groups[k] = group;
  console.log(`${k.padEnd(34)} ${ci(xs).padStart(12)} ${unit}   (n=${xs.length}, min ${Math.min(...xs).toFixed(0)}, max ${Math.max(...xs).toFixed(0)})`);
};

/** How far b's copy of something a moves trails a's: for each frame b drew mid-sweep, b's time less when a's pointer
 * was at that x, put through `map` from b's x to a's. Also the share of frames mid-sweep where b's copy stood still. */
function lag(moves: number[][], frames: Sample[], col: number, x0: number, x1: number, shift: number) {
  const out: number[] = [];
  let still = 0, total = 0, back = 0, prev: number | null = null;
  for (const f of frames) {
    const x = f[col];
    if (x === null) continue;
    const ax = x + shift;
    if (ax > x0 + 40 && ax < x1 - 40) {
      const i = moves.findIndex((m) => m[1] >= ax);
      if (i > 0) {
        const [t0, p0] = moves[i - 1], [t1, p1] = moves[i];
        out.push(f[0] - (t0 + ((t1 - t0) * (ax - p0)) / (p1 - p0 || 1)));
      }
      total++;
      if (prev !== null && x === prev) still++;
      if (prev !== null && x < prev - 0.5) back++;
    }
    prev = x;
  }
  return { median: pct(out, 0.5), p95: pct(out, 0.95), still: total ? (100 * still) / total : 0, back: total ? (100 * back) / total : 0 };
}

/** a's pointer sweeps from x0 to x1 at y, at `speed` px/s, an event every 8 ms; pressed with `buttons`. */
async function sweep(x0: number, x1: number, y: number, buttons = 0, speed = 600) {
  const steps = Math.round((Math.abs(x1 - x0) / speed) * 125);
  for (let i = 0; i <= steps; i++) {
    await a.mouse("mouseMoved", x0 + ((x1 - x0) * i) / steps, y, { buttons });
    await sleep(8);
  }
}

if (only.has("cursor")) {
  group = "cursor";
  const med = [], p95 = [], still = [], back = [];
  for (let r = 0; r < RUNS; r++) {
    await sweep(300, 300, 450);
    await sleep(600);
    await a.run("__moves.length = 0"); await b.run("__frames.length = 0");
    await sweep(300, 800, 450);
    await sleep(600);
    const moves = await a.run<[number, number, number][]>("__moves"), frames = await b.run<Frame[]>("__frames");
    // b's cursor where a's pointer stopped gives the offset between the two screens
    const shift = 800 - frames.at(-1)![1]!;
    const l = lag(moves, frames, 1, 300, 800, shift);
    med.push(l.median); p95.push(l.p95); still.push(l.still); back.push(l.back);
  }
  report("cursor lag, median", med); report("cursor lag, p95", p95); report("cursor still frames mid-move", still, "%");
  report("cursor frames moving backwards", back, "%");
}

const cardAt = (br: Browser) => br.run<Point & { left: number }>(`(() => { const r = document.querySelector(".card").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 20, left: r.x }; })()`);
// the selection bar's Colour on a, as a press picks it: click() is what keys do, which not every reference's entries answer
const pickColour = (n: number) => a.run(`for (const type of ["pointerdown", "pointerup"]) document.querySelector('.colours [data-colour="${n}"]').dispatchEvent(new PointerEvent(type))`);

if (only.has("drag")) {
  group = "drag";
  const med = [], p95 = [], still = [], settle = [];
  for (let r = 0; r < RUNS; r++) {
    const c = await cardAt(a);
    const dx = r % 2 ? -480 : 480;
    await a.mouse("mousePressed", c.x, c.y, { clickCount: 1 });
    await sweep(c.x, c.x + 10, c.y, 1);
    await sleep(300);
    await a.run("__moves.length = 0"); await b.run("__frames.length = 0");
    await sweep(c.x + 10, c.x + dx, c.y, 1);
    const up = await now();
    await a.mouse("mouseReleased", c.x + dx, c.y);
    await sleep(2500);
    const moves = await a.run<[number, number, number][]>("__moves"), frames = await b.run<Frame[]>("__frames");
    const final = (await cardAt(a)).left;
    // the card's left edge sits this far from the pointer on a; the two screens share a camera
    const shift = (c.x - c.left);
    const sorted = dx > 0 ? moves : moves.map(([t, x, y]) => [t, -x, y]);
    const fr = dx > 0 ? frames : frames.map((f): Sample => [f[0], f[1], f[2] === null ? null : -f[2], f[3]]);
    const l = lag(sorted, fr, 2, dx > 0 ? c.x + 10 : -(c.x + 10), dx > 0 ? c.x + dx : -(c.x + dx), dx > 0 ? shift : -shift);
    med.push(l.median); p95.push(l.p95); still.push(l.still);
    // when b's card last moved after a let go
    let last = up;
    for (let i = 1; i < frames.length; i++) if (frames[i][2] !== frames[i - 1][2]) last = frames[i][0];
    settle.push(last - up);
    if (Math.abs(frames.at(-1)![2]! - final) > 2) console.log(`  drag ${r}: b's card ends at ${frames.at(-1)![2]}, a's at ${final}`);
  }
  report("drag lag, median", med); report("drag lag, p95", p95); report("drag still frames mid-move", still, "%");
  report("drop: b settles after a lets go", settle);
}

if (only.has("colour")) {
  group = "colour";
  const shown = [], back = [];
  for (let r = 0; r < RUNS; r++) {
    const c = await cardAt(a);
    await a.mouse("mousePressed", c.x, c.y, { clickCount: 1 }); await a.mouse("mouseReleased", c.x, c.y, { clickCount: 1 });
    await sleep(1500);
    const want = r % 2 ? 0 : 1;
    await b.run("__frames.length = 0");
    const t = await now();
    await pickColour(r % 2 ? 3 : 2);
    await waitFor("b to show the colour", () => b.run(`__frames.some((f) => f[3] === ${want})`), 15_000);
    await sleep(1500);
    const frames = await b.run<Frame[]>("__frames");
    const i = frames.findIndex((f) => f[3] === want);
    shown.push(frames[i][0] - t);
    // frames after it showed that show it as it was, as when a preview goes before the push is in
    back.push(frames.slice(i).filter((f) => f[3] !== want).length);
  }
  report("recolour shows on b", shown);
  report("recolour: frames b flips back after", back, "frames");
}

if (only.has("type")) {
  group = "type";
  const lags = [];
  for (let r = 0; r < RUNS; r++) {
    const c = await cardAt(a);
    await a.doubleClick(c.x, c.y);
    await waitFor("a card in edit", () => a.run(`!!document.querySelector("[contenteditable]")`));
    await a.run(`(() => { const e = document.querySelector("[contenteditable]"); const r = document.createRange(); r.selectNodeContents(e); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await sleep(800);
    await b.run("__frames.length = 0");
    const keys = [];
    for (let i = 0; i < 8; i++) {
      keys.push([await now()]);
      await a.send("Input.dispatchKeyEvent", { type: "char", text: "k" });
      await sleep(150);
    }
    await sleep(500);
    const frames = await b.run<Frame[]>("__frames");
    if (process.env.FEEL_DEBUG) console.log("  type", r, frames[0][4], frames.at(-1)![4], await a.run(`document.querySelector("[contenteditable]")?.textContent`));
    const base = frames[0][4];
    // the frame b first shows each key's text
    for (let i = 0; i < keys.length; i++) {
      const f = frames.find((f) => f[4] >= base + i + 1);
      if (f) lags.push(f[0] - keys[i][0]);
    }
    await a.run(`document.activeElement.blur()`);
    await a.mouse("mousePressed", 900, 700, { clickCount: 1 }); await a.mouse("mouseReleased", 900, 700, { clickCount: 1 });
    await sleep(1500);
  }
  report("a typed key shows on b, per key", lags);
}

if (only.has("create")) {
  group = "create";
  const shown = [];
  for (let r = 0; r < RUNS; r++) {
    const x = 450 + (r % 3) * 220, y = 150 + Math.floor(r / 3) * 150;
    await b.run("__frames.length = 0");
    await waitFor("a frame on b", () => b.run("__frames.length > 0"));
    const n0 = (await b.run<Frame>("__frames.at(-1)"))[5];
    await a.mouse("mouseMoved", x, y);
    await a.mouse("mousePressed", x, y, { clickCount: 1 }); await a.mouse("mouseReleased", x, y, { clickCount: 1 });
    const t = await now();
    await a.mouse("mousePressed", x, y, { clickCount: 2 }); await a.mouse("mouseReleased", x, y, { clickCount: 2 });
    if (process.env.FEEL_DEBUG) { await sleep(2000); console.log("  create", r, n0, await a.run(`document.querySelectorAll(".card").length`), await b.run(`__frames.at(-1)`), await a.run(`!!document.querySelector("[contenteditable]")`)); }
    await waitFor("b to show the new card", () => b.run(`__frames.some((f) => f[5] > ${n0})`), 15_000);
    shown.push((await b.run<number>(`__frames.find((f) => f[5] > ${n0})[0]`)) - t);
    await a.send("Input.dispatchKeyEvent", { type: "char", text: "n" });
    await a.run(`document.activeElement.blur()`);
    await a.mouse("mousePressed", 900, 700, { clickCount: 1 }); await a.mouse("mouseReleased", 900, 700, { clickCount: 1 });
    await sleep(1500);
  }
  report("a new card shows on b", shown);
}

if (only.has("delete")) {
  group = "delete";
  const gone = [];
  for (let r = 0; r < RUNS; r++) {
    const x = 450 + (r % 3) * 220, y = 520;
    await a.mouse("mouseMoved", x, y);
    await a.doubleClick(x, y);
    await waitFor("a card in edit", () => a.run(`!!document.querySelector("[contenteditable]")`));
    await a.send("Input.dispatchKeyEvent", { type: "char", text: "d" });
    await a.run(`document.activeElement.blur()`);
    await a.mouse("mousePressed", 900, 700, { clickCount: 1 }); await a.mouse("mouseReleased", 900, 700, { clickCount: 1 });
    await sleep(2000);
    // b holds the card before a deletes it, by its id, as b's hidden card that measures text reads "d" once a's typing
    // reaches it live. A push the server took but whose answer was lost is refused when sent again, so the relay never
    // announces it, and b takes the card at its next poll, 30 s apart while live
    const id = await a.run<string>(`[...document.querySelectorAll(".card[data-id]")].find((c) => c.querySelector(".front").textContent === "d").dataset.id`);
    await waitFor("b to show the card", () => b.call<boolean>(`(id) => [...document.querySelectorAll(".card:not([style*='pointer-events: none'])")].some((c) => c.dataset.id === id)`, id), 40_000);
    const at = await a.run<Point>(`(() => { const e = [...document.querySelectorAll(".card")].find((c) => c.querySelector(".front").textContent === "d"); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await a.mouse("mousePressed", at.x, at.y, { clickCount: 1 }); await a.mouse("mouseReleased", at.x, at.y, { clickCount: 1 });
    await waitFor("the card selected", () => a.run(`!!document.querySelector(".card.selected")`));
    await sleep(300);
    const n0 = (await b.run<Frame>("__frames.at(-1)"))[5];
    await b.run("__frames.length = 0");
    const t = await now();
    await a.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await waitFor("b to drop the card", () => b.run(`__frames.some((f) => f[5] < ${n0})`), 15_000).catch(async (e) => {
      console.log("  frames", n0, JSON.stringify((await b.run<Frame[]>("__frames")).map((f) => f[5]).filter((v, i, xs) => v !== xs[i - 1])), await a.run(`document.querySelectorAll(".card").length`));
      throw e;
    });
    gone.push((await b.run<number>(`__frames.find((f) => f[5] < ${n0})[0]`)) - t);
    await sleep(1500);
  }
  report("a deleted card goes on b", gone);
}

if (only.has("open")) {
  group = "open";
  const seesA = [], seenByB = [];
  for (let r = 0; r < RUNS; r++) {
    if (await b.run(`"drawer" in document.body.dataset`)) {
      // beside the drawer one leaves a board for another
      if (await b.run(`!!${ROW("Elsewhere")}`)) await b.run(`${ROW("Elsewhere")}.click()`);
      else await make(b, "Elsewhere");
      await waitFor("b's other board", () => b.run(`document.title.startsWith("Elsewhere")`));
    } else {
      await press(b, '[data-act="boards"]');
      await waitFor("b's board list", () => b.run(`document.body.dataset.screen === "boards"`));
    }
    await sleep(1500);
    await a.run(`window.__seen = null; new MutationObserver(() => { if (!__seen && document.querySelector("#top .people")?.children.length) __seen = __now(); }).observe(document.querySelector("#top .people"), { childList: true })`);
    await a.run(`document.querySelector("#top .people").replaceChildren()`).catch(() => {});
    const t = await b.run<number>(`(() => { const t = __now(); ${ROW("Feel")}.click(); return t; })()`);
    await b.run("__frames.length = 0");
    let cx = null;
    for (const end = Date.now() + 10_000; Date.now() < end && cx === null;) {
      await a.mouse("mouseMoved", 300 + ((Date.now() / 3) % 400), 450);
      await sleep(20);
      const frames = await b.run<Frame[]>("__frames.splice(0)");
      const moving = frames.find((f, i) => i && f[1] !== null && frames[i - 1][1] !== null && f[1] !== frames[i - 1][1]);
      if (moving) cx = moving[0] - t;
    }
    seesA.push(cx ?? 10_000);
    const seen = await a.run<number | null>("__seen");
    seenByB.push(seen ? seen - t : 10_000);
  }
  report("b opens the board: a's cursor moves on b", seesA);
  report("b opens the board: a shows b", seenByB);
}

if (only.has("launch")) {
  group = "launch";
  const known = [];
  for (let r = 0; r < RUNS; r++) {
    // b starts again, as a phone does after the system ended it, on the board list: the app opens on the board its tab
    // had open, here none, as in scripts/launch.ts; said from a page of the site without the app, which keeps its own as
    // it goes
    await b.go("http://localhost:58565/style.css");
    await b.run(`sessionStorage.setItem("breezy.tab", JSON.stringify({ tab: crypto.randomUUID(), open: null }))`);
    await b.go("http://localhost:58565/");
    const t = await b.run<number>("performance.timeOrigin");
    // a missed presence counts as 20 s, as outages count as the time given up after, rather than ending the run
    let shown = null;
    for (const end = Date.now() + 20_000; Date.now() < end && shown === null; await sleep(50))
      if (await b.run(`!!document.querySelector('.boards-group[data-group^="space:"] li[data-board] .people > *')`)) shown = (await b.run<number>("__now()")) - t;
    if (shown === null) {
      console.log(`  launch ${r}: b did not show a on the board list within 20 s`);
      console.log(`    b: ${await b.run<string>(`JSON.stringify({ url: location.href, sheet: document.querySelector("#sheet:not([hidden]) .sheet-title")?.textContent ?? null, rows: [...document.querySelectorAll(".boards-list li[data-board]")].map((li) => li.outerHTML.slice(0, 300)) })`)}`);
      console.log(`    a: ${await a.run<string>(`JSON.stringify({ url: location.href, people: document.querySelector("#top .people")?.outerHTML ?? null })`)}`);
    }
    known.push(shown ?? 20_000);
    await waitFor("the board on b", () => b.run(`${ROW("Feel")} ? (${ROW("Feel")}.click(), true) : false`));
    await alone(b);
    await sleep(1500);
  }
  report("b starts: shows a on the board list", known);
}

if (only.has("resume")) {
  group = "resume";
  const cursorBack = [], colourBack = [];
  const hide = (hidden: boolean) => b.run(`Object.defineProperty(document, "hidden", { configurable: true, get: () => ${hidden} }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "${hidden ? "hidden" : "visible"}" }); document.dispatchEvent(new Event("visibilitychange"))`);
  for (let r = 0; r < RUNS; r++) {
    const c = await cardAt(a);
    await a.mouse("mousePressed", c.x, c.y, { clickCount: 1 }); await a.mouse("mouseReleased", c.x, c.y, { clickCount: 1 });
    await sleep(1000);
    // b goes to another app for 5 s, as a phone does, while a recolours
    await hide(true);
    await sleep(1000);
    await pickColour(r % 2 ? 3 : 2);
    await sleep(4000);
    const want = r % 2 ? 0 : 1;
    await b.run("__frames.length = 0");
    const t = await now();
    await hide(false);
    let cx = null, colour = null;
    for (const end = Date.now() + 20_000; Date.now() < end && (cx === null || colour === null);) {
      await a.mouse("mouseMoved", 300 + ((Date.now() / 3) % 400), 450);
      await sleep(30);
      const frames = await b.run<Frame[]>("__frames.splice(0)");
      const moving = frames.find((f, i) => i && f[1] !== null && frames[i - 1][1] !== null && f[1] !== frames[i - 1][1]);
      if (cx === null && moving) cx = moving[0] - t;
      const col = frames.find((f) => f[3] === want);
      if (colour === null && col) colour = col[0] - t;
    }
    cursorBack.push(cx ?? 20_000); colourBack.push(colour ?? 20_000);
    await sleep(1000);
  }
  report("back from the background: cursor on b", cursorBack);
  report("back from the background: recolour on b", colourBack);
}

for (const [silent, who] of [[false, "a"], [true, "a"], [true, "b"]] as const) {
  group = silent ? (who === "a" ? "silent" : "passive") : "outage";
  if (!only.has(group)) continue;
  const gone = who === "a" ? a : b;
  const cursorBack = [], colourBack = [];
  for (let r = 0; r < Math.min(RUNS, 5); r++) {
    const c = await cardAt(a);
    await a.mouse("mousePressed", c.x, c.y, { clickCount: 1 }); await a.mouse("mouseReleased", c.x, c.y, { clickCount: 1 });
    await sleep(1500);
    // a's network changes: every connection it has goes silent, and new ones work after 2 s
    // silent: no offline and online events, as when a laptop sleeps or a phone changes networks
    if (!silent) await gone.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    proxies[who].relay.cut(); proxies[who].server.cut();
    if (process.env.FEEL_DEBUG) console.log(`  outage at ${Date.now() % 100000}`);
    proxies[who].relay.down(2000); proxies[who].server.down(2000);
    await pickColour(r % 2 ? 3 : 2);
    await sleep(2000);
    if (!silent) await gone.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const t = await now();
    const want = r % 2 ? 0 : 1;
    await b.run("__frames.length = 0");
    let cx = null, colour = null;
    for (const end = Date.now() + Number(process.env.FEEL_GIVE_UP ?? 60_000); Date.now() < end && (cx === null || colour === null);) {
      const x = 300 + ((Date.now() / 3) % 400);
      await a.mouse("mouseMoved", x, 450);
      await sleep(50);
      const frames = await b.run<Frame[]>("__frames.splice(0)");
      const moving = frames.find((f, i) => i && f[1] !== null && frames[i - 1][1] !== null && f[1] !== frames[i - 1][1]);
      if (cx === null && moving) cx = moving[0] - t;
      const col = frames.find((f) => f[3] === want);
      if (colour === null && col) colour = col[0] - t;
    }
    if (process.env.FEEL_DEBUG) console.log("  debug", r, { cx, colour }, await a.run(`[...document.querySelectorAll(".status")].map((e) => e.textContent).join(" | ")`), "| b:", await b.run(`[...document.querySelectorAll(".status")].map((e) => e.textContent).join(" | ")`), await b.run(`document.querySelectorAll(".sheet.c2").length`));
    cursorBack.push(cx ?? 60_000); colourBack.push(colour ?? 60_000);
    await sleep(3000);
  }
  const what = silent ? (who === "a" ? "a's silent outage" : "b's silent outage") : "a's outage";
  report(`after ${what}: cursor moves on b`, cursorBack);
  report(`after ${what}: recolour on b`, colourBack);
}

// last, as it leaves the board full of cards
if (only.has("converge")) {
  group = "converge";
  // both edit at random at once, then must show the same board
  // where the cards are against each other, as edge scrolling during a drag moves one screen's camera
  const shownOf = (br: Browser) => br.run<string[]>(`(() => {
    const cs = [...document.querySelectorAll("#board .cards > div:not([style*='pointer-events: none'])")].map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width);
    const x0 = Math.min(...cs.map(([, r]) => r.x)), y0 = Math.min(...cs.map(([, r]) => r.y));
    return cs.map(([e, r]) => [e.querySelector(".front").textContent, e.querySelector(".sheet").className, Math.round(r.x - x0), Math.round(r.y - y0), Math.round(r.width)].join(" ")).sort();
  })()`);
  let same = 0;
  for (let r = 0; r < RUNS; r++) {
    let seed = 7 + r;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const act = async (br: Browser, tag: string, i: number) => {
      const cards = await br.run<Point[]>(`[...document.querySelectorAll(".card:not(.taken):not([style*='pointer-events: none'])")].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 15 }; }).filter((c) => c.x > 60 && c.x < 1100 && c.y > 120 && c.y < 700)`);
      const pick = cards[Math.floor(rand() * cards.length)];
      const k = rand();
      if (!pick || k < 0.25) {
        const x = 100 + rand() * 900, y = 160 + rand() * 480;
        await br.doubleClick(x, y);
        await sleep(100);
        await br.send("Input.dispatchKeyEvent", { type: "char", text: `${tag}${i}` });
        await br.run(`document.activeElement?.blur?.()`);
        await br.mouse("mousePressed", 1150, 780, { clickCount: 1 }); await br.mouse("mouseReleased", 1150, 780, { clickCount: 1 });
      } else if (k < 0.55) {
        await br.mouse("mousePressed", pick.x, pick.y, { clickCount: 1 }); await br.mouse("mouseReleased", pick.x, pick.y, { clickCount: 1 });
        await br.key(String(1 + Math.floor(rand() * 5)));
      } else if (k < 0.7 && cards.length > 3) {
        await br.mouse("mousePressed", pick.x, pick.y, { clickCount: 1 }); await br.mouse("mouseReleased", pick.x, pick.y, { clickCount: 1 });
        await br.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      } else {
        const dx = (rand() - 0.5) * 300, dy = (rand() - 0.5) * 200;
        await br.mouse("mousePressed", pick.x, pick.y, { clickCount: 1 });
        for (let j = 1; j <= 8; j++) { await br.mouse("mouseMoved", pick.x + (dx * j) / 8, pick.y + (dy * j) / 8, { buttons: 1 }); await sleep(16); }
        await br.mouse("mouseReleased", pick.x + dx, pick.y + dy);
      }
    };
    const end = Date.now() + 20_000;
    const run = async (br: Browser, tag: string) => { for (let i = 0; Date.now() < end; i++) { await act(br, tag, i); await sleep(100 + rand() * 300); } };
    await Promise.all([run(a, "a"), run(b, "b")]);
    await sleep(4000);
    const [sa, sb] = [await shownOf(a), await shownOf(b)];
    const diff = sa.filter((x) => !sb.includes(x)).length + sb.filter((x) => !sa.includes(x)).length;
    if (diff) console.log(`  run ${r}: ${sa.length} and ${sb.length} cards, ${diff} differ`, JSON.stringify(sa.filter((x) => !sb.includes(x))), JSON.stringify(sb.filter((x) => !sa.includes(x))));
    else same++;
  }
  console.log(`converge: ${same} of ${RUNS} runs end the same on both screens`);
}

console.log(JSON.stringify({ opt, results, groups }));
done = true;
process.exit(0);
