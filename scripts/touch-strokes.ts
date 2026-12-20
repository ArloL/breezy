// The touch strokes the iPhone's web app is held to UIKit by (scripts/uikit-fixture.ts): made here, not recorded from a
// hand, each the same for both. A finger eases in and out as a hand does, its touches 120 a second, and a flick lifts
// at full speed. In points of an iPhone 13 mini's view in Safari, the board's 40,032 points a side (web/sample.ts, ?wide).
import type { Cam, Point } from "../web/types.ts";

export interface TouchStroke {
  /** The zoom and the world point at the view's top left as it begins, the world's origin at the board's centre. */
  start: { zoom: number; x: number; y: number };
  /** As sim-finger's `frames`: ms after the one before, and every finger on the glass, in view points. */
  frames: [number, [number, "down" | "move" | "up" | "still", number, number][]][];
}

const HZ = 120, HALF = 20016;
/** How far along a move is at share `u` of its time: at rest at both ends, or with `lift` at full speed at its end. */
const ease = (u: number) => u * u * (3 - 2 * u), lift = (u: number) => u * u;
type At = (u: number) => Point[];

/** A stroke of `parts`, each its ms and where every finger is at share u of it; the fingers come down where the first
 * begins and lift where the last ends. A part with fewer fingers than the one before lifts the rest. */
function stroke(start: TouchStroke["start"], ...parts: [number, At][]): TouchStroke {
  const frames: TouchStroke["frames"] = [[0, parts[0]![1](0).map((p, i) => [i, "down", p.x, p.y])]];
  let last = parts[0]![1](0);
  for (const [ms, at] of parts) {
    const n = Math.max(1, Math.round((ms * HZ) / 1000)), first = at(0);
    if (first.length < last.length) frames.push([1000 / HZ, last.map((p, i) => [i, i < first.length ? "still" : "up", p.x, p.y])]);
    for (let k = 1; k <= n; k++) frames.push([ms / n, at(k / n).map((p, i) => [i, "move", p.x, p.y])]);
    last = at(1);
  }
  frames.push([1000 / HZ, last.map((p, i) => [i, "up", p.x, p.y])]);
  return { start, frames };
}

const line = (a: Point, b: Point, how = ease): At => (u) => [{ x: a.x + (b.x - a.x) * how(u), y: a.y + (b.y - a.y) * how(u) }];
const rest = (...p: Point[]): At => () => p;
/** Two fingers on a slant about `c`, `d` points apart: from `d0` to `d1`, their middle going from `c0` to `c1`. */
const pinch = (d0: number, d1: number, c0: Point, c1 = c0, how = ease): At => (u) => {
  // by its logarithm, as a hand's spread doubles in as long as it halves
  const d = d0 * (d1 / d0) ** how(u), x = c0.x + (c1.x - c0.x) * how(u), y = c0.y + (c1.y - c0.y) * how(u);
  return [{ x: x - d * 0.3, y: y + d * 0.4 }, { x: x + d * 0.3, y: y - d * 0.4 }];
};
const centre = (zoom = 1) => ({ zoom, x: 0, y: 0 }), leftEdge = (by: number) => ({ zoom: 1, x: -HALF + by, y: 0 });
const p = (x: number, y: number) => ({ x, y }), mid = p(187, 320);

export const STROKES: Record<string, TouchStroke> = {
  "pan-slow": stroke(centre(), [1400, line(p(187, 200), p(187, 420))], [250, rest(p(187, 420))]),
  "pan-straight": stroke(centre(), [450, line(p(187, 460), p(187, 180))], [150, rest(p(187, 180))]),
  "pan-diagonal": stroke(centre(), [600, line(p(300, 460), p(90, 190))], [150, rest(p(90, 190))]),
  "pan-turn": stroke(centre(), [400, line(p(187, 420), p(187, 220))], [400, line(p(187, 220), p(60, 260))], [150, rest(p(60, 260))]),
  "flick-slow": stroke(centre(), [260, line(p(187, 420), p(187, 320), lift)]),
  "flick-fast": stroke(centre(), [160, line(p(187, 480), p(187, 260), lift)]),
  "flick-diagonal": stroke(centre(), [200, line(p(280, 440), p(120, 260), lift)]),
  "flick-caught": stroke(centre(), [160, line(p(187, 480), p(187, 260), lift)]),
  "edge-hold": stroke(leftEdge(40), [600, line(p(80, 320), p(320, 320))], [700, rest(p(320, 320))]),
  "edge-release": stroke(leftEdge(40), [300, line(p(80, 320), p(280, 320), lift)]),
  "edge-flick": stroke(leftEdge(300), [160, line(p(80, 320), p(260, 320), lift)]),
  "pinch-in-limits": stroke(centre(), [500, pinch(120, 190, mid)], [200, rest(...pinch(190, 190, mid)(0))]),
  "pinch-pan": stroke(centre(), [600, pinch(120, 180, p(150, 260), p(230, 400))], [200, rest(...pinch(180, 180, p(230, 400))(0))]),
  "pinch-past-max": stroke(centre(), [700, pinch(70, 330, mid)], [500, rest(...pinch(330, 330, mid)(0))]),
  "pinch-past-min": stroke(centre(0.5), [700, pinch(330, 70, mid)], [500, rest(...pinch(70, 70, mid)(0))]),
  "pinch-max-mid-band": stroke(centre(), [350, pinch(70, 320, mid, mid, lift)]),
  "pinch-min-mid-band": stroke(centre(0.5), [350, pinch(330, 80, mid, mid, lift)]),
  "pinch-corner": stroke({ zoom: 1, x: -HALF, y: -HALF }, [600, pinch(300, 150, mid)], [300, rest(...pinch(150, 150, mid)(0))]),
  "pinch-finger-left": stroke(centre(), [400, pinch(120, 190, mid)], [150, rest(...pinch(190, 190, mid)(0))],
    [400, line(pinch(190, 190, mid)(0)[0]!, p(130, 250))], [150, rest(p(130, 250))]),
};
// a second touch stops the coast
STROKES["flick-caught"]!.frames.push([250, [[0, "down", 187, 400]]], [400, [[0, "up", 187, 400]]]);

/** The web's camera for a stroke's start, as ?reference= takes it. */
export const camOf = ({ zoom, x, y }: TouchStroke["start"]): Cam => ({ x: -x * zoom, y: -y * zoom, zoom });

/** A run stalled longer than this, two frames and a half, is made again, up to 8 times, and scored only if it was not. */
export const STALLED = 42;
