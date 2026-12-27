import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as R from "../rules.ts";
import type { Board, Card, Lane } from "../types.ts";

const board = (cards: Card[] = [], lanes: Lane[] = []): Board => ({ cards, lanes });
const card = (id: string, x: number, y: number, text = "t"): Card => ({ id, x, y, w: 240, text, color: 1 });
const lane = (id: string, x: number, y: number, w = 480, h = 720): Lane => ({ id, x, y, w, h, title: "Lane" });
const h48 = () => 48;
const ys = (b: Board, ...ids: string[]) => ids.map((id) => R.card(b, id)!.y);

function drag(b: Board, ids: string[]) {
  return {
    origins: ids.map((id) => ({ id, x: R.card(b, id)!.x, y: R.card(b, id)!.y })),
    room: { base: R.layout(b, new Set(ids)), heightOf: h48 },
  };
}

const stackBoard = (h = 480) => board([card("a", 24, 72), card("b", 24, 144), card("d", 600, 72)], [lane("l", 0, 0, 480, h)]);

test("snap rounds to the nearest grid line, halves away from zero", () => {
  assert.deepEqual([35, 37, -37, 36, -36, -5].map(R.snap), [24, 48, -48, 48, -48, 0]);
});

test("addCard snaps and starts empty", () => {
  const b = board();
  const c = R.card(b, R.addCard(b, 40, 56))!;
  assert.deepEqual([c.x, c.y, c.w, c.text, c.notes, c.color], [48, 48, 240, "", undefined, 1]);
});

test("moveCards snaps relative to the drag origins", () => {
  const b = board([card("a", 0, 0), card("b", 48, 24)]);
  R.moveCards(b, [{ id: "a", x: 0, y: 0 }, { id: "b", x: 48, y: 24 }], 32, 10);
  assert.deepEqual([R.card(b, "a")!.x, R.card(b, "a")!.y, R.card(b, "b")!.x, R.card(b, "b")!.y], [24, 0, 72, 24]);
});

test("finishEdit trims trailing whitespace", () => {
  const b = board([card("a", 0, 0, "Idea\nmore\n\n")]);
  R.finishEdit(b, "a");
  assert.equal(R.card(b, "a")!.text, "Idea\nmore");
});

test("finishEdit trims notes and drops blank ones", () => {
  const b = board([card("a", 0, 0), card("b", 0, 0)]);
  R.setNotes(b, "a", "As a user\n\n");
  R.setNotes(b, "b", " \n");
  R.finishEdit(b, "a");
  R.finishEdit(b, "b");
  assert.equal(R.card(b, "a")!.notes, "As a user");
  assert.equal("notes" in R.card(b, "b")!, false);
});

test("a card with only notes is kept; one blank on both sides is removed", () => {
  const b = board([card("a", 0, 0, ""), card("b", 0, 0, "")]);
  R.setNotes(b, "a", "details");
  R.finishEdit(b, "a");
  R.finishEdit(b, "b");
  assert.deepEqual(b.cards.map((c) => c.id), ["a"]);
});

test("setColor changes cards only", () => {
  const b = board([card("a", 0, 0)], [lane("l", 0, 0)]);
  R.setColor(b, new Set(["a", "l"]), 4);
  assert.equal(R.card(b, "a")!.color, 4);
  assert.equal("color" in R.lane(b, "l")!, false);
});

test("remove deletes a lane but not the cards on it", () => {
  const b = board([card("a", 24, 72)], [lane("l", 0, 0)]);
  R.remove(b, new Set(["l"]));
  assert.deepEqual([b.lanes.length, b.cards.length], [0, 1]);
  R.remove(b, new Set(["a"]));
  assert.equal(b.cards.length, 0);
});

test("cardsInLane counts cards whose centre is inside", () => {
  const b = board([card("in", 360, 0), card("out", 384, 0)], [lane("l", 0, 0, 480, 720)]);
  assert.deepEqual(R.cardsInLane(b, "l", h48).map((c) => c.id), ["in"]);
});

test("moveLane carries its cards by the snapped delta", () => {
  const b = board([card("a", 24, 72)], [lane("l", 0, 0)]);
  R.moveLane(b, { id: "l", x: 0, y: 0 }, [{ id: "a", x: 24, y: 72 }], 61, -14);
  assert.deepEqual([R.lane(b, "l")!.x, R.lane(b, "l")!.y, R.card(b, "a")!.x, R.card(b, "a")!.y], [72, -24, 96, 48]);
});

test("resizeLane snaps and keeps a minimum size", () => {
  const b = board([], [lane("l", 0, 0)]);
  R.resizeLane(b, "l", 520, 10);
  assert.deepEqual([R.lane(b, "l")!.w, R.lane(b, "l")!.h], [528, 96]);
});

