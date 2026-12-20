// What a scenario run on real devices keeps, passing or failing, in build/scenarios/<when> <test>/: case.json, for a
// soak to count failures by case, pair and step (scripts/scenario-stats.ts), and timeline.txt, every source on one
// wall clock: the case's steps, each device's page and sync, the touches sent, the runner's load, and on a failing phone
// the emulator's log. A failure should explain itself from these without a rerun.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, freemem, loadavg, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { promisify } from "node:util";
import type { Recording } from "../web/flight.ts";

const root = new URL("..", import.meta.url).pathname;
/** Where runs keep their records; plant runs keep theirs apart (scripts/plants.ts), as their cases fail on purpose. */
export const RECORDS = process.env.SCENARIO_RECORDS ?? join(root, "build", "scenarios");

/** Something a device or the world was asked to do, on Date.now(). */
export interface Step {
  who: string;
  action: string;
  args: string;
  at: number;
  /** How long it took; none while it runs, or once it never ended. */
  ms?: number;
  /** How many in a row, for waits. */
  times?: number;
  error?: string;
  /** What its device showed just after it, read while the case went on. */
  after?: string;
}

/** A source's line on Date.now(). */
export type Line = [at: number, source: string, what: string];

/** Methods that only look, and so are no step. */
export const LOOKS = new Set(["scene", "size", "screen", "world", "editor", "weights", "sight", "told", "sheet", "syncStatus", "unpushed", "state", "constructor"]);

export const brief = (v: unknown): string => {
  if (typeof v === "function") return "ƒ";
  const s = JSON.stringify(v, (_, x) => typeof x === "number" ? Math.round(x * 10) / 10 : typeof x === "function" ? "ƒ" : x) ?? String(v);
  return s.length > 160 ? `${s.slice(0, 159)}…` : s;
};

export class Steps {
  readonly list: Step[] = [];
  private readonly reads: Promise<unknown>[] = [];

  /** `f` as a step of `who`'s; `after`, if given, read once it ends without the case waiting for it. */
  async run<T>(who: string, action: string, args: unknown[], f: () => Promise<T>, after?: () => Promise<string>): Promise<T> {
    const last = this.list.at(-1);
    // a polling loop's waits, as one step from its first to its last, the looks between them in it
    if (action === "wait" && last?.who === who && last.action === "wait" && last.ms !== undefined) {
      last.ms = undefined;
      try {
        return await f();
      } finally {
        last.times = (last.times ?? 1) + 1;
        last.ms = Date.now() - last.at;
      }
    }
    const step: Step = { who, action, args: args.map(brief).join(", "), at: Date.now() };
    this.list.push(step);
    try {
      return await f();
    } catch (e) {
      step.error = (e as Error).message?.split("\n")[0] ?? String(e);
      throw e;
    } finally {
      step.ms = Date.now() - step.at;
      if (after && action !== "wait") this.reads.push(after().then((s) => (step.after = s), (e: Error) => (step.after = `unread: ${e.message.split("\n")[0]}`)));
    }
  }

  /** `d` with each method a case calls on it a step of `who`'s, its state after it read by `state`; what `d` calls on
   * itself is no step. */
  wrap<T extends object>(d: T, who: string, state: () => Promise<string>): T {
    return new Proxy(d, {
      get: (target, prop) => {
        const v = Reflect.get(target, prop, target);
        if (typeof v !== "function" || typeof prop !== "string" || LOOKS.has(prop)) return typeof v === "function" ? v.bind(target) : v;
        return (...args: unknown[]) => this.run(who, prop, args, () => v.apply(target, args), state);
      },
    });
  }

  /** Once each state read has ended, or after `ms`. */
  async read(ms = 3000) {
    await Promise.race([Promise.allSettled(this.reads), new Promise((r) => setTimeout(r, ms))]);
  }

  /** The step that threw, else the one that never ended. */
  failed(): Step | undefined {
    return this.list.find((s) => s.error) ?? this.list.findLast((s) => s.ms === undefined);
  }

