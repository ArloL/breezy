import { KEPT, withFreshIDs } from "./sync/store.ts";
import { Spaces } from "./sync/spaces.ts";
import { isOpen, storage } from "./sync/idb.ts";
import { orSilent } from "./silence.ts";
import { Binding } from "./binding.ts";
import { sampleBoard } from "./sample.ts";
import { ask, putAway } from "./sheet.ts";
import { chip } from "./presence.ts";
import { floated, liveFields } from "./sync/overlay.ts";
import { kept, statusLines, unreached } from "./sync/engine.ts";
import { tell } from "./sheet.ts";
import { encode } from "./sync/base64.ts";
import { Reporter } from "./diag.ts";
import { thrown } from "./flight.ts";
import { GestureHolds } from "./sync/gesture-holds.ts";
import { Collab } from "./sync/collab.ts";
import { inviteLink, parseInvite, validServer } from "./sync/crypto.ts";
import { adds } from "./keys.ts";
import { tipped } from "./tips.ts";
import * as R from "./rules.ts";
import { Histories } from "./model.ts";
import { inHand, Ledger, LIVE_MS, Said } from "./follow.ts";
import type { InHand, News, Told } from "./follow.ts";
import type { Way } from "./history.ts";
import { BESIDE, drawerWidth, setDrawer, slideWith } from "./drawer.ts";
import { byKeys, placeInList } from "./focus.ts";
import { inSight, Left, placeOf, reopenAt } from "./place.ts";
import { Unseen } from "./unseen.ts";
import type { App } from "./app.ts";
import type { Person } from "./presence.ts";
import type { Size } from "./place.ts";
import type { Board, Cam, Point, Rect } from "./types.ts";

type Group = ReturnType<Spaces["groups"]>[number];
type Session = ReturnType<Collab["open"]>;

/** What one tab gives another along with the boards: `Spaces`' `relays`, and which was its last news. */
export interface Goods {
  relays: Record<string, string>;
  stream: string;
  n: number;
}

/** How a tab that shares the boards with others on a computer reaches them, and `ask`s for the boards, `soft` of
 * one out of sight alone. */
export interface Tabs {
  post: (told: Told) => void;
  ask: (soft?: boolean) => void;
}

const MORE = '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>';

/** Alike but for the part of a pixel a browser rounds a scroll position by. */
const same = (a: Cam, b: Cam) => a.zoom === b.zoom && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;

/** The invite link the page was opened with or sent to, taken out of its address. */
function linked(): string | null {
  const link = location.hash.includes("#join=") ? location.href : null;
  if (link) history.replaceState(null, "", location.pathname + location.search);
  return link;
}

/** `answer`, storage's; while it stays out, a sheet says so, which `unsay` puts away. */
export const answered = <T>(app: App, answer: Promise<T>, unsay = putAway) => orSilent(answer, {
  flight: app.flight,
  opened: isOpen,
  again: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload",
  reload: () => {
    console.warn("storage silent: the page loads again");
    location.reload();
  },
  say: () => void ask({ title: "Boards haven’t loaded yet", message: "This device’s storage isn’t answering. Reload, or if that doesn’t help, quit the browser and open Breezy again.", ok: "Reload", cancel: null }).then(() => location.reload()),
  unsay,
});

const UNSAVED = "Boards can’t be saved on this device";

/** The boards on this device: their groups in IndexedDB, the board list and the open board. */
export class Library {
  /** `following` when another tab has them. */
  static async open(app: App, { goods, tabs, following = false }: { goods?: Goods; tabs?: Tabs; following?: boolean } = {}) {
    let spaces: Spaces, saved = {};
    try {
      spaces = await answered(app, Spaces.open({ ...storage, loadAll: async () => (saved = await storage.loadAll()) }, { relays: goods?.relays, following }));
    } catch (error) {
      // saving now could overwrite boards that failed to load
      console.warn("boards not loaded", error);
      spaces = new Spaces(storage, {}, { readOnly: true, following });
    }
    const save: typeof storage.save = async (key, value) => {
      if (spaces.readOnly || spaces.following) throw new Error("not saved");
      await storage.save(key, value);
    };
    const left = new Left(saved, save, matchMedia("(pointer: coarse)").matches), lib = new Library(app, spaces, left, tabs);
    lib.invite = (saved as { invite?: string | null }).invite ?? null;
    const link = linked();
    if (spaces.fresh && !link && !following) spaces.local.store.createBoard("Sample", withFreshIDs(sampleBoard()));
    if (link && !lib.beside) left.open = null;
    lib.renderList();
    if (left.open) lib.open(left.open);
    else lib.close();
    if (link) lib.join(link);
    lib.going = false;
    lib.enter();
    spaces.syncAll();
    if (following) lib.askNews();
    else lib.beginNews();
    return lib;
  }

  app: App;
  spaces: Spaces;
  id: string | null;
  group: Group | null;
  binding: Binding | null;
  session: Session | null;
  menuGroup: Group | null;
  menuBoard = "";
  holds: GestureHolds;
  collabs: WeakMap<Group, Collab>;
  restack: (b: Board) => void;
  /** Sends what the app recorded to the open board's space, or else the first space with a server. */
  reporter: Reporter;
  liveDirty?: boolean;
  presenceKey?: string;
  overlaySize?: number;
  frame?: number | null;
  touchTimer?: ReturnType<typeof setTimeout>;
  readonly left: Left;
  readonly unseen: Unseen;
  private readonly histories = new Histories();
  private readonly tabs: Tabs | undefined;
  private readonly ledger = new Ledger();
  /** Whether a tab follows this one, so that there is someone to tell. */
  private followers = false;
  private telling = false;
  /** Whose news this tab last missed some of, and when it asked for all. */
  private asked = { stream: "", at: 0 };
  /** The boards moved since the last news, and all this tab heard of or moved itself. */
  private moving: { [board: string]: string } = {};
  private readonly moved = new Map<string, string>();
  /** What others have in hand on each board, as told by the tab with the boards, or as this one last heard with them. */
  private readonly hands = new Said<InHand>();
  /** The board each tab without the boards shows. */
  private readonly shown = new Said<string>();
  private readonly tab = crypto.randomUUID();
  /** The next telling of what others have in hand, when the last was, and what it said. */
  private lending: ReturnType<typeof setTimeout> | undefined;
  private lent = { at: -Infinity, said: "" };
  /** The board the tab with the boards said something is being typed on. */
  private typedOn: string | null = null;
  /** What waits for this tab to have the boards. */
  private due: (() => void)[] = [];
  /** Undo and Redo asked for before it had them, and the last step made here then. */
  private ways: { way: Way; made: unknown }[] = [];
  /** Whether what a gesture has is yet to be held, as it began before the boards came. */
  private ungripped = false;
  /** The open board's camera and size, right of the drawer, as opened or last kept, and whether that is its place in `left`. */
  kept?: { cam: Cam; size: Size; saved: boolean };
  /** Until the open board's first sync is in, or, of one that opened empty, its first things, or its person touches anything:
   * the camera it opened with, whether that showed any of it, and when its space had last synced. */
  private opened: { cam: Cam; empty: boolean; seen: boolean; synced: number } | null = null;
  /** While the page starts, or the app itself goes back: what shows is not the history's to say. */
  private going = true;
  /** Which of the history's entries shows, counted from the app's first. */
  private at = 0;
  /** Whether the list stands beside the board, in the drawer, or is a page of its own. */
  private readonly wide = matchMedia(BESIDE);
  /** The open board's name, as the tab last said it. */
  private titled = "";
  /** The board last made here. */
  private newest: string | null = null;
  /** When the open board's space had last synced as it opened. */
  private unsynced = -Infinity;
  /** The name of the board that was open until another deleted it, with none opened since. */
  private deleted: string | null = null;
  /** The board being deleted or moved here. */
  private ending: string | null = null;
  /** What the list shows as drawn. */
  private listed = "";
  /** An invite link the open page was sent to, asked about once its entry is left. */
  private link: string | null = null;
  /** An opened invite link not yet joined or refused, offered on the list. */
  private invite: string | null = null;
  /** Aborted as the Library ends, taking its listeners and timers with it. */
  ended: AbortController;

