import { encode } from "./sync/base64.ts";
import type { Board, Card, Clip, ClipCard, HeightOf, Lane, Point, Rect } from "./types.ts";

export const GRID = 24;
export const CARD_W = 240;
export const BACK_W = 480;
export const BACK_MIN_H = 12 * GRID;
/** A card with a grid either side. */
export const LANE_W = CARD_W + 2 * GRID;
export const LANE_H = 720;
export const LANE_MIN = 4 * GRID;
export const LANE_HEADER = 2 * GRID;
/** Stacked cards sit on the first grid line at least this far below the card above. */
export const ROOM = GRID / 2;
/** Lane cards float up to this far below the lane top. */
export const STACK_TOP = 3 * GRID;

/** Rounds half away from zero, as Swift's `rounded()` does. */
export function snap(v: number) {
  const r = Math.round(Math.abs(v) / GRID) * GRID;
  return v < 0 && r ? -r : r;
}

export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const contains = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
/** Whether lane `l` takes card `c`: by its centre, or at the lane's end by its first two lines, `past` it at most, as a
 * card that grew or was let go there hangs out of the lane until the lane grows. */
export const inLane = (l: Rect, c: Rect, past = 0) =>
  contains({ ...l, h: l.h + past }, c.x + c.w / 2, c.y + Math.min(c.h / 2, GRID)) || contains(l, c.x + c.w / 2, c.y + c.h / 2);
/** Whether the two overlap horizontally, as cards in one column of a lane do. */
export const sharesColumn = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w;
/** The first grid line at least `ROOM` below `r`. */
export const lineBelow = (r: Rect) => Math.ceil((r.y + r.h + ROOM) / GRID) * GRID;
export const cardRect = (c: Card, h: number): Rect => ({ x: c.x, y: c.y, w: c.w, h });
export const laneRect = (l: Lane): Rect => ({ x: l.x, y: l.y, w: l.w, h: l.h });

/** 16 random bytes: ids are made on every device and must not collide. */
export function newID(): string {
  return encode(crypto.getRandomValues(new Uint8Array(16)));
}

export const card = (b: Board, id: string) => b.cards.find((c) => c.id === id);
export const lane = (b: Board, id: string) => b.lanes.find((l) => l.id === id);

/** The lane a new card with its top at `y` joins under a pointer at `px`. */
const laneAt = (b: Board, px: number, y: number) => b.lanes.find((l) => y < l.y + l.h && contains(l, px, y));

/** How far `x` is beside lane `l`. */
const off = (l: Lane, x: number) => Math.max(l.x - x, x - l.x - l.w, 0);

/** The lane a card at `at` reaches over, the nearer to `x`; of two as near, the first of `lanes`. */
const reached = (lanes: Lane[], at: Rect, x: number) => lanes.filter((l) => intersects(l, at)).sort((m, n) => off(m, x) - off(n, x))[0];

/** A new card at the grid point nearest (`x`, `y`), but across no lane's edge: fully inside the lane the pointer, at `px`,
 * is in; one that would reach over a lane beside the pointer goes flush beside that, or into it where it finds no room,
 * clear of other lanes, of cards, tall as `heightOf` says, and of `also`. */
export function addCard(b: Board, x: number, y: number, px = x, heightOf: HeightOf = () => 2 * GRID, also: Rect[] = []) {
  const c: Card = { id: newID(), x: snap(x), y: snap(y), w: CARD_W, text: "", color: 1 };
  const at = cardRect(c, 2 * GRID);
  const l = laneAt(b, px, y) ?? reached(b.lanes, at, px);
  if (l) {
    const beside = { ...at, x: px < l.x ? l.x - CARD_W : l.x + l.w };
    if (off(l, snap(px)) && ![...rects(b, heightOf), ...also].some((r) => intersects(r, beside))) c.x = beside.x;
    else {
      // as a card dropped there, by the column under the pointer
      c.x = column(l, { ...at, x: px - CARD_W / 2 });
      // the line above the pointer: above the card below a gap, and all of it above the lane's end
      c.y = Math.max(l.y, Math.min(Math.floor(y / GRID) * GRID, l.y + l.h - at.h));
    }
  }
  b.cards.push(c);
  return c.id;
}

/** Others' cards and lanes that are drawn but not on the board yet, as a card made here found them, and the cards' heights. */
export interface Beside extends Board {
  heights: Map<string, number>;
}

/** What `shown`, a board with others' live edits over it, has and `b` lacks. */
export function beside(shown: Board, b: Board, heightOf: HeightOf): Beside {
  const has = new Set([...b.cards, ...b.lanes].map((x) => x.id));
  const cards = shown.cards.filter((c) => !has.has(c.id)).sort((p, q) => p.y - q.y);
  return { cards, lanes: shown.lanes.filter((l) => !has.has(l.id)), heights: new Map(cards.map((c) => [c.id, heightOf(c.id)])) };
}

/** `addCard`, then stacked, as if others' unfinished `by` were on `b`; but in a lane below one it would push down, as
 * that stays where its writer sees it. A lane reaches as far as theirs at its end do, which its height here does not tell
 * before they are done: a card made below that end beside or on them is the lane's too, not a loose one drawn on them. */