  lines(): Line[] {
    return this.list.flatMap((s): Line[] => {
      const head = `${s.action}(${s.args})${s.times ? ` ×${s.times}` : ""}`;
      if (s.ms === undefined) return [[s.at, s.who, `▶ ${head}, never ended`]];
      return [[s.at, s.who, `▶ ${head}`], [s.at + s.ms, s.who, `◀ ${s.action} ${s.ms} ms${s.error ? `, threw ${s.error}` : ""}${s.after ? `: ${s.after}` : ""}`]];
    });
  }
}

/** `ps -Ao pcpu,comm`'s `top` busiest by name, added up, as a load says nothing of whose it is. */
export function busiest(ps: string, top = 6): string {
  const cpu = new Map<string, number>();
  for (const m of ps.matchAll(/^\s*([\d.]+)\s+(.+)$/gm)) {
    const name = m[2]!.split("/").at(-1)!;
    cpu.set(name, (cpu.get(name) ?? 0) + Number(m[1]));
  }
  return [...cpu].filter(([, c]) => c >= 1).sort((a, b) => b[1] - a[1]).slice(0, top).map(([name, c]) => `${name} ${Math.round(c)} %`).join(", ");
}

/** `ps -Ao pid,pcpu,comm`'s `top` processes over `over` %, hottest first. */
export function hottest(ps: string, over = 50, top = 3): { pid: number; name: string; cpu: number }[] {
  return [...ps.matchAll(/^\s*(\d+)\s+([\d.]+)\s+(.+)$/gm)].map((m) => ({ pid: Number(m[1]), name: m[3]!.split("/").at(-1)!, cpu: Math.round(Number(m[2])) }))
    .filter((p) => p.cpu >= over).sort((a, b) => b.cpu - a.cpu).slice(0, top);
}

/** The runner's load every `ms`, how late node's own timers ran, as a starved runner makes a flake, and every fifth time
 * what is busiest. */
export function sampleRunner(lines: Line[], ms = 2000) {
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  let samples = 0;
  const timer = setInterval(() => {
    if (++samples % 5 === 0) {
      execFile("ps", ["-Ao", "pcpu,comm"], { timeout: 5000 }, (e, out) => {
        if (!e) lines.push([Date.now(), "runner", `busiest: ${busiest(out)}`]);
      });
    }
    const [one] = loadavg();
    lines.push([Date.now(), "runner", `load ${one!.toFixed(2)} of ${cpus().length} CPUs, ${Math.round(freemem() / 2 ** 20)} MB free, node's timers up to ${Math.round(delay.max / 1e6)} ms late`]);
    delay.reset();
  }, ms);
  timer.unref();
  return () => {
    clearInterval(timer);
    delay.disable();
  };
}

/** A device's recording as timeline lines of `who`'s app, on the wall clock, whole: its geometry is what a failure is
 * read from, and flight.json keeps it besides. */
export function flightLines(r: Recording | null, who: string): Line[] {
  // a page's clock stands still while its device sleeps: the wall time it notes on waking places what follows
  let origin = r?.origin ?? 0;
  return (r?.entries ?? []).map(([t, kind, what, data]): Line => {
    if (typeof data?.wall === "number") origin = data.wall - t;
    return [origin + t, `${who} app`, `${kind} ${what}${data ? ` ${JSON.stringify(data)}` : ""}`];
  });
}

/** One text of `lines` in time, each with its wall clock and ms from `start`. */
export function timeline(lines: Line[], start: number): string {
  const width = Math.max(0, ...lines.map(([, s]) => s.length));
  return lines
    .map((l, i) => [l, i] as const)
    // in order of time, else as given: a step's start before what it caused at the same ms
    .sort(([a, i], [b, j]) => a[0] - b[0] || i - j)
    .map(([[at, source, what]]) => `${new Date(at).toISOString().slice(11, 23)} ${`+${Math.round(at - start)}`.padStart(7)}  ${source.padEnd(width)}  ${what}`)
    .join("\n");
}

/** Whether a logcat line says Chrome's main thread asked Android for a touch, to have its page's compositor get it. */
const asking = (tag: string, text: string) => tag === "InputManagerService" && text.startsWith("transferTouchGesture");

