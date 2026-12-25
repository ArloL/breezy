import { KEPT, withFreshIDs } from "./sync/store.ts";
import { Spaces } from "./sync/spaces.ts";
import { isOpen, storage } from "./sync/idb.ts";
import { orSilent } from "./silence.ts";
import { Binding } from "./binding.ts";
import { sampleBoard } from "./sample.ts";
import { ask, putAway } from "./sheet.ts";
import { chip } from "./presence.ts";
import { floated, liveFields } from "./sync/overlay.ts";
import { statusLines, unreached } from "./sync/engine.ts";
import { tell } from "./sheet.ts";
import { encode } from "./sync/base64.ts";
import { Reporter } from "./diag.ts";
import { thrown } from "./flight.ts";
import { GestureHolds } from "./sync/gesture-holds.ts";
import { Collab } from "./sync/collab.ts";
import { inviteLink, parseInvite, validServer } from "./sync/crypto.ts";
import * as R from "./rules.ts";
import { Histories } from "./model.ts";
import type { Steps } from "./model.ts";
import { BESIDE, drawerWidth, setDrawer, slideWith } from "./drawer.ts";
import { inSight, Left, placeOf, reopenAt } from "./place.ts";
import type { App } from "./app.ts";
import type { Person } from "./presence.ts";
import type { Size } from "./place.ts";
import type { Board, Cam, Point, Rect } from "./types.ts";

type Group = ReturnType<Spaces["groups"]>[number];
type Session = ReturnType<Collab["open"]>;

/** What one tab gives another along with the boards: the steps made on each, and `Spaces`' `relays`. */
export interface Goods {
  steps: Map<string, Steps>;
  relays: Record<string, string>;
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

/** The boards on this device: their groups in IndexedDB, the board list and the open board. */
export class Library {
  /** Opens them once `taken`, if given; until then it is as if storage were silent. */
  static async open(app: App, goods?: Goods, taken?: Promise<void>) {
    let spaces: Spaces, saved = {};
    try {
      spaces = await orSilent(Spaces.open({ ...storage, loadAll: () => (taken ?? Promise.resolve()).then(async () => (saved = await storage.loadAll())) }, { relays: goods?.relays }), {
        flight: app.flight,
        opened: isOpen,
        again: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload",
        reload: () => {
          console.warn("storage silent: the page loads again");
          location.reload();
        },
        say: () => void ask({ title: "Boards haven’t loaded yet", message: "This device’s storage isn’t answering. Reload, or if that doesn’t help, quit the browser and open Breezy again.", ok: "Reload", cancel: null }).then(() => location.reload()),
        unsay: putAway,
      });
    } catch (error) {
      // saving now could overwrite boards that failed to load
      console.warn("boards not loaded", error);
      spaces = new Spaces(storage, {}, { readOnly: true });
    }
    const left = new Left(saved, spaces.readOnly ? async () => {} : storage.save), lib = new Library(app, spaces, left, goods?.steps);
    lib.invite = (saved as { invite?: string | null }).invite ?? null;
    const link = linked();
    if (spaces.fresh && !link) spaces.local.store.createBoard("Sample", withFreshIDs(sampleBoard()));
    if (link && !lib.beside) left.open = null;
    lib.renderList();
    if (left.open) lib.open(left.open);
    else lib.close();
    if (link) lib.join(link);
    lib.going = false;
    lib.enter();
    spaces.syncAll();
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
  /** Not kept by `reopen` unless given along: another tab's steps may be the last ones. */
  private readonly histories: Histories;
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
  /** What the list shows as drawn. */
  private listed = "";
  /** An invite link the open page was sent to, asked about once its entry is left. */
  private link: string | null = null;
  /** An opened invite link not yet joined or refused, offered on the list. */
  private invite: string | null = null;
  /** As another tab has the boards and this one couldn't save its last change: the card then written, or "". */
  unsaved: string | null = null;
  /** Aborted as the Library ends, taking its listeners and timers with it. */
  ended: AbortController;

  constructor(app: App, spaces: Spaces, left: Left, steps?: Map<string, Steps>) {
    this.app = app;
    this.histories = new Histories(steps);
    this.left = left;
    this.spaces = spaces;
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
      app.ui.updateSync();
    };
    // its sync engines' decisions, with the space they are of, for whoever debugs a sync that never settled
    spaces.onSyncNote = (g, what, data) => app.flight.note("sync", what, { space: g.space ?? "local", ...data });
    // the scenarios settle once nothing waits to be pushed: the status says it only offline
    spaces.onDirty = () => (document.body.dataset.waiting = String(spaces.spaces.reduce((n, g) => n + g.store.pending().length, 0)));
    spaces.onSaveError = (error) => {
      console.warn("boards not saved", error);
      app.flight.note("error", "save failed", thrown(error));
      app.ui.updateSync();
    };
    spaces.flushLocal = () => this.binding?.flush();
    const signal = this.ended.signal;
    const timers = [setInterval(() => !document.hidden && spaces.syncAll({ polling: true }), 5000), setInterval(() => this.tick(), 1000)];
    signal.addEventListener("abort", () => timers.forEach(clearInterval));
    spaces.onLive = () => this.liveChanged();
    app.onSelect = () => this.updateLive();
    app.tell = tell;
    document.addEventListener("visibilitychange", () => {
      // the edit ends first, as its end pushes what was typed and the live layer waits for that (#578)
      if (document.hidden) {
        app.hidden();
        this.binding?.flush();
      }
      this.updateLive();
    }, { signal });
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
    const hide = () => {
      this.keepPlace();
      this.binding?.flush();
      spaces.flushAll();
    };
    document.addEventListener("visibilitychange", () => document.hidden && hide(), { signal });
    addEventListener("pagehide", hide, { signal });
    document.querySelector<HTMLElement>('[data-act="boards"]')!.hidden = false;
  }