export function placeCard(b: Board, x: number, y: number, px: number, heightOf: HeightOf, by: Beside) {
  for (const l of b.lanes) {
    let end = l.y + l.h;
    // sorted from the top, so each may stand on the one before
    for (const o of by.cards) if (o.x + o.w / 2 > l.x && o.x + o.w / 2 < l.x + l.w && o.y >= l.y && o.y <= end) end = Math.max(end, lineBelow(cardRect(o, by.heights.get(o.id)!)));
    if (px > l.x && px < l.x + l.w && y >= l.y + l.h && y < end) y = l.y + l.h - 1;
  }
  const theirs = by.cards.map((o) => cardRect(o, by.heights.get(o.id)!));
  const id = addCard({ cards: b.cards, lanes: [...b.lanes, ...by.lanes] }, x, y, px, heightOf, theirs);
  gravity(b, heightOf, by);
  const c = card(b, id)!;
  for (const o of by.cards) {
    const r = cardRect(o, by.heights.get(o.id)!);
    if (!intersects(r, cardRect(c, heightOf(id))) || ![...b.lanes, ...by.lanes].some((l) => inLane(l, r))) continue;
    // just after its top: stacking orders by tops
    c.y = o.y + 1;
    gravity(b, heightOf, by);
  }
  return id;
}

export function addLane(b: Board, x: number, y: number) {
  const l: Lane = { id: newID(), x: snap(x), y: snap(y), w: LANE_W, h: LANE_H, title: "Lane" };
  b.lanes.push(l);
  return l.id;
}

export function setText(b: Board, id: string, text: string) {
  const c = card(b, id);
  if (c) c.text = text;
}

export function setNotes(b: Board, id: string, notes: string) {
  const c = card(b, id);
  if (c) c.notes = notes;
}

export function setLaneTitle(b: Board, id: string, title: string) {
  const l = lane(b, id);
  if (l) l.title = title;
}

/** Ends editing card `id`: trailing whitespace goes, and a card blank on both sides is removed. */
export function finishEdit(b: Board, id: string) {
  const i = b.cards.findIndex((c) => c.id === id);
  if (i < 0) return;
  const c = b.cards[i];
  c.text = c.text.trimEnd();
  const notes = (c.notes ?? "").trimEnd();
  if (notes) c.notes = notes;
  else delete c.notes;
  if (!c.text && !notes) b.cards.splice(i, 1);
}

/** A card or lane where a drag found it. */
export interface Origin {
  id: string;
  x: number;
  y: number;
}

/** The cards a lane had when a drag of its corner began, where they stood, and how wide it was; `fit` is the least width
 * all it has fit in, those that stay too, 0 with none. */
export interface Carried {
  w: number;
  cards: Origin[];
  fit?: number;
}

/** Where everything not held stood when a drag began. */
export interface Layout {
  cardY: Map<string, number>;
  laneH: Map<string, number>;
}

export interface Room {
  heightOf: HeightOf;
  base: Layout;
  /** The card by which the drag holds the others. */
  lead?: string;
}

/** With `room` the cards are held in a drag and the others make room for them; see `settle`. */
export function moveCards(b: Board, origins: Origin[], dx: number, dy: number, room?: Room | null) {
  for (const o of origins) {
    const c = card(b, o.id);
    if (!c) continue;
    c.x = snap(o.x + dx);
    c.y = snap(o.y + dy);
  }
  if (room) settle(b, room.heightOf, { held: new Set(origins.map((o) => o.id)), base: room.base, lead: room.lead });
}

export function setColor(b: Board, ids: ReadonlySet<string>, color: number) {
  for (const c of b.cards) if (ids.has(c.id)) c.color = color;
}

export function remove(b: Board, ids: ReadonlySet<string>) {
  b.cards = b.cards.filter((c) => !ids.has(c.id));
  b.lanes = b.lanes.filter((l) => !ids.has(l.id));
}

/** The selected cards, lanes left out, in reading order; null when none is a card. */
export function clip(b: Board, board: string, ids: ReadonlySet<string>, heightOf: HeightOf): Clip | null {
  const cards = b.cards
    .filter((c) => ids.has(c.id))
    .sort((p, q) => p.y - q.y || p.x - q.x)
    .map((c): ClipCard => ({ id: c.id, x: c.x, y: c.y, w: c.w, h: heightOf(c.id), text: c.text, color: c.color, ...(c.notes ? { notes: c.notes } : {}) }));
  return cards.length ? { v: 1, board, cards } : null;
}

/** A click on the board, at a world point: the card it was on, where that stood, and the lane it was in or that card stood in. */
export interface Click extends Point {
  card?: Origin;
  lane?: string;
}

/** A click at `p`, on card or lane `id` if any. */
export function clicked(b: Board, p: Point, id: string | undefined, heightOf: HeightOf): Click {
  const c = id === undefined ? undefined : card(b, id);
  const l = c ? homeOf(b, c, heightOf) : ((id !== undefined && lane(b, id)) || b.lanes.findLast((l) => contains(l, p.x, p.y)));
  return { x: p.x, y: p.y, ...(c ? { card: { id: c.id, x: c.x, y: c.y } } : {}), ...(l ? { lane: l.id } : {}) };
}

/** The lane that has card `c`. */
const homeOf = (b: Board, c: Card, heightOf: HeightOf) => b.lanes.find((l) => inLane(laneRect(l), cardRect(c, heightOf(c.id))));

/** Where cards cut go by the click since: into a lane, there below `after` or at its end, or loose near a point. Undefined
 * where what was clicked is gone, the lane too. */
