// What the fuzzer's people made, wrote and deleted, kept from their acts and from what each had on the screen at the
// time, never from what the app says became of it: devices that all lost the same card agree, too.
//
// A card may be gone at the end only if someone let it go: deleted it, closed it empty, or undid making it, untouched
// since; words only if someone who saw them did that to their card, or wrote over them. Whoever sees it again, as after
// an undo or a deletion refused as another held the card, has not let it go. Merges may move words, to a card's twin.
import type { Op } from "./hub.ts";

/** The open board as its person sees it, the edit in progress included. */
export interface Sight {
  board: string;
  cards: { id: string; text: string; notes: string }[];
  selection: string[];
}

interface Kept {
  /** Who made or wrote it. */
  by: number;
  at: number;
  card: string;
  letGo: Set<number>;
}

/** Cards a step brought and took, each with what it said then, as an undo takes back a making only of such a card. */
interface Step {
  came: Map<string, string>;
  went: Map<string, string>;
}

type Seen = Map<string, { id: string; text: string; notes: string }>;

const says = (c: { text: string; notes: string }) => `${c.text}\0${c.notes}`;
const seen = (s: Sight): Seen => new Map(s.cards.map((c) => [c.id, c]));
const wordsOf = (cards: Iterable<{ text: string; notes: string }>) => new Set([...cards].flatMap((c) => [c.text, c.notes]).filter(Boolean));

export class Account {
  cards = new Map<string, Kept>();
  /** By the words themselves, which no two of the fuzzer's acts share. */
  words = new Map<string, Kept>();
  private steps = new Map<string, { undos: Step[]; redos: Step[] }>();

  /** Whether `op` may make, write or take away a card. */
  static concerns(op: Op) {
    return ["addCard", "newCard", "type", "delete", "undo", "redo", "key"].includes(op.op);
  }

  /** Person `dev` did `op` at `at`, with `before` and `after` on the screen; `made`, the card `addCard` says it made. */
  did(dev: number, op: Op, before: Sight | null, after: Sight | null, made: string | null, at: number) {
    if (!before || !after || before.board !== after.board) return;
    const was = seen(before), is = seen(after), key = `${dev} ${before.board}`;
    const history = this.steps.get(key) ?? { undos: [], redos: [] };
    this.steps.set(key, history);
    const step: Step = { came: new Map(), went: new Map() };
    const back = op.op === "undo" || (op.op === "key" && op.key === "z" && !!op.meta && !op.shift);
    const again = op.op === "redo" || (op.op === "key" && op.key === "z" && !!op.meta && !!op.shift);
    /** The words this act may take off the screen. */
    const over: string[] = [];

    const add = (id: string) => {
      this.cards.set(id, { by: dev, at, card: id, letGo: new Set() });
      step.came.set(id, says(is.get(id) ?? { text: "", notes: "" }));
    };
    const take = (ids: string[]) => {
      for (const id of ids) {
        const c = was.get(id);
        if (!c || is.has(id)) continue;
        this.cards.get(id)?.letGo.add(dev);
        step.went.set(id, says(c));
        over.push(c.text, c.notes);
      }
    };
    const write = (text: string, id = "") => {
      const c = [...is.values()].find((c) => c.text === text || c.notes === text), [old, now] = [was.get(id), is.get(id)];
      // the card as it was: the app let nobody write, as on one another holds
      if (!text || (!c && old && now && says(old) === says(now))) return null;
      this.words.set(text, { by: dev, at, card: c?.id ?? id, letGo: new Set() });
      return c ?? null;
    };

    if (op.op === "addCard" && made) add(made);
    else if (op.op === "newCard") {
      const c = write(op.text.trimEnd());
      if (c) add(c.id);
    } else if (op.op === "type") {
      const id = pick([...was.keys()], op.n, 1)[0], text = op.text.trimEnd();
      if (id) {
        const c = was.get(id)!;
        // closed with neither side written on
        if (!text && !(op.back ? c.text : c.notes)) take([id]);
        write(text, id);
        over.push(op.back ? c.notes : c.text);
      }
    } else if (op.op === "delete") take(pick([...was.keys()], op.n, op.count));
    else if (op.op === "key" && op.key === "Backspace") take(before.selection);
    else if (back || again) {
      const [from, to] = back ? [history.undos, history.redos] : [history.redos, history.undos];
      const gone = [...was.keys()].filter((id) => !is.has(id)), here = [...is.keys()].filter((id) => !was.has(id));
      // the steps between changed no card's being there, or found it changed by another
      const i = from.findLastIndex((s) => gone.some((id) => s.came.get(id) === says(was.get(id)!)) || here.some((id) => s.went.has(id)));
      if (i >= 0) {
        const [s] = from.splice(i, 1);
        take(gone.filter((id) => s.came.get(id) === says(was.get(id)!)));
        for (const id of here) if (s.went.has(id)) step.came.set(id, says(is.get(id)!));
        to.push(step);
      }
      // a step back or on between two texts, of which one is this person's
      const mine = (t: string) => this.words.get(t)?.by === dev;
      for (const [id, c] of was) {
        const d = is.get(id);
        for (const side of ["text", "notes"] as const) if (d && c[side] !== d[side] && (mine(c[side]) || mine(d[side]))) over.push(c[side]);
      }
    }
    if (!back && !again && (step.came.size || step.went.size)) {
      history.undos.push(step);
      history.redos.length = 0;
    }

    const shown = wordsOf(is.values());
    for (const t of over) if (!shown.has(t)) this.words.get(t)?.letGo.add(dev);
    for (const id of is.keys()) this.cards.get(id)?.letGo.delete(dev);
    for (const t of shown) this.words.get(t)?.letGo.delete(dev);
  }

  /** What nobody let go and none of `boards`, every device's, has. */
  lost(boards: { cards: { id: string; text: string; notes: string }[] }[]) {
    const cards = boards.flatMap((b) => b.cards), ids = new Set(cards.map((c) => c.id)), words = wordsOf(cards);
    const missing = (kept: Map<string, Kept>, there: Set<string>) => [...kept].filter(([k, { letGo }]) => !there.has(k) && !letGo.size);
    return {
      cards: missing(this.cards, ids).map(([, { by, at, card }]) => ({ card, by, at })),
      words: missing(this.words, words).map(([text, { by, at, card }]) => ({ text, card, by, at })),
    };
  }
}

/** `count` of `ids` from the `n`th on, in id order, as both kinds of device pick them. */
function pick(ids: string[], n: number, count: number) {
  const sorted = ids.sort();
  return Array.from({ length: Math.min(count, sorted.length) }, (_, i) => sorted[(n + i) % sorted.length]);
}
