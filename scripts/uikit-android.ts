// Plays each touch stroke (scripts/touch-strokes.ts) into the web app in Chrome on the one booted Android emulator, camera
// mode and native panning, and keeps each one's frames as scripts/uikit-fixture.ts does Safari's on the iPhone:
//
//   export MISE_ENV=android ANDROID_LCD=375x841
//   mise exec -- scripts/android-boot.sh && mise exec -- node scripts/uikit-android.ts [--repeats 5] [--only <prefix,…>] [--in camera,native] [--out <dir>]
//
// The touches come from a touchscreen of their own, which Android's uinput command plays from a whole stroke sent ahead, so
// that no wait is this machine's: the emulator's console had them up to 80 ms apart. DevTools' touches start a pan 50 ms
// late, and in camera mode hold every stroke's frames up. They go to build/uikit-android/<camera|native>-<n>/<stroke>.json; one
// already there is not made again.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { _android } from "playwright-core";
import { buildSite, EMULATOR_TCP, launchAndroidChrome, serveStatic } from "../scenarios/browser.ts";
import { camOf, STALLED, STROKES, type TouchStroke } from "./touch-strokes.ts";
import { round, stall } from "./uikit-fixture.ts";
import type { FrameTrack, Recording } from "../web/flight.ts";

const repo = new URL("..", import.meta.url).pathname, PORT = 58565;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const adb = (...args: string[]) => execFileSync("adb", ["-s", EMULATOR_TCP, ...args], { encoding: "utf8", timeout: 30_000 });

const NAME = "Breezy strokes";
/** A flick let go with its last touches unevener than this, in ms, is played again: a fast one's coast was 240 pt shorter
 * for one of them 7 ms late. */
const UNEVEN = 3;
/** How often a stroke is played for one that is even. */
const TRIES = 40;

