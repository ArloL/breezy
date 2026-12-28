// The boards of one space as this device has them, as BreezyKit's Store. Records are never changed in place: a
// change makes a new object, so a record sent to the server can serve as the base afterwards.
import type { Board } from "../types.ts";
import { card, copySpot, newID } from "../rules.ts";
import { boardFrom, boardRecord, changes, deletedRecord, spaceRecord } from "./records.ts";
import type { Edits, SyncRecord } from "./records.ts";
import type { Orders } from "./order-key.ts";
import { copyOf, ended, equalRecords, mergeRecord, named, sameText, textChanged, TEXTS } from "./merge.ts";
import type { Side } from "./merge.ts";
import { encode } from "./base64.ts";
import { randomBytes } from "./crypto.ts";
import type { Invite } from "./crypto.ts";

/** A record as this device has it: as the server last had it (`base`, at `version`), and with local edits (`current`). */
export interface RecordState {
  base: SyncRecord | null;
  version: number;
  current: SyncRecord;
  /** The version from before a resync. */
  prior?: number;
  /** What pushes sent since the server's last answer for it, which may have been lost: a refusal or pull that brings one
   * back means the server took it. */
  sent?: SyncRecord[];
}

/** A record sealed for the server: base64 id and blob. */
export interface Held {
  version: number;
  blob: string;
}

/** A record from the server, opened. */
export interface Item {
  id: string;
  version: number;
  record: SyncRecord;
  stale?: boolean;
}

/** A side of a card as it was looked at. */
export interface Look {
  id: string;
  side: Side;
  text: string;
}

export interface StoreState {
  server: string | null;
  space: string | null;
  secret: string | null;
  relay: string | null;
  cursor: number;
  records: { [id: string]: RecordState };
  held: { [id: string]: Held };
  unreadable: number;
  epoch: string | null;
  resync: boolean;
  invitedName: string | null;
  /** The cards and boards the other person added since, not yet seen on this device. */
  unseen: { [id: string]: true };
  /** The cards here before of which the other person changed a side since: what this device had there. */
  changed: { [id: string]: { [side in Side]?: string } };
  /** Until the first pull of a space just joined is through: what it brings was there before. */
  first: boolean;
}

export const emptyState = (): StoreState => ({
  server: null, space: null, secret: null, relay: null, cursor: 0, records: {}, held: {}, unreadable: 0, epoch: null, resync: false, invitedName: null, unseen: {}, changed: {}, first: false,
});

/** `s` as a tab has it that follows the one with the boards: no more than what shows, that tab for its server. */
export const followed = ({ server, space, secret, invitedName, records, unseen, changed }: StoreState): StoreState => ({
  ...emptyState(), server, space, secret, invitedName, unseen: { ...unseen }, changed: { ...changed },
  records: Object.fromEntries(Object.entries(records).map(([id, { current }]) => [id, { base: current, version: 1, current }])),
});

export const withFreshIDs = (board: Board): Board => ({
  cards: board.cards.map((c) => ({ ...c, id: newID() })),
  lanes: board.lanes.map((l) => ({ ...l, id: newID() })),
});

const empty = (): Board => ({ cards: [], lanes: [] });
/** How many versions of a record sent and not yet answered are kept: the server may have taken any one of them, its
 * answer lost, and refuses the next with it. At a try every 10 s, a card edited before each, about a quarter of an hour. */
const SENT_KEPT = 100;
/** The title of a board made for what a deleted one left behind. */
export const KEPT = "Kept from a deleted board";

/** `name` as two devices' names are compared. */
const plain = (name: string) => name.trim().toLowerCase().normalize();

/** `record`, what becomes of `was`, by whoever that and its sides were by. */
const byAs = (was: SyncRecord, record: SyncRecord): SyncRecord => ({ ...record, ...Object.fromEntries(["by", "textBy", "notesBy"].filter((k) => k in was).map((k) => [k, was[k]])) });