test("cardsInRect finds overlapping cards", () => {
  const b = board([card("a", 0, 0), card("b", 480, 480)]);
  assert.deepEqual(R.cardsInRect(b, { x: 228, y: 36, w: 60, h: 60 }, h48).map((c) => c.id), ["a"]);
});

test("a held card keeps a place free by its centre and lands there", () => {
  const b = stackBoard();
  const d = drag(b, ["d"]);
  R.moveCards(b, d.origins, -576, 48, d.room);
  assert.deepEqual(ys(b, "a", "d", "b"), [72, 120, 216]);
  R.land(b, new Set(["d"]), d.room);
  assert.deepEqual(ys(b, "a", "d", "b"), [72, 144, 216]);
});

test("dragging away gives cards back their places", () => {
  const b = stackBoard();
  const d = drag(b, ["d"]);
  R.moveCards(b, d.origins, -576, 0, d.room);
  assert.deepEqual(ys(b, "a", "b"), [144, 216]);
  R.moveCards(b, d.origins, 0, 0, d.room);
  assert.deepEqual(ys(b, "a", "b"), [72, 144]);
});

test("taking a card out of a stack closes the gap", () => {
  const b = board([card("a", 24, 72), card("b", 24, 144), card("c", 24, 216)], [lane("l", 0, 0)]);
  const d = drag(b, ["b"]);
  R.moveCards(b, d.origins, 576, 0, d.room);
  assert.deepEqual(ys(b, "a", "c"), [72, 144]);
});

test("held cards are ordered as a block by their top card", () => {
  const b = board([card("a", 24, 72), card("p", 600, 72), card("q", 600, 144)], [lane("l", 0, 0)]);
  const d = drag(b, ["p", "q"]);
  R.moveCards(b, d.origins, -576, 0, d.room);
  R.land(b, new Set(["p", "q"]), d.room);
  assert.deepEqual(ys(b, "p", "q", "a"), [72, 144, 216]);
});

test("gravity floats lane cards up their own column and leaves the canvas alone", () => {
  const b = board(
    [card("a", 24, 72), card("b", 24, 360), card("side", 288, 240), card("free", 720, 360)],
    [lane("l", 0, 0, 576, 480)],
  );
  R.gravity(b, h48);
  assert.deepEqual(ys(b, "a", "b", "side", "free"), [72, 144, 72, 360]);
});

test("a lane that grows over a loose card below it stacks that card at once", () => {
  const b = board([card("a", 24, 72), card("b", 24, 120), card("c", 24, 168), card("loose", 24, 230)], [lane("l", 0, 0, 480, 240)]);
  R.gravity(b, h48);
  assert.deepEqual(ys(b, "a", "b", "c", "loose"), [72, 144, 216, 288]);
  assert.equal(b.lanes[0].h, 360);
});

type AtEnd = { name: string; lane: number; below?: number; cards: Record<string, [y: number, h: number]>; drop?: { ids: string[]; y: number }; click?: number; want: Record<string, number> };
/** A lane from the top to `lane`, its cards at x 24, those to `drop` beside it, another lane from `below`; StackingTests.swift plays the same. */
for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/lane-end.json", import.meta.url), "utf8")) as AtEnd[]) {
  test(`the lane's end: ${c.name}`, () => {
    const ids = c.drop?.ids ?? [], b = board(Object.entries(c.cards).map(([id, [y]]) => card(id, ids.includes(id) ? 600 : 24, y)), [lane("l", 0, 0, 288, c.lane), ...(c.below ? [lane("m", 0, c.below, 288, 480)] : [])]);
    const heightOf = (id: string) => c.cards[id]?.[1] ?? 48;
    if (c.click !== undefined) R.card(b, R.addCard(b, 24, c.click))!.id = "new";
    if (c.drop) {
      const { origins, room } = drag(b, ids);
      R.moveCards(b, origins, -576, c.drop.y, { ...room, heightOf });
      R.land(b, new Set(ids), { ...room, heightOf });
    }
    for (const again of ["here", "on the other device"]) {
      R.gravity(b, heightOf);
      assert.deepEqual({ lane: b.lanes[0].h, ...Object.fromEntries(b.cards.map((k) => [k.id, k.y])) }, c.want, again);
    }
  });
}

type NewCard = { name: string; lanes: [x: number, w: number, y?: number][]; cards?: number[]; loose?: [x: number, y: number][]; click: [x: number, y: number]; near?: [x: number, y: number]; want: [x: number, y: number] };
/** Lanes 720 high, from the top unless they say, cards at x 24; StackingTests.swift plays the same. */
for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/new-card.json", import.meta.url), "utf8")) as NewCard[]) {
  test(`a new card ${c.name}`, () => {
    const loose = (c.loose ?? []).map(([x, y], i) => card(`f${i}`, x, y));
    const b = board([...(c.cards ?? []).map((y) => card(`${y}`, 24, y)), ...loose], c.lanes.map(([x, w, y = 0]) => lane(`l${x}`, x, y, w)));
    const id = R.addCard(b, ...c.click);
    R.gravity(b, h48);
    assert.deepEqual([R.card(b, id)!.x, R.card(b, id)!.y], c.want);
  });
}

