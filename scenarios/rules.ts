// Two people in one lane, a mouse and a phone, on the hub's fakes: steps as data, drawn from a seed, and what is always
// wrong on a board, looked for at each step's rest. An edit or a drag may stay open while the other acts.
import { Rng } from "../scripts/fuzz/rng.ts";
import type { Point } from "../web/types.ts";
import { PHONES, World, type Kind, type Scene, type SceneItem, type SimDevice } from "./world.ts";

/** `card` counts the scene's cards; `fx` and `fy` are fractions of the lane. `open` writes in a card and `hold` drags
 * one, and both keep it until that device's `letGo`, or its next step of another kind. */
export type Step = { by: 0 | 1 } & (
  | { do: "make" | "drag" | "hold"; card: number; fx: number; fy: number; lines: number }
  | { do: "write" | "open" | "swipe"; card: number; lines: number }
  | { do: "undo" }
  | { do: "letGo"; giveUp: boolean });

export interface Broken { rule: string; what: string; at: number }

export function draw(seed: number, n: number): Step[] {
  const r = new Rng(seed);
  return Array.from({ length: n }, (): Step => {
    const by = r.int(2) as 0 | 1, at = { by, card: r.int(1000), fx: r.float(), fy: r.float(), lines: r.pick([0, 0, 1, 3, 8]) };
    // a swipe is a finger's
    const what = r.weighted({ make: 5, write: 4, drag: 4, swipe: by ? 4 : 0, undo: 1, open: 3, hold: 2, letGo: 3 })!;
    return what === "undo" ? { by, do: what } : what === "letGo" ? { by, do: what, giveUp: r.chance(0.3) } : { ...at, do: what };
  });
}

/** Two rules are looked for only with RULES_ALL=1, as main breaks them (#703). */
const ALL = process.env.RULES_ALL === "1";
const text = (lines: number) => `w${"\n2".repeat(lines)}`;
/** Where the cards nobody holds are. */
const places = (s: Scene) => s.cards.filter((c) => !c.held && !c.raised).map((c) => `${c.id.slice(0, 4)} ${c.x},${c.y}`).sort().join(" ");
/** The cards as drawn from the top, by id. */
const order = (s: Scene) => s.cards.toSorted((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1)).map((c) => c.id.slice(0, 4)).join(" ");
const box = (c: SceneItem) => `${c.id.slice(0, 4)} at ${c.y}+${c.h}`;

/** The first rule a device's scene at rest breaks, but for the cards `kept`, which someone holds or writes (#649). */
export function wrong(s: Scene, kept: Set<string>): [rule: string, what: string] | null {
  for (const l of s.lanes) {
    // a card is a lane's by its middle, as a loose card beside others is not; a turned card shows its back, larger
    const cards = s.cards.filter((c) => !kept.has(c.id) && c.id !== s.turned && c.x + c.w / 2 > l.x && c.x + c.w / 2 < l.x + l.w && c.y + c.h / 2 > l.y && c.y < l.y + l.h);
    for (const [i, a] of cards.entries()) for (const b of cards.slice(i + 1)) if (Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y)) return ["no card covers another in a lane", `${box(a)} and ${box(b)}`];
    const out = cards.find((c) => c.y + c.h > l.y + l.h);
    if (out) return ["a lane holds its cards", `${box(out)}, the lane ends at ${l.y + l.h}`];
  }
  return null;
}

/** The pairs that play: the web's desktop and phone, the Mac's core beside the phone, and two Macs. A Mac has a mouse
 * and no finger: the second of two holds and drops with its mouse, and its swipes are no step. */
export const PAIRS = { web: ["web", "android"], mixed: ["swift", "android"], swift: ["swift", "swift"] } satisfies Record<string, [Kind, Kind]>;

/** Plays `steps` on `kinds` sharing a lane, a desktop browser and an Android phone unless told; the first rule broken at
 * a rest, or null. */
