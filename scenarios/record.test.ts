// A device's recording, read into a case's timeline on the wall clock beside the harness's own lines.
import { test } from "node:test";
import assert from "node:assert/strict";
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

test("the emulator's log keeps a touch Android did not hand on to Chrome's page, which no page event tells of", () => {
  const log = [
    "1797722315.498  616  1655 D InputManagerService: transferTouchGesture: transferEntireGesture=true",
    "1797722315.498  616  1655 D InputDispatcher: Touch transfer failed because from window is not being touched.",
  ].join("\n");
  assert.deepEqual(logcatLines(log, "d0 android logcat"), [
    [1797722315498, "d0 android logcat", "D InputDispatcher: Touch transfer failed because from window is not being touched."],
  ]);
});

test("a gesture the page missed is made again only where Android refused Chrome a touch of it, and at most twice", () => {
  const refused = "1797722315.498  616  1655 D InputDispatcher: Touch transfer failed because from window is not being touched.";
  const handed = "1797722315.498  616  1655 D InputManagerService: transferTouchGesture: transferEntireGesture=true";
  const since = 1797722315_200;
  assert.equal(makeAgain(refused, since, true, 0), true);
  assert.equal(makeAgain(refused, since, true, 1), true);
  assert.equal(makeAgain(refused, since, true, 2), false, "a third time");
  assert.equal(makeAgain(handed, since, true, 0), false, "no refusal: something else took the touch");
  assert.equal(makeAgain("", since, true, 0), false, "no log");
  assert.equal(makeAgain(refused, since + 1000, true, 0), false, "a refusal before the gesture");
  assert.equal(makeAgain(refused, since, false, 0), false, "a finger still down, or down before it");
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