type CardSpot = { name: string; lanes: [x: number, w: number][]; loose?: [x: number, y: number, h: number][]; middle: [x: number, y: number]; want: [x: number, y: number] };
/** A card made with no pointer, the view's middle at `middle`; EditsTests.swift plays the same. */
for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/card-spot.json", import.meta.url), "utf8")) as CardSpot[]) {
  test(`with no pointer, ${c.name}`, () => {
    const loose = c.loose ?? [], b = board(loose.map(([x, y], i) => card(`${i}`, x, y)), c.lanes.map(([x, w]) => lane(`l${x}`, x, 0, w)));
    const s = R.cardSpot(b, c.middle[0] - R.CARD_W / 2, c.middle[1] - R.GRID, (id) => loose[Number(id)]![2], [], { x: 0, y: 0, w: 0, h: 0 });
    assert.deepEqual([s.x, s.y], c.want);
  });
}

type NewLane = { name: string; lanes: [x: number, y: number, w: number, h: number][]; cards?: [x: number, y: number][]; after?: number[]; near?: [x: number, y: number]; pointed?: boolean; want: [x: number, y: number] };
/** Made near `near`, else at the origin, `pointed` there by one seeing a view 1000 × 800, after the lanes of those numbers, the last made last; EditsTests.swift plays the same. */
for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/new-lane.json", import.meta.url), "utf8")) as NewLane[]) {
  test(`a new lane ${c.name}`, () => {
    const b = board((c.cards ?? []).map(([x, y], i) => card(`c${i}`, x, y)), c.lanes.map((l, i) => lane(`${i}`, ...l)));
    const s = R.laneSpot(b, ...(c.near ?? [0, 0]), h48, (c.after ?? []).map(String), c.pointed ? { x: 0, y: 0, w: 1000, h: 800 } : undefined);
    assert.deepEqual([s.x, s.y], c.want);
  });
}

type BesideCase = { name: string; lanes: [x: number, w: number][]; cards?: number[]; theirs: { cards?: [x: number, y: number, h: number][]; lanes?: [x: number, w: number][] }; click: [x: number, y: number]; want: [x: number, y: number]; others?: number[] };
/** As new-card.json, with what another has not finished: `theirs`; StackingTests.swift plays the same. */
for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/beside.json", import.meta.url), "utf8")) as BesideCase[]) {
  test(`a new card while another writes theirs, ${c.name}`, () => {
    const lanes = (ls: [number, number][] = [], of: string) => ls.map(([x, w]) => lane(`${of}${x}`, x, 0, w));
    const b = board((c.cards ?? []).map((y) => card(`${y}`, 24, y)), lanes(c.lanes, "l")), theirs = c.theirs.cards ?? [];
    const shown = { cards: [...b.cards, ...theirs.map(([x, y], i) => card(`t${i}`, x, y))], lanes: [...b.lanes, ...lanes(c.theirs.lanes, "t")] };
    const by = R.beside(shown, b, (id) => theirs[Number(id.slice(1))][2]);
    const id = R.placeCard(b, ...c.click, c.click[0], h48, by);
    for (const again of ["made", "stacked again"]) {
      assert.deepEqual([R.card(b, id)!.x, R.card(b, id)!.y], c.want, again);
      assert.deepEqual(b.cards.filter((x) => x.id !== id).map((x) => x.y), c.others ?? c.cards ?? [], again);
      R.gravity(b, h48, by);
    }
    assert.equal(b.lanes.length, c.lanes.length);
  });
}

test("a lane grows to fit its stack and shrinks back", () => {
  const b = stackBoard(240);
  const d = drag(b, ["d"]);
  R.moveCards(b, d.origins, -576, 0, d.room);
  assert.equal(R.lane(b, "l")!.h, 288);
  R.moveCards(b, d.origins, 0, 0, d.room);
  assert.equal(R.lane(b, "l")!.h, 240);
});

test("search finds fronts, backs and lane titles in reading order, ignoring case", () => {
  const b = board(
    [card("a", 24, 72, "Plan doing"), { ...card("b", 24, 144, "x"), notes: "doing more" }, card("c", 600, 0, "Doing it")],
    [{ ...lane("l", 0, 0), title: "Doing" }],
  );
  assert.deepEqual(R.search(b, "DOING"), [
    { id: "l", side: "title", q: "DOING", nth: 0 },
    { id: "c", side: "front", q: "DOING", nth: 0 },
    { id: "a", side: "front", q: "DOING", nth: 0 },
    { id: "b", side: "back", q: "DOING", nth: 0 },
  ]);
  assert.deepEqual(R.search(b, "  "), []);
});

