// The B1 check itself, and that it fails on the hub when the edited card is left out of sight.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cases } from "./cases.ts";
import { matchOutOfSight, outOfSight, selectionOutOfSight, watchSight } from "./sight.ts";
import { Device, type Sight } from "./device.ts";
import { World } from "./world.ts";
import { PHONE } from "../web/test/fakes.ts";
import { BINARY } from "../scripts/fuzz/swift-devices.ts";
import type { Point } from "../web/types.ts";

const board = { x: 0, y: 120, w: 402, h: 374 };

test("a card inside what shows is in sight", () => {
  assert.equal(outOfSight({ focus: { x: 20, y: 200, w: 240, h: 48 }, caret: { x: 32, y: 212, w: 0, h: 24 }, visible: board }), null);
});

test("a card under the keyboard is out of sight", () => {
  assert.match(outOfSight({ focus: { x: 20, y: 520, w: 240, h: 48 }, caret: { x: 32, y: 532, w: 0, h: 24 }, visible: board }) ?? "", /edited card/);
});

test("a top bar scrolled off the screen is out of sight, the card in sight or not", () => {
  const card = { focus: { x: 20, y: 200, w: 240, h: 48 }, caret: { x: 32, y: 212, w: 0, h: 24 }, visible: board, screen: { x: 0, y: 0, w: 402, h: 494 } };
  assert.equal(outOfSight({ ...card, bar: { x: 0, y: 0, w: 402, h: 120 } }), null);
  assert.match(outOfSight({ ...card, bar: { x: 0, y: -60, w: 402, h: 120 } }) ?? "", /top bar/);
});

test("a card off the side is out of sight", () => {
  assert.notEqual(outOfSight({ focus: { x: 252, y: 200, w: 240, h: 48 }, caret: { x: 264, y: 212, w: 0, h: 24 }, visible: board }), null);
});

test("a card taller than what shows is in sight by its caret", () => {
  const focus = { x: 20, y: 0, w: 240, h: 900 };
  assert.equal(outOfSight({ focus, caret: { x: 32, y: 300, w: 0, h: 24 }, visible: board }), null);
  assert.notEqual(outOfSight({ focus, caret: { x: 32, y: 700, w: 0, h: 24 }, visible: board }), null);
});

test("a card within the app's 32 pt of filling what shows is in sight by its caret, as the app reveals only its line", () => {
  const focus = { x: 20, y: 100, w: 240, h: 360 };
  assert.equal(outOfSight({ focus, caret: { x: 32, y: 300, w: 0, h: 24 }, visible: board }), null);
});

test("nothing edited is nothing to check", () => {
  assert.equal(outOfSight({ focus: null, caret: null, visible: board }), null);
});

test("a failure names the focus, the caret and what shows", () => {
  assert.equal(outOfSight({ focus: { x: 20, y: 520, w: 240, h: 48 }, caret: { x: 32, y: 532, w: 0, h: 24 }, visible: board }),
    "the edited card at 20,520 240×48, its caret at 32,532 0×24, the board showing 0,120 402×374");
});

test("a search match inside what shows is in sight, and one off the board is not", () => {
  assert.equal(matchOutOfSight({ focus: null, caret: null, visible: board, found: { x: 20, y: 200, w: 240, h: 48 } }), null);
  assert.equal(matchOutOfSight({ focus: null, caret: null, visible: board, found: { x: 20, y: 520, w: 240, h: 48 } }),
    "the search match at 20,520 240×48, the board showing 0,120 402×374");
});

test("a search match too big to show whole is in sight by any of it, as the app centres it", () => {
  assert.equal(matchOutOfSight({ focus: null, caret: null, visible: board, found: { x: 20, y: 0, w: 240, h: 900 } }), null);
  assert.notEqual(matchOutOfSight({ focus: null, caret: null, visible: board, found: { x: 20, y: 600, w: 240, h: 900 } }), null);
});

test("no search match is nothing to check", () => {
  assert.equal(matchOutOfSight({ focus: null, caret: null, visible: board }), null);
});

const selected = { a: { x: 20, y: 200, w: 240, h: 48 }, b: { x: 20, y: 520, w: 240, h: 48 } };

