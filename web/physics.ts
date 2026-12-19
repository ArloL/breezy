/**
 * A coast keeps this fraction of its velocity each millisecond. Freeform's canvas, measured on an iPhone, coasts
 * about 65 ms × the release velocity, much shorter than a UIScrollView list's 0.998.
 */
export const DECEL = 0.985;
const K = Math.log(DECEL);

/**
 * Edge auto-scroll: a zone wide enough for a thumb, which rests up to 28 pt from the edge it reaches less easily; then a
 * speed that grows ×e every 400 ms, as Freeform's does for its first 0.7 s, up to 600 pt/s at 1.2 s. Freeform instead
 * jumps to 1,330 pt/s by 0.95 s. Speeds in pt/ms.
 */
export const EDGE_ZONE = 32;
const EDGE_MIN = 0.03;
const EDGE_TAU = 400;
const EDGE_MAX = 0.6;

export const decay = (v: number, ms: number) => v * DECEL ** ms;
export const coastOffset = (v: number, ms: number) => (v * (DECEL ** ms - 1)) / K;
export const projection = (v: number) => -v / K;

/** UIKit's rubber band: how far content moves when pulled `x` past its limit, for a dimension `d`. */
export const rubber = (x: number, d: number, c = 0.55) => Math.sign(x) * (1 - 1 / ((Math.abs(x) * c) / d + 1)) * d;

/** Auto-scroll speed in pt/ms for a finger `depth` points from the edge that has stayed in the zone `heldMs`. */
export function edgeSpeed(depth: number, heldMs: number) {
  return depth > EDGE_ZONE ? 0 : Math.min(EDGE_MAX, EDGE_MIN * Math.exp(heldMs / EDGE_TAU));
}

/** The pull that `rubber` stretches to `y`; a `y` the band never reaches, as far as just short of it. */
export function unrubber(y: number, d: number, c = 0.55) {
  const a = Math.min(Math.abs(y), d * 0.999);
  return Math.sign(y) * ((a * d) / ((d - a) * c));
}

// AppKit's coast: the cube root of its speed falls evenly, whatever the speed, where the share it keeps each ms runs from
// 0.990 at 0.3 pt/ms to 0.998 at 9 (the owner's flicks, web/test/physics.test.ts).
export const APPKIT_EASE = 0.00159;

/** How long AppKit's coast from `v` pt/ms takes to rest, in ms. */
export const appkitCoastMs = (v: number) => Math.cbrt(v) / APPKIT_EASE;

/** A coast's speed `t` ms after it left at `v`, at rest after `over`. */
export const eased = (v: number, t: number, over: number) => v * Math.max(0, 1 - t / over) ** 3;

/** How far such a coast has gone. */
export const easedOffset = (v: number, t: number, over: number) => ((v * over) / 4) * (1 - Math.max(0, 1 - t / over) ** 4);
