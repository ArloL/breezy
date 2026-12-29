import { test } from "node:test";
import assert from "node:assert/strict";
import { ownBoards } from "../owner.ts";

type Ports = Parameters<typeof ownBoards<string>>[0];
type Grant = (lock: { name: string } | null) => unknown;
type Tab = {
  channel: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
  locks: Pick<LockManager, "request" | "query">;
  page: EventTarget;
};
type Want = { tab: Tab; name: string; cb: Grant; resolve: (value: unknown) => void; reject: (reason: unknown) => void; stolen?: boolean };
type Seen = { tab: Tab; owns: boolean; waited: boolean; failed: boolean; goods?: string; events: string[]; before?: string[]; idle: boolean; useHere: (soft?: boolean) => void; saved: () => void };

const aborted = () => new DOMException("aborted", "AbortError");

/** Web Locks and a BroadcastChannel shared by a device's tabs, as browsers have them, and the owner's stamp in storage,
 * read a moment later as IndexedDB answers; `close` ends a tab and frees what it held. `freeze` puts a tab in the
 * back-forward cache as Safari does: it frees what the tab held, and the tab's requests for it fail only a moment after
 * the tab is shown again. */
class Device {
  held: Map<string, Want>;
  queue: Want[];
  tabs: Tab[];
  /** Tabs whose page does nothing for now, their messages kept for when it wakes. */
  asleep = new Map<Tab, unknown[]>();
  stamped: unknown;
  stamp: Ports["stamp"];
  /** Tabs whose writes to the store fail, and how often one did. */
  broken = new Set<Tab>();
  failures = 0;

  constructor() {
    this.held = new Map();
    this.queue = [];
    this.tabs = [];
    this.stamped = undefined;
    this.stamp = {
      write: (id) => void (this.stamped = id),
      read: () => new Promise((r) => setTimeout(() => r(this.stamped), 0)),
    };
  }

  /** As `takeBoards`. */
  async take(tab: Tab, id: string, held: () => Promise<boolean>) {
    const has = await held();
    if (!has || this.broken.has(tab)) throw new Error(has ? `failure ${++this.failures}` : "another tab has the boards");
    this.stamped = id;
  }

  tab() {
    const tab = { channel: { onmessage: null, postMessage: (data: unknown) => this.post(tab, data) }, page: new EventTarget() } as Tab;
    tab.locks = {
      request: (name: string, options: LockOptions | Grant, cb?: Grant) => {
        if (typeof options === "function") [cb, options] = [options, {}];
        // a closed tab's
        if (!this.tabs.includes(tab)) return new Promise(() => {});
        return new Promise<unknown>((resolve, reject) => {
          const want: Want = { tab, name, cb: cb!, resolve, reject };
          if (options.steal) {
            const old = this.held.get(name);
            if (old) (old.stolen = true), old.reject(aborted());
            return this.grant(want);
          }
          if (!this.held.has(name)) return this.grant(want);
          if (options.ifAvailable) return resolve(cb!(null));
          options.signal?.addEventListener("abort", () => {
            if (!this.queue.includes(want)) return;
            this.queue = this.queue.filter((w) => w !== want);
            reject(aborted());
          });
          this.queue.push(want);
        });
      },
      // after what a steal before it tells
      query: async () => {
        for (let i = 0; i < 4; i++) await Promise.resolve();
        return {};
      },
    } as Tab["locks"];
    this.tabs.push(tab);
    return tab;
  }

  post(from: Tab, data: unknown) {
    if (this.asleep.has(from)) return;
    for (const t of this.tabs) if (t !== from) setTimeout(() => this.asleep.get(t)?.push(data) ?? t.channel.onmessage?.({ data }), 0);
  }

  /** Returns a function that wakes the tab. */
  sleep(tab: Tab) {
    const kept: unknown[] = [];
    this.asleep.set(tab, kept);
    return () => {
      this.asleep.delete(tab);
      for (const data of kept) tab.channel.onmessage?.({ data });
    };
  }

  grant(want: Want) {
    this.held.set(want.name, want);
    Promise.resolve(want.cb({ name: want.name })).then((r) => {
      if (want.stolen) return;
      this.release(want.name);
      want.resolve(r);
    });
  }

