// What the tab with the boards tells a device's others: the boards as it has them and the steps to undo, so that each
// other shows them and can go on with them, though the tab that had them is gone.
import { UNDO_LIMIT } from "./model.ts";
import type { Steps } from "./model.ts";
import { equalRecords } from "./sync/merge.ts";
import type { SyncRecord } from "./sync/records.ts";
import type { About } from "./sync/spaces.ts";

type Step = Steps["undos"][number];

/** How a list of steps became another: the first `drop` gone, the `keep` after them kept, then `add`. */
interface Cut {
  drop: number;
  keep: number;
  add: Step[];
}

/** What changed since the news before, or, `whole`, all there is. */
export interface News {
  /** The news of tabs that handed the boards on count on in one stream; a tab that got them otherwise begins one. */
  stream: string;
  n: number;
  whole?: true;
  /** By key; null for a space left. */
  groups: { [key: string]: { about: About; records: { [id: string]: SyncRecord } } | null };
  /** By board; null for one that has none any more. */
  steps: { [board: string]: { undos: Cut; redos: Cut } | null };
  /** Boards moved to another space: what they are there, by what they were. */
  moved?: { [board: string]: string };
}

/** What tabs say to each other beside `web/owner.ts`'s messages. */
export interface Told {
  news?: News;
  /** A tab without the boards has the news up to here. */
  follow?: { stream: string; n: number };
}

/** A group as `Ledger` reads it. */
export interface Noted {
  key: string;
  about: About;
  records: { [id: string]: { current: SyncRecord } };
}

function cut(had: Step[], now: Step[]): Cut {
  const drop = now.length ? had.indexOf(now[0]!) : -1;
  if (drop < 0) return { drop: 0, keep: 0, add: now };
  let keep = 0;
  while (keep < now.length && drop + keep < had.length && had[drop + keep] === now[keep]) keep++;
  return { drop, keep, add: now.slice(keep) };
}
const pasted = (had: Step[], c: Cut) => [...had.slice(c.drop, c.drop + c.keep), ...c.add];
const alike = (had: Step[], now: Step[]) => had.length === now.length && had.every((s, i) => s === now[i]);

/** What a device's tabs all have by the last news, in the tab that tells it as in those that hear it. */
export class Ledger {
  stream = "";
  n = 0;
  private groups = new Map<string, { about: string; records: Map<string, SyncRecord> }>();
  private steps = new Map<string, Steps>();

  /** Takes `groups` and `steps` as they are now; → the news since, or null. */
  note(groups: Noted[], steps: ReadonlyMap<string, Steps>): News | null {
    const news: News = { stream: this.stream, n: this.n + 1, groups: {}, steps: {} };
    for (const { key, about, records } of groups) {
      const had = this.groups.get(key), said = JSON.stringify(about), now = had ?? { about: said, records: new Map<string, SyncRecord>() };
      const changed: { [id: string]: SyncRecord } = {};
      for (const id in records) {
        const was = now.records.get(id), { current } = records[id]!;
        if (was === current) continue;
        now.records.set(id, current);
        // read from storage again, it is another object
        if (!was || !equalRecords(was, current)) changed[id] = current;
      }
      if (!had || had.about !== said || Object.keys(changed).length) news.groups[key] = { about, records: changed };
      now.about = said;
      this.groups.set(key, now);
    }
    for (const key of this.groups.keys()) if (!groups.some((g) => g.key === key)) {
      news.groups[key] = null;
      this.groups.delete(key);
    }
    for (const [board, { undos, redos }] of steps) {
      const had = this.steps.get(board) ?? { undos: [], redos: [] };
      if (alike(had.undos, undos) && alike(had.redos, redos)) continue;
      news.steps[board] = { undos: cut(had.undos, undos), redos: cut(had.redos, redos) };
      this.steps.set(board, { undos: [...undos], redos: [...redos] });
    }
    for (const board of this.steps.keys()) if (!steps.has(board)) {
      news.steps[board] = null;
      this.steps.delete(board);
    }
    if (!Object.keys(news.groups).length && !Object.keys(news.steps).length) return null;
    this.n = news.n;
    return news;
  }

  /** Whether `step` of board `board` is in the news. */
  has(board: string, step: Step): boolean {
    return !!this.steps.get(board)?.undos.includes(step);
  }

  /** All there is, as last noted. */
  whole(): News {
    return {
      stream: this.stream, n: this.n, whole: true,
      groups: Object.fromEntries([...this.groups].map(([key, g]) => [key, { about: JSON.parse(g.about) as About, records: Object.fromEntries(g.records) }])),
      steps: Object.fromEntries([...this.steps].map(([board, s]) => [board, { undos: cut([], s.undos), redos: cut([], s.redos) }])),
    };
  }

  /** A stream of this tab's own, as it didn't get the boards from the tab that told the last. */
  begin(): void {
    this.stream = crypto.randomUUID();
    this.n = 0;
  }

  /** Takes `news` in, and into `steps`, behind which go those made here that no news has. "old" is nothing new, and
   * "missed" that some came before it that this tab has not heard. */
  hear(news: News, steps: Map<string, Steps>): "heard" | "old" | "missed" {
    if (news.stream === this.stream && (news.whole ? news.n === this.n : news.n <= this.n)) return "old";
    if (!news.whole && (news.stream !== this.stream || news.n !== this.n + 1)) return "missed";
    this.stream = news.stream;
    this.n = news.n;
    if (news.whole) this.groups.clear();
    for (const [key, g] of Object.entries(news.groups)) {
      if (!g) {
        this.groups.delete(key);
        continue;
      }
      const records = this.groups.get(key)?.records ?? new Map<string, SyncRecord>();
      for (const id in g.records) records.set(id, g.records[id]!);
      this.groups.set(key, { about: JSON.stringify(g.about), records });
    }
    const gone = news.whole ? [...this.steps.keys()].filter((b) => !news.steps[b]) : [];
    for (const [board, s] of [...Object.entries(news.steps), ...gone.map((b) => [b, null] as const)]) {
      const had = this.steps.get(board) ?? { undos: [], redos: [] };
      const now = s ? { undos: pasted(news.whole ? [] : had.undos, s.undos), redos: pasted(news.whole ? [] : had.redos, s.redos) } : { undos: [], redos: [] };
      if (s) this.steps.set(board, now);
      else this.steps.delete(board);
      // the same lists, as the model of the board shown goes by them
      const here = steps.get(board) ?? { undos: [], redos: [] }, own = here.undos.filter((x) => !had.undos.includes(x));
      here.undos.splice(0, Infinity, ...[...now.undos, ...own].slice(-UNDO_LIMIT));
      here.redos.splice(0, Infinity, ...(own.length ? [] : now.redos));
      if (s || own.length) steps.set(board, here);
      else steps.delete(board);
    }
    return "heard";
  }
}
