import { test } from "node:test";
import assert from "node:assert/strict";
import { Saver } from "../sync/saver.ts";

test("what a task schedules is written once, as the task ends rather than on a timer", async () => {
  let saves = 0;
  const s = new Saver(async () => saves++);
  s.schedule();
  s.schedule();
  assert.equal(saves, 0);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(saves, 1);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(saves, 1);
});

test("what is scheduled during a write is written at once, as the page may go before that write is done", async () => {
  const done: (() => void)[] = [];
  let saves = 0;
  const s = new Saver(() => {
    saves++;
    return new Promise<void>((r) => done.push(r));
  });
  s.schedule();
  await new Promise((r) => setTimeout(r, 0));
  s.schedule();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(saves, 2);
  let written = false;
  void s.flush().then(() => (written = true));
  done[1]!();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(written, false, "the first is still under way");
  done[0]!();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(written, true);
});

test("flush writes at once what is waiting", async () => {
  let saves = 0;
  const s = new Saver(async () => saves++);
  s.schedule();
  await s.flush();
  assert.equal(saves, 1);
  await s.flush();
  assert.equal(saves, 1);
});

test("a disabled saver writes nothing", async () => {
  let saves = 0;
  const s = new Saver(async () => saves++);
  s.enabled = false;
  s.schedule();
  await s.flush();
  assert.equal(saves, 0);
});

test("a failed save is reported, and tried again on the next flush", async () => {
  let fail = true;
  const errors: string[] = [];
  const s = new Saver(async () => {
    if (fail) throw new Error("closed");
  });
  s.onError = (error) => errors.push((error as Error).message);
  s.schedule();
  await s.flush();
  assert.deepEqual(errors, ["closed"]);
  assert.equal(s.failed, true);
  fail = false;
  await s.flush();
  assert.equal(s.failed, false);
  assert.deepEqual(errors, ["closed"]);
});

/** A saver whose writes settle when the test says, in any order. */
function held() {
  const writes: { land(): void; fail(): void }[] = [];
  const s = new Saver(() => new Promise<void>((land, reject) => writes.push({ land, fail: () => reject(new Error("closed")) })));
  const write = async () => {
    s.schedule();
    await new Promise((r) => setTimeout(r, 0));
  };
  const settle = async (n: number, how: "land" | "fail") => {
    writes[n]![how]();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { s, write, settle };
}

test("a write that lands late leaves failed set by a newer one", async () => {
  const { s, write, settle } = held();
  await write();
  await write();
  await settle(1, "fail");
  await settle(0, "land");
  assert.equal(s.failed, true);
  assert.equal(s.dirty, true);
});

test("a write that fails late does not set failed after a newer one landed", async () => {
  const { s, write, settle } = held();
  await write();
  await write();
  await settle(1, "land");
  await settle(0, "fail");
  assert.equal(s.failed, false);
});

test("failed follows the newest write to have settled, while a newer one is under way", async () => {
  const { s, write, settle } = held();
  await write();
  await write();
  await write();
  await settle(1, "fail");
  assert.equal(s.failed, true);
  await settle(0, "land");
  assert.equal(s.failed, true);
  await settle(2, "land");
  assert.equal(s.failed, false);
});

test("until a write is issued, what it saves counts as unsaved: Firefox aborts the script that runs as a tab closes", () => {
  const before: boolean[] = [];
  const s = new Saver(() => (before.push(s.dirty), Promise.resolve()));
  s.dirty = true;
  s.flush();
  assert.deepEqual([before, s.dirty], [[true], false]);
});

test("writes that failed together don't make a saver stuck, one begun after they did does, and the next to land ends it", async () => {
  const { s, write, settle } = held();
  const told: boolean[] = [], errors: unknown[] = [];
  s.onStuck = () => told.push(s.stuck);
  s.onError = (error) => errors.push(error);
  await write();
  await write();
  await settle(0, "fail");
  await settle(1, "fail");
  assert.equal(s.stuck, false);
  await write();
  await settle(2, "fail");
  await write();
  await settle(3, "fail");
  assert.equal(s.stuck, true);
  assert.equal(errors.length, 1, "reported once");
  await write();
  await settle(4, "land");
  assert.deepEqual([s.stuck, told], [false, [true, false]]);
});

test("what failed is tried again when asked, not while a write is under way", async () => {
  const { s, write, settle } = held();
  await write();
  s.again();
  assert.equal(s.issued, 1, "nothing failed");
  await settle(0, "fail");
  s.again();
  s.again();
  assert.equal(s.issued, 2);
  await settle(1, "land");
  s.again();
  assert.deepEqual([s.issued, s.dirty], [2, false]);
});
