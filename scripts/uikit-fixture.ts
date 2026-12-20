// Plays each touch stroke (scripts/touch-strokes.ts) into the UIKit reference app (ReferenceIOS/) and into the web app in
// Safari, camera mode and native panning, on the one booted iPhone Simulator, and keeps each one's frames:
//
//   IPHONE="iPhone 13 mini" node scripts/ios.ts && node scripts/uikit-fixture.ts [--repeats 5] [--only <prefix>] [--in uikit,camera,native] [--out <dir>]
//
// The touches go through scripts/sim-finger.m, stamped with the times they were meant for, to the same place on the
// screen for each. They go to build/uikit/<uikit|camera|native>-<n>/<stroke>.json; one
// already there is not made again.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Agent } from "../scenarios/agent.ts";
import { buildSite, freshSafari, serveStatic } from "../scenarios/browser.ts";
import { bootedIphoneAsync, IosDevice, SimHid, simctlAsync } from "../scenarios/ios.ts";
import { camOf, STALLED, STROKES, type TouchStroke } from "./touch-strokes.ts";
import type { FrameTrack, Recording } from "../web/flight.ts";

const repo = new URL("..", import.meta.url).pathname, PORT = 58573, APP = "local.breezy.reference.ios";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const round = (t: FrameTrack): FrameTrack => ({ ...t, rows: t.rows.map((r) => r.map((v) => (v == null ? v : Math.round(v * 1e4) / 1e4))) });

/** The longest the frames drawn at `ts`, ms from the first touch, left between two during stroke `s` and its first 600 ms
 * after: the Simulator on a busy Mac held some up for 300 to 650 ms. */
export function stall(ts: number[], s: TouchStroke): number {
  const end = s.frames.reduce((n, [ms]) => n + ms, 600), during = ts.filter((t) => t >= -20 && t <= end);
  return Math.max(...during.slice(1).map((t, i) => t - during[i]!));
}
/** The reference app, built for the Simulator: by target, as a scheme asks for the runtime of Xcode's own iOS. */
function buildApp(): string {
  const out = `${repo}build/reference-ios`;
  execFileSync("xcodegen", ["generate"], { cwd: repo, stdio: "ignore", timeout: 60_000 });
  execFileSync("xcodebuild", ["build", "-quiet", "-project", "Breezy.xcodeproj", "-target", "BreezyReferenceIOS", "-sdk", "iphonesimulator", "ARCHS=arm64", `SYMROOT=${out}`, `OBJROOT=${out}/obj`],
    { cwd: repo, stdio: ["ignore", "ignore", "inherit"], timeout: 400_000 });
  return `${out}/Debug-iphonesimulator/BreezyReferenceIOS.app`;
}

