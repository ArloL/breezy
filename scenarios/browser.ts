// The web app built as it ships, in headless Chromium, WebKit and Firefox and in Chrome and Firefox on Android, against
// sync.php and the relay under wrangler dev, on the wall clock: the same scenarios as on the hub, through the browsers'
// own input and the DOM.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, totalmem } from "node:os";
import { connect, type Socket } from "node:net";
import { extname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { _android, chromium, firefox, webkit, type AndroidDevice, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright-core";
import { FENIX_VERSION } from "../scripts/android-sdk.ts";
import { inviteLink } from "../web/sync/crypto.ts";
import { onMac } from "../web/keys.ts";
import { chord } from "./chord.ts";
import { readSight } from "../web/sight.ts";
import { Device, readFlight, type Box, type Editor, type Frame, type PointerExtra, type PointerPhase, type Scene, type SceneItem, type Sight } from "./device.ts";
import { bootedIphone, bootedIphoneAsync, clearHomeApp, hidLog, HOME_ICON, homeIcon, IosDevice, iosState, launchUntilAsked, openUntilAsked, SimHid, simctlAsync, simctlFailures, simctlLog } from "./ios.ts";
import { MacDevice } from "./mac.ts";
import { adb, adbBytes, environment, flightLines, logcatLines, makeAgain, RECORDS, sampleRunner, Steps, timeline, type Line, type Step } from "./record.ts";
import { watchSight } from "./sight.ts";
import { Agent, AGENT_SCRIPT, fromIphone, type AgentPage } from "./agent.ts";
import { dismissal, shown } from "./prompts.ts";
import { answerNote, isReport, sentNote } from "./sync-log.ts";
import type { Point } from "../web/types.ts";

export * from "./device.ts";

export type BrowserKind = "chromium" | "webkit" | "firefox" | "android" | "firefox-android";
export type RealKind = BrowserKind | "mac" | "ios-safari" | "ios-home";

const root = new URL("..", import.meta.url).pathname;
// inside Android's ephemeral port range: scripts/android.ts reserves them on the emulator as it boots
export const WEB = 58565, SERVER = 58566, RELAY = 58568;
/** SCENARIO_VIDEO=1 films the browsers' and the iPhones' screens and keeps a failing case's films beside its record, =all
 * a passing one's too: for what geometry cannot show, a flicker or a paint. Not the emulator's: filmed by its console,
 * a night of Android cases ran 1.37 times as long, its Chrome 42 frames a second short of 60 against 24, and two cases
 * failed out of sight. */
const VIDEO = process.env.SCENARIO_VIDEO ?? "";

/** A device's screen being filmed into `file`, and how to end it so that the file is whole. */
interface Film {
  file: string;
  end(): Promise<void>;
}

/** A bug planted in every browser's and iPhone's page once its board is open, to show the cases fail on it
 * (TESTING.md): SCENARIO_PLANT=reveal-current. */
const PLANT = process.env.SCENARIO_PLANT;
/** The emulator's adbd over TCP, through its port redirect: its own adb pipe drops every connection on it under load, a
 * few times an hour on some runners, and the page with them. scripts/android.ts connects it. */
export const EMULATOR_TCP = "127.0.0.1:5600";
/** Firefox for Android's package, and the port of its WebDriver BiDi on the emulator and on this machine: below both
 * systems' ephemeral ports. */
export const FENIX = "org.mozilla.firefox", FENIX_BIDI = 29222;
/** The web app's version, so that its service worker runs as on breezy.k5d.de. */
const VERSION = "scenarios";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks `test` until it answers. A page that loads again meanwhile, as the app does when storage is silent (#503), is
 * "not yet": the question is asked of the page that came. */
export async function until<T>(what: string, test: () => Promise<T | false | null | undefined> | T | false | null | undefined, ms = 20_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const v = await Promise.resolve().then(test).catch((e: Error) => {
      if (/Execution context was destroyed|Cannot find context with specified id/.test(e.message)) return undefined;
      throw e;
    });
    if (v) return v;
  }
  throw new Error(`timed out: ${what}`);
}

/** What the page draws, read off the DOM as `sceneOf` would say it: runs in the page. */
function readScene(): Scene {
  const num = (s: string) => Number.parseFloat(s) || 0;
  const translate = (t: string) => {
    // WebKit on iOS writes translate(96px, 0px) as translate(96px)
    const m = t.match(/translate\((-?[\d.e+-]+)px(?:, (-?[\d.e+-]+)px)?\)(?: scale\(([\d.]+)\))?/);
    return m ? { x: Number(m[1]), y: Number(m[2] ?? 0), scale: m[3] ? Number(m[3]) : 1 } : { x: 0, y: 0, scale: 1 };
  };
  const world = translate((document.querySelector<HTMLElement>(".world")!).style.transform);
  const item = (el: HTMLElement): SceneItem => {
    const t = translate(el.style.transform);
    return { id: el.dataset.id!, x: t.x, y: t.y, w: num(el.style.width), h: num(el.style.height), selected: el.classList.contains("selected"), held: el.classList.contains("held") };
  };
  const cards = [...document.querySelectorAll<HTMLElement>(".cards > [data-id]")].map((el) => ({
    ...item(el),
    raised: el.classList.contains("lifted"),
    color: Number(el.querySelector(".sheet")!.className.match(/\bc(\d)\b/)?.[1]),
    text: el.querySelector(".front")!.textContent ?? "",
  }));
  const lanes = [...document.querySelectorAll<HTMLElement>(".lanes > [data-id]")].map((el) => ({ ...item(el), title: el.querySelector(".title")!.textContent ?? "" }));
  const m = document.querySelector<HTMLElement>(".marquee")!;
  const mt = translate(m.style.transform);
  return {
    cards,
    lanes,
    turned: document.querySelector<HTMLElement>(".cards > .turned")?.dataset.id ?? null,
    marquee: m.hidden ? null : { x: mt.x, y: mt.y, w: num(m.style.width), h: num(m.style.height) },
    camera: { x: world.x, y: world.y, zoom: world.scale },
  };
}

/**
 * What the editor with the keyboard draws, read off the DOM: its text and caret as `DomField` counts them, a <br> as the
 * newline it draws. Runs in the page.
 */
function readEditor(): Editor | null {
  const el = document.activeElement as HTMLElement | null;
  if (!el?.isContentEditable) return null;
  const box = (r: DOMRect | undefined) => r && { x: r.x, y: r.y, w: r.width, h: r.height };
  const chars: (Box | null)[] = [], weights: number[] = [];
  let all = "";
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeName === "BR") {
      all += "\n";
      chars.push(null);
      weights.push(Number.parseFloat(getComputedStyle(n.parentElement!).fontWeight));
    }
    if (!(n instanceof Text)) continue;
    const weight = Number.parseFloat(getComputedStyle(n.parentElement!).fontWeight);
    for (let i = 0; i < n.length; i++) {
      const c = n.data[i]!;
      if (c === "\u200b") continue;
      all += c;
      weights.push(weight);
      if (c === "\n") {
        chars.push(null);
        continue;
      }
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 1);
      chars.push(box(r.getClientRects()[0])!);
    }
  }
  const sel = getSelection()!;
  let at = 0, anchor = 0, caret: Box | null = null;
  if (sel.rangeCount && el.contains(sel.focusNode)) {
    const plain = (n: Node): string => n instanceof Text ? n.data : n.nodeName === "BR" ? "\n" : [...n.childNodes].map(plain).join("");
    const upto = (node: Node, offset: number) => {
      const q = document.createRange();
      q.selectNodeContents(el);
      q.setEnd(node, offset);
      return plain(q.cloneContents()).replace(/\u200b/g, "").length;
    };
    anchor = upto(sel.anchorNode!, sel.anchorOffset);
    const r = document.createRange();
    r.selectNodeContents(el);
    r.setEnd(sel.focusNode!, sel.focusOffset);
    const before = plain(r.cloneContents()).replace(/\u200b/g, "");
    at = before.length;
    r.collapse(false);
    const [f, off] = [sel.focusNode!, sel.focusOffset];
    // Where the browser draws the caret. After a newline Firefox's range is at the end of the line above, where it draws
    // the caret only at the end of a text node (f0b3b89), else at the start of the line below. On an empty line or in an
    // empty element Chromium's range has no rect. A mark put at the caret for a moment says where the line below starts.
    const below = navigator.userAgent.includes("Firefox") && before.endsWith("\n") && !(f instanceof Text && off === f.length);
    let rect = below ? undefined : r.getClientRects()[0];
    if (!rect?.height) {
      const saved = [sel.anchorNode!, sel.anchorOffset, f, off] as const;
      const mark = document.createElement("span");
      mark.textContent = "\u200b";
      if (f instanceof Text) {
        const tail = f.splitText(off);
        f.after(mark);
        rect = mark.getBoundingClientRect();
        mark.remove();
        f.appendData(tail.data);
        tail.remove();
      } else {
        f.insertBefore(mark, f.childNodes[off] ?? null);
        rect = mark.getBoundingClientRect();
        mark.remove();
      }
      sel.setBaseAndExtent(...saved);
    }
    caret = rect ? { x: rect.x, y: rect.y, w: 0, h: rect.height } : null;
  }
  const s = getComputedStyle(el), r = el.getBoundingClientRect();
  const zoom = r.width / el.offsetWidth;
  const v = visualViewport!;
  // what shows the board, off the DOM rather than the app's own area(): the visual viewport less the bars over it
  const bar = (sel: string) => {
    const b = document.querySelector<HTMLElement>(sel);
    return b && !b.hidden && b.getClientRects().length ? b.getBoundingClientRect() : null;
  };
  const above = bar("#find") ?? bar("#top"), below = [bar("#keys"), bar("#bottom")].filter((b) => b !== null);
  // the visual viewport in the boxes' own space: from the layout viewport's top in Chromium, but in Safari on iOS with
  // the keyboard up from the visual viewport's, and visualViewport.offsetTop always from the layout viewport's
  const pin = document.createElement("div");
  pin.style.cssText = "position:fixed;top:0;left:0;width:0;height:0";
  document.body.append(pin);
  const layout = pin.getBoundingClientRect();
  pin.remove();
  const vx = layout.left + v.offsetLeft, vy = layout.top + v.offsetTop;
  const top = Math.max(vy, above?.bottom ?? -Infinity), bottom = Math.min(vy + v.height, ...below.map((b) => b.top));
  return {
    // an empty last line is drawn from two newlines, as DomField.text() says
    text: all.endsWith("\n") ? all.slice(0, -1) : all,
    at,
    selected: [Math.min(at, anchor), Math.max(at, anchor)],
    caret,
    chars,
    weights,
    origin: { x: r.x + Number.parseFloat(s.paddingLeft) * zoom, y: r.y + Number.parseFloat(s.paddingTop) * zoom },
    line: Number.parseFloat(s.lineHeight) * zoom,
    view: { x: v.offsetLeft, y: v.offsetTop, w: v.width, h: v.height },
    card: box(el.closest(".cards > [data-id]")?.getBoundingClientRect()) ?? null,
    board: { x: vx, y: top, w: v.width, h: bottom - top },
    how: `visual viewport ${Math.round(vy)}+${Math.round(v.height)} in ${innerHeight}, layout from ${Math.round(layout.top)}, above ${above ? Math.round(above.bottom) : "none"}, below ${below.map((b) => Math.round(b.top)).join(" ") || "none"}`,
  };
}

/** The weight of each character of card `id`'s front as drawn, but its newlines; null once it is gone. Runs in the page. */
function readWeights(id: string): number[] | null {
  const front = document.querySelector(`.cards > [data-id="${id}"] .front`);
  if (!front) return null;
  const weights: number[] = [];
  const walk = document.createTreeWalker(front, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const w = Number.parseFloat(getComputedStyle(n.parentElement!).fontWeight);
    for (const c of n.data) if (c !== "\u200b" && c !== "\n") weights.push(w);
  }
  return weights;
}

/** What a device did with the server and the relay, ms from the world's start: for a failing case to tell where a
 * change stopped. Ids are the records' and the relay's first 8 characters. */
export type SyncLog = [ms: number, what: string][];

/** Notes in `log` each request to sync.php and its answer, each report the app sends, each file the page loads, its navigations, each frame on the
 * relay, and the page's errors and console. */