test("C2 Find matches an accent typed as one character or as two", () => {
  const b = board([card("one", 0, 0, "caf\u00e9"), card("two", 0, 72, "cafe\u0301"), card("none", 0, 144, "cafe"), card("jamo", 0, 216, "\u1100\u1161")]);
  const found = (q: string) => R.search(b, q, "en").map((m) => m.id);
  assert.deepEqual(found("CAF\u00c9"), ["one", "two"]);
  assert.deepEqual(found("cafe\u0301"), ["one", "two"]);
  // an accent left out is another letter, as in the Mac's find
  assert.deepEqual(found("cafe"), ["none"]);
  assert.deepEqual(found("\uac00"), ["jamo"]);
});

test("a search stops at each place the text stands in, on fronts, backs and lane titles", () => {
  const b = board([{ ...card("a", 0, 72, "tea, then tea"), notes: "no\nTEA" }], [{ ...lane("l", 0, 0), title: "Tea tea" }]);
  assert.deepEqual(R.search(b, "tea", "en").map((m) => [m.id, m.side, m.nth]), [["l", "title", 0], ["l", "title", 1], ["a", "front", 0], ["a", "front", 1], ["a", "back", 0]]);
});

test("a place is where it stands in the text as drawn, also where the text compared is longer or shorter", () => {
  const at = (text: string, q = "hit") => R.places(R.folded(q, "en"), text, "en").map(([from, to]) => text.slice(from, to));
  for (const before of ["", "one\ntwo ", "\u00df\ufb03\n".repeat(9), "e\u0301\n".repeat(9), "\u{1f600} "]) {
    const text = `${before}Hit, hit`;
    assert.deepEqual(R.places("HIT", text, "en"), [[before.length, before.length + 3], [before.length + 5, before.length + 8]], JSON.stringify(before));
  }
  assert.deepEqual(at("cafe\u0301 caf\u00e9", "caf\u00e9"), ["cafe\u0301", "caf\u00e9"]);
  assert.deepEqual(at("Stra\u00dfe STRASSE", "strasse"), ["Stra\u00dfe", "STRASSE"]);
  // two in one letter are one place
  assert.deepEqual(at("a\u00dfb", "s"), ["\u00df"]);
});

test("C3 Find folds case as Foundation does, by the person's locale", () => {
  const hit = (text: string, q: string, locale: string) => R.search(board([card("a", 0, 0, text)]), q, locale).length === 1;
  for (const [text, q] of [["Stra\u00dfe", "STRASSE"], ["STRASSE", "stra\u00dfe"], ["\u039f\u0394\u039f\u03a3", "\u03bf\u03b4\u03bf\u03c2"], ["\u039f\u0394\u039f\u03a3", "\u03bf\u03b4\u03bf\u03c3"]] as const) assert.ok(hit(text, q, "en"), `${q} in ${text}`);
  // Turkish has two i's: the capital of i is \u0130, that of \u0131 is I
  for (const [text, q] of [["\u0130stanbul", "istanbul"], ["ISPARTA", "\u0131sparta"]] as const) assert.ok(hit(text, q, "tr"), `${q} in ${text}`);
  assert.ok(!hit("Isparta", "isparta", "tr"));
  assert.ok(hit("Isparta", "isparta", "en"));
});

test("a pile is the card and the cards below it in its lane's column", () => {
  const b = board([card("a", 24, 72), card("b", 24, 144), card("c", 24, 216), card("side", 264, 144)], [lane("l", 0, 0, 480, 720)]);
  assert.deepEqual(R.pile(b, "b", h48), ["b", "c"]);
  assert.deepEqual(R.pile(b, "a", h48), ["a", "b", "c"]);
});

test("outside a lane a card piles alone", () => {
  const b = board([card("a", 1000, 0), card("b", 1000, 72)]);
  assert.deepEqual(R.pile(b, "a", h48), ["a"]);
});

test("a card dropped in a lane lands centred in it", () => {
  const b = stackBoard();
  const d = drag(b, ["d"]);
  R.moveCards(b, d.origins, -528, 0, d.room);
  R.land(b, new Set(["d"]), d.room);
  assert.equal(R.card(b, "d")!.x, 120);
});

test("a card dropped in a wide lane lands centred in the column under it", () => {
  const b = board([card("d", 600, 72)], [lane("l", 0, 0, 576, 480)]);
  const d = drag(b, ["d"]);
  R.moveCards(b, d.origins, -264, 0, d.room);
  R.land(b, new Set(["d"]), d.room);
  assert.equal(R.card(b, "d")!.x, 312);
});

test("openSpot is the nearest place a grid clear of everything", () => {
  const b = board([card("a", 600, 0)], [lane("l", 0, 0, 480, 720)]);
  assert.deepEqual(R.openSpot(b, 288, 720, 120, 0, h48), { x: 504, y: 72 });
  assert.deepEqual(R.openSpot(b, 288, 720, 130, 1000, h48), { x: 120, y: 1008 });
});