  release(name: string) {
    this.held.delete(name);
    const next = this.queue.findIndex((w) => w.name === name);
    if (next >= 0) this.grant(...(this.queue.splice(next, 1) as [Want]));
  }

  close(tab: Tab) {
    this.tabs = this.tabs.filter((t) => t !== tab);
    this.queue = this.queue.filter((w) => w.tab !== tab);
    for (const [name, w] of this.held) if (w.tab === tab) this.release(name);
  }

  /** As `freeze` in Chromium, which lets a cached tab's lock be: it is still held when the tab is shown again. */
  cache(tab: Tab) {
    tab.page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    return async () => {
      await settle();
      tab.page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    };
  }

  /** Returns a function that shows the tab again. */
  freeze(tab: Tab) {
    tab.page.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    const lost = [...this.held.values()].filter((w) => w.tab === tab);
    this.close(tab);
    for (const w of lost) w.stolen = true;
    return () => {
      this.tabs.push(tab);
      tab.page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      setTimeout(() => lost.forEach((w) => w.reject(aborted())));
    };
  }
}

/** Lets what the tabs have said arrive, and what follows from it: in turns, each after the messages posted before it, as
 * timers of one length run in order. By the clock, a machine that stood still for 4 ms ended the wait too early. */
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

/** Opens a tab: whether it owns the boards so far, whether it was told to wait, and what happened in order, also `before`
 * it was told that it owns them. A `slow` tab saves on handing over only once `saved` is called. One `inPlace` gives its
 * `name` along; without, a tab is as those of the version before; a `phone`'s is of this one. */
function open(device: Device, { slow = false, inPlace = false, phone = false, name = "", broken = false } = {}) {
  const tab = device.tab();
  if (broken) device.broken.add(tab);
  const seen = { tab, owns: false, waited: false, idle: true, events: [] } as Partial<Seen> as Seen;
  ownBoards<string>({
    inPlace,
    phone,
    kept: () => seen.events.push("kept"),
    idle: () => seen.idle,
    locks: tab.locks,
    channel: tab.channel,
    page: tab.page,
    // a sleeping tab's timers don't run: it gets no answer to what they ask here
    stamp: { write: (id, held) => (inPlace ? device.take(tab, id, held) : device.stamp.write(id, held)), read: () => (device.asleep.has(tab) ? new Promise(() => {}) : device.stamp.read()) },
    waiting: (useHere, failed) => {
      seen.waited = true;
      seen.failed = failed;
      seen.useHere = useHere;
    },
    away: () => seen.events.push("away"),
    lost: () => seen.events.push("lost"),
    back: (changed, goods) => seen.events.push(`${changed ? "back, changed" : "back"}${goods ? `, with ${goods}'s` : ""}`),
    handOver: (stays) => new Promise<string | void>((resolve) => {
      seen.saved = () => {
        seen.events.push(stays ? "given" : "saved");
        resolve(stays ? name : undefined);
      };
      if (!slow) seen.saved();
    }),
    handedOver: () => seen.events.push("handed over"),
  }).then((goods) => {
    seen.before = [...seen.events];
    seen.owns = true;
    seen.goods = goods;
  });
  return seen;
}

test("without Web Locks, every tab owns the boards", async () => {
  let waited = false;
  await ownBoards({ waiting: () => (waited = true) } as Partial<Ports> as Ports);
  assert.equal(waited, false);
});

test("the first tab owns the boards at once", async () => {
  const a = open(new Device());
  await settle();
  assert.deepEqual([a.owns, a.waited], [true, false]);
});

test("a second tab waits, and owns the boards once the first closes", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const b = open(device);
  await settle();
  assert.deepEqual([b.owns, b.waited], [false, true]);
  device.close(a.tab);
  await settle();
  assert.equal(b.owns, true);
});

test("the tab that took over keeps the boards from a third", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const b = open(device);
  await settle();
  device.close(a.tab);
  await settle();
  const c = open(device);
  await settle();
  assert.deepEqual([b.owns, c.owns, c.waited], [true, false, true]);
});

