// The monkey's scene rules on the hub's fakes, on virtual time: a try at whether the cheaper place finds the same.
//   node monkey/hub.ts <from> <count> [steps]
setTimeout(() => { console.log("DEADLINE"); process.exit(2); }, 420_000).unref();
import { World, type Kind } from "../scenarios/world.ts";
import { Rng } from "../scripts/fuzz/rng.ts";
const [from, count, steps] = [+process.argv[2]!, +process.argv[3]!, +(process.argv[4] ?? 40)];
const found = new Map<string, string[]>();
const t0 = Date.now();
let done = 0, errs = 0;
for (let seed = from; seed < from + count; seed++) {
  const r = new Rng(seed), w = await World.start(["web", "android"] as Kind[], seed), log: string[] = [];
  const said = new Set<string>();
  const hit = (rule: string, what: string) => { if (said.has(rule)) return; said.add(rule); found.set(rule, [...found.get(rule) ?? [], `seed ${seed} step ${log.length}: ${what} after ${log.slice(-3).join(" > ")}`]); };
  try {
    const ds = w.devices as any[];
    await ds[0].addLane(260, 300);
    await w.settle();
    const lines = () => "w" + r.int(100) + "\n2".repeat(r.pick([0, 0, 1, 3, 8]));
    for (let i = 0; i < steps; i++) {
      const j = r.int(2), d = ds[j], s = await d.scene(), n = r.int(1000);
      const c = s.cards[n % Math.max(1, s.cards.length)], l = s.lanes[0];
      const inLane = { x: l.x + 60 + r.int(100), y: l.y + 50 + r.int(Math.max(60, l.h)) };
      const kind = r.weighted({ make: 5, type: 4, drag: 4, swipe: j ? 4 : 0, undo: 1 } as any) as string;
      let before: string | null = null;
      try {
        if (kind === "make") await d.op({ op: "newCard", x: inLane.x, y: inLane.y, text: lines() });
        else if (!c) continue;
        else if (kind === "type") await d.op({ op: "type", n, text: lines() });
        else if (kind === "drag") await (j ? d.touchDrag({ x: c.x + c.w / 2, y: c.y + 12 }, inLane) : d.drag({ x: c.x + c.w / 2, y: c.y + 12 }, inLane));
        else if (kind === "swipe") {
          // the card last touched, as after Done or a drop: then a swipe that starts on it
          before = JSON.stringify(s.cards.map((x: any) => [x.id, Math.round(x.x), Math.round(x.y)]).sort());
          await d.touchDrag({ x: c.x + c.w / 2, y: c.y + 12 }, { x: c.x + c.w / 2, y: c.y - 90 }, { hold: false });
        } else await d.op({ op: "undo" });
      } catch (e) { errs++; log.push(`${j}:${kind}!`); continue; }
      log.push(`${j}:${kind}`);
      await w.settle();
      const scenes = [await ds[0].scene(), await ds[1].scene()];
      if (before !== null) {
        const now = JSON.stringify(scenes[1].cards.map((x: any) => [x.id, Math.round(x.x), Math.round(x.y)]).sort());
        const was = JSON.parse(before) as [string, number, number][], is = JSON.parse(now) as [string, number, number][];
        const moved = was.filter((x) => { const y = is.find((q) => q[0] === x[0]); return !y || y[1] !== x[1] || y[2] !== x[2]; });
        if (now !== before) hit("swipe-changed", `a swipe from card ${c.id.slice(0, 4)} (selected ${c.selected}, held ${c.held}, turned ${s.turned === c.id}) at ${Math.round(c.x)},${Math.round(c.y)} zoom ${s.camera.zoom.toFixed(2)} moved ${moved.map((x) => `${x[0].slice(0, 4)} ${x[1]},${x[2]}>${is.find((q) => q[0] === x[0])?.slice(1)}`).join("; ")}; editor ${JSON.stringify((await d.editor().catch(() => null))?.text?.slice(0, 10) ?? null)}`);
      }
      for (const [k, sc] of scenes.entries()) for (const ln of sc.lanes) {
        const inl = sc.cards.filter((x: any) => !x.held && !x.raised && x.id !== sc.turned && x.x + x.w / 2 > ln.x && x.x + x.w / 2 < ln.x + ln.w && x.y + x.h / 2 > ln.y && x.y < ln.y + ln.h);
        for (const [a, x] of inl.entries()) for (const y of inl.slice(a + 1)) if (Math.min(x.y + x.h, y.y + y.h) - Math.max(x.y, y.y) > 6) hit("overlap", `device ${k}: ${Math.round(x.y)}+${Math.round(x.h)} and ${Math.round(y.y)}+${Math.round(y.h)}`);
        for (const x of inl) if (x.y + x.h > ln.y + ln.h + 6) hit("out-of-lane", `device ${k}: a card ends ${Math.round(x.y + x.h - ln.y - ln.h)} below its lane`);
      }
      const strip = (sc: any) => JSON.stringify({ c: sc.cards.map((x: any) => [x.id, x.x, x.y, x.w, x.h, x.text]).sort(), l: sc.lanes.map((x: any) => [x.id, x.x, x.y, x.w, x.h]).sort() });
      if (strip(scenes[0]) !== strip(scenes[1])) hit("diverged", "the two differ at rest, heights too");
    }
    done++;
  } catch (e) { console.log("seed", seed, "ERR", String(e).slice(0, 160)); } finally { w.stop(); }
}
console.log(`${done} of ${count} seeds, ${steps} steps each, ${errs} steps that threw, ${Math.round((Date.now() - t0) / 1000)} s`);
for (const [rule, v] of found) console.log(`${rule}: ${v.length} seeds\n   ${v.slice(0, 3).join("\n   ")}`);
process.exit(0);
