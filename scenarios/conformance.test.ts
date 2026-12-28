// The same input on the Swift core and the web core ends with the same scene, noted as the same input and transitions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { centre, item } from "./world.ts";
import type { SceneItem } from "./device.ts";
import { misshapen, parity, type Steps } from "./parity/core.ts";
import { Flight } from "../web/flight.ts";

test("a recording is held to web/flight.ts's shape", () => {
  const f = new Flight({ now: () => 0, wall: () => 0 });
  f.note("input", "press", { x: 1, y: 2, clicks: 1 });
  const r = f.recording();
  assert.equal(misshapen(r), null);
  // as BreezyKit's left it out
  const { context, ...without } = r;
  assert.equal(misshapen(without), "keys dropped,entries,origin,schema");
  assert.equal(misshapen({ ...r, entries: [[0, "click", "press"]] }), "entry 0's kind click");
  assert.equal(misshapen({ ...r, entries: [[5, "input", "press"], [4, "input", "release"]] }), "entry 1's t 4 after 5");
});

test("a recording's frames are held to web/flight.ts's shape too", () => {
  const f = new Flight({ now: () => 0, wall: () => 0 });
  f.note("input", "press", { x: 1, y: 2, clicks: 1 });
  f.frame(Flight.frameFields.slice(1).map(() => 0));
  const r = f.recording();
  assert.equal(misshapen(r), null);
  assert.equal(misshapen({ ...r, frames: { fields: ["t"], rows: [["x"]] } }), "frame 0 not numbers or nulls");
  assert.equal(misshapen({ ...r, frames: { fields: ["t", "zoom"], rows: [[0]] } }), "frame 0 not as long as the fields");
});

const laneAndCards: Steps = async (d, made) => {
  made.push(await d.addLane(144, 360));
  made.push(await d.addCard(600, 72));
  made.push(await d.addCard(600, 240));
  made.push(await d.addCard(24, 72));
};

parity("a card dragged into a lane", laneAndCards, async (d, made) => {
  const s = await d.scene();
  await d.drag(centre(item(s, made[1]!)), centre(item(s, made[0]!)));
});

parity("a card dragged out of a stack", laneAndCards, async (d, made) => {
  const s = await d.scene();
  await d.drag(centre(item(s, made[3]!)), { x: 900, y: 600 });
});

parity("a lane dragged by its header carries its cards", laneAndCards, async (d, made) => {
  const s = await d.scene();
  const l = item(s, made[0]!);
  // low in the header, out of the zone where a drag scrolls the board, which the Swift core leaves to its view
  await d.drag({ x: l.x + 100, y: l.y + 40 }, { x: l.x + 400, y: l.y + 160 });
});

parity("a lane resized by its corner", laneAndCards, async (d, made) => {
  const l = item(await d.scene(), made[0]!);
  await d.drag({ x: l.x + l.w - 5, y: l.y + l.h - 5 }, { x: l.x + l.w + 200, y: l.y + l.h - 100 });
});

// on the line below a lane's header and the one beside its corner, which the grid and the board's edge snap points to
parity("a click on the line below a lane's header is the board's", laneAndCards, async (d, made) => {
  const l = item(await d.scene(), made[0]!);
  await d.click({ x: l.x + 100, y: l.y + 24 });
  await d.click({ x: l.x + 100, y: l.y + 48 });
});

parity("a click on the line beside a lane's corner is the board's", laneAndCards, async (d, made) => {
  const l = item(await d.scene(), made[0]!);
  await d.click({ x: l.x + l.w - 20, y: l.y + l.h - 10 });
});

parity("a box selects what it touches", laneAndCards, async (d) => {
  await d.drag({ x: 1000, y: 600 }, { x: 610, y: 100 });
});

parity("a click selects, another elsewhere clears", laneAndCards, async (d, made) => {
  const s = await d.scene();
  await d.click(centre(item(s, made[1]!)));
});

parity("a colour picked recolours the card clicked, and ⌫ deletes another", laneAndCards, async (d, made) => {
  const s = await d.scene();
  await d.click(centre(item(s, made[1]!)));
  await d.colour(4);
  await d.click(centre(item(s, made[3]!)));
  await d.key("Backspace");
});

parity("Space turns the card clicked over", laneAndCards, async (d, made) => {
  const s = await d.scene();
  await d.click(centre(item(s, made[2]!)));
  await d.key(" ");
});

parity("⌘X and ⌘V of a card dragged onto another, then Space, turns the one pasted, not the one under the pointer", async (d, made) => {
  made.push(await d.addCard(200, 500), await d.addCard(600, 200));
}, async (d, made) => {
  const s = await d.scene(), under = item(s, made[0]!);
  await d.drag(centre(item(s, made[1]!)), { x: under.x + under.w - 30, y: under.y + 10 });
  await d.key("x", { meta: true });
  await d.key("v", { meta: true });
  await d.key(" ");
});

parity("a double-click on a card's corner turns it, and on another's turns that one", laneAndCards, async (d, made) => {
  const corner = (i: SceneItem) => ({ x: i.x + i.w - 8, y: i.y + i.h - 8 });
  await d.doubleClick(corner(item(await d.scene(), made[1]!)));
  // one its back does not cover: a double-click on a card's body edits, which the Swift core leaves to the Mac app
  await d.doubleClick(corner(item(await d.scene(), made[3]!)));
});

parity("⌘Z undoes a drag into a lane, and ⇧⌘Z does it again", laneAndCards, async (d, made) => {
  const s = await d.scene();
  await d.drag(centre(item(s, made[1]!)), centre(item(s, made[0]!)));
  await d.key("z", { meta: true });
  await d.key("z", { meta: true, shift: true });
});

parity("⌘X, a click, ⌘V puts a card below the one clicked in a lane, and at the lane's end after one on its blank", laneAndCards, async (d, made) => {
  const s = await d.scene(), l = item(s, made[0]!);
  for (const [id, at] of [[made[1]!, centre(item(s, made[3]!))], [made[2]!, { x: l.x + 100, y: l.y + l.h - 100 }]] as const) {
    await d.click(centre(item(await d.scene(), id)));
    await d.key("x", { meta: true });
    await d.click(at);
    await d.key("v", { meta: true });
  }
});

parity("⌘C ⌘V copies a lane card below it and a free card into clear space; ⌘X ⌘V puts them back", laneAndCards, async (d, made) => {
  const s = await d.scene();
  await d.drag(centre(item(s, made[1]!)), centre(item(s, made[0]!)));
  for (const keys of [["c", "v"], ["x", "v"]])
    for (const id of [made[1]!, made[2]!]) {
      await d.click(centre(item(await d.scene(), id)));
      for (const k of keys) await d.key(k, { meta: true });
    }
});