test("only what a step newly selected must be in sight: what was selected before may be anywhere", () => {
  assert.equal(selectionOutOfSight({ focus: null, caret: null, visible: board, selected }, new Set(["a"])), null);
  assert.equal(selectionOutOfSight({ focus: null, caret: null, visible: board, selected }, new Set()), null);
  assert.equal(selectionOutOfSight({ focus: null, caret: null, visible: board, selected }, new Set(["b"])),
    "the item just selected at 20,520 240×48, the board showing 0,120 402×374");
});

test("items newly selected are in sight by any of one of them, as a lane picked by its header may reach under the bar", () => {
  const lane = { a: { x: 412, y: 200, w: 216, h: 540 } }, low = { x: 0, y: 58, w: 1200, h: 656 };
  assert.equal(selectionOutOfSight({ focus: null, caret: null, visible: low, selected: lane }, new Set(["a"])), null);
  const far = { ...selected, c: { x: 20, y: 1200, w: 240, h: 48 } };
  assert.equal(selectionOutOfSight({ focus: null, caret: null, visible: board, selected: far }, new Set(["a", "c"])), null);
  assert.notEqual(selectionOutOfSight({ focus: null, caret: null, visible: board, selected: far }, new Set(["b", "c"])), null);
  assert.match(selectionOutOfSight({ focus: null, caret: null, visible: board, selected: { ...far, d: { x: 20, y: 1300, w: 240, h: 48 } } }, new Set(["c", "d"])) ?? "",
    /^the 2 items just selected at 20,1200 240×148/);
});

/** A device whose edited card, from a tap on, is at `y(ms since the tap)`, and whose page has been told the size it
 * reads unless `untold(ms since the tap)`. */
class Moving extends Device {
  readonly kind = "test";
  now = 0;
  tapped = -1;
  y: (t: number) => number;
  untold: (t: number) => boolean;
  constructor(y: (t: number) => number, untold = (_t: number) => false) {
    super();
    this.y = y;
    this.untold = untold;
  }
  override async told() {
    return this.tapped < 0 || !this.untold(this.now - this.tapped);
  }
  async pointer() {}
  async key(_key: string) {}
  async scene(): Promise<never> {
    throw new Error("no scene");
  }
  async addCard() {
    return "";
  }
  async addLane() {
    return "";
  }
  async wait(ms: number) {
    this.now += ms;
  }
  override async tap(_p: Point) {
    this.tapped = this.now;
  }
  override async sight(): Promise<Sight> {
    return { focus: { x: 20, y: this.tapped < 0 ? 200 : this.y(this.now - this.tapped), w: 240, h: 48 }, caret: null, visible: board };
  }
}

test("a step that leaves the card at rest out of sight fails, naming the device and the step", async () => {
  await assert.rejects(watchSight(new Moving(() => 520)).tap({ x: 1, y: 2 }), /^Error: out of sight on test after tap\(\{"x":1,"y":2\}\): the edited card at 20,520/);
});

test("a card at rest out of sight for good says so", async () => {
  await assert.rejects(watchSight(new Moving(() => 520)).tap({ x: 1, y: 2 }), /, and still \d{4,} ms after the step$/);
});

test("a card that stands out of sight, then comes into sight, fails, saying when it came", async () => {
  await assert.rejects(watchSight(new Moving((t) => t < 1500 ? 520 : 200)).tap({ x: 1, y: 2 }), /, in sight only 1500 ms after the step$/);
});

test("a card under a keyboard the page reads but has yet to be told of passes once told and moved into sight", async () => {
  // the nightly's Chrome on the Android emulator: the keyboard read, drawn over the card, and its resize a second later
  await watchSight(new Moving((t) => t < 1000 ? 520 : 200, (t) => t < 1000)).tap({ x: 1, y: 2 });
});

test("a card out of sight once the page has been told fails, though it was untold first", async () => {
  await assert.rejects(watchSight(new Moving(() => 520, (t) => t < 1000)).tap({ x: 1, y: 2 }), /out of sight on test after tap/);
});

test("a card that comes to rest in sight passes, though it moved out of sight on the way", async () => {
  await watchSight(new Moving((t) => t < 600 ? 520 + t : 200)).tap({ x: 1, y: 2 });
});