  /** Saves what is pending and stops saving and syncing, as another tab takes the boards over. */
  handOver() {
    this.app.endEditing();
    this.binding?.flush();
    return this.spaces.stop();
  }

  /** Saves what is pending and ends, for another tab to go on with the boards and what this returns; the page waits then,
   * showing none. */
  async give(): Promise<Goods> {
    const typed = this.typed();
    this.endGesture();
    this.binding?.flush();
    const goods = { steps: this.histories.boards, relays: this.spaces.connections() }, saved = this.spaces.stop();
    this.clear();
    await saved;
    this.miss(typed);
    return goods;
  }

  /** Ends, paused as another tab took the boards from this one unasked. */
  async lose() {
    const typed = this.typed();
    await this.spaces.flushAll();
    this.miss(typed);
    this.clear();
  }

  /** The text of the card side being written. */
  private typed() {
    const { editing } = this.app.state, c = editing && R.card(this.app.model.board, editing.id);
    return (editing?.back ? c?.notes : c?.text) ?? "";
  }

  /** Keeps `typed` as `unsaved` if something wasn't saved. */
  private miss(typed: string) {
    if (this.spaces.groups().some((g) => g.saver.dirty || g.saver.failed)) this.unsaved = typed;
  }

  /** Ends, and has the page as it was before it opened any board. */
  private clear() {
    const { app } = this;
    putAway();
    app.ui.closeMenu();
    this.end();
    app.library = app.space = undefined;
    app.onSelect = () => {};
    app.others(new Map(), new Map());
    app.presence.show({ cursors: [], carets: [], people: [] });
    app.load({ cards: [], lanes: [] });
    document.body.dataset.screen = "opening";
    setDrawer(null);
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
  reopen(goods?: Goods, taken?: Promise<void>): Promise<Library> {
    if (!this.ended.signal.aborted) this.end();
    return Library.open(this.app, goods, taken);
  }

  /** Stops for good: saves, syncs and draws nothing more. */
  end() {
    this.keepPlace();
    this.spaces.pause();
    this.app.endEditing();
    this.session?.close();
    this.session = this.binding = null;
    const s = this.spaces;
    s.onLive = s.onRefused = s.onChange = s.onStatus = s.onSyncNote = s.onDirty = s.onSaveError = s.flushLocal = () => {};
    if (this.frame) cancelAnimationFrame(this.frame);
    clearTimeout(this.touchTimer);
    this.ended.abort();
  }

  /** The tab says the open board's name. */
  private nameTab() {
    document.title = this.id ? `${this.group!.store.title(this.id) || "Untitled"} – Breezy` : "Breezy";
  }

  changed(group: Group, boards: ReadonlySet<string>, remote: boolean) {
    if (this.id && group === this.group && boards.has(this.id)) {
      if (group.store.title(this.id) === null) this.close();
      else if (remote) {
        this.binding!.pull();
        // records pushed through the relay come with no status
        this.arrived();
      }
      this.nameTab();
    }
    this.pruneSteps();
    // after the list, as the edit it ends writes what was typed last
    if ([...boards].filter((b) => group.store.rescue(b)).length) this.app.tell("A board was deleted", `What was typed on it meanwhile is on a new board, “${KEPT}”.`);
    if (this.listShows) this.renderList();
    this.app.ui.updateSync();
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
  private get listShows() {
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
    const s = this.app.state;
    this.session = this.collab(group).open(id, this.app.model, this.binding, {
      caret: () => this.app.caret(),
      items: (start, board, mine, id) => floated(liveFields(start, board, mine, id), board, new Set([...s.held].filter((x) => mine.has(x))), s.float),
    });
    this.app.ui.updateSync();
    void group.engine.sync();
    this.updateLive();
    this.showPresence(true);
    this.nameTab();
    this.markOpen(true);
    this.enter();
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

  /** Keeps where the open board is, at camera `at`, if it moved, or opened at no kept place and shows something by now: as it is left, and
   * each second, as an app may be killed unasked. */
  private keepPlace(at: Cam = this.app.view.cam) {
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
    this.nameTab();
    this.enter();
  }

  /** A section per group; On this device only when it has boards or the device is in no space. */
  renderList() {
    const { spaces } = this;
    const shown = spaces.groups().filter((g) => g.space || !spaces.spaces.length || g.store.boards().length);
    // only when it reads otherwise: beside a board it is told of every edit, and a press on what is drawn anew is lost
    const says = JSON.stringify([this.invite, shown.map((g) => [g.key, g.name, g.store.boards().map((b) => [b.id, b.title])])]);
    if (says !== this.listed) document.querySelector(".boards-groups")!.replaceChildren(...this.renderInvite(), ...shown.map((g) => this.renderGroup(g)));
    this.listed = says;
    this.markOpen();
    this.renderStatus();
    this.renderPeople();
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
    if (!this.spaces.readOnly) void storage.save("invite", link);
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
      this.open(id);
    });
    const edit = document.createElement("button");
    edit.className = "edit";
    edit.setAttribute("aria-label", `Rename, move or delete ${title || "Untitled"}`);
    edit.innerHTML = MORE;
    this.attachMenu(li, edit, ".menu.board", () => {
      this.menuBoard = id;
      document.querySelector<HTMLElement>('[data-act="move-board"]')!.hidden = this.spaces.groups().length < 2;
    });
    li.dataset.board = id;
    const people = document.createElement("span");
    people.className = "people";
    li.append(open, people, edit);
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
      if (!document.hidden && (this.listShows || this.group === g)) g.live.connect();
      else if (document.hidden) this.collab(g).hidden();
      else g.live.close();
      const here = this.group === g;
      const board = here ? this.id : null;
      g.live.setPresence({ board, boards: board ? [board] : [], selection: here ? [...this.app.state.selection].sort() : [] });
    }
  }

