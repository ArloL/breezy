// The groups' states in IndexedDB, a key each.

let opened: Promise<IDBDatabase> | null = null, connection: IDBDatabase | null = null;

/** The open database; reopened after WebKit drops the connection, as iOS may while the app is suspended. */
function db(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("breezy", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("state");
    r.onsuccess = () => {
      const d = r.result;
      d.onclose = d.onversionchange = () => forget(d);
      connection = d;
      resolve(d);
    };
    r.onerror = () => reject(r.error);
  }).catch((error) => {
    opened = null;
    throw error;
  });
  return opened;
}

/** Whether the database has opened: an answer still missing is then a transaction's. */
export const isOpen = () => connection !== null;

function forget(d: IDBDatabase): void {
  d.close();
  if (connection === d) connection = opened = null;
}

/** `request` in a transaction of the database, before this returns where it is open; a failure lets the next call reopen
 * it. */
async function attempt<T>(request: (d: IDBDatabase) => Promise<T>): Promise<T> {
  const d = connection ?? await db();
  try {
    return await request(d);
  } catch (error) {
    forget(d);
    throw error;
  }
}

/** Every key's value but the turns: `local`, `space:<id>`, `server`, and `space` from before spaces. */
export function loadAll(): Promise<{ [key: string]: unknown }> {
  return attempt((d) => new Promise((resolve, reject) => {
    const out: { [key: string]: unknown } = {};
    const q = d.transaction("state").objectStore("state").openCursor();
    q.onsuccess = () => {
      const c = q.result;
      if (!c) return resolve(out);
      // past them all at once, however many
      if (String(c.key).startsWith(TURN)) return c.continue(`${TURN}\uffff`);
      out[c.key as string] = c.value;
      c.continue();
    };
    q.onerror = () => reject(q.error);
  }));
}

export function loadState(key: string): Promise<unknown> {
  return attempt((d) => new Promise((resolve, reject) => {
    const q = d.transaction("state").objectStore("state").get(key);
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  }));
}

/** `apply` in a transaction, all of it or nothing. What it does in a request's handler goes through `step`: thrown there,
 * an error would reach the page's `error` event, and the caller only word of an abort. */
function change(d: IDBDatabase, apply: (s: IDBObjectStore, step: (run: () => void) => void) => void, { commit = true } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = d.transaction("state", "readwrite");
    const step = (run: () => void) => {
      try {
        run();
      } catch (error) {
        reject(error);
        // or what was asked for before it is committed
        try {
          t.abort();
        } catch {
          // it ended by itself
        }
      }
    };
    t.oncomplete = () => resolve();
    // Safari on iOS fails one the page froze before with no error
    t.onerror = () => reject(t.error ?? new Error("transaction failed"));
    t.onabort = () => reject(t.error ?? new Error("transaction aborted"));
    step(() => {
      apply(t.objectStore("state"), step);
      // now, not after this task: Safari on iOS freezes a page hidden into its back-forward cache before then, and a
      // transaction never committed keeps every other page of the site from reading the store
      if (commit) t.commit();
    });
  });
}

/**
 * Whose the boards are, checked by each save where `takeBoards` or `stampBoards` was called. Reading `owner` first would do, but a save
 * waiting for that answer dies with its page: of 24 words typed right before a tab closed or loaded again, Firefox so
 * lost all and Chromium 17, and none committed at once. So a save commits at once and adds its turn's key, by turns one
 * of two, taking the other away; whoever takes the boards leaves both keys of the tab before, and adding a key that is
 * there fails the transaction. The turn goes last: of a committed transaction Firefox heeds the last request's error alone.
 * The keys stay for good, two for each page that had the boards: whether a tab still sleeps, no clock or count tells.
 */
const TURN = "turn:";
const turnOf = (id: string, n: number) => `${TURN}${id}:${n % 2}`;
let me: string | null = null, turns = 0, barred = false;
/** The save being issued, there afterwards only where Firefox aborted the script that issued it (`web/sync/saver.ts`). */
let begun: Issuing | null = null;
interface Issuing { t: IDBTransaction; turned: boolean }

/** This tab saves nothing before it takes the boards: no tab that takes them could leave a turn for one that never had
 * them. */