function clickedPlace(b: Board, k: Click, heightOf: HeightOf): { lane: Lane; after?: Card } | Point | undefined {
  const l = k.lane === undefined ? undefined : lane(b, k.lane), c = k.card && card(b, k.card.id), at = c && homeOf(b, c, heightOf);
  if (l) return { lane: l, after: at === l ? c : undefined };
  const still = k.card ? c && !at && c.x === k.card.x && c.y === k.card.y : k.lane === undefined;
  return still ? { x: k.x, y: k.y } : undefined;
}

/**
 * Adds copies of the clip's cards and returns their ids, in clip order. `here.click` is the last click since they were
 * cut, if any: they go below the card it was on, one below the other, or at the end of the lane, else as a block to the
 * clear space nearest it. Without one, or with what it was on gone or the cut undone: on the clip's board a copy
 * of a card in a lane goes right below its original, or, the original gone, before the first card
 * of that lane's column at or below where it stood; the rest, their originals gone, go where those
 * stood if no card or lane is on any of these places, else they move as a block to the clear space
 * nearest their originals, or on another board nearest `here.centre`. Lane copies go one at a time,
 * the board settled after each, so that a run of cut cards finds its places among those put back. `also` is taken too:
 * what others have not finished, where it is drawn.
 */
export function paste(b: Board, clip: Clip, here: { board: string; centre: Point; click?: Click }, measured: HeightOf, also: Rect[] = []): string[] {
  const to = here.click && !clip.cards.some((k) => card(b, k.id)) ? clickedPlace(b, here.click, measured) : undefined;
  const same = clip.board === here.board && !to;
  const centre = to && "x" in to ? to : here.centre;
  let after = to && "lane" in to ? to.after?.id : undefined;
  const ids = clip.cards.map(newID);
  // A copy is as tall as its clip card until the board is measured afresh: it carries the text measured.
  const copies = new Map(ids.map((id, i) => [id, clip.cards[i].h]));
  const heightOf = (id: string) => copies.get(id) ?? measured(id);
  const free: [ClipCard, Card][] = [];
  const home = (r: Rect) => b.lanes.find((l) => inLane(laneRect(l), r));
  clip.cards.forEach((k, i) => {
    const copy: Card = { id: ids[i], x: k.x, y: k.y, w: k.w, text: k.text, color: k.color, ...(k.notes ? { notes: k.notes } : {}) };
    if (to && "lane" in to) {
      const above = after === undefined ? undefined : card(b, after);
      // top just after that of the one above: settle orders the copy next
      b.cards.push({ ...copy, ...(above ? { x: above.x, y: above.y + 1 } : laneEnd(to.lane, { x: here.click!.x - CARD_W / 2, y: 0, w: k.w, h: k.h })) });
      after = copy.id;
      gravity(b, heightOf);
      return;
    }
    const o = same ? card(b, k.id) : undefined;
    const kr = { x: k.x, y: k.y, w: k.w, h: k.h };
    const l = same && !o ? home(kr) : undefined;
    if (o && home(cardRect(o, heightOf(o.id)))) {
      // Top just after the original's: settle orders the copy next.
      b.cards.push({ ...copy, x: o.x, y: o.y + 1 });
    } else if (l) {
      const n = b.cards
        .filter((c) => c.y >= k.y && inLane(laneRect(l), cardRect(c, heightOf(c.id))) && sharesColumn(kr, cardRect(c, heightOf(c.id))))
        .sort((p, q) => p.y - q.y)[0];
      // Top just before n's.
      if (n) copy.y = n.y - 1;
      b.cards.push(copy);
    } else {
      free.push([k, copy]);
      return;
    }
    gravity(b, heightOf);
  });
  if (free.length) {
    const x0 = Math.min(...free.map(([k]) => k.x));
    const y0 = Math.min(...free.map(([k]) => k.y));
    const w = Math.max(...free.map(([k]) => k.x + k.w)) - x0;
    const h = Math.max(...free.map(([k]) => k.y + k.h)) - y0;
    const at = same ? { x: x0, y: y0 } : { x: centre.x - w / 2, y: centre.y - h / 2 };
    const taken = [...rects(b, heightOf), ...also];
    const back = same && free.every(([k]) => !card(b, k.id) && !taken.some((r) => intersects(r, k)));
    const s = back ? at : openSpot(b, w, h, at.x, at.y, heightOf, also);
    for (const [k, copy] of free) b.cards.push({ ...copy, x: k.x + s.x - x0, y: k.y + s.y - y0 });
  }
  gravity(b, heightOf);
  return ids;
}

/** A card made with +, or a lane made, and the lane then under the middle of the view, until another comes there. */
export interface Made {
  id: string;
  under?: string;
  /** The cards others have put below it since, by id, each with the one it came to stand right under. */
  theirs?: Map<string, string>;
  /** Whether another's card stands right below it. */
  answered?: boolean;
}

/** The ids of the cards below card `id` in its lane, top first. */
export function below(b: Board, id: string): string[] {
  const rect = (d: Card) => cardRect(d, 2 * GRID), c = card(b, id), l = c && b.lanes.find((l) => inLane(l, rect(c)));
  if (!l) return [];
  return b.cards.filter((d) => d.y > c.y && sharesColumn(rect(d), rect(c)) && inLane(l, rect(d))).sort((p, q) => p.y - q.y).map((d) => d.id);
}

