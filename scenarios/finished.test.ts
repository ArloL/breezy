// What one has just finished stays on the other's screen while the next thing is begun, before the push of the first is
// answered: sampled every 8 ms, as the rules look only at rests. A finished gesture's card stays held
// until then, and the next gesture's or edit's first body is a keyframe, which says all its sender still tells (#720).
import { test } from "node:test";
import assert from "node:assert/strict";
import { World, type SimDevice } from "./world.ts";

type Line = "good" | "degraded";
type Seen = { x: number; y: number; text?: string; color?: number } | undefined;

/** `a` makes cards X and Y, then on a poor line does `first` to X and at once `then`; → each look of X on `b`, in turn. */
async function looks(kind: "web" | "swift", line: Line, first: (a: SimDevice, n: (id: string) => number, X: string) => Promise<void>, then: (a: SimDevice, n: (id: string) => number, X: string, Y: string) => Promise<void>, made = false) {
  const w = await World.start([kind, "web"], 5);
  try {
    const [a, b] = w.devices as [SimDevice, SimDevice];
    const ids = async () => (await a.scene()).cards.map((c) => c.id).sort();
    const make = async (x: number, text: string) => {
      const before = await ids();
      await a.op({ op: "newCard", x, y: 96, text });
      await w.settle();
      return (await ids()).find((id) => !before.includes(id))!;
    };
    const X = made ? "" : await make(96, "old X"), Y = await make(600, "old Y");
    for (const d of w.devices) Object.assign(d.d.link, { state: line, until: Infinity });
    const all = await ids(), n = (id: string) => all.indexOf(id), out: string[] = [];
    const watch = async (ms: number) => {
      for (let t = 0; t < ms; t += 8) {
        await w.wait(8);
        const cards = (await b.scene()).cards, c: Seen = cards.find((c) => (made ? c.text === "first" : c.id === X));
        const look = c ? `${Math.round(c.x)},${Math.round(c.y / 24)} ${c.color} ${JSON.stringify(c.text)}` : "none";
        if (look !== out.at(-1)) out.push(look);
      }
    };
    await first(a, n, X);
    await then(a, n, X, Y);
    await watch(8000);
    return out;
  } finally {
    w.stop();
  }
}

const mid = async (a: SimDevice, id: string) => {
  const r = (await a.scene()).cards.find((c) => c.id === id)!;
  return a.screen({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
};
const doubleClick = async (a: SimDevice, p: { x: number; y: number }) => {
  await a.pointer("down", p);
  await a.pointer("up", p);
  await a.wait(80);
  await a.pointer("down", p, { clicks: 2 });
  await a.pointer("up", p, { clicks: 2 });
};
/** Writes in X, and leaves the edit open, as the next press ends it. */
const write = async (a: SimDevice, _: unknown, X: string) => {
  await doubleClick(a, await mid(a, X));
  await a.type(" new X");
  await a.wait(1500);
};
const drag = (dy: number) => async (a: SimDevice, _: unknown, X: string) => {
  const p = await mid(a, X);
  await a.pointer("down", p);
  for (const f of [0.3, 0.6, 1]) (await a.pointer("move", { x: p.x, y: p.y + dy * f }), await a.wait(16));
  await a.pointer("up", { x: p.x, y: p.y + dy });
};
/** Each look comes once: none comes back after another. */
const never = (out: string[]) => assert.equal(new Set(out).size, out.length, out.join(" > "));

// the hub's Swift device does not edit: the Mac's editing is in its app
for (const line of ["good", "degraded"] as const) {
  test(`${line}: a card written and done stays as written on the other's screen while the next is written`, async () => {
    const out = await looks("web", line, write, async (a, _, __, Y) => {
      await doubleClick(a, await mid(a, Y));
      await a.type("z");
    });
    never(out);
    assert.match(out.at(-1)!, /new X/);
  });
  test(`${line}: a new card written and done stays on the other's screen while the next is made`, async () => {
    const out = await looks("web", line, async (a) => {
      await doubleClick(a, await a.screen({ x: 200, y: 504 }));
      await a.type("first");
      await a.wait(1500);
    }, async (a) => {
      await doubleClick(a, await a.screen({ x: 700, y: 504 }));
      await a.type("second");
    }, true);
    never(out);
    assert.match(out.at(-1)!, /first/);
  });
  test(`${line}: a card written and done stays as written while another is dragged`, async () => {
    const out = await looks("web", line, write, (a, n, _, Y) => drag(200)(a, n, Y));
    never(out);
    assert.match(out.at(-1)!, /new X/);
  });
  test(`${line}: a card written and done, then recoloured, shows as written in the new colour`, async () => {
    const out = await looks("web", line, write, async (a) => {
      await a.key("Escape");
      await a.wait(40);
      await a.key("3");
    });
    // whatever its colour
    never(out.map((l) => l.replace(/ \d /, " ")).filter((l, i, all) => l !== all[i - 1]));
    assert.match(out.at(-1)!, / 3 ".*new X/);
  });
}

// on a poor line the relay may say who holds a card over a second after its place came direct, and the place lapses
for (const kind of ["web", "swift"] as const) {
  test(`${kind}: a card dragged and let go stays where it landed while another is dragged`, async () => {
    const out = await looks(kind, "good", drag(300), (a, n, _, Y) => drag(300)(a, n, Y));
    // on its way it passes no place twice, and is not back where it began
    never(out);
    assert.ok(!out.slice(1).includes(out[0]), out.join(" > "));
  });
}
