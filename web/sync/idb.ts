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

/** `request` in a transaction of the database; a failure lets the next call reopen it. */
async function attempt<T>(request: (d: IDBDatabase) => Promise<T>): Promise<T> {
  const d = await db();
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

function change(d: IDBDatabase, apply: (s: IDBObjectStore) => void, { commit = true } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = d.transaction("state", "readwrite");
    apply(t.objectStore("state"));
    // now, not after this task: Safari on iOS freezes a page hidden into its back-forward cache before then, and a
    // transaction never committed keeps every other page of the site from reading the store
    if (commit) t.commit();
    t.oncomplete = () => resolve();
    // Safari on iOS fails one the page froze before with no error
    t.onerror = () => reject(t.error ?? new Error("transaction failed"));
    t.onabort = () => reject(t.error ?? new Error("transaction aborted"));
  });
}

/**
 * Whose the boards are, checked by each save where `takeBoards` was called. Reading `owner` first would do, but a save
 * waiting for that answer dies with its page: of 24 words typed right before a tab closed or loaded again, Firefox so
 * lost all and Chromium 17, and none committed at once. So a save commits at once and adds its turn's key, by turns one
 * of two, taking the other away; whoever takes the boards leaves both keys of the tab before, and adding a key that is
 * there fails the transaction. The turn goes last: of a committed transaction Firefox heeds the last request's error alone.
 * The keys stay for good, two for each page that had the boards: whether a tab still sleeps, no clock or count tells.
 */
const TURN = "turn:";
const turnOf = (id: string, n: number) => `${TURN}${id}:${n % 2}`;
let me: string | null = null, turns = 0;

/** Another tab has the boards: nothing was written. */
export class NotOwner extends Error {
  constructor() {
    super("another tab has the boards");
  }
}

/** Makes `id`, this tab, the boards' owner, once it resolves: from then on it alone can save, and the tab that had them
 * cannot. What it loads afterwards has all that tab saved. A failed write is tried again each second, however long: a tab
 * told it has the boards, though the store says otherwise, would be refused each save. Fails with `NotOwner` where yet
 * another tab took them meanwhile, and as reading does where the store can't be read either. */
export async function takeBoards(id: string): Promise<void> {
  me = id;
  let from: { owner: unknown } | null = null;
  for (;;) {
    let gone = false;
    try {
      await attempt((d) => change(d, (s) => {
        const owner = s.get("owner");
        owner.onsuccess = () => {
          const was: unknown = owner.result;
          if ((gone = !!from && was !== id && was !== from.owner)) return;
          if (typeof was === "string" && was !== id) for (const n of [0, 1]) s.put(true, turnOf(was, n));
          for (const n of [0, 1]) s.delete(turnOf(id, n));
          s.put(id, "owner");
        };
      }, { commit: false }));
      if (gone) throw new NotOwner();
      return;
    } catch (error) {
      if (error instanceof NotOwner) throw error;
      console.warn("boards not taken", error);
      const owner = await loadState("owner");
      from ??= { owner };
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/** `apply` by this tab as the boards' owner; by any, where none was named. */
async function asOwner(apply: (s: IDBObjectStore) => void): Promise<void> {
  const id = me;
  try {
    return await attempt((d) => change(d, (s) => {
      apply(s);
      if (!id) return;
      s.delete(turnOf(id, turns++));
      s.add(true, turnOf(id, turns));
    }));
  } catch {
    // once more on a reopened database; what failed may have been written all the same, its turn too, so `owner` says
    let refused = false;
    return attempt((d) => change(d, (s) => {
      if (!id) return apply(s);
      const owner = s.get("owner");
      owner.onsuccess = () => {
        if ((refused = owner.result !== id)) return;
        for (const n of [0, 1]) s.delete(turnOf(id, n));
        apply(s);
      };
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