test("a card in sight while the camera moves, at rest out of it, fails", async () => {
  await assert.rejects(watchSight(new Moving((t) => t < 400 ? 200 + t / 10 : 520)).tap({ x: 1, y: 2 }), /out of sight on test after tap/);
});

const zoomedOut = cases.find((c) => c.name.startsWith("a card made with a double tap at 25 %"))!;

test("the iOS new card's bug, planted, fails its case on the hub", { skip: !existsSync(BINARY) && "breezy-sim is not built", timeout: 120_000 }, async () => {
  const w = await World.start(["phone", "web"], 1, "reveal-current");
  try {
    // a keyboard that does not shrink the page, as the Home Screen app's seemed not to: nothing reveals the card again
    // before the first key, as the owner saw. Where it does, the plant stops the zoom half way instead, as in a tab.
    await w.hub.command(w.devices[0]!.d, { cmd: "screen", screen: { ...PHONE, keyboard: 0 } });
    await assert.rejects(zoomedOut.run({ devices: w.devices.map(watchSight), settle: () => w.settle() }), /out of sight on phone after doubleTap/);
  } finally {
    w.stop();
  }
});

test("the iOS new card's case passes on a phone whose keyboard does not shrink the page", { skip: !existsSync(BINARY) && "breezy-sim is not built", timeout: 120_000 }, async () => {
  const w = await World.start(["phone", "web"]);
  try {
    await w.hub.command(w.devices[0]!.d, { cmd: "screen", screen: { ...PHONE, keyboard: 0 } });
    await zoomedOut.run({ devices: w.devices.map(watchSight), settle: () => w.settle() });
  } finally {
    w.stop();
  }
});

test("a key is checked in two readings 20 ms apart, as nothing it starts waits to move", async () => {
  const d = new Moving(() => 200);
  await watchSight(d).key("a");
  assert.equal(d.now, 20);
});

test("a tap is checked in three readings 50 ms apart, as a keyboard may be on its way", async () => {
  const d = new Moving(() => 200);
  await watchSight(d).tap({ x: 1, y: 2 });
  assert.equal(d.now, 100);
});

/** A device that selects what `picks` gives for each tap, at rest where `at` puts each, all its cards when `all`. */
class Picking extends Device {
  readonly kind = "test";
  taps = 0;
  picks: string[][];
  at: Record<string, { x: number; y: number; w: number; h: number }>;
  all: boolean;
  constructor(picks: string[][], at: Picking["at"], all = false) {
    super();
    this.picks = picks;
    this.at = at;
    this.all = all;
  }
  async pointer() {}
  async key(_key: string) {}
  async scene() {
    const cards = Object.entries(this.at).map(([id, r]) => ({ id, ...r, selected: this.all || this.chosen().includes(id), held: false }));
    return { cards, lanes: [], turned: null, marquee: null, camera: { x: 0, y: 0, zoom: 1 } };
  }
  async addCard() {
    return "";
  }
  async addLane() {
    return "";
  }
  async wait() {}
  override async tap(_p: Point) {
    this.taps++;
  }
  private chosen() {
    return this.picks[this.taps - 1] ?? [];
  }
  override async sight(): Promise<Sight> {
    return { focus: null, caret: null, visible: board, selected: Object.fromEntries(this.chosen().map((id) => [id, this.at[id]!])) };
  }
}

test("a step that selects an item it leaves out of sight fails, naming the step", async () => {
  await assert.rejects(watchSight(new Picking([["b"]], selected)).tap({ x: 1, y: 2 }), /^Error: out of sight on test after tap\(\{"x":1,"y":2\}\): the item just selected at 20,520/);
});

test("an item selected out of sight by an earlier step, as a case scrolled it away, fails no later step", async () => {
  const d = watchSight(new Picking([["a"], ["a", "b"], ["a", "b"]], { ...selected, c: { x: 20, y: 1200, w: 240, h: 48 } }));
  await d.tap({ x: 1, y: 2 });
  await assert.rejects(d.tap({ x: 1, y: 2 }), /just selected at 20,520/);
  await d.tap({ x: 1, y: 2 });
});

test("selecting every card, as ⌘A does wherever they are, is no selection to keep in sight", async () => {
  await watchSight(new Picking([["a", "b"]], selected, true)).tap({ x: 1, y: 2 });
});