function logSync(page: Page, log: SyncLog, t0: number) {
  const note = (what: string) => log.push([Math.round(performance.now() - t0), what]);
  const ours = (url: string) => url.includes(`:${SERVER}/`);
  const site = (url: string) => url.includes(`:${WEB}/`);
  page.on("framenavigated", (f) => f === page.mainFrame() && note(`navigates to ${f.url().slice(0, 40)}`));
  page.on("domcontentloaded", () => note("DOM content loaded"));
  page.on("load", () => note("loaded"));
  page.on("requestfinished", async (r) => {
    if (!site(r.url())) return;
    const res = await r.response().catch(() => null);
    note(`  got ${new URL(r.url()).pathname} ${res?.status()}${res?.fromServiceWorker() ? " from the service worker" : ""}`);
  });
  page.on("request", (r) => {
    if (site(r.url())) return note(`get ${new URL(r.url()).pathname}`);
    if (!ours(r.url())) return;
    const body = r.postDataBuffer();
    if (!body) return note(`pull since ${new URL(r.url()).searchParams.get("since")}`);
    note(sentNote(r.url(), body, r.headers()["content-encoding"]));
  });
  page.on("response", async (res) => {
    if (!ours(res.url())) return;
    const at = Math.round(performance.now() - t0);
    if (isReport(res.url())) return log.push([at, `  ${res.status()} report`]);
    try {
      log.push([at, answerNote(res.status(), await res.json())]);
    } catch (e) {
      log.push([at, `  ${res.status()}, its body unread: ${e}`]);
    }
  });
  page.on("requestfailed", (r) => (ours(r.url()) || site(r.url())) && note(`  failed ${new URL(r.url()).pathname}: ${r.failure()?.errorText}`));
  page.on("websocket", (ws) => {
    note(`relay opens ${ws.url()}`);
    ws.on("close", () => note("relay closes"));
    const frame = (dir: string) => ({ payload }: { payload: string | Buffer }) => {
      if (typeof payload !== "string") return note(`relay ${dir} ${payload.length} bytes`);
      let t = "";
      try {
        t = JSON.parse(payload).t ?? "";
      } catch {}
      note(`relay ${dir} ${t} ${payload.length} chars`);
    };
    ws.on("framesent", frame("sends"));
    ws.on("framereceived", frame("gets"));
  });
  page.on("pageerror", (e) => note(`page error: ${e.message}`));
  // Firefox's through WebDriver BiDi's log.entryAdded
  page.on("console", (m) => note(`console ${m.type()}: ${m.text().slice(0, 500)}`));
}

/**
 * The emulator's console, kept open: a touch through it arrives a millisecond after it is sent, where `adb emu` starts a
 * process for each and took longer than a hold on a busy runner, so a tap held and a pan dragged.
 */
export class EmulatorConsole {
  private readonly socket: Socket;
  private buffer = "";
  /** Each command's answer, in order: OK, or KO and why. */
  private readonly answers: ((line: string) => void)[] = [];

  private constructor(socket: Socket) {
    this.socket = socket;
    socket.setEncoding("utf8");
    socket.on("data", (data: string) => {
      this.buffer += data;
      let i;
      while ((i = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, i).trim();
        this.buffer = this.buffer.slice(i + 1);
        if (line === "OK" || line.startsWith("KO")) this.answers.shift()?.(line);
      }
    });
  }

  /** The console of emulator `serial`, as adb names it, signed in with the token the emulator keeps in the home folder. */
  static async open(serial: string): Promise<EmulatorConsole> {
    const socket = connect(Number(serial.split("-")[1]), "127.0.0.1");
    await new Promise<void>((resolve, reject) => socket.once("connect", resolve).once("error", reject));
    const c = new EmulatorConsole(socket);
    // the banner ends in an OK of its own
    await new Promise((resolve) => c.answers.push(resolve));
    await c.command(`auth ${readFileSync(join(homedir(), ".emulator_console_auth_token"), "utf8").trim()}`);
    return c;
  }

  async command(line: string) {
    const answer = new Promise<string>((resolve) => this.answers.push(resolve));
    this.socket.write(`${line}\r\n`);
    const a = await answer;
    if (a !== "OK") throw new Error(`the emulator's console answered ${line.split(" ")[0]} with ${a}`);
  }

  close() {
    this.socket.destroy();
  }
}

/** The emulator's touchscreen, driven through its console: touches pass through Android's input as a finger's do. */
export class Touchscreen {
  private readonly ids = new Map<number, number>();
  private next = 1;
  /** The device's adb serial, for shell commands. */
  private readonly serial: string;
  private readonly console: EmulatorConsole;
  /** The screen's size in pixels. */
  private readonly px: Point;
  /** Pixels a page point. */
  private readonly dpr: number;
  /** Where the page starts, in points below the screen's top. */
  private top = 0;
  /** Each frame sent, on this machine's clock: when it was sent, when the console answered, and its fingers. */
  readonly sent: { at: number; ok: number; what: string }[] = [];
  /** When a gesture was made again, and why, on this machine's clock. */
  readonly again: [at: number, what: string][] = [];

  constructor(serial: string, console: EmulatorConsole, px: Point, dpr: number) {
    this.serial = serial;
    this.console = console;
    this.px = px;
    this.dpr = dpr;
  }

  static async of(serial: string, console: EmulatorConsole, page: Page): Promise<Touchscreen> {
    const size = execFileSync("adb", ["-s", serial, "shell", "wm", "size"], { encoding: "utf8", timeout: 10_000 }).match(/(\d+)x(\d+)\s*$/)!;
    const t = new Touchscreen(serial, console, { x: Number(size[1]), y: Number(size[2]) }, await page.evaluate(() => devicePixelRatio));
    // where the page starts below the status bar and Chrome's toolbar: a tap the page keeps from itself, on a page at
    // the app's scale; the taps before it dismiss what Chrome shows over the page
    await page.setContent('<meta name="viewport" content="width=device-width">');
    await page.evaluate(() => {
      for (const type of ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup", "click"]) {
        addEventListener(type, (e) => {
          e.stopImmediatePropagation();
          if (e instanceof PointerEvent && type === "pointerdown") (window as { tapped?: number }).tapped = e.clientY;
        }, { capture: true });
      }
    });
    const middle = { x: t.px.x / 2 / t.dpr, y: t.px.y / 2 / t.dpr };
    for (let i = 0; i < 5; i++) {
      await t.send([[0, "down", middle]]);
      await t.send([[0, "up", middle]]);
      await sleep(1000);
      const y = await page.evaluate(() => (window as { tapped?: number }).tapped);
      if (y !== undefined) {
        t.top = middle.y - y;
        // on a page of its own
        t.sent.length = 0;
        return t;
      }
      t.dismiss();
    }
    throw new Error(`the page sees no touches: ${t.texts()}`);
  }

  /** Whether no finger is down. */
  get idle() {
    return this.ids.size === 0;
  }

  /** The screen as a PNG. */
  capture() {
    return execFileSync("adb", ["-s", this.serial, "exec-out", "screencap", "-p"], { timeout: 10_000 });
  }

  /** The emulator's log since `since`, on Date.now(), its times as such. */
  logcat(since: number, buffers = "main,system,crash") {
    return adb(this.serial, ["logcat", "-d", "-b", buffers, "-v", "threadtime", "-v", "epoch", "-t", (since / 1000).toFixed(3)]);
  }

  /**
   * The emulator as a case failed, before anything stops: its screen, its windows and its keyboard, as files, each
   * bounded, and why one is missing in its place. Not after each step, as a dump takes system_server a while, and the
   * touches with it.
   */
  async failure(): Promise<[string, Buffer | string][]> {
    const parts: [string, Promise<Buffer | string>][] = [
      ["screen.png", adbBytes(this.serial, ["exec-out", "screencap", "-p"])],
      ["windows.txt", adb(this.serial, ["shell", "dumpsys", "window", "windows"])],
      ["ime.txt", adb(this.serial, ["shell", "dumpsys", "input_method"])],
    ];
    return Promise.all(parts.map(async ([name, p]): Promise<[string, Buffer | string]> => [name, await p.catch((e: Error) => `none: ${e.message}\n`)]));
  }

  /** Sends away what a browser shows over the page unasked, as Firefox's survey once did, by its button: a person
   * says No Thanks too. */
  dismiss() {
    try {
      const away = dismissal(execFileSync("adb", ["-s", this.serial, "shell", "uiautomator dump /sdcard/ui.xml >/dev/null && cat /sdcard/ui.xml"], { encoding: "utf8", timeout: 20_000 }));
      if (away) execFileSync("adb", ["-s", this.serial, "shell", "input", "tap", String(away.x), String(away.y)], { timeout: 10_000 });
    } catch {}
  }

  /** Whose screen it is and its texts, and the screen in build/android-touches.png, to tell what covers the page. */
  texts() {
    try {
      writeFileSync(join(root, "build", "android-touches.png"), this.capture());
      const ui = execFileSync("adb", ["-s", this.serial, "shell", "uiautomator dump /sdcard/ui.xml >/dev/null && cat /sdcard/ui.xml"], { encoding: "utf8", timeout: 20_000 });
      return shown(ui);
    } catch (e) {
      return `nothing uiautomator could read: ${e}`;
    }
  }

  /** Fingers changing in one frame of the touchscreen, at page points. */
  async send(fingers: [number, PointerPhase, Point][]) {
    const axis = (v: number, of: number) => Math.round((v * this.dpr * 32767) / of);
    const events: string[] = [];
    for (const [finger, phase, p] of fingers) {
      events.push(`EV_ABS:ABS_MT_SLOT:${finger}`);
      if (phase === "down") {
        this.ids.set(finger, this.next++);
        events.push(`EV_ABS:ABS_MT_TRACKING_ID:${this.ids.get(finger)}`);
      }
      if (phase === "down" || phase === "move") {
        events.push(`EV_ABS:ABS_MT_POSITION_X:${axis(p.x, this.px.x)}`, `EV_ABS:ABS_MT_POSITION_Y:${axis(p.y + this.top, this.px.y)}`);
      }
      if (phase === "down") events.push("EV_ABS:ABS_MT_PRESSURE:1024", "EV_ABS:ABS_MT_TOUCH_MAJOR:1280", "EV_ABS:ABS_MT_TOUCH_MINOR:1280");
      // a touchscreen cannot cancel: the finger lifts
      if (phase === "up" || phase === "cancel") {
        this.ids.delete(finger);
        events.push("EV_ABS:ABS_MT_PRESSURE:0", "EV_ABS:ABS_MT_TRACKING_ID:-1");
      }
    }
    const at = Date.now();
    await this.console.command(`event send ${[...events, "EV_SYN:0:0"].join(" ")}`);
    this.sent.push({ at, ok: Date.now(), what: fingers.map(([finger, phase, p]) => `${phase}${finger} ${Math.round(p.x)},${Math.round(p.y)}`).join(" ") });
  }
}

/** What a page saw, as `logPage` keeps it: what, point, its time, and the time handled, on the page's wall clock. */
type PageEvents = [string, number, number, number, number][];

/** Whether an editor has the keyboard. Runs in the page. */
function editing() {
  const e = document.activeElement;
  return e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || (e as HTMLElement | null)?.isContentEditable === true;
}

/**
 * Keeps in `pageEvents` each touch's pointer event, key and focus change as it reaches the page, the page's size as the
 * keyboard changes it, its long tasks, and each second the frames it drew and how late its timer ran: a page that drew
 * nothing as the keyboard came up once took a day to tell from one that did not hear the touch. Runs in the page.
 */