test("a tab that asks gets the boards once the owner has saved, and the owner lets them go", async () => {
  const device = new Device();
  const a = open(device, { slow: true });
  await settle();
  const b = open(device);
  await settle();
  b.useHere();
  await settle();
  assert.deepEqual([a.events, b.owns], [[], false]);
  a.saved();
  await settle();
  assert.deepEqual([a.events, b.owns], [["saved", "handed over"], true]);
});

test("a tab that asks gets the boards ahead of one that waited longer", async () => {
  const device = new Device();
  open(device);
  await settle();
  const c = open(device);
  await settle();
  const b = open(device);
  await settle();
  b.useHere();
  await settle(), await settle(), await settle();
  assert.deepEqual([b.owns, c.owns], [true, false]);
});

test("of two tabs that ask at once, one gets the boards", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const b = open(device);
  const c = open(device);
  await settle();
  b.useHere();
  c.useHere();
  await settle(), await settle(), await settle();
  assert.deepEqual([b.owns, c.owns, a.events], [true, false, ["saved", "handed over"]]);
});

test("the tab that handed over lets the boards go even if the asking tab closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const device = new Device();
  const a = open(device);
  const tick = async () => {
    for (let i = 0; i < 10; i++) t.mock.timers.tick(5), await Promise.resolve();
  };
  await tick();
  const b = open(device);
  await tick();
  b.useHere();
  device.close(b.tab);
  await tick();
  assert.deepEqual(a.events, ["saved"]);
  t.mock.timers.tick(2000);
  assert.deepEqual(a.events, ["saved", "handed over"]);
});

test("a tab shown again from the back-forward cache takes the boards again, as no other tab had them", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const restore = device.freeze(a.tab);
  assert.deepEqual(a.events, ["away"]);
  restore();
  await settle();
  assert.deepEqual(a.events, ["away", "back"]);
  const b = open(device);
  await settle();
  assert.deepEqual([a.events, b.owns, b.waited], [["away", "back"], false, true]);
});

test("a tab shown again takes the boards again as changed, as another tab had them meanwhile", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const restore = device.freeze(a.tab);
  const b = open(device);
  await settle();
  device.close(b.tab);
  restore();
  await settle();
  assert.deepEqual([a.events, b.owns], [["away", "back, changed"], true]);
});

test("a tab shown again while another has the boards waits, and gets them back as changed once it asks", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const restore = device.freeze(a.tab);
  const b = open(device);
  await settle();
  restore();
  await settle();
  assert.deepEqual([a.events, a.waited, b.owns], [["away"], true, true]);
  a.useHere();
  await settle(), await settle(), await settle();
  assert.deepEqual([a.events, b.events], [["away", "back, changed"], ["saved", "handed over"]]);
});

test("a tab waiting for the boards waits again when shown from the back-forward cache, and owns them once they are free", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const b = open(device);
  await settle();
  const restore = device.freeze(b.tab);
  b.waited = false;
  restore();
  await settle();
  assert.deepEqual([b.waited, b.owns], [true, false]);
  device.close(a.tab);
  await settle();
  assert.deepEqual([b.owns, b.events], [true, []]);
});

test("a tab stamps the boards as it takes them", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const first = device.stamped;
  const b = open(device);
  await settle();
  device.close(a.tab);
  await settle();
  assert.equal(typeof first, "string");
  assert.notEqual(device.stamped, first);
  assert.equal(b.owns, true);
});


test("a tab back from Chromium's cache has the boards again", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const restore = device.cache(a.tab);
  await restore();
  await settle(), await settle();
  assert.deepEqual([a.waited, a.events], [false, ["away", "back"]]);
});

test("a tab in Chromium's cache lets another take the boards", async () => {
  const device = new Device();
  const a = open(device);
  await settle();
  const restore = device.cache(a.tab);
  await settle();
  const b = open(device);
  await settle();
  assert.deepEqual([b.owns, b.waited], [true, false]);
});

