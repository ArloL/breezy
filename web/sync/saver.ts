/** Writes what `save` saves as the task that last called `schedule` ends, or at once on `flush`, also while a write is
 * under way, as a page that goes would take what waited for it: `save` writes in the order called, as IndexedDB's
 * transactions do. A failed write is tried again on the next.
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
  issued: number;
  /** The newest write to have settled. */
  settled: number;
  /** After a save fails. */
  onError: (error: unknown) => void;

  constructor(save: () => unknown) {
    this.save = save;
    this.enabled = true;
    this.dirty = false;
    this.queued = false;
    this.writing = Promise.resolve();
    this.failed = false;
    this.issued = 0;
    this.settled = 0;
    this.onError = () => {};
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
    };
    const saved = new Promise((done) => done(this.save()));
    this.dirty = false;
    const write = saved.then(() => settle(false), (error) => {
      this.dirty = true;
      settle(true);
      this.onError(error);
    });
    this.writing = Promise.all([this.writing, write]).then(() => {});
    return this.writing;
  }
}