export const bar = () => void (barred = true);

/** Another tab has the boards: nothing was written. */
export class NotOwner extends Error {
  constructor() {
    super("another tab has the boards");
  }
}

/** Makes `id`, this tab, the boards' owner, once it resolves: from then on it alone can save, and the tab that had them
 * cannot. What it loads afterwards has all that tab saved. Whether the tab has the lock is asked as `held` only once the
 * transaction has the store to itself, and requests keep it open until the answer: a tab that steals the lock later
 * writes later too. Asked before, a tab that stood still could write over the one that stole from it. */
export async function takeBoards(id: string, held: () => Promise<boolean>): Promise<void> {
  me = id;
  let has: boolean | undefined;
  await attempt((d) => change(d, (s, step) => {
    const owner = s.get("owner");
    const wait = () => step(() => {
      if (has === undefined) return void (s.get("owner").onsuccess = wait);
      if (!has) return;
      const was: unknown = owner.result;
      if (typeof was === "string" && was !== id) for (const n of [0, 1]) s.put(true, turnOf(was, n));
      for (const n of [0, 1]) s.delete(turnOf(id, n));
      s.put(id, "owner");
    });
    owner.onsuccess = () => {
      held().then((yes) => (has = yes), () => (has = false));
      wait();
    };
  }, { commit: false }));
  if (!has) throw new NotOwner();
  barred = false;
}

/** As `takeBoards`, for a phone's page: iOS may freeze one as it reads, and one frozen with the store to itself would keep
 * every other from it, so this writes without reading in the same transaction. A page that stood still since it was asked
 * whether it has the lock may name itself over the one that stole from it; it saves nothing before it is told, as it has
 * loaded nothing, and the other's turns stay its own. Where storage takes no changes, the boards open all the same, their
 * saves unchecked as nothing says whose they are. */
export async function stampBoards(id: string, held: () => Promise<boolean>): Promise<void> {
  const write = async () => {
    const was = await loadState("owner");
    if (!(await held())) throw new NotOwner();
    await attempt((d) => change(d, (s) => {
      if (typeof was === "string" && was !== id) for (const n of [0, 1]) s.put(true, turnOf(was, n));
      for (const n of [0, 1]) s.delete(turnOf(id, n));
      s.put(id, "owner");
    }));
  };
  me = id;
  try {
    // once more on a reopened database
    await write().catch((error) => {
      if (error instanceof NotOwner) throw error;
      return write();
    });
  } catch (error) {
    if (error instanceof NotOwner) throw error;
    me = null;
    console.warn("boards not stamped", error);
  }
}

/** `apply` by this tab as the boards' owner; by any, where none was named. */
async function asOwner(apply: (s: IDBObjectStore) => void): Promise<void> {
  const id = me;
  if (barred) throw new NotOwner();
  try {
    return await attempt((d) => {
      try {
        begun?.t.abort();
      } catch {
        // it ended by itself, with its turn if that was issued
        if (begun!.turned) turns++;
      }
      const n = turns, written = change(d, (s) => {
        const now: Issuing = begun = { t: s.transaction, turned: false };
        apply(s);
        if (!id) return;
        s.delete(turnOf(id, n));
        s.add(true, turnOf(id, n + 1));
        now.turned = true;
      });
      turns = n + 1;
      begun = null;
      return written;
    });
  } catch {
    // once more on a reopened database; what failed may have been written all the same, its turn too, so `owner` says
    let refused = false;
    return attempt((d) => change(d, (s, step) => {
      if (!id) return apply(s);
      const owner = s.get("owner");
      owner.onsuccess = () => step(() => {
        if ((refused = owner.result !== id)) return;
        for (const n of [0, 1]) s.delete(turnOf(id, n));
        apply(s);
      });
    }, { commit: !id })).then(() => {
      if (refused) throw new NotOwner();
    });
  }
}

/** Saves `value` under `key`, trying once more on a reopened database; throws `NotOwner` once another tab has the
 * boards. */
export const saveState = (key: string, value: unknown) => asOwner((s) => s.put(value, key));

export const removeState = (key: string) => asOwner((s) => s.delete(key));

export const storage = { loadAll, save: saveState, remove: removeState };