const settled = async () => {
  for (let i = 0; i < 4; i++) await settle();
};
/** Two tabs of this version, the first with the boards. */
async function two(options: { slow?: boolean } = {}) {
  const device = new Device(), a = open(device, { inPlace: true, name: "a", ...options });
  await settle();
  const b = open(device, { inPlace: true, name: "b" });
  await settle();
  return { device, a, b };
}
/** Lets `ms` pass, what waits for an answer coming between. */
async function pass(t: { mock: { timers: { tick(ms: number): void } } }, ms: number) {
  for (let at = 0; at < ms; at += 5) {
    t.mock.timers.tick(5);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
}

test("the boards go to and fro in place, each tab giving along what the other goes on with", async () => {
  const { a, b } = await two();
  b.useHere();
  await settled();
  assert.deepEqual([a.events, b.owns, b.goods, a.waited], [["given"], true, "a", true]);
  a.useHere();
  await settled();
  assert.deepEqual([a.events, b.events, b.waited], [["given", "back, changed, with b's"], ["given"], true]);
  b.useHere();
  await settled();
  assert.deepEqual(b.events, ["given", "back, changed, with a's"]);
});

test("of two tabs that ask at once in place, one gets the boards, then the other, which asks on until it had them", async () => {
  const { device, a, b } = await two(), c = open(device, { inPlace: true, name: "c" });
  await settle();
  b.useHere();
  c.useHere();
  await settled();
  assert.deepEqual([b.owns, c.owns, a.events], [true, false, ["given"]]);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([c.owns, c.goods, b.events], [true, "b", ["given"]]);
  // neither asks on
  await new Promise((r) => setTimeout(r, 2300));
  assert.deepEqual([a.events, b.events, c.events], [["given"], ["given"], []]);
});

test("a tab only shown is given the boards by an idle tab alone, and takes them from none", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { inPlace: true, name: "a" });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" });
  await pass(t, 10);
  a.idle = false;
  b.useHere(true);
  await pass(t, 3000);
  assert.deepEqual([a.events, b.owns], [[], false]);
  a.idle = true;
  b.useHere(true);
  await pass(t, 50);
  assert.deepEqual([a.events, b.owns, b.goods], [["given"], true, "a"]);
});

test("a tab asked for the boards as it is still taking them gives them once it has them", async () => {
  const { device, a, b } = await two(), { take } = device;
  let write = () => {};
  device.take = (tab, id, held) => new Promise<void>((r) => (write = r)).then(() => take.call(device, tab, id, held));
  b.useHere();
  await settled();
  a.useHere();
  await settled();
  device.take = take;
  write();
  await settled();
  assert.deepEqual([b.owns, b.events, a.events], [true, ["given"], ["given", "back, changed, with b's"]]);
});

test("a tab gone to while the boards are already coming to it asks no other tab for them later", async () => {
  const { device, a, b } = await two(), { take } = device;
  let write = () => {};
  device.take = (tab, id, held) => new Promise<void>((r) => (write = r)).then(() => take.call(device, tab, id, held));
  device.close(a.tab);
  await settled();
  b.useHere();
  device.take = take;
  write();
  await settled();
  assert.equal(b.owns, true);
  // nor told to ask once it has them
  b.useHere();
  const c = open(device, { inPlace: true, name: "c" });
  await settle();
  c.useHere();
  await settled();
  assert.deepEqual([c.owns, b.events], [true, ["given"]]);
  await new Promise((r) => setTimeout(r, 2300));
  assert.deepEqual([b.events, c.events], [["given"], []]);
});

test("a tab asked for its first boards before it has them open is told that it has them, and only then gives them", async () => {
  const { device, a, b } = await two(), { take } = device;
  let write = () => {};
  device.take = (tab, id, held) => new Promise<void>((r) => (write = r)).then(() => take.call(device, tab, id, held));
  b.useHere();
  await settled();
  a.useHere();
  await settled();
  device.take = take;
  write();
  await settled();
  assert.deepEqual([b.before, b.events], [[], ["given"]]);
  assert.deepEqual(a.events, ["given", "back, changed, with b's"]);
});

test("a stamp read for a steal and answered after the owner gave the boards takes them from nobody", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { inPlace: true, name: "a", slow: true });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" });
  await pass(t, 10);
  b.useHere();
  await pass(t, 1900);
  let answer = () => {};
  const { read } = device.stamp;
  device.stamp.read = () => new Promise((r) => (answer = () => r(device.stamped)));
  await pass(t, 105);
  device.stamp.read = read;
  // the lock is asked for, and the stamp's answer comes before it is given
  const { request } = b.tab.locks;
  let grant = () => {};
  b.tab.locks.request = ((...args: Parameters<LockManager["request"]>) => new Promise((resolve, reject) => (grant = () => void (request as (...a: unknown[]) => Promise<unknown>)(...args).then(resolve as (v: unknown) => void, reject)))) as typeof request;
  a.saved();
  await pass(t, 10);
  const first = grant;
  answer();
  await pass(t, 10);
  assert.equal(grant, first, "asked once");
  first();
  await pass(t, 50);
  assert.deepEqual([b.owns, b.goods, b.events], [true, "a", []]);
});

