// A launch whose storage never answers is made again, and then says so, as Chrome on Android twice left the app on an
// empty board list (#419).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Flight } from "../flight.ts";
import { orSilent, SILENT_S } from "../silence.ts";
import { Spaces } from "../sync/spaces.ts";
import { MemoryStorage } from "./helpers/storage.ts";

/** A launch from storage that holds its answers until `answer`, and what it did meanwhile. */
function launch(t: TestContext, { opened = false, again = false } = {}) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const storage = new MemoryStorage({ local: null, me: { device: "AAAAAAAAAAAAAAAAAAAAAA", name: "Ann" } });
  let answer!: () => void, fail!: (e: Error) => void;
  storage.silent = new Promise<void>((resolve, reject) => ([answer, fail] = [resolve, reject]));
  const seen: string[] = [];
  let now = 0;
  const flight = new Flight({ now: () => now });
  const spaces = orSilent(Spaces.open(storage), { flight, opened: () => opened, again, reload: () => seen.push("reload"), say: () => seen.push("say"), unsay: () => seen.push("unsay") });
  const pass = (s: number) => {
    now += s * 1000;
    t.mock.timers.tick(s * 1000);
  };
  return { spaces, seen, pass, answer, fail, decisions: () => flight.recording().entries.map(([, kind, what, data]) => [kind, what, data]) };
}

test("a database that does not open in some seconds loads the page again, and says nothing", (t) => {
  const l = launch(t);
  l.pass(SILENT_S - 1);
  assert.deepEqual(l.seen, []);
  l.pass(60);
  assert.deepEqual(l.seen, ["reload"]);
  assert.deepEqual(l.decisions(), [["decision", "storage silent", { opened: false, again: false }]]);
});

test("storage still silent in the page loaded again is said and recorded, once", (t) => {
  const l = launch(t, { again: true });
  l.pass(SILENT_S - 1);
  assert.deepEqual(l.seen, []);
  l.pass(1);
  assert.deepEqual(l.seen, ["say"]);
  assert.deepEqual(l.decisions(), [["decision", "storage silent", { opened: false, again: true }]]);
  l.pass(60);
  assert.deepEqual(l.seen, ["say"]);
});

test("storage that answers late takes the words back, and the launch goes on with its boards", async (t) => {
  const l = launch(t, { opened: true });
  l.pass(SILENT_S + 7);
  l.answer();
  assert.equal((await l.spaces).me.name, "Ann");
  assert.deepEqual(l.seen, ["say", "unsay"]);
  assert.deepEqual(l.decisions(), [["decision", "storage silent", { opened: true, again: false }], ["decision", "storage answered late", undefined]]);
  l.pass(60);
  assert.deepEqual(l.seen, ["say", "unsay"]);
});

test("storage that fails late takes the words back too, and the failure goes on", async (t) => {
  const l = launch(t, { again: true });
  l.pass(SILENT_S);
  l.fail(new Error("gone"));
  await assert.rejects(l.spaces, /gone/);
  assert.deepEqual(l.seen, ["say", "unsay"]);
});

test("a launch whose storage answers says and records nothing", async (t) => {
  const l = launch(t);
  l.pass(1);
  l.answer();
  await l.spaces;
  l.pass(60);
  assert.deepEqual([l.seen, l.decisions()], [[], []]);
});
