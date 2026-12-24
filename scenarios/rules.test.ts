// Two people's drawn steps in one lane on the hub's fakes (scenarios/rules.ts), which must break no rule at any rest; a
// run that does is shrunk to the fewest steps that still do. RULES_SEEDS=from:count draws others, as the nightly does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { draw, PAIRS, play, shrink, wrong } from "./rules.ts";
import type { Scene } from "./device.ts";

const [from, count] = (process.env.RULES_SEEDS ?? "1:100").split(":").map(Number) as [number, number];
const STEPS = Number(process.env.RULES_STEPS ?? 40);
/** RULES_PAIR=mixed or swift plays the Mac's core beside the phone, or two of it. */
const PAIR = (process.env.RULES_PAIR ?? "web") as keyof typeof PAIRS, kinds = PAIRS[PAIR];
if (!kinds) throw new Error(`RULES_PAIR is ${Object.keys(PAIRS).join(", ")}, not ${PAIR}`);

const card = (id: string, y: number, h = 48) => ({ id, x: 24, y, w: 240, h, selected: false, held: false });
const scene = (cards: ReturnType<typeof card>[], turned: string | null = null): Scene =>
  ({ cards, lanes: [{ id: "l", x: 0, y: 0, w: 288, h: 240, selected: false, held: false }], turned, marquee: null, camera: { x: 0, y: 0, zoom: 1 } });

test("a card on another, and one out of its lane's end, are wrong; a held, a turned and a loose one are not", () => {
  assert.equal(wrong(scene([card("a", 72), card("b", 144), { ...card("c", 96), x: 400 }]), new Set()), null);
  assert.equal(wrong(scene([card("a", 72, 120), card("b", 144)]), new Set())?.[0], "no card covers another in a lane");
  assert.equal(wrong(scene([card("a", 72, 120), card("b", 144)]), new Set(["b"])), null);
  assert.equal(wrong(scene([card("a", 72, 120), card("b", 144)], "a"), new Set()), null);
  assert.equal(wrong(scene([card("a", 72), card("b", 144, 120)]), new Set())?.[0], "a lane holds its cards");
});

for (let seed = from; seed < from + count; seed++) {
  test(`two people in a lane break no rule: ${PAIR} seed ${seed}`, async () => {
    const steps = draw(seed, STEPS), b = await play(seed, steps, undefined, kinds);
    if (!b) return;
    const few = await shrink(seed, steps.slice(0, b.at + 1), b.rule, kinds);
    assert.fail(`"${b.rule}" is broken: ${b.what}\nafter ${JSON.stringify(few)}`);
  });
}