test("an owner that doesn't answer for 2 s is stolen from; on waking it is told, and waits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { inPlace: true, name: "a" });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" });
  await pass(t, 10);
  const wake = device.sleep(a.tab);
  b.useHere();
  await pass(t, 1900);
  assert.equal(b.owns, false);
  await pass(t, 200);
  assert.deepEqual([b.owns, b.goods], [true, undefined]);
  wake();
  await pass(t, 3000);
  assert.deepEqual([a.events, a.waited, b.events], [["lost"], true, []]);
  a.useHere();
  await pass(t, 50);
  assert.deepEqual([a.events, b.events], [["lost", "back, changed, with b's"], ["given"]]);
});

test("a tab still saving is stolen from after 2 s, and gives nothing any more", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { inPlace: true, name: "a", slow: true });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" });
  await pass(t, 10);
  b.useHere();
  await pass(t, 2100);
  assert.deepEqual([b.owns, a.waited, a.events], [true, true, []]);
  a.saved();
  await pass(t, 3000);
  assert.deepEqual([a.events, b.events], [["given"], []]);
});

test("the tab that gave the boards has them back when the asking one closed before it took them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { inPlace: true, name: "a" });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" });
  await pass(t, 10);
  b.useHere();
  device.close(b.tab);
  await pass(t, 50);
  assert.deepEqual(a.events, ["given"]);
  await pass(t, 2000);
  assert.deepEqual(a.events, ["given", "back"]);
  const c = open(device, { inPlace: true, name: "c" });
  await pass(t, 10);
  c.useHere();
  await pass(t, 50);
  assert.deepEqual([a.events, c.goods], [["given", "back", "given"], "a"]);
});

test("the asking tab has the boards when their owner closed as it gave them", async () => {
  const { device, a, b } = await two({ slow: true });
  b.useHere();
  await settle();
  device.close(a.tab);
  await settled();
  assert.equal(b.owns, true);
});

test("a tab of the version before gets the boards as before: their owner loads again", async () => {
  const device = new Device(), a = open(device, { inPlace: true });
  await settle();
  const b = open(device);
  await settle();
  b.useHere();
  await settled();
  assert.deepEqual([a.events, b.owns], [["saved", "handed over"], true]);
});

test("a tab with another protocol gets the boards as before too", async () => {
  const device = new Device(), a = open(device, { inPlace: true });
  await settle();
  const b = device.tab(), heard: unknown[] = [];
  b.channel.onmessage = ({ data }) => heard.push(data);
  b.channel.postMessage({ want: "1:b" });
  await settled();
  assert.deepEqual([a.events, heard], [["saved"], [{ take: "1:b" }]]);
});

test("a tab of the version before gives the boards as before, and is not stolen from however long it takes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { slow: true });
  await pass(t, 10);
  const b = open(device, { inPlace: true });
  await pass(t, 10);
  b.useHere();
  await pass(t, 5000);
  assert.deepEqual([a.events, b.owns, b.waited], [[], false, true]);
  a.saved();
  await pass(t, 50);
  assert.deepEqual([a.events, b.owns], [["saved", "handed over"], true]);
});

test("a tab that gave the boards and is shown again from the back-forward cache waits, and gets them back", async () => {
  const { device, a, b } = await two();
  b.useHere();
  await settled();
  const restore = device.freeze(a.tab);
  a.waited = false;
  restore();
  await settled();
  assert.deepEqual([a.waited, a.events], [true, ["given"]]);
  a.useHere();
  await settled();
  assert.deepEqual([a.events, b.events], [["given", "back, changed, with b's"], ["given"]]);
});