  /** A live layer changed: its effects follow at the next frame, however many messages came meanwhile. */
  liveChanged() {
    this.binding?.held();
    this.liveDirty = true;
    this.animate();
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
    const key = JSON.stringify([[...seen], [...taken].map(([item, p]) => [item, p.device, p.name])]);
    const overlay = this.session?.overlay().size ?? 0;
    if (force || key !== this.presenceKey || overlay || this.overlaySize) {
      this.presenceKey = key;
      this.app.others(taken, seen);
      this.app.stay();
      if ([...s.selection].some((x) => s.taken.has(x))) this.app.select(s.selection);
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
      if (!this.live || !this.id) return;
      this.showPresence(false, true);
      if (this.live.animating(this.id)) this.animate();
    });
  }

  /** Asks the open board's space to hold `ids` for the gesture starting. */
  hold(ids: Iterable<string>) {
    this.session?.hold(ids);
  }

  edited() {
    this.session?.edited();
  }

  /** `g`'s Collab, made on first use. */
  collab(g: Group) {
    if (!this.collabs.has(g)) this.collabs.set(g, new Collab(g, this.holds));
    return this.collabs.get(g)!;
  }

  /** About once a second, each space's Collab tick. */
  tick() {
    this.keepPlace();
    for (const g of this.spaces.spaces) this.collab(g).tick();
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
    if (name) await this.spaces.setName(name);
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
    if (title && this.spaces.groups().includes(group)) this.open(group.store.createBoard(title));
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
    const open = this.id === id;
    this.settle(id);
    const moved = await this.spaces.move(id, target);
    if (moved && open && !this.id) {
      const place = this.left.place(id);
      if (place) this.left.keepPlace(moved, place);
      this.open(moved);
    }
    if (moved) return;
    await ask({ title: "Boards can’t be saved on this device", message: `“${title}” stays in “${group.name}”.`, cancel: null });
  }

  /** Writes what is still to be written of board `id`, open beside the list, before it goes from where it is. */
  private settle(id: string) {
    if (id !== this.id) return;
    this.app.endEditing();
    this.binding?.flush();
  }

  /** The ⋯ menu's lines: whether boards can be saved, and the open board's space status. */
  statusLines() {
    const unsaved = this.spaces.readOnly || this.spaces.saveFailed;
    return [...(unsaved ? ["Boards can’t be saved on this device"] : []), ...(this.group?.space ? statusLines(this.group.engine.status) : []), ...(this.group?.live?.directStatus() ? [this.group.live.directStatus()] : [])];
  }

  /** That the open board's server is out of reach, as the boards list says it; null while it is not. */
  unreached(): string | null {
    const s = this.group?.space ? this.group.engine.status : null;
    return s && unreached(s.state) ? statusLines(s)[0] : null;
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
    const g = this.spaces.newSpace(server, name);
    this.showList();
    this.reveal(g);
    await g.engine.sync();
  }

  /** Joins the space in `text`, a link opened or pasted, or asks for one; a link opened asks first. */
  async join(text?: string) {
    const opened = text !== undefined;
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
    const g = known ?? this.spaces.join(invite);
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
    const n = g.store.pending().length;
    const lost = n ? `, but ${n === 1 ? "1 change that hasn’t" : `${n} changes that haven’t`} reached the server yet ${n === 1 ? "is" : "are"} lost` : "";
    const sure = await ask({ title: `Leave “${g.name}”?`, message: `Its boards are removed from this device. Others in the space keep them${lost}.`, ok: null, danger: "Leave" });
    if (!sure?.danger) return;
    if (this.group === g) this.close();
    try {
      await this.spaces.leave(g);
    } finally {
      this.pruneSteps();
      this.renderList();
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
