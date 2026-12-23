#!/usr/bin/env node
// Two devices on the fuzzer's hub, one lane of five cards, edits that stay open across steps as in the app: after each
// step's rest, and 8 s after all is done, what the two draw is compared. A trial, not part of fuzz.ts.
//   node scripts/open-edits.ts [--seeds 1-100] [--pair web/web|web/swift] [--mode write|giveup|still|drag|both|plain] [--verbose]
// write: one writes, the other adds and removes lines, drops, makes and deletes cards; giveup: it also gives drags up;
// still: the writer opens a card and types nothing more; drag: one drags over several steps while the other edits;
// both: each has a card open; plain: #694's cases, a card written while the other adds four lines to another and is done.
import { parseArgs } from "node:util";
import { Hub, type Device, type Op } from "./fuzz/hub.ts";
import { Rng } from "./fuzz/rng.ts";
import * as V from "./fuzz/virtual.ts";

const { values: a } = parseArgs({ options: { seeds: { type: "string", default: "1-20" }, pair: { type: "string", default: "web/web" }, mode: { type: "string", default: "write" }, verbose: { type: "boolean" } } });
const seeds = a.seeds.split(",").flatMap((r) => {
  const [lo, hi = lo] = r.split("-").map(Number);
  return Array.from({ length: hi! - lo! + 1 }, (_, i) => lo! + i);
});
interface Item { id: string; x: number; y: number; held: boolean }
interface Scene { cards: Item[]; camera: { x: number; y: number; zoom: number } }