function logPage() {
  const events: PageEvents = [];
  (window as { pageEvents?: typeof events }).pageEvents = events;
  const now = () => performance.timeOrigin + performance.now();
  const note = (what: string, t = now()) => events.push([what, 0, 0, t, now()]);
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) {
    addEventListener(type, (e) => {
      const p = e as PointerEvent;
      if (p.pointerType === "mouse" && (type === "pointerdown" || type === "pointerup")) {
        const t = p.target as HTMLElement;
        const cls = t.getAttribute?.("class");
        const on = `${t.tagName?.toLowerCase()}${cls ? `.${cls}` : ""}${t.isContentEditable ? " editable" : ""}`;
        return events.push([`mouse ${type.slice(7)} on ${on}`, Math.round(p.clientX), Math.round(p.clientY), performance.timeOrigin + p.timeStamp, now()]);
      }
      if (p.pointerType !== "touch") return;
      // what a finger came down on, as a tap that missed an editor's text ends the edit
      const t = p.target as HTMLElement, cls = t.getAttribute?.("class");
      const on = type === "pointerdown" ? ` on ${t.tagName?.toLowerCase()}${cls ? `.${cls}` : ""}${t.isContentEditable ? " editable" : ""}` : "";
      events.push([`${type.slice(7)}${on}`, Math.round(p.clientX), Math.round(p.clientY), performance.timeOrigin + p.timeStamp, now()]);
    }, { capture: true });
  }
  // the page's size and where the visual viewport is panned to, which the keyboard changes
  let was = "";
  const size = () => {
    const is = `resize ${innerHeight} ${Math.round(visualViewport!.height)} at ${Math.round(visualViewport!.offsetTop)}`;
    // the window's and the visual viewport's, mostly together
    if (is !== was) note(was = is);
  };
  addEventListener("resize", size);
  visualViewport!.addEventListener("resize", size);
  // the visual viewport's height as its last resize event told it, which is all the app moves the board by: Chrome on
  // CI's Android emulator reads the keyboard's height half a second before it tells
  const told = () => (window as unknown as { breezyHeight: number }).breezyHeight = Math.round(visualViewport!.height);
  addEventListener("load", told);
  visualViewport!.addEventListener("resize", told);
  addEventListener("visibilitychange", () => note(`visibility ${document.visibilityState}`));
  // what had the keyboard, for a touch an editor kept from the board
  for (const type of ["keydown", "focusin", "focusout"]) {
    addEventListener(type, (e) => {
      const t = e.target as Element, cls = t.getAttribute?.("class");
      const what = e instanceof KeyboardEvent ? e.key : `${t.tagName?.toLowerCase()}${cls ? `.${cls}` : ""}`;
      events.push([`${type} ${what}`, 0, 0, performance.timeOrigin + e.timeStamp, now()]);
    }, { capture: true });
  }
  // Chromium's alone
  if (PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => note(`long task ${Math.round(e.duration)} ms`, performance.timeOrigin + e.startTime))).observe({ type: "longtask" });
  }
  let frames = 0, drawn = performance.now(), due = performance.now() + 1000;
  const frame = (t: number) => {
    frames++;
    drawn = t;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  setInterval(() => {
    const t = performance.now();
    note(`frames ${frames}${t - drawn > 1000 ? `, none for ${Math.round(t - drawn)} ms` : ""}${t - due > 100 ? `, timer ${Math.round(t - due)} ms late` : ""}`);
    frames = 0;
    due = t + 1000;
  }, 1000);
}

/**
 * Frames of finger pointer events, each after its wait in ms, as iOS Safari sends them: one at a time, each at the
 * element under its point, all with the frame's time. Timed in the page, as a round trip to it per frame can take longer
 * than a hold on a busy runner. Each frame's time is when it was due, as a touchscreen stamps a touch when the finger
 * moved: a page busy past a frame gets it late but knows when it was, where a time stamped late made a pan a hold.
 * Runs in the page.
 */
async function touchFrames(frames: [number, [string, number, number, number][]][]) {
  let due = performance.now();
  for (const [ms, events] of frames) {
    due += ms;
    const wait = due - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const timeStamp = due;
    for (const [type, x, y, finger] of events) {
      const target = (type === "pointerdown" && document.elementFromPoint(x, y)) || document.body;
      const e = new PointerEvent(type, { pointerId: 10 + finger, pointerType: "touch", isPrimary: finger === 0, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === "pointerup" ? 0 : 1 });
      Object.defineProperty(e, "timeStamp", { value: timeStamp });
      target.dispatchEvent(e);
    }
  }
}

const TOUCH_TYPES = { down: "pointerdown", move: "pointermove", up: "pointerup", cancel: "pointercancel" };

export class BrowserDevice extends Device {
  readonly kind: BrowserKind;
  readonly page: Page;
  /** Chromium's DevTools session, which sends real touches; WebKit's and Firefox's touches are dispatched pointer events. */
  private cdp: CDPSession | null = null;
  /** The fingers down, by id, as a touch event lists them all. */
  private down = new Map<number, Point>();
  /** When the gesture's frame being sent means its touches, on Date.now(); none outside a gesture. */
  private stamp: number | undefined;

  /** An emulator's, which touches go through in place of DevTools. */
  private readonly touchscreen?: Touchscreen;
  /** The events of the pages before this one, which launching again cleared. */
  private seenBefore: PageEvents = [];

  readonly log: SyncLog = [];
  private readonly t0: number;

  constructor(kind: BrowserKind, page: Page, touchscreen?: Touchscreen, t0 = performance.now()) {
    super();
    this.kind = kind;
    this.page = page;
    this.touchscreen = touchscreen;
    this.t0 = t0;
    logSync(page, this.log, t0);
  }

  private note(what: string) {
    this.log.push([Math.round(performance.now() - this.t0), what]);
  }

  override async size() {
    return this.page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  }

  /** On a phone, the emulator as a case failed. */
  failure() {
    return this.touchscreen?.failure();
  }

  /** On a phone, the emulator's log since `since`. */
  logcat(since: number) {
    return this.touchscreen?.logcat(since);
  }

  /** Whether its touches go through an emulator's touchscreen. */
  get phone() {
    return !!this.touchscreen;
  }

  /**
   * The page's events and the touches sent to the emulator on this machine's clock, as `who`'s, and how they kept step;
   * the page's clock set to this one's by a round trip. A pointer event's own time is when the browser read the touch.
   */
  async events(who: string): Promise<{ lines: Line[]; summary: string; skew: number }> {
    const t0 = Date.now();
    const [now, seenNow] = await this.page.evaluate(() => [performance.timeOrigin + performance.now(), (window as { pageEvents?: PageEvents }).pageEvents ?? []] as const);
    const seen = [...this.seenBefore, ...seenNow];
    const skew = now - (t0 + Date.now()) / 2;
    const sent = this.touchscreen?.sent ?? [];
    const lines: Line[] = [
      ...sent.map(({ at, ok, what }): Line => [at, who, `sent ${what}${ok - at > 20 ? ` (console answered in ${ok - at} ms)` : ""}`]),
      ...(this.touchscreen?.again ?? []).map(([at, what]): Line => [at, who, what]),
      ...seen.map(([type, x, y, t, handled]): Line => [t - skew, who, `page ${type}${x || y ? ` ${x},${y}` : ""}${handled - t > 20 ? ` (handled ${Math.round(handled - t)} ms later)` : ""}`]),
    ];
    let summary = `page clock ${Math.round(skew)} ms ahead`;
    if (this.touchscreen) {
      // where its touches stopped being read in step with them: a down or up read later than sent
      // a finger each, as a frame of two fingers is one sent and two seen, and a lift the page saw cancelled
      const downs = sent.flatMap((s) => s.what.split(" ").filter((w) => /^(down|up|cancel)\d+$/.test(w)).map(() => s));
      const heard = seen.filter(([type]) => type.startsWith("down") || type === "up" || type === "cancel");
      const lags = downs.map((s, i) => heard[i] ? Math.round(heard[i][3] - skew - s.at) : NaN);
      summary += `; ${sent.length} sent, ${heard.length} downs and ups seen; down/up lags ${lags.join(" ")}`;
    }
    return { lines, summary, skew };
  }

  /** What it shows, and the page's size, which a phone's keyboard takes from, and focus. */
  override async state() {
    const [scene, page] = await Promise.all([
      super.state(),
      this.page.evaluate(() => {
        const v = visualViewport!, e = document.activeElement as HTMLElement | null;
        const cls = e?.getAttribute("class");
        return `view ${innerHeight} ${Math.round(v.height)} at ${Math.round(v.offsetTop)}, focus ${e?.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${e?.isContentEditable ? " editable" : ""}`;
      }),
    ]);
    return `${scene}; ${page}`;
  }

  /** The touches the page has seen lift since it loaded. */
  private lifts() {
    return this.page.evaluate(() => ((window as { pageEvents?: PageEvents }).pageEvents ?? []).filter(([type]) => type === "up" || type === "cancel").length);
  }

  /** Whether the page sees `n` touches lift, within 3 s. */
  private async lifted(n: number) {
    for (const end = Date.now() + 3000; (await this.lifts()) < n; await sleep(20)) {
      if (Date.now() > end) return false;
    }
    return true;
  }

  /** The emulator's log since `at`, on this machine's clock, and `at` on the log's, which is the page's. */
  private async logSince(at: number): Promise<[log: string, since: number]> {
    const t = Date.now();
    const page = await this.page.evaluate(() => performance.timeOrigin + performance.now());
    const since = at + page - (t + Date.now()) / 2;
    return [await this.touchscreen!.logcat(since, "main,system,crash,events"), since];
  }

  /**
   * A gesture's frames with their waits and nothing between: on the emulator, its lifts looked for once it ends, not
   * with a round trip to the page between frames; in WebKit and Firefox, timed in the page.
   */
  override async gesture(frames: Frame[]) {
    if (this.touchscreen) return this.touched(frames);
    if (this.devtools) {
      // each touch stamped with when its frame means it, as a phone stamps a finger as it lands: on the runner the iOS
      // Simulator loaded, DevTools took a double tap's touches 780 ms apart, past the app's 300 ms
      let at = Date.now();
      try {
        for (const [ms, phase, moves] of frames) {
          if (ms) await this.wait(ms);
          this.stamp = at += ms;
          await this.fingers(phase, moves);
        }
      } finally {
        this.stamp = undefined;
      }
      return;
    }
    await this.page.evaluate(touchFrames, frames.map(([ms, phase, moves]): [number, [string, number, number, number][]] => [ms, moves.map(([finger, p]) => [TOUCH_TYPES[phase], p.x, p.y, finger])]));
  }

  /**
   * `frames` on the emulator's touchscreen. A touch the page does not see lift, as something of Android's or Chrome's took
   * it, fails here, not as whatever the case looks at next; but a gesture Chrome was too late for a touch of, as a busy
   * phone is for a person too, is made again as a person would, whole, 3 s later, past a double tap's time, so that no
   * tap of the first try counts with those of the next.
   */
  private async touched(frames: Frame[]) {
    const touchscreen = this.touchscreen!;
    for (let again = 0; ; again++) {
      const before = await this.lifts(), at = Date.now(), from = touchscreen.idle;
      // the page's points, where Chrome has panned it under the screen as the keyboard came over an editor
      const pan = await this.page.evaluate(() => ({ x: visualViewport!.offsetLeft, y: visualViewport!.offsetTop }));
      const lifting: Point[] = [];
      let up: number | undefined, first: number | undefined;
      for (const [ms, phase, moves] of frames) {
        if (ms) await this.wait(ms);
        // another touch follows the first
        if (phase === "down" && up !== undefined) first ??= up;
        const sent = Date.now();
        await touchscreen.send(moves.map(([finger, p]) => [finger, phase, { x: p.x - pan.x, y: p.y - pan.y }]));
        if (touchscreen.idle) up ??= sent;
        if (phase === "up" || phase === "cancel") lifting.push(...moves.map(([, p]) => p));
      }
      if (!lifting.length || await this.lifted(before + lifting.length)) return;
      const [log, since] = await this.logSince(at).catch((): [string, number] => ["", 0]);
      const points = lifting.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(" ");
      const why = makeAgain(log, since, first && since + first - at, from && touchscreen.idle, again);
      if (!why) throw new Error(`the page did not see a finger lift at ${points} in 3 s; ${touchscreen.texts()}`);
      touchscreen.again.push([Date.now(), `made again: the page did not see all of the gesture at ${points}; ${why}`]);
    }
  }

  override async fingers(phase: PointerPhase, moves: [number, Point][]) {
    if (this.touchscreen) return this.gesture([[0, phase, moves]]);
    if (!this.devtools) return this.gesture([[0, phase, moves]]);
    if (phase !== "move") return super.fingers(phase, moves);
    for (const [finger, p] of moves) this.down.set(finger, p);
    await this.touch(phase, moves[0]![1], moves[0]![0]);
  }

  private async touch(phase: PointerPhase, p: Point, finger: number) {
    this.cdp ??= await this.page.context().newCDPSession(this.page);
    if (phase === "down" || phase === "move") this.down.set(finger, p);
    else this.down.delete(finger);
    const type = ({ down: "touchStart", move: "touchMove", up: "touchEnd", cancel: "touchCancel" } as const)[phase];
    const touchPoints = [...this.down].map(([id, q]) => ({ x: q.x, y: q.y, id }));
    await this.cdp.send("Input.dispatchTouchEvent", { type, touchPoints, ...(this.stamp === undefined ? {} : { timestamp: this.stamp / 1000 }) });
  }

  private get devtools() {
    return this.kind === "chromium" || this.kind === "android";
  }

  async scene(): Promise<Scene> {
    return this.page.evaluate(readScene);
  }

  override get draws() {
    return true;
  }

  override async busyAfterPress(ms: number) {
    await this.page.evaluate((ms) => addEventListener("pointerdown", () => setTimeout(() => {
      for (const end = performance.now() + ms; performance.now() < end;);
    }), { once: true, capture: true }), ms);
  }

  override async editor() {
    return this.page.evaluate(readEditor);
  }

  override async open(url: string) {
    await this.page.goto(url);
  }