export class Store {
  state: StoreState;
  /** After a change to what boards show, with the boards concerned and whether it came from the server. */
  onChange: (boards: Set<string>, remote: boolean) => void;
  /** After any change, for saving. */
  onDirty: () => void;
  /** Whether card `id` is being typed in and held here: a `merge` puts what others typed into it unawares beside it. */
  keeps: (id: string) => boolean = () => false;
  /** This device's name, for `by`; "" for none. */
  maker: () => string = () => "";
  /** The records whose version the server took from this device, until it tells of another: of a card made while cut
   * off, the pull that follows its push may tell that its board was deleted before. */
  private own = new Set<string>();
  /** The cursor at which a pull last reached the server's end. A push is taken whole, so by then a deleted board's
   * marker at or below it has come with the marker of every card its deleter knew of. */
  private whole = 0;
  /** What the server last had of a card kept here though deleted there, by id: what was typed into it differs from that. */
  private held = new Map<string, SyncRecord>();
  /** What was deleted since this app started, as it was here before: where two delete a card at once, the names in the
   * marker are those of the other's texts, not of what an undo here brings back. */
  private buried = new Map<string, SyncRecord>();
  /** Those in `sent` that were sealed ahead and have not gone yet. */
  private ahead = new WeakSet<SyncRecord>();

  constructor(state = emptyState()) {
    this.state = state;
    // from before they were kept
    state.unseen ??= {};
    state.changed ??= {};
    this.onChange = () => {};
    this.onDirty = () => {};
  }

  get syncing(): boolean {
    const s = this.state;
    return !!(s.server && s.space && s.secret);
  }

  get invite(): Invite | null {
    const { server, space, secret } = this.state;
    const name = this.name;
    return this.syncing ? ({ server, space, secret, ...(name ? { name } : {}) } as Invite) : null;
  }

  /** The space's name: its name record's, else the invite's; null without either or when not syncing. */
  get name(): string | null {
    const s = this.state;
    if (!s.space) return null;
    const r = s.records[s.space]?.current;
    if (r?.kind === "space" && typeof r.name === "string") return r.name;
    return s.invitedName ?? null;
  }

  rename(name: string): void {
    if (this.state.space) this.apply({ [this.state.space]: { fields: spaceRecord(name) } });
  }

  current(): { [id: string]: SyncRecord } {
    return Object.fromEntries(Object.entries(this.state.records).map(([id, s]) => [id, s.current]));
  }

