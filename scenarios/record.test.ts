// A device's recording, read into a case's timeline on the wall clock beside the harness's own lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { busiest, flightLines, hottest, logcatLines, makeAgain, tools } from "./record.ts";

test("a recording's entries become timeline lines on the wall clock", () => {
  const r = { schema: 1 as const, origin: 1000, dropped: 0, context: null, entries: [[5, "decision", "reveal", { path: "card" }], [7, "life", "hidden"]] as never };
  assert.deepEqual(flightLines(r, "d0 webkit"), [
    [1005, "d0 webkit app", "decision reveal {\"path\":\"card\"}"],
    [1007, "d0 webkit app", "life hidden"],
  ]);
});

test("entries after a device slept are placed by the wall clock it noted on waking, as its own clock stood still", () => {
  const r = { schema: 1 as const, origin: 1000, dropped: 0, context: null, entries: [[5, "life", "hidden"], [6, "life", "visible", { wall: 60_000 }], [9, "input", "tap"]] as never };
  assert.deepEqual(flightLines(r, "d0").map(([at]) => at), [1005, 60_000, 60_003]);
});

test("no recording gives no lines", () => {
  assert.deepEqual(flightLines(null, "d0 webkit"), []);
});

test("the emulator's log keeps when a process starts, dies or is killed: a panic came as a browser's processes changed", () => {
  const log = [
    "1761628730.120  617  640 I am_proc_start: [0,15347,10166,com.android.chrome:sandboxed_process0,service,{com.android.chrome/x}]",
    "1761628731.500  617  700 I am_proc_died: [0,15205,com.android.chrome:sandboxed_process0,920,17]",
    "1761628731.600  617  700 I am_kill : [0,15063,com.android.chrome,920,empty #17]",
    "1761628731.700  455  455 D some_tag: chatter",
  ].join("\n");
  assert.deepEqual(logcatLines(log, "emulator logcat").map(([at, , what]) => [at, what.split(":")[0]]), [
    [1761628730120, "I am_proc_start"], [1761628731500, "I am_proc_died"], [1761628731600, "I am_kill"],
  ]);
});

test("the emulator's log keeps each touch Chrome asked Android for, and one it did not get, which no page event tells of", () => {
  const log = [
    "1797722315.498  616  1655 D InputManagerService: transferTouchGesture: transferEntireGesture=true",
    "1797722315.498  616  1655 D InputDispatcher: Touch transfer failed because from window is not being touched.",
  ].join("\n");
  assert.deepEqual(logcatLines(log, "d0 android logcat"), [
    [1797722315498, "d0 android logcat", "D InputManagerService: transferTouchGesture: transferEntireGesture=true"],
    [1797722315498, "d0 android logcat", "D InputDispatcher: Touch transfer failed because from window is not being touched."],
  ]);
});

test("a gesture the page missed is made again only where Android refused Chrome a touch of it, and at most twice", () => {
  const refused = "1797722315.498  616  1655 D InputDispatcher: Touch transfer failed because from window is not being touched.";
  const handed = "1797722315.498  616  1655 D InputManagerService: transferTouchGesture: transferEntireGesture=true";
  const since = 1797722315_200;
  assert.match(makeAgain(refused, since, undefined, true, 0)!, /refused/);
  assert.match(makeAgain(refused, since, undefined, true, 1)!, /refused/);
  assert.equal(makeAgain(refused, since, undefined, true, 2), null, "a third time");
  assert.equal(makeAgain(handed, since, undefined, true, 0), null, "no refusal: something else took the touch");
  assert.equal(makeAgain("", since, undefined, true, 0), null, "no log");
  assert.equal(makeAgain(refused, since + 1000, undefined, true, 0), null, "a refusal before the gesture");
  assert.equal(makeAgain(refused, since, undefined, false, 0), null, "a finger still down, or down before it");
});

test("a double tap the page saw one tap of is made again where Chrome asked for the first only once the second was down", () => {
  // of run 50603692473: down at .102 and .204, up at .144 and .245
  const since = 1797756729_102, lifted = 1797756729_144;
  const asked = (at: string) => `         ${at}   618  2336 D InputManagerService: transferTouchGesture: transferEntireGesture=true`;
  const late = [
    asked("1797756729.223"),
    "         1797756729.224   618  2336 I input_cancel: [1b1f571 com.android.chrome/org.chromium.chrome.browser.ChromeTabbedActivity,reason=transferring touch from this window to another window]",
    "         1797756729.233  5444  5444 I view_enqueue_input_event: [Motion - Cancel,com.android.chrome/org.chromium.chrome.browser.ChromeTabbedActivity]",
  ].join("\n");
  // logged only when the windows a finger comes down on are not those of the touch before
  const touched = (at: string) => `         ${at}   618   726 I input_interaction: Interaction with: [1b1f571 com.android.chrome/org.chromium.chrome.browser.ChromeTabbedActivity,PointerEventDispatcher0,[Gesture Monitor] swipe-up,[Gesture Monitor] edge-swipe], on displayId 0`;
  assert.match(makeAgain(late, since, lifted, true, 0)!, /late/);
  assert.match(makeAgain(`${touched("1797756729.103")}\n${late}`, since, lifted, true, 1)!, /late/, "the first tap on another window than the touch before it");
  assert.equal(makeAgain(late, since, lifted, true, 2), null, "a third time");
  assert.equal(makeAgain(late, since, lifted, false, 0), null, "a finger still down, or down before it");
  assert.equal(makeAgain(late, since, undefined, true, 0), null, "a gesture of one touch");
  assert.equal(makeAgain(`${asked("1797756729.106")}\n${late}`, since, lifted, true, 0), null, "each tap asked for in time: something else took it");
  assert.equal(makeAgain(`${touched("1797756729.205")}\n${late}`, since, lifted, true, 0), null, "the first tap on another window than the second");
});

