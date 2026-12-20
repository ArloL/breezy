// Where the Firefox replays put a reference stroke: the board under the fingers as AppKit's and the Mac app's replays
// put it (Breezy/Support/Replay.swift), and the events moved from the reference's view onto the page's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeSpread, missed, offsetOf, posterStale, postedAt, startCam, strokeOf, wheelsOf } from "../web-fixture.ts";

test("startCam places a stroke as Replay.swift does", () => {
  // 100, 50 pt from where a view centred on the reference's 40,032 pt board would begin, at 100 %: as far from the
  // empty board's centre, at 0, 0, with the page's view the reference's 1495 × 932
  const centred = startCam({ start: [1, 20016 - 1495 / 2 + 100, 20016 - 932 / 2 + 50] });
  assert.deepEqual(centred, { x: 1495 / 2 - 100, y: 932 / 2 - 50, zoom: 1 });
  // a pinch at the corner: from the board's top left, 1,194 pt out from its content, at 50 %
  const corner = startCam({ start: [0.5, 30, 40], context: { name: "pinch-corner" } });
  assert.deepEqual(corner, { x: (1194 - 30) * 0.5, y: (1194 - 40) * 0.5, zoom: 0.5 });
  // as a stroke at an edge, whose reference board is 2,388 pt too
  assert.deepEqual(startCam({ start: [1, 30, 1436], context: { name: "edge-corner" } }), { x: 1194 - 30, y: 1194 - 1436, zoom: 1 });
});

test("the offset maps the reference's view onto the page's", () => {
  // the reference's window at 0, 33, 1512 × 981, its view the bottom 949 pt; the page's content at 0, 118 on screen
  assert.deepEqual(offsetOf([0, 33, 1512, 981], { x: 0, y: 118 }), { dx: 0, dy: 53 });
  assert.deepEqual(offsetOf([200, 100, 1512, 981], { x: 10, y: 140 }), { dx: -190, dy: 8 });
});

test("a capture keeps the stroke, from the frame before it began, not the page's setup", () => {
  const fields = ["t", "zoom"], rows = [[0, 0.5], [40, 0.5], [90, 0.5], [120, 0.6], [200, 0.7]];
  assert.deepEqual(strokeOf({ fields, rows }, 100).rows, [[90, 0.5], [120, 0.6], [200, 0.7]]);
  // nothing before: all of it
  assert.deepEqual(strokeOf({ fields, rows }, -5).rows, rows);
});

test("a stroke whose scrolls or pinches reached no frame is a failed replay; a double tap no page sees is not", () => {
  const fields = ["t", "wheelDY", "magnify", "gesture"];
  const loaded = { fields, rows: [[0, 0, 0, 0], [13, 0, 0, 0]] };
  assert.equal(missed(loaded, 100, "posted 87 of 87: gesture 8=87, magnification -2.16"), true);
  assert.equal(missed(loaded, 100, "posted 96 of 96: scroll moved=96 scroll=96, magnification 0.0"), true);
  assert.equal(missed(loaded, 100, "posted 1 of 1: gesture 22=1, magnification 0.0"), false);
  // double-tap-10's fingers resting and lifting between its taps: scrolls in phase only, which no browser hands a page
  assert.equal(missed(loaded, 100, "posted 5 of 5: gesture 22=1 scroll=4, magnification 0.0"), false);
  const pinched = { fields, rows: [[0, 0, 0, 0], [120, 0, -0.1, 1]] };
  assert.equal(missed(pinched, 100, "posted 87 of 87: gesture 8=87, magnification -2.16"), false);
});

test("a capture keeps when its first moving scroll was posted, on the page's clock", () => {
  assert.equal(postedAt("posted 96 of 96: scroll moved=90 scroll=96, magnification 0.0, first move at 1764530001234.5, late by 0.4 ms", 1764530000000), 1234.5);
  // a pinch posts no scroll that moves, and a poster built before it said so says nothing
  assert.equal(postedAt("posted 87 of 87: gesture 8=87, magnification -2.16, first move at 0.0, late by 0.3 ms", 1764530000000), undefined);
  assert.equal(postedAt("posted 96 of 96: scroll moved=96 scroll=96, magnification 0.0", 1764530000000), undefined);
});

test("a run's spreads join those of strokes it did not replay", () => {
  assert.deepEqual(mergeSpread({ a: 0.1, b: 0.2 }, { b: 0.05, c: 0.3 }), { a: 0.1, b: 0.05, c: 0.3 });
});

test("a capture keeps each wheel event the page panned by, on the rows' clock, from its wheel streams", () => {
  const stream = { at: 700.5, from: [0, 0, 1], limits: [0, 0, 0, 0], stage: [1495, 932], events: [[0, -3, 1, 3, -1], [8, -5, 0, 8, -1]], bounced: [] };
  assert.deepEqual(wheelsOf([[700.5, "input", "wheel", stream], [705, "decision", "sight broken", {}]]), [[700.5, -3, 1], [708.5, -5, 0]]);
});

test("a poster built before its source last changed is built again, as one kept from before the warm-up posted cold", () => {
  // #400's pans were captured with a build/post-stroke older than d57164c: it printed no "first move at", so the captures
  // kept no `posted`, and it sent each stroke's first events late and at once, pan-flick-2's first 168 pt in one event
  const dir = mkdtempSync(join(tmpdir(), "poster-")), source = join(dir, "post-stroke.swift"), binary = join(dir, "post-stroke");
  writeFileSync(source, "// the poster");
  assert.equal(posterStale(binary, source), true, "no binary yet");
  writeFileSync(binary, "");
  utimesSync(source, new Date("2026-11-30T12:00:00Z"), new Date("2026-11-30T12:00:00Z"));
  utimesSync(binary, new Date("2026-11-26T12:00:00Z"), new Date("2026-11-26T12:00:00Z"));
  assert.equal(posterStale(binary, source), true, "built before the source changed");
  utimesSync(binary, new Date("2026-12-01T12:00:00Z"), new Date("2026-12-01T12:00:00Z"));
  assert.equal(posterStale(binary, source), false, "built since");
});