  boards(): { id: string; title: string }[] {
    return Object.entries(this.state.records)
      .filter(([, s]) => s.current.kind === "board" && s.current.deleted !== true)
      .map(([id, s]) => ({ id, title: typeof s.current.title === "string" ? s.current.title : "" }))
      .sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  title(id: string): string | null {
    const r = this.state.records[id]?.current;
    if (!r || r.kind !== "board" || r.deleted === true) return null;
    return typeof r.title === "string" ? r.title : "";
  }

  board(id: string): Board {
    return boardFrom(this.current(), id);
  }

  createBoard(title: string, contents = empty()): string {
    const id = newID();
    this.apply({ ...changes(empty(), contents, id, {}), [id]: { fields: boardRecord(title) } });
    return id;
  }

  renameBoard(id: string, title: string): void {
    this.apply({ [id]: { fields: { title } } });
  }

  deleteBoard(id: string): void {
    const out: Edits = { [id]: { deleted: "board" } };
    for (const [rid, s] of Object.entries(this.state.records)) {
      if (s.current.board === id && s.current.deleted !== true) out[rid] = { deleted: s.current.kind! };
    }
    this.apply(out);
  }

  /** This device's name for what it writes in a space; undefined without one. */
  private get mine(): string | undefined {
    return (this.state.space && this.maker().trim()) || undefined;
  }

  /** `record`, new here: a space's card or board is by this device, whoever made or wrote what it is a copy of. */
  private made({ by: _, textBy: _t, notesBy: _n, ...record }: SyncRecord): SyncRecord {
    const by = record.kind === "card" || record.kind === "board" ? this.mine : undefined;
    return by ? { ...record, by } : record;
  }

  /** Local edits. A deleted record comes back only whole, as an undo writes it; partial fields for an unknown record, and new
   * records on a deleted board, are dropped. */
  apply(edits: Edits): void {
    const boards = new Set<string>();
    for (const [id, change] of Object.entries(edits)) {
      const s = this.state.records[id];
      if (change.deleted) {
        if (!s || s.current.deleted === true) continue;
        boards.add(s.current.board ?? id);
        this.buried.set(id, s.current);
        this.state.records[id] = { ...s, current: byAs(s.current, deletedRecord(change.deleted)) };
        delete this.state.unseen[id];
        delete this.state.changed[id];
      } else if (s) {
        if (s.current.deleted === true) {
          // a whole record, as undoing a delete writes, brings it back; a field edit, as to a card deleted elsewhere, does not
          if (!change.fields!.kind || this.state.records[change.fields!.board!]?.current.deleted === true) continue;
          this.state.records[id] = { ...s, current: named(byAs(s.current, change.fields!), s.base, this.buried.get(id) ?? s.current, this.mine) };
          boards.add(change.fields!.board ?? id);
          continue;
        }
        const current = named({ ...s.current, ...change.fields! }, s.base, s.current, this.mine);
        this.state.records[id] = { ...s, current };
        this.track(id);
        boards.add(current.board ?? id);
      } else {
        if (!change.fields!.kind || this.state.records[change.fields!.board!]?.current.deleted === true) continue;
        this.state.records[id] = { base: null, version: 0, current: this.made(change.fields!) };
        boards.add(change.fields!.board ?? id);
      }
    }
    if (!boards.size) return;
    this.onDirty();
    this.onChange(boards, false);
  }

  /** Puts card `id` back as the server has it, as someone else has it now; what was typed into it here goes to a copy
   * beside it, as a merge's. */
  setAside(id: string): void {
    const s = this.state.records[id];
    if (!s?.base || !textChanged(s.current, s.base)) return;
    const copy = copyOf(s.current);
    this.state.records[id] = { ...s, current: s.base, sent: [] };
    if (copy) this.addCopy(id, copy);
    this.onDirty();
    this.onChange(new Set([s.current.board!]), false);
  }

  /** Adds `copy`, of what was typed into card `id`, by where the cards are now. */
  private addCopy(id: string, of: SyncRecord): void {
    const at = newID(), copy = this.made(of);
    this.state.records[at] = { base: null, version: 0, current: copy };
    const b = this.board(copy.board!), c = card(b, at);
    if (!c) return;
    const { x, y } = copySpot(b, id, c);
    copy.pos = [x, y];
  }

  /** The cards typed into here that board `board`, deleted on another device, left behind, as a merge keeps what was
   * typed and nothing shows it: they go to a new board; → its id, or null when there are none. So do cards with text
   * that the server took from this device and the board's deleter did not know of, which no device shows either: taken
   * after the board's end, or still there once a pull has reached the server's end past it. */
  rescue(board: string): string | null {
    const gone = this.state.records[board];
    if (gone?.current.deleted !== true) return null;
    const typed = (id: string, s: RecordState) => textChanged(s.current, this.held.get(id) ?? s.base ?? {}) || (this.own.has(id) && (s.version > gone.version || gone.version <= this.whole) && !!copyOf(s.current));
    const left = Object.entries(this.state.records).filter(([id, s]) => s.current.kind === "card" && s.current.deleted !== true && s.current.board === board && typed(id, s));
    if (!left.length) return null;
    const id = newID();
    this.state.records[id] = { base: null, version: 0, current: this.made(boardRecord(KEPT)) };
    for (const [card, s] of left) {
      this.state.records[card] = { ...s, current: { ...s.current, board: id } };
      this.held.delete(card);
    }
    this.onDirty();
    this.onChange(new Set([id]), false);
    return id;
  }

  /** A pull reached the server's end: the deleted boards that may now be seen to have left a card of this device's
   * behind are told of again, for `rescue`. */
  caughtUp(): void {
    this.whole = this.state.cursor;
    if (this.state.first) {
      this.state.first = false;
      this.onDirty();
    }
    const boards = new Set<string>();
    for (const id of this.own) {
      const r = this.state.records[id]?.current;
      if (r?.kind === "card" && r.deleted !== true && r.board && this.state.records[r.board]?.current.deleted === true && copyOf(r)) boards.add(r.board);
    }
    if (boards.size) this.onChange(boards, true);
  }

  orders(board: string): Orders {
    const out: Orders = {};
    for (const [id, s] of Object.entries(this.state.records)) {
      const r = s.current;
      if (r.kind === "card" && r.deleted !== true && r.board === board && typeof r.order === "string") out[id] = r.order;
    }
    return out;
  }

  pending(): { id: string; base: number; record: SyncRecord }[] {
    return Object.entries(this.state.records)
      .filter(([, s]) => s.current !== s.base && !equalRecords(s.current, s.base))
      .map(([id, s]) => ({ id, base: s.version, record: s.current }))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  /** `records` are about to be pushed. */
  sending(records: Map<string, SyncRecord>): void {
    for (const [id, record] of records) {
      const s = this.state.records[id];
      const same = s?.sent?.find((r) => equalRecords(r, record));
      if (same) this.ahead.delete(same);
      // its note may be gone, by an answer or a merge since it was sealed: noted anew, it is one that went
      this.ahead.delete(record);
      if (!s || same) continue;
      this.state.records[id] = { ...s, sent: [...(s.sent ?? []), record].slice(-SENT_KEPT) };
    }
    this.onDirty();
  }

  /** `records`, all that is sealed ahead now, may go as the page does, with no time to note it then. Those sealed before
   * are forgotten, but for `ready`, which goes until these are sealed: what never went and another writes is theirs. */
  sealing(records: Map<string, SyncRecord>, ready?: Map<string, SyncRecord>): void {
    let noted = false;
    for (const [id, s] of Object.entries(this.state.records)) {
      const record = records.get(id), is = ready?.get(id), old = s.sent ?? [];
      const sent = old.filter((r) => !this.ahead.has(r) || (is && equalRecords(r, is)));
      if (record && !sent.some((r) => equalRecords(r, record))) {
        this.ahead.add(record);
        sent.push(record);
        noted = true;
      } else if (sent.length === old.length) continue;
      this.state.records[id] = { ...s, sent: sent.slice(-SENT_KEPT) };
      // of a card written on, its next save tells: one more after each would double them
      noted ||= !record;
    }
    if (noted) this.onDirty();
  }

  /** The server took `record` as `version`; edits made since it was sent stay pending. */
  accepted(id: string, version: number, record: SyncRecord): void {
    const s = this.state.records[id];
    if (!s) return;
    const { sent, ...rest } = s;
    // put back meanwhile to what the server had, a text is this device's again, now that the server has another
    const current = s.current.deleted === true || record.deleted === true ? s.current : named(s.current, record, null, this.mine);
    this.state.records[id] = { ...rest, base: record, version, current };
    this.own.add(id);
    this.onDirty();
  }

  /** Whether the server's `record` is one this device sent and has not seen taken, as after a lost answer. */
  wasSent(id: string, record: SyncRecord): boolean {
    return !!this.state.records[id]?.sent?.some((r) => equalRecords(r, record));
  }

  /**
   * Records from the server, merged three ways into those with local changes. While resyncing, a stale record this device
   * has seen at least as new becomes its base, so that what the device has since is pushed. A record's `prior` keeps its
   * version from before the resync, to tell a backup newer than this device from an older one. What is `told` by the tab
   * with the boards leaves `unseen` and `changed` to that tab.
   */
  merge(items: Item[], told = false): void {
    if (!items.length) return;
    const boards = new Set<string>(), copies: [string, SyncRecord][] = [];
    const known = new Set(items.map((i) => i.id).filter((id) => this.state.records[id]));
    for (const { id, version, record, stale } of items) {
      const old = this.state.records[id];
      if (old && this.state.resync && stale && version <= (old.prior ?? 0)) {
        this.state.records[id] = { base: record, version, current: old.current };
        continue;
      }
      if (old && version <= old.version) continue;
      if (this.wasSent(id, record)) {
        this.accepted(id, version, record);
        continue;
      }
      let current = record;
      const kept = old && this.keeps(id) && (record.deleted === true || textChanged(record, old.base ?? {}));
      if (old && (kept || !equalRecords(old.current, old.base))) {
        const m = kept ? { record: record.deleted === true ? old.current : named(old.current, record, null, this.mine), copy: copyOf(record) } : mergeRecord(old.base, old.current, record);
        if (kept && record.deleted === true) this.held.set(id, this.held.get(id) ?? old.base ?? {});
        current = m.record;
        // who deleted it before this device's words reached them has kept those in a card that comes with the delete
        const theirs = record.deleted === true && m.copy && items.some((i) => !known.has(i.id) && i.record.kind === "card" && i.record.deleted !== true && i.record.board === m.copy!.board && !textChanged(i.record, m.copy!));
        if (m.copy && !theirs) copies.push([id, m.copy]);
      }
      // no more than a space of theirs: it would end the edit here
      if (old && !kept && this.keeps(id)) current = { ...current, text: old.current.text, notes: old.current.notes };
      for (const b of [old?.current.board, current.board, record.board]) if (b) boards.add(b);
      if (record.kind === "board" || record.kind === "space") boards.add(id);
      this.state.records[id] = { base: record, version, current };
      this.own.delete(id);
      if (current.deleted === true && old && old.current.deleted !== true) this.buried.set(id, old.current);
      if (current.deleted === true) delete this.state.unseen[id];
      else if (!old && !told && !this.state.first && this.byOther(current)) this.state.unseen[id] = true;
      this.track(id, told || this.state.first ? undefined : old?.current);
    }
    for (const [id, copy] of copies) this.addCopy(id, copy);
    this.onDirty();
    if (boards.size) this.onChange(boards, true);
  }

  /** Whether `r` is a card or board someone else made: one without a maker's name is from before it was kept. */
  private byOther(r: SyncRecord): boolean {
    return (r.kind === "card" || r.kind === "board") && this.other(r.by);
  }

  /** Whether `name` is someone else's. */
  private other(name: unknown): boolean {
    const by = typeof name === "string" ? plain(name) : "";
    return by !== "" && by !== plain(this.maker());
  }

  /** Card `id` is another than before: of a side the other changed, `changed` keeps what it `was` here, unless it has that
   * from an earlier change; and lets go what is as it was, or this person's own by now. */
  private track(id: string, was?: SyncRecord): void {
    const { changed, unseen, records } = this.state, r = records[id]!.current, had = { ...changed[id] };
    if (was && r.kind === "card" && was.deleted !== true && !unseen[id]) for (const k of TEXTS) had[k] ??= String(ended(was[k]));
    const left = r.deleted === true ? [] : TEXTS.filter((k) => this.rewritten(r, k, had[k]));
    if (left.length) changed[id] = Object.fromEntries(left.map((k) => [k, had[k]]));
    else delete changed[id];
  }

  /** Whether the other wrote side `k` of `r`, where this device `had` another text. */
  private rewritten(r: SyncRecord, k: Side, had: string | undefined): boolean {
    return had !== undefined && !sameText(had, r[k]) && this.other(r[`${k}By`]);
  }

  /** Whether board or card `id` shows as new: on a board that is new itself, no card does. */
  isNew(id: string): boolean {
    const { unseen, records } = this.state, r = records[id]?.current;
    if (!unseen[id] || !r) return false;
    return r.kind === "board" ? this.title(id) !== null : !unseen[r.board!] && this.title(r.board!) !== null;
  }

  /** The cards on `board` that show as new. */
  newCards(board: string): string[] {
    return Object.keys(this.state.unseen).filter((id) => this.state.records[id]?.current.board === board && this.isNew(id));
  }

  /** The sides of card `id` that show as changed: none of a new card, or on a new board. */
  changedSides(id: string): Side[] {
    const { changed, unseen, records } = this.state, had = changed[id], r = records[id]?.current;
    if (!had || !r || unseen[id] || unseen[r.board!] || this.title(r.board!) === null) return [];
    return TEXTS.filter((k) => this.rewritten(r, k, had[k]));
  }

  /** These sides were seen here, or in a tab that follows: one that has another text by now was not. */
  looked(looks: Iterable<Look>): void {
    const { changed, records } = this.state;
    let any = false;
    for (const { id, side, text } of looks) {
      const { [side]: had, ...rest } = changed[id] ?? {};
      if (had === undefined || !sameText(text, records[id]?.current[side])) continue;
      any = true;
      if (Object.keys(rest).length) changed[id] = rest;
      else delete changed[id];
    }
    if (any) this.onDirty();
  }

  /** These were seen here; a new board, as it is opened, with all cards on it by now. */
  seen(ids: Iterable<string>): void {
    const { unseen, changed, records } = this.state;
    let any = false;
    for (const id of ids) {
      if (!unseen[id]) continue;
      any = true;
      delete unseen[id];
      if (records[id]?.current.kind === "board") for (const marks of [unseen, changed]) for (const c of Object.keys(marks)) if (records[c]?.current.board === id) delete marks[c];
    }
    if (any) this.onDirty();
  }

  /** Records as the tab with the boards has them, in one that follows it; `all` there are, when the rest go. */
  heard(records: { [id: string]: SyncRecord }, all = false): void {
    const mine = this.state.records, gone = new Set<string>();
    if (all) for (const [id, { base, current }] of Object.entries(mine)) if (!records[id] && equalRecords(base, current)) {
      gone.add(current.board ?? id);
      delete mine[id];
    }
    this.merge(Object.entries(records).filter(([id, r]) => !equalRecords(mine[id]?.base, r)).map(([id, record]) => ({ id, version: (mine[id]?.version ?? 0) + 1, record })), true);
    if (gone.size) this.onChange(gone, true);
  }

  /** What was changed in `mine`, these boards in a tab that only followed, changed here, merged as a pull is where these
   * have changed since. */
  adopt(mine: Store): void {
    const boards = new Set<string>(), copies: [string, SyncRecord][] = [];
    for (const { id, record } of mine.pending()) {
      const { base } = mine.state.records[id]!, s = this.state.records[id];
      const m = !s || equalRecords(base, s.current) ? { record, copy: null } : mergeRecord(base, record, s.current);
      this.state.records[id] = { ...(s ?? { base: null, version: 0 }), current: m.record };
      if (m.record.deleted === true) delete this.state.unseen[id];
      this.track(id);
      if (m.copy) copies.push([id, m.copy]);
      boards.add(record.board ?? id);
    }
    for (const [id, copy] of copies) this.addCopy(id, copy);
    if (!boards.size) return;
    this.onDirty();
    this.onChange(boards, false);
  }

  advance(cursor: number): void {
    this.state.cursor = Math.max(this.state.cursor, cursor);
    this.onDirty();
  }

  /**
   * Takes the server's epoch when none is stored; when it differs from the stored one, as after a restore from a backup or
   * the loss of the space, starts pulling everything again, as `merge` and `resynced` describe, and returns true.
   */
  /** The relay the server last named, so that the live layer can connect before the first sync. */
  noteRelay(relay: string | null): void {
    if ((this.state.relay ?? null) === relay) return;
    this.state.relay = relay;
    this.onDirty();
  }

  noteEpoch(epoch: string | null = null): boolean {
    const s = this.state;
    if (epoch === (s.epoch ?? null)) return false;
    const resync = s.epoch != null;
    s.epoch = epoch;
    if (resync) {
      Object.assign(s, { cursor: 0, resync: true, unreadable: 0 });
      for (const [id, r] of Object.entries(s.records)) s.records[id] = { ...r, prior: r.prior ?? r.version, version: 0 };
    }
    this.onDirty();
    return resync;
  }

  /** The resync's pull is done; records the server lacks wait to be pushed as new. */
  resynced(): void {
    const s = this.state;
    if (!s.resync) return;
    s.resync = false;
    for (const [id, { prior, ...r }] of Object.entries(s.records)) s.records[id] = r.version === 0 ? { ...r, base: null } : r;
    this.onDirty();
  }

  hold(id: string, version: number, blob: string): void {
    this.state.held[id] = { version, blob };
    this.onDirty();
  }

  release(id: string): void {
    delete this.state.held[id];
    this.onDirty();
  }

  noteUnreadable(): void {
    this.state.unreadable++;
    this.onDirty();
  }

  /** This device's boards give way to the space `invite` names. */
  join({ server, space, secret, name }: Invite): void {
    const boards = new Set(this.boards().map((b) => b.id));
    this.state = { ...emptyState(), server, space, secret, invitedName: name ?? null, first: true };
    this.onDirty();
    this.onChange(boards, true);
  }

  /** A new space on `server` for the boards here; every record waits to be pushed. */
  startSyncing(server: string): Invite | null {
    const s = this.state;
    Object.assign(s, { server, space: encode(randomBytes(16)), secret: encode(randomBytes(32)), cursor: 0, epoch: null, resync: false, held: {}, unreadable: 0 });
    for (const [id, r] of Object.entries(s.records)) s.records[id] = { ...r, base: null, version: 0 };
    this.onDirty();
    return this.invite;
  }
}