const clipOf = (b: Board, ...ids: string[]) => R.clip(b, "B", new Set(ids), h48)!;
const here = (board = "B", x = 0, y = 0) => ({ board, centre: { x, y } });

test("clip takes the selected cards in reading order and leaves lanes out", () => {
  const b = board([card("b", 0, 96), card("a", 0, 0)], [lane("l", 600, 0)]);
  const c = R.clip(b, "B", new Set(["b", "a", "l"]), h48)!;
  assert.deepEqual(c.cards.map((k) => k.id), ["a", "b"]);
  assert.deepEqual(c.cards.map((k) => k.h), [48, 48]);
  assert.equal(R.clip(b, "B", new Set(["l"]), h48), null);
});

test("a copy of a card in a lane pastes right below it, the cards below making room", () => {
  const b = stackBoard();
  const [copy] = R.paste(b, clipOf(b, "a"), here(), h48);
  assert.deepEqual(ys(b, "a", copy, "b"), [72, 144, 216]);
  assert.equal(R.card(b, copy)!.x, 24);
});

test("pasting a lane card twice stacks both copies below it", () => {
  const b = stackBoard();
  const c = clipOf(b, "a");
  const [one] = R.paste(b, c, here(), h48);
  const [two] = R.paste(b, c, here(), h48);
  assert.deepEqual(ys(b, "a", two, one, "b"), [72, 144, 216, 288]);
});

test("after a cut a lane card pastes back where it stood", () => {
  const b = board([card("a", 24, 72), card("b", 24, 144), card("c", 24, 216)], [lane("l", 0, 0)]);
  const c = clipOf(b, "b");
  R.remove(b, new Set(["b"]));
  R.gravity(b, h48);
  const [copy] = R.paste(b, c, here(), h48);
  assert.deepEqual(ys(b, "a", copy, "c"), [72, 144, 216]);
});

const clear = (b: Board, ids: string[], others: string[]) => {
  const g = R.GRID;
  for (const id of ids) {
    const c = R.card(b, id)!;
    const r = { x: c.x - g, y: c.y - g, w: c.w + 2 * g, h: 48 + 2 * g };
    for (const o of others) assert.equal(R.intersects(r, R.cardRect(R.card(b, o)!, 48)), false);
  }
};

test("free cards paste as a block to the nearest clear space", () => {
  const b = board([card("a", 600, 0), card("b", 912, 0)]);
  const copies = R.paste(b, clipOf(b, "a", "b"), here(), h48);
  const [p, q] = copies.map((id) => R.card(b, id)!);
  assert.equal(q.x - p.x, 312);
  assert.equal(q.y, p.y);
  clear(b, copies, ["a", "b"]);
});

test("on another board the block pastes nearest the view's centre", () => {
  const b = board();
  const c = clipOf(board([card("a", 0, 0)]), "a");
  const [copy] = R.paste(b, c, here("other", 1000, 1000), h48);
  const k = R.card(b, copy)!;
  assert.ok(Math.abs(k.x + 120 - 1000) <= R.GRID && Math.abs(k.y + 24 - 1000) <= R.GRID);
});

test("a lane original moved to another lane or deleted pastes without throwing", () => {
  const b = board([card("a", 24, 72), card("z", 600, 72)], [lane("l", 0, 0), lane("m", 576, 0)]);
  const c = clipOf(b, "a");
  R.moveCards(b, [{ id: "a", x: 24, y: 72 }], 576, 24);
  R.gravity(b, h48);
  const [one] = R.paste(b, c, here(), h48);
  assert.ok(R.card(b, one)!.x >= 576 && R.card(b, one)!.y > R.card(b, "a")!.y);
  R.remove(b, new Set(["a", "l"]));
  const [two] = R.paste(b, c, here(), h48);
  clear(b, [two], ["z", one]);
});

test("adjacent cut lane cards paste back in order", () => {
  const b = board([card("a", 24, 72), card("b", 24, 144), card("c", 24, 216), card("d", 24, 288)], [lane("l", 0, 0)]);
  const c = clipOf(b, "b", "c");
  R.remove(b, new Set(["b", "c"]));
  R.gravity(b, h48);
  const [x, y] = R.paste(b, c, here(), h48);
  assert.deepEqual(ys(b, "a", x, y, "d"), [72, 144, 216, 288]);
});

const cutAndPaste = (b: Board, cut: string[], heightOf: (id: string) => number = h48) => {
  const c = R.clip(b, "B", new Set(cut), heightOf)!;
  R.remove(b, new Set(cut));
  R.gravity(b, heightOf);
  return R.paste(b, c, here(), heightOf);
};

test("a cut run of mixed heights pastes back in order", () => {
  const b = board([card("a", 24, 72), card("b", 24, 144, "tall"), card("c", 24, 264), card("d", 24, 336)], [lane("l", 0, 0)]);
  const [x, y] = cutAndPaste(b, ["b", "c"], (id) => (R.card(b, id)?.text === "tall" ? 96 : 48));
  assert.deepEqual(ys(b, "a", x, y, "d"), [72, 144, 264, 336]);
});