/** Notes what others put below card `m`, `b` being `was` before that. */
export function putBelow(m: Made, was: Board, b: Board) {
  if (!card(was, m.id)) return;
  const had = below(was, m.id), ids = below(b, m.id);
  for (const [i, id] of ids.entries()) {
    const at = had.indexOf(id);
    // new there, or moved up past one that still stands there
    if (at < 0 || had.slice(0, at).some((x) => ids.indexOf(x) > i)) (m.theirs ??= new Map()).set(id, ids[i - 1] ?? m.id);
  }
}

/** Whether another's card stands right below card `m` on `shown`, put there by them, not moved up there on `b`, this
 * device's board, by its person; also where what stood between has gone. */
export function answered(m: Made, shown: Board, b: Board) {
  const ids = below(shown, m.id), [next] = ids, over = next && m.theirs?.get(next);
  if (!next) return false;
  // or on its way there, as the live link tells
  return over ? over === m.id || !ids.includes(over) : !below(b, m.id).includes(next);
}

/** Whether a person would say they see `r` in `view`: half its width, or half a card's, and a line of text show. */
const seen = (r: Rect, view: Rect) =>
  Math.min(r.x + r.w, view.x + view.w) - Math.max(r.x, view.x) >= Math.min(r.w, CARD_W) / 2 &&
  Math.min(r.y + r.h, view.y + view.h) - Math.max(r.y, view.y) >= GRID;

/** The lane under the middle of `view`. */
export const laneUnder = (b: Board, view: Rect) => b.lanes.find((l) => contains(l, view.x + view.w / 2, view.y + view.h / 2))?.id;

/** The height that a loose new card finds clear below its top, as it grows while one writes: seven lines. */
const NEW_CARD_ROOM = 8 * GRID;

/** Where a new empty card with its top-left near (`x`, `y`) goes. By the last one `made` that is still there, while that
 * is seen in `view` and no other lane has come under the middle since: right below a card, next in its lane, or at that
 * lane's end once it is `answered`, or else at the first place with `NEW_CARD_ROOM`; at the end of a lane. Else at the end of the lane it would join there, as a card let
 * go there does, or of the lane it would lie over, the nearer one, the left one if equal; else the nearest open spot with `NEW_CARD_ROOM`, so that it covers no card once written either. */
export const cardSpot = (b: Board, x: number, y: number, heightOf: HeightOf, made: Made[], view: Rect) =>
  spotInLane(b, x, y, heightOf, made, view) ?? openSpot(b, CARD_W, NEW_CARD_ROOM, x, y, heightOf);

/** The lane that takes a card put where `cardSpot` says, told without looking for an open spot. */
export function cardLane(...at: Parameters<typeof cardSpot>) {
  const s = spotInLane(...at);
  return s && laneAt(at[0], s.x + CARD_W / 2, snap(s.y));
}

/** `cardSpot`, but for the open spot, which is in no lane. */
function spotInLane(b: Board, x: number, y: number, heightOf: HeightOf, made: Made[], view: Rect): Point | undefined {
  const last = made.findLast((m) => card(b, m.id) ?? lane(b, m.id)), c = last && card(b, last.id);
  const r = c ? cardRect(c, heightOf(c.id)) : last && laneRect(lane(b, last.id)!);
  if (r && seen(r, view)) {
    const own = c ? b.lanes.find((l) => inLane(laneRect(l), r)) : lane(b, last!.id);
    if ([undefined, own?.id, last!.under].includes(laneUnder(b, view))) {
      if (!c || (own && last!.answered)) return laneEnd(own!, { ...r, w: CARD_W });
      // its top just after the last one's: the lane stacks it next
      return own ? { x: r.x, y: r.y + GRID } : clearFrom(b, { ...r, h: NEW_CARD_ROOM }, "y", "h", heightOf);
    }
  }
  const at = { x: snap(x), y: snap(y), w: CARD_W, h: 2 * GRID };
  const l = b.lanes.find((l) => inLane(laneRect(l), at)) ?? reached([...b.lanes].sort((m, n) => m.x - n.x), at, x + CARD_W / 2);
  return l && laneEnd(l, at);
}

/** Where a card goes to stack last in the column of `l` under `r`. */
const laneEnd = (l: Lane, r: Rect) => ({ x: column(l, r), y: l.y + l.h - 2 * GRID });

/** Where a new lane with its top-left near (`x`, `y`) goes: the first place right of the last lane `made` that is still
 * there, or with none, right of the lane furthest right, tops level; else the nearest open spot. Where a pointer says
 * where, `view` is what it sees, and only a lane made counts, while seen in it. */
export function laneSpot(b: Board, x: number, y: number, heightOf: HeightOf, made: string[], view?: Rect) {
  let l = made.map((id) => lane(b, id)).findLast((l) => l);
  if (!view) l ??= [...b.lanes].sort((p, q) => q.x + q.w - (p.x + p.w) || p.y - q.y)[0];
  if (l && (!view || seen(l, view))) return clearFrom(b, { x: l.x, y: l.y, w: LANE_W, h: LANE_H }, "x", "w", heightOf);
  return openSpot(b, LANE_W, LANE_H, x, y, heightOf);
}

/** The first place for `r` from where it is on along one axis, a grid from every card and lane in its way. */
function clearFrom(b: Board, r: Rect, at: "x" | "y", size: "w" | "h", heightOf: HeightOf) {
  const taken = [...b.cards.map((c) => cardRect(c, heightOf(c.id))), ...b.lanes.map(laneRect)];
  for (let t; (t = taken.find((t) => intersects(t, { ...r, [at]: r[at] - GRID, [size]: r[size] + 2 * GRID }))); )
    r = { ...r, [at]: Math.ceil((t[at] + t[size] + GRID) / GRID) * GRID };
  return r;
}