  override async sheet() {
    return this.page.evaluate(() => document.querySelector("#sheet:not([hidden]) .sheet-title")?.textContent ?? null);
  }

  /** As a person does it: a finger where it is drawn, on a phone or in a touch case, else the mouse. */
  override async tapOn(selector: string, text?: string) {
    // as a person taps what shows once it stops moving: Chrome slid the page under a new keyboard for over a second on
    // CI's emulator, and a sheet's OK was tapped through the keyboard
    await this.still(`the screen to stand still before tapping ${selector}`);
    const p = await this.page.evaluate(([s, t]) => {
      const b = [...document.querySelectorAll(s)].filter((e) => t === null || e.textContent?.trim() === t)
        .map((e) => e.getBoundingClientRect()).find((b) => b.width && b.height);
      const vv = visualViewport!, y = b && b.y + b.height / 2;
      // what a person sees: the visual viewport, which a keyboard shrinks while the layout keeps its height
      const hidden = y != null && (y < vv.offsetTop || y > vv.offsetTop + vv.height) ? `at ${Math.round(y)}, the screen showing ${Math.round(vv.offsetTop)} to ${Math.round(vv.offsetTop + vv.height)}` : null;
      return b ? { x: b.x + b.width / 2, y: y!, hidden } : null;
    }, [selector, text ?? null] as const);
    if (!p) throw new Error(`nothing shows ${selector}${text === undefined ? "" : ` reading ${JSON.stringify(text)}`}`);
    // a person cannot tap what the keyboard covers
    if (p.hidden) throw new Error(`out of sight on ${this.kind}: ${selector}${text === undefined ? "" : ` reading ${JSON.stringify(text)}`} ${p.hidden}`);
    // WebKit's and Firefox's touches here are pointer events dispatched to the page, which bring no click, as a button
    // in a form waits for: on a desktop, a person clicks it
    if (this.kind === "webkit" || this.kind === "firefox") return this.page.mouse.click(p.x, p.y);
    await this.gesture([[0, "down", [[0, p]]], [50, "up", [[0, p]]]]);
  }

  /** Firefox reads it unasked; Chromium and WebKit once granted. */
  override async clipboard() {
    const grant = { chromium: ["clipboard-read", "clipboard-write"], webkit: ["clipboard-read"] }[this.kind as string];
    if (grant) await this.page.context().grantPermissions(grant);
    return this.page.evaluate(() => navigator.clipboard.readText());
  }

  override async clipboardHTML() {
    await this.clipboard();
    return this.page.evaluate(async () => {
      const item = (await navigator.clipboard.read()).find((i) => i.types.includes("text/html"));
      return item ? (await item.getType("text/html")).text() : "";
    });
  }

  /** Written in the copy event of a ⌘C, as a page writes HTML, ahead of the app's own: a headless browser's clipboard
   * is its own, not the system's, and WebKit's execCommand("copy") copied nothing on the board. */
  override async putOnClipboard(html: string, text: string) {
    await this.page.evaluate(([html, text]) => {
      const put = (e: ClipboardEvent) => {
        e.clipboardData!.setData("text/html", html);
        e.clipboardData!.setData("text/plain", text);
        e.preventDefault();
        e.stopImmediatePropagation();
        removeEventListener("copy", put, { capture: true });
        (globalThis as { breezyPut?: boolean }).breezyPut = true;
      };
      addEventListener("copy", put, { capture: true });
    }, [html, text] as const);
    await this.key("c", { meta: true });
    const put = await this.page.evaluate(() => {
      const g = globalThis as { breezyPut?: boolean }, put = g.breezyPut === true;
      delete g.breezyPut;
      return put;
    });
    if (!put) throw new Error(`${this.kind} fired no copy event for ⌘C`);
  }

  override async sight() {
    return this.page.evaluate(readSight);
  }

  override async flight() {
    return this.page.evaluate(readFlight);
  }

  override async weights(id: string) {
    return this.page.evaluate(readWeights, id);
  }

  /** Once its service worker keeps this version, as on a phone that launched it before. */
  override async offline(off: boolean) {
    if (off) await until("the service worker's snapshot", () => this.page.evaluate((version) => navigator.serviceWorker.ready.then((reg) => new Promise<boolean>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = (e) => resolve(e.data.current === version);
      reg.active!.postMessage({ type: "check" }, [channel.port2]);
    })), VERSION));
    await this.page.context().setOffline(off);
    this.note(off ? "offline" : "online");
  }

  override async unpushed() {
    return this.page.evaluate(() => Number(document.body.dataset.waiting ?? 0));
  }

  override async syncStatus() {
    return this.page.evaluate(() => document.querySelector(".menu.more .status")?.textContent ?? "");
  }

  /** Once the board shows the cards and lanes it showed before, which it reads from storage after it opens. */
  override async relaunch(meanwhile?: () => Promise<void>) {
    const ids = (s: Scene) => [...s.cards, ...s.lanes].map((i) => i.id);
    const had = ids(await this.scene());
    this.seenBefore.push(...await this.page.evaluate(() => (window as { pageEvents?: PageEvents }).pageEvents ?? []));
    if (meanwhile) {
      this.note("closes");
      await this.page.goto("about:blank");
      await meanwhile();
    }
    this.note("launches again");
    await this.page.goto(`http://localhost:${WEB}/`);
    // the app opens on the board it had open
    await this.page.waitForSelector('body[data-screen="board"] .boards-list', { state: "attached" });
    // what it had, and what came while it was away: the card the other device made then arrived before the first look,
    // and a board that had to show exactly what it had never did
    await until(`${this.kind} to show its board again`, async () => {
      const now = new Set(ids(await this.scene()));
      return had.every((id) => now.has(id));
    });
  }

  async wait(ms: number) {
    await sleep(ms);
  }

  async pointer(phase: PointerPhase, p: Point, extra: PointerExtra = {}) {
    if (extra.kind === "touch" && this.touchscreen) return this.gesture([[0, phase, [[extra.finger ?? 0, p]]]]);
    if (extra.kind === "touch" && this.devtools) return this.touch(phase, p, extra.finger ?? 0);
    if (extra.kind === "touch") return this.fingers(phase, [[extra.finger ?? 0, p]]);
    const keys = [extra.shift && "Shift", extra.option && "Alt"].filter((k): k is string => !!k);
    const m = this.page.mouse;
    if (phase === "down") {
      for (const k of keys) await this.page.keyboard.down(k);
      await m.move(p.x, p.y);
      await m.down({ clickCount: extra.clicks ?? 1 });
    } else if (phase === "move") {
      await m.move(p.x, p.y);
    } else {
      await m.move(p.x, p.y);
      await m.up();
      for (const k of keys) await this.page.keyboard.up(k);
    }
  }

  private async made(before: Scene, kind: "cards" | "lanes") {
    const had = new Set(before[kind].map((x) => x.id));
    return until(`a new item in ${kind}`, async () => (await this.scene())[kind].find((x) => !had.has(x.id))?.id);
  }

  /** ⌘ as a desktop browser has it (`chord`), as off the Mac on CI's Android runner. */
  async key(key: string, mods: { meta?: boolean; shift?: boolean } = {}) {
    if (mods.meta && ["chromium", "webkit", "firefox"].includes(this.kind)) {
      const pageMac = onMac(await this.page.evaluate(() => navigator.userAgent));
      return this.page.keyboard.press(chord(key, mods, { macOS: process.platform === "darwin", pageMac }));
    }
    await this.page.keyboard.press(`${mods.meta ? "Meta+" : ""}${mods.shift ? "Shift+" : ""}${key}`);
  }

  override get edits() {
    return true;
  }

  /** Once an editor has the keyboard: one a double tap opened shows a moment later on a busy phone. */
  override async type(text: string) {
    await this.page.waitForFunction(editing, undefined, { timeout: 5000 });
    // a front may end in a newline that draws nothing, and DomField.text() drops, as after ⌫ on a phone
    const held = () => this.page.evaluate(() => {
      const e = document.activeElement;
      return (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e.value : e?.textContent ?? "").replace(/\u200b/g, "").replace(/\n$/, "");
    });
    const before = this.touchscreen ? await held() : "";
    await this.page.keyboard.type(text);
    // a touchscreen's touches reach the page by another way than DevTools' keys, and could overtake them
    if (this.touchscreen) {
      await until(`${JSON.stringify(text)} typed`, async () => {
        const now = await held();
        return now.length >= before.length + text.length && now.includes(text);
      }, 5000).catch(async (e) => {
        // a keyboard's input method may put in other characters than the keys sent
        const now = await held();
        throw new Error(`${JSON.stringify(text)} typed into ${JSON.stringify(before)}, the editor holds ${[...now].map((c) => c.codePointAt(0)!.toString(16)).join(" ")}`, { cause: e });
      });
      // the board keeps the editor in sight of the keyboard, which opened with it
      await this.still("the keyboard to open and the board to stand still");
    }
  }

  /** The text being composed, which a commit puts in. */
  private composing = "";

  /** Through DevTools, as Chrome's own input method support has it. */
  override async compose(text: string | null) {
    if (!this.devtools) return super.compose(text);
    this.cdp ??= await this.page.context().newCDPSession(this.page);
    if (text === null) await this.cdp.send("Input.insertText", { text: this.composing });
    else await this.cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    this.composing = text ?? "";
  }

  /** Its four events in one go, as a person's come: sent one round trip each, the second press came 599 ms after the
   * first on a busy runner, past the app's 500 ms for a double-click. */
  override async doubleClick(p: Point) {
    const s = await this.screen(p);
    await this.page.mouse.dblclick(s.x, s.y);
  }

  /**
   * A double-click at screen point `p` that opens an editor, and again, as a person clicks again when nothing came, when
   * none opened: on a runner loaded 13 to 3 CPUs, Firefox stalled under the clicks and its page got the second press
   * 2.6 s after the first, too far apart to be one. Each try noted in the timeline; three that open nothing fail.
   */
  private async dblclickToEdit(p: Point) {
    for (let tries = 1; ; tries++) {
      await this.page.mouse.dblclick(p.x, p.y);
      if (await this.page.waitForFunction(editing, undefined, { timeout: 2000 }).then(() => true, () => false)) return;
      if (tries === 3) throw new Error("a double-click opened no editor, three times");
      this.note(`a double-click opened no editor in 2 s: again`);
      await sleep(1000);
    }
  }

  override async typeInto(id: string, text: string) {
    const r = (await this.scene()).cards.find((c) => c.id === id);
    if (!r) throw new Error(`nothing shows ${id}`);
    const p = await this.screen({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    await this.dblclickToEdit(p);
    await this.type(text);
    await this.endEdit();
  }

  /**
   * Esc, and until the editor has let go of the keyboard: a busy phone ends the edit a moment later. On a phone, until
   * its keyboard has gone too and the board stands still, as a person waits to see it: the board moves as the keyboard
   * goes, and a finger aimed before lands elsewhere.
   */
  private async endEdit() {
    await this.page.keyboard.press("Escape");
    await this.page.waitForFunction(() => !(document.activeElement as HTMLElement | null)?.isContentEditable, undefined, { timeout: 5000 });
    await this.still("the keyboard to go and the board to stand still");
  }

  /** On a phone, until the page's size and the board's camera have not changed for 500 ms. */
  override async still(what: string) {
    if (!this.touchscreen) return;
    let last = "", since = Date.now();
    await until(what, async () => {
      const size = await this.page.evaluate(() => [innerHeight, visualViewport!.height, visualViewport!.offsetTop]);
      const now = JSON.stringify([size, (await this.scene()).camera]);
      if (now !== last || !(await this.told())) [last, since] = [now, Date.now()];
      return Date.now() - since >= 500;
    }, 5000);
  }

  override async told() {
    if (!this.touchscreen) return true;
    return this.page.evaluate(() => {
      const was = (window as unknown as { breezyHeight?: number }).breezyHeight;
      return was == null || was === Math.round(visualViewport!.height);
    });
  }

  /** As a person makes one: a double-click, a title, and Esc. */
  async addCard(x: number, y: number): Promise<string> {
    const before = await this.scene();
    const p = await this.screen({ x, y });
    await this.dblclickToEdit(p);
    await this.type("card");
    await this.endEdit();
    return this.made(before, "cards");
  }

  /** As a person makes one: L with the pointer there, and Esc to leave it its name; a world's first goes in the nearest
   * space clear of the rest, one more right of the last. */
  async addLane(x: number, y: number): Promise<string> {
    const before = await this.scene();
    const p = await this.screen({ x, y });
    await this.page.mouse.move(p.x, p.y);
    await this.page.keyboard.press("l");
    const id = await this.made(before, "lanes");
    await this.endEdit();
    return id;
  }
}

/** Firefox for Android with its profile's folder here, and whether it closed. */
interface Fenix {
  context: BrowserContext;
  dir: string;
  closed: boolean;
}

/**
 * The Firefox for Android a world that passed kept for the next: each launch left 200 MB of the emulator's memory behind
 * on a Linux runner, where loading the app again in one Firefox, or in a new tab of it, left none. Chrome is not kept: its
 * 41 launches a night cost ≈1.5 min of a 29-min job off the night's critical path (night 40658988206).
 */
let fenix: Fenix | null = null;

/** Closes the Firefox for Android a world kept, if one did, as after the last case: its connection keeps node running. */
export function dropFenix(): Promise<void> {
  if (!fenix) return Promise.resolve();
  const closed = fenix.context.close().catch(() => {});
  rmSync(fenix.dir, { recursive: true, force: true });
  fenix = null;
  return closed;
}

/** The boot of Android the world before saw, by its kernel's boot_id; null before the first, or after a new emulator. */
let bootId: string | null = null;

function readBootId(): string {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return execFileSync("adb", ["-s", EMULATOR_TCP, "shell", "cat", "/proc/sys/kernel/random/boot_id"], { encoding: "utf8", timeout: 10_000 }).trim();
    } catch {
      // adbd drops its TCP connections now and then
      try {
        execFileSync("adb", ["connect", EMULATOR_TCP], { timeout: 10_000, stdio: "ignore" });
      } catch {}
    }
  }
  return "";
}

