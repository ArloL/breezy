import { test } from "node:test";
import assert from "node:assert/strict";
import { links, openLink } from "../links.ts";
import { fixture } from "./helpers/fixture.ts";

test("addresses are found as the shared cases have them", () => {
  for (const c of fixture("links.json")) assert.deepEqual(links(c.text).map((l) => [c.text.slice(l.start, l.end), l.url]), c.links, c.text);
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