test("cut lane cards with one between paste back either side of it", () => {
  const abcd = () => board([card("a", 24, 72), card("b", 24, 144), card("c", 24, 216), card("d", 24, 288)], [lane("l", 0, 0)]);
  let b = abcd();
  let [x, y] = cutAndPaste(b, ["b", "d"]);
  assert.deepEqual(ys(b, "a", x, "c", y), [72, 144, 216, 288]);
  b = abcd();
  [x, y] = cutAndPaste(b, ["a", "c"]);
  assert.deepEqual(ys(b, x, "b", y, "d"), [72, 144, 216, 288]);
});

test("a cut card pastes back where it stood among cards of other heights", () => {
  for (const [i, cut] of ["a", "b", "c"].entries()) {
    const b = board([card("a", 24, 72), card("b", 24, 144, "tall"), card("c", 24, 480)], [lane("l", 0, 0)]);
    const at = ["a", "b", "c"];
    [at[i]] = cutAndPaste(b, [cut], (id) => (R.card(b, id)?.text === "tall" ? 312 : 48));
    assert.deepEqual(ys(b, ...at), [72, 144, 480], cut);
  }
});

test("a copy of an original that grew taller lands below it", () => {
  const b = stackBoard();
  const c = clipOf(b, "a");
  const h = (id: string) => (R.card(b, id)?.text === "tall" ? 96 : 48);
  R.setText(b, "a", "tall");
  R.gravity(b, h);
  const [copy] = R.paste(b, c, here(), h);
  assert.deepEqual(ys(b, "a", copy, "b"), [72, 192, 264]);
});

test("a copy of a tall card stands as tall as its clip before the board measures it", () => {
  const b = board([card("a", 24, 72), card("b", 24, 192)], [lane("l", 0, 0)]);
  // As the Mac measures: by the board it last drew, so a fresh copy is 48 until then.
  const h = (id: string) => (id === "a" ? 96 : 48);
  const [copy] = R.paste(b, R.clip(b, "B", new Set(["a"]), h)!, here(), h);
  assert.deepEqual(ys(b, "a", copy, "b"), [72, 192, 312]);
});

type PasteHome = {
  name: string; clip: string[]; cut?: true; times?: number; on?: string; want: [x: number, y: number][];
  lanes?: [x: number, y: number][]; thenLanes?: [x: number, y: number][];
  cards: Record<string, [x: number, y: number]>; then?: Record<string, [x: number, y: number]>;
};
/** Lanes 288 by 720, `then` what is made or moved before the paste, the view's middle far off; ClipTests.swift plays the same. */
for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/paste-home.json", import.meta.url), "utf8")) as PasteHome[]) {
  test(`loose cards pasted: ${c.name}`, () => {
    const lanes = (at: [number, number][] = []) => at.map(([x, y]) => lane(`l${x}`, x, y, 288));
    const b = board(Object.entries(c.cards).map(([id, [x, y]]) => card(id, x, y)), lanes(c.lanes));
    const k = clipOf(b, ...c.clip);
    if (c.cut) R.remove(b, new Set(c.clip));
    R.remove(b, new Set(Object.keys(c.then ?? {})));
    for (const [id, [x, y]] of Object.entries(c.then ?? {})) b.cards.push(card(id, x, y));
    b.lanes.push(...lanes(c.thenLanes));
    R.gravity(b, h48);
    let ids: string[] = [];
    for (let i = 0; i < (c.times ?? 1); i++) ids = R.paste(b, k, here(c.on, 3000, 3000), h48);
    const at = (id: string) => [R.card(b, id)!.x, R.card(b, id)!.y];
    assert.deepEqual(c.clip.map((id) => at(ids[k.cards.findIndex((q) => q.id === id)])), c.want);
  });
}

type LanesClear = { name: string; lanes: [x: number, y: number, w: number, h: number][]; cards?: [x: number, y: number][]; loose?: [x: number, y: number][]; also?: [x: number, y: number, w: number, h: number][]; want: [x: number, y: number]; "cards want"?: [x: number, y: number][] };
/** The first lane let go there with `cards`, `also` where others' lanes are drawn; EditsTests.swift plays the same. */
for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/lanes-clear.json", import.meta.url), "utf8")) as LanesClear[]) {
  test(`a lane let go ${c.name}`, () => {
    const cards = (c.cards ?? []).map(([x, y], i) => card(`c${i}`, x, y)), loose = (c.loose ?? []).map(([x, y], i) => card(`f${i}`, x, y));
    const b = board([...cards, ...loose], c.lanes.map((l, i) => lane(`${i}`, ...l)));
    const others = structuredClone([b.lanes.slice(1), loose]);
    R.clearLane(b, "0", cards.map((x) => x.id), (c.also ?? []).map(([x, y, w, h]) => ({ x, y, w, h })));
    assert.deepEqual([b.lanes[0]!.x, b.lanes[0]!.y, b.lanes[0]!.w, b.lanes[0]!.h], [...c.want, c.lanes[0]![2], c.lanes[0]![3]]);
    assert.deepEqual(cards.map((x) => [x.x, x.y]), c["cards want"] ?? c.cards ?? []);
    assert.deepEqual([b.lanes.slice(1), loose], others);
  });
}

