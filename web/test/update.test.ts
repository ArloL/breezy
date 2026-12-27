import { test } from "node:test";
import assert from "node:assert/strict";
import { RELOAD_AFTER_MS, SAVE_WAIT_MS, shouldReload } from "../update.ts";

const away = { running: "1", latest: "2", hiddenFor: RELOAD_AFTER_MS, editing: false };

test("coming back after a while to a downloaded version reloads into it", () => {
  assert.equal(shouldReload(away), true);
});

test("a quick app switch keeps the running version", () => {
  assert.equal(shouldReload({ ...away, hiddenFor: RELOAD_AFTER_MS - 1 }), false);
});

test("an open editor keeps the running version", () => {
  assert.equal(shouldReload({ ...away, editing: true }), false);
});

test("without another version there is nothing to reload into", () => {
  assert.equal(shouldReload({ ...away, latest: "1" }), false);
  assert.equal(shouldReload({ ...away, latest: null }), false);
});

/** startUpdates on a page of fakes: `flush` is what the library's save is, `editing` what its state says. */
async function comeBack(flush: () => Promise<unknown>, opts: { failed?: boolean; loadedHidden?: boolean; after?: number } = {}) {
  const listeners: Record<string, () => unknown> = {};
  let reloads = 0, hidden = !!opts.loadedHidden;
  const button = { dataset: { version: "1" } };
  const g = globalThis as Record<string, unknown>;
  const was = { document: g.document, location: g.location, navigator: Object.getOwnPropertyDescriptor(g, "navigator") };
  const shown = new Set<string>();
  g.document = {
    querySelector: (q: string) => q.includes(":not([hidden])") ? [...shown].find((id) => q.includes(`${id}:not`)) ?? null : button,
    addEventListener: (type: string, f: () => unknown) => (listeners[type] = f),
    get hidden() { return hidden; },
  };
  g.location = { reload: () => reloads++ };
  Object.defineProperty(g, "navigator", {
    configurable: true,
    value: { storage: undefined, serviceWorker: {
      register: () => Promise.resolve(),
      ready: Promise.resolve({ active: { postMessage: (_m: unknown, [port]: MessagePort[]) => port!.postMessage({ current: "1", next: "2" }) } }),
    } },
  });
  const state = { editing: null as unknown, renaming: null as unknown };
  const app = { state, library: { spaces: { flushAll: flush, groups: () => [{ saver: { failed: !!opts.failed } }] } } };
  const { startUpdates } = await import("../update.ts");
  startUpdates(app as never);
  const real = Date.now;
  if (!hidden) {
    hidden = true;
    await listeners.visibilitychange!();
  }
  Date.now = () => real() + (opts.after ?? RELOAD_AFTER_MS);
  hidden = false;
  const back = listeners.visibilitychange!() as Promise<void>;
  const end = async () => {
    await back;
    Date.now = real;
    g.document = was.document;
    g.location = was.location;
    if (was.navigator) Object.defineProperty(g, "navigator", was.navigator);
  };
  return { state, shown, reloads: () => reloads, end };
}

test("a save held back holds the reload back", async () => {
  let land!: () => void;
  const c = await comeBack(() => new Promise<void>((r) => (land = r)));
  await new Promise((r) => setImmediate(r));
  assert.equal(c.reloads(), 0);
  land();
  await c.end();
  assert.equal(c.reloads(), 1);
});

test("a save that never lands leaves the page as it is", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = await comeBack(() => new Promise<void>(() => {}));
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(SAVE_WAIT_MS);
  await c.end();
  assert.equal(c.reloads(), 0);
});

test("an edit begun while the reload waits keeps the page", async () => {
  let land!: () => void;
  const c = await comeBack(() => new Promise<void>((r) => (land = r)));
  await new Promise((r) => setImmediate(r));
  c.state.editing = {};
  land();
  await c.end();
  assert.equal(c.reloads(), 0);
});

for (const [what, id] of [["a sheet", "#sheet"], ["Find", "#find"]] as const) test(`${what} open keeps the page`, async () => {
  let land!: () => void;
  const c = await comeBack(() => new Promise<void>((r) => (land = r)));
  c.shown.add(id);
  await new Promise((r) => setImmediate(r));
  land();
  await c.end();
  assert.equal(c.reloads(), 0);
});

test("a page loaded out of sight, as a phone's that gave the boards, counts from then how long it was away", async () => {
  for (const [after, reloads] of [[RELOAD_AFTER_MS - 1000, 0], [RELOAD_AFTER_MS, 1]] as const) {
    const c = await comeBack(() => Promise.resolve(), { loadedHidden: true, after });
    await c.end();
    assert.equal(c.reloads(), reloads, `${after} ms`);
  }
});