/** Where the cards and lanes of `b` are. */
export const rects = (b: Board, heightOf: HeightOf): Rect[] => [...b.cards.map((c) => cardRect(c, heightOf(c.id))), ...b.lanes.map(laneRect)];

/** The grid point nearest (`x`, `y`) where a `w` × `h` rect stays a grid clear of every card and lane, and of `also`. */
export const openSpot = (b: Board, w: number, h: number, x: number, y: number, heightOf: HeightOf, also: Rect[] = []) => clearSpot([...rects(b, heightOf), ...also], w, h, x, y);

/** Where card `copy`, which keeps what was typed into card `id`, goes, so that both can be read: in a lane right below it;
 * else beside it, or where it stood if it is gone, or the clear place nearest to there. As the board may not be the one
 * shown, heights are estimates, rather too tall. */
export function copySpot(b: Board, id: string, copy: Card): Point {
  // 26 letters of a usual text fill a line, wrapped fewer
  const tall = (c: Card) => GRID + c.text.split("\n").reduce((h, line) => h + GRID * Math.max(1, Math.ceil(line.length / 20)), 0);
  const o = card(b, id), r = cardRect(o ?? copy, tall(o ?? copy)), l = b.lanes.find((l) => inLane(l, r));
  // its top just after that one's: the lane stacks it next
  if (l) return { x: r.x, y: Math.min(r.y + GRID, l.y + l.h - GRID) };
  const rest = { ...b, cards: b.cards.filter((c) => c.id !== copy.id) };
  return openSpot(rest, copy.w, tall(copy), o ? r.x + r.w + GRID : r.x, r.y, (id) => tall(card(b, id)!));
}

/** The grid point nearest (`x`, `y`) where a `w` × `h` rect stays a grid clear of all `taken`; of two as near, the one further left, then up. */
function clearSpot(taken: Rect[], w: number, h: number, x: number, y: number) {
  const g = GRID;
  const down = (v: number) => Math.floor(v / g) * g;
  const up = (v: number) => Math.ceil(v / g) * g;
  // The nearest spot lies at (x, y) or against an item on each axis.
  const xs = new Set([snap(x), ...taken.flatMap((r) => [down(r.x - g - w), up(r.x + r.w + g)])]);
  const ys = new Set([snap(y), ...taken.flatMap((r) => [down(r.y - g - h), up(r.y + r.h + g)])]);
  const spots = [...xs].flatMap((px) => [...ys].map((py) => ({ x: px, y: py, d: Math.hypot(px - x, py - y) })));
  spots.sort((p, q) => p.d - q.d || p.x - q.x || p.y - q.y);
  const s = spots.find((s) => !taken.some((r) => intersects(r, { x: s.x - g, y: s.y - g, w: w + 2 * g, h: h + 2 * g })));
  return { x: s!.x, y: s!.y };
}

/** Lane `id`, let go lying on another lane, goes with its cards `carried` to the nearest place a grid clear of every
 * other lane, as a loose pile finds one, and nothing else moves; lying on none it stays. `also` count as lanes: those
 * others hold or make, where they are drawn. */
export function clearLane(b: Board, id: string, carried: readonly string[], also: Rect[] = []) {
  const l = lane(b, id);
  if (!l) return;
  const taken = [...b.lanes.filter((m) => m !== l).map(laneRect), ...also];
  if (!taken.some((t) => intersects(t, l))) return;
  const s = clearSpot(taken, l.w, l.h, l.x, l.y), dx = s.x - l.x, dy = s.y - l.y;
  for (const c of b.cards) if (carried.includes(c.id)) Object.assign(c, { x: c.x + dx, y: c.y + dy });
  Object.assign(l, s);
}

/** Moves lane `origin.id` by the snapped delta and carries `carried` with it. */
export function moveLane(b: Board, origin: Origin, carried: Origin[], dx: number, dy: number) {
  const l = lane(b, origin.id);
  if (!l) return;
  l.x = snap(origin.x + dx);
  l.y = snap(origin.y + dy);
  const ddx = l.x - origin.x;
  const ddy = l.y - origin.y;
  for (const o of carried) {
    const c = card(b, o.id);
    if (!c) continue;
    c.x = o.x + ddx;
    c.y = o.y + ddy;
  }
}

/** The most lane `l` may measure along `size`, while it measures `other` the other way: to the grid line a grid short of
 * the nearest of `taken` in its way, and no less than it measures now. */
function laneRoom(l: Lane, size: "w" | "h", other: number, taken: Rect[]) {
  const [at, across, span] = size === "w" ? (["x", "y", "h"] as const) : (["y", "x", "w"] as const);
  let most = Infinity;
  for (const t of taken) {
    // one nearer than a grid already, though not on it, is in the way only straight ahead
    const g = intersects(t, { x: l.x - GRID, y: l.y - GRID, w: l.w + 2 * GRID, h: l.h + 2 * GRID }) && !intersects(t, l) ? 0 : GRID;
    if (t[across] < l[across] + other + g && t[across] + t[span] > l[across] - g && t[at] + t[size] > l[at] - g)
      most = Math.min(most, Math.floor((t[at] - GRID - l[at]) / GRID) * GRID);
  }
  return Math.max(l[size], most);
}