let apart = 0, rests = 0, differ = 0, off = 0, cases = 0, bad = 0, lost = 0;
for (const seed of seeds) {
  const swift = a.pair === "web/swift" ? 1 : 0, r = new Rng(seed * 7919 + 13);
  const hub = new Hub({ seed, steps: 0, web: 2 - swift, swift, faults: false, restore: false, probes: 0 });
  // not `run`, whose random operations these replace
  const h = hub as unknown as { start(): Promise<void>; setUp(): Promise<void>; runUntil(t: number): Promise<void>; openBoard(d: Device, i: number): Promise<void>; op(d: Device, o: Op): Promise<{ id: string }>; command(d: Device, c: { cmd: "scene" }): Promise<Scene | null>; check(): Promise<{ problems: { problem: string }[] }>; stop(): void; devices: Device[]; phase: string };
  const wait = (ms: number) => h.runUntil(V.now + ms);
  try {
    await h.start();
    await h.setUp();
    h.phase = "run";
    await wait(25_000);
    const [d0, d1] = h.devices as [Device, Device];
    await h.openBoard(d1, 0);
    await wait(3000);
    const scene = async (d: Device) => (await h.command(d, { cmd: "scene" }))?.cards ?? [];
    /** Card `id`'s number on `d`, as its operations count them. */
    const n = async (d: Device, id: string) => (await scene(d)).map((c) => c.id).sort().indexOf(id);
    const on = async (d: Device, id: string, o: (n: number) => Op) => {
      const i = await n(d, id);
      if (i >= 0) await h.op(d, o(i));
    };
    const full = a.mode === "plain" ? seed % 2 === 1 : r.chance(0.5);
    await h.op(d0, { op: "addLane", x: 0, y: 0 });
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await h.op(d0, { op: "addCard", x: 24, y: 72 + 72 * i })).id);
    for (const [i, id] of ids.entries()) await on(d0, id, (k) => ({ op: "type", n: k, text: "abcde"[i]! }));
    if (full) await h.op(d0, { op: "resize", n: 0, dw: 0, dh: -r.int(3) * 24 - 264 });
    await wait(4000);
    // either may be the writer
    const [w, o] = (a.mode === "plain" ? Math.floor(seed / 2) % 2 : r.int(2)) ? [d1, d0] : [d0, d1];
    const text = new Map(ids.map((id, i) => [id, "abcde"[i]!]));
    const order = (cs: Item[], both: Set<string>) => cs.filter((c) => both.has(c.id)).sort((p, q) => p.y - q.y || p.x - q.x || (p.id < q.id ? -1 : 1));
    /** [whether the two draw other orders, whether a card neither holds is drawn elsewhere]. */
    const compare = async () => {
      const [x, y] = [await scene(d0), await scene(d1)], both = new Set(x.map((c) => c.id).filter((id) => y.some((c) => c.id === id)));
      const [p, q] = [order(x, both), order(y, both)], held = new Set([...x, ...y].filter((c) => c.held).map((c) => c.id));
      const at = (cs: Item[]) => cs.filter((c) => !held.has(c.id)).map((c) => `${c.id} ${c.x} ${c.y}`).join();
      if (a.verbose) console.error(seed, V.now, p.map((c) => `${text.get(c.id)?.[0] ?? "+"}${c.y}`).join(" "), "|", q.map((c) => `${text.get(c.id)?.[0] ?? "+"}${c.y}`).join(" "));
      return [p.map((c) => c.id).join() !== q.map((c) => c.id).join(), at(p) !== at(q)];
    };
    const rest = async (ms = 1000) => {
      await wait(ms);
      const [orders, places] = await compare();
      rests++;
      if (orders) differ++;
      if (places) off++;
      return orders;
    };
    const lines = () => Array.from({ length: 1 + r.int(4) }, (_, i) => `\n${i}`).join("");
    const retype = async (d: Device, id: string, t: string) => (text.set(id, t), on(d, id, (k) => ({ op: "type", n: k, text: t })));
    /** Where each device's pointer is while it drags, on its screen, and how many screen points a world point is there. */
    const hand = new Map<Device, { x: number; y: number; zoom: number }>();
    const move = async (d: Device, dx: number, dy: number) => {
      const p = hand.get(d);
      if (!p) return;
      [p.x, p.y] = [p.x + dx * p.zoom, p.y + dy * p.zoom];
      await h.op(d, { op: "pointer", phase: "move", x: p.x, y: p.y });
    };
    /** Presses `id` on `d` and moves it `rows` rows and a bit, in a few moves. The pointer's own events, as `release`
     * lets a web device's go where it was pressed. */
    const drag = async (d: Device, id: string, rows: number) => {
      const s = await h.command(d, { cmd: "scene" }), c = s?.cards.find((x) => x.id === id);
      if (!s || !c || hand.has(d)) return;
      // a Swift device's screen is the world
      const cam = d.kind === "web" ? s.camera : { x: 0, y: 0, zoom: 1 };
      const p = { x: cam.x + (c.x + 120) * cam.zoom, y: cam.y + (c.y + 20) * cam.zoom, zoom: cam.zoom };
      hand.set(d, p);
      await h.op(d, { op: "pointer", phase: "down", x: p.x, y: p.y });
      const dy = rows * 72 + r.pick([-30, -12, 0, 12, 30]), dx = r.chance(0.15) ? 360 : 0;
      for (const f of [0.3, 0.4, 0.3]) (await wait(40), await move(d, dx * f, dy * f));
    };
    const drop = async (d: Device, giveUp: boolean) => {
      const p = hand.get(d);
      if (!p) return;
      hand.delete(d);
      await h.op(d, { op: "pointer", phase: giveUp ? "cancel" : "up", x: p.x, y: p.y });
    };
    const rows = () => r.pick([-3, -2, -1, 1, 2, 3]);
    /** Something `d` does and is done with at once, to a card other than `not`. */
    const act = async (d: Device, not: string | null, giveUp: boolean) => {
      const id = r.pick(ids.filter((x) => x !== not)), k = r.weighted({ add: 5, remove: 2, drop: 5, make: 2, loose: 1, delete: 1 });
      if (k === "add") await retype(d, id, text.get(id)! + lines());
      else if (k === "remove") await retype(d, id, text.get(id)![0]!);
      else if (k === "drop") (await drag(d, id, rows()), await wait(40), await drop(d, giveUp && r.chance(0.4)));
      else if (k === "make") await h.op(d, { op: "newCard", x: 24, y: 72 * (1 + r.int(6)), text: `new${lines()}` });
      else if (k === "loose") await h.op(d, { op: "addCard", x: 360, y: 72 * (1 + r.int(5)) });
      else await on(d, id, (k) => ({ op: "delete", n: k, count: 1 }));
    };
    const open = r.pick(ids);
    if (a.mode === "plain") {
      // every pairing of the card written and the card that grows, roomy and full, either as the writer
      const c = Math.floor(seed / 4) % 20, mine = ids[Math.floor(c / 4)]!, theirs = ids.filter((x) => x !== mine)[c % 4]!;
      await on(w, mine, (k) => ({ op: "edit", n: k, text: "+" }));
      let any = await rest();
      await retype(o, theirs, `${text.get(theirs)}\n1\n2\n3\n4`);
      any = (await rest(1500)) || any;
      await h.op(w, { op: "edit", n: 0, text: "+" });
      any = (await rest()) || any;
      cases++;
      if (any) bad++;
    } else if (a.mode === "drag") {
      for (let s = 0; s < 7; s++) {
        if (s % 3 === 0) await drag(o, r.pick(ids), rows());
        else if (s % 3 === 1) await move(o, r.chance(0.2) ? 360 : 0, rows() * 72 + 12);
        else await drop(o, r.chance(0.3));
        // the keyboard is the open card's: it is done before anything else
        if (r.chance(0.7)) await (r.chance(0.5) ? (await h.op(w, { op: "done" }), act(w, null, false)) : h.op(w, { op: "edit", n: r.int(5), text: lines() }));
        if (r.chance(0.3)) await h.op(w, { op: "done" });
        await rest();
      }
      await drop(o, r.chance(0.3));
    } else {
      for (let s = 0; s < 8; s++) {
        if (s === 0 || a.mode !== "still") await on(w, open, (k) => ({ op: "edit", n: k, text: r.chance(0.3) ? lines() : "+" }));
        if (a.mode === "both") await h.op(o, r.chance(0.2) ? { op: "done" } : { op: "edit", n: r.int(5), text: lines() });
        else await act(o, open, a.mode === "giveup");
        await rest();
      }
    }
    for (const d of [w, o]) await h.op(d, { op: "done" });
    await wait(8000);
    const [orders, places] = await compare();
    if (orders || places) {
      apart++;
      console.log(`seed ${seed}: ended apart${orders ? "" : ", in places only"}`);
    }
    // the hub's own end: the stores equal, nothing pending or held
    const { problems } = await h.check();
    const store = problems.filter((p) => !/shows cards' places/.test(p.problem));
    if (store.length) (lost++, console.log(`seed ${seed}: ${store.map((p) => p.problem).join("; ").slice(0, 300)}`));
  } finally {
    h.stop();
  }
}
console.log(`${a.pair} ${a.mode}: ${seeds.length} runs, ${apart} ended apart, ${differ} of ${rests} rests in other orders, ${off} in other places${cases ? `, ${bad} of ${cases} plain cases with a rest in another order` : ""}, ${lost} with another problem at the end`);
