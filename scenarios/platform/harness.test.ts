import { test } from "node:test";
import assert from "node:assert/strict";
import { broadcastArgs, imeListed } from "./harness.ts";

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