/** Lane `id`, its corner dragged to `w` × `h`, takes that size on the grid, no less than the least, and stops a grid
 * short of each other lane in its way, as a lane let go keeps clear of them: it widens as far as it may at the length it
 * has, then lengthens as far as it may at that width, from the size it has, so the side that met a lane first stays the
 * one that is stopped, and one step that meets a lane's corner both ways goes on above it, widening. Smaller it always
 * gets, but no narrower than `carried.fit`, on the grid: a grid wider than its widest card; narrower than
 * that as the drag began, no narrower than it began, so that it is not changed by a touch and can go back there. Its
 * length stops for no card: let go, it grows to its stack. Lying on a lane, it grows no further; nearer than a grid to
 * one but not on it, no further toward it. Its cards `carried` go along, each centred in the column under where it stood, as one let go there lands, so that they
 * and those made or let go in it later stand in one column; at the width it began with they stand where they stood.
 * Nothing else moves. `also` count as lanes: those others hold or make, where they are drawn. Gives the size to draw
 * it at, off the grid under the pointer and no further than it may grow. */
export function resizeLane(b: Board, id: string, w: number, h: number, also: Rect[] = [], carried?: Carried) {
  const l = lane(b, id);
  if (!l) return;
  const taken = [...b.lanes.filter((m) => m !== l).map(laneRect), ...also];
  const least = Math.max(LANE_MIN, Math.min(carried?.w ?? 0, Math.ceil((carried?.fit ?? 0) / GRID) * GRID));
  const sw = Math.max(least, snap(w)), sh = Math.max(LANE_MIN, snap(h));
  // again while it changes: shorter, it may widen past what stopped it
  for (let was = ""; was !== `${l.w} ${l.h}`; ) {
    was = `${l.w} ${l.h}`;
    l.w = Math.min(sw, laneRoom(l, "w", l.h, taken));
    l.h = Math.min(sh, laneRoom(l, "h", l.w, taken));
  }
  for (const o of carried?.cards ?? []) {
    const c = card(b, o.id);
    if (c) c.x = l.w === carried!.w ? o.x : column(l, { x: o.x, y: o.y, w: c.w, h: 0 });
  }
  const dw = Math.min(Math.max(least, w), laneRoom(l, "w", l.h, taken));
  return { w: dw, h: Math.min(Math.max(LANE_MIN, h), laneRoom(l, "h", dw, taken)) };
}

export function cardsInLane(b: Board, id: string, heightOf: HeightOf) {
  const l = lane(b, id);
  return l ? b.cards.filter((c) => inLane(l, cardRect(c, heightOf(c.id)))) : [];
}

/** What a drag of lane `id`'s corner, `w` wide as it began, carries: the cards the lane has on `b`, the board the drag
 * began on with others' changes since, but those of `taken`, which another holds or writes in and which stay where that
 * one sees them. It fits them a grid wider than the widest, so that its border shows on both sides of one its column
 * centres, and reaching to the end of each that stays. */
export function carry(b: Board, id: string, w: number, heightOf: HeightOf, taken: { has(id: string): boolean } = new Set<string>()): Carried {
  const all = cardsInLane(b, id, heightOf), cards = all.filter((c) => !taken.has(c.id)), x = lane(b, id)?.x ?? 0;
  return { w, cards: cards.map(({ id, x, y }) => ({ id, x, y })), fit: Math.max(0, ...all.map((c) => c.w + GRID), ...all.filter((c) => taken.has(c.id)).map((c) => c.x + c.w - x)) };
}

export const cardsInRect = (b: Board, r: Rect, heightOf: HeightOf) => b.cards.filter((c) => intersects(r, cardRect(c, heightOf(c.id))));

/** Card `id` and the cards below it in its lane's column; outside a lane, the card alone. */
export function pile(b: Board, id: string, heightOf: HeightOf): string[] {
  const c = card(b, id);
  if (!c) return [];
  const cr = cardRect(c, heightOf(id));
  const l = b.lanes.find((x) => inLane(laneRect(x), cr));
  if (!l) return [id];
  return b.cards
    .filter((x) => {
      const xr = cardRect(x, heightOf(x.id));
      return x.id === id || (x.y > c.y && sharesColumn(cr, xr) && inLane(laneRect(l), xr));
    })
    .map((x) => x.id);
}

/** Where everything but cards `excluding` stands, for a drag's room, or for typing to be taken back to. */
export function layout(b: Board, excluding: ReadonlySet<string> = new Set()): Layout {
  return {
    cardY: new Map(b.cards.filter((c) => !excluding.has(c.id)).map((c) => [c.id, c.y])),
    laneH: new Map(b.lanes.map((l) => [l.id, l.h])),
  };
}

/** Ends a drag: the held cards drop into the places kept for them. */
export const land = (b: Board, ids: ReadonlySet<string>, room: Room) => settle(b, room.heightOf, { held: ids, base: room.base, land: true, lead: room.lead });

