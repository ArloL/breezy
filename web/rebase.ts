// `mine`'s changes since `base`, made to `theirs` field by field, as BreezyKit's Board.rebase; where `theirs` changed a
// field too, `theirs` wins. Undo uses it so that a step back leaves changes from another device alone.

import { GRID, STACK_TOP, sharesColumn } from "./rules.ts";
import type { Board, Card, Lane } from "./types.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const pick = <T>(b: T, m: T, t: T) => (same(t, b) ? m : t);

function item<T>(b: T | undefined, m: T | undefined, t: T | undefined, merge: (b: T, m: T, t: T) => T): T | null {
  if (b && m && t) return merge(b, m, t);
  if (b && !m && t) return same(t, b) ? null : t;
  if (b && !t) return null;
  if (!b && m && !t) return m;
  return t ?? null;
}

function card(b: Card, m: Card, t: Card): Card {
  const c = { ...t };
  if (t.x === b.x && t.y === b.y) Object.assign(c, { x: m.x, y: m.y });
  for (const k of ["w", "text", "color"] as const) (c as Record<typeof k, unknown>)[k] = pick(b[k], m[k], t[k]);
  const notes = pick(b.notes, m.notes, t.notes);
  if (notes === undefined) delete c.notes;
  else c.notes = notes;
  return c;
}

function lane(b: Lane, m: Lane, t: Lane): Lane {
  const l = { ...t };
  if (t.x === b.x && t.y === b.y) Object.assign(l, { x: m.x, y: m.y });
  if (t.w === b.w && t.h === b.h) Object.assign(l, { w: m.w, h: m.h });
  l.title = pick(b.title, m.title, t.title);
  return l;
}

/** `keep` in `primary`'s order; the rest follow what came before them in `other`. */
function arrange(keep: ReadonlySet<string>, primary: string[], other: string[]) {
  const out = primary.filter((id) => keep.has(id));
  const placed = new Set(out);
  let last = -1;
  for (const id of other) {
    if (!keep.has(id)) continue;
    if (placed.has(id)) {
      last = Math.max(last, out.indexOf(id));
      continue;
    }
    out.splice(++last, 0, id);
    placed.add(id);
  }
  return out;
}

function merged<T extends { id: string }>(base: T[], mine: T[], theirs: T[], merge: (b: T, m: T, t: T) => T) {
  const [b, m, t] = [base, mine, theirs].map((xs) => new Map(xs.map((x) => [x.id, x] as const)));
  const out = new Map<string, T>();
  for (const id of new Set([...b.keys(), ...m.keys(), ...t.keys()])) {
    const x = item(b.get(id), m.get(id), t.get(id), merge);
    if (x) out.set(id, x);
  }
  return out;
}

export function rebase(base: Board, mine: Board, theirs: Board): Board {
  const cards = merged(base.cards, mine.cards, theirs.cards, card);
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
  const common = new Set(ids(mine.cards).filter((id) => ids(base.cards).includes(id)));
  const reordered = !same(ids(mine.cards).filter((id) => common.has(id)), ids(base.cards).filter((id) => common.has(id)));
  const cardOrder = reordered
    ? arrange(new Set(cards.keys()), ids(mine.cards), ids(theirs.cards))
    : arrange(new Set(cards.keys()), ids(theirs.cards), ids(mine.cards));
  const lanes = merged(base.lanes, mine.lanes, theirs.lanes, lane);
  const laneOrder = arrange(new Set(lanes.keys()), ids(theirs.lanes), ids(mine.lanes));
  return structuredClone({ cards: cardOrder.map((id) => cards.get(id)!), lanes: laneOrder.map((id) => lanes.get(id)!) });
}

/** The lane that stacks `c`; its height is not known here, so a loose card hanging far over a lane's end counts too. */
const stackedIn = (b: Board, c: Card) =>
  b.lanes.find((l) => l.x < c.x + c.w / 2 && c.x + c.w / 2 < l.x + l.w && c.y >= l.y + STACK_TOP && c.y + 3 * GRID <= l.y + l.h);

/**
 * An undo or redo of the step `from` → `to` on the board as it is `now`: `rebase`, but a card that kept its lane, its
 * column and its order there was only pushed on by the lane's stacking, which is no change another device made to it.
 * Nor is any place in its lane to a card the step takes away, one it made: there another's card moved past it or a drag
 * of it cannot be told from the stacking, so it goes unless it has left the lane or says or looks other than it did.
 */
