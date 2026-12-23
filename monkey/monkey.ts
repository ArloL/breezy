// A trial, to be thrown away: two real Chromium pages on one board, a desktop with a mouse and a phone with touch and
// a faked keyboard, playing seeded random actions, and after each a few rules a person would agree with.
//
//   node monkey/monkey.ts --from 1 --count 10 --steps 60 --minutes 30     seeds, each on a board of its own
//   node monkey/monkey.ts --replay build/monkey/seed-3.json               its steps again, as recorded
//   node monkey/monkey.ts --shrink build/monkey/seed-3.json --rule overlap  the fewest of its steps that still break the rule
//
// Built on scenarios/browser.ts (RealWorld: the site, sync.php and the relay, join and open; BrowserDevice: scene, sight,
// editor), web/sight.ts (outOfSight, matchOutOfSight) and web/flight.ts (errors, "sight broken").
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium, type CDPSession, type Page } from "playwright-core";
import { BrowserDevice, RealWorld } from "../scenarios/browser.ts";
import { matchOutOfSight, outOfSight } from "../web/sight.ts";

const arg = (name: string, or?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? or : process.argv[i + 1];
};
const MINUTES = Number(arg("minutes", "30")), STEPS = Number(arg("steps", "60"));
const OUT = arg("out", "build/monkey")!;
const EXE = process.env.MONKEY_CHROMIUM ?? "/opt/pw-browsers/chromium";
const started = Date.now(), deadline = started + MINUTES * 60_000;
// nothing outlives its time
setTimeout(() => { console.log("DEADLINE: out of time, exiting"); process.exit(3); }, (MINUTES + 4) * 60_000).unref();
mkdirSync(OUT, { recursive: true });

type Op =
  | { o: "press"; x: number; y: number; n: 1 | 2 }
  | { o: "sel"; q: string }
  | { o: "type"; t: string }
  | { o: "key"; k: string }
  | { o: "drag"; x: number; y: number; x2: number; y2: number; hold: boolean; keep?: boolean }
  | { o: "release"; x: number; y: number }
  | { o: "wheel"; x: number; y: number; dx: number; dy: number; ctrl?: boolean }
  | { o: "pinch"; x: number; y: number; f: number }
  | { o: "offline"; on: boolean }
  | { o: "relaunch" }
  | { o: "wait"; ms: number };
type Check = "made" | "drop" | "find" | "same" | "undoredo" | null;
interface Step { i: number; d: number; name: string; ops: Op[]; check: Check; rebase?: boolean; note?: string; undoable?: boolean }
interface Violation { seed: number; step: number; d: number; rule: string; detail: string }

class Rng {
  private s: number;
  constructor(seed: number) { this.s = (seed * 2654435761) >>> 0 || 1; }
  next() {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number) { return Math.floor(this.next() * n); }
  chance(p: number) { return this.next() < p; }
  pick<T>(a: T[]): T { return a[this.int(a.length)]!; }
  weighted(w: Record<string, number>) {
    let r = this.next() * Object.values(w).reduce((a, b) => a + b, 0);
    for (const [k, v] of Object.entries(w)) if ((r -= v) < 0) return k;
    return Object.keys(w)[0]!;
  }
}

/** A phone's keyboard, faked: an editor with the focus takes `kb` px off the visual viewport a moment later. In the page. */
function fakeKeyboard(kb: number) {
  let up = false, timer: ReturnType<typeof setTimeout> | undefined;
  const vv = visualViewport!, get = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height")!.get!;
  Object.defineProperty(vv, "height", { get: () => get.call(vv) - (up ? kb : 0) });
  const editable = (e: Element | null) => !!e && ((e as HTMLElement).isContentEditable || e.tagName === "INPUT" || e.tagName === "TEXTAREA");
  const set = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const want = editable(document.activeElement);
      if (up === want) return;
      up = want;
      (globalThis as { monkeyKb?: boolean }).monkeyKb = up;
      vv.dispatchEvent(new Event("resize"));
    }, 250);
  };
  document.addEventListener("focusin", set);
  document.addEventListener("focusout", set);
}

/** What the rules read beside the scene. In the page. */
function probe() {
  const e = document.activeElement as HTMLElement | null, vv = visualViewport!;
  const shown = (b: HTMLElement) => !b.closest("[hidden]") && b.getClientRects().length > 0;
  const bar = (q: string) => {
    const b = document.querySelector<HTMLElement>(q);
    return b && shown(b) ? b.getBoundingClientRect() : null;
  };
  const above = bar("#find") ?? bar("#top"), below = [bar("#keys"), bar("#bottom")].filter((b) => b !== null);
  const top = Math.max(0, above?.bottom ?? 0), bottom = Math.min(vv.height, ...below.map((b) => b!.top));
  const controls = [...document.querySelectorAll<HTMLElement>("button")].filter(shown).map((b) => {
    const r = b.getBoundingClientRect();
    return { act: b.dataset.act ?? b.dataset.sheet ?? b.className, x: r.x, y: r.y, w: r.width, h: r.height, danger: b.dataset.act === "delete" || b.classList.contains("danger") || b.dataset.act === "leave-space" };
  }).filter((c) => c.w > 0 && c.h > 0);
  const flight = (globalThis as { breezyFlight?: { entries?: unknown[]; recording?: () => { entries: unknown[] } } }).breezyFlight;
  let entries: unknown[] = [];
  try { entries = (flight?.recording?.().entries ?? flight?.entries ?? []) as unknown[]; } catch {}
  const bad = (entries as [number, string, string, unknown?][]).filter((x) => x[1] === "error" || x[2] === "sight broken").map((x) => `${x[1]} ${x[2]} ${JSON.stringify(x[3] ?? null).slice(0, 160)}`);
  return {
    editing: !!e?.isContentEditable, input: e?.tagName === "INPUT", lane: !!e?.closest(".lanes"), back: !!e?.closest(".back"),
    selection: String(getSelection() ?? "").length,
    held: e?.isContentEditable ? (e.textContent ?? "") : e instanceof HTMLInputElement ? e.value : "",
    sheet: !document.querySelector<HTMLElement>("#sheet")!.hidden, find: !document.querySelector<HTMLElement>("#find")!.hidden,
    scroll: [scrollX, scrollY, document.scrollingElement?.scrollTop ?? 0, Math.round(vv.offsetTop)],
    visible: { x: 0, y: top, w: vv.width, h: bottom - top }, vh: vv.height,
    undoable: !(document.querySelector<HTMLButtonElement>('[data-act="undo"]')?.disabled ?? true),
    waiting: Number(document.body.dataset.waiting ?? 0), screen: document.body.dataset.screen ?? "",
    controls, bad,
  };
}
type Probe = ReturnType<typeof probe>;
type Scene = Awaited<ReturnType<BrowserDevice["scene"]>>;
interface Rect { x: number; y: number; w: number; h: number }

