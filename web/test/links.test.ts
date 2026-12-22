import { test } from "node:test";
import assert from "node:assert/strict";
import { links, openLink } from "../links.ts";
import { fixture } from "./helpers/fixture.ts";

test("addresses are found as the shared cases have them", () => {
  for (const c of fixture("links.json")) assert.deepEqual(links(c.text).map((l) => [c.text.slice(l.start, l.end), l.url]), c.links, c.text);
});

test("an address with many closing brackets is found at once", () => {
  // 40,000 took 11 s with the brackets counted again for each one dropped, and a few ms without: far enough apart for any machine
  const text = "https://example.org/(a)" + ")".repeat(40_000), t0 = performance.now(), [link] = links(text), ms = performance.now() - t0;
  assert.equal(link!.url, "https://example.org/(a)");
  assert.ok(ms < 2000, `${ms} ms`);
});

test("only http and https open, in a tab that knows nothing of this one", (t) => {
  const opened: unknown[][] = [];
  Object.assign(globalThis, { open: (...a: unknown[]) => void opened.push(a) });
  t.after(() => Reflect.deleteProperty(globalThis, "open"));
  for (const url of ["javascript:alert(1)", "javascript://example.org/%0aalert(1)", "ftp://example.org", "file:///etc/passwd", "data:text/html,a", "/a", "https://", ""]) openLink(url);
  assert.deepEqual(opened, []);
  openLink("https://example.org/a");
  assert.deepEqual(opened, [["https://example.org/a", "_blank", "noopener,noreferrer"]]);
});