/** Stacks every lane, around others' unfinished `by` too; with `base` from where all stood then. */
export function gravity(b: Board, heightOf: HeightOf, by?: Beside, base: Layout | null = null) {
  const has = new Set([...b.cards, ...b.lanes].map((x) => x.id));
  const theirs = <T extends { id: string }>(xs: T[] = []) => xs.filter((x) => !has.has(x.id)).map((x) => ({ ...x }));
  const places = () => JSON.stringify([b.cards.map((c) => [c.x, c.y]), b.lanes.map((l) => l.h)]);
  // a card pushed down past one of theirs comes after it the next time, so again until all stay: a card stacked at one
  // step is not moved by the next, which changed nothing of it
  for (let n = b.cards.length; n >= 0; n--) {
    const was = places(), others = theirs(by?.cards);
    settle({ cards: [...b.cards, ...others], lanes: [...b.lanes, ...theirs(by?.lanes)] }, (id) => (has.has(id) ? undefined : by?.heights.get(id)) ?? heightOf(id), { own: b.cards.length, base });
    if (!others.length || (!base && places() === was)) break;
    base = null;
  }
}

/** Makes room in `b`, for the screen alone, for the cards others have in hand, `tall` their heights as typed: what
 * stands below one in its lane stands below it, and the lane grows, as once the edit is saved. Nothing goes up, so the
 * places kept for cards `held` in a drag here stay free. With `was`, the board `b` shows others' edits over, also for a
 * card another is making, which comes first at its top, and for one they moved from where `was` has it: the lane it left
 * and the one it is over are stacked as their drag stacks them, from where all stood and by where it is on the grid. */
export function makeRoom(b: Board, tall: ReadonlyMap<string, number>, heightOf: HeightOf, held: ReadonlySet<string> = new Set(), was?: Board) {
  const h = (id: string) => tall.get(id) ?? heightOf(id), at = (c: Card) => (was && tall.has(c.id) ? card(was, c.id) ?? null : undefined);
  const moved = new Set(b.cards.filter((c) => at(c) && (at(c)!.x !== c.x || at(c)!.y !== c.y)).map((c) => c.id));
  // copies of theirs: one they move stays as it shows, one they are making goes down alone, as an old one does
  const free = b.cards.filter((c) => !held.has(c.id));
  const cards = free.map((c) => (moved.has(c.id) ? { ...c, x: snap(c.x), y: snap(c.y) } : at(c) === null ? { ...c, y: c.y - 0.001 } : c));
  const takes = (l: Lane, c: Card) => inLane(l, cardRect(c, h(c.id)), GRID) || inLane(l, cardRect(at(c)!, h(c.id)));
  const theirs = b.lanes.filter((l) => cards.some((c) => moved.has(c.id) && takes(l, c)));
  if (theirs.length) settle({ cards, lanes: theirs }, h, { held: moved });
  const lanes = b.lanes.filter((l) => !theirs.includes(l) && cards.some((c) => tall.has(c.id) && inLane(l, cardRect(c, h(c.id)))));
  if (lanes.length) settle({ cards, lanes }, h, { own: 0 });
  for (const [i, c] of free.entries()) if (at(c) === null) c.y = Math.max(c.y, cards[i]!.y);
}

/** Ends a drag on a board drawn other than stored, for what others have in hand: on `shown`, the board as drawn with the
 * held where they are let go by `lead`, `tall` its heights. Each lands below the card of its lane it lands below there,
 * on the board as without what is only drawn, which is not this device's to store: the others as on `start`, the board
 * the drag began on, where a lane has the cards it had. */
export function landDrawn(b: Board, ids: ReadonlySet<string>, shown: Board, tall: HeightOf, start: Board, heightOf: HeightOf, lead?: string) {
  settle(shown, tall, { held: ids, land: true, lead });
  const base = layout(start, ids), rect = (c: Card) => cardRect(c, tall(c.id));
  for (const [i, c] of shown.cards.filter((c) => ids.has(c.id)).sort((p, q) => p.y - q.y).entries()) {
    const l = shown.lanes.find((l) => inLane(l, rect(c))), was = l && lane(start, l.id);
    if (!was) continue;
    const stood = (n: Card) => base.cardY.has(n.id) && inLane(was, cardRect(card(start, n.id)!, heightOf(n.id)));
    const above = shown.cards.filter((n) => n.y < c.y && sharesColumn(rect(n), rect(c)) && stood(n)).sort((p, q) => q.y - p.y)[0];
    // its top just after that one's, or the first of its column: stacking orders by tops
    Object.assign(card(b, c.id)!, { x: c.x, y: (above ? base.cardY.get(above.id)! + 1 : was.y + STACK_TOP - 1) + i / 1000 });
  }
  settle(b, heightOf, { base });
}

interface Box {
  index: number;
  rect: Rect;
  held: boolean;
  /** How far past a lane's end it may begin, for `inLane`: a held card right below, but none that is over another lane. */
  past: number;
}