test("the busiest processes by name, added up, as a load says nothing of whose it is", () => {
  const ps = [
    "%CPU COMM",
    " 92.8 /System/Library/Mercury/MercuryPosterExtension",
    " 93.4 /System/Library/Mercury/MercuryPosterExtension",
    " 45.7 /System/Library/mds_stores",
    "  7.2 /Applications/Code.app/Code Helper (Renderer)",
    "  0.4 /usr/sbin/idle",
  ].join("\n");
  assert.equal(busiest(ps), "MercuryPosterExtension 186 %, mds_stores 46 %, Code Helper (Renderer) 7 %");
  assert.equal(busiest(ps, 1), "MercuryPosterExtension 186 %");
});

test("what spins, each process apart, hottest first, for a sample of it", () => {
  const ps = [
    "  PID  %CPU COMM",
    "  101 103.4 /Library/Developer/CoreSimulator/Volumes/iOS/SpringBoard.app/SpringBoard",
    "  102 159.1 /usr/libexec/diagnosticd",
    "  103  60.0 /usr/sbin/a process",
    "  104  90.0 /usr/sbin/fourth",
    "  105  12.0 /usr/sbin/idle",
  ].join("\n");
  assert.deepEqual(hottest(ps), [{ pid: 102, name: "diagnosticd", cpu: 159 }, { pid: 101, name: "SpringBoard", cpu: 103 }, { pid: 104, name: "fourth", cpu: 90 }]);
  assert.deepEqual(hottest("  1 12.0 /sbin/idle"), []);
});

test("the tools under a run, as a new image changes them unasked", async () => {
  const said: Record<string, string> = {
    df: "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 262144000 104857600 157286400 40% /\n",
    xcodebuild: "Xcode 27.0\nBuild version 18A100\n",
    xcrun: "== Runtimes ==\niOS 26.5 (26.5 - 23F77) - com.apple.CoreSimulator.SimRuntime.iOS-26-5\niOS 27.0 (27.0 - 24A434) - com.apple.CoreSimulator.SimRuntime.iOS-27-0\n",
  };
  assert.deepEqual(await tools(async (file) => said[file]!, "darwin"), {
    disk: "150 GB free of 250 GB",
    xcode: "Xcode 27.0, Build version 18A100",
    iosRuntime: "iOS 26.5 (26.5 - 23F77); iOS 27.0 (27.0 - 24A434)",
  });
});

test("a tool that does not answer leaves out only itself, and Linux has no Xcode to ask", async () => {
  const asked: string[] = [];
  const out = await tools(async (file) => {
    asked.push(file);
    if (file === "df") throw new Error("timed out");
    return "";
  }, "linux");
  assert.deepEqual(out, {});
  assert.deepEqual(asked, ["df"]);
});

// a plant's records stay out of the runs' own, which CI uploads (scripts/plants.ts)
test("a failing platform case keeps its record where SCENARIO_RECORDS says", () => {
  const dir = mkdtempSync(join(tmpdir(), "records-"));
  try {
    const held = new URL("platform/held.ts", import.meta.url).href;
    execFileSync(process.execPath, ["--input-type=module", "-e",
      `import { recorded } from ${JSON.stringify(held)}; await recorded({ evaluate: async () => null }, async () => { throw new Error("planted"); }).catch(() => {});`, "planted.test.ts"],
      { env: { ...process.env, SCENARIO_RECORDS: dir }, timeout: 30_000 });
    assert.equal(readdirSync(dir).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only record.ts names the records' folder", () => {
  const here = new URL(".", import.meta.url).pathname;
  const naming = readdirSync(here, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && f !== "record.ts" && f !== "record.test.ts")
    .filter((f) => /build\/scenarios\/?["'`]|["']build["'],\s*["']scenarios["']/.test(readFileSync(join(here, f), "utf8")));
  assert.deepEqual(naming, []);
});