/** Whether a logcat line says Android kept a touch from Chrome, which asked for it once the finger was up, its main
 * thread busy: right after another touch, Chrome drops it. */
const refusal = (tag: string, text: string) => tag === "InputDispatcher" && text.startsWith("Touch transfer failed");

/** How often a gesture is made again. */
const AGAIN = 2;

/**
 * Why to make a gesture again whose touches the page did not all see, or null to fail it. Chrome was too late for one,
 * as `log`, its `logcat -v threadtime -v epoch` with the events, says at or after `since`, on the log's clock: Android
 * refused it, or, where `lifted` is when the first of several lifted, Chrome asked for that one only after, and got the
 * next in its place. Only a `whole` gesture, from no finger down to none, and not after `again` times.
 */
export function makeAgain(log: string, since: number, lifted: number | undefined, whole: boolean, again: number): string | null {
  if (!whole || again >= AGAIN) return null;
  const said = log.split("\n").flatMap((l) => {
    const m = /^\s*(\d+\.\d+)\s+\d+\s+\d+\s+[VDIWEF]\s+(.*?)\s*: (.*)$/.exec(l);
    return m && Number(m[1]) * 1000 >= since ? [{ at: Number(m[1]) * 1000, tag: m[2]!, text: m[3]! }] : [];
  });
  if (said.some((l) => refusal(l.tag, l.text))) return "Android refused Chrome a touch";
  const asked = said.find((l) => asking(l.tag, l.text))?.at;
  if (lifted === undefined || asked === undefined || asked < lifted) return null;
  // logged where a finger comes down on other windows than the one before: the first touch was not on Chrome's
  if (said.some((l) => l.tag === "input_interaction" && l.at >= lifted && l.at <= asked)) return null;
  return "Chrome asked Android for the first touch too late, and got the next in its place";
}

/** The lines of a `logcat -v threadtime -v epoch` log to see among the case's own: errors, what the browsers, the
 * keyboard, the window manager and the frame scheduler say, each touch Chrome asked Android for and any refused, and when a
 * process starts, dies or is killed; a line repeated at once counted, not repeated. */
export function logcatLines(log: string, source: string): Line[] {
  const lines: Line[] = [];
  let last = "", times = 1;
  for (const l of log.split("\n")) {
    const m = /^\s*(\d+\.\d+)\s+\d+\s+\d+\s+([VDIWEF])\s+(.*?)\s*: (.*)$/.exec(l);
    if (!m) continue;
    const [, at, level, tag, text] = m as unknown as [string, string, string, string, string];
    const ours = /^(chromium|cr_\w+|Gecko\w*|GeckoConsole|ImeTracker|InputMethodManagerService|WindowManager|ActivityManager|ActivityTaskManager|Choreographer|ANRManager|DEBUG|libc|am_proc_start|am_proc_died|am_kill|am_crash|am_low_memory)$/.test(tag);
    if (!(level === "E" || level === "F" || asking(tag, text) || refusal(tag, text) || ours && level !== "V" && level !== "D")) continue;
    const what = `${level} ${tag}: ${text}`;
    if (what === last) {
      lines.at(-1)![2] = `${what} (×${++times})`;
      continue;
    }
    [last, times] = [what, 1];
    lines.push([Number(at) * 1000, source, what]);
  }
  return lines;
}

const run = promisify(execFile);

/** `adb -s serial args`, its output, bounded by `timeout`: adb waits without end on a wedged emulator. */
export async function adb(serial: string, args: string[], timeout = 10_000): Promise<string> {
  return (await run("adb", ["-s", serial, ...args], { encoding: "utf8", timeout, maxBuffer: 256 * 2 ** 20 })).stdout;
}

/** `adb -s serial args` as bytes, bounded by `timeout`. */
export async function adbBytes(serial: string, args: string[], timeout = 10_000): Promise<Buffer> {
  return (await run("adb", ["-s", serial, ...args], { encoding: "buffer", timeout, maxBuffer: 256 * 2 ** 20 })).stdout;
}

