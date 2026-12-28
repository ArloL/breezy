import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeRecord, equalRecords } from "../sync/merge.ts";
import { fixture } from "./helpers/fixture.ts";
import type { SyncRecord } from "../sync/records.ts";

test("merges match the shared cases", () => {
  for (const c of fixture("merge.json")) {
    const r = mergeRecord(c.base, c.local, c.incoming);
    assert.deepEqual(r.record, c.record, c.name);
    assert.deepEqual(r.copy, c.copy, c.name);
  }
});

test("records are equal whatever the order of their fields", () => {
  assert.ok(equalRecords({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 }));
  assert.ok(!equalRecords({ a: 1 }, { a: 1, b: 2 }));
  assert.ok(!equalRecords({ a: 1 }, null));
});

test("only a deleted field of exactly true deletes a record", () => {
  const base = { format: 1, kind: "card", board: "B", text: "a", notes: "", color: 1, pos: [0, 0], w: 240, order: "V" };
  const local = { ...base, text: "b" };
  const r = mergeRecord(base, local, { ...base, deleted: 1 } as unknown as SyncRecord);
  assert.equal(r.record.text, "b");
  assert.equal(r.copy, null);
});

test("a space just typed stays as the other's move comes in, and theirs alone makes no copy", () => {
  const base = { kind: "card", text: "x", notes: "", pos: [0, 0] };
  assert.deepEqual(mergeRecord(base, { ...base, text: "x " }, { ...base, pos: [24, 0] }), { record: { ...base, text: "x ", pos: [24, 0] }, copy: null });
  assert.deepEqual(mergeRecord(base, { ...base, text: "x " }, { ...base, text: "theirs" }), { record: { ...base, text: "theirs" }, copy: null });
  assert.deepEqual(mergeRecord(base, { ...base, text: "x one " }, { ...base, text: "x one", pos: [24, 0] }), { record: { ...base, text: "x one ", pos: [24, 0] }, copy: null });
});