export function stepBack(from: Board, to: Board, now: Board): Board {
  const [base, mine] = structuredClone([from, to]);
  const [was, is] = [from, now].map((b) => new Map(b.cards.map((c) => [c.id, { c, l: stackedIn(b, c) }] as const)));
  base.cards.forEach((c, i) => {
    const a = was.get(c.id)!, b = is.get(c.id);
    if (b && a.l && a.l.id === b.l?.id && !to.cards.some((x) => x.id === c.id)) return void Object.assign(base.cards[i]!, { x: b.c.x, y: b.c.y });
    if (!b || !a.l || !b.l || b.c.x !== a.c.x || b.c.y === a.c.y || a.l.id !== b.l.id || a.l.x !== b.l.x || a.l.y !== b.l.y) return;
    const kept = from.cards.every((d) => {
      const p = was.get(d.id)!, q = is.get(d.id);
      if (d.id === c.id || p.l !== a.l || q?.l !== b.l || !sharesColumn({ ...p.c, h: 0 }, { ...a.c, h: 0 }) || !sharesColumn({ ...q!.c, h: 0 }, { ...b.c, h: 0 })) return true;
      return p.c.y < a.c.y === q!.c.y < b.c.y;
    });
    if (!kept) return;
    const m = mine.cards.find((x) => x.id === c.id), l = m && stackedIn(to, m);
    // where the step has it in the same column, as far on as it was pushed; a lane of another width has other columns,
    // and it in one of them: no higher there than it stands, as two columns were stacked into one around what pushed it
    if (l?.id === a.l.id && l.w !== a.l.w) m!.y = Math.max(m!.y + b.c.y - a.c.y, b.c.y);
    else if (l?.id === a.l.id && m!.x - l.x === a.c.x - a.l.x) m!.y += b.c.y - a.c.y;
    base.cards[i].y = b.c.y;
  });
  return rebase(base, mine, now);
}

/**
 * Puts card `id`, being written here, where it was in its lane's column in `was`, now that others changed the lane to `b`,
 * stored as `raw`: they stack around it but write no place for it, so where they moved cards past each other, the room
 * they left tells where it is for them; else it goes where it changes sides with the fewest cards, and of such places to
 * one with room. The lane's end has room for it, but tells no more than that, as no card stands below to show a gap; and
 * none if the card is `unsent`, made here and on no other board yet: nobody leaves that one any room. A card that was not
 * in `was` changes sides with it too if `live` has it, by its top where its maker shows it, another's card not finished
 * when it came: above the written card if not below its top, as one made at a card's place pushes that down.
 */
export function keepPlace(b: Board, raw: Board, was: Board, id: string, unsent = false, live: ReadonlyMap<string, number> = new Map()) {
  const c = b.cards.find((x) => x.id === id), l = c && stackedIn(b, c);
  if (!c || !l) return;
  const column = (x: Board) => x.cards.filter((d) => stackedIn(x, d)?.id === l.id && sharesColumn({ ...d, h: 0 }, { ...c, h: 0 })).sort((p, q) => p.y - q.y);
  const all = column(b), others = all.filter((d) => d !== c), before = column(was).map((d) => d.id), at = before.indexOf(id);
  if (at < 0) return;
  const stored = new Map(raw.cards.map((d) => [d.id, d.y])), known = others.map((d) => before.indexOf(d.id)).filter((i) => i >= 0), top = column(was)[at]!.y;
  // half a place off the card's own: on one side of it, between no others
  const sides = others.map((d) => (before.includes(d.id) ? before.indexOf(d.id) : live.has(d.id) ? at + (live.get(d.id)! > top ? 0.5 : -0.5) : null));
  const moved = known.some((i, n) => i < known[n - 1]!);
  let least = Infinity, y = c.y;
  for (let k = 0; k <= others.length; k++) {
    const prev = others[k - 1], next = others[k], after = prev && all[all.indexOf(prev) + 1];
    const from = prev ? stored.get(prev.id)! + (after ? after.y - prev.y : 0) : l.y + STACK_TOP;
    const full = (next ? stored.get(next.id)! - from < 3 * GRID : unsent) ? 1 : 0, crossed = sides.filter((i, n) => i !== null && (n < k ? i > at : i < at)).length;
    const cost = (moved && (full || !next) ? 1e6 : 0) + crossed * 2 + full;
    if (cost < least) [least, y] = [cost, prev ? prev.y + 1 : l.y + STACK_TOP - 1];
  }
  c.y = y;
}
