// Two people's drawn steps in one lane on the hub's fakes (scenarios/rules.ts), which must break no rule at any rest; a
// run that does is shrunk to the fewest steps that still do. RULES_SEEDS=from:count draws others, as the nightly does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { draw, play, shrink, wrong } from "./rules.ts";
import type { Step } from "./rules.ts";
import type { Scene } from "./device.ts";

const [from, count] = (process.env.RULES_SEEDS ?? "1:100").split(":").map(Number) as [number, number];
const STEPS = Number(process.env.RULES_STEPS ?? 40);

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

test("a card written in, restacked on its writer's device as the other makes a card beside it, covers none on the other's screen as that one writes on (#720, seed 30538)", async () => {
  // as shrunk
  const steps: Step[] = [
    { by: 0, card: 430, fx: 0.45503741077651816, fy: 0.1520599350301377, lines: 3, do: "make" },
    { by: 1, card: 959, fx: 0.9183300566420751, fy: 0.9329033349231125, lines: 0, do: "make" },
    { by: 0, card: 446, fx: 0.8483016980214431, fy: 0.7306907552096771, lines: 0, do: "make" },
    { by: 0, card: 561, fx: 0.8066585221693683, fy: 0.3961823148259289, lines: 0, do: "make" },
    { by: 0, card: 725, lines: 1, do: "open" },
    { by: 1, card: 634, fx: 0.16982087058279072, fy: 0.9377020438731182, lines: 0, do: "make" },
    { by: 1, card: 855, lines: 8, do: "write" },
  ];
  assert.equal(await play(30538, steps), null);
});

for (let seed = from; seed < from + count; seed++) {
  test(`two people in a lane break no rule: seed ${seed}`, async () => {
    const steps = draw(seed, STEPS), b = await play(seed, steps);
    if (!b) return;
    const few = await shrink(seed, steps.slice(0, b.at + 1), b.rule);
    assert.fail(`"${b.rule}" is broken: ${b.what}\nafter ${JSON.stringify(few)}`);
  });
}
