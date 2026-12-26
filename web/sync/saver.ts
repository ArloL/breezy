/** Writes what `save` saves as the task that last called `schedule` ends, or at once on `flush`, also while a write is
 * under way, as a page that goes would take what waited for it: `save` writes in the order called, as IndexedDB's
 * transactions do. A failed write is tried again on the next, and by `again`.
 *
 * Until a write is issued, what it saves counts as `dirty`: Firefox aborts the script that runs as the last tab of a
 * process closes, wherever it is, and runs the listeners after it, which can then save it.
 *
 * Not on a timer: Safari on iOS loses a write the page leaves before, and one issued from `pagehide` never lands. */
export class Saver {
  save: () => unknown;
  enabled: boolean;
  dirty: boolean;
  /** A flush is due when the current task ends. */
  queued: boolean;
  writing: Promise<void>;
  /** Whether the newest write to have settled failed. */
  failed: boolean;
  /** Whether a write issued after one was known to have failed failed too, and none landed since: a single failure is
   * often made good by the next write. */
  stuck: boolean;
  /** The newest write issued by when the first since one landed failed. */
  private failedBy: number | null = null;
  issued: number;
  /** The newest write to have settled. */
  settled: number;
  /** After a save fails, for the first of those in a row. */
  onError: (error: unknown) => void;
  /** After `stuck` changes. */
  onStuck: () => void;

  constructor(save: () => unknown) {
    this.save = save;
    this.enabled = true;
    this.dirty = false;
    this.queued = false;
    this.writing = Promise.resolve();
    this.failed = false;
    this.stuck = false;
    this.issued = 0;
    this.settled = 0;
    this.onError = () => {};
    this.onStuck = () => {};
  }

  schedule(): void {
    this.dirty = true;
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.flush();
    });
  }

  flush(): Promise<void> {
    if (!this.dirty || !this.enabled) return this.writing;
    const n = ++this.issued;
    const settle = (failed: boolean) => {
      if (n < this.settled) return;
      this.settled = n;
      this.failed = failed;
      const stuck = failed && (this.stuck || (this.failedBy !== null && n > this.failedBy));
      this.failedBy = failed ? this.failedBy ?? this.issued : null;
      if (stuck === this.stuck) return;
      this.stuck = stuck;
      this.onStuck();
    };
    const saved = new Promise((done) => done(this.save()));
    this.dirty = false;
    const write = saved.then(() => settle(false), (error) => {
      this.dirty = true;
      const first = this.failedBy === null;
      settle(true);
      if (first) this.onError(error);
    });
    this.writing = Promise.all([this.writing, write]).then(() => {});
    return this.writing;
  }

  /** Tries what failed again, unless a write is under way. */
  again(): void {
    if (this.failed && this.settled === this.issued) void this.flush();
  }
}
