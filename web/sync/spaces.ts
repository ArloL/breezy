// A device's groups of boards: its own, which never sync, and one per space it joined, each a store with its saver
// and engine, as BreezyKit's Spaces; see the spaces design.
import { followed, Store, withFreshIDs } from "./store.ts";
import type { StoreState } from "./store.ts";
import { Saver } from "./saver.ts";
import { SyncEngine, unreached } from "./engine.ts";
import type { Status, Transport } from "./engine.ts";
import { Live } from "./live.ts";
import type { Me, Socket } from "./live.ts";
import { encode, decode } from "./base64.ts";
import { randomBytes } from "./crypto.ts";
import type { Invite, SpaceKeys } from "./crypto.ts";
import type { PeerTransport } from "./direct.ts";
import type { SyncRecord } from "./records.ts";

/** Where the groups' states are kept, a key each. */
export interface StateStorage {
  loadAll(): Promise<{ [key: string]: unknown }>;
  save(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

/** What `StateStorage` holds: `local`, `space:<id>`, `server`, `me`, `owner`, the tab that took the boards last
 * (`web/owner.ts`), `open`, `drawer`, `place:<board>` and `tabs` (`web/place.ts`), and `space` from before spaces. */
export interface Saved {
  local?: StoreState | null;
  space?: StoreState;
  server?: unknown;
  me?: { device?: unknown; name?: unknown };
  owner?: unknown;
  [key: string]: unknown;
}

export interface SpacesOptions {
  transport?: (state: StoreState, keys: SpaceKeys) => Transport;
  readOnly?: boolean;
  socket?: (url: string) => Socket;
  now?: () => number;
  peerTransport?: (() => PeerTransport) | null;
  /** Each space's connection to its relay in the tab the boards came from, which this one's replaces. */
  relays?: Record<string, string>;
  /** For a tab that follows the one with the boards. */
  following?: boolean;
}

/** What a group's records don't say of it, for a tab that follows. */
export type About = Pick<StoreState, "server" | "space" | "secret" | "invitedName" | "unseen" | "changed"> & { status: Status; unsaved?: Unsaved };

/** Why nothing is saved: writes fail, though the next may land, or the boards couldn't be read and nothing is written, as
 * that could overwrite them. */
export type Unsaved = "failing" | "unread";

export const LOCAL_NAME = "On this device";
export const UNNAMED = "Shared Space";

export class Group {
  declare key: string;
  declare store: Store;
  declare engine: SyncEngine;
  declare saver: Saver;
  /** The space's live layer, once its server names a relay. */
  live: Live | null;
  /** In a tab that follows, what the one with the boards said of saving them. */
  unsaved: Unsaved | null = null;

  constructor(key: string) {
    this.key = key;
    this.live = null;
  }

  /** Null for On this device. */
  get space(): string | null {
    return this.store.state.space;
  }

  get about(): About {
    const { server, space, secret, invitedName, unseen, changed } = this.store.state;
    return { server, space, secret, invitedName, unseen, changed, status: this.engine.status };
  }

  get name(): string {
    return this.space ? this.store.name ?? UNNAMED : LOCAL_NAME;
  }
}

const keyOf = (state: StoreState | null | undefined) => (state?.space ? `space:${state.space}` : "local");

const spacesIn = (saved: Saved) => Object.entries(saved as { [key: string]: StoreState | null | undefined }).filter((e): e is [string, StoreState] => e[0].startsWith("space:") && !!e[1]?.space);

export class Spaces {
  storage: StateStorage;
  transport: SpacesOptions["transport"];
  socket: SpacesOptions["socket"];
  peerTransport: SpacesOptions["peerTransport"];
  now: SpacesOptions["now"];
  relays: NonNullable<SpacesOptions["relays"]>;
  readOnly: boolean;
  /** Another tab has the boards: this one shows them as it `heard`, and saves and syncs nothing; what it changes waits in
   * its stores until it has them. */
  following: boolean;
  fresh: boolean;
  lastServer: string | null;
  /** This device as others in its spaces see it. */
  me: Me;
  /** After a group's live layer appears, goes, or hears something. */
  onLive: (g: Group) => void;
  /** The relay refused holds a group's live layer asked for. */
  onRefused: (g: Group, ids: Set<string>) => void;
  /** After a change to what a group's boards show, with the boards concerned and whether it came from the server. */
  onChange: (g: Group, boards: Set<string>, remote: boolean) => void;
  onStatus: (g: Group) => void;
  /** What a group's sync engine decided and why. */
  onSyncNote: (g: Group, what: string, data?: { [k: string]: number | string | boolean }) => void;
  /** After a store changed, as what waits to be pushed may have. */
  onDirty: () => void;
  /** Before board `id` goes from where it was, as it is `to` in another space now. */
  onMoved: (id: string, to: string) => void;
  /** After a save fails, for the first of those in a row. */
  onSaveError: (error: unknown) => void;
  /** After `unsaved` may have changed. */
  onUnsaved: () => void;
  /** After what a space's engine has ready for the page's end changed. */
  onReady: () => void;
  /** Called before merging, so that edits not yet in a store get there first. */
  flushLocal: () => void;
  local: Group;
  spaces: Group[];
  /** Groups `pause` stopped, to start again on `resume`. */
  paused: Group[];

  /** The groups in `storage`, after moving a store from before spaces among them; `fresh` when it held nothing but
   * the owner's stamp, written as the tab took the boards. */
  static async open(storage: StateStorage, options: SpacesOptions = {}): Promise<Spaces> {
    const all = await Spaces.load(storage, options.following);
    const fresh = Object.keys(all).every((k) => k === "owner");
    const spaces = new Spaces(storage, all, options);
    spaces.fresh = fresh;
    return spaces;
  }

  /** What `storage` has, a store from before spaces moved among the groups', there too unless a tab that is `following`
   * asks. */
  static async load(storage: StateStorage, following = false): Promise<Saved> {
    const all: Saved = await storage.loadAll();
    if (all.space) {
      const key = keyOf(all.space);
      if (!all[key]) {
        if (!following) await storage.save(key, all.space);
        all[key] = all.space;
      }
      if (!following) await storage.remove("space");
      delete all.space;
    }
    return all;
  }

  constructor(storage: StateStorage, states: Saved = {}, { transport, readOnly = false, socket, now, peerTransport, relays = {}, following = false }: SpacesOptions = {}) {
    this.storage = storage;
    this.transport = transport;
    this.socket = socket;
    this.peerTransport = peerTransport;
    this.now = now;
    this.relays = { ...relays };
    this.readOnly = readOnly;
    this.following = following;
    this.fresh = false;
    this.paused = [];
    this.lastServer = typeof states.server === "string" ? states.server : null;
    this.me = this.meIn(states);
    this.onLive = () => {};
    this.onRefused = () => {};
    this.onChange = () => {};
    this.onStatus = () => {};
    this.onSyncNote = () => {};
    this.onDirty = () => {};
    this.onMoved = () => {};
    this.onSaveError = () => {};
    this.onUnsaved = () => {};
    this.onReady = () => {};
    this.flushLocal = () => {};
    const store = (s?: StoreState | null) => new Store(following && s ? followed(s) : s ?? undefined);
    this.local = this.make("local", store(states.local));
    this.spaces = spacesIn(states).map(([k, s]) => this.make(k, store(s)));
  }

  /** This device as `states` have it, or a new one, saved. */
  private meIn({ me }: Saved): Me {
    if (decode(me?.device)?.length === 16 && typeof me!.name === "string") return { device: me!.device as string, name: me!.name };
    const made = { device: encode(randomBytes(16)), name: "" };
    if (!me && !this.readOnly && !this.following) this.storage.save("me", made).catch(() => {});
    return made;
  }

  /** Another tab has the boards now: from here on this one follows, from what it has. */
  follow(): void {
    this.following = true;
    this.paused = [];
    for (const g of this.groups()) this.equip(g, new Store(followed(g.store.state)));
  }

  /** What the tab with the boards said of `groups`, `whole` when of all there are. */
  heard(groups: { [key: string]: { about: About; records: { [id: string]: SyncRecord } } | null }, whole = false): void {
    const gone = this.spaces.filter((g) => groups[g.key] === null || (whole && !groups[g.key]));
    this.spaces = this.spaces.filter((g) => !gone.includes(g));
    const all = Object.entries(groups).flatMap(([key, heard]) => {
      if (!heard) return [];
      let g = key === "local" ? this.local : this.spaces.find((g) => g.key === key);
      if (!g) this.spaces.push(g = this.make(key, new Store()));
      const { status, unsaved = null, ...about } = heard.about;
      Object.assign(g.store.state, about);
      g.engine.status = status;
      g.unsaved = unsaved;
      return [[g, heard.records]] as const;
    });
    // a board that went from one to another is where it went first
    for (const [g, records] of all) g.store.heard(records, whole);
    for (const [g] of all) this.onStatus(g);
  }

  /** This tab has the boards now, as `saved`, and what it changed while it followed. The groups stay the same, as whoever
   * is asked something of one, or shows one, has it in hand. */
  own(saved: Saved, relays: NonNullable<SpacesOptions["relays"]> = {}): void {
    this.following = this.readOnly = false;
    this.relays = { ...relays };
    this.lastServer = typeof saved.server === "string" ? saved.server : null;
    this.me = this.meIn(saved);
    const were = new Map(this.groups().map((g) => [g.key, g])), changed: [Store, Store][] = [];
    const next = ([["local", saved.local], ...spacesIn(saved)] as const).map(([key, state]) => {
      const g = were.get(key!), store = new Store(state ?? undefined);
      if (!g) return this.make(key!, store);
      changed.push([store, g.store]);
      this.equip(g, store);
      return g;
    });
    this.spaces = next.slice(1);
    for (const [store, mine] of changed) store.adopt(mine);
  }

  make(key: string, store: Store): Group {
    const g = new Group(key);
    this.equip(g, store);
    return g;
  }

  /** Gives `g` `store`, with a saver and an engine of its own; those it had do nothing more, whatever they still wait
   * for. */
  private equip(g: Group, store: Store): void {
    const { store: old, engine: before, saver: last, live } = g, none = () => {};
    if (old) {
      old.onDirty = old.onChange = none;
      last.enabled = false;
      before.stopped = true;
      before.abort?.abort();
      clearTimeout(before.timer);
      before.onStatus = before.note = before.onRelay = before.onPushing = before.onPushed = before.onPulled = before.onReady = before.flushLocal = none;
      live?.close();
      g.live = null;
    }
    const engine = new SyncEngine(store, { ...(this.transport ? { transport: this.transport } : {}), ...(this.now ? { now: this.now } : {}) });
    const saver = new Saver(() => this.storage.save(g.key, store.state));
    saver.enabled = !this.readOnly && !this.following;
    if (before) engine.status = before.status;
    engine.stopped = this.following;
    Object.assign(g, { store, engine, saver, unsaved: null });
    saver.onError = (error) => this.onSaveError(error);
    saver.onStuck = () => this.onUnsaved();
    store.maker = () => this.me.name;
    store.onDirty = () => {
      saver.schedule();
      this.onDirty();
    };
    store.onChange = (boards, remote) => {
      if (!remote) engine.changed();
      this.onChange(g, boards, remote);
    };
    let failing = false;
    engine.onStatus = ({ state }) => {
      // the server answers again, so the network is back: the relay is tried now, not at its back-off's end (#523)
      if (failing && state === "synced") g.live?.check();
      failing = unreached(state);
      this.onStatus(g);
    };
    engine.note = (what, data) => this.onSyncNote(g, what, data);
    engine.flushLocal = () => this.flushLocal();
    engine.onRelay = (relay) => this.setRelay(g, relay);
    engine.onPushing = () => g.live?.pushing();
    engine.persist = () => saver.flush();
    engine.onReady = () => this.onReady();
    engine.onPushed = (pushed) => g.live?.sendPushed(pushed);
    engine.onPulled = (cursor) => g.live?.noteCursor(cursor, store.state.epoch);
    // the live layer connects at once rather than after the first sync names the relay
    if (store.state.relay) engine.noteRelay(store.state.relay);
  }

  /** Replaces the group's live layer with one on `relay`, or none; the keys take a moment. */
  async setRelay(g: Group, relay: string | null): Promise<void> {
    if (relay === (g.live?.relay ?? null)) return;
    g.live?.close();
    g.live = null;
    if (relay && g.space) {
      const keys = await g.engine.keysOf(g.store.state);
      if (g.engine.relay !== relay || g.live || !this.spaces.includes(g)) return;
      const live = new Live({ relay, space: g.space, keys, me: this.me, ...(this.socket ? { socket: this.socket } : {}), ...(this.peerTransport !== undefined ? { peerTransport: this.peerTransport } : {}) });
      live.lastId = this.relays[g.space] ?? null;
      delete this.relays[g.space];
      live.onPushed = async (version, extra) => {
        // a repeat of what this device has already
        if (!extra && version <= g.store.state.cursor) return;
        if (!(extra && (await g.engine.receivePushed(extra)))) g.engine.sync();
      };
      live.onLeft = () => g.engine.sync();
      live.onWelcome = () => g.engine.retryNow(false);
      live.note = (what, data) => this.onSyncNote(g, what, data);
      live.onChange = () => this.onLive(g);
      live.onRefused = (ids) => this.onRefused(g, ids);
      // a refused token is the server's to report: its 401 shows "Not in this space any more"
      live.onUnauthorized = () => g.engine.sync();
      g.live = live;
    }
    this.onLive(g);
  }

  /** This device's name, kept and shown to the others in every space. */
  async setName(name: string): Promise<void> {
    this.me = { ...this.me, name };
    for (const g of this.spaces) g.live?.setMe(this.me);
    if (!this.readOnly) await this.storage.save("me", this.me).catch(() => {});
  }

  /** The tab with the boards had this device named `name`. */
  heardName(name: string): void {
    if (this.following) this.me = { ...this.me, name };
  }

  /** On this device first, then the spaces by name, with names alike but for case tied, then by space id. */
  groups(): Group[] {
    const cmp = (a: Group, b: Group) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "accent" }) || (a.space! < b.space! ? -1 : a.space! > b.space! ? 1 : 0);
    return [this.local, ...[...this.spaces].sort(cmp)];
  }