function compare(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/**
 * Where across lane `l` a card `r` goes: centred in the column under its centre, or in the lane
 * when wider than a column. Columns share the width, as many as fit a card and a grid.
 */
function column(l: Lane, r: Rect) {
  const n = Math.max(1, Math.floor((l.w - GRID) / (CARD_W + GRID)));
  const cw = l.w / n;
  if (r.w > cw) return l.x + (l.w - r.w) / 2;
  const i = Math.min(Math.max(Math.floor((r.x + r.w / 2 - l.x) / cw), 0), n - 1);
  return l.x + i * cw + (cw - r.w) / 2;
}

/**
 * Floats the cards in each lane up their columns in order of their tops, as one that grew at a stroke has its centre
 * below the next one's, and of two level ones in the board's, as heights differ between devices; lanes grow to fit.
 * Cards `held` in a drag stay where they are but are ordered by centres, as a block by their top card, and
 * keep their places free, centred in the column under them; `land` moves them in. Those above or below `lead`, the one
 * the drag holds them by, that are over no lane go into its lane with it. With `base` the others start from where they
 * stood when the drag began, so dragging away gives cards back their places. Cards from the `own`th on are others', and do
 * not float up from where they are.
 */
export function settle(
  b: Board,
  heightOf: HeightOf,
  { held = new Set(), base = null, land = false, own = Infinity, lead }: { held?: ReadonlySet<string>; base?: Layout | null; land?: boolean; own?: number; lead?: string } = {},
) {
  if (base) {
    for (const c of b.cards) if (base.cardY.has(c.id)) c.y = base.cardY.get(c.id)!;
    for (const l of b.lanes) if (base.laneH.has(l.id)) l.h = base.laneH.get(l.id)!;
  }
  const boxes = b.cards.map((c, index): Box => {
    const rect = cardRect(c, heightOf(c.id)), h = held.has(c.id);
    return { index, rect, held: h, past: !h ? 0 : b.lanes.some((l) => inLane(l, rect, -Infinity)) ? -Infinity : GRID };
  });
  const done = new Set<number>(), by = boxes.find((x) => x.held && b.cards[x.index].id === lead);
  const along = (x: Box) => x.held && sharesColumn(x.rect, by!.rect) && !b.lanes.some((l) => inLane(l, x.rect, x.past));
  for (const l of b.lanes) {
    let members: Box[] = [];
    // again once the lane has grown over a card below it, as every other device stacks from the grown lane
    for (;;) {
      const leads = by && !done.has(by.index) && inLane(l, by.rect, by.past);
      const inside = boxes.filter((x) => !done.has(x.index) && (inLane(l, x.rect, x.past) || (leads && along(x))));
      if (inside.length === members.length) break;
      members = inside;
      const top = members.filter((x) => x.held).reduce<Box | null>((t, x) => (!t || x.rect.y < t.rect.y ? x : t), null);
      const key = (x: Box) =>
        x.held ? [top!.rect.y + top!.rect.h / 2, 0, x.rect.y, x.index] : top ? [x.rect.y + x.rect.h / 2, 1, x.rect.y, x.index] : [x.rect.y, 1, x.index];
      members.sort((p, q) => compare(key(p), key(q)));
      const placed: Rect[] = [];
      for (const x of members) {
        const r = { ...x.rect, x: x.held ? column(l, x.rect) : x.rect.x, y: Math.max(l.y + STACK_TOP, x.index < own ? -Infinity : x.rect.y) };
        for (const p of placed) if (sharesColumn(p, r)) r.y = Math.max(r.y, lineBelow(p));
        placed.push(r);
        if (!x.held || land) Object.assign(b.cards[x.index], { x: r.x, y: r.y });
        l.h = Math.max(l.h, lineBelow(r) - l.y);
      }
    }
    for (const x of members) done.add(x.index);
  }
}

export interface Match {
  id: string;
  side: "title" | "front" | "back";
  /** The query, folded, for `places`. */
  q?: string;
  /** Which of that side's places it is, from 0. */
  nth?: number;
}

/** Text as Find compares it, as the Mac's find does: accents composed, and case folded by the person's `locale`, upper as
 * lower case has one letter too many for ß and for a word's last Σ. */
export const folded = (s: string, locale?: string) => s.normalize("NFC").toLocaleUpperCase(locale).normalize("NFC");

const graphemes = new Intl.Segmenter();

/** Each place `q`, given folded, stands in `text`, one after another, as where it starts and ends there; widened to whole
 * characters, where folding changes the length. */
export function places(q: string, text: string, locale?: string): [number, number][] {
  const all = folded(text, locale), at: number[] = [], out: [number, number][] = [];
  for (let i = q ? all.indexOf(q) : -1; i >= 0; i = all.indexOf(q, i + q.length)) at.push(i);
  if (!at.length) return out;
  let from = 0, n = 0, start = 0;
  for (const { segment, index } of graphemes.segment(text)) {
    const to = from + folded(segment, locale).length;
    while (n < at.length && at[n]! < to) {
      if (at[n]! >= from) start = index;
      if (at[n]! + q.length > to) break;
      // two in one character, as "s" in "ß", are one place
      if (!out.length || start >= out.at(-1)![1]) out.push([start, index + segment.length]);
      n++;
    }
    if (n === at.length) break;
    from = to;
  }
  return out;
}

/** Each place `query` stands in a lane's title, a card's front or its back, in reading order. */
export function search(b: Board, query: string, locale?: string): Match[] {
  const q = folded(query.trim(), locale);
  if (!q) return [];
  type Item = { x: number; y: number; parts: (Match & { text: string })[] };
  const items = [
    ...b.lanes.map((l): Item => ({ x: l.x, y: l.y, parts: [{ id: l.id, side: "title", text: l.title }] })),
    ...b.cards.map((c): Item => ({
      x: c.x,
      y: c.y,
      parts: [{ id: c.id, side: "front", text: c.text }, ...(c.notes ? [{ id: c.id, side: "back" as const, text: c.notes }] : [])],
    })),
  ];
  items.sort((p, q2) => p.y - q2.y || p.x - q2.x);
  return items
    .flatMap((i) => i.parts)
    .flatMap(({ id, side, text }) => places(q, text, locale).map((_, nth) => ({ id, side, q, nth })));
}