export async function play(seed: number, steps: Step[], log: (line: string) => void = () => {}, kinds: [Kind, Kind] = PAIRS.web): Promise<Broken | null> {
  const w = await World.start(kinds, seed);
  try {
    const ds = w.devices as [SimDevice, SimDevice];
    await ds[0].addLane(260, 300);
    await w.settle();
    /** What each device keeps open: an edit, or a drag and where its pointer is on the screen. */
    const open: ("edit" | Point | null)[] = [null, null];
    /** The cards each one writes or holds, which the other's scene does not mark. */
    const theirs = [new Set<string>(), new Set<string>()];
    /** The card a finger pressed, as it lay then, the one it dropped in this step, and the last it dropped where it lay:
     * that one stays selected, as after a hold that strayed, and a swipe on it moves it. */
    let pressed: SceneItem | null = null, dropped: SceneItem | null = null, strayed: string | null = null, touched = "";
    const finger = (by: number) => !!PHONES[kinds[by]!];
    const pointer = (by: number, phase: "down" | "move" | "up" | "cancel", p: Point) => (finger(by) ? ds[by]!.fingers(phase, [[0, p]]) : ds[by]!.pointer(phase, p));
    const letGo = async (by: number, giveUp = false) => {
      const o = open[by];
      open[by] = null;
      theirs[by]!.clear();
      if (o === "edit") await ds[by]!.op({ op: "done" });
      else if (o) {
        await pointer(by, giveUp ? "cancel" : "up", o);
        if (finger(by)) dropped = pressed;
      }
    };
    const stray = (phone: Scene) => {
      const lay = dropped && phone.cards.find((x) => x.id === dropped!.id);
      if (dropped) strayed = lay?.x === dropped.x && lay.y === dropped.y ? dropped.id : null;
      dropped = null;
    };
    for (const [at, s] of steps.entries()) {
      // one who writes goes on writing
      const more = open[s.by] === "edit" && (s.do === "open" || s.do === "write");
      if (open[s.by] && !more) {
        await letGo(s.by, s.do === "letGo" && s.giveUp);
      }
      const d = ds[s.by]!, sc = await d.scene(), l = sc.lanes[0];
      if (finger(s.by)) stray(sc);
      // undone
      if (!l) continue;
      // every other swipe starts on the card the finger last wrote or dropped, as a person reads on from there
      const c = "card" in s ? (s.do === "swipe" && s.card % 2 && sc.cards.find((x) => x.id === touched)) || sc.cards[s.card % Math.max(1, sc.cards.length)] : undefined;
      if (s.do === "swipe" && !finger(s.by)) continue;
      if (s.by && c && s.do !== "swipe") touched = c.id;
      /** As the device's operations count its cards. */
      const n = c ? sc.cards.map((x) => x.id).sort().indexOf(c.id) : 0;
      const grip = c && { x: c.x + c.w / 2, y: c.y + 12 }, to = "fx" in s ? { x: l.x + 60 + s.fx * 100, y: l.y + 50 + s.fy * Math.max(60, l.h) } : null;
      if (s.do === "make") await d.op({ op: "newCard", ...to!, text: text(s.lines) });
      else if (s.do === "undo") await d.op({ op: "undo" });
      else if (s.do === "letGo") {}
      else if (!c || !grip) continue;
      else if (s.do === "write" && !more) await d.op({ op: "type", n, text: text(s.lines) });
      else if (s.do === "open" || s.do === "write") {
        await d.op({ op: "edit", n, text: text(s.lines) });
        if (!open[s.by]) theirs[s.by]!.add(c.id);
        open[s.by] = "edit";
      }
      else if (s.do === "drag" || s.do === "hold") {
        if (finger(s.by)) pressed = c;
        const [a, b] = [await d.screen(grip), await d.screen(to!)];
        await pointer(s.by, "down", a);
        // past a finger's hold
        await d.wait(finger(s.by) ? 450 : 16);
        for (const f of [0.3, 0.7, 1]) (await pointer(s.by, "move", { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }), await d.wait(16));
        open[s.by] = b;
        for (const x of (await d.scene()).cards) if (x.held || x.raised) theirs[s.by]!.add(x.id);
        if (s.do === "drag") await letGo(s.by);
      } else await d.touchDrag(grip, { x: grip.x, y: grip.y - 90 }, { hold: false });
      await w.settle();
      const scenes = [await ds[0].scene(), await ds[1].scene()];
      log(`${at} ${JSON.stringify(s)}: ${scenes.map((x) => x.cards.map((c) => `${box(c)}${c.held ? "h" : ""}${c.raised ? "r" : ""}${c.selected ? "s" : ""}`).join(" ")).join(" | ")}`);
      const kept = new Set([...theirs[0]!, ...theirs[1]!, ...[sc, ...scenes].flatMap((x) => x.cards.filter((c) => c.held || c.raised).map((c) => c.id))]);
      const lies = (x: Scene) => places({ ...x, cards: x.cards.filter((c) => !kept.has(c.id)) });
      stray(scenes[1]);
      if (s.by && s.do === "make") touched = scenes[1].cards.find((x) => !sc.cards.some((y) => y.id === x.id))?.id ?? touched;
      if (ALL && s.do === "swipe" && c!.id !== strayed && lies(scenes[1]) !== lies(sc)) return { at, rule: "a swipe that takes no hold moves no card", what: `${lies(sc)} > ${lies(scenes[1])}` };
      for (const [i, x] of scenes.entries()) {
        const found = wrong(x, kept);
        if (found) return { at, rule: found[0], what: `device ${i}: ${found[1]}` };
      }
      if (ALL && !open[0] && !open[1] && places(scenes[0]) !== places(scenes[1])) return { at, rule: "all screens draw one order once nobody holds anything", what: `${order(scenes[0])} at ${places(scenes[0])} | ${order(scenes[1])} at ${places(scenes[1])}` };
    }
    return null;
  } finally {
    w.stop();
  }
}

/** The fewest of `steps` found that still break `rule`, dropping one at a time from the last. */
export async function shrink(seed: number, steps: Step[], rule: string, kinds: [Kind, Kind] = PAIRS.web) {
  let kept = steps;
  for (let i = kept.length - 1; i >= 0; i--) {
    const fewer = kept.toSpliced(i, 1);
    if ((await play(seed, fewer, undefined, kinds))?.rule === rule) kept = fewer;
  }
  return kept;
}