/**
 * Readies the emulator again once Android booted since the world before, and says so; else nothing. Its kernel panicked
 * twice in one Main run, some 7 s after Firefox for Android loaded the app, and the case's second run launched Firefox
 * on a phone still booting, under Chrome's first screens: scripts/android.ts waits for the boot, puts adbd back on TCP
 * and passes the first runs. The kernel's log of a panic, which Android keeps in its DropBox, goes to
 * build/android-panic-*.txt.
 */
export async function rebootedAndroid(): Promise<string | null> {
  const id = readBootId();
  if (bootId === null || id === bootId) {
    bootId = id || null;
    return null;
  }
  dropFenix();
  // listed as a device again before android.ts looks, which boots another emulator where it sees none
  const serial = /^(emulator-\d+)\t/m.exec(execFileSync("adb", ["devices"], { encoding: "utf8", timeout: 30_000 }))?.[1];
  if (serial) {
    try {
      execFileSync("adb", ["-s", serial, "wait-for-device"], { timeout: 120_000, stdio: "ignore" });
    } catch {}
  }
  execFileSync(process.execPath, [join(root, "scripts", "android.ts")], { timeout: 600_000, stdio: ["ignore", "ignore", "inherit"] });
  bootId = readBootId() || null;
  const shell = (cmd: string) => execFileSync("adb", ["-s", EMULATOR_TCP, "shell", cmd], { encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 2 ** 20 });
  let reason = "";
  try {
    reason = shell("getprop sys.boot.reason.last").trim();
  } catch {}
  let kept = "";
  if (reason.includes("panic")) {
    // Android files it a moment after the boot completes
    const log = await until("the kernel's log of the panic", () => {
      try {
        const out = shell("dumpsys dropbox --print SYSTEM_LAST_KMSG");
        return /SYSTEM_LAST_KMSG/.test(out) && out.length > 200 && out;
      } catch {
        return false;
      }
    }, 60_000).catch(() => null);
    if (log) {
      kept = join(root, "build", `android-panic-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`);
      writeFileSync(kept, log);
    }
  }
  return `Android booted again${reason ? ` (${reason})` : ""}: readied it again${kept ? `, the kernel's log in ${kept}` : ""}`;
}

/** What the emulator holds of this machine's memory, in MB; 0 when none runs here. */
function emulatorMB(): number {
  try {
    return execFileSync("ps", ["-axo", "rss=,command="], { encoding: "utf8", timeout: 5000 }).split("\n")
      .filter((l) => /qemu-system-\S+ .*-avd /.test(l)).reduce((mb, l) => mb + Number(l.trim().split(/\s+/)[0]) / 1024, 0);
  } catch {
    return 0;
  }
}

/**
 * Boots the emulator again once it holds more than `share` of this machine's memory, and says so; else nothing. On a
 * Linux runner, where it draws without a GPU, each launch of Firefox for Android leaves 200 MB of it behind, and Chrome's
 * cases some: a soak's second pass took a 16 GB runner, the emulator with it, and past 60 % Firefox died under cases
 * now and then. Kept Firefoxes make a pass grow it by 1.5 GB, from 5 GB.
 */
export async function rebootFullEmulator(share = Number(process.env.EMULATOR_MAX_SHARE ?? 0.5)): Promise<string | null> {
  const mb = emulatorMB();
  hadEmulator ??= mb > 0;
  // one that quit, or that a boot before left down, is booted too, where this process began with one
  if (mb === 0 ? !hadEmulator : mb < share * totalmem() / 2 ** 20) return null;
  dropFenix();
  bootId = null;
  if (mb > 0) {
    try {
      // listed offline too, as one short of memory may be
      const serial = /^(emulator-\d+)\t/m.exec(execFileSync("adb", ["devices"], { encoding: "utf8", timeout: 30_000 }))?.[1];
      if (serial) execFileSync("adb", ["-s", serial, "emu", "kill"], { timeout: 30_000, stdio: "ignore" });
      await until("the emulator to quit", () => emulatorMB() === 0, 30_000);
    } catch {
      try {
        execFileSync("pkill", ["-KILL", "-f", "qemu-system-.* -avd "], { timeout: 10_000 });
      } catch {}
      await until("the emulator to be killed", () => emulatorMB() === 0, 30_000);
    }
  }
  // scripts/android.ts starts its log afresh, and the old one says what the emulator went through
  const log = join(root, "build", "android-emulator.log");
  if (existsSync(log)) renameSync(log, join(root, "build", `android-emulator-${new Date().toISOString().replace(/[:.]/g, "-")}.log`));
  // adb's server, which kept the old one's connections and never saw the new one boot, again; twice, a boot failing now
  // and then
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync("adb", ["kill-server"], { timeout: 30_000, stdio: "ignore" });
    } catch {}
    try {
      execFileSync(process.execPath, [join(root, "scripts", "android.ts")], { timeout: 600_000, stdio: ["ignore", "ignore", "inherit"] });
      break;
    } catch (e) {
      if (attempt === 2) throw e;
      try {
        execFileSync("pkill", ["-KILL", "-f", "qemu-system-.* -avd "], { timeout: 10_000 });
      } catch {}
    }
  }
  return `the emulator held ${Math.round(mb)} MB of ${Math.round(totalmem() / 2 ** 20)}: booted it again, now ${Math.round(emulatorMB())} MB`;
}

/** Safari on the iPhone `udid` started afresh, so that no tab of a world before holds the boards' lock. */
export async function freshSafari(udid: string) {
  try {
    await simctlAsync(["terminate", udid, "com.apple.mobilesafari"], { timeout: 90_000 });
  } catch {}
  // and no tabs: a tab restored in the background kept the site's database open, and clearing it waited on that
  const state = join(homedir(), "Library/Developer/CoreSimulator/Devices", udid, "data/Library/Safari");
  for (const f of ["SafariTabs.db", "BrowserState.db"]) for (const x of ["", "-wal", "-shm"]) rmSync(join(state, f + x), { force: true });
  // nor any site's data: a world's service worker served the next world's first page from its snapshot, which has no
  // agent in it
  const safari = (await simctlAsync(["get_app_container", udid, "com.apple.mobilesafari", "data"], { timeout: 90_000 })).trim();
  rmSync(join(safari, "Library/WebKit/com.apple.mobilesafari/WebsiteData"), { recursive: true, force: true });
  await simctlAsync(["launch", udid, "com.apple.mobilesafari"], { timeout: 90_000 });
}

/** Whether an emulator ran as this process began. */
let hadEmulator: boolean | undefined;