/** A touchscreen of `w` by `h` pixels that plays touches at times given ahead. */
class Screen {
  private readonly uinput: ChildProcess;
  private next = 1;
  /** A pixel of it in its own units. */
  private static readonly UNITS = 32;
  private readonly kernel: ChildProcess;
  /** When each frame of the last strokes reached the phone's kernel, in ms. */
  private heard: number[] = [];
  constructor(w: number, h: number) {
    const abs = (code: string, maximum: number) => ({ code, info: { value: 0, minimum: 0, maximum, fuzz: 0, flat: 0, resolution: 0 } });
    this.uinput = spawn("adb", ["-s", EMULATOR_TCP, "shell", "uinput", "-"], { stdio: ["pipe", "inherit", "inherit"] });
    let path = "", add = "";
    // on a terminal, as it holds back what it writes to a pipe
    this.kernel = spawn("adb", ["-s", EMULATOR_TCP, "shell", "-tt", "getevent", "-t"], { stdio: ["ignore", "pipe", "inherit"] });
    createInterface(this.kernel.stdout!).on("line", (l) => {
      add = /^add device \d+: (\S+)/.exec(l)?.[1] ?? add;
      if (l.includes(`"${NAME}"`)) path = add;
      const at = /^\[\s*(\d+\.\d+)\] (\S+): 0000 0000/.exec(l);
      if (at && at[2] === path) this.heard.push(Number(at[1]) * 1000);
    });
    this.send({ command: "register", name: NAME, vid: 0x18d1, pid: 0x2b7e, bus: "usb", configuration: [
      { type: "UI_SET_EVBIT", data: ["EV_KEY", "EV_ABS"] }, { type: "UI_SET_KEYBIT", data: ["BTN_TOUCH"] }, { type: "UI_SET_PROPBIT", data: ["INPUT_PROP_DIRECT"] },
      { type: "UI_SET_ABSBIT", data: ["ABS_MT_SLOT", "ABS_MT_TRACKING_ID", "ABS_MT_POSITION_X", "ABS_MT_POSITION_Y"] },
    ], abs_info: [abs("ABS_MT_SLOT", 9), abs("ABS_MT_TRACKING_ID", 65535), abs("ABS_MT_POSITION_X", w * Screen.UNITS - 1), abs("ABS_MT_POSITION_Y", h * Screen.UNITS - 1)] });
  }
  private send(command: object) {
    this.uinput.stdin!.write(JSON.stringify({ id: 1, ...command }) + "\n");
  }
  /** Plays `frames`, a pixel a point, on a page `top` pixels down the screen, 300 ms from now. */
  play(frames: TouchStroke["frames"], top: number) {
    let at = 300, sent = 0, lift = 0;
    const down = new Map<number, string>(), due: number[] = [];
    this.heard = [];
    this.send({ command: "updateTimeBase" });
    for (const [ms, fingers] of frames) {
      at += ms;
      const events: (string | number)[] = [], was = down.size;
      for (const [id, phase, x, y] of fingers) {
        const to = ["EV_ABS", "ABS_MT_POSITION_X", Math.round(x * Screen.UNITS), "EV_ABS", "ABS_MT_POSITION_Y", Math.round((y + top) * Screen.UNITS)];
        // the kernel drops a frame that changes nothing
        if (phase !== "up" && down.get(id) === to.join()) continue;
        events.push("EV_ABS", "ABS_MT_SLOT", id);
        if (phase === "down") events.push("EV_ABS", "ABS_MT_TRACKING_ID", this.next++);
        if (phase === "up") (down.delete(id), events.push("EV_ABS", "ABS_MT_TRACKING_ID", -1), (lift ||= due.length));
        else (down.set(id, to.join()), events.push(...to));
      }
      if (!events.length) continue;
      if (!was !== !down.size) events.push("EV_KEY", "BTN_TOUCH", down.size ? 1 : 0);
      this.send({ command: "delay", duration: Math.round(at) - sent });
      this.send({ command: "inject", events: [...events, "EV_SYN", "SYN_REPORT", 0] });
      due.push(sent = Math.round(at));
    }
    /** How far apart in lateness the last touches before the first lift were, in ms: the speed a flick is let go at. */
    const uneven = () => {
      if (this.heard.length !== due.length) return Infinity;
      const late = due.map((t, i) => this.heard[i]! - t).slice(0, lift + 1).slice(-8);
      return Math.max(...late) - Math.min(...late);
    };
    return { length: at, uneven };
  }
  stop() {
    this.uinput.stdin!.end();
    this.kernel.kill();
  }
}

