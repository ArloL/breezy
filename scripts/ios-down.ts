#!/usr/bin/env node
// Why the iOS Simulator's iPhone went down during a job, for the nightly: node scripts/ios-down.ts DIR keeps in DIR what
// CoreSimulator's service wrote, and for an iPhone that went down, what the Mac's log and crash reports said around it.
// Only the service's own file tells a shutdown a command asked for from a launchd_sim that died: the unified log has
// neither. LOGS is that file's folder, if not this Mac's.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export interface Down { at: Date; why: string }

/** A CoreSimulator.log line's time: local, and without its year, so the last one before `now`. */
function when(line: string, now: Date): number {
  const d = new Date(`${line.slice(0, 6)} ${now.getFullYear()} ${line.slice(7, 15)}`);
  if (d.getTime() > now.getTime() + 60_000) d.setFullYear(d.getFullYear() - 1);
  return d.getTime();
}

/** The service's own lines of CoreSimulator.log from the last 2 hours, as a runner's image may come with its own,
 * without its clients coming and going, at most the last `most`. */
export function serviceLines(log: string, now = new Date(), most = 5000): string[] {
  return log.split("\n")
    .filter((l) => / CoreSimulatorService\[\d+\] /.test(l) && !/: (Client (dis)?connected|Developer directory for new|Notification subscription|VolumeManager: SVMDiskIdle)/.test(l)
      && when(l, now) > now.getTime() - 2 * 3600_000)
    .slice(-most);
}

/** When iPhones went down, and who asked. */
export function downs(lines: string[], now = new Date()): Down[] {
  return lines.flatMap((l): Down[] => {
    const asked = / from peer (.+): device_shutdown$/.exec(l);
    if (asked) return [{ at: new Date(when(l, now)), why: `${asked[1]} asked for it` }];
    // 1 is Shutdown and 4 Shutting Down: the end of a shutdown asked for
    const state = /bound port died, state = (\d+)/.exec(l)?.[1];
    return state && state !== "1" && state !== "4" ? [{ at: new Date(when(l, now)), why: `its launchd_sim died in state ${state}, unasked` }] : [];
  });
}

const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace("T", " ");

/** What the Mac's log says around `at` of launchd_sim and of what the kernel killed for memory. */
function macLog(at: Date): string {
  const args = ["show", "--info", "--style", "compact", "--start", local(new Date(at.getTime() - 30_000)), "--end", local(new Date(at.getTime() + 15_000)),
    "--predicate", 'eventMessage CONTAINS "launchd_sim" OR (subsystem == "com.apple.xnu" AND category == "memorystatus" AND eventMessage CONTAINS "killing" AND NOT eventMessage CONTAINS "idle")'];
  try {
    return execFileSync("/usr/bin/log", args, { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 2 ** 20 });
  } catch (e) {
    return `none: ${(e as Error).message.split("\n")[0]}\n`;
  }
}

/** The crash and memory reports written from a minute before `at` to 5 after, at most 20. */
function reports(at: Date): string[] {
  return [join(homedir(), "Library/Logs/DiagnosticReports"), "/Library/Logs/DiagnosticReports"].flatMap((dir) => {
    try {
      return readdirSync(dir).filter((f) => f.endsWith(".ips") && !f.startsWith(".")).map((f) => join(dir, f));
    } catch {
      return [];
    }
  }).filter((f) => {
    const { mtimeMs, size } = statSync(f);
    return size < 4 * 2 ** 20 && mtimeMs > at.getTime() - 60_000 && mtimeMs < at.getTime() + 300_000;
  }).slice(0, 20);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir = "build/scenarios", logs = join(homedir(), "Library/Logs/CoreSimulator")] = process.argv.slice(2);
  mkdirSync(dir, { recursive: true });
  // CoreSimulator starts a new file as one passes some 25 MB
  const lines = serviceLines(["CoreSimulator.prev.log", "CoreSimulator.log"].map((f) => join(logs, f)).filter(existsSync).map((f) => readFileSync(f, "utf8")).join("\n"));
  writeFileSync(join(dir, "CoreSimulatorService.log"), `${lines.join("\n")}\n`);
  const all = downs(lines);
  const said = all.map(({ at, why }) => `an iPhone went down at ${at.toISOString()}: ${why}`);
  console.log(said.join("\n") || `no iPhone went down, by ${lines.length} lines of CoreSimulator's`);
  const last = all.at(-1);
  if (last) {
    const out = join(dir, "iPhone down");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "log.txt"), `${said.join("\n")}\n\n${macLog(last.at)}`);
    for (const f of reports(last.at)) copyFileSync(f, join(out, f.split("/").at(-1)!));
  }
}