/** The web app as it ships, built into `dir`. */
export function buildSite(dir: string) {
  execFileSync(join(root, "scripts/build-site.sh"), [dir, VERSION], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
}

/** Serves `dir` on 127.0.0.1:`port`; with `agent`, each page served an iPhone carries the agent that reads it. */
export function serveStatic(dir: string, port: number, agent?: Agent) {
  const types: Record<string, string> = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
  return createServer((req, res) => {
    if (agent?.handle(req, res)) return;
    const path = join(dir, new URL(req.url!, "http://x").pathname.replace(/\/$/, "/index.html"));
    // an iPhone's blank page, as clearSite asks for one, still carries the agent
    if (!existsSync(path)) return agent && fromIphone(req) ? res.writeHead(404, { "Content-Type": "text/html" }).end(`<!doctype html><meta name="viewport" content="width=device-width"><title>blank</title>${AGENT_SCRIPT}`) : res.writeHead(404).end();
    const body = agent && extname(path) === ".html" && fromIphone(req) ? readFileSync(path, "utf8") + AGENT_SCRIPT
      // the service worker's plant, which no page can set in it; sw.js is outside the snapshot it hashes
      : PLANT && path.endsWith("/sw.js") ? `globalThis.__breezyPlant = ${JSON.stringify(PLANT)};\n${readFileSync(path, "utf8")}`
      : readFileSync(path);
    res.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" }).end(body);
  }).listen(port, "127.0.0.1");
}

/**
 * Chrome on `device`. Its launch stalls now and then, never opening its DevTools socket, which Playwright waits for
 * without end; launching force-stops it first. Why it stalls is not known.
 */
export async function launchAndroidChrome(device: AndroidDevice, options: { hasTouch?: boolean } = {}): Promise<BrowserContext> {
  // a user build's Chrome reads the command line Playwright writes only as the debug app, which Firefox's launch takes
  execFileSync("adb", ["-s", device.serial(), "shell", "am", "set-debug-app", "--persistent", "com.android.chrome"], { timeout: 30_000 });
  const launch = () => Promise.race([device.launchBrowser({ reducedMotion: "reduce", ...options }), sleep(30_000).then(() => null)]);
  const again = () => {
    globalThis.console.log("Chrome did not open DevTools in 30 s: launching it again");
    return launch();
  };
  const context = await launch() ?? await again();
  if (!context) throw new Error("Chrome did not launch twice in 30 s");
  return context;
}

export class RealWorld {
  readonly devices: (BrowserDevice | MacDevice | IosDevice)[] = [];
  /** What reads the iPhone's page, which the web server puts in it. */
  private readonly agent = new Agent();
  private readonly browsers: Browser[] = [];
  /** With SCENARIO_VIDEO, where the devices are filmed, each device's film, and the films a record keeps. */
  private readonly filmDir = VIDEO ? mkdtempSync(join(tmpdir(), "breezy-films-")) : null;
  private readonly films = new Map<object, Film>();
  private kept: [from: string, to: string][] = [];
  private readonly androids: [AndroidDevice, BrowserContext?][] = [];
  /** Firefox for Android, which a world that passed keeps for the next. */
  private fenix: Fenix | null = null;
  private readonly children: ChildProcess[] = [];
  /** sync.php's and the relay's process groups, which an outage stops. */
  private readonly servers: ChildProcess[] = [];
  private readonly dirs: string[] = [];
  private readonly consoles: EmulatorConsole[] = [];
  private web?: ReturnType<typeof createServer>;
  /** When it started, on performance.now(): the devices' logs count from it. */
  private t0 = 0;
  /** When it started, on Date.now(): the emulator's log counts from it. */
  private started = 0;
  /** What it and the case did, each with its time and how long it took. */
  readonly steps = new Steps();
  /** The runner's load as it ran, and what the relay and the server said. */
  private readonly host: Line[] = [];
  private stopSampling = () => {};
  /** Worlds started and not yet stopped. A case that never ends never stops its world, which held the ports every
   * world uses from the 39 cases after it: the next world ends it. */
  private static readonly live = new Set<RealWorld>();
  /** Whether it was told to stop: a case out of time stops its world while that may still be starting. */
  private ended = false;

  /** Browsers and Macs of `kinds`, in one space with one board that all of them show. Stop it even when this fails
   * or never ends. */
  /** The space's invite, which a case's fresh device follows. */
  invite = "";

  /** A world of `kinds`; with `fresh`, the first device joins no space and opens no board, and the second makes it. */
  async start(kinds: RealKind[], { fresh = false }: { fresh?: boolean } = {}) {
    RealWorld.hook();
    for (const w of RealWorld.live) w.kill();
    RealWorld.live.add(this);
    this.t0 = performance.now();
    this.started = Date.now();
    this.stopSampling = sampleRunner(this.host);
    await this.steps.run("world", "serve", [], () => this.serve());
    this.late();
    const space = randomBytes(16).toString("base64url"), secret = randomBytes(32).toString("base64url");
    const link = inviteLink({ server: `http://127.0.0.1:${SERVER}/sync.php`, space, secret, name: "Scenario" });
    this.invite = `http://localhost:${WEB}/${link.slice(link.indexOf("#join="))}`;
    const maker = fresh ? 1 : 0;
    for (const [i, kind] of kinds.entries()) {
      const step = async <T>(action: string, f: () => Promise<T>) => {
        const r = await this.steps.run(`d${i} ${kind}`, action, [], f);
        this.late(r);
        return r;
      };
      if (kind === "mac") {
        // below every system's ephemeral ports, which a process listening on a random port took once
        const mac = await step("launch", () => MacDevice.start(18570 + i, `d${i}`));
        this.devices.push(mac);
        await step("join", () => mac.command({ cmd: "join", link }));
        const board = i === maker
          ? await step("createBoard", () => mac.command<string>({ cmd: "createBoard", title: "Board" }))
          : await step("seeBoard", () => until("the board on the Mac", async () => (await mac.command<string[]>({ cmd: "boards" }))[0]));
        await step("openBoard", () => mac.command({ cmd: "open", board }));
        continue;
      }
      if (kind === "ios-safari") {
        const page = this.agent.page;
        const ios = await step("launch", async () => {
          const udid = await bootedIphoneAsync();
          if (!udid) throw new Error("no booted iPhone: run node scripts/ios.ts");
          // each URL anew: a tab the simulator opens the URL it shows again sees no touch again either
          let opened = 0;
          page.open = async (url) => {
            const u = new URL(url);
            u.searchParams.set("opened", String(++opened));
            await simctlAsync(["openurl", udid, u.href], { timeout: 90_000 });
          };
          // a URL opened while Safari starts goes nowhere, so it is opened again until a page asks
          await freshSafari(udid);
          await openUntilAsked(() => page.open(`http://localhost:${WEB}/scenarios-clear`), () => page.connected(10_000), 4);
          this.filmIphone(udid, page);
          return new IosDevice("ios-safari", page, await SimHid.start(udid), { scene: readScene, editor: readEditor, weights: readWeights, sight: readSight });
        });
        this.devices.push(ios);
        // what it needs of a Playwright page it has
        const like = page as unknown as Page;
        await step("join", async () => {
          await iosJoin(page, link.slice(link.indexOf("#join=")), `d${i}`);
          await ios.calibrate();
        });
        if (i === maker) await step("createBoard", () => createBoard(like));
        await step("openBoard", () => openBoard(like));
        if (PLANT) await step("plant", () => page.evaluate((p: string) => void (globalThis.__breezyPlant = p), PLANT));
        continue;
      }
      if (kind === "ios-home") {
        const page = this.agent.page;
        const ios = await step("launch", async () => {
          const udid = await bootedIphoneAsync();
          if (!udid) throw new Error("no booted iPhone: run node scripts/ios.ts");
          const hid = await SimHid.start(udid);
          /** The app from its icon, once: a page it loaded again would see no touch again, as in a Safari tab. */
          const launch = async () => {
            await hid.button("HOME");
            await sleep(1500);
            // Home shows the first page; the icon is on a later one
            let icon = await homeIcon(udid);
            for (let page = 1; !icon && page < 6; page++) {
              await hid.touches([[0, "down", 360, 450], [16, "move", 280, 450], [16, "move", 160, 450], [16, "move", 60, 450], [16, "up", 40, 450]]);
              await sleep(1000);
              icon = await homeIcon(udid);
            }
            if (!icon) throw new Error(`no "${HOME_ICON}" on the iPhone's Home Screen: run node scripts/ios.ts --home`);
            await hid.touches([[0, "down", icon.x, icon.y], [50, "up", icon.x, icon.y]]);
          };
          try {
            await simctlAsync(["terminate", udid, "com.apple.webapp"], { timeout: 30_000 });
          } catch {}
          clearHomeApp(udid);
          await launchUntilAsked(launch, () => this.agent.current, async () => {
            try {
              await simctlAsync(["terminate", udid, "com.apple.webapp"], { timeout: 30_000 });
            } catch {}
          }, 3);
          // a connection that touched SpringBoard reaches no page after it
          hid.stop();
          this.filmIphone(udid, page);
          return new IosDevice("ios-home", page, await SimHid.start(udid), { scene: readScene, editor: readEditor, weights: readWeights, sight: readSight });
        });
        this.devices.push(ios);
        const like = page as unknown as Page;
        await step("join", async () => {
          await ios.calibrate();
          await homeJoin(ios, link, `d${i}`);
        });
        if (i === maker) await step("createBoard", () => createBoard(like));
        await step("openBoard", () => openBoard(like));
        if (PLANT) await step("plant", () => page.evaluate((p: string) => void (globalThis.__breezyPlant = p), PLANT));
        continue;
      }
      const [page, touchscreen] = await step("launch", async () => kind === "android" ? this.android() : kind === "firefox-android" ? this.firefoxAndroid(`d${i} ${kind}`) : [await this.browser(kind)]);
      const d = new BrowserDevice(kind, page, touchscreen, this.t0);
      this.devices.push(d);
      if (fresh && i === 0) continue;
      await step("join", () => joinSpace(page, link.slice(link.indexOf("#join=")), `d${i}`));
      if (i === maker) await step("createBoard", () => createBoard(page));
      await step("openBoard", () => openBoard(page));
      // a launch is a page of its own
      if (PLANT) await step("plant", async () => {
        const plant = (p: string) => void (globalThis.__breezyPlant = p);
        await page.addInitScript(plant, PLANT);
        await page.evaluate(plant, PLANT);
      });
    }
  }

  /** The devices as a case acts on them: each call it makes a step, with what its device shows after it. */
  stage() {
    return {
      // the check inside the step, so that a card out of sight fails the step that left it there
      devices: this.devices.map((d, i) => this.steps.wrap(watchSight(d), `d${i} ${d.kind}`, () => d.state())),
      settle: () => this.steps.run("world", "settle", [], () => this.settle()),
      invite: this.invite,
      // as a host that stops answering: its connections open and hang, until it goes on
      outage: (down: boolean) => this.steps.run("world", "outage", [down], async () => {
        for (const c of this.servers) process.kill(-c.pid!, down ? "SIGSTOP" : "SIGCONT");
      }),
    };
  }

  private async browser(kind: Exclude<BrowserKind, "android" | "firefox-android">) {
    const browser = await { chromium, webkit, firefox }[kind].launch();
    this.browsers.push(browser);
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, hasTouch: true, reducedMotion: "reduce",
      ...this.filmDir ? { recordVideo: { dir: this.filmDir, size: { width: 600, height: 400 } } } : {} });
    await context.addInitScript(logPage);
    return context.newPage();
  }

  /** Chrome on the phone or emulator adb sees, at its own size, reaching this Mac's servers at its own localhost. */
  private async android() {
    const devices = await _android.devices();
    // an emulator by TCP, its touchscreen through its console
    const device = devices.find((d) => d.serial() === EMULATOR_TCP) ?? devices[0];
    const emulator = devices.find((d) => d.serial().startsWith("emulator-"))?.serial();
    for (const d of devices) if (d !== device) await d.close();
    if (!device) throw new Error("no Android device: run node scripts/android.ts");
    // closed even when what follows fails, else its connection keeps the run from ending
    const opened: [AndroidDevice, BrowserContext?] = [device];
    this.androids.push(opened);
    for (const port of [WEB, SERVER, RELAY]) execFileSync("adb", ["-s", device.serial(), "reverse", `tcp:${port}`, `tcp:${port}`], { timeout: 30_000 });
    const context = opened[1] = await launchAndroidChrome(device);
    // the only tab, so the one on screen: a first launch also restores the tab Chrome's first run left
    await context.addInitScript(logPage);
    const page = await context.newPage();
    for (const p of context.pages()) if (p !== page) await p.close();
    await page.bringToFront();
    // Chrome keeps its profile from run to run
    const cdp = await context.newCDPSession(page);
    await cdp.send("Storage.clearDataForOrigin", { origin: `http://localhost:${WEB}`, storageTypes: "all" });
    // SCENARIO_SLOWDOWN=4 runs Chrome as slowly as on CI's emulator, whose timing is what fails there
    if (process.env.SCENARIO_SLOWDOWN) await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.SCENARIO_SLOWDOWN) });
    else await cdp.detach();
    // an emulator's touchscreen; a phone's touches go through DevTools
    const console = emulator ? await EmulatorConsole.open(emulator) : undefined;
    if (console) this.consoles.push(console);
    const touchscreen = console ? await Touchscreen.of(device.serial(), console, page) : undefined;
    return [page, touchscreen] as const;
  }

  /**
   * Firefox on the emulator, through fenix.ts: in the one profile it keeps, the site's data of the runs before cleared;
   * its touchscreen through the emulator's console.
   */
  /** Firefox for Android, each part of its launch a step of `who`'s: the emulator's kernel panicked during one. */
  private async firefoxAndroid(who: string) {
    const step = <T>(action: string, f: () => Promise<T>) => this.steps.run(who, action, [], f);
    const serial = execFileSync("adb", ["devices"], { encoding: "utf8", timeout: 30_000 }).match(/^(emulator-\d+)\tdevice$/m)?.[1];
    if (!serial) throw new Error("no Android emulator: run node scripts/android.ts");
    for (const port of [WEB, SERVER, RELAY]) execFileSync("adb", ["-s", EMULATOR_TCP, "reverse", `tcp:${port}`, `tcp:${port}`], { timeout: 30_000 });
    // the Firefox the world before kept, if it still answers
    let held = fenix;
    fenix = null;
    const answers = (p?: Page) => p ? Promise.race([p.evaluate(() => true).catch(() => false), sleep(5000).then(() => false)]) : false;
    if (held && !held.closed) await step("front", async () => {
      try {
        // to the front as a tap on its icon brings it, over Chrome, which a case in it may have left there
        execFileSync("adb", ["-s", EMULATOR_TCP, "shell", "am", "start", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER",
          "-f", "0x10200000", "-n", `${FENIX}/.App`], { timeout: 30_000, stdio: "ignore" });
        // none resumed for a moment as it comes
        const top = () => execFileSync("adb", ["-s", EMULATOR_TCP, "shell", "dumpsys activity activities | grep -m1 topResumedActivity; true"], { encoding: "utf8", timeout: 10_000 });
        await until("Firefox for Android in front", () => top().includes(`${FENIX}/`), 15_000);
      } catch {}
      // once in front: Android may have ended it behind Chrome, and bringing it back started another, which the kept
      // session does not reach
      if (held!.closed || !await answers(held!.context.pages()[0])) held!.closed = true;
    });
    if (held?.closed) {
      held.context.close().catch(() => {});
      rmSync(held.dir, { recursive: true, force: true });
      held = null;
    }
    if (!held) {
      const dir = mkdtempSync(join(tmpdir(), "breezy-scenario-fenix-"));
      const context = await step("start", () => firefox.launchPersistentContext(dir, { channel: "moz-firefox", executablePath: join(root, "scenarios", "fenix.ts"), viewport: null, timeout: 60_000 }));
      held = { context, dir, closed: false };
      const h = held;
      context.on("close", () => (h.closed = true));
      await context.addInitScript(logPage);
    }
    this.fenix = held;
    const context = held.context;
    // the tab Firefox opened with, which is the one on screen, without what the world before listened for
    const page = context.pages()[0] ?? await context.newPage();
    page.removeAllListeners();
    await context.setOffline(false);
    await step("clear", () => clearSite(page, "Firefox"));
    const console = await EmulatorConsole.open(serial);
    this.consoles.push(console);
    return [page, await Touchscreen.of(EMULATOR_TCP, console, page)] as const;
  }

  /** The iPhone simulator `udid`'s screen filmed by simctl, for `page`'s device, ended by an interrupt that closes it. */
  private filmIphone(udid: string, page: object) {
    if (!this.filmDir) return;
    const file = join(this.filmDir, `${this.films.size}.mp4`);
    const c = spawn("xcrun", ["simctl", "io", udid, "recordVideo", "--codec=h264", "--force", file], { stdio: "ignore" });
    c.on("error", () => {});
    const ended = new Promise<void>((resolve) => c.on("exit", () => resolve()));
    this.films.set(page, { file, end: async () => {
      c.kill("SIGINT");
      await Promise.race([ended, sleep(10_000)]);
    } });
  }

  private async serve() {
    installed();
    await free([WEB, SERVER, RELAY]);
    const site = join(root, "build", "web-scenarios");
    buildSite(site);
    this.web = serveStatic(site, WEB, this.agent);
    const relayState = mkdtempSync(join(tmpdir(), "breezy-scenario-relay-"));
    this.dirs.push(relayState);
    /** `cmd` in a process group of its own, what it says kept as `name`'s but php's log of each request it answered. */
    const group = (name: string, cmd: string, args: string[], cwd?: string) => {
      const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
      this.children.push(child);
      let rest = "";
      const read = (data: Buffer) => {
        const lines = (rest + data.toString()).split("\n");
        rest = lines.pop()!;
        for (const l of lines.map((l) => l.replace(/\x1b\[[\d;]*m/g, "").trim())) {
          if (l && !/:\d+ (Accepted|Closing)$|\[[23]\d\d\]: \w+ \//.test(l)) this.host.push([Date.now(), name, l.slice(0, 300)]);
        }
      };
      child.stdout!.on("data", read);
      child.stderr!.on("data", read);
      child.on("exit", (code, signal) => this.host.push([Date.now(), name, `exited with ${code ?? signal}`]));
    };
    group("relay", "npx", ["--prefix", join(root, "relay"), "wrangler", "dev", "--port", String(RELAY), "--persist-to", relayState], join(root, "relay"));
    group("server", join(root, "server/dev.sh"), []);
    this.servers.push(...this.children.slice(-2));
    const said = (name: string) => this.host.filter(([, n]) => n === name).slice(-20).map(([, , l]) => `  ${l}`).join("\n");
    await until("the relay", () => fetch(`http://127.0.0.1:${RELAY}/`).then(() => true, () => false), 60_000)
      .catch((e: Error) => Promise.reject(new Error(`${e.message}; it said:\n${said("relay")}`)));
    await until("the server", () => fetch(`http://127.0.0.1:${SERVER}/sync.php`).then(() => true, () => false))
      .catch((e: Error) => Promise.reject(new Error(`${e.message}; it said:\n${said("server")}`)));
  }

  /**
   * Until every device shows the same board with nothing waiting to be pushed but a gesture's, and nothing has changed for
   * 500 ms. What a device holds floats where only it draws it, and a card's size is its own font's.
   */
  async settle(ms = 15_000) {
    let last = "", since = Date.now(), boards: string[] = [], waiting: number[] = [];
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
      const scenes = await Promise.all(this.devices.map((d) => d.scene()));
      const held = new Set(scenes.flatMap((s) => [...s.cards, ...s.lanes].filter((i) => i.held).map((i) => i.id)));
      const at = (i: SceneItem) => held.has(i.id) ? {} : { x: Math.round(i.x), y: Math.round(i.y) };
      const byId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : 1;
      boards = scenes.map((s) => JSON.stringify([
        s.cards.map((c) => ({ id: c.id, ...at(c), color: c.color, text: c.text })).sort(byId),
        s.lanes.map((l) => ({ id: l.id, ...at(l), ...held.has(l.id) ? {} : { w: Math.round(l.w), h: Math.round(l.h) }, title: l.title })).sort(byId),
      ]));
      waiting = await Promise.all(this.devices.map((d) => d.unpushed()));
      const now = JSON.stringify([scenes, waiting]);
      // a gesture's changes wait for its end
      const pushed = waiting.every((n, i) => n === 0 || [...scenes[i]!.cards, ...scenes[i]!.lanes].some((x) => x.held));
      if (now !== last) [last, since] = [now, Date.now()];
      else if (Date.now() - since >= 500 && boards.every((b) => b === boards[0]) && pushed) return;
    }
    throw new Error(`the devices did not settle: ${this.devices.map((d, i) => `${d.kind} shows ${boards[i]}, ${waiting[i]} waiting`).join("; ")}`);
  }

  /**
   * Its record in build/scenarios/<when> <test>/, passing or failing: case.json, and timeline.txt, which ends in what each
   * device says of its sync and shows of the board, to tell whether a change stopped on the device that made it, at the
   * server, or on the one meant to show it. On a failing phone, the emulator as the case failed, before anything stops.
   * Each part bounded, as a page or an emulator that stopped answering once cost a failure all of its record.
   */
  async record(test: string, c: { name: string; pair: RealKind[]; run: number }, error: Error | null, timedOut: boolean) {
    const ended = Date.now();
    const verdict = !error ? "passed" : timedOut ? "timed out" : "failed";
    const dir = join(RECORDS, `${new Date(this.started).toISOString().replace(/[:.]/g, "-")} ${c.pair.join("→")} ${c.name.replace(/[^\w -]+/g, "").slice(0, 100)}`);
    mkdirSync(dir, { recursive: true });
    const answer = <T>(p: Promise<T>) => Promise.race([p.catch((e: Error) => `none: ${e.message.split("\n")[0]}`), sleep(5000).then(() => "none in 5 s")]);
    const failing = error ? this.steps.failed() : undefined;
    await this.steps.read();
    // and each simctl call since this world started: how long it took, and how it failed; what sim-hid said as it started;
    // and each function the agent sent the iPhone's page again
    const lines: Line[] = [...this.host, ...this.steps.lines(), ...simctlLog.filter(([at]) => at >= this.started), ...hidLog.filter(([at]) => at >= this.started), ...this.agent.log.filter(([at]) => at >= this.started)];
    let phoneLog = false;
    const parts = await Promise.all(this.devices.map(async (d, i) => {
      const who = `d${i} ${d.kind}`, summary: string[] = [];
      // how far the page's clock is ahead of this one's, which its recording's times are on
      let ahead = 0;
      if (d instanceof BrowserDevice) {
        lines.push(...d.log.map(([ms, what]): Line => [this.started + ms, who, what]));
        const events = await answer(d.events(who));
        // the emulator's log for a passing case too, for when its keyboard came and went, on its own clock: the page's
        const skew = typeof events === "string" ? 0 : events.skew;
        ahead = skew;
        const [failure, logcat] = await Promise.all([error ? d.failure() : undefined, d.phone ? answer(d.logcat(this.started + skew)!) : undefined]);
        if (typeof events === "string") summary.push(`${who}: no page events: ${events}`);
        else {
          lines.push(...events.lines);
          summary.push(`${who}: ${events.summary}`);
        }
        for (const [name, data] of failure ?? []) writeFileSync(join(dir, `${who} ${name}`), data);
        if (logcat !== undefined) {
          phoneLog = true;
          lines.push(...logcatLines(logcat, `${who} logcat`).map(([at, source, what]): Line => [at - skew, source, what]));
          if (error) writeFileSync(join(dir, `${who} logcat.txt`), logcat);
        }
      }
      if (d instanceof IosDevice) {
        const sync = await answer(d.syncLog());
        if (typeof sync === "string") summary.push(`${who}: no sync log: ${sync}`);
        else lines.push(...sync.map(([at, what]): Line => [at, `${who} page`, what]));
      }
      if (d instanceof IosDevice && error) {
        const shot = await answer(d.page.screenshot().then((png) => writeFileSync(join(dir, `${who} screen.png`), png)));
        if (typeof shot === "string") summary.push(`${who}: no screenshot: ${shot}`);
      }
      const flight = await answer(d.flight());
      if (flight && typeof flight !== "string") {
        writeFileSync(join(dir, `${who} flight.json`), `${JSON.stringify(flight)}\n`);
        lines.push(...flightLines(flight, who).map(([at, source, what]): Line => [at - ahead, source, what]));
      } else summary.push(`${who}: no flight recording${flight ? `: ${flight}` : ""}`);
      const [status, s] = await Promise.all([answer(d.syncStatus()), answer(d.scene())]);
      const ends = [`${who} says ${JSON.stringify(status)}`,
        `${who} shows ${typeof s === "string" ? s : JSON.stringify({ cards: s.cards.map(({ id, x, y }) => ({ id, x, y })), lanes: s.lanes.map(({ id, x, y }) => ({ id, x, y })) })}`];
      const version = d instanceof BrowserDevice ? d.page.context().browser()?.version() ?? (d.kind === "firefox-android" ? FENIX_VERSION : undefined)
        : d instanceof IosDevice ? await answer(d.page.evaluate(() => navigator.userAgent.match(/OS ([\d_]+)/)?.[1]?.replace(/_/g, ".") ?? navigator.userAgent)).then((v) => `iOS ${v}`)
        : undefined;
      return { summary, ends, device: { who, kind: d.kind, version } };
    }));
    // the emulator's log as scripts/android-trace.sh read it while it came, where no phone's was read: a launch that
    // failed, or a reboot that lost the emulator's own
    const stream = join(root, "build", "android-logcat-stream.txt");
    if (error && !phoneLog && c.pair.some((k) => k === "android" || k === "firefox-android") && existsSync(stream)) {
      lines.push(...logcatLines(readFileSync(stream, "utf8"), "emulator logcat").filter(([t]) => t >= this.started && t <= ended));
    }
    // a failing case's films, or with SCENARIO_VIDEO=all every case's, moved beside its record once each is whole
    if (VIDEO === "all" || (VIDEO && error)) {
      for (const [i, d] of this.devices.entries()) {
        const page = (d as { page?: object }).page;
        const video = d instanceof BrowserDevice ? d.page.video() : null;
        const film = page && this.films.get(page);
        const from = film?.file ?? (video ? await answer(video.path()) : null);
        if (typeof from === "string" && from.startsWith("/")) this.kept.push([from, join(dir, `d${i} ${d.kind} video${extname(from)}`)]);
      }
    }
    // what the iPhone was doing as a case on it failed, read from the simulator itself: a world that never made its
    // device, as when simctl timed out opening Safari's first page, kept nothing of it otherwise; and as a simctl call
    // failed in a case that went on, as the launch opens that page again, so the night's timeout is read all the same
    const simctlFailed = simctlFailures(this.started);
    if ((error || simctlFailed.length) && c.pair.some((k) => k.startsWith("ios-"))) {
      let udid: string | null = null;
      try {
        udid = bootedIphone();
      } catch {}
      if (udid) lines.push(...iosState(udid, dir));
      else parts[0]?.summary.push("no booted iPhone to read the state of");
    }
    const environ = await environment();
    const at = (s: Step) => `${s.who} ${s.action}(${s.args})${s.error ? `: ${s.error}` : s.ms === undefined ? ", never ended" : ""}`;
    writeFileSync(join(dir, "timeline.txt"), [
      error ? `${verdict}: ${error.stack ?? error}` : verdict,
      `${test}, run ${c.run}, ${new Date(this.started).toISOString()} to ${new Date(ended).toISOString()}`,
      ...failing ? [`at step ${at(failing)}`] : [],
      ...parts.flatMap((p) => p.summary),
      "",
      timeline(lines, this.started),
      "",
      ...parts.flatMap((p) => p.ends),
      "",
    ].join("\n"));
    writeFileSync(join(dir, "case.json"), `${JSON.stringify({
      test, case: c.name, pair: c.pair, run: c.run, verdict, error: error?.message, stack: error?.stack,
      started: new Date(this.started).toISOString(), ms: ended - this.started,
      step: failing && { who: failing.who, action: failing.action, args: failing.args, error: failing.error ?? "never ended" },
      steps: this.steps.list.map((s) => ({ ...s, at: s.at - this.started })),
      devices: parts.map((p) => p.device),
      ...simctlFailed.length ? { simctlFailed } : {},
      environment: environ,
    }, null, 2)}\n`);
  }

  /** Every world not yet stopped, killed, as the process ends. */
  static killAll() {
    for (const w of RealWorld.live) w.kill();
  }

  /** Every world killed as the process ends: the servers run in process groups of their own, which outlive a run ended
   * by --test-force-exit or ⌃C, and held the ports from the next run's every case. Once a world starts, so that what
   * only imports this, as fenix.ts does, keeps its own handlers. */
  private static hook() {
    if (RealWorld.hooked) return;
    RealWorld.hooked = true;
    process.once("exit", () => RealWorld.killAll());
    for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
      process.once(signal, () => {
        RealWorld.killAll();
        process.exit(code);
      });
    }
  }

  private static hooked = false;

  /** Once it was told to stop, what it started since, `made` too, ended, and the start with it. */
  private late(made?: unknown) {
    if (!this.ended) return;
    if (made instanceof MacDevice) made.kill();
    this.kill();
    throw new Error("the world stopped as it started, as its case ran out of time");
  }

  /** What of it holds a port or runs, ended at once, without waiting: a world whose case never ended. Its own stop then
   * does nothing, as it would close the browsers on Android under the world after it. */
  private kill() {
    RealWorld.live.delete(this);
    this.stopSampling();
    for (const c of this.children) try { process.kill(-c.pid!, "SIGKILL"); } catch {}
    this.web?.close();
    this.web?.closeAllConnections();
    for (const c of this.consoles) c.close();
    for (const d of this.devices) if (d instanceof MacDevice) d.kill();
    for (const b of this.browsers) b.close().catch(() => {});
  }

  /**
   * Everything it started, each part even when another part fails to stop, as when the phone's adb connection broke,
   * and within 10 s: Firefox's context on a wedged emulator once never closed, and held the web server's port from every
   * case after it.
   */
  /** Everything it started, and Firefox for Android too unless `keep`. */
  async stop(keep = false) {
    this.ended = true;
    // a world another one killed: closing its browsers on Android would close the next one's
    if (!RealWorld.live.has(this)) return;
    this.stopSampling();
    const bounded = async (what: string, p: Promise<unknown>) => {
      if (!await Promise.race([p.then(() => true, () => true), sleep(10_000).then(() => false)])) {
        globalThis.console.log(`stopping the world: ${what} did not end in 10 s`);
      }
    };
    // a context's film is written as it closes, which closing its browser does not wait for
    if (this.filmDir) for (const b of this.browsers) for (const c of b.contexts()) await bounded("a filmed context's close", c.close());
    for (const b of this.browsers) await bounded(`${b.browserType().name()}'s close`, b.close());
    if (this.fenix && keep && !this.fenix.closed) {
      // off the app, whose connections and timers would run on into the next world
      await bounded("Firefox for Android's blank page", this.fenix.context.pages()[0]?.goto("about:blank") ?? Promise.resolve());
      fenix = this.fenix;
    } else if (this.fenix) {
      const c = this.fenix.context;
      // Firefox on Android keeps its tabs from run to run, and closes one only as its page closes
      for (const p of c.pages()) await bounded("a Firefox for Android page's close", p.close());
      await bounded("Firefox for Android's close", c.close());
      rmSync(this.fenix.dir, { recursive: true, force: true });
    }
    for (const [d, c] of this.androids) {
      // closing the context leaves Chrome's tabs open on a phone, and it restores every one when it starts again
      for (const p of c?.pages() ?? []) await bounded("a Chrome for Android page's close", p.close());
      if (c) await bounded("Chrome for Android's close", c.close());
      // which once waited 90 s, on a connection adbd had stopped serving, after the case had passed
      await bounded("the Android device's connection", d.close());
    }
    for (const c of this.consoles) c.close();
    // the iPhone's tab let go of the boards, which a world after it would otherwise wait on
    for (const d of this.devices) if (d instanceof IosDevice) await bounded("Safari on iOS's blank page", d.page.evaluate(() => void setTimeout(() => location.replace("about:blank"), 50), undefined));
    for (const d of this.devices) if (d instanceof IosDevice) d.stop();
    this.agent.stop();
    for (const d of this.devices) if (d instanceof MacDevice) await bounded("the Mac app's stop", d.stop());
    for (const f of this.films.values()) await bounded("a film's end", f.end());
    // whole once its browser closed, or its film ended
    for (const [from, to] of this.kept) try { copyFileSync(from, to); } catch {}
    if (this.filmDir) rmSync(this.filmDir, { recursive: true, force: true });
    for (const c of this.children) try { process.kill(-c.pid!, "SIGKILL"); } catch {}
    for (const d of this.dirs) rmSync(d, { recursive: true, force: true });
    this.web?.close();
    this.web?.closeAllConnections();
    // only now, so that a process ended meanwhile kills its servers
    RealWorld.live.delete(this);
  }
}