  groupOf(board: string): Group | null {
    return this.groups().find((g) => g.store.title(board) !== null) ?? null;
  }

  groupFor(space: string): Group | null {
    return this.spaces.find((g) => g.space === space) ?? null;
  }

  /** Whether a save failed and none landed since, be it a single one. */
  get saveFailed(): boolean {
    return this.groups().some((g) => g.saver.failed);
  }

  /** Why what is written isn't kept on this device; null while it is, or a single write failed. */
  get unsaved(): Unsaved | null {
    if (this.following) return this.groups().find((g) => g.unsaved)?.unsaved ?? null;
    return this.readOnly ? "unread" : this.groups().some((g) => g.saver.stuck) ? "failing" : null;
  }

  /** Tries failed saves again, as the next change may be long in coming. */
  saveAgain(): void {
    for (const g of this.groups()) g.saver.again();
  }

  /** A new empty space on `server` named `name`; the server is remembered for the next one. */
  newSpace(server: string, name: string): Group {
    const store = new Store();
    store.startSyncing(server);
    store.rename(name);
    this.lastServer = server;
    if (!this.readOnly) this.storage.save("server", server).catch(() => {});
    return this.adopt(store);
  }

  /** `invite`'s space: the group already joined, or a new one. */
  join(invite: Invite): Group {
    const known = this.groupFor(invite.space);
    if (known) return known;
    const store = new Store();
    store.join(invite);
    return this.adopt(store);
  }

