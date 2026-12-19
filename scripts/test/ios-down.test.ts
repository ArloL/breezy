// What CoreSimulator's log says of an iPhone that went down, from a Mac's own lines: simctl shutdown, and SIGKILL to its
// launchd_sim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { downs, serviceLines } from "../ios-down.ts";

const now = new Date(2026, 11, 19, 22, 0, 0);
const service = (time: string, what: string) => `Dec 19 ${time} Mac CoreSimulatorService[59144] ${what}`;
const ASKED = [
  service("21:58:14", "<Debug>: Client connected: simctl[89437]"),
  service("21:58:15", "<Debug>: Received request for device E4A98436-7C14-4A1F-B90D-C6E2A19DFC2F from peer simctl[89437]: device_shutdown"),
  service("21:58:15", "<Debug>: Shutdown requested: iPhone 17 (E4A98436-7C14-4A1F-B90D-C6E2A19DFC2F, iOS 27.0, Booted)"),
  "Dec 19 21:58:15 Mac com.apple.CoreSimulator.simctl[89437] <Debug>: Shutdown requested: iPhone 17 (E4A98436-7C14-4A1F-B90D-C6E2A19DFC2F, iOS 27.0, Booted)",
  "\t    state = 4;",
  service("21:58:18", "<Info>: CoreSimulatorService: bound port died, state = 1"),
];
const DIED = [
  service("21:58:58", "<Info>: CoreSimulatorService: bound port died, state = 3"),
  service("21:58:58", "<Debug>: launchd_sim termination or bound port died.  bindPort: 0x43c3 bindPort.valid: YES"),
];

test("a shutdown a command asked for is told from a launchd_sim that died", () => {
  assert.deepEqual(downs(serviceLines([...ASKED, ...DIED].join("\n"), now), now), [
    { at: new Date(2026, 11, 19, 21, 58, 15), why: "simctl[89437] asked for it" },
    { at: new Date(2026, 11, 19, 21, 58, 58), why: "its launchd_sim died in state 3, unasked" },
  ]);
});

test("what is kept is the service's own lines, but for its clients', from this job alone, and no more than asked", () => {
  const lines = serviceLines(ASKED.join("\n"), now);
  assert.deepEqual(lines, [ASKED[1], ASKED[2], ASKED[5]]);
  assert.deepEqual(serviceLines(ASKED.join("\n"), now, 1), [ASKED[5]]);
  const image = ASKED.map((l) => l.replace("Dec 19", "Dec  3"));
  assert.deepEqual(serviceLines(image.join("\n"), now), []);
  // a job over New Year, whose lines carry no year
  const newYear = new Date(2027, 0, 1, 0, 10);
  assert.equal(downs(serviceLines(ASKED.join("\n").replaceAll("Dec 19 21", "Dec 31 23"), newYear), newYear)[0]!.at.getFullYear(), 2026);
});