class Dev {
  readonly i: number;
  readonly phone: boolean;
  readonly b: BrowserDevice;
  readonly page: Page;
  cdp!: CDPSession;
  /** Where a kept drag's pointer is down. */
  down: { x: number; y: number } | null = null;
  offline = false;
  errors: string[] = [];
  constructor(i: number, b: BrowserDevice) {
    this.i = i;
    this.phone = i === 1;
    this.b = b;
    this.page = b.page;
    this.page.on("pageerror", (e) => this.errors.push(`pageerror ${e.message.slice(0, 200)}`));
  }
  get name() { return this.phone ? "phone" : "desk"; }
  async touch(type: "touchStart" | "touchMove" | "touchEnd", pts: { x: number; y: number }[]) {
    await this.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((p, id) => ({ x: Math.round(p.x), y: Math.round(p.y), id })) });
  }
  probe() { return this.page.evaluate(probe); }
}

const model = (s: Scene, turned: (string | null)[] = [s.turned]) => ({
  cards: s.cards.map((c) => turned.includes(c.id) ? { id: c.id, text: c.text, x: 0, y: 0, w: 0, h: 0, color: c.color } : { id: c.id, text: c.text, x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h), color: c.color }).sort((a, b) => (a.id < b.id ? -1 : 1)),
  lanes: s.lanes.map((l) => ({ id: l.id, text: l.title, x: Math.round(l.x), y: Math.round(l.y), w: Math.round(l.w), h: Math.round(l.h) })).sort((a, b) => (a.id < b.id ? -1 : 1)),
});
const diff = (a: ReturnType<typeof model>, b: ReturnType<typeof model>) => {
  const out: string[] = [];
  for (const kind of ["cards", "lanes"] as const) {
    const ids = new Set([...a[kind], ...b[kind]].map((x) => x.id));
    for (const id of ids) {
      const [p, q] = [a[kind].find((x) => x.id === id), b[kind].find((x) => x.id === id)];
      const say = (x: typeof p) => x ? `${JSON.stringify(x.text.slice(0, 14))} ${x.x},${x.y} ${x.w}×${x.h}` : "none";
      if (JSON.stringify(p) !== JSON.stringify(q)) out.push(`${kind.slice(0, -1)} ${say(p)} | ${say(q)}`);
    }
  }
  return out;
};
const counts = (s: Scene) => {
  const m = new Map<string, number>();
  for (const t of [...s.cards.map((c) => c.text), ...s.lanes.map((l) => l.title)]) for (const ch of t) if (/[a-z0-9]/.test(ch)) m.set(ch, (m.get(ch) ?? 0) + 1);
  return m;
};
const inter = (a: Rect, b: Rect) => ({ w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) });

class Run {
  readonly seed: number;
  readonly world = new RealWorld();
  devs: Dev[] = [];
  steps: Step[] = [];
  violations: Violation[] = [];
  private cur!: Step;
  /** Characters typed into fronts and titles since the last rebase, and what the board held then. */
  private typed = new Map<string, number>();
  private base = new Map<string, number>();
  private wantRebase = false;
  /** Every line the board held at the last rebase or that was typed since, to name what went missing. */
  private lines = new Set<string>();
  private lastControls: (Probe["controls"] | null)[] = [null, null];
  private seen = new Set<string>();
  private reported = [0, 0];
  log: string[] = [];

  constructor(seed: number) { this.seed = seed; }