  adopt(store: Store): Group {
    const g = this.make(keyOf(store.state), store);
    this.spaces.push(g);
    g.saver.schedule();
    return g;
  }

  /** Forgets `group`'s space on this device: its key goes and its store stops saving. The server keeps it. */
  async leave(group: Group): Promise<void> {
    if (group === this.local) return;
    this.spaces = this.spaces.filter((g) => g !== group);
    group.store.onDirty = group.store.onChange = group.engine.onStatus = () => {};
    group.live?.close();
    group.live = null;
    group.saver.enabled = false;
    await group.saver.writing;
    if (!this.readOnly) await this.storage.remove(group.key);
  }

  /**
   * Board `id` copied into `target` with new ids, then deleted where it was once the copy is saved. Null when the copy
   * can't be saved, as when read-only: the board stays where it was, and the copy too.
   */
  async move(id: string, target: Group): Promise<string | null> {
    const source = this.groupOf(id);
    const title = source?.store.title(id);
    if (this.readOnly || !source || source === target || title == null) return null;
    const created = target.store.createBoard(title, withFreshIDs(source.store.board(id)));
    await target.saver.flush();
    if (target.saver.failed) return null;
    this.onMoved(id, created);
    source.store.deleteBoard(id);
    return created;
  }

  /** A cycle for every space, each on its own. When `polling`, a space whose live layer is connected waits 30 s between
   * cycles, as its relay announces what others push, unless its last cycle failed: nothing else retries its own. */
  syncAll({ polling = false } = {}): void {
    for (const g of this.spaces) {
      if (polling && g.live?.connected && !g.engine.failures && g.engine.clock() - g.engine.lastCycle < 30_000) continue;
      g.engine.sync();
    }
  }