async function main() {
  const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const repeats = Number(arg("--repeats") ?? 5), only = arg("--only") ?? "", targets = (arg("--in") ?? "uikit,camera,native").split(",");
  const out = arg("--out") ?? `${repo}build/uikit`;
  setTimeout(() => { console.error("the strokes ran past 60 minutes"); process.exit(1); }, 60 * 60_000).unref();
  const udid = await bootedIphoneAsync();
  if (!udid) throw new Error('no booted iPhone: run IPHONE="iPhone 13 mini" node scripts/ios.ts');
  await simctlAsync(["install", udid, buildApp()], { timeout: 120_000 });
  const site = `${repo}build/web-uikit`;
  buildSite(site);
  // no service worker: its snapshot of the page has no agent, and it served one once the reference app had covered Safari
  rmSync(`${site}/sw.js`);
  const agent = new Agent(), page = agent.page, web = serveStatic(site, PORT, agent);
  page.open = (url) => simctlAsync(["openurl", udid, url], { timeout: 90_000 }).then(() => {});
  let hid: SimHid | undefined, d: IosDevice | undefined, opened = 0;

  /** A page of its own at `query`, as a tab the Simulator opens again sees no touch. */
  const open = async (query: string) => {
    for (let tries = 1; ; tries++) {
      try {
        const was = agent.current;
        await page.open(`http://localhost:${PORT}/?${query}&opened=${++opened}`);
        for (const end = Date.now() + 30_000; agent.current === was; await sleep(50)) if (Date.now() > end) throw new Error("the new page never asked");
        await page.waitForFunction(() => !!(globalThis as { breezyFlight?: unknown }).breezyFlight, undefined, { timeout: 20_000 });
        return;
      } catch (e) {
        if (tries === 3) throw e;
      }
    }
  };
  const frames = () => page.evaluate(() => (globalThis as { breezyFlight?: { recording(): Recording } }).breezyFlight!.recording().frames ?? null);

  try {
    const none = () => { throw new Error("not read here"); };
    let at = { x: 0, y: 0, w: 0, h: 0 }, ready = -Infinity;
    /** Safari afresh, its tabs gone, and the touchscreen it hears found again: idb's own goes with its daemon, which ended
     * 7 minutes after idb last touched, and every stroke after went nowhere. */
    const prepare = async () => {
      d?.finger?.stop();
      hid?.stop();
      await freshSafari(udid);
      hid = await SimHid.start(udid);
      d = new IosDevice("ios-safari", page, hid, { scene: none, editor: () => null, weights: () => null, sight: () => null });
      await open("reference=0,0,1&wide&pan=camera");
      await d.calibrate();
      at = { ...d.offset, ...(await d.size()) };
      ready = Date.now();
    };
    await prepare();
    console.log(`the web's view: ${at.w}x${at.h} at ${at.x},${at.y}`);
    /** `s`'s touches at their place on the screen, and how late each went, in ms. */
    const play = async (s: TouchStroke) => {
      const r = await d!.finger!.frames(s.frames.map(([ms, f]) => [ms, f.map(([i, phase, fx, fy]) => [i, phase, fx + at.x, fy + at.y])])) as { stamped: number[]; sent: number[] };
      return r.sent.map((t, i) => Math.round((t - r.stamped[i]!) * 100) / 100);
    };

    const uikit = async (name: string, s: TouchStroke) => {
      const file = `${out}/app.json`;
      rmSync(file, { force: true });
      const child = spawn("xcrun", ["simctl", "launch", "--console", "--terminate-running-process", udid, APP, "--name", name, "--out", file,
        "--start", [s.start.zoom, s.start.x, s.start.y].join(","), "--frame", [at.x, at.y, at.w, at.h].join(",")], { stdio: ["ignore", "pipe", "pipe"] });
      const said: string[] = [];
      createInterface({ input: child.stdout }).on("line", (l) => said.push(l.trim()));
      const until = async (line: string, ms: number) => {
        for (const end = Date.now() + ms; !said.includes(line); await sleep(20)) if (Date.now() > end) throw new Error(`the reference app never said ${line}: ${said.join(" | ")}`);
      };
      try {
        await until("ready", 30_000);
        const late = await play(s);
        await until(file, 20_000);
        const r = JSON.parse(readFileSync(file, "utf8")) as { frames: FrameTrack; touches: unknown[] };
        return { ...round(r.frames), late, touches: r.touches.length, stall: stall(r.frames.rows.map((q) => q[0]!), s) };
      } finally {
        await simctlAsync(["terminate", udid, APP], { timeout: 30_000 }).catch(() => {});
        child.kill();
      }
    };

    const safari = async (pan: string, s: TouchStroke) => {
      const c = camOf(s.start);
      await open(`reference=${c.x},${c.y},${c.zoom}&wide&pan=${pan}`);
      await page.evaluate(() => {
        const w = window as { downAt?: number; heard?: number; drawn?: number[] }, drawn: number[] = (w.drawn = []);
        w.heard = 0;
        const draw = (t: number) => { drawn.push(t); requestAnimationFrame(draw); };
        requestAnimationFrame(draw);
        for (const type of ["pointerdown", "pointermove", "pointerup"]) addEventListener(type, (e) => { w.downAt ??= e.timeStamp; w.heard!++; }, { capture: true, passive: true });
      });
      await sleep(500);
      const late = await play(s);
      let t: FrameTrack | null = null, last = NaN, since = Date.now();
      for (const end = Date.now() + 20_000; Date.now() - since <= 1500; await sleep(200)) {
        if (Date.now() > end) throw new Error("the view never stood still in 20 s");
        t = await frames();
        const at = t?.rows.at(-1)?.[0] ?? NaN;
        if (at !== last) (last = at), (since = Date.now());
      }
      const heard = await page.evaluate(() => { const w = window as { downAt?: number; heard?: number; drawn?: number[] }; return { at: w.downAt ?? null, n: w.heard!, drawn: w.drawn! }; });
      if (!t || heard.at === null) throw new Error("the page never heard the stroke");
      const i = t.rows.findIndex((r) => r[0]! >= heard.at!);
      // from the first touch, as UIKit's
      const rows = t.rows.slice(Math.max(0, i - 1)).map((r) => [r[0]! - heard.at!, ...r.slice(1)]);
      return { ...round({ fields: t.fields, rows }), touched: 0, late, touches: heard.n, stall: stall(heard.drawn.map((u) => u - heard.at!), s) };
    };

    for (let n = 1; n <= repeats; n++)
      for (const [name, s] of Object.entries(STROKES).filter(([k]) => k.startsWith(only)))
        for (const target of targets) {
          const dir = `${out}/${target}-${n}`, file = `${dir}/${name}.json`;
          if (existsSync(file)) continue;
          mkdirSync(dir, { recursive: true });
          for (let tries = 1; ; tries++) {
            try {
              if (Date.now() - ready > 240_000) await prepare();
              const r = await (target === "uikit" ? uikit(name, s) : safari(target, s));
              if (r.stall > STALLED && tries < 8) {
                console.log(`${name} ${target} ${n}/${repeats}: stalled ${Math.round(r.stall)} ms, again`);
                continue;
              }
              writeFileSync(file, JSON.stringify(r) + "\n");
              console.log(`${name} ${target} ${n}/${repeats}: ${r.rows.length} frames, ${r.touches} touches, sent up to ${Math.max(...r.late)} ms late, longest frame ${Math.round(r.stall)} ms`);
              break;
            } catch (e) {
              console.log(`${name} ${target} ${n}/${repeats}: ${(e as Error).message}`);
              ready = -Infinity;
              if (tries >= 8) throw e;
            }
          }
        }
  } finally {
    d?.finger?.stop();
    hid?.stop();
    agent.stop();
    web.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