  constructor(app: App, spaces: Spaces, left: Left, tabs?: Tabs) {
    this.app = app;
    this.tabs = tabs;
    this.left = left;
    this.spaces = spaces;
    this.unseen = new Unseen(app, this, (told) => tabs?.post(told));
    this.ended = new AbortController();
    this.reporter = new Reporter(async () => {
      const g = this.group?.store.state.server ? this.group : this.spaces.spaces.find((s) => s.store.state.server);
      const state = g?.store.state;
      if (!g || !state?.server || !state.space) return null;
      return { server: state.server, space: state.space, token: encode((await g.engine.keysOf(state)).token) };
    }, () => app.flight.recording());
    this.id = null;
    this.group = null;
    this.binding = null;
    /** The open board's Collab session. */
    this.session = null;
    /** The space whose menu was opened last. */
    this.menuGroup = null;
    this.holds = new GestureHolds();
    this.collabs = new WeakMap();
    app.library = this;
    app.space = this;
    spaces.onChange = (group, boards, remote) => this.changed(group, boards, remote);
    spaces.onStatus = (g) => {
      if (g === this.group) this.arrived();
      this.renderStatus();
      this.sayNoBoard();
      app.ui.updateSync();
      this.tellSoon();
    };
    // its sync engines' decisions, with the space they are of, for whoever debugs a sync that never settled
    spaces.onSyncNote = (g, what, data) => app.flight.note("sync", what, { space: g.space ?? "local", ...data });
    // the scenarios settle once nothing waits to be pushed: the status says it only offline
    spaces.onDirty = () => {
      const waiting = spaces.spaces.reduce((n, g) => n + g.store.pending().length, 0);
      if (!spaces.following) document.body.dataset.waiting = String(waiting);
      // something was changed here all the same
      else if (waiting || spaces.local.store.pending().length) this.tabs?.ask();
      this.tellSoon();
    };
    spaces.onMoved = (id, to) => {
      this.moved.set(id, to);
      this.moving[id] = to;
    };
    spaces.onSaveError = (error) => {
      console.warn("boards not saved", error);
      app.flight.note("error", "save failed", thrown(error));
      // "Kept here" goes at once
      app.ui.updateSync();
    };
    spaces.onUnsaved = () => {
      app.flight.note("decision", "saving", { unsaved: spaces.unsaved });
      app.ui.updateSync();
      this.tellSoon();
    };
    spaces.flushLocal = () => this.binding?.flush();
    const signal = this.ended.signal;
    const timers = [setInterval(() => !document.hidden && spaces.syncAll({ polling: true }), 5000), setInterval(() => this.tick(), 1000)];
    signal.addEventListener("abort", () => timers.forEach(clearInterval));
    spaces.onLive = () => {
      this.grip();
      this.liveChanged();
    };
    app.onSelect = () => {
      this.updateLive();
      this.unseen.selected();
    };
    app.tell = tell;
    // before every other listener: Firefox aborts the script that runs as a tab closes, one of these too, and goes on with
    // the next, which writes what that one didn't
    const resume = () => this.binding?.resume();
    addEventListener("pagehide", resume, { signal, capture: true });
    document.addEventListener("visibilitychange", resume, { signal, capture: true });
    const leave = (keepalive: boolean) => spaces.spaces.forEach((g) => g.engine.leave(keepalive));
    // Chrome swiped out of Android's recents is killed 15 to 60 ms after its page is hidden, often before the push below is
    // sealed: what is sealed goes at once, and not by the browser, which is killed too. Where it needs a new connection that
    // is too late as well, so it goes 400 ms before, as the window loses the focus
    const send = () => app.state.editing && leave(false);
    addEventListener("blur", () => matchMedia("(pointer: coarse)").matches && send(), { signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) send();
      // the edit ends first, as its end pushes what was typed and the live layer waits for that (#578)
      if (document.hidden) {
        app.hidden();
        this.binding?.flush();
      }
      this.updateLive();
      this.tellShown();
      this.unseen.begin();
    }, { signal });
    addEventListener("blur", () => this.unseen.leaves(), { signal });
    addEventListener("focus", () => this.unseen.back(), { signal });
    for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, (e) => this.unseen.does(e.target), { signal, capture: true, passive: true });
    document.addEventListener("visibilitychange", () => document.hidden || spaces.retryAll(), { signal });
    for (const type of ["pointerdown", "click", "keydown", "wheel", "paste"]) addEventListener(type, () => (this.opened = null), { signal, capture: true, passive: true });
    addEventListener("online", () => spaces.retryAll(true), { signal });
    this.wide.addEventListener("change", () => this.fit(), { signal });
    addEventListener("popstate", () => this.wentTo(), { signal });
    for (const type of ["pointerup", "touchend", "keydown"]) addEventListener(type, () => this.enter(), { signal, capture: true, passive: true });
    const change = app.model.onChange;
    app.model.onChange = () => {
      change();
      this.binding?.changed();
      this.session?.edited();
      this.lendSoon();
      // at once: what WebKit is given to store as a page goes is lost
      if (this.binding && !this.opened && !this.kept!.saved) this.keepPlace();
    };
    signal.addEventListener("abort", () => (app.model.onChange = change));
    app.overlay = () => this.session?.overlay() ?? new Map();
    spaces.onRefused = (g, ids) => g === this.group && this.app.refused(ids);
    this.restack = (b: Board) => R.gravity(b, (id) => {
      const c = R.card(b, id);
      return c ? app.view.frontHeight(c.text, c.w) : 0;
    }, app.model.beside);
    const closing = () => leave(true);
    // ⌘Q in Firefox leaves no time after it; listening only then, as `askLeaving`
    spaces.onReady = () => spaces.spaces.some((g) => g.engine.ready) ? addEventListener("beforeunload", closing, { signal }) : removeEventListener("beforeunload", closing);
    // first, as what ends the edit may be cut short
    addEventListener("pagehide", closing, { signal });
    const hide = () => {
      // a page closed is hidden only after this: the step goes to the other tabs while it still can
      if (this.tabs) app.hidden();
      this.keepPlace();
      this.binding?.flush();
      this.tell();
      spaces.flushAll();
    };
    document.addEventListener("visibilitychange", () => document.hidden && hide(), { signal });
    addEventListener("pagehide", () => {
      hide();
      this.left.leave();
    }, { signal });
    addEventListener("pageshow", () => this.left.stay(), { signal });
    signal.addEventListener("abort", () => this.askLeaving(false));
    document.querySelector<HTMLElement>('[data-act="boards"]')!.hidden = false;
  }

  /** Saves what is pending and stops saving and syncing, as another tab takes the boards over. */
  handOver() {
    this.app.endEditing();
    this.binding?.flush();
    return this.spaces.stop();
  }

  /** Whether this tab has the boards. */
  get owns() {
    return !this.spaces.following;
  }

  /** Saves what is pending, for another tab to go on with the boards and what this returns; this one follows it, showing
   * what it showed. */
  async give(): Promise<Goods> {
    const typed = this.typed(), savers = this.spaces.groups().map((g) => g.saver);
    this.keepHands();
    this.endGesture();
    this.binding?.flush();
    this.lend();
    const { stream, n } = this.ledger, goods = { relays: this.spaces.connections(), stream, n }, saved = this.spaces.stop();
    this.follow();
    await saved;
    this.miss(typed, savers);
    return goods;
  }

  /** Another tab took the boards from this one unasked, which saves nothing any more: follows that one. */
  lose() {
    const typed = this.typed(), savers = this.spaces.groups().map((g) => g.saver);
    this.keepHands();
    this.endGesture();
    this.binding?.flush();
    const saved = this.spaces.flushAll();
    this.follow();
    this.askNews();
    void saved.then(() => this.miss(typed, savers));
  }

  /** Shows the boards as the tab that has them tells of them, from what this one has. */
  follow() {
    this.ledger.note(this.noted(), this.histories.boards);
    this.spaces.follow();
    this.attach();
    this.unseen.refresh();
    this.app.others(new Map(), new Map());
    this.showPresence(true);
    this.tellShown();
    for (const span of document.querySelectorAll<HTMLElement>(".boards-list .people")) {
      span.replaceChildren();
      delete span.dataset.people;
    }
  }

  /** Has the boards: as saved, with what was done here while they were on their way. `goods` came along from the tab that
   * had them, unless none did; `same` when this one had them last. */
  async own(goods?: Goods, same = false) {
    let saved: Awaited<ReturnType<typeof Spaces.load>> | null = null;
    try {
      saved = await answered(this.app, Spaces.load(storage));
    } catch (error) {
      console.warn("boards not loaded", error);
    }
    const { app, spaces, binding } = this, made = this.made();
    binding?.flush();
    if (saved) spaces.own(saved, goods?.relays);
    // as at a start: saving could overwrite what failed to load
    else [spaces.readOnly, spaces.following] = [true, false];
    this.left.join(saved ?? {});
    this.invite = (saved?.invite as string | null | undefined) ?? null;
    this.ungripped = true;
    this.typedOn = null;
    this.lent.said = "";
    this.attach();
    if (this.id) this.left.open = this.id;
    // its followers are there still if no one had them since
    this.followers = !!goods || (same && this.followers);
    if (!same && !(goods?.n === this.ledger.n && goods.stream === this.ledger.stream)) this.beginNews();
    this.pruneSteps();
    if (this.listShows) this.renderList();
    this.updateLive();
    app.ui.updateSync();
    this.unseen.owned();
    spaces.syncAll();
    const { ways, due } = this;
    [this.ways, this.due] = [[], []];
    // not over what was begun after it was asked for
    for (const { way, made: then } of ways) if (!app.model.inGesture && made === then) app[way]();
    for (const go of due) go();
    this.tellSoon();
    this.lendSoon();
  }

  /** Resolves once this tab has the boards, which it asks for. */
  private had(): Promise<void> | void {
    if (this.owns) return;
    const had = new Promise<void>((resolve) => this.due.push(resolve));
    this.tabs?.ask();
    return had;
  }

  /** The last step on the open board that no news has: made here, while this tab followed. */
  private made() {
    const last = this.app.model.undos.at(-1);
    return last && !this.ledger.has(this.id!, last) ? last : null;
  }

  /** Whether undo or redo, `way`, has to wait for the boards: the last step may be on its way with them. */
  later(way: Way): boolean {
    if (this.owns || !this.id) return false;
    this.ways.push({ way, made: this.made() });
    this.tabs?.ask();
    return true;
  }

  /** Puts the open board, shown as before, on its group's store and engine of now. */
  private attach() {
    this.holds = new GestureHolds();
    this.collabs = new WeakMap();
    this.session?.close();
    this.session = null;
    if (!this.id) return;
    const group = this.spaces.groupOf(this.id);
    if (!group || !this.binding) return this.gone();
    this.group = group;
    this.binding.store = group.store;
    this.meet(this.id);
    this.pullOwn();
  }

  /** Takes in what another tab of this device changed, under a gesture too. */
  private pullOwn() {
    const { binding, app } = this;
    if (!binding) return;
    // the same person's words: the card goes on with them, as no one else has it
    binding.afresh = (b, id) => {
      const name = app.state.editing!.name;
      app.cancelEditing(b);
      app.beginEdit(id, name);
    };
    binding.pull();
    binding.afresh = null;
  }

  /** Holds what the gesture under way has, once the space's live layer is there. */
  private grip() {
    if (!this.ungripped || !this.live) return;
    this.ungripped = false;
    const { editing, renaming, held } = this.app.state, ids = editing ? [editing.id] : renaming ? [renaming] : [...held];
    if (this.app.model.inGesture && ids.length && !this.session?.held) this.session?.hold(ids);
  }

  /** The open board is gone: to where it was moved, or none shows, and the page says so if another deleted it. */
  private gone() {
    const to = this.moved.get(this.id!), place = this.left.place(this.id!);
    if (!to || !this.spaces.groupOf(to)) {
      const theirs = this.id !== this.ending && this.spaces.groups().some((g) => g.key === this.group!.key);
      this.deleted = theirs ? this.titled : null;
      return this.close();
    }
    this.keepPlace();
    if (place) this.left.keepPlace(to, this.left.place(this.id!) ?? place);
    this.open(to);
  }

  private noted() {
    const { unsaved } = this.spaces;
    return this.spaces.groups().map((g) => ({ key: g.key, about: { ...g.about, ...(unsaved && { unsaved }) }, records: g.store.state.records }));
  }

  /** Tells the tabs that follow, once this task is done, what changed. */
  private tellSoon() {
    if (this.telling || !this.followers) return;
    this.telling = true;
    queueMicrotask(() => {
      this.telling = false;
      this.tell();
    });
  }

  private tell() {
    if (!this.owns || !this.followers) return;
    this.ledger.tell(this.noted(), this.histories.boards, this.moving, (news) => this.tabs!.post({ news }));
    this.moving = {};
  }

  /** What others have in hand on `board`. */
  private inHand(board: string) {
    return inHand(board, this.spaces.groupOf(board)?.live ?? null, this.hands.get(board));
  }

  /** Has what others have in hand on the boards shown go on showing while the boards change tabs. */
  private keepHands() {
    for (const b of [...(this.id ? [this.id] : []), ...this.shown.all()]) {
      const hand = this.inHand(b);
      if (hand) this.hands.hear(b, hand);
    }
  }

  /** Without the boards, says which this tab shows, as others tell of what they do there only to who shows it. */
  private tellShown() {
    if (!this.owns) this.tabs?.post({ shows: { tab: this.tab, board: document.hidden ? null : this.id } });
  }

  /** Tells the tabs that follow, LIVE_MS after the last time, what others have in hand. */
  private lendSoon() {
    if (this.lending || !this.owns || !this.followers) return;
    this.lending = setTimeout(() => {
      this.lending = undefined;
      this.lend();
    }, Math.max(0, this.lent.at + LIVE_MS - performance.now()));
  }

  /** Tells it when it changed, or `again`, as what was said counts for a while only. */
  private lend(again = false) {
    if (!this.owns || !this.followers) return;
    // what someone finished comes before it is out of their hands
    this.tell();
    const { app } = this, boards = [...new Set(this.shown.all())], live: { [board: string]: InHand } = {};
    for (const b of boards) {
      // what this tab was only told, the others were too, and maybe later
      const hand = inHand(b, this.spaces.groupOf(b)?.live ?? null, null) && this.inHand(b);
      if (hand) live[b] = hand;
    }
    const writing = app.model.inGesture && app.typing && app.can("undo") ? this.id : null;
    if (boards.some((b) => this.spaces.groupOf(b)?.live?.animating(b))) this.lendSoon();
    const said = JSON.stringify([live, writing]), held = Object.values(live).some((h) => Object.keys({ ...h.items, ...h.taken }).length);
    if (said === this.lent.said && !(again && held)) return;
    this.lent = { at: performance.now(), said };
    this.tabs!.post({ live, writing });
  }

  /** Whether the tab with the boards has something typed on the open board that is no step yet. */
  get writing() {
    return !this.owns && !!this.id && this.typedOn === this.id;
  }

  /** Has the others ask this tab for all there is, as it got the boards from none that told them of it. */
  private beginNews() {
    this.ledger.begin();
    this.tabs?.post({ news: { stream: this.ledger.stream, n: 0, groups: {}, steps: {} } });
  }

  /** Asks for what this tab has missed. */
  askNews() {
    if (!this.owns) this.tabs?.post({ follow: { stream: this.ledger.stream, n: this.ledger.n } });
  }

  /** What another tab `told`. */
  hear({ news, follow, live, writing = null, shows, name, seen = [], looked = [] }: Told): void {
    if (name !== undefined) this.spaces.heardName(name);
    if ((seen.length || looked.length) && this.owns) {
      for (const g of this.spaces.spaces) {
        g.store.seen(seen);
        g.store.looked(looked);
        void g.saver.flush();
      }
      this.unseen.refresh();
    }
    if (shows) {
      const was = this.shown.get(shows.tab) ?? "";
      this.shown.hear(shows.tab, shows.board ?? "");
      if (was !== (shows.board ?? "")) {
        this.updateLive();
        this.lendSoon();
      }
    }
    if (live && !this.owns) {
      for (const b in live) this.hands.hear(b, live[b]!);
      this.typedOn = writing;
      this.liveChanged();
      this.app.ui.update();
    }
    if (follow && this.owns) {
      if (this.followers) this.tell();
      else this.ledger.note(this.noted(), this.histories.boards);
      this.followers = true;
      if (follow.stream !== this.ledger.stream || follow.n !== this.ledger.n) this.tabs!.post({ news: this.ledger.whole() });
    } else if (news && !this.owns) this.heard(news);
  }

  private heard(news: News) {
    // typed since the last, for the merge to see
    this.binding?.flush();
    const heard = this.ledger.hear(news, this.histories.boards);
    // once a second for each that tells: all there is may be large
    if (heard === "missed" && !(this.asked.stream === news.stream && performance.now() - this.asked.at < 1000)) {
      this.asked = { stream: news.stream, at: performance.now() };
      this.askNews();
    }
    if (heard !== "heard") return;
    for (const [id, to] of Object.entries(news.moved ?? {})) this.moved.set(id, to);
    this.spaces.heard(news.groups, news.whole);
    if (this.id && !this.spaces.groupOf(this.id)) this.gone();
    this.pruneSteps();
    if (this.listShows) this.renderList();
    this.app.ui.update();
    this.app.ui.updateSync();
    this.unseen.refresh();
  }

  /** The text of the card side being written. */
  private typed() {
    const { editing } = this.app.state, c = editing && R.card(this.app.model.board, editing.id);
    return (editing?.back ? c?.notes : c?.text) ?? "";
  }

  /** Says so if `savers` couldn't save everything, with what was `typed`. */
  private miss(typed: string, savers: Group["saver"][]) {
    if (savers.some((s) => s.dirty || s.failed)) void this.app.tell("Not saved here", typed ? `“${typed}”` : "The last change here wasn’t saved.");
  }

  /** Saves what is pending, then saves and syncs nothing, keeping what changes, while this tab doesn't hold the
   * boards. */
  pause() {
    this.binding?.flush();
    void this.spaces.flushAll();
    this.spaces.pause();
  }

  /** Saves what changed while paused, and syncs again. */
  resume(): Library {
    this.spaces.resume();
    this.updateLive();
    return this;
  }

  /** A Library read again from storage, as another tab had the boards and may have written, showing the board this one
   * showed, where it was; this one ends. */
  reopen(): Promise<Library> {
    if (!this.ended.signal.aborted) this.end();
    return Library.open(this.app);
  }

  /** Stops for good: saves, syncs and draws nothing more. */
  end() {
    this.keepPlace();
    this.spaces.pause();
    this.app.endEditing();
    this.session?.close();
    this.session = this.binding = null;
    const s = this.spaces;
    s.onLive = s.onRefused = s.onChange = s.onStatus = s.onSyncNote = s.onDirty = s.onMoved = s.onSaveError = s.onUnsaved = s.flushLocal = () => {};
    if (this.frame) cancelAnimationFrame(this.frame);
    clearTimeout(this.touchTimer);
    this.unseen.end();
    this.ended.abort();
  }

  /** The tab says the open board's name. */
  private nameTab() {
    if (this.id) this.titled = this.group!.store.title(this.id) || "Untitled";
    document.title = this.id ? `${this.titled} – Breezy` : "Breezy";
  }

  /** The open board's name, once an empty one is known to be so: its space has synced since it opened, or can't, or it was
   * made here. */
  bare(): string | null {
    if (!this.id) return null;
    const { space, engine, store } = this.group!, { state } = engine.status;
    const fetching = space && this.id !== this.newest && (state === "local" || (state === "synced" && this.owns && engine.lastCycle === this.unsynced));
    return fetching ? null : store.title(this.id) || "Untitled";
  }

  /** Says beside the drawer, for as long as no board is open, how to come by one, and which the other deleted. */
  private sayNoBoard() {
    if (this.id) return;
    const groups = this.spaces.groups(), any = groups.some((g) => g.store.boards().length);
    // a space just joined may have some
    const fetching = groups.some((g) => g.space && g.engine.status.state === "local");
    const next = any ? "Choose a board, or click New Board for a new one" : fetching ? "" : "Click New Board to make one";
    const line = document.getElementById("no-board")!, says = [this.deleted === null ? "" : `“${this.deleted}” was deleted.`, next];
    // only what changed, as a screen reader says it again
    [...line.children].forEach((e, i) => e.textContent === says[i] || (e.textContent = says[i]!));
  }

  changed(group: Group, boards: ReadonlySet<string>, remote: boolean) {
    if (this.id && group === this.group && boards.has(this.id)) {
      if (group.store.title(this.id) === null) this.gone();
      else if (remote) {
        if (this.owns) this.binding!.pull();
        else this.pullOwn();
        // records pushed through the relay come with no status
        this.arrived();
      }
      this.nameTab();
    }
    this.pruneSteps();
    // after the list, as the edit it ends writes what was typed last
    if (this.owns && [...boards].filter((b) => group.store.rescue(b)).length) this.app.tell("A board was deleted", `What was typed on it meanwhile is on a new board, “${KEPT}”.`);
    if (this.listShows) this.renderList();
    this.app.ui.updateSync();
    this.unseen.refresh();
  }

  /** A board deleted, moved to another space or gone with its space has nothing to undo any more. */
  private pruneSteps() {
    this.histories.prune((id) => this.spaces.groupOf(id) !== null);
  }

  /** Makes the history say what shows: the list's entry and, on it, the open board's; beside the drawer each board shown,
   * the first in the place of the list's, which `n` 0 tells. A browser's Back skips what a page adds with nothing pressed,
   * so an app that starts on a board adds its entry at the first press. */
  private enter() {
    if (this.going) return;
    // one from before `n` has the list's under it
    const { id, beside } = this, at = history.state?.board, n = history.state ? (history.state.n ?? 1) : 0;
    const pressed = navigator.userActivation?.hasBeenActive !== false;
    this.at = n;
    if (at === id) return;
    if (!id) {
      if (beside || !at) return;
      if (!n) return history.replaceState(null, "");
      this.going = true;
      history.back();
    } else if (beside ? !at : at) history.replaceState({ board: id, n }, "");
    else if (pressed) history.pushState({ board: id, n: (this.at = n + 1) }, "");
  }

  /** The browser went to another entry: its Back or Forward, the app's own way back to the list, or an invite link. */
  private wentTo() {
    if ((this.link = linked() ?? this.link) && !this.going) {
      this.going = true;
      return history.back();
    }
    const { going, link } = this, id = history.state?.board;
    this.going = false;
    this.link = null;
    if (going) this.enter();
    else if (this.beside) this.wentBeside(id);
    else if (id) this.open(id);
    else this.close();
    if (link) void this.join(link);
  }

  /** To another board's entry beside the drawer, past those of boards since deleted; with none left to go to, or at the
   * list's entry, from when the window was narrow, the board stays. */
  private wentBeside(id: string | undefined) {
    const back = (history.state?.n ?? 0) < this.at;
    if (id && this.spaces.groupOf(id)) this.open(id);
    else if (id && !(back && !history.state.n)) {
      this.at = history.state.n ?? 1;
      history.go(back ? -1 : 1);
    } else if (this.id) history.replaceState({ board: this.id, n: 0 }, "");
    this.at = history.state?.n ?? 0;
  }

  /** Whether the window has room for the list beside the board. */
  get beside() {
    return this.wide.matches;
  }

  /** Whether the list is in sight, on its page or in the drawer. */
  get listShows() {
    return !this.id || drawerWidth() > 0;
  }

  /** The window has room for both now, or no more: what shows stays open where it is, or with no board open, the list. */
  private fit() {
    this.app.ui.closeMenu();
    this.placeDrawer();
    this.enter();
  }

  /** The button at the top left: the drawer, or the list's page. */
  toggleList() {
    if (!this.beside) return this.close();
    this.left.drawer = !this.left.drawer;
    this.placeDrawer(true);
  }

  /** Has the drawer as it was left, or open with no board to show, and what of the board begins at its edge go along. */
  private placeDrawer(slide = false) {
    const by = setDrawer(this.beside ? !this.id || this.left.drawer : null, slide), { view } = this.app;
    if (this.id && by) {
      const goal = view.camera.goal(), to = { ...goal, x: goal.x + by };
      if (slide) {
        view.takeIn(to);
        view.setCamera(to, true);
        this.app.revealEditing();
        slideWith(view.camera);
      } else view.openAt(to);
      // where it is going, as a page loaded again at once may save nothing more
      this.keepPlace(to);
      // a turned card is as wide as the board has room
      view.invalidate();
    }
    this.updateLive();
    if (this.listShows) this.renderList();
  }

  open(id: string) {
    // a move that ended after another tab got the boards
    if (this.ended.signal.aborted) return;
    // clicked in the drawer
    if (id === this.id && this.beside) return;
    this.app.ui.closeMenu();
    this.keepPlace();
    // off the board being left, where the others would see it stay
    if (id !== this.id) this.pointerAt(null);
    // while the board it is typed on is still the one shown
    if (this.id) this.endGesture();
    this.binding?.flush();
    this.binding = null;
    this.session?.close();
    this.session = null;
    const group = this.spaces.groupOf(id);
    if (!group) return this.close();
    this.id = id;
    this.group = group;
    this.deleted = this.ending = null;
    this.unsynced = group.engine.lastCycle;
    const b = group.store.board(id);
    this.restack(b);
    document.body.dataset.screen = "board";
    this.left.open = id;
    setDrawer(this.beside ? this.left.drawer : null);
    const size = this.size(), edge = drawerWidth(), area = this.app.view.area(), left = this.left.place(id);
    const at = left && reopenAt(left, size, this.items(b), { ...area, left: area.left - edge, right: area.right - edge });
    this.app.load(b, at && { ...at, x: at.x + edge }, this.histories.of(id));
    const cam = { ...this.app.view.cam };
    this.kept = { cam: { ...cam, x: cam.x - edge }, size, saved: Boolean(at) };
    this.opened = { cam, empty: !this.items(b).length, seen: inSight(this.items(b), cam, this.app.view.area()), synced: group.engine.lastCycle };
    this.keepPlace();
    this.binding = new Binding(group.store, this.app.model, id, this.restack);
    this.binding.editing = () => this.app.state.editing?.id ?? null;
    this.binding.blocked = (b, kept) => this.app.blocked(b, kept);
    this.binding.under = (was, began) => this.app.follow(was, began);
    this.meet(id);
    this.app.ui.updateSync();
    void group.engine.sync();
    this.updateLive();
    this.showPresence(true);
    this.tellShown();
    this.nameTab();
    this.markOpen(true);
    this.unseen.begin();
    this.enter();
  }

  /** Has others in its space see what is done on board `id`, shown. */
  private meet(id: string) {
    const s = this.app.state;
    this.session = this.collab(this.group!).open(id, this.app.model, this.binding!, {
      caret: () => this.app.caret(),
      // but for what is in hand here
      said: () => Object.fromEntries(Object.entries(this.said()?.items ?? {}).filter(([x]) => !s.held.has(x) && x !== s.editing?.id && x !== s.renaming)),
      items: (start, board, mine, id) => floated(liveFields(start, board, mine, id), board, new Set([...s.held].filter((x) => mine.has(x))), s.float),
    });
  }

  /** What others have in hand on the open board, as far as this tab has it by what was said alone. */
  private said() {
    const said = this.id && this.hands.get(this.id);
    return said ? inHand(this.id!, this.live, said) : null;
  }

  /** As the board is left: an edit is done, a drag is as if never begun, or the store kept it half done with no step. */
  private endGesture() {
    const { input, model, state } = this.app, open = state.editing && R.card(model.board, state.editing.id);
    if (input.drag && input.drag.action !== "pan") {
      input.dragCancel();
      // what was opened meanwhile was in the drag's gesture; a lane's name is still in its field
      if (open || state.renaming) model.begin();
      if (open) model.update((b) => {
        const c = R.card(b, open.id);
        if (c) Object.assign(c, { text: open.text, notes: open.notes });
        else b.cards.push(open);
      });
    }
    this.app.endEditing();
  }

  /** The open board's space has synced, or failed to, or records came: with its first sync in, a board that opened on
   * nothing, or whose cards have all moved away meanwhile, goes to them, once it has any. */
  private arrived() {
    const o = this.opened, { view } = this.app;
    if (!o || this.group!.engine.lastCycle === o.synced || (o.empty && !this.items(this.app.model.board).length)) return;
    this.opened = null;
    if (!same(view.cam, o.cam) || (o.seen && inSight(this.items(this.app.model.board), o.cam, view.area()))) return;
    // as a board opening, whose zoom is no change to show
    const { ready } = view;
    view.ready = false;
    view.openAt(this.app.opening());
    view.ready = ready;
  }

  private items(b: Board): Rect[] {
    return [...b.cards.map((c) => this.app.view.rectOf(c)), ...b.lanes];
  }

  /** The board's size on screen, right of the drawer. A phone's keyboard shortens the page in the Home Screen app, and hides the board's end
   * rather than moving it: there, the tallest seen at this width. */
  private size(): Size {
    const { clientWidth, clientHeight: h } = document.getElementById("board")!, was = this.kept?.size, w = clientWidth - drawerWidth();
    return was?.w === w && was.h > h && matchMedia("(pointer: coarse)").matches ? was : { w, h };
  }

  /** Keeps where the open board is, or goes back to once its person has written, at camera `at`, if it moved, or opened at no kept place and shows something by now: as it is left, and
   * each second, as an app may be killed unasked. */
  private keepPlace(at: Cam = this.app.back.place()) {
    if (!this.id || !this.kept) return;
    const cam = { ...at, x: at.x - drawerWidth() }, size = this.size(), was = this.kept;
    const moved = !same(cam, was.cam) || size.w !== was.size.w || size.h !== was.size.h;
    if (!moved && (was.saved || !inSight(this.items(this.app.model.board), at, this.app.view.area()))) return;
    this.kept = { cam, size, saved: true };
    this.left.keepPlace(this.id, placeOf(cam, size));
  }

  /** The list, in the drawer beside the open board, or on its page. */
  private showList() {
    if (!this.beside || !this.id) return this.close();
    this.left.drawer = true;
    this.placeDrawer(true);
  }

  /** No board: the list's page, or the drawer and beside it nothing. */
  private close() {
    this.app.ui.closeMenu();
    // or Back on the list would close it, unseen
    if (!this.beside) this.app.ui.closeFind();
    this.keepPlace();
    this.pointerAt(null);
    if (this.id) this.left.open = null;
    // open from here on, as with nothing beside it none could open it
    if (this.beside) this.left.drawer = true;
    this.endGesture();
    this.binding?.flush();
    this.binding = null;
    this.session?.close();
    this.session = null;
    this.id = null;
    this.group = null;
    document.body.dataset.screen = "boards";
    this.placeDrawer();
    this.app.ui.updateSync();
    this.showPresence(true);
    this.tellShown();
    this.nameTab();
    this.unseen.begin();
    this.enter();
  }

  /** A section per group; On this device only when it has boards or the device is in no space. */
  renderList() {
    const { spaces } = this;
    const shown = spaces.groups().filter((g) => g.space || !spaces.spaces.length || g.store.boards().length);
    // only when it reads otherwise: beside a board it is told of every edit, and a press on what is drawn anew is lost
    const says = JSON.stringify([this.invite, shown.map((g) => [g.key, g.name, g.store.boards().map((b) => [b.id, b.title])])]);
    if (says !== this.listed) {
      const place = placeInList(byKeys());
      document.querySelector(".boards-groups")!.replaceChildren(...this.renderInvite(), ...shown.map((g) => this.renderGroup(g)));
      if (place) document.querySelector<HTMLElement>(place)?.focus();
    }
    this.listed = says;
    this.sayNoBoard();
    this.markOpen();
    this.renderStatus();
    this.renderPeople();
    this.unseen.list();
  }

  /** Marks the open board's row; `show` scrolls to it. */
  private markOpen(show = false) {
    for (const row of document.querySelectorAll<HTMLElement>(".boards-list li[data-board]")) {
      const open = row.dataset.board === this.id;
      row.querySelector(".open")!.ariaCurrent = open ? "page" : null;
      if (open && show && drawerWidth()) row.scrollIntoView({ block: "nearest" });
    }
  }

  private renderInvite(): HTMLElement[] {
    const invite = this.invite ? parseInvite(this.invite) : null;
    if (!invite || this.spaces.groupFor(invite.space)) return [];
    const section = document.createElement("section"), ul = document.createElement("ul"), li = document.createElement("li"), join = document.createElement("button");
    section.className = "boards-group";
    ul.className = "boards-list";
    join.className = "new join strong";
    join.textContent = invite.name ? `Join “${invite.name}”` : `Join the space on ${new URL(invite.server).hostname}`;
    join.addEventListener("click", () => this.join(this.invite!));
    li.append(join);
    ul.append(li);
    section.append(ul);
    return [section];
  }

  private keepInvite(link: string | null) {
    this.invite = link;
    if (!this.spaces.readOnly && this.owns) void storage.save("invite", link);
    if (this.listShows) this.renderList();
  }

  renderGroup(g: Group) {
    const section = document.createElement("section");
    section.className = "boards-group";
    section.dataset.group = g.key;
    const header = document.createElement("header");
    const titles = document.createElement("div");
    const h2 = document.createElement("h2");
    h2.textContent = g.name;
    this.tip(h2);
    const status = document.createElement("p");
    status.className = "status";
    titles.append(h2, status);
    header.append(titles);
    if (g.space) {
      const more = document.createElement("button");
      more.className = "edit";
      more.setAttribute("aria-label", `${g.name} options`);
      more.innerHTML = MORE;
      tipped(more);
      this.attachMenu(header, more, ".menu.space", () => (this.menuGroup = g));
      header.append(more);
    }
    const ul = document.createElement("ul");
    ul.className = "boards-list";
    for (const { id, title } of g.store.boards()) ul.append(this.renderBoard(id, title));
    const li = document.createElement("li");
    const add = document.createElement("button");
    add.className = "new strong";
    add.textContent = "New Board";
    add.addEventListener("click", () => this.newBoard(g));
    li.append(add);
    ul.append(li);
    section.append(header, ul);
    return section;
  }

  renderBoard(id: string, title: string) {
    const li = document.createElement("li");
    const open = document.createElement("button");
    open.className = "open";
    open.textContent = title || "Untitled";
    this.tip(open);
    open.addEventListener("click", (e) => {
      // after a click, not a key's, which says 0, the keys are the board's
      if (e.detail) open.blur();
      // as on a link; ⇧ has the browser open a window
      if (this.beside && adds(e)) this.openTab(id);
      else this.open(id);
    });
    open.addEventListener("auxclick", (e) => e.button === 1 && this.beside && this.openTab(id));
    const edit = document.createElement("button");
    edit.className = "edit";
    edit.setAttribute("aria-label", `Rename, move or delete ${title || "Untitled"}`);
    edit.innerHTML = MORE;
    tipped(edit);
    this.attachMenu(li, edit, ".menu.board", () => {
      this.menuBoard = id;
      document.querySelector<HTMLElement>('[data-act="open-tab"]')!.hidden = !this.beside;
      document.querySelector<HTMLElement>('[data-act="move-board"]')!.hidden = this.spaces.groups().length < 2;
    });
    li.dataset.board = id;
    // beside the button, whose name may be cut off, and read with it
    const count = document.createElement("span");
    count.className = "new-count";
    count.id = `new-${id}`;
    count.ariaHidden = "true";
    count.addEventListener("click", () => open.click());
    open.setAttribute("aria-describedby", count.id);
    const people = document.createElement("span");
    people.className = "people";
    li.append(open, count, people, edit);
    return li;
  }

  /** The live layer of the open board's space, if it has one. */
  get live() {
    return this.group?.live ?? null;
  }

  /** Connects each space's live layer while the app shows it, its board or the list, and says which board is open. */
  updateLive() {
    for (const g of this.spaces.spaces) {
      if (!g.live) continue;
      const shown = [...new Set(this.shown.all())].filter((b) => g.store.title(b) !== null && b !== this.id).sort();
      if (!document.hidden && (this.listShows || this.group === g || shown.length)) g.live.connect();
      else if (document.hidden) this.collab(g).hidden();
      else g.live.close();
      const here = this.group === g;
      const board = here ? this.id : null;
      g.live.setPresence({ board, boards: [...(board ? [board] : []), ...shown], selection: here ? [...this.app.state.selection].sort() : [] });
    }
  }

  /** A live layer changed: its effects follow at the next frame, however many messages came meanwhile. */
  liveChanged() {
    this.binding?.held();
    this.liveDirty = true;
    this.animate();
    this.lendSoon();
  }

  /** Others on the open board: what they hold and have selected, their cursors, and their initials. The board draws
   * again only when what they hold or have selected changed, or while they edit it; `force` after it was opened. In a
   * frame already (`inFrame`), it draws in that frame rather than the next. */
  showPresence(force = false, inFrame = false) {
    const { live, id } = this;
    const s = this.app.state;
    const taken = new Map<string, Person>(), seen = new Map<string, string>();
    if (live && id) {
      for (const [item, p] of live.selections(id)) seen.set(item, p.colour);
      for (const item of live.taken()) taken.set(item, live.holderOf(item)!);
    }
    for (const [item, p] of Object.entries(this.said()?.taken ?? {})) taken.set(item, p);
    const key = JSON.stringify([[...seen], [...taken].map(([item, p]) => [item, p.device, p.name])]);
    const overlay = this.session?.overlay().size ?? 0;
    const other = force || key !== this.presenceKey;
    if (other || overlay || this.overlaySize) {
      this.presenceKey = key;
      this.app.others(taken, seen);
      if (other) this.unseen.taken();
      this.app.stay();
      if (inFrame) this.app.view.render();
      else this.app.view.invalidate();
    }
    this.overlaySize = overlay;
    this.app.presence.show({ cursors: live && id ? live.cursors(id) : [], carets: live && id ? live.carets(id) : [], people: live && id ? live.people(id) : [] });
  }

  /** At most once a frame: what changed in the live layers, and others' cursors and live edits while they still play
   * back. */
  animate() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.liveDirty) {
        this.liveDirty = false;
        this.updateLive();
        this.app.ui.updateSync();
        if (this.listShows) this.renderPeople();
      }
      if (!this.id) return;
      this.showPresence(false, true);
      if (this.live?.animating(this.id)) this.animate();
    });
  }

  /** Asks the open board's space to hold `ids` for the gesture starting. */
  hold(ids: Iterable<string>) {
    this.session?.hold(ids);
  }

  edited() {
    this.session?.edited();
  }

  panned() {
    this.unseen.moved();
  }

  /** `g`'s Collab, made on first use. */
  collab(g: Group) {
    if (!this.collabs.has(g)) this.collabs.set(g, new Collab(g, this.holds));
    return this.collabs.get(g)!;
  }

  /** About once a second, each space's Collab tick. */
  tick() {
    this.keepPlace();
    this.unseen.soon();
    this.spaces.saveAgain();
    for (const g of this.spaces.spaces) this.collab(g).tick();
    if (!document.hidden) {
      this.tellShown();
      // a tab out of sight has left the relay and stops polling, and nobody may click here
      if (!this.owns) this.tabs?.ask(true);
    }
    if (this.shown.sweep()) this.updateLive();
    if (this.hands.sweep()) this.liveChanged();
    this.lend(true);
  }

  /** Each board row's initials of whoever is on it, in place, and only where they changed. */
  renderPeople() {
    for (const g of this.spaces.spaces) {
      for (const { id } of g.store.boards()) {
        const span = document.querySelector<HTMLElement>(`.boards-list li[data-board="${id}"] .people`);
        const people = g.live?.people(id) ?? [];
        const key = people.map((p) => `${p.device} ${p.name}`).join("\n");
        if (!span || span.dataset.people === key) continue;
        span.dataset.people = key;
        span.replaceChildren(...people.map(chip));
      }
    }
  }

  /** This device's pointer or last touch, in screen points, for the open board's cursor; null when it left. */
  pointerAt(p: Point | null) {
    clearTimeout(this.touchTimer);
    if (!this.live || !this.id) return;
    if (!p) return this.live.sendCursor(this.id, null, null);
    const w = this.app.view.toWorld(p);
    this.live.sendCursor(this.id, w.x, w.y);
  }

  /** A phone's cursor is its last touch, hidden 3 s after the finger lifts. */
  touchEnded() {
    clearTimeout(this.touchTimer);
    this.touchTimer = setTimeout(() => this.pointerAt(null), 3000);
  }

  /** Asks for this device's name; true once it has one. */
  /** Sends what the app recorded, for whoever debugs what its owner saw go wrong, and says whether it went. */
  async reportProblem() {
    await this.reported(await this.reporter.report("asked"), "wrong");
  }

  /** That Looked Off: sends the recording with its last seconds of frames as what looked off, every time it is asked. */
  async lookedOff() {
    const sent = await this.reporter.report("off");
    await this.reported(sent, "off");
    return sent;
  }

  /** Says whether a report went, and if not why. */
  async reported(sent: boolean, looked: "wrong" | "off") {
    const unsent = this.spaces.spaces.some((g) => g.store.state.server)
      ? "Breezy couldn’t reach the server of a shared space. Try again once it can."
      : "Reports go through a shared space’s server, and you aren’t in a space.";
    await ask(sent
      ? { title: "Sent", message: `Say what looked ${looked} to whoever runs your Breezy server.`, cancel: null, notice: true }
      : { title: "Not Sent", message: unsent, cancel: null, notice: true });
  }

  async askName() {
    const r = await ask({ title: "Your Name", message: "Others in your spaces see it beside your cursor.", value: this.spaces.me.name, placeholder: "Name", takes: "person", ok: "OK" });
    const name = r?.value?.trim();
    await this.had();
    if (name) {
      await this.spaces.setName(name);
      this.tabs?.post({ name });
    }
    return !!this.spaces.me.name;
  }

  /** Each space's first status line under its name, in place, so a tap under way isn't lost to a new list. */
  renderStatus() {
    for (const g of this.spaces.spaces) {
      const p = document.querySelector(`.boards-group[data-group="${g.key}"] .status`);
      if (p) p.textContent = statusLines(g.engine.status)[0];
    }
  }

  /** Makes `button` open the menu at `selector` beside it, `aim` saying first what the menu is for. */
  /** Has `button` open a menu, and in the drawer a right-click on `row`, whose menu it is. */
  private attachMenu(row: HTMLElement, button: HTMLButtonElement, selector: string, aim: () => void) {
    const menu = document.querySelector<HTMLElement>(selector)!, { menus } = this.app.ui;
    const point = () => {
      aim();
      this.pointMenu(button, menu);
    };
    menus.attach(button, menu, point);
    row.addEventListener("contextmenu", (e) => {
      if (!this.beside) return;
      e.preventDefault();
      point();
      menus.open(button, menu);
    });
  }

  /** Has name `e` show whole as its tooltip, where it is cut off. */
  private tip(e: HTMLElement) {
    e.addEventListener("pointerenter", () => (e.title = e.scrollWidth > e.clientWidth ? e.textContent! : ""));
  }

  /** Puts `menu` under `button`; where the screen ends too soon, above it, or as near as it is whole. */
  pointMenu(button: HTMLElement, menu: HTMLElement) {
    const r = button.getBoundingClientRect();
    const was = menu.hidden;
    menu.hidden = false;
    const h = menu.offsetHeight;
    menu.hidden = was;
    // the list's padding holds the safe areas
    const pad = getComputedStyle(document.getElementById("boards")!);
    const head = parseFloat(pad.paddingTop), foot = parseFloat(pad.paddingBottom) - 16;
    const below = r.bottom + 6 + h <= innerHeight - foot;
    menu.style.top = below ? `${r.bottom + 6}px` : "auto";
    menu.style.bottom = below ? "auto" : `${Math.max(foot, Math.min(innerHeight - r.top + 6, innerHeight - head - h))}px`;
    menu.style.transformOrigin = below ? "100% 0" : "100% 100%";
    menu.style.right = `${innerWidth - r.right}px`;
  }

  reveal(group: Group) {
    document.querySelector(`.boards-group[data-group="${group.key}"]`)?.scrollIntoView({ block: "nearest" });
  }

  async newBoard(group: Group) {
    const r = await ask({ title: "New Board", value: "", placeholder: "Name", takes: "title", ok: "Create" });
    const title = r?.value?.trim();
    if (!title || !this.spaces.groups().includes(group)) return;
    // the keys are the new board's, not the button's they went back to as the sheet closed
    (document.activeElement as HTMLElement | null)?.blur();
    this.open(this.newest = group.store.createBoard(title));
  }

  /** Has the browser open board `id` in another tab, or where the keys held say, at this one's view if it shows it. Of no
   * kin to this tab, as the two would share a process and neither be kept for Back. */
  openTab(id = this.menuBoard) {
    this.keepPlace();
    window.open(this.left.another(id, id === this.id ? this.left.place(id) : undefined), "_blank", "noopener");
  }

  async renameBoard(id = this.menuBoard) {
    const group = this.spaces.groupOf(id);
    const title = group?.store.title(id);
    if (title == null || !group) return;
    const r = await ask({ title: "Rename Board", value: title, takes: "title", ok: "Rename" });
    const name = r?.value?.trim();
    if (name && name !== title) group.store.renameBoard(id, name);
  }

  async deleteBoard(id = this.menuBoard) {
    const group = this.spaces.groupOf(id);
    const title = group?.store.title(id);
    if (title == null || !group) return;
    const sure = await ask({
      title: `Delete “${title}”?`,
      message: group.space ? `${group.live?.othersOn(id) ?? ""}It is deleted on every device in “${group.name}”. This can’t be undone.` : "This can’t be undone.",
      ok: null, danger: "Delete",
    });
    if (!sure?.danger) return;
    this.settle(id);
    // the next in the list comes first, in the deleted one's place in the history too, so that no empty rest shows between
    const listed = this.spaces.groups().flatMap((g) => g.store.boards()), i = listed.findIndex((b) => b.id === id), next = listed[i + 1] ?? listed[i - 1];
    if (this.beside && this.id === id && next) {
      history.replaceState({ n: this.at }, "");
      this.open(next.id);
    }
    group.store.deleteBoard(id);
  }

  async moveBoard(id = this.menuBoard) {
    const group = this.spaces.groupOf(id);
    const title = group?.store.title(id);
    if (title == null || !group) return;
    const others = this.spaces.groups().filter((g) => g !== group);
    const r = await ask({ title: `Move “${title}” to`, choices: others.map((g) => g.name), ok: null });
    const target = others[r?.choice ?? -1];
    if (!target || !this.spaces.groups().includes(target)) return;
    if (group.space) {
      const sure = await ask({ title: `Move “${title}” to “${target.name}”?`, message: `${group.live?.othersOn(id) ?? ""}It is removed from “${group.name}” on every device.`, ok: "Move" });
      if (!sure) return;
    }
    await this.had();
    if (!group.store.title(id) && group.store.title(id) !== "") return;
    const open = this.id === id;
    this.settle(id);
    const moved = await this.spaces.move(id, target);
    if (moved && open && !this.id) {
      const place = this.left.place(id);
      if (place) this.left.keepPlace(moved, place);
      this.open(moved);
    }
    if (moved) return;
    this.ending = null;
    await ask({ title: UNSAVED, message: `“${title}” stays in “${group.name}”.`, cancel: null });
  }

  /** Writes what is still to be written of board `id`, open beside the list, before it goes from where it is. */
  private settle(id: string) {
    if (id !== this.id) return;
    this.ending = id;
    this.app.endEditing();
    this.binding?.flush();
  }

  /** The ⋯ menu's lines: whether boards can be saved, and the open board's space status. */
  statusLines() {
    return [...(this.spaces.unsaved ? [UNSAVED] : []), ...(this.group?.space ? statusLines(this.group.engine.status) : []), ...(this.group?.live?.directStatus() ? [this.group.live.directStatus()] : [])];
  }

  /** That what is written isn't kept, and what one can do; null while it is. */
  unsaved(): { says: string; hint: string } | null {
    const { unsaved } = this.spaces;
    return unsaved && {
      says: UNSAVED,
      hint: unsaved === "failing" ? "What you write may be lost when Breezy closes. Keep it open and free up storage."
        : "What you write is lost when Breezy closes. Close it and open it again before you write more.",
    };
  }

  /** Has the browser ask before the page goes with what isn't saved, where it can. Listening only then: a page that always
   * does is kept out of Firefox's back-forward cache. */
  askLeaving(on: boolean) {
    if (on) addEventListener("beforeunload", this.leaving);
    else removeEventListener("beforeunload", this.leaving);
  }

  private readonly leaving = (e: Event) => {
    // not where another tab has the boards, which this one then can't save
    if (this.owns && this.spaces.groups().some(({ saver }) => saver.dirty && (saver.enabled || this.spaces.readOnly))) e.preventDefault();
  };

  /** That the open board's server is out of reach, as the boards list says it, and what becomes of what is written
   * meanwhile, "" where it isn't kept; null while it is not. */
  unreached(): { says: string; kept: string } | null {
    const s = this.group?.space ? this.group.engine.status : null;
    if (!s || !unreached(s.state)) return null;
    // not kept: `unsaved` says so on the board, and a single failure isn't told
    const failing = this.spaces.unsaved || this.spaces.saveFailed;
    return { says: statusLines(s)[0], kept: failing ? "" : kept(s.state)! };
  }

  async newSpace() {
    if (!this.spaces.me.name && !(await this.askName())) return;
    const named = await ask({ title: "New Space", message: "Its boards are shared with whoever you send its invite.", value: "", placeholder: "Name", takes: "title", ok: "Next" });
    const name = named?.value?.trim();
    if (!name) return;
    const r = await ask({
      title: "Server",
      message: "The address of your Breezy server. Boards are encrypted on this device; the server can’t read them.",
      // one who only joined has typed none
      value: this.spaces.lastServer ?? this.spaces.spaces.find((g) => g.store.state.server)?.store.state.server ?? "",
      placeholder: "https://example.com/breezy/sync.php", takes: "address", ok: "Create", needed: "Type your server’s address.",
    });
    const server = r?.value?.trim();
    if (!server) return;
    if (!validServer(server)) return ask({ title: "That isn’t a server address", message: "Use an https:// address ending in sync.php.", cancel: null });
    await this.had();
    const g = this.spaces.newSpace(server, name);
    this.showList();
    this.reveal(g);
    await g.engine.sync();
  }

  /** Joins the space in `text`, a link opened or pasted, or asks for one; a link opened asks first. */
  async join(text?: string) {
    const opened = text !== undefined;
    await this.had();
    // before the name is asked, so that refusing it, or a reload, doesn't lose the link
    if (opened && parseInvite(text!)) this.keepInvite(text!);
    if (!this.spaces.me.name && !(await this.askName())) return;
    if (!opened) {
      const r = await ask({ title: "Join Space", message: "Paste the invite link.", value: "", placeholder: "Invite link", takes: "address", ok: "Join" });
      if (!r) return;
      text = r.value;
    }
    const invite = parseInvite(text!);
    if (!invite) return ask({ title: "That isn’t an invite link", message: "Copy the whole link and paste it.", cancel: null });
    const known = this.spaces.groupFor(invite.space);
    if (!known) {
      const host = new URL(invite.server).hostname;
      const title = invite.name ? `Join “${invite.name}” on ${host}?` : `Join the space on ${host}?`;
      // only Cancel refuses it: a stray tap beside would lose the invite for good
      if (opened && !(await ask({ title, ok: "Join", beside: false }))) return this.keepInvite(null);
    }
    await this.had();
    const g = known ?? this.spaces.groupFor(invite.space) ?? this.spaces.join(invite);
    if (this.invite && parseInvite(this.invite)?.space === invite.space) this.keepInvite(null);
    this.showList();
    this.reveal(g);
    await g.engine.sync();
  }

  async renameSpace(g = this.menuGroup) {
    if (!g?.space) return;
    const r = await ask({ title: "Rename Space", message: "The new name shows on every device in the space.", value: g.name, takes: "title", ok: "Rename" });
    const name = r?.value?.trim();
    if (name && name !== g.name) g.store.rename(name);
  }

  async leaveSpace(g = this.menuGroup) {
    if (!g?.space) return;
    await this.had();
    const n = g.store.pending().length;
    const lost = n ? `, but ${n === 1 ? "1 change that hasn’t" : `${n} changes that haven’t`} reached the server yet ${n === 1 ? "is" : "are"} lost` : "";
    const sure = await ask({ title: `Leave “${g.name}”?`, message: `Its boards are removed from this device. Others in the space keep them${lost}.`, ok: null, danger: "Leave" });
    if (!sure?.danger) return;
    await this.had();
    if (this.group === g) this.close();
    try {
      await this.spaces.leave(g);
    } finally {
      this.pruneSteps();
      this.renderList();
      this.tellSoon();
    }
  }

  async share(g = this.menuGroup) {
    const invite = g?.store.invite;
    if (!invite) return;
    const link = inviteLink(invite);
    try {
      // the link inside the text and no url beside it: a phone's Copy may take either alone, or run both together
      await navigator.share({ title: "Breezy invite", text: `Join “${g!.name}” in Breezy: ${link} — anyone with this link can read and change every board in it.` });
      return;
    } catch (error) {
      if ((error as Error | undefined)?.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      return ask({
        title: "Share Invite",
        message: "Copy this link and paste it into Join Space on the other device. Anyone with the link can read and change every board in this space.",
        value: link, ok: "OK", cancel: null,
      });
    }
    await ask({
      title: "Invite link copied",
      message: "Paste it into Join Space on the other device. Anyone with the link can read and change every board in this space.",
      cancel: null,
    });
  }
}
