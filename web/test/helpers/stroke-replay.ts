// Level 2's replay: a stroke as a browser handed it to the page, one capture row's input at a time, through the web core
// on a fake clock, as the page takes a wheel in camera mode (web/main.ts, wheelOnCamera), and the frames that kept.
import { BoardCamera } from "../../board-camera.ts";
import { referenceBoard } from "../../sample.ts";
import { Flight } from "../../flight.ts";
import { FrameRecorder, WheelFrames } from "../../frames.ts";
import { wheelOnCamera, ZOOM_PER_PT } from "../../wheel.ts";
import type { FrameTrack } from "../../flight.ts";

/** How long after a capture's last input the replay runs on: a stroke's rest and its spring. */
const AFTER = 1500;

/** Replays `capture`'s input at its rows' times, 120 frames a second, on the empty reference board where its first
 * row's camera was, and gives the frames the recorder kept. A row's wheel deltas are one wheel event, AppKit's way
 * round as the frames hold them; its magnification one ⌃-wheel step of as much; its place the pointer's. A capture that
 * kept its `wheels` pans by each of them at its own time instead, as the page did: a row sums a frame's, and WheelPan
 * tells momentum and the finger's speed from the events. The capture's `posted`, when its stroke was posted, comes with
 * them on the replay's clock. */
export function replayCapture(capture: FrameTrack, { stage, wide = false }: { stage?: { w: number; h: number }; wide?: boolean } = {}): FrameTrack {
  // the page's reference board, wide as the reference app's for the pans (web/sample.ts)
  const board = referenceBoard(wide ? "?wide" : "");
  const col = (k: string) => capture.fields.indexOf(k), v = (r: (number | null)[], k: string) => (col(k) >= 0 ? r[col(k)] ?? 0 : 0);
  const first = capture.rows[0]!, z0 = v(first, "zoom") || 1;
  const size = stage ?? { w: v(first, "viewW") || 1495, h: v(first, "viewH") || 932 };
  let now = 0, id = 0;
  // a frame's callbacks in the order they asked, as a browser's, one cancelled before its turn skipped
  const frames = new Map<number, (t: number) => void>();
  const timers: { at: number; f: () => void; id: number }[] = [];
  const clock = {
    now: () => now,
    raf: (f: (t: number) => void) => (frames.set(++id, f), id),
    caf: (i: number) => void frames.delete(i),
    setTimer: (f: () => void, ms: number) => (timers.push({ at: now + ms, f, id: ++id }), id),
    clearTimer: (i: unknown) => { const k = timers.findIndex((t) => t.id === i); if (k >= 0) timers.splice(k, 1); },
  };
  const core = new BoardCamera({
    board: () => board, rectOf: () => ({ x: 0, y: 0, w: 0, h: 0 }),
    stage: () => ({ left: 0, top: 0, right: size.w, bottom: size.h }), apply: () => recorder.wake(), rested: () => {}, clock,
  });
  const flight = new Flight({ now: () => now });
  const recorder = new FrameRecorder(flight, {
    cam: () => core.cam, stage: () => size, board: () => core.board(), coverTop: () => false, gridShort: () => 0,
    step: (t) => core.camera.stepNow(t),
  }, { raf: clock.raf, caf: clock.caf, hidden: () => false });
  const wheels = new WheelFrames(recorder, { setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  // opened there, as the page opens its board (web/main.ts)
  core.openAt({ x: -v(first, "camX") * z0, y: -v(first, "camY") * z0, zoom: z0 });
  recorder.wake();

  const t0 = first[0] ?? 0, byEvent = !!capture.wheels?.length;
  const rowAt = (t: number) => capture.rows.findLast((r) => (r[0] ?? 0) <= t) ?? first;
  const inputs = [
    ...capture.rows.filter((r) => (!byEvent && (v(r, "wheelDX") || v(r, "wheelDY"))) || v(r, "magnify")).map((r) => ({ at: (r[0] ?? 0) - t0, r, d: null as number[] | null })),
    ...(capture.wheels ?? []).map(([t, dx, dy]) => ({ at: t - t0, r: rowAt(t), d: [dx, dy] })),
  ].sort((a, b) => a.at - b.at);
  const end = (inputs.at(-1)?.at ?? 0) + AFTER;
  // a frame at each of the capture's, as the browser drew them, and every 8 ms where it drew none, for the replay's own
  // moves: on the grid alone, a large step drawn between its ticks came a frame late, 0.14 of zoom on pinch-out-slow-4
  const drawn = capture.rows.map((r) => (r[0] ?? 0) - t0);
  const grid = Array.from({ length: Math.floor(end / 8) + 1 }, (_, i) => i * 8).filter((g) => !drawn.some((d) => Math.abs(d - g) < 8));
  const ticks = [...new Set([...drawn, ...grid])].filter((u) => u >= 0 && u <= end).sort((a, b) => a - b);
  const due = () => { for (const t of timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at)) (timers.splice(timers.indexOf(t), 1), t.f()); };
  for (let k = 0, j = 0; j < ticks.length; j++) {
    for (; k < inputs.length && inputs[k]!.at <= ticks[j]!; k++) {
      // an event at its own time, as the page took it; a row's at its frame's
      now = Math.max(now, inputs[k]!.at);
      due();
      const { r, d } = inputs[k]!, m = d ? 0 : v(r, "magnify"), at = { clientX: v(r, "px"), clientY: v(r, "py") };
      // one plus a frame's magnification is its steps' product: at −1 or past it no step gives it, and the camera would go NaN
      if (1 + m <= 0) throw new Error(`magnification ${m} at ${inputs[k]!.at} ms: no one ⌃-wheel step zooms by that`);
      // a magnification of m is the ⌃-wheel step wheelAction zooms by 1 + m
      const e = m
        ? { deltaX: 0, deltaY: -Math.log(1 + m) / ZOOM_PER_PT, deltaMode: 0, ctrlKey: true, metaKey: false, ...at }
        : { deltaX: -(d ? d[0]! : v(r, "wheelDX")), deltaY: -(d ? d[1]! : v(r, "wheelDY")), deltaMode: 0, ctrlKey: false, metaKey: false, ...at };
      wheels.take(e);
      wheelOnCamera(core, e);
    }
    now = ticks[j]!;
    due();
    for (const i of [...frames.keys()]) {
      const f = frames.get(i);
      frames.delete(i);
      f?.(now);
    }
  }
  const out = flight.recording().frames ?? { fields: [...Flight.frameFields], rows: [] };
  return capture.posted === undefined ? out : { ...out, posted: capture.posted - t0 };
}