  async start() {
    let n = 0;
    const w = this.world as unknown as { browser: () => Promise<Page>; browsers: unknown[] };
    w.browser = async () => {
      const browser = await chromium.launch({ executablePath: EXE });
      w.browsers.push(browser);
      const phone = n++ === 1;
      const context = await browser.newContext(phone
        ? { viewport: { width: 411, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: "reduce", userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36" }
        : { viewport: { width: 1200, height: 800 }, reducedMotion: "reduce" });
      if (phone) await context.addInitScript(fakeKeyboard, 336);
      return context.newPage();
    };
    await this.world.start(["chromium", "chromium"]);
    this.devs = this.world.devices.map((d, i) => new Dev(i, d as BrowserDevice));
    for (const d of this.devs) d.cdp = await d.page.context().newCDPSession(d.page);
  }

  begin(d: number, name: string): Step {
    this.cur = { i: this.steps.length, d, name, ops: [], check: null };
    this.steps.push(this.cur);
    return this.cur;
  }

  violate(d: number, rule: string, detail: string) {
    const key = `${rule} ${d}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const v = { seed: this.seed, step: this.cur.i, d, rule, detail };
    this.violations.push(v);
    const line = `VIOLATION seed ${this.seed} step ${v.step} ${this.devs[d]!.name} [${rule}] ${detail}  after: ${this.steps.slice(-4).map((s) => `${s.d ? "P" : "D"}:${s.name}`).join(" > ")}`;
    console.log(line);
    this.log.push(line);
    void this.devs[d]!.page.screenshot({ path: `${OUT}/seed-${this.seed}-step-${v.step}-${rule}-${this.devs[d]!.name}.png` }).catch(() => {});
  }

  /** One thing a hand does, recorded in the step. */
  async op(op: Op, record = true) {
    if (record) this.cur.ops.push(op);
    const d = this.devs[this.cur.d]!, page = d.page;
    switch (op.o) {
      case "press":
        if (d.phone) {
          for (let k = 0; k < op.n; k++) {
            await d.touch("touchStart", [op]);
            await sleep(40);
            await d.touch("touchEnd", []);
            if (k + 1 < op.n) await sleep(70);
          }
        } else if (op.n === 2) await page.mouse.dblclick(op.x, op.y);
        else await page.mouse.click(op.x, op.y);
        return;
      case "sel": {
        const p = await page.evaluate((q) => {
          const b = [...document.querySelectorAll<HTMLElement>(q)].find((e) => !e.closest("[hidden]") && e.getClientRects().length);
          const r = b?.getBoundingClientRect();
          return r && r.y + r.height / 2 < visualViewport!.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
        }, op.q);
        if (!p) return void (this.cur.note = `${this.cur.note ?? ""} no ${op.q}`);
        // whether Undo is offered, read as it is pressed, in a replay too
        if (op.q === '[data-act="undo"]' && this.cur.name === "undo") this.cur.undoable = (await d.probe()).undoable;
        return this.op({ o: "press", ...p, n: 1 }, false);
      }
      case "type": {
        const pr = await d.probe();
        if (!pr.editing && !pr.input) return void (this.cur.note = `${this.cur.note ?? ""} nothing to type in`);
        // what is typed over a selection, on a back or into Find is not held to be on the board after
        if (pr.editing && !pr.back && !pr.selection) {
          for (const ch of pr.lane ? op.t.split("\n")[0]! : op.t) if (/[a-z0-9]/.test(ch)) this.typed.set(ch, (this.typed.get(ch) ?? 0) + 1);
          for (const l of (pr.lane ? op.t.split("\n").slice(0, 1) : op.t.split("\n"))) if (l) this.lines.add(l);
        }
        else if (pr.editing) this.wantRebase = true;
        // Return ends a lane's name: what a person typed after it would go to the board as shortcuts
        await page.keyboard.type(pr.lane ? op.t.split("\n")[0]! : op.t, { delay: 12 });
        if (process.env.MONKEY_TEXTS) console.log(`TYPE ${this.cur.i} ${d.name} ${JSON.stringify(op.t)} into ${JSON.stringify(pr.held)} selection ${pr.selection} -> ${JSON.stringify((await d.probe()).held)}`);
        if (pr.editing) {
          const now = await d.probe();
          const word = op.t.replace(/\n/g, "");
          if (now.editing && !now.held.replace(/\n/g, "").includes(word)) this.violate(d.i, "typed-lost", `typed ${JSON.stringify(op.t)}, the editor holds ${JSON.stringify(now.held.slice(-40))}`);
        }
        return;
      }
      case "key":
        if (/\+z$/.test(op.k) && !op.k.includes("Shift") && this.cur.name === "undo") this.cur.undoable = (await d.probe()).undoable;
        return page.keyboard.press(op.k);
      case "drag": {
        const pts = Array.from({ length: 8 }, (_, k) => ({ x: op.x + ((op.x2 - op.x) * (k + 1)) / 8, y: op.y + ((op.y2 - op.y) * (k + 1)) / 8 }));
        if (d.phone) {
          await d.touch("touchStart", [op]);
          if (op.hold) await sleep(550);
          for (const p of pts) { await sleep(16); await d.touch("touchMove", [p]); }
          if (op.keep) return void (d.down = pts.at(-1)!);
          await sleep(op.hold ? 120 : 10);
          await d.touch("touchEnd", []);
        } else {
          await page.mouse.move(op.x, op.y);
          await page.mouse.down();
          for (const p of pts) { await sleep(16); await page.mouse.move(p.x, p.y); }
          if (op.keep) return void (d.down = pts.at(-1)!);
          await sleep(60);
          await page.mouse.up();
        }
        return;
      }
      case "release":
        if (!d.down) return;
        if (d.phone) { await d.touch("touchMove", [op]); await sleep(60); await d.touch("touchEnd", []); }
        else { await page.mouse.move(op.x, op.y); await sleep(60); await page.mouse.up(); }
        d.down = null;
        return;
      case "wheel":
        await page.mouse.move(op.x, op.y);
        if (op.ctrl) await page.keyboard.down("Control");
        for (let k = 0; k < 4; k++) { await page.mouse.wheel(op.dx / 4, op.dy / 4); await sleep(16); }
        if (op.ctrl) await page.keyboard.up("Control");
        return;
      case "pinch": {
        const at = (r: number) => [{ x: op.x - r, y: op.y }, { x: op.x + r, y: op.y }];
        const [r0, r1] = op.f > 1 ? [40, 40 * op.f] : [40 / op.f, 40];
        await d.touch("touchStart", at(r0));
        for (let k = 1; k <= 8; k++) { await sleep(16); await d.touch("touchMove", at(r0 + ((r1 - r0) * k) / 8)); }
        await sleep(30);
        await d.touch("touchEnd", []);
        return;
      }
      case "offline":
        d.offline = op.on;
        return page.context().setOffline(op.on);
      case "relaunch":
        await d.b.relaunch().catch((e: Error) => this.violate(d.i, "reopen-failed", e.message.slice(0, 200)));
        this.reported[d.i] = 0;
        return;
      case "wait": return void await sleep(op.ms);
    }
  }

  /** Until `d` shows the same three times running, 150 ms apart; false if it never does in `ms`. */
  async rest(d: Dev, ms = 6000): Promise<{ scene: Scene; probe: Probe } | null> {
    let last = "", same = 0;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      const [scene, pr] = await Promise.all([d.b.scene(), d.probe()]);
      const now = JSON.stringify([scene, pr.visible, pr.editing, pr.sheet, pr.find, pr.held]);
      same = now === last ? same + 1 : 0;
      last = now;
      if (same >= 2) return { scene, probe: pr };
    }
    return null;
  }

  /** The rules that hold on any screen at rest. */
  private screenRules(d: Dev, scene: Scene, pr: Probe) {
    if (pr.scroll.some((n) => n !== 0)) this.violate(d.i, "page-scrolled", `scrolled to ${pr.scroll}`);
    const stuck = scene.cards.filter((c) => c.held || c.raised);
    if (stuck.length && !d.down) this.violate(d.i, "stuck-held", `${stuck.length} card(s) held or lifted with no finger down`);
    // no card covers another in a lane
    for (const l of scene.lanes) {
      // a turned card is drawn larger, over the others, and one in the other's hand floats where it is held
      if (this.devs[1 - d.i]!.down) continue;
      const inLane = scene.cards.filter((c) => !c.held && !c.raised && c.id !== scene.turned && c.x + c.w / 2 > l.x && c.x + c.w / 2 < l.x + l.w && c.y + c.h / 2 > l.y && c.y < l.y + l.h);
      for (const [k, a] of inLane.entries()) for (const b of inLane.slice(k + 1)) {
        const o = inter(a, b);
        if (o.w > 6 && o.h > 6) this.violate(d.i, "overlap", `${JSON.stringify(a.text.slice(0, 12))} ${Math.round(a.y)}+${Math.round(a.h)} and ${JSON.stringify(b.text.slice(0, 12))} ${Math.round(b.y)}+${Math.round(b.h)} overlap by ${Math.round(o.h)} in lane ${JSON.stringify(l.title)}${pr.editing ? ", editing" : ""}`);
      }
      // added after: a card in a lane sticks out below it
      for (const c of inLane) if (c.y + c.h > l.y + l.h + 6) this.violate(d.i, "out-of-lane", `${JSON.stringify(c.text.slice(0, 12))} ends ${Math.round(c.y + c.h - l.y - l.h)} below lane ${JSON.stringify(l.title)}`);
    }
    // a control is not replaced by a destructive one under the finger
    const before = this.lastControls[d.i];
    if (before) for (const c of before.filter((c) => !c.danger)) {
      const [x, y] = [c.x + c.w / 2, c.y + c.h / 2];
      const now = pr.controls.find((n) => n.danger && x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h);
      if (now) this.violate(d.i, "destructive", `where ${c.act} was, ${now.act} is now`);
    }
    this.lastControls[d.i] = pr.controls;
    for (const e of [...pr.bad.slice(this.reported[d.i]), ...d.errors.splice(0)]) this.violate(d.i, e.includes("sight broken") ? "app-sight" : "error", e);
    this.reported[d.i] = pr.bad.length;
  }

  private inSight(r: Rect, scene: Scene, pr: Probe) {
    const c = scene.camera, s = { x: r.x * c.zoom + c.x, y: r.y * c.zoom + c.y, w: r.w * c.zoom, h: r.h * c.zoom };
    const o = inter(s, pr.visible);
    return o.w >= Math.min(24, s.w) - 1 && o.h >= Math.min(24, s.h) - 1;
  }

  /** After a step: once its device rests, the rules. `before` is what the device showed as the step began. */
  async after(step: Step, before: Scene) {
    const d = this.devs[step.d]!, other = this.devs[1 - step.d]!;
    await this.sheets(d);
    const r = await this.rest(d);
    // a card held at the screen's edge scrolls the board for as long as it is held
    if (!r && d.down) return;
    if (!r) return this.violate(d.i, "never-rests", `the screen kept changing for 6 s after ${step.name}`);
    const { scene, probe: pr } = r;
    this.screenRules(d, scene, pr);
    // the caret one types at is in sight
    if (pr.editing) {
      const s = await d.b.sight();
      const problem = s && outOfSight(s as never);
      if (problem) this.violate(d.i, "caret", `${problem}${pr.back ? " (back)" : ""}`);
    }
    if (step.check === "find" && pr.find) {
      const s = await d.b.sight();
      const problem = s && matchOutOfSight(s as never);
      if (problem) this.violate(d.i, "found", problem);
    }
    if (step.check === "made") {
      const had = new Set(before.cards.map((c) => c.id).concat(before.lanes.map((l) => l.id)));
      const fresh = [...scene.cards, ...scene.lanes].filter((c) => !had.has(c.id));
      // added after: a new card or lane lies on another
      for (const c of fresh) for (const x of "title" in c ? scene.lanes : scene.cards) {
        const o = inter(c, x);
        if (x.id !== c.id && !x.held && o.w > 0 && o.h > 0 && o.w * o.h > 0.5 * Math.min(c.w * c.h, x.w * x.h)) this.violate(d.i, "made-covers", `the new ${"title" in c ? "lane" : "card"} at ${Math.round(c.x)},${Math.round(c.y)} ${Math.round(c.w)}×${Math.round(c.h)} lies on ${JSON.stringify(("title" in x ? x.title : x.text).slice(0, 12))} at ${Math.round(x.x)},${Math.round(x.y)}`);
      }
      for (const c of fresh) if (!this.inSight(c, scene, pr)) this.violate(d.i, "made-unseen", `the new ${"title" in c ? "lane" : "card"} at ${Math.round(c.x)},${Math.round(c.y)} is out of sight, camera ${Math.round(scene.camera.x)},${Math.round(scene.camera.y)} ×${scene.camera.zoom.toFixed(2)}`);
    }
    if (step.check === "drop" && !d.down) {
      const was = before.cards.filter((c) => c.held || c.raised);
      const moved = scene.cards.filter((c) => { const b = before.cards.find((x) => x.id === c.id); return b && (Math.abs(b.x - c.x) > 2 || Math.abs(b.y - c.y) > 2); });
      const ids = new Set(was.map((c) => c.id));
      const dropped = moved.filter((c) => ids.has(c.id) || (c.selected && moved.length === 1));
      for (const c of dropped) if (!this.inSight(c, scene, pr)) this.violate(d.i, "drop-unseen", `the card dropped is at ${Math.round(c.x)},${Math.round(c.y)}, out of sight`);
    }
    // added after: the place one double-clicked to write at is still in sight
    const press = step.ops.find((o) => o.o === "press");
    const onCard = (p: { x: number; y: number }) => before.cards.some((k) => { const [x, y] = [(p.x - before.camera.x) / before.camera.zoom, (p.y - before.camera.y) / before.camera.zoom]; return x > k.x && x < k.x + k.w && y > k.y && y < k.y + k.h; });
    if (/^write/.test(step.name) && pr.editing && press?.o === "press" && onCard(press)) {
      const [b, c] = [before.camera, scene.camera];
      const now = { x: ((press.x - b.x) / b.zoom) * c.zoom + c.x, y: ((press.y - b.y) / b.zoom) * c.zoom + c.y };
      if (now.y < pr.visible.y - 30 || now.y > pr.visible.y + pr.visible.h + 30) this.violate(d.i, "edit-jumped", `the place pressed, ${press.x},${press.y}, is now at ${Math.round(now.x)},${Math.round(now.y)}, the board showing ${Math.round(pr.visible.y)} to ${Math.round(pr.visible.y + pr.visible.h)}`);
    }
    // added after: an undo that the button offers does something
    if (step.name === "undo" && step.undoable && !pr.editing && !other.down && !diff(model(before), model(scene)).length && before.turned === scene.turned) this.violate(d.i, "undo-nothing", "Undo was offered and changed nothing one sees");
    // added after: a board opens with something of it in sight
    if (step.name === "reopen" && scene.cards.length + scene.lanes.length && ![...scene.cards, ...scene.lanes].some((c) => this.inSight(c, scene, pr))) this.violate(d.i, "opens-empty", `the board opens on nothing, camera ${Math.round(scene.camera.x)},${Math.round(scene.camera.y)} ×${scene.camera.zoom.toFixed(2)}, ${scene.cards.length} cards`);
    // added after: scrolling and zooming change nothing on the board
    if (step.check === "same") {
      const df = diff(model(before), model(scene));
      if (df.length && !other.down) this.violate(d.i, "scroll-changed", `${step.name} changed the board: ${df.slice(0, 2).join("; ")}`);
    }
    if (step.rebase || this.wantRebase) await this.rebase();
    if (process.env.MONKEY_SHOTS) for (const x of this.devs) await x.page.screenshot({ path: `${OUT}/shot-${this.seed}-${String(step.i).padStart(3, "0")}-${x.name}.png` }).catch(() => {});
    if (process.env.MONKEY_TEXTS) for (const x of this.devs) { const sc = await x.b.scene(); console.log(`T ${step.i} ${x.name}${x.offline ? " offline" : ""} ${JSON.stringify([...sc.cards.map((c) => c.text), ...sc.lanes.map((l) => "L:" + l.title)].sort())}`); }
    // the other screen, if it stands still
    const o = await this.rest(other, 2500);
    if (o) this.screenRules(other, o.scene, o.probe);
    if (o?.probe.editing) {
      const s = await other.b.sight();
      const problem = s && outOfSight(s as never);
      if (problem) this.violate(other.i, "caret", `${problem} (after the other's ${step.name})`);
    }
  }

  /** A sheet that asks is answered, either way. */
  private async sheets(d: Dev) {
    for (let k = 0; k < 3; k++) {
      await sleep(80);
      const pr = await d.probe();
      if (!pr.sheet) return;
      this.cur.note = `${this.cur.note ?? ""} sheet`;
      this.wantRebase = true;
      const save = this.cur.d;
      this.cur.d = d.i;
      await this.op({ o: "sel", q: `#sheet [data-sheet="${k % 2 ? "cancel" : "ok"}"]` }, false);
      this.cur.d = save;
    }
  }

  /** What the board holds now is what must stay: after a delete, an undo, or typing over a selection. */
  async rebase() {
    this.wantRebase = false;
    this.typed.clear();
    this.base = new Map();
    // the most either shows: a device offline has not heard of the other's cards
    this.lines.clear();
    for (const d of this.devs) {
      const s = await d.b.scene();
      for (const [ch, n] of counts(s)) this.base.set(ch, Math.min(this.base.get(ch) ?? Infinity, n));
      for (const t of [...s.cards.map((c) => c.text), ...s.lanes.map((l) => l.title)]) for (const w of t.match(/[a-z]{3}[0-9]/g) ?? []) this.lines.add(w);
    }
  }

  /** Both online and nothing held open: until both show the same, then the rules that need it. */
  async settle(why: string) {
    const [a, b] = this.devs as [Dev, Dev];
    let ma = "", mb = "", last = "", since = Date.now(), waiting = [0, 0];
    for (const end = Date.now() + 15_000; Date.now() < end; await sleep(150)) {
      const [sa, sb, pa, pb] = await Promise.all([a.b.scene(), b.b.scene(), a.probe(), b.probe()]);
      const turned = [sa.turned, sb.turned];
      [ma, mb, waiting] = [JSON.stringify(model(sa, turned)), JSON.stringify(model(sb, turned)), [pa.waiting, pb.waiting]];
      const now = ma + mb + waiting;
      if (now !== last) [last, since] = [now, Date.now()];
      else if (Date.now() - since >= 600 && ma === mb && !pa.waiting && !pb.waiting) {
        // nothing typed is missing on either device
        const have = counts(sa);
        const lost = [...this.typed].filter(([ch, n]) => (have.get(ch) ?? 0) < n + (this.base.get(ch) ?? 0));
        const all = [...sa.cards.map((c) => c.text), ...sa.lanes.map((l) => l.title)].join("\n");
        const gone = [...this.lines].flatMap((l) => l.match(/[a-z]{3}[0-9]/g) ?? []).filter((w) => !all.includes(w));
        if (lost.length) this.violate(a.i, "typed-missing", `at rest (${why}) both lack ${lost.map(([ch, n]) => `${ch}×${n + (this.base.get(ch) ?? 0) - (have.get(ch) ?? 0)}`).join(" ")}; words gone: ${gone.slice(0, 14).join(" ")}; the board: ${JSON.stringify(sa.cards.map((c) => c.text.slice(0, 40)))}`);
        return true;
      }
    }
    const df = diff(JSON.parse(ma), JSON.parse(mb));
    this.violate(a.i, df.length ? "diverged" : "never-pushed", `15 s at rest (${why}), ${waiting} waiting; desk | phone: ${df.slice(0, 3).join("; ")}${df.length > 3 ? ` and ${df.length - 3} more` : ""}`);
    return false;
  }

  /** Undo then redo changes nothing: on `d`, both at rest. */
  async undoRedo(d: Dev) {
    const s0 = model(await d.b.scene());
    await this.op({ o: "sel", q: '[data-act="undo"]' });
    const mid = await this.rest(d);
    await this.op({ o: "sel", q: '[data-act="redo"]' });
    const r = await this.rest(d);
    if (!r || !mid) return;
    const df = diff(s0, model(r.scene));
    if (df.length) this.violate(d.i, "undo-redo", `undo then redo left: ${df.slice(0, 3).join("; ")}${diff(s0, model(mid.scene)).length ? "" : " (the undo changed nothing)"}`);
  }

  save() {
    writeFileSync(`${OUT}/seed-${this.seed}.json`, JSON.stringify({ seed: this.seed, steps: this.steps, violations: this.violations }, null, 1));
  }
}

const ALPHA = "abcdefghijkmnopqrstuvwxyz";

/** One random step of device `d`'s person. */
async function act(run: Run, rng: Rng, di: number, i: number) {
  const d = run.devs[di]!;
  const [scene, pr] = await Promise.all([d.b.scene(), d.probe()]);
  const v = pr.visible, c = scene.camera;
  const toScreen = (p: { x: number; y: number }) => ({ x: p.x * c.zoom + c.x, y: p.y * c.zoom + c.y });
  const onBoard = (p: { x: number; y: number }) => p.x > v.x + 8 && p.x < v.x + v.w - 8 && p.y > v.y + 8 && p.y < v.y + v.h - 8;
  const anywhere = () => ({ x: Math.round(v.x + 12 + rng.next() * (v.w - 24)), y: Math.round(v.y + 12 + rng.next() * (v.h - 24)) });
  // a point of an item that shows: near its top, its middle or its end
  const pointOn = (r: Rect, header = false) => {
    for (let k = 0; k < 6; k++) {
      const p = toScreen({ x: r.x + r.w * (0.15 + 0.7 * rng.next()), y: header ? r.y + 14 : r.y + rng.pick([10, r.h / 2, r.h - 10, r.h * rng.next()]) });
      if (onBoard(p)) return { x: Math.round(p.x), y: Math.round(p.y) };
    }
    return null;
  };
  const seen = <T extends Rect>(items: T[], header = false) => items.map((it) => ({ it, p: pointOn(it, header) })).filter((x): x is { it: T; p: { x: number; y: number } } => !!x.p);
  const cards = seen(scene.cards), lanes = seen(scene.lanes, true);
  const inLane = () => {
    const l = scene.lanes.length ? rng.pick(scene.lanes) : null;
    const p = l && toScreen({ x: l.x + l.w / 2 + (rng.next() - 0.5) * 60, y: l.y + 40 + rng.next() * Math.max(20, l.h - 30) });
    return p && onBoard(p) ? { x: Math.round(p.x), y: Math.round(p.y) } : anywhere();
  };
  const word = () => Array.from({ length: 3 }, () => rng.pick([...ALPHA])).join("") + rng.int(10);
  const text = () => word() + (rng.chance(0.25) ? "\n" + word() : "") + (rng.chance(0.12) ? Array.from({ length: 4 + rng.int(8) }, () => "\n" + word()).join("") : "");
  const endEdit = async () => {
    // a lane's name has no Done on a phone: Return on its keyboard
    if ((await d.probe()).lane) return run.op({ o: "key", k: "Enter" });
    if (d.phone) return rng.chance(0.6) ? run.op({ o: "sel", q: '[data-act="key-done"]' }) : run.op({ o: "press", ...anywhere(), n: 1 });
    return rng.chance(0.7) ? run.op({ o: "key", k: "Escape" }) : rng.chance(0.5) ? run.op({ o: "key", k: "Control+Enter" }) : run.op({ o: "press", ...anywhere(), n: 1 });
  };
  const mod = "Control";

  let name: string;
  if (d.down) name = "release";
  else if (pr.editing) name = rng.weighted({ more: 5, end: 4, undoIn: d.phone ? 0 : 1 });
  else if (pr.find) name = rng.weighted({ findMore: 3, findClose: 3 });
  else name = rng.weighted({
    make: 14, plus: 6, write: 12, writeStay: 7, drag: 14, dragStay: 4, turn: 5, delete: 5, nameLane: scene.lanes.length ? 4 : 0, lane: scene.lanes.length < 2 ? 12 : 2,
    undo: 6, redo: 3, undoredo: 3, find: 5, scroll: 9, zoom: 4, offline: i > 5 ? 2 : 0, reopen: i > 8 && !d.offline && process.env.MONKEY_BLIND !== "1" ? 2 : 0, laneDrag: scene.lanes.length ? 2 : 0, select: 3,
  });
  const step = run.begin(di, name);
  switch (name) {
    case "release": await run.op({ o: "release", ...(rng.chance(0.6) ? inLane() : anywhere()) }); step.check = "drop"; break;
    case "more": await run.op({ o: "type", t: pr.lane ? word() : (rng.chance(0.5) ? "\n" : "") + text() }); break;
    case "end": await endEdit(); break;
    case "undoIn": await run.op({ o: "key", k: `${mod}+z` }); step.rebase = true; break;
    case "make": case "write": case "writeStay": {
      const at = name === "make" ? (rng.chance(0.6) ? inLane() : anywhere()) : cards.length ? rng.pick(cards).p : anywhere();
      await run.op({ o: "press", ...at, n: 2 });
      await run.op({ o: "wait", ms: d.phone ? 700 : 250 });
      await run.op({ o: "type", t: text() });
      if (name === "make") step.check = "made";
      if (name !== "writeStay") await endEdit();
      break;
    }
    case "plus": {
      await run.op({ o: "sel", q: '[data-act="add"]' });
      await run.op({ o: "wait", ms: 250 });
      await run.op({ o: "sel", q: rng.chance(0.75) ? '[data-act="new-card"]' : '[data-act="new-lane"]' });
      await run.op({ o: "wait", ms: d.phone ? 700 : 250 });
      await run.op({ o: "type", t: word() });
      step.check = "made";
      if (rng.chance(0.8)) await endEdit();
      break;
    }
    case "lane": {
      if (d.phone) {
        await run.op({ o: "sel", q: '[data-act="add"]' });
        await run.op({ o: "wait", ms: 250 });
        await run.op({ o: "sel", q: '[data-act="new-lane"]' });
      } else {
        const p = anywhere();
        await run.op({ o: "wheel", ...p, dx: 0, dy: 0 });
        await run.op({ o: "key", k: "l" });
      }
      await run.op({ o: "wait", ms: d.phone ? 700 : 250 });
      await run.op({ o: "type", t: word() });
      step.check = "made";
      await (d.phone ? endEdit() : run.op({ o: "key", k: rng.chance(0.5) ? "Enter" : "Escape" }));
      break;
    }
    case "nameLane": {
      if (!lanes.length) break;
      await run.op({ o: "press", ...rng.pick(lanes).p, n: 2 });
      await run.op({ o: "wait", ms: d.phone ? 700 : 250 });
      await run.op({ o: "type", t: word() });
      step.rebase = true;
      await (d.phone ? endEdit() : run.op({ o: "key", k: "Enter" }));
      break;
    }
    case "drag": case "dragStay": {
      if (!cards.length) break;
      const from = rng.pick(cards).p, to = rng.chance(0.65) ? inLane() : anywhere();
      await run.op({ o: "drag", ...from, x2: to.x, y2: to.y, hold: true, keep: name === "dragStay" });
      step.check = name === "drag" ? "drop" : null;
      break;
    }
    case "laneDrag": {
      if (!lanes.length) break;
      const l = rng.pick(lanes), to = anywhere();
      const corner = rng.chance(0.4) ? toScreen({ x: l.it.x + l.it.w - 4, y: l.it.y + l.it.h - 4 }) : null;
      const from = corner && onBoard(corner) ? corner : l.p;
      await run.op({ o: "drag", ...from, x2: corner ? from.x + rng.int(120) - 60 : to.x, y2: corner ? from.y + rng.int(200) - 120 : to.y, hold: true });
      break;
    }
    case "turn": {
      if (!cards.length) break;
      await run.op({ o: "press", ...rng.pick(cards).p, n: 1 });
      await run.op({ o: "wait", ms: 200 });
      await (d.phone || rng.chance(0.4) ? run.op({ o: "sel", q: '[data-act="turn"]' }) : run.op({ o: "key", k: " " }));
      await run.op({ o: "wait", ms: d.phone ? 700 : 300 });
      if (rng.chance(0.7)) await run.op({ o: "type", t: text() });
      if (rng.chance(0.7)) await (d.phone ? endEdit() : run.op({ o: "key", k: "Escape" }));
      break;
    }
    case "delete": {
      if (!cards.length && !lanes.length) break;
      await run.op({ o: "press", ...(lanes.length && rng.chance(0.15) ? rng.pick(lanes).p : cards.length ? rng.pick(cards).p : rng.pick(lanes).p), n: 1 });
      await run.op({ o: "wait", ms: 200 });
      await (d.phone || rng.chance(0.4) ? run.op({ o: "sel", q: '[data-act="delete"]' }) : run.op({ o: "key", k: "Backspace" }));
      step.rebase = true;
      break;
    }
    case "select": await run.op({ o: "press", ...(cards.length && rng.chance(0.7) ? rng.pick(cards).p : anywhere()), n: 1 }); break;
    case "undo": case "redo":
      await (d.phone || rng.chance(0.3) ? run.op({ o: "sel", q: `[data-act="${name}"]` }) : run.op({ o: "key", k: name === "undo" ? `${mod}+z` : `${mod}+Shift+z` }));
      step.rebase = true;
      break;
    case "reopen": await run.op({ o: "relaunch" }); break;
    case "undoredo": step.check = "undoredo"; step.rebase = true; break;
    case "find": {
      await (d.phone || rng.chance(0.4) ? run.op({ o: "sel", q: '[data-act="search"]' }) : run.op({ o: "key", k: `${mod}+f` }));
      await run.op({ o: "wait", ms: d.phone ? 700 : 250 });
      const words = [...scene.cards.map((x) => x.text), ...scene.lanes.map((l) => l.title)].join(" ").split(/\s+/).filter((w) => w.length > 1);
      await run.op({ o: "type", t: words.length ? rng.pick(words).slice(0, 1 + rng.int(3)) : "a" });
      step.check = "find";
      break;
    }
    case "findMore":
      await (d.phone ? run.op({ o: "sel", q: rng.chance(0.7) ? '#find [data-act="next"]' : '#find [data-act="prev"]' }) : run.op({ o: "key", k: rng.chance(0.7) ? "Enter" : "Shift+Enter" }));
      step.check = "find";
      break;
    case "findClose": await (d.phone ? run.op({ o: "sel", q: '[data-act="close-find"]' }) : run.op({ o: "key", k: "Escape" })); break;
    case "scroll": {
      const p = cards.length && rng.chance(0.5) ? rng.pick(cards).p : anywhere();
      const [dx, dy] = [rng.chance(0.4) ? rng.int(300) - 150 : 0, rng.int(500) - 250];
      if (d.phone) {
        const to = { x: Math.max(v.x + 10, Math.min(v.x + v.w - 10, p.x + dx)), y: Math.max(v.y + 10, Math.min(v.y + v.h - 10, p.y + dy)) };
        await run.op({ o: "drag", ...p, x2: to.x, y2: to.y, hold: false });
      } else await run.op({ o: "wheel", ...p, dx, dy });
      step.check = "same";
      break;
    }
    case "zoom": {
      const p = anywhere();
      if (d.phone) await run.op({ o: "pinch", x: Math.max(90, Math.min(v.w - 90, p.x)), y: p.y, f: rng.pick([0.6, 0.8, 1.3, 1.8]) });
      else if (rng.chance(0.5)) await run.op({ o: "key", k: rng.pick([`${mod}+=`, `${mod}+-`, `${mod}+0`]) });
      else await run.op({ o: "wheel", ...p, dx: 0, dy: rng.pick([-120, -60, 60, 120]), ctrl: true });
      step.check = "same";
      break;
    }
    case "offline": await run.op({ o: "offline", on: !d.offline }); break;
  }
  return { step, before: scene };
}

/** A step and its rules, generated or replayed. */
async function finish(run: Run, step: Step, before: Scene) {
  const d = run.devs[step.d]!;
  // both online, and nothing held open
  const calm = async () => run.devs.every((x) => !x.offline && !x.down) && (await Promise.all(run.devs.map((x) => x.probe()))).every((p) => !p.editing);
  if (step.check === "undoredo" && await calm() && await run.settle("before undo and redo")) await run.undoRedo(d);
  await run.after(step, before);
  if (step.i % 6 === 5 && await calm()) await run.settle(`step ${step.i}`);
}

/** The run's end: everyone online, every edit and drag ended, then both the same. */
async function close(run: Run) {
  for (const d of run.devs) {
    const step = run.begin(d.i, "close");
    if (d.offline) await run.op({ o: "offline", on: false });
    if (d.down) await run.op({ o: "release", ...d.down });
    const pr = await d.probe();
    if (pr.editing || pr.find) await run.op(d.phone && pr.editing ? { o: "sel", q: '[data-act="key-done"]' } : d.phone ? { o: "sel", q: '[data-act="close-find"]' } : { o: "key", k: "Escape" });
    await run.after(step, await d.b.scene());
  }
  await run.settle("the end");
}

async function seedRun(seed: number, steps: number) {
  const run = new Run(seed), rng = new Rng(seed), t = Date.now();
  try {
    await run.start();
    const up = Date.now();
    for (let i = 0; i < steps && Date.now() < deadline && Date.now() - up < 6 * 60_000; i++) {
      const { step, before } = await act(run, rng, rng.int(2), i);
      await finish(run, step, before);
    }
    await close(run);
    console.log(`seed ${seed}: ${run.steps.length} steps, ${run.violations.length} violations [${run.violations.map((v) => v.rule).join(" ")}], start ${Math.round((up - t) / 1000)} s, run ${Math.round((Date.now() - up) / 1000)} s`);
  } catch (e) {
    console.log(`seed ${seed}: HARNESS ${String((e as Error).stack ?? e).slice(0, 600)}`);
  } finally {
    run.save();
    await Promise.race([run.world.stop(), sleep(30_000)]).catch(() => {});
  }
  return run;
}

async function replay(steps: Step[], seed: number, quiet = false) {
  const run = new Run(seed);
  try {
    await run.start();
    for (const s of steps) {
      if (s.name === "close") continue;
      const d = run.devs[s.d]!, before = await d.b.scene();
      const step = run.begin(s.d, s.name);
      step.check = s.check;
      step.rebase = s.rebase;
      for (const op of s.ops) await run.op(op);
      await finish(run, step, before);
    }
    await close(run);
    if (process.env.MONKEY_FLIGHT) for (const d of run.devs) console.log(d.name, JSON.stringify(((await d.b.flight())?.entries ?? []).filter((e) => e[1] !== "geometry" && e[1] !== "sync").slice(-40)).slice(0, 5000));
  } catch (e) {
    if (!quiet) console.log(`replay: HARNESS ${String((e as Error).stack ?? e).slice(0, 400)}`);
  } finally {
    await Promise.race([run.world.stop(), sleep(30_000)]).catch(() => {});
  }
  return run;
}

const say = (s: Step) => `${s.d ? "P" : "D"} ${s.name}: ${s.ops.map((o) => o.o === "press" ? `${o.n === 2 ? "double " : ""}press ${o.x},${o.y}` : o.o === "type" ? `type ${JSON.stringify(o.t)}` : o.o === "key" ? o.k : o.o === "sel" ? o.q : o.o === "drag" ? `${o.hold ? "drag" : "swipe"} ${o.x},${o.y}>${o.x2},${o.y2}${o.keep ? " (kept)" : ""}` : o.o === "wait" ? "" : JSON.stringify(o)).filter(Boolean).join(", ")}`;

if (arg("replay")) {
  const file = JSON.parse(readFileSync(arg("replay")!, "utf8")) as { seed: number; steps: Step[] };
  const run = await replay(file.steps, file.seed);
  console.log(`replay of seed ${file.seed}: [${run.violations.map((v) => `${v.rule}@${v.step}`).join(" ")}]`);
} else if (arg("shrink")) {
  const file = JSON.parse(readFileSync(arg("shrink")!, "utf8")) as { seed: number; steps: Step[]; violations: Violation[] };
  const rule = arg("rule")!, at = file.violations.find((v) => v.rule === rule);
  if (!at) throw new Error(`seed ${file.seed} did not break ${rule}`);
  let steps = file.steps.filter((s) => s.i <= at.step && s.name !== "close");
  const breaks = async (s: Step[]) => (await replay(s, file.seed, true)).violations.some((v) => v.rule === rule);
  let seenAgain = 0;
  if (await breaks(steps)) seenAgain++;
  console.log(`shrink ${rule} of seed ${file.seed}: ${steps.length} steps, ${seenAgain ? "seen again" : "NOT seen again"}`);
  if (seenAgain) {
    // halves, then quarters, … then single steps, while time lasts
    for (let chunk = Math.ceil(steps.length / 2); chunk >= 1 && Date.now() < deadline; chunk = chunk === 1 ? 0 : Math.ceil(chunk / 2)) {
      for (let k = 0; k < steps.length && Date.now() < deadline;) {
        const fewer = [...steps.slice(0, k), ...steps.slice(k + chunk)];
        if (fewer.length && await breaks(fewer)) { steps = fewer; console.log(`  ${steps.length} steps`); }
        else k += chunk;
      }
    }
    const again = await breaks(steps);
    writeFileSync(`${OUT}/seed-${file.seed}-${rule}.min.json`, JSON.stringify({ seed: file.seed, steps, violations: [] }, null, 1));
    console.log(`shortest for ${rule}, seed ${file.seed} (${again ? "seen again" : "NOT seen on the last replay"}):\n${steps.map((s) => `  ${say(s)}`).join("\n")}`);
  }
} else {
  const from = Number(arg("from", "1")), count = Number(arg("count", "1"));
  const all: Violation[] = [];
  let done = 0, stepsDone = 0;
  for (let seed = from; seed < from + count && Date.now() < deadline - 60_000; seed++) {
    const run = await seedRun(seed, STEPS);
    all.push(...run.violations);
    done++;
    stepsDone += run.steps.length;
  }
  const by = new Map<string, Violation[]>();
  for (const v of all) by.set(v.rule, [...by.get(v.rule) ?? [], v]);
  console.log(`\n${done} seeds, ${stepsDone} steps, ${Math.round((Date.now() - started) / 60_000)} min`);
  for (const [rule, vs] of [...by].sort((a, b) => b[1].length - a[1].length)) console.log(`${rule}: ${vs.length} (seeds ${vs.map((v) => `${v.seed}@${v.step}`).join(" ")})\n   e.g. ${vs[0]!.detail.slice(0, 300)}`);
  writeFileSync(`${OUT}/summary-${from}.json`, JSON.stringify(all, null, 1));
}
process.exit(0);