type LaneResize = { name: string; lanes: [x: number, y: number, w: number, h: number][]; also?: [x: number, y: number, w: number, h: number][]; cards?: [x: number, y: number][]; loose?: [x: number, y: number][]; theirs?: [x: number, y: number][]; to: [w: number, h: number][]; want: [w: number, h: number]; "cards want"?: [x: number, y: number][]; drawn?: [w: number, h: number] };
/** The first lane's corner dragged to each size of `to` in turn, `also` where others' lanes are drawn; `drawn` is the
 * size it shows at the last, off the grid. `cards` were in it when the drag began and go along, `loose` ones were not,
 * and `theirs` were in it too, held or written in by another. EditsTests.swift plays the same. */
for (const c of JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/lane-resize.json", import.meta.url), "utf8")) as LaneResize[]) {
  test(`a lane resized ${c.name}`, () => {
    const cards = (c.cards ?? []).map(([x, y], i) => card(`c${i}`, x, y)), loose = (c.loose ?? []).map(([x, y], i) => card(`f${i}`, x, y));
    const theirs = (c.theirs ?? []).map(([x, y], i) => card(`t${i}`, x, y));
    const b = board([...cards, ...loose, ...theirs], c.lanes.map((l, i) => lane(`${i}`, ...l)));
    const others = structuredClone([b.lanes.slice(1), loose, theirs]), carried = R.carry(b, "0", c.lanes[0]![2], h48, new Set(theirs.map((t) => t.id)));
    assert.deepEqual(carried.cards.map((o) => o.id), cards.map((x) => x.id), "the cards it has");
    let drawn = { w: NaN, h: NaN };
    for (const [w, h] of c.to) drawn = R.resizeLane(b, "0", w, h, (c.also ?? []).map(([x, y, w, h]) => ({ x, y, w, h })), carried)!;
    const l = b.lanes[0]!;
    assert.deepEqual([l.x, l.y, l.w, l.h], [c.lanes[0]![0], c.lanes[0]![1], ...c.want]);
    if (c.drawn) assert.deepEqual([drawn.w, drawn.h], c.drawn);
    assert.deepEqual(cards.map((x) => [x.x, x.y]), c["cards want"] ?? c.cards ?? []);
    assert.deepEqual([b.lanes.slice(1), loose, theirs], others);
  });
}

/** Lanes that lane `i` lies on or nearer than a grid to. */
const near = (b: Board, i: number) => b.lanes.filter((m, j) => j !== i && R.intersects(m, { x: b.lanes[i]!.x - 24, y: b.lanes[i]!.y - 24, w: b.lanes[i]!.w + 48, h: b.lanes[i]!.h + 48 })).map((m) => m.id);

/** EditsTests.swift draws the same, by the same generator. */
test("random corner drags bring a lane near no lane it was clear of, move nothing, and go as far as the pointer or a lane", () => {
  let seed = 7;
  const int = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let sum = 0;
  for (let round = 0; round < 400; round++) {
    const b = board([], Array.from({ length: 2 + int(4) }, (_, i) => lane(`${i}`, 24 * int(50), 24 * int(50), 96 + 24 * int(20), 96 + 24 * int(20))));
    for (let step = 0; step < 12; step++) {
      const i = int(b.lanes.length), l = b.lanes[i]!, before = structuredClone(b), was = near(b, i);
      const w = int(1400), h = int(1400);
      const drawn = R.resizeLane(b, l.id, w, h)!;
      const say = `round ${round} step ${step}: ${JSON.stringify(before.lanes)} lane ${i} to ${w}×${h}`;
      const sw = Math.max(96, R.snap(w)), sh = Math.max(96, R.snap(h));
      assert.deepEqual(b.lanes.map((m, j) => (j === i ? { ...m, w: 0, h: 0 } : m)), before.lanes.map((m, j) => (j === i ? { ...m, w: 0, h: 0 } : m)), say);
      assert.ok(near(b, i).every((id) => was.includes(id)), `${say}: near ${near(b, i)}, was ${was}`);
      // towards the pointer and never past it, on either axis
      const o = before.lanes[i]!;
      assert.ok(Math.min(o.w, sw) <= l.w && l.w <= Math.max(o.w, sw) && Math.min(o.h, sh) <= l.h && l.h <= Math.max(o.h, sh), say);
      assert.ok(l.w % 24 === 0 && l.h % 24 === 0 && l.w >= 96 && l.h >= 96, say);
      // smaller is always as before; short of the pointer only where one grid more would come near a lane, or it is near one already
      if (sw <= o.w) assert.equal(l.w, sw, say);
      if (sh <= o.h) assert.equal(l.h, sh, say);
      for (const [size, want] of [["w", sw], ["h", sh]] as const) {
        if (l[size] >= want) continue;
        const more = structuredClone(b);
        more.lanes[i]![size] += 24;
        assert.ok(near(more, i).length > 0, `${say}: ${size} stopped at ${l[size]} with nothing in its way`);
      }
      // drawn no larger than asked, no smaller than it is where the pointer is past it, and near nothing new
      assert.ok(drawn.w <= Math.max(96, w) && drawn.h <= Math.max(96, h) && Math.abs(drawn.w - l.w) < 24 && Math.abs(drawn.h - l.h) < 24, `${say}: drawn ${drawn.w}×${drawn.h}`);
      const shown = structuredClone(b);
      Object.assign(shown.lanes[i]!, drawn);
      assert.ok(near(shown, i).every((id) => was.includes(id)), `${say}: drawn ${drawn.w}×${drawn.h}`);
      // and at rest: asked the same again, it stays
      const again = structuredClone(b);
      R.resizeLane(again, l.id, w, h);
      assert.deepEqual(again, b, say);
      sum += l.w + 2 * l.h + 3 * drawn.w + 5 * drawn.h;
    }
  }
  // what EditsTests.swift's same draws sum to on the Swift core
  assert.equal(sum, 27463011);
});

