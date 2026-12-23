// When what a space's gestures hold is let go, as BreezyKit's GestureHolds. A gesture's finish writes its changes to the
// store and pushes them, then lets go, so that others have the push before the release; only the space's latest finish
// lets go, of all but what the gestures open by then hold (#704). Once a second, `sweep` lets go of holds that neither a
// gesture nor a finish explains, as when a finish never ran.

export class GestureHolds {
  latest: Map<string, number>;
  running: Map<string, number>;
  idle: Set<string>;

  constructor() {
    this.latest = new Map();
    this.running = new Map();
    this.idle = new Set();
  }

  /** A gesture of `space` ended or was cancelled: `flush` now, then `sync`, then `release`, which keeps what the gestures
   * still open hold, unless a later finish of the space came meanwhile. */
  async finish(space: string, { flush, sync, release }: { flush: () => void; sync: () => Promise<unknown>; release: () => void }): Promise<void> {
    flush();
    const n = (this.latest.get(space) ?? 0) + 1;
    this.latest.set(space, n);
    this.running.set(space, (this.running.get(space) ?? 0) + 1);
    try {
      await sync();
    } finally {
      this.running.set(space, this.running.get(space)! - 1);
    }
    if (this.latest.get(space) === n) release();
  }

  /** About once a second for each space: lets go when it is `holding` but, on two ticks running, was not `busy` with a
   * gesture and had no finish under way. The second tick leaves room for a gesture that ended just now. */
  sweep(space: string, { holding, busy, release }: { holding: boolean; busy: boolean; release: () => void }) {
    if (!holding || busy || this.running.get(space)) return this.idle.delete(space);
    if (!this.idle.has(space)) return this.idle.add(space);
    this.idle.delete(space);
    release();
  }
}
