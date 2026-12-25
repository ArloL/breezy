import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keepPlace, rebase, stepBack } from "../rebase.ts";
import type { Board, Card, Lane } from "../types.ts";

const card = (id: string, extra: Partial<Card> = {}): Card => ({ id, x: 0, y: 0, w: 240, text: "t", color: 1, ...extra });
const board = (cards: Card[], lanes: Lane[] = []): Board => ({ cards, lanes });

test("rebase takes my changes onto theirs", () => {
  const r = rebase(board([card("a")]), board([card("a", { color: 3 })]), board([card("a", { text: "y" })]));
  assert.deepEqual(r.cards, [card("a", { color: 3, text: "y" })]);
});

test("rebase lets theirs win a field both changed", () => {
  assert.equal(rebase(board([card("a")]), board([card("a", { color: 3 })]), board([card("a", { color: 4 })])).cards[0].color, 4);
});

test("rebase removes what I removed unless they changed it", () => {
  const base = board([card("a"), card("b")], [{ id: "l", x: 0, y: 0, w: 480, h: 720, title: "L" }]);
  const theirs = board([card("a"), card("b", { text: "kept" })], base.lanes);
  const r = rebase(base, board([]), theirs);
  assert.deepEqual(r.cards.map((c: Card) => c.id), ["b"]);
  assert.deepEqual(r.lanes, []);
});

test("rebase keeps what they added and the order I chose", () => {
  const r = rebase(board([card("a"), card("b")]), board([card("b"), card("a")]), board([card("a"), card("b"), card("c")]));
  assert.deepEqual(r.cards.map((c: Card) => c.id), ["b", "a", "c"]);
});

test("rebase brings back notes I took off", () => {
  const r = rebase(board([card("a", { notes: "n" })]), board([card("a")]), board([card("a", { notes: "n" })]));
  assert.equal("notes" in r.cards[0], false);
});

type Resized = { w: number; cards: Record<string, [number, number]> };
type StepBack = {
  lane: [number, number, number, number];
  undo: { name: string; after: [number, number]; before: [number, number]; pushed: number; want: [number, number] }[];
  /** A step that changed the lane's width, `w`, and its cards' places with it. */
  resize: { name: string; from: Resized; to: Resized; now: Resized; want: Record<string, [number, number]> }[];
  /** A step that made card `n`; `text` is what it says now, if not what it said then. */
  made: { name: string; was: Record<string, [number, number]>; now: Record<string, [number, number]>; text?: string; gone: boolean }[];
  /** `live`: the tops of others' unfinished cards, as the live layer has them. */
  keep: { name: string; was: Record<string, [number, number]>; now: Record<string, [number, number]>; live?: Record<string, number>; open: string; want: number }[];
};

/** RebaseTests.swift plays the same. */
const stepBackCases: StepBack = JSON.parse(readFileSync(new URL("../../BreezyKit/Tests/Fixtures/step-back.json", import.meta.url), "utf8"));
const [lx, ly, lw, lh] = stepBackCases.lane, lanes = [{ id: "l", x: lx, y: ly, w: lw, h: lh, title: "L" }];
for (const c of stepBackCases.undo) test(`an undo of ${c.name}`, () => {
  const at = ([x, y]: [number, number]) => board([card("a", { x, y })], lanes);
  const [a] = stepBack(at(c.after), at(c.before), at([c.after[0], c.after[1] + c.pushed])).cards;
  assert.deepEqual([a!.x, a!.y], c.want);
});
for (const c of stepBackCases.resize) test(c.name, () => {
  const of = ({ w, cards }: Resized) => board(Object.entries(cards).map(([id, [x, y]]) => card(id, { x, y })), [{ id: "l", x: 0, y: 0, w, h: 720, title: "L" }]);
  const b = stepBack(of(c.from), of(c.to), of(c.now));
  assert.deepEqual(Object.fromEntries(b.cards.map((x) => [x.id, [x.x, x.y]])), c.want);
  assert.equal(b.lanes[0]!.w, c.to.w);
});
for (const c of stepBackCases.made) test(`an undo of a card made in a step, ${c.name}`, () => {
  const of = (cards: Record<string, [number, number]>, text = "t") => board(Object.entries(cards).map(([id, [x, y]]) => card(id, { x, y, ...id === "n" ? { text } : {} })), [...lanes, { ...lanes[0]!, id: "m", x: 816 }]);
  const { n: _, ...before } = c.was, [n] = stepBack(of(c.was), of(before), of(c.now, c.text)).cards.filter((x) => x.id === "n");
  assert.deepEqual(n && [n.x, n.y, n.text], c.gone ? undefined : [...c.now.n!, c.text ?? "t"]);
});
for (const c of stepBackCases.keep) test(c.name, () => {
  const of = (cards: Record<string, [number, number]>) => board(Object.entries(cards).map(([id, [x, y]]) => card(id, { x, y })), lanes);
  const b = of(c.now);
  keepPlace(b, of(c.now), of(c.was), c.open, false, new Map(Object.entries(c.live ?? {})));
  assert.equal(b.cards.find((x) => x.id === c.open)!.y, c.want);
});