/** EditsTests.swift draws the same, by the same generator. */
test("random corner drags leave a lane's cards in the columns a card let go there lands in, and nothing else moved", () => {
  let seed = 11;
  const int = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const drop = (b: Board, id: string, x: number, y: number) => {
    b.cards.push(card(id, x, y));
    R.settle(b, h48, { held: new Set([id]), land: true });
    return R.card(b, id)!;
  };
  let sum = 0;
  for (let round = 0; round < 300; round++) {
    const l = lane("l", 24 * int(20), 24 * int(20), 240 + 24 * int(30), 720);
    const b = board([card("loose", l.x + l.w + 24 * int(20), l.y + 24 * int(20))], [l, lane("m", l.x, l.y + 2400, 288, 720)]);
    drop(b, "other", l.x + 24, l.y + 2500);
    const n = 1 + int(5);
    for (let i = 0; i < n; i++) drop(b, `c${i}`, l.x + int(l.w) - 120, l.y + 72 + int(600));
    for (let step = 0; step < 6; step++) {
      const before = structuredClone(b), carried = R.carry(b, "l", l.w, h48);
      // across and down, or down alone
      const w = int(4) ? 96 + 24 * int(40) + int(24) : l.w, h = 96 + 24 * int(40);
      R.resizeLane(b, "l", w, h, [], carried);
      const say = `round ${round} step ${step}: ${JSON.stringify(before)} to ${w}×${h}`;
      // at the width it had, all is where it was; nothing but its own cards moves, and those only across
      if (l.w === before.lanes[0]!.w) assert.deepEqual(b.cards, before.cards, say);
      const ids = new Set(carried.cards.map((c) => c.id));
      assert.deepEqual(b.cards.map((c) => (ids.has(c.id) ? { ...c, x: 0 } : c)), before.cards.map((c) => (ids.has(c.id) ? { ...c, x: 0 } : c)), say);
      assert.deepEqual(b.lanes[1], before.lanes[1], say);
      // with cards it is no narrower than a grid wider than one, or than it was, however narrow it was dragged, and made
      // wider or narrower it shows its border on both sides of each, unless it is still too narrow
      if (carried.cards.length) assert.ok(l.w >= Math.min(264, before.lanes[0]!.w), say);
      if (l.w !== before.lanes[0]!.w && l.w >= 264)
        for (const o of carried.cards) assert.ok(R.card(b, o.id)!.x >= l.x + 12 && R.card(b, o.id)!.x + 240 <= l.x + l.w - 12, `${say}: ${o.id} covers a border`);
      // as it is let go
      for (let was = 0; l.h > was; ) {
        was = l.h;
        R.gravity(b, h48);
      }
      // a card let go on any of them lands in its column, if the lane was made wider or narrower
      if (l.w !== before.lanes[0]!.w) {
        for (const o of carried.cards) {
          const c = R.card(b, o.id)!, again = structuredClone(b);
          if (!R.inLane(l, R.cardRect(c, 48))) continue;
          assert.equal(drop(again, "new", c.x + int(9) - 4, c.y + 10).x, c.x, `${say}: ${o.id} at ${c.x}`);
        }
      }
      sum += b.cards.reduce((s, c, i) => s + (i + 1) * (c.x + 2 * c.y), 0) + l.w + 3 * l.h;
    }
  }
  // what EditsTests.swift's same draws sum to on the Swift core
  assert.equal(sum, 53926906);
});
