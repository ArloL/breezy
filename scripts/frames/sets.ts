// The owner's recorded strokes come in sets, each with AppKit's own recording and replay of every stroke: the 41 pinches
// of 2026-11-24 (fixtures/mac-pinch) and the 16 pans of 2026-11-26 (fixtures/mac-pans), whose captures in a browser are
// the builds named pans-<commit>; and the 22 strokes past a board's edge of 2026-11-10 (fixtures/mac-edges), edges-<commit>.
import { REPLAYED, track } from "./check.ts";
import { pathGap } from "./gaps.ts";

/** The set a capture build's strokes belong to: its fixtures' folder, with reference/ and reference-replay/ in it. */
export const setOf = (fixtures: string, build: string) => `${fixtures}${build.startsWith("pans-") ? "mac-pans" : build.startsWith("edges-") ? "mac-edges" : "mac-pinch"}/`;

/** Recorded while the reference app's scrolls kept to the axis they began on (#327), and replayed into one whose axes are
 * free: its replays, from AppKit or the Mac app, end 166 pt from the owner's and within 13 of each other. */
export const LOCKED = new Set(["pinch-pan-13"]);

/** Whether a browser hands a page `stroke`, or AppKit's curve is not to be asked of the web: a two-finger double tap gives
 * a page nothing in Firefox and Safari, and in Chrome one ⌃-wheel of no delta, which no capture holds (E9 in
 * docs/platform-expectations.md). */
export const handed = (stroke: string) => !stroke.startsWith("double-tap-");

/** A stroke's own path tolerance: twice how far AppKit's replay of it travelled otherwise than the owner's recording, as a
 * flick's coast replays up to 12 % short, and never under REPLAYED.path. */
export function pathTolerance(set: string, stroke: string): number {
  if (LOCKED.has(stroke)) return REPLAYED.path;
  return Math.max(REPLAYED.path, 2 * pathGap(track(`${set}reference-replay/${stroke}.json`), track(`${set}reference/${stroke}.json`)));
}
