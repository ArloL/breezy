// What the tab with the boards tells a device's others: the boards as it has them and the steps to undo, so that each
// other shows them and can go on with them, though the tab that had them is gone.
import { UNDO_LIMIT } from "./model.ts";
import type { Steps } from "./model.ts";
import type { Person } from "./presence.ts";
import { equalRecords } from "./sync/merge.ts";
import type { Fields } from "./sync/overlay.ts";
import type { SyncRecord } from "./sync/records.ts";
import type { Look } from "./sync/store.ts";
import type { Live } from "./sync/live.ts";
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
  /** Of boards that tabs without the boards show, what others have in hand there; one left out is not known of now. */
  live?: { [board: string]: InHand };
  /** The board on which something was typed that is no step yet, told with `live`. */
  writing?: string | null;
  /** Tab `tab`, without the boards, shows `board`. */
  shows?: { tab: string; board: string | null };
  /** Your Name, as it was changed in the tab with the boards. */
  name?: string;
  /** Cards and boards seen in a tab without the boards, new until then. */
  seen?: string[];
  /** Sides of cards seen in one, changed until then: with what it showed, as there may be a later change by now. */
  looked?: Look[];
}

/** What others have not finished on a board. */
export interface InHand {
  /** Their live edits, by item. */
  items: { [id: string]: Fields };
  /** Who holds what. */
  taken: { [id: string]: Person };
}

/** How often the tab with the boards tells what others have in hand, at most. */
export const LIVE_MS = 300;
/** How long what a tab said counts, unless it says it again, as it does each second: it may be gone. */
export const SAID_MS = 5000;

/** What tabs said last, by board or tab, each for SAID_MS. */
export class Said<T> {
  private readonly said = new Map<string, { what: T; at: number }>();
  private readonly now: () => number;

  constructor(now = () => performance.now()) {
    this.now = now;
  }

  hear(key: string, what: T): void {
    this.said.set(key, { what, at: this.now() });
  }

  get(key: string): T | null {
    const s = this.said.get(key);
    return s && this.now() - s.at < SAID_MS ? s.what : null;
  }

  all(): T[] {
    return [...this.said.keys()].flatMap((key) => this.get(key) ?? []);
  }

  /** Forgets what no longer counts; → whether anything was. */
  sweep(): boolean {
    const old = [...this.said.keys()].filter((key) => this.get(key) === null);
    for (const key of old) this.said.delete(key);
    return old.length > 0;
  }
}

/** What others have in hand on `board`, by its space's `live` layer. While a new connection has not heard all of it, what
 * was `said` before goes on; null when nothing is known. */
export function inHand(board: string, live: Pick<Live, "current" | "unheard" | "overlay" | "taken" | "holderOf"> | null, said: InHand | null): InHand | null {
  const items = live?.overlay(board) ?? new Map<string, Fields>(), known = !!live?.current && !live.unheard();
  if (!known && !said && !items.size) return null;
  const before = known ? null : said;
  // a holder not heard from has no name yet
  const taken = [...(live?.taken() ?? [])].map((id) => [id, live!.holderOf(id)?.device ? live!.holderOf(id)! : said?.taken[id] ?? live!.holderOf(id)!]);
  return { items: { ...before?.items, ...Object.fromEntries(items) }, taken: { ...(live?.current ? null : before?.taken), ...Object.fromEntries(taken) } };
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

  /** News noted that may not have gone out, there afterwards only where telling it was cut short. */
  private untold: News | null = null;

  /** Has `post` send what changed since the last news, with the boards `moved`. Firefox aborts the script that runs as a
   * tab closes, wherever it is, and runs the listeners after it: what was noted by then is posted again as it was, which
   * is "old" to a tab that has heard it. */
  tell(groups: Noted[], steps: ReadonlyMap<string, Steps>, moved: { [board: string]: string }, post: (news: News) => void): void {
    if (this.untold) post(this.untold);
    this.untold = null;
    this.take(groups, steps, moved);
    if (this.untold) post(this.untold);
    this.untold = null;
  }

  /** Takes `groups` and `steps` as they are now; → the news since, or null. */
  note(groups: Noted[], steps: ReadonlyMap<string, Steps>): News | null {
    this.untold = null;
    this.take(groups, steps, {});
    const news = this.untold;
    this.untold = null;
    return news;
  }

  /** Notes `groups` and `steps`, the news since in `untold`: all of it or, cut short, nothing. */
  private take(groups: Noted[], steps: ReadonlyMap<string, Steps>, moved: { [board: string]: string }): void {
    const news: News = { stream: this.stream, n: this.n + 1, groups: {}, steps: {}, ...(Object.keys(moved).length && { moved }) };
    const groupsNow: typeof this.groups = new Map(), stepsNow = new Map(this.steps);
    for (const { key, about, records } of groups) {
      const had = this.groups.get(key), said = JSON.stringify(about), changed: { [id: string]: SyncRecord } = {};
      let now = had?.records ?? new Map<string, SyncRecord>();
      for (const id in records) {
        const was = now.get(id), { current } = records[id]!;
        if (was === current) continue;
        if (now === had?.records) now = new Map(now);
        now.set(id, current);
        // read from storage again, it is another object
        if (!was || !equalRecords(was, current)) changed[id] = current;
      }
      if (!had || had.about !== said || Object.keys(changed).length) news.groups[key] = { about, records: changed };
      groupsNow.set(key, { about: said, records: now });
    }
    for (const key of this.groups.keys()) if (!groupsNow.has(key)) news.groups[key] = null;
    for (const [board, { undos, redos }] of steps) {
      const had = this.steps.get(board) ?? { undos: [], redos: [] };
      if (alike(had.undos, undos) && alike(had.redos, redos)) continue;
      news.steps[board] = { undos: cut(had.undos, undos), redos: cut(had.redos, redos) };
      stepsNow.set(board, { undos: [...undos], redos: [...redos] });
    }
    for (const board of this.steps.keys()) if (!steps.has(board)) {
      news.steps[board] = null;
      stepsNow.delete(board);
    }
    const any = Object.keys(news.groups).length + Object.keys(news.steps).length > 0;
    // no loop or call among these, where alone a script is aborted
    this.groups = groupsNow;
    this.steps = stepsNow;
    if (!any) return;
    this.n = news.n;
    this.untold = news;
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