async function main() {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const repeats = Number(arg("--repeats") ?? 5), only = (arg("--only") ?? "").split(","), targets = (arg("--in") ?? "camera,native").split(",");
  const out = arg("--out") ?? `${repo}build/uikit-android`;
  setTimeout(() => { console.error("the strokes ran past 60 minutes"); process.exit(1); }, 60 * 60_000).unref();
  const site = `${repo}build/web-uikit`;
  buildSite(site);
  rmSync(`${site}/sw.js`);
  const web = serveStatic(site, PORT);
  adb("reverse", `tcp:${PORT}`, `tcp:${PORT}`);
  // the emulator rounds its screen up to a width of 376
  const [w, h] = adb("shell", "wm", "size").match(/(\d+)x(\d+)/)!.slice(1).map(Number) as [number, number];
  adb("shell", "wm", "size", `375x${h}`);
  const screen = new Screen(w, h);
  const device = (await _android.devices()).find((d) => d.serial() === EMULATOR_TCP)!, context = await launchAndroidChrome(device);
  const page = await context.newPage();
  for (const p of context.pages()) if (p !== page) await p.close();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const open = async (pan: string, s: TouchStroke) => {
    const c = camOf(s.start);
    await page.goto(`http://localhost:${PORT}/?reference=${c.x},${c.y},${c.zoom}&wide&pan=${pan}`);
    await page.waitForFunction(() => !!(globalThis as { breezyFlight?: unknown }).breezyFlight);
  };
  await open("camera", STROKES["pan-slow"]!);
  const size = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio].join(" x "));
  if (size !== "375 x 664 x 1") throw new Error(`the page is ${size}, not 375 x 664 x 1, the strokes' view: boot with another ANDROID_LCD`);
  // where the page starts on the screen: a tap says so
  let top = NaN;
  for (let i = 0; Number.isNaN(top); i++) {
    if (i === 10) throw new Error("the page never heard a tap");
    await sleep(1000);
    await page.evaluate(() => addEventListener("pointerdown", (e) => ((window as { tapped?: number }).tapped = e.clientY), { capture: true, once: true }));
    screen.play([[0, [[0, "down", 187, h / 2]]], [40, [[0, "up", 187, h / 2]]]], 0);
    await sleep(1000);
    top = h / 2 - ((await page.evaluate(() => (window as { tapped?: number }).tapped)) ?? NaN);
  }
  console.log(`the page is ${size}, ${top} pixels down a screen of ${w} x ${h}`);

  const run = async (pan: string, s: TouchStroke) => {
    await open(pan, s);
    await page.evaluate(() => {
      const heard = ((window as { heard?: unknown }).heard = { at: null as number | null, moves: [] as number[][], drawn: [] as number[] });
      const draw = (t: number) => (heard.drawn.push(t), requestAnimationFrame(draw));
      requestAnimationFrame(draw);
      for (const type of ["pointerdown", "pointermove", "pointerup"]) addEventListener(type, (e) => {
        const p = e as PointerEvent;
        heard.at ??= p.timeStamp;
        for (const q of type === "pointermove" ? p.getCoalescedEvents() : [p]) heard.moves.push([q.timeStamp, q.clientX, q.clientY]);
      }, { capture: true, passive: true });
    });
    await sleep(700);
    const { length, uneven } = screen.play(s.frames, top);
    await sleep(length);
    const read = () => page.evaluate(() => ({ t: (globalThis as { breezyFlight?: { recording(): Recording } }).breezyFlight!.recording().frames ?? null, heard: (window as { heard?: { at: number | null; moves: number[][]; drawn: number[] } }).heard! }));
    let { t, heard } = await read(), last = NaN, since = Date.now();
    for (const end = Date.now() + 20_000; Date.now() - since <= 1500; await sleep(200)) {
      if (Date.now() > end) throw new Error("the view never stood still in 20 s");
      ({ t, heard } = await read());
      const row = t?.rows.at(-1)?.[0] ?? NaN;
      if (row !== last) (last = row), (since = Date.now());
    }
    if (!t || heard.at === null) throw new Error("the page never heard the stroke");
    const first = heard.at, i = Math.max(0, t.rows.findIndex((r) => r[0]! >= first) - 1);
    const kept: FrameTrack = round({ fields: t.fields, rows: t.rows.slice(i).map((r) => [r[0]! - first, ...r.slice(1)]) });
    return { ...kept, touched: 0, touches: heard.moves.length, stall: stall(heard.drawn.map((u) => u - first), s), uneven: uneven() };
  };

  for (let n = 1; n <= repeats; n++)
    for (const [name, s] of Object.entries(STROKES).filter(([k]) => only.some((o) => k.startsWith(o))))
      for (const pan of targets) {
        const dir = `${out}/${pan}-${n}`, file = `${dir}/${name}.json`;
        if (existsSync(file)) continue;
        mkdirSync(dir, { recursive: true });
        let tries = 0, r: Awaited<ReturnType<typeof run>>;
        const even = () => r.stall <= STALLED && (r.uneven <= UNEVEN || !name.includes("flick"));
        do r = await run(pan, s); while (++tries < TRIES && !even());
        if (even()) writeFileSync(file, JSON.stringify(r) + "\n");
        console.log(`${name} ${pan} ${n}/${repeats}: ${even() ? "" : "not kept, "}${tries} tries, ${r.rows.length} frames, the longest ${Math.round(r.stall)} ms, ${r.touches} touches, the last ${r.uneven.toFixed(1)} ms uneven`);
      }
  screen.stop();
  web.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
