import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { broadcastArgs, imeListed } from "./harness.ts";
import { inTime } from "./held.ts";

test("a broadcast quotes each extra for the device's shell", () => {
  assert.deepEqual(broadcastArgs("commit", { text: "hello world" }),
    ["shell", "am", "broadcast", "-a", "de.k5d.breezy.ime.OP", "--es", "op", "'commit'", "--es", "text", "'hello world'"]);
  assert.deepEqual(broadcastArgs("commit", { text: "it's" }).at(-1), "'it'\\''s'");
  assert.deepEqual(broadcastArgs("region", { start: 3, end: 9 }).slice(-6), ["--ei", "start", "3", "--ei", "end", "9"]);
});

test("an input method is waited for until Android lists it, and no longer than the deadline", async () => {
  let asked = 0;
  const list = () => `com.google.android.inputmethod.latin/.LatinIME\n${++asked < 3 ? "" : "de.k5d.breezy.ime/.Ime\n"}`;
  await imeListed(list, "de.k5d.breezy.ime/.Ime", 5000);
  assert.equal(asked, 3);
  await assert.rejects(imeListed(() => "", "de.k5d.breezy.ime/.Ime", 20), /did not list the input method de\.k5d\.breezy\.ime\/\.Ime in 20 ms/);
});

/** Puts `line` in the Mac's log from a process named as a browser's: on a quiet Mac no real one logs for seconds. */
function logAsBrowser(line: string) {
  const dir = mkdtempSync(join(tmpdir(), "breezy-log-")), logger = join(dir, "chrom-logger");
  copyFileSync("/usr/bin/logger", logger);
  // macOS kills a copy that still has Apple's signature
  execFileSync("codesign", ["--force", "--sign", "-", logger], { stdio: "pipe" });
  execFileSync(logger, [line]);
  rmSync(dir, { recursive: true });
}

test("a case that never ends fails at its deadline, what the machine did meanwhile kept", async () => {
  assert.equal(await inTime(async () => 3, 1000), 3);
  await assert.rejects(inTime(() => Promise.reject(new Error("the case's own")), 1000), /the case's own/);
  let dir = "";
  const began = Math.floor(Date.now() / 1000) * 1000;
  await assert.rejects(inTime(() => (process.platform === "darwin" && logAsBrowser("drawn by the case"), new Promise(() => {})), 2500), (e: Error) => {
    dir = /^still running after 2\.5 s; what the machine did meanwhile is in (.*)$/.exec(e.message)?.[1] ?? "";
    return dir !== "";
  });
  const kept = (file: string) => readFileSync(join(dir, file), "utf8");
  assert.match(kept("runner.txt"), /runner {2}load [\d.]+ of \d+ CPUs/);
  assert.match(kept("processes.txt"), /\bnode\b/);
  if (process.platform === "darwin") {
    // The line itself can reach the log later than the read (#568), so any line of the window will do: ours or another process's
    const lines = kept("system.log").split("\n").filter((l) => /^\d{4}-\d\d-\d\d /.test(l));
    assert.ok(lines.length > 0, "the kept system.log has no line from the deadline's window");
    assert.ok(lines.every((l) => +new Date(l.slice(0, 23).replace(" ", "T")) >= began), "the kept system.log has a line from before the window");
  }
  rmSync(dir, { recursive: true });
});