test("a tab that gave the boards stays without them once they were taken", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { inPlace: true, name: "a" });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" });
  await pass(t, 10);
  b.useHere();
  await pass(t, 5000);
  assert.deepEqual([a.events, b.owns, b.events], [["given"], true, []]);
});

test("a tab stolen from while it saved gives nobody the boards that a third is still saving", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { inPlace: true, name: "a", slow: true });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" }), c = open(device, { inPlace: true, name: "c", slow: true });
  await pass(t, 10);
  b.useHere();
  await pass(t, 2100);
  c.useHere();
  await pass(t, 50);
  assert.deepEqual([b.events, c.owns], [["given"], true]);
  b.useHere();
  await pass(t, 50);
  a.saved();
  await pass(t, 50);
  assert.deepEqual([b.events, c.events], [["given"], []]);
  c.saved();
  await pass(t, 50);
  assert.deepEqual([b.events, c.events], [["given", "back, changed, with c's"], ["given"]]);
});

test("a tab that slept from asking on takes nothing from the owner who went on meanwhile", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const device = new Device(), a = open(device, { inPlace: true, name: "a" });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" });
  await pass(t, 10);
  b.useHere();
  const wake = device.sleep(b.tab);
  await pass(t, 3000);
  now += 3000;
  assert.deepEqual(a.events, ["given", "back"]);
  wake();
  await pass(t, 50);
  assert.deepEqual([a.events, b.owns], [["given", "back"], false]);
});

test("a tab that can't take the boards lets them go to the tab that gave them, and gets them as it asks again", async () => {
  const { device, a, b } = await two();
  device.broken.add(b.tab);
  b.useHere();
  await settled();
  assert.deepEqual([a.events, b.owns, b.failed, device.failures], [["given", "back"], false, true, 1]);
  device.broken.clear();
  await settled();
  assert.equal(b.owns, false);
  b.useHere();
  await settled();
  assert.deepEqual([b.owns, b.goods, a.events], [true, "a", ["given", "back", "given"]]);
});

test("two tabs that can't take the boards each try once, and either gets them as it asks once it can", async () => {
  for (const first of [0, 1]) {
    const { device, a, b } = await two(), tabs = [a, b];
    [a, b].forEach((t) => device.broken.add(t.tab));
    b.useHere();
    await settled(), await settled();
    assert.deepEqual([a.failed, b.failed, device.failures, device.held.size], [true, true, 2, 0]);
    device.broken.clear();
    tabs[first]!.useHere();
    await settled();
    assert.deepEqual([a.events, b.owns], [first ? ["given"] : ["given", "back"], !!first]);
  }
});

test("the only tab, unable to take the boards, waits, and has them as it asks again", async () => {
  const device = new Device(), a = open(device, { inPlace: true, broken: true });
  await settled();
  assert.deepEqual([a.owns, a.failed, device.failures], [false, true, 1]);
  a.useHere();
  await settled();
  assert.deepEqual([a.owns, device.failures], [false, 2]);
  device.broken.clear();
  a.useHere();
  await settled();
  assert.deepEqual([a.owns, a.events], [true, []]);
});

test("a tab stolen from before its take is written never has the boards, and waits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { inPlace: true, name: "a" });
  await pass(t, 10);
  const b = open(device, { inPlace: true, name: "b" }), { take } = device;
  await pass(t, 10);
  let write = () => {};
  device.take = (tab, id, held) => tab === b.tab ? new Promise<void>((r) => (write = r)).then(() => take.call(device, tab, id, held)) : take.call(device, tab, id, held);
  b.useHere();
  await pass(t, 50);
  a.useHere();
  await pass(t, 2100);
  assert.deepEqual(a.events, ["given", "back"]);
  const stamped = device.stamped;
  write();
  await pass(t, 3000);
  assert.deepEqual([device.stamped, b.owns, b.failed, b.events, a.events], [stamped, false, false, [], ["given", "back"]]);
  device.take = take;
  b.useHere();
  await pass(t, 50);
  assert.deepEqual([b.owns, b.goods], [true, "a"]);
});

/** Two pages on a phone, the first with the boards, the second just loaded. */
async function phones(t: Parameters<typeof pass>[0] & { mock: { timers: { enable(o: { apis: ("setTimeout" | "setInterval")[] }): void } } }, options: { slow?: boolean; before?: boolean } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const device = new Device(), a = open(device, { phone: !options.before, slow: options.slow });
  await pass(t, 10);
  const b = open(device, { phone: true });
  await pass(t, 10);
  return { device, a, b };
}

