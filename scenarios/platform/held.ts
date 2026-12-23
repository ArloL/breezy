// A platform case that does not end: failed at its deadline, with what the machine did meanwhile kept in build/held/.
import { execFile } from "node:child_process";
import { mkdirSync, openSync, closeSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { sampleRunner, timeline, type Line } from "../record.ts";

const run = promisify(execFile);
const root = new URL("../../build/held/", import.meta.url).pathname;

/** What draws a browser's pages on the Mac: WebKit's processes, the other browsers' and WindowServer. */
const DRAWS = 'process CONTAINS "WebKit" OR process == "WindowServer" OR process CONTAINS[c] "firefox" OR process CONTAINS "plugin-container" OR process CONTAINS[c] "chrom"';

/** What `body` gives, within `ms`. Playwright bounds no promise a page is asked for: one case held CI's job to its end,
 * and on another run two WebKits drew no frame for 7 minutes (#479). */
export async function inTime<T>(body: () => Promise<T>, ms = 60_000): Promise<T> {
  const since = new Date(), lines: Line[] = [], stop = sampleRunner(lines), running = body();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((r) => void (timer = setTimeout(r, ms, "late")));
  try {
    if (await Promise.race([running.then(() => "done"), late]) === "done") return await running;
    // what it comes to now is nobody's
    running.catch(() => {});
    throw new Error(`still running after ${ms / 1000} s; what the machine did meanwhile is in ${await keep(since, lines)}`);
  } finally {
    clearTimeout(timer);
    stop();
  }
}

/** Keeps the runner's samples, its processes and, on a Mac, the system's log since `since` in a folder of their own: its path. */
async function keep(since: Date, lines: Line[]): Promise<string> {
  const dir = join(root, `${since.toISOString().slice(0, 19).replace(/:/g, "-")} ${basename(process.argv[1]!, ".test.ts")}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "runner.txt"), `${timeline(lines, +since)}\n`);
  const into = async (file: string, cmd: string, args: string[]) => {
    const out = await run(cmd, args, { timeout: 60_000, maxBuffer: 256 * 2 ** 20 }).catch((e: Error & { stdout?: string }) => ({ stdout: `${e.stdout ?? ""}\n${e.message}` }));
    writeFileSync(join(dir, file), out.stdout);
  };
  await Promise.all([
    // busiest first: -r is macOS's ps, which Linux's reads as its own option and refuses
    into("processes.txt", "ps", process.platform === "darwin" ? ["-Aro", "pid,ppid,state,pcpu,pmem,etime,comm"] : ["-eo", "pid,ppid,state,pcpu,pmem,etime,comm", "--sort=-pcpu"]),
    // by the second, in this machine's time; macOS's log alone
    ...process.platform === "darwin" ? [into("system.log", "log", ["show", "--start", `@${Math.floor(+since / 1000)}`, "--style", "compact", "--info", "--predicate", DRAWS])] : [],
  ]);
  return dir;
}