  /** The network may have changed, as when the app shows again, or did (`changed`), as when it comes back: every space
   * syncs now and checks its relay. */
  retryAll(changed = false): void {
    for (const g of this.spaces) {
      g.engine.retryNow();
      g.live?.check(changed);
    }
  }

  flushAll(): Promise<void[]> {
    return Promise.all(this.groups().map((g) => g.saver.flush()));
  }

  /** The `relays` for the tab that goes on with the boards. */
  connections(): Record<string, string> {
    return Object.fromEntries(this.spaces.flatMap((g) => {
      const id = g.live?.id ?? g.live?.lastId;
      return id ? [[g.space!, id]] : [];
    }));
  }

  /** Saves what is pending, then nothing more, and stops syncing, as when another tab takes the boards over. */
  stop(): Promise<void[]> {
    return Promise.all(this.groups().map((g) => {
      g.engine.abort?.abort();
      // a cycle that the last edit's end has just begun may push these yet: the tab that goes on is to know them for its own
      if (g.space) g.store.sending(new Map(g.store.pending().map(({ id, record }) => [id, record])));
      const written = g.saver.flush();
      this.pauseGroup(g);
      return written;
    }));
  }

  /** Saves nothing and syncs nothing, keeping what changes meanwhile for `resume`, as while the tab doesn't hold the
   * boards' lock. A cycle under way finishes. */
  pause(): void {
    for (const g of this.groups()) {
      if (!g.engine.stopped) this.paused.push(g);
      this.pauseGroup(g);
    }
  }

  pauseGroup(g: Group): void {
    g.engine.stopped = true;
    clearTimeout(g.engine.timer);
    g.live?.close();
    g.live = null;
    g.saver.enabled = false;
  }

  /** Saves what changed while paused, and syncs and joins the relay again. */
  resume(): void {
    for (const g of this.groups()) {
      g.saver.enabled = !this.readOnly;
      g.saver.flush();
    }
    for (const g of this.paused) {
      if (!this.groups().includes(g)) continue;
      g.engine.stopped = false;
      void this.setRelay(g, g.engine.relay);
      g.engine.retryNow();
    }
    this.paused = [];
  }
}