test("a phone's page out of sight gives the boards to one only shown, and loads again", async (t) => {
  const { a, b } = await phones(t);
  b.useHere(true);
  await pass(t, 50);
  assert.deepEqual([a.events, b.owns, b.events], [["saved", "handed over"], true, []]);
  await pass(t, 3000);
  assert.deepEqual([a.events, b.events], [["saved", "handed over"], []]);
});

test("a phone's page in sight keeps the boards from one only shown, which is told after 2 s, and gives them as it is asked for", async (t) => {
  const { a, b } = await phones(t);
  a.idle = false;
  b.useHere(true);
  await pass(t, 1900);
  assert.deepEqual([a.events, b.owns, b.events], [[], false, []]);
  await pass(t, 200);
  assert.deepEqual([a.events, b.owns, b.events], [[], false, ["kept"]]);
  await pass(t, 5000);
  assert.deepEqual([a.events, b.owns, b.events], [[], false, ["kept"]]);
  b.useHere();
  await pass(t, 50);
  assert.deepEqual([a.events, b.owns], [["saved", "handed over"], true]);
});

test("a phone's page gives the boards to one only shown as it goes out of sight up to 2 s later, as on Android", async (t) => {
  const { a, b } = await phones(t);
  a.idle = false;
  b.useHere(true);
  await pass(t, 1200);
  a.idle = true;
  await pass(t, 550);
  assert.deepEqual([a.events, b.owns, b.events], [["saved", "handed over"], true, []]);
});

test("a phone's page the system froze is stolen from after 2 s, by one only shown too, and loads again as it wakes", async (t) => {
  const { device, a, b } = await phones(t);
  const wake = device.sleep(a.tab);
  b.useHere(true);
  await pass(t, 1900);
  assert.equal(b.owns, false);
  await pass(t, 200);
  assert.equal(b.owns, true);
  wake();
  await pass(t, 3000);
  assert.deepEqual([a.events, b.events], [["handed over"], []]);
});

test("a phone's page that takes long to save isn't stolen from meanwhile, but not for ever", async (t) => {
  const { a, b } = await phones(t, { slow: true });
  b.useHere();
  await pass(t, 5000);
  assert.deepEqual([a.events, b.owns], [[], false]);
  a.saved();
  await pass(t, 50);
  assert.deepEqual([a.events, b.owns], [["saved", "handed over"], true]);
});

test("a phone's page that never ends saving is stolen from in the end", async (t) => {
  const { b } = await phones(t, { slow: true });
  b.useHere();
  await pass(t, 15_000);
  assert.equal(b.owns, true);
});

test("a phone's page of the version before gives the boards, and is not stolen from, as it would save on waking", async (t) => {
  const { device, a, b } = await phones(t, { before: true });
  const wake = device.sleep(a.tab);
  b.useHere();
  await pass(t, 5000);
  assert.equal(b.owns, false);
  wake();
  await pass(t, 50);
  assert.deepEqual([a.events, b.owns], [["saved", "handed over"], true]);
});

test("a phone's page frozen as it asked begins again on waking, and steals from nobody who answers", async (t) => {
  const { a, b } = await phones(t);
  const { now } = performance;
  t.after(() => (performance.now = now));
  a.idle = false;
  const post = a.tab.channel.postMessage;
  a.tab.channel.postMessage = () => {};
  b.useHere(true);
  await pass(t, 1900);
  a.tab.channel.postMessage = post;
  performance.now = () => now.call(performance) + 60_000;
  await pass(t, 3000);
  assert.deepEqual([a.events, b.owns, b.events], [[], false, ["kept"]]);
});

test("of two phone's pages that ask at once one gets the boards, and the other asks no more", async (t) => {
  const { device, a, b } = await phones(t), c = open(device, { phone: true });
  await pass(t, 10);
  b.useHere();
  c.useHere();
  await pass(t, 5000);
  assert.deepEqual([b.owns, c.owns, a.events, b.events, c.events], [true, false, ["saved", "handed over"], [], ["kept"]]);
});