let env: Promise<Record<string, unknown>> | undefined;

/** What ran the scenarios: the runner, node and Playwright, and the emulator, its renderer and its browsers when adb
 * sees one. Read once, and kept in build/scenarios/environment.json too. */
/** The disk and, on a Mac, Xcode and iOS's runtimes: each what it says, or left out if it does not answer. */
export async function tools(exec: (file: string, args: string[]) => Promise<string>, os: string = platform()): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const read = async (key: string, file: string, args: string[], pick: (said: string) => string) => {
    try {
      const said = pick(await exec(file, args));
      if (said) out[key] = said;
    } catch {}
  };
  await read("disk", "df", ["-k", "."], (said) => {
    const [, total, , free] = said.trim().split("\n").at(-1)!.split(/\s+/);
    return `${Math.round(Number(free) / 2 ** 20)} GB free of ${Math.round(Number(total) / 2 ** 20)} GB`;
  });
  if (os !== "darwin") return out;
  await read("xcode", "xcodebuild", ["-version"], (said) => said.trim().split("\n").join(", "));
  await read("iosRuntime", "xcrun", ["simctl", "list", "runtimes"], (said) => said.split("\n").filter((l) => l.startsWith("iOS ")).map((l) => l.split(" - com.")[0]).join("; "));
  return out;
}

export function environment(): Promise<Record<string, unknown>> {
  return env ??= (async () => {
    const e: Record<string, unknown> = {
      os: `${platform()} ${release()} ${arch()}`,
      cpus: `${cpus().length} × ${cpus()[0]?.model ?? "?"}`,
      memory: `${Math.round(totalmem() / 2 ** 30)} GB`,
      kvm: platform() === "linux" ? existsSync("/dev/kvm") : undefined,
      node: process.version,
      playwright: JSON.parse(readFileSync(join(root, "node_modules/playwright-core/package.json"), "utf8")).version,
      runner: process.env.RUNNER_NAME && `${process.env.RUNNER_NAME}, ${process.env.ImageOS} ${process.env.ImageVersion}`,
      run: process.env.GITHUB_RUN_ID && `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${process.env.GITHUB_RUN_ATTEMPT}`,
      commit: process.env.GITHUB_SHA,
      ...await tools(async (file, args) => (await run(file, args, { encoding: "utf8", timeout: 30_000 })).stdout),
    };
    try {
      const serial = /^(emulator-\d+)\tdevice$/m.exec((await run("adb", ["devices"], { encoding: "utf8", timeout: 10_000 })).stdout)?.[1];
      if (serial) {
        const prop = async (p: string) => (await adb(serial, ["shell", "getprop", p]).catch(() => "")).trim();
        const version = async (pkg: string) => /versionName=(\S+)/.exec(await adb(serial, ["shell", "dumpsys", "package", pkg]).catch(() => ""))?.[1];
        // the renderer the emulator chose, which only its own log says: SwiftShader once deadlocked Firefox's display
        const log = join(root, "build", "android-emulator.log");
        e.emulator = {
          image: await prop("ro.build.fingerprint"),
          sdk: await prop("ro.build.version.sdk"),
          screen: (await adb(serial, ["shell", "wm", "size"]).catch(() => "")).trim().split("\n").at(-1),
          density: (await adb(serial, ["shell", "wm", "density"]).catch(() => "")).trim().split("\n").at(-1),
          renderer: existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => /Graphics backend|gles_mode_selected|Graphics Adapter|forcing software|Emulator version/i.test(l)).map((l) => l.replace(/^\w+\s*\|\s*/, "").trim()) : "no build/android-emulator.log",
          chrome: await version("com.android.chrome"),
          firefox: await version("org.mozilla.firefox"),
          keyboard: (await adb(serial, ["shell", "settings", "get", "secure", "default_input_method"]).catch(() => "")).trim(),
        };
      }
    } catch {}
    mkdirSync(RECORDS, { recursive: true });
    writeFileSync(join(RECORDS, "environment.json"), `${JSON.stringify(e, null, 2)}\n`);
    return e;
  })();
}
