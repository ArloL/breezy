#!/usr/bin/env node
// How often two devices dropping lanes on lanes end with lanes lying on each other, or with boards that differ: the
// fuzzer's hub with its own draw of operations, no faults. Four lanes side by side, then cards, and lanes dragged
// far enough to meet. Nobody acts while another's gesture runs, unless --together.
//   node scripts/lanes-on-lanes.ts [--seeds 1-300] [--steps 60] [--web 2] [--swift 0] [--together] [--verbose]
import { parseArgs } from "node:util";
import { Hub } from "./fuzz/hub.ts";
import * as V from "./fuzz/virtual.ts";

const { values: a } = parseArgs({
  options: { seeds: { type: "string", default: "1-300" }, steps: { type: "string", default: "60" }, web: { type: "string", default: "2" }, swift: { type: "string", default: "0" }, together: { type: "boolean" }, verbose: { type: "boolean" } },
});
const [lo, hi = lo] = a.seeds.split("-").map(Number);

type Device = Hub["devices"][number];

class Lanes extends Hub {
  made = 0;
  drops = 0;
  overlap = false;
  lanes: unknown;

  override async randomOp(d: Device) {
    const r = this.rngOps;
    if (!d.opened) return this.openBoard(d);
    if (!a.together && this.gestures > 0) return;
    if (this.made < 4) return this.op(d, { op: "addLane", x: this.made++ * 312, y: 0 });
    const n = r.int(1000);
    switch (r.weighted({ addCard: 4, drag: 3, dragLane: 6, undo: 1 })) {
      case "addCard":
        return this.op(d, { op: "addCard", x: r.int(4) * 312 + 24, y: 72 + r.int(20) * 24 });
      case "drag":
        return this.gesture(d, { op: "press", n, count: 1, lane: false });
      case "undo":
        return this.op(d, { op: "undo" });
      case "dragLane":
        return this.far(d, n);
    }
  }

  /** A lane dragged by its header and let go on another lane, or near where it was: by pointer
   * events, as the hub's `release` lets a web device go where it pressed. */
  async far(d: Device, n: number) {
    const r = this.rngOps;
    if (d.kind === "web") await this.command(d, { cmd: "camera", cam: { x: 0, y: 0, zoom: 1 } });
    const lanes = ((await this.command(d, { cmd: "scene" })) as { lanes: { id: string; x: number; y: number }[] } | null)?.lanes ?? [];
    const l = lanes.sort((p, q) => (p.id < q.id ? -1 : 1))[n % (lanes.length || 1)];
    if (!l) return;
    d.gesture = true;
    this.gestures++;
    this.drops++;
    const p = { x: l.x + 24, y: l.y + 24 };
    await this.op(d, { op: "pointer", phase: "down", ...p });
    // onto another lane, more or less, two times in three
    const m = r.pick(lanes), on = r.chance(0.67), off = () => (r.int(7) - 3) * 60;
    const dx = (on ? m.x - l.x : 0) + off(), dy = (on ? m.y - l.y : 0) + off(), moves = 2 + r.int(5);
    let t = V.now;
    for (let i = 1; i <= moves; i++) {
      t += r.between(16, 80);
      const at = { x: p.x + Math.round((dx * i) / moves), y: p.y + Math.round((dy * i) / moves) };
      this.at(t, "drag", async () => d.gesture && !d.frozen && (await this.op(d, { op: "pointer", phase: "move", ...at })));
    }
    this.at(t + r.between(16, 200), "release", async () => {
      if (!d.gesture) return;
      d.gesture = false;
      this.gestures--;
      await this.op(d, { op: "pointer", phase: "up", x: p.x + dx, y: p.y + dy });
    });
  }

  override async check() {
    this.overlap = false;
    for (const d of this.devices) this.overlap ||= !!(await this.command(d, { cmd: "state" })).shown?.overlap;
    this.lanes = Object.values((await this.command(this.devices[0], { cmd: "state" })).boards).map((b) => b.lanes.map((l) => [l.x, l.y, l.w, l.h]));
    return super.check();
  }
}

let last: unknown;
let overlapping = 0, differing = 0, other = 0, drops = 0;
for (let seed = lo; seed <= hi; seed++) {
  const h = new Lanes({ seed, steps: Number(a.steps), web: Number(a.web), swift: Number(a.swift), faults: false, restore: false, probes: 0, log: () => {} });
  const r = await h.run();
  last = [r.stats.ops, h.lanes];
  const differs = r.problems.filter((p) => /differ|other than device|other than its store|stacked/.test(p.problem));
  drops += h.drops;
  if (h.overlap) overlapping++;
  if (differs.length) differing++;
  else if (!r.ok) other++;
  if (a.verbose && (h.overlap || !r.ok)) console.log(`seed ${seed}:${h.overlap ? " lanes overlap;" : ""} ${r.problems.map((p) => p.problem).join("; ").slice(0, 300)}`);
}
if (a.verbose) console.log(JSON.stringify(last));
console.log(`${hi - lo + 1} runs, ${drops} lanes dropped: ${overlapping} end with lanes on lanes, ${differing} with boards that differ, ${other} with another problem`);
process.exit(0);