/** That npm installed what package.json names: a run on a stale install, as of wrangler, differs from CI's unseen. */
function installed() {
  for (const [dir, pkg] of [[".", "playwright-core"], ["relay", "wrangler"]] as const) {
    const want = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")).devDependencies[pkg];
    const have = JSON.parse(readFileSync(join(root, dir, "node_modules", pkg, "package.json"), "utf8")).version;
    if (have !== want) throw new Error(`${dir}/node_modules has ${pkg} ${have} where package.json names ${want}: npm ci${dir === "." ? "" : ` --prefix ${dir}`}`);
  }
}

/** Until nothing listens on `ports` on this machine, for at most `ms`, else what does. */
export async function free(ports: number[], ms = 10_000) {
  const end = Date.now() + ms;
  for (const port of ports) {
    // the relay's workerd listens on localhost, which may be IPv6's alone
    // a server on `::` or 0.0.0.0 leaves both loopbacks free to bind, but not 0.0.0.0
    const open = (host: string) => new Promise<boolean>((resolve) => {
      const probe = createServer().once("error", (e: NodeJS.ErrnoException) => resolve(e.code !== "EADDRINUSE")).listen(port, host, () => probe.close(() => resolve(true)));
    });
    while (!await open("127.0.0.1") || !await open("::1") || !await open("0.0.0.0")) {
      if (Date.now() > end) {
        // a connection whose own port it is takes it as surely as a server
        const who = [["lsof", "-nP", `-iTCP:${port}`], ["ss", "-tanp", `sport = :${port}`]].map(([cmd, ...args]) => {
          try {
            return execFileSync(cmd!, args, { encoding: "utf8", timeout: 5000 });
          } catch {
            return "";
          }
        }).find((out) => out.trim().split("\n").length > 1);
        throw new Error(`port ${port} is taken${who ? `: ${who}` : ""}`);
      }
      await sleep(250);
    }
  }
}

