import { DOTS_FROM } from "../grid.ts";
import { GRID } from "../rules.ts";
import type { Cam, Point, Rect } from "../types.ts";

export interface Layout {
  width: number;
  height: number;
  world: string;
  /** The pattern's tile, a dot at its centre; 0 draws none. Whole points: Safari rounds it to a pixel and a 64th of a
   * point, which adds up over the board. */
  gridSize: number;
  /** Takes the tile to the grid's cell at the zoom. */
  gridScale: number;
  gridOffset: [number, number];
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
/** To a thousandth of a point: a tiny offset printed raw, as 1e-9, is not a length CSS reads. */
export const px = (n: number) => `${+n.toFixed(3)}px`;

export function layoutOf(board: Rect, zoom: number, client: { w: number; h: number }): Layout {
  const cell = GRID * zoom, gridSize = zoom < DOTS_FROM ? 0 : Math.round(cell), gridScale = gridSize ? cell / gridSize : 1, ox = -board.x * zoom, oy = -board.y * zoom;
  return {
    width: Math.max(board.w * zoom, client.w + 1),
    height: Math.max(board.h * zoom, client.h + 1),
    world: `translate(${px(ox)}, ${px(oy)}) scale(${zoom})`,
    gridSize,
    gridScale,
    gridOffset: [mod(ox, cell) / gridScale, mod(oy, cell) / gridScale],
  };
}

export const scrollOf = (cam: Cam, board: Rect): Point => ({ x: -cam.x - board.x * cam.zoom, y: -cam.y - board.y * cam.zoom });

export const camOf = (scroll: Point, board: Rect, zoom: number): Cam => ({ x: -scroll.x - board.x * zoom, y: -scroll.y - board.y * zoom, zoom });

export const isEcho = (at: Point, written: Point) => Math.abs(at.x - written.x) < 1 && Math.abs(at.y - written.y) < 1;

export function pinchTransform(anchor: Point, board: Rect, z0: number, z: number, mid: Point, scroll: Point): string {
  const s = z / z0, qx = (anchor.x - board.x) * z0, qy = (anchor.y - board.y) * z0;
  return `translate(${px(mid.x - qx * s + scroll.x)}, ${px(mid.y - qy * s + scroll.y)}) scale(${s})`;
}

export const pinchCamera = (anchor: Point, z: number, mid: Point): Cam => ({ x: mid.x - anchor.x * z, y: mid.y - anchor.y * z, zoom: z });