/** The site's data of the runs before cleared, in a browser that keeps one profile from run to run. */
async function clearSite(page: Page, browser: string) {
  // a page the server does not have, once the service worker that would serve the app there is gone
  const blank = `http://localhost:${WEB}/scenarios-clear`;
  await page.goto(blank);
  await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((rs) => Promise.all(rs.map((r) => r.unregister()))));
  await page.goto(blank);
  const left = await page.evaluate(async () => {
    for (const name of await caches.keys()) await caches.delete(name);
    for (const { name } of await indexedDB.databases()) {
      await new Promise((resolve, reject) => Object.assign(indexedDB.deleteDatabase(name!), { onsuccess: resolve, onerror: reject, onblocked: reject }));
    }
    localStorage.clear();
    return [...await navigator.serviceWorker.getRegistrations(), ...await caches.keys(), ...await indexedDB.databases()].length;
  });
  if (left) throw new Error(`${browser} kept ${left} of the site's service workers, caches and databases`);
}

// as direct-e2e.ts does: the list may be laid out out of sight, which a person's click could not reach either
const press = (page: Page, selector: string) => until(selector, () => page.evaluate((sel) => {
  const e = document.querySelector<HTMLElement>(sel);
  e?.click();
  return !!e;
}, selector));

/** A board named Board in the space, made from the board list. */
async function createBoard(page: Page) {
  await press(page, "section.boards-group:has(header .edit) button.new");
  await until("the board name prompt", () => page.evaluate(() => !document.querySelector<HTMLElement>("#sheet")!.hidden));
  await page.fill("#sheet input", "Board");
  await press(page, '#sheet [data-sheet="ok"]');
}

/** Opens the space's board from the board list, once it is drawn: opening draws it on the next frame. */
async function openBoard(page: Page) {
  await press(page, '.boards-group[data-group^="space:"] li[data-board] .open');
  await page.waitForSelector('body[data-screen="board"]');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** Joins the space of invite `hash` as `name`, as a person does from the link. */
/**
 * As joinSpace, for Safari on the iOS Simulator, in as few loads as can be: a page loaded again there, by a script or by
 * the simulator opening the URL it showed, never sees a touch again. The site is cleared and the device named from blank
 * pages of its own, and the join link is the one load after them.
 */
async function iosJoin(page: AgentPage, hash: string, name: string) {
  // the service worker that served this blank page stores its snapshot again as the page loads: gone first, then the
  // rest cleared on a page it never served, at another path, as the same one opened again sees no touch
  await page.evaluate(async () => {
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  });
  await page.goto(`http://localhost:${WEB}/scenarios-cleared`);
  await iosClear(page, name, true);
  await page.goto(`http://localhost:${WEB}/${hash}`);
  await confirmJoin(page);
}

/** As joinSpace, for the app on the iPhone's Home Screen, as a person there does: ⋯, Join Space, and each sheet answered
 * as it comes: the name, then the link pasted. */
async function homeJoin(ios: IosDevice, link: string, name: string) {
  await ios.tapOn('[data-act="more"]');
  await sleep(500);
  await ios.tapOn('[data-act="join"]');
  await until("the link to be pasted", () => ios.page.evaluate(([link, name]: readonly [string, string]) => {
    const sheet = document.querySelector("#sheet:not([hidden])"), title = sheet?.querySelector(".sheet-title")?.textContent ?? "";
    const answer = (value?: string) => {
      const input = sheet!.querySelector("input")!;
      if (value !== undefined) {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      sheet!.querySelector<HTMLElement>('[data-sheet="ok"]')!.click();
    };
    if (title === "Your Name") answer(name);
    // a link pasted there is joined without asking again
    else if (title === "Join Space") return answer(link), true;
    return false;
  }, [link, name] as const), 30_000);
}

/** Says Join to the sheet that asks whether to join. */
async function confirmJoin(page: AgentPage) {
  await until("the join prompt", () => page.evaluate(() => {
    const sheet = document.querySelector("#sheet:not([hidden])");
    if (!sheet?.querySelector(".sheet-title")?.textContent?.startsWith("Join")) return false;
    sheet.querySelector<HTMLElement>('[data-sheet="ok"]')!.click();
    return true;
  }), 30_000);
}

/** The site's caches, databases and storage cleared from an iPhone's page, the device named `name`; with `strict`, none
 * of its service workers or caches may be left. */
async function iosClear(page: AgentPage, name: string, strict: boolean) {
  const left = await page.evaluate(async ([device, name, idb]: readonly [string, string, string]) => {
    for (const key of await caches.keys()) await caches.delete(key);
    for (const { name } of await indexedDB.databases()) {
      await new Promise((resolve, reject) => Object.assign(indexedDB.deleteDatabase(name!), { onsuccess: resolve, onerror: reject, onblocked: reject }));
    }
    localStorage.clear();
    const m = await import(idb) as typeof import("../web/sync/idb.ts");
    await m.saveState("me", { device, name });
    return (await navigator.serviceWorker.getRegistrations()).length + (await caches.keys()).length;
  }, [randomBytes(16).toString("base64url"), name, "/sync/idb.js"] as const);
  if (strict && left) throw new Error(`Safari on iOS kept ${left} of the site's service workers and caches`);
}

async function joinSpace(page: Page, hash: string, name: string) {
  await page.goto(`http://localhost:${WEB}/`);
  await page.waitForSelector(".boards-groups > *");
  // the page's own module, which keeps who this device is
  await page.evaluate(([device, name, idb]) => import(idb!).then((m: typeof import("../web/sync/idb.ts")) => m.saveState("me", { device, name })),
    [randomBytes(16).toString("base64url"), name, "/sync/idb.js"]);
  await page.goto("about:blank");
  await page.goto(`http://localhost:${WEB}/${hash}`);
  await until("the join prompt", () => page.evaluate(() => {
    const sheet = document.querySelector("#sheet:not([hidden])");
    if (!sheet?.querySelector(".sheet-title")?.textContent?.startsWith("Join")) return false;
    sheet.querySelector<HTMLElement>('[data-sheet="ok"]')!.click();
    return true;
  })).catch(async (e: Error) => {
    // where the page was instead, as Safari on iOS once showed no prompt
    // and whether the app could have started: it waits for the boards' lock and for IndexedDB before it reads the link
    const was = await page.evaluate(async () => {
      const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<string>((r) => setTimeout(() => r("no answer in 2 s"), 2000))]);
      const locks = await within(navigator.locks?.query().then((q) => ({ held: q.held?.map((l) => l.name), pending: q.pending?.map((l) => l.name) })) ?? Promise.resolve("none"));
      const opens = (name: string) => within(new Promise<string>((r) => Object.assign(indexedDB.open(name), { onsuccess: (e: Event) => { (e.target as IDBOpenDBRequest).result.close(); r("opens"); }, onerror: () => r("fails"), onblocked: () => r("blocked") })));
      // another database opening, where this one does not, tells the database stuck from the browser's storage (#419)
      const idb = await opens("breezy"), otherIdb = await opens("breezy-probe");
      return JSON.stringify({
        url: location.href.replace(/#join=.*/, "#join=…"), screen: document.body.dataset.screen, ready: document.readyState,
        sheet: document.querySelector("#sheet:not([hidden]) .sheet-title")?.textContent ?? null, locks, idb, otherIdb,
        // how this page came, whether the board list was drawn, and how long ago
        came: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type,
        groups: document.querySelectorAll(".boards-groups > *").length, age: Math.round(performance.now()),
      });
    }).catch((f: Error) => `unread: ${f.message}`);
    throw new Error(`${e.message}; the page: ${was}`);
  });
}
