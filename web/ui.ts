import * as R from "./rules.ts";
import { track } from "./press.ts";
import { closed, opened } from "./back.ts";
import { FirstKey } from "./first-key.ts";
import { tipped } from "./tips.ts";
import { Menus } from "./menu.ts";
import { byKeys } from "./focus.ts";
import { keepPressesFromSheets } from "./sheet.ts";
import { haptic } from "./haptics.ts";
import { phoneText } from "./text-size.ts";
import { animate } from "./motion.ts";
import { clampZoom } from "./view.ts";
import { composingKey } from "./ime.ts";
import { drawerWidth } from "./drawer.ts";
import type { App, Match } from "./app.ts";
import type { Board } from "./types.ts";

const KEYS_H = 44;
/** How long the sign's line stays, unless a press takes it away before. */
const KEPT_MS = 6000;
const MENUS: Partial<Record<string, string>> = { add: ".add .menu", more: ".menu.more", colours: ".colours .menu" };
const BAR = { type: "spring", visualDuration: 0.35, bounce: 0.15 };
const REST: Record<string, string | number> = { x: 0, y: 0, scale: 1, opacity: 1, filter: "blur(0px)" };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How long the lane beside the + may be behind a moving board, in ms. */
const LANE_MS = 100;

/** Shows or hides `el` the way iOS bars come and go: springing in from `enter`, and out to `from` before hiding. A promise
 * of its end where it moves. */
function swap(el: HTMLElement, show: boolean, from: Record<string, string | number>, enter = from) {
  if (show === !el.hidden && !el.dataset.leaving) return;
  if (reduced()) {
    el.hidden = !show;
    return;
  }
  if (show) {
    delete el.dataset.leaving;
    el.hidden = false;
    return animate(el, Object.fromEntries(Object.entries(enter).map(([k, v]) => [k, [v, REST[k]]])), BAR);
  } else {
    el.dataset.leaving = "1";
    return animate(el, from, { ...BAR, visualDuration: 0.25, bounce: 0 }).then(() => {
      if (!el.dataset.leaving) return;
      delete el.dataset.leaving;
      el.hidden = true;
    });
  }
}

/** The bars around the board: top, find, add and selection, and keyboard. */
export class UI {
  app: App;
  matches: Match[];
  index: number;
  /** With no match on show, how many come before the place the next step goes from. */
  after = 0;
  /** The button that keys opened Find from. */
  private finder: HTMLElement | null = null;
  $: <E extends HTMLElement = HTMLElement>(sel: string) => E;
  menus: Menus;
  /** Set while the bottom bar is shown again, until the change that did it is through. */
  returning = false;
  firstKey: FirstKey;
  zoom: number | undefined;
  zoomTimer: ReturnType<typeof setTimeout> | undefined;
  laneTimer: ReturnType<typeof setTimeout> | undefined;
  private keptTimer: ReturnType<typeof setTimeout> | undefined;
  /** How many new cards are out of view. */
  private away = 0;

  constructor(app: App) {
    this.app = app;
    this.matches = [];
    this.index = -1;
    this.$ = <E extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<E>(sel)!;
    this.menus = new Menus({ pick: (b) => (haptic(), this.act(b.dataset.act, b)), hover: haptic, place: (opener, menu) => this.placeMore(opener, menu) });
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-act]")) {
      tipped(b);
      const menu = MENUS[b.dataset.act!];
      if (menu) this.menus.attach(b, this.$(menu));
      track(b, { act: () => menu || this.act(b.dataset.act, b) });
      // and by keys, whose click says 0; a menu opens by its own
      if (!menu) b.addEventListener("click", (e) => e.detail || this.act(b.dataset.act, b));
    }
    // a finger leaves :hover on what it touched
    for (const type of ["pointerdown", "pointermove"] as const) addEventListener(type, (e) => document.body.toggleAttribute("data-touch", e.pointerType === "touch"), { capture: true, passive: true });
    // a finger's would bring up a keyboard, and on Android a mouse's keep it up, over half the board: Firefox there, with a
    // mouse, is no phone(), and inputmode="none" took the keyboard away in 13 of 14 cards only
    const android = /Android/.test(navigator.userAgent);
    this.firstKey = new FirstKey(() => app.chosen === "card" && !app.typing && !app.touching && !android && !this.phone() && this.$("#sheet").hidden && document.body.dataset.screen === "board", (text) => {
      app.writeOn();
      // as typed, for Undo
      if (app.typing === "card") document.execCommand("insertText", false, text);
    });
    // a press on a grey button, as one tap too many on undo, falls through to its bar and leaves the editor the keyboard
    this.$("#top").addEventListener("mousedown", (e) => e.preventDefault());
    keepPressesFromSheets();
    const sign = this.$(".offline");
    addEventListener("pointerdown", (e) => sign.contains(e.target as Node) || this.sayKept(""), { capture: true, passive: true });
    // and on Find's own glass, where its field is still to be clicked
    this.$("#find").addEventListener("mousedown", (e) => e.target === e.currentTarget && e.preventDefault());
    this.$("#find").addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !(e.target as Element).closest("button") || this.menuOpen()) return;
      e.preventDefault();
      // which would let go of the card found
      e.stopPropagation();
      this.closeFind(true);
    });
    const field = this.$<HTMLInputElement>("#find input");
    field.addEventListener("input", () => {
      this.$("#find .clear").hidden = !field.value;
      this.find(field.value);
    });
    field.addEventListener("keydown", (e) => {
      if (composingKey(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        return this.closeFind(true);
      }
      if (e.key !== "Enter") return;
      e.preventDefault();
      this.step(e.shiftKey ? -1 : 1);
    });
    new ResizeObserver(() => this.makeRoom()).observe(this.$("#unsaved"));
    const into = this.$("#into");
    new ResizeObserver(() => this.$("#to-new").style.setProperty("--into", `${into.offsetHeight}px`)).observe(into);
    visualViewport!.addEventListener("resize", () => {
      this.place();
      this.app.revealEditing();
      // the keyboard coming or going moves the middle of what is visible
      if (!this.$("#find").hidden && this.matches[this.index]) this.app.reveal(this.matches[this.index], true);
    });
    // iOS moves the visual viewport as the keyboard comes, at times with no resize after: what shows changed
    visualViewport!.addEventListener("scroll", () => {
      this.place();
      this.app.revealEditing();
    });
    for (const on of [window, visualViewport!]) for (const type of ["scroll", "resize"]) on.addEventListener(type, () => this.unscroll());
    // none of the boxes the board stands in should ever scroll: all that is drawn then lies off from where it is taken
    document.addEventListener("scroll", ({ target }) => {
      if (target instanceof Element && target.contains(this.$("#board")))
        this.app.flight.note("geometry", "scrolled", { box: target.id || target.localName, at: [target.scrollLeft, target.scrollTop].map(Math.round) });
    }, true);
    // the caret moved by keys or a click, which the board keeps in sight as it does typing
    document.addEventListener("selectionchange", () => this.app.revealEditing());
    this.update();
  }

  /** The ⋯ menu's status: the open board's space, and whether boards can be saved; and on the board the line that they
   * can't, and the sign while its server is out of reach. */
  updateSync() {
    const lib = this.app.library;
    if (!lib) return;
    this.sayBegin();
    this.sayUnsaved(lib.unsaved());
    const sign = this.$(".offline"), away = lib.unreached();
    sign.hidden = !away;
    if (away) sign.ariaLabel = away.says;
    const line = this.$("#kept");
    if (line.textContent && line.textContent !== away?.kept) this.sayKept(away?.kept ?? "");
    const status = this.$(".menu.more .status");
    const text = lib.statusLines().join("\n");
    if (text === status.textContent) return;
    status.textContent = text;
    status.hidden = !text;
  }

  /** Says on an empty board which it is and how to begin, until something is on it, the other's in the making too. */
  sayBegin() {
    const { model, view, library } = this.app, bare = (b: Board) => !b.cards.length && !b.lanes.length;
    const name = bare(model.board) && bare(view.shown()) ? library?.bare() ?? null : null, e = this.$("#begin");
    e.hidden = name === null;
    if (name === null) return;
    const how = this.phone() ? "Tap + for a card or a lane" : "Double-click for a card, or click + for a lane";
    [name, how].forEach((says, i) => e.children[i]!.textContent === says || (e.children[i]!.textContent = says));
  }

  /** `n` new cards are out of view. */
  sayNew(n: number) {
    this.away = n;
    this.placeNew();
  }

  /** Where the button that leads to them is; null while it is hidden. */
  get toNew(): DOMRect | null {
    const b = this.$("#to-new");
    return b.hidden || b.dataset.leaving ? null : b.getBoundingClientRect();
  }

  /** The button that leads to them, not while one writes, has something selected or looks for something, nor until the
   * board is back from the writing, as other cards are in view there: `Unseen` counts once it rests. */
  private placeNew() {
    const { app, away } = this, b = this.$("#to-new"), find = this.$("#find");
    const show = away > 0 && !app.typing && !app.back.due && !app.state.selection.size && (!!find.hidden || !!find.dataset.leaving);
    if (show && b.dataset.away !== String(away)) {
      b.dataset.away = String(away);
      b.firstElementChild!.textContent = `${away} new`;
      b.ariaLabel = `${away} new, show next new card`;
    }
    swap(b, show, { scale: 0.9, opacity: 0 });
  }

  /** Says under the sign what becomes of what is written while the server is out of reach; "" says nothing. */
  private sayKept(line: string) {
    clearTimeout(this.keptTimer);
    if (line) this.keptTimer = setTimeout(() => this.sayKept(""), KEPT_MS);
    this.$("#kept").textContent = line;
  }

  /** Says under the top bar that what is written isn't kept, for as long as it is so. */
  private sayUnsaved(why: { says: string; hint: string } | null) {
    const line = this.$("#unsaved"), text = why ? `${why.says}. ${why.hint}` : "";
    this.app.library!.askLeaving(!!why);
    if (line.textContent === text) return;
    line.replaceChildren(...(why ? [Object.assign(document.createElement("strong"), { textContent: `${why.says}.` }), Object.assign(document.createElement("span"), { textContent: ` ${why.hint}` })] : []));
    this.makeRoom();
    // not over the card being written
    this.app.revealEditing();
  }

  /** Has Find and the lines under the top bar begin below that line. */
  private makeRoom() {
    const line = this.$("#unsaved");
    document.body.style.setProperty("--unsaved", line.textContent && line.offsetHeight ? `${line.offsetHeight + 8}px` : "0px");
  }

  act(name: string | undefined, b?: HTMLElement) {
    const app = this.app;
    switch (name) {
      case "boards": return app.library?.toggleList();
      case "undo": return app.undo();
      case "redo": return app.redo();
      case "search": return this.openFind();
      case "kept": return this.sayKept(this.$("#kept").textContent ? "" : app.library?.unreached()?.kept ?? "");
      case "version": b!.textContent = b!.dataset.next ? `${b!.dataset.version}, ${b!.dataset.next} ready` : b!.dataset.version!; return;
      case "new-space": this.closeMenu(); return app.library?.newSpace();
      case "rename-space": this.closeMenu(); return app.library?.renameSpace();
      case "leave-space": this.closeMenu(); return app.library?.leaveSpace();
      case "join": this.closeMenu(); return app.library?.join();
      case "your-name": this.closeMenu(); return app.library?.askName();
      case "report": this.closeMenu(); return app.library?.reportProblem();
      case "looked-off": this.closeMenu(); return app.library?.lookedOff();
      case "share": this.closeMenu(); return app.library?.share();
      case "open-tab": this.closeMenu(); return app.library?.openTab();
      case "rename-board": this.closeMenu(); return app.library?.renameBoard();
      case "move-board": this.closeMenu(); return app.library?.moveBoard();
      case "delete-board": this.closeMenu(); return app.library?.deleteBoard();
      case "new-card": this.closeMenu(); return app.newCard(app.view.toWorld(app.view.centre()), "open");
      case "new-lane": this.closeMenu(); return app.newLane();
      case "colour": this.closeMenu(); return app.colour(Number(b!.dataset.colour));
      case "turn": {
        const [c] = app.selectedCards();
        return c && app.flip(app.state.turned === c.id ? null : c.id);
      }
      case "duplicate": return void (app.duplicateSelection().length && haptic());
      case "delete": return app.removeSelection();
      case "key-turn": return app.switchSide();
      case "key-done": return app.leaveEditing();
      case "next-new": return app.library?.unseen.next();
      case "prev": return this.step(-1);
      case "next": return this.step(1);
      case "close-find": return this.closeFind();
      case "clear-find": {
        const field = this.$<HTMLInputElement>("#find input");
        field.value = "";
        b!.hidden = true;
        field.focus();
        return this.find("");
      }
    }
  }

  update() {
    const app = this.app;
    const s = app.state;
    const cards = app.selectedCards();
    const lanes = app.selectedLanes();
    const typing = !!(s.editing || s.renaming);
    this.$<HTMLButtonElement>('[data-act="undo"]').disabled = !app.can("undo");
    this.$<HTMLButtonElement>('[data-act="redo"]').disabled = !app.can("redo");
    const bottom = this.$("#bottom");
    if (!typing && (bottom.hidden || bottom.dataset.leaving)) {
      this.returning = true;
      queueMicrotask(() => (this.returning = false));
    }
    // it comes back in place: a button still sliding left a quick tap to the card under it (#741)
    swap(bottom, !typing, { y: 120, opacity: 0 }, { y: 0, opacity: 0 });
    const selecting = cards.length + lanes.length > 0;
    // The + and the selection bar morph into one another, as iOS 26's glass does.
    const morph = { scale: 0.6, opacity: 0, filter: "blur(6px)" };
    // but not in a bar coming back, whose buttons take a finger where they rest
    const enter = (el: HTMLElement) => this.returning ? void (el.hidden = false) : swap(el, true, morph);
    if (selecting) {
      this.$("#bottom .add").hidden = true;
      enter(this.$("#bottom .selection"));
    } else {
      this.$("#bottom .selection").hidden = true;
      // it comes back with the lane as it is now
      if (this.$("#bottom .add").hidden) this.showLane();
      enter(this.$("#bottom .add"));
    }
    this.$(".colours").hidden = !cards.length;
    if (cards.length) this.$(".colours .swatch i").className = `c${cards[0].color}`;
    for (const b of document.querySelectorAll<HTMLElement>(".colours .menu button")) b.classList.toggle("on", Number(b.dataset.colour) === cards[0]?.color);
    if (!selecting && this.menus.menu === this.$(".colours .menu")) this.menus.close(true);
    const one = cards.length === 1 && !lanes.length ? cards[0] : null;
    this.$('[data-act="turn"]').hidden = !one;
    // each names the side the card would turn to
    this.$('[data-act="turn"]').setAttribute("aria-label", one && s.turned === one.id ? "Front" : "Notes");
    this.$('[data-act="key-turn"]').textContent = s.editing?.back ? "Front" : "Notes";
    this.$('[data-act="duplicate"]').hidden = !cards.length;
    this.$("#keys").hidden = !s.editing;
    this.placeNew();
    this.place();
    this.firstKey.settle();
  }

  /** While the zoom changes, but for a board opening at its own, a small capsule shows it, fading a second after it stops, as in Freeform. */
  updateZoom() {
    const z = Math.round(clampZoom(this.app.view.cam.zoom) * 100);
    if (z === this.zoom) return;
    const first = this.zoom === undefined;
    this.zoom = z;
    if (first || !this.app.view.ready) return;
    const level = this.$("#zoom-level");
    level.textContent = `${z} %`;
    swap(level, true, { opacity: 0, scale: 0.9 });
    clearTimeout(this.zoomTimer);
    this.zoomTimer = setTimeout(() => swap(level, false, { opacity: 0, scale: 0.9 }), 1000);
  }

  /** The board, its view or the bars changed, and maybe the lane a new card goes into: shown soon, not at each frame, and
   * not while there is no +, which comes back with it. */
  lanePassed() {
    if (!this.$("#bottom .add").hidden) this.laneTimer ??= setTimeout(() => this.showLane(), LANE_MS);
  }

  /** Says beside the + which lane a new card goes into; nothing where it goes into none. */
  private showLane() {
    clearTimeout(this.laneTimer);
    this.laneTimer = undefined;
    const into = this.$("#into"), name = into.querySelector("b")!, l = this.app.laneForPlus();
    const title = l && (l.title.trim() || "unnamed lane");
    if (into.hidden === !l && name.textContent === (title ?? "")) return;
    into.hidden = !l;
    name.textContent = title ?? "";
  }

  /** Puts the keyboard bar on the keyboard, the bars at the top of the screen at its top, and a sheet in what shows
   * above the keyboard, wherever iOS has moved the visual viewport: as the keyboard came, iOS scrolled the page, and the
   * top bar went off the screen with it; centred in the layout, Chrome on Android left a sheet's OK under the keyboard. */
  place() {
    const vv = visualViewport!;
    this.$("#keys").style.top = `${vv.offsetTop + vv.height - KEYS_H}px`;
    document.body.style.setProperty("--screen-top", `${vv.offsetTop}px`);
    document.body.style.setProperty("--screen-height", `${vv.height}px`);
    // a phone on its side with its keyboard: no room for all of a line
    document.body.toggleAttribute("data-low", vv.height < 360);
    Object.assign(this.$("#sheet").style, { top: `${vv.offsetTop}px`, height: `${vv.height}px`, bottom: "auto" });
    this.lanePassed();
  }

  /** Puts the page back at its start where nothing covers it and nothing is typed in: it has nothing to scroll for.
   * Turned to landscape and back, iOS's Home Screen app says it is scrolled by the status bar's 50 pt and draws it
   * unscrolled, the top bar 50 pt low and all else 50 pt below where a finger takes it (#692). Under a keyboard, up
   * or coming, the scroll is iOS's own, to the caret, and is drawn. */
  unscroll() {
    const vv = visualViewport!;
    if ((!scrollX && !scrollY) || vv.height < innerHeight - 1 || document.activeElement?.matches("input, textarea, [contenteditable]")) return;
    this.app.flight.note("decision", "unscroll", { page: [scrollX, scrollY].map(Math.round) });
    scrollTo(0, 0);
  }

  /** The part of the screen the board shows through: right of the drawer, below the bars, above the keyboard, the keys bar and the bottom bar. */
  area() {
    const vv = visualViewport!;
    // only those there: all are above 0 while iOS has the page scrolled up and not yet said so
    const above = Math.max(...[...document.querySelectorAll("#top, #unsaved:not(:empty), #find:not([hidden])")].map((e) => e.getBoundingClientRect().bottom));
    const bar = this.$("#bottom");
    // in the board's own frame, which the camera works in: with the keyboard up iOS scrolled the page, and the board,
    // fixed, went up with it in the page's coordinates, where the bars' rects and the screen are
    const origin = this.$("#board").getBoundingClientRect().top;
    const top = vv.pageTop - scrollY - origin;
    const visible = top + vv.height - (this.app.state.editing ? KEYS_H : 0);
    const bottom = bar.hidden ? visible : Math.min(visible, bar.getBoundingClientRect().top - origin);
    return { top: Math.max(above - origin, top), bottom, left: drawerWidth(), right: innerWidth };
  }

  /** A light tap on an iPhone or Android phone. */
  haptic() {
    haptic();
  }

  textSize() {
    return phoneText();
  }

  /** Whether fingers are the main pointer, as on a phone; a mouse or trackpad elsewhere, a laptop with a touchscreen too. */
  phone() {
    return matchMedia("(pointer: coarse)").matches;
  }

  menuOpen() {
    return this.menus.menu !== null;
  }

  closeMenu() {
    this.menus.close();
    this.$('[data-act="version"]').textContent = "Version";
  }

  /** More opens under the drawer's button where that asked for it, else at the window's right, as style.css has it. */
  private placeMore(opener: HTMLElement, menu: HTMLElement) {
    // the lane named as Card is offered is the one it goes into
    if (menu === this.$(MENUS.add!)) this.showLane();
    if (menu !== this.$(MENUS.more!)) return;
    const r = drawerWidth() && opener.closest("#boards") ? opener.getBoundingClientRect() : null;
    Object.assign(menu.style, r ? { top: `${r.bottom + 6}px`, left: "12px", right: "auto", transformOrigin: `${r.x + r.width / 2 - 12}px 0` } : { top: "", left: "", right: "", transformOrigin: "" });
  }

  /** Opens the find bar, with `text` to find if given. */
  openFind(text?: string) {
    this.closeMenu();
    opened("find", () => this.closeFind());
    // it lowers the middle of what shows, once it has come
    void swap(this.$("#find"), true, { y: -24, opacity: 0, scale: 0.96 })?.then(() => this.lanePassed());
    if (!this.$("#find").contains(document.activeElement)) this.finder = byKeys();
    const field = this.$<HTMLInputElement>("#find input");
    if (text !== undefined) {
      field.value = text;
      this.$("#find .clear").hidden = !text;
    }
    this.placeNew();
    field.focus();
    field.select();
    this.find(field.value);
  }

  /** ⌘G: the next match, opening the bar on the last search when it is closed. */
  findStep(d: number) {
    if (this.$("#find").hidden) return this.openFind();
    this.step(d);
  }

  closeFind(select = false) {
    closed("find");
    void swap(this.$("#find"), false, { y: -24, opacity: 0, scale: 0.96 })?.then(() => this.lanePassed());
    const at = document.activeElement as HTMLElement | null, had = this.$("#find").contains(at);
    if (had) at!.blur();
    this.matches = [];
    this.sayNone("");
    this.app.endFind(select);
    // the keys are for a card it selected
    if (had && !this.app.chosen) this.finder?.focus();
    this.finder = null;
    this.placeNew();
  }

  find(q: string) {
    this.marking(q);
    this.matches = R.search(this.app.model.board, q);
    this.index = -1;
    this.after = 0;
    this.say(q);
    if (this.matches.length) return this.step(1);
    this.app.unfind();
  }

  /** The board changed: the matches follow it, while neither the view goes nor a card turns. The match on show stays
   * the current one while it matches. */
  refind() {
    const bar = this.$("#find"), { model, state, view } = this.app;
    // not at each step of a drag: its end is a change too
    if (bar.hidden || bar.dataset.leaving || (model.inGesture && !state.editing && !state.renaming)) return;
    const q = this.$<HTMLInputElement>("#find input").value;
    const was = this.matches, shown = was[this.index], at = shown ? this.index : this.after;
    this.marking(q);
    this.matches = R.search(model.board, q);
    // the same place on that side, or its last where one of them is gone
    const where = (m: Match) => {
      const same = this.matches.filter((n) => n.id === m.id && n.side === m.side);
      const n = same[Math.min(m.nth ?? 0, same.length - 1)];
      return n ? this.matches.indexOf(n) : -1;
    };
    this.index = shown ? where(shown) : -1;
    if (this.index >= 0 && state.found) state.hit = this.matches[this.index]!;
    if (this.index < 0) {
      this.after = 0;
      for (let i = at - 1; i >= 0 && !this.after; i--) this.after = where(was[i]!) + 1;
      if (shown) {
        state.found = null;
        view.invalidate();
      }
    }
    this.say(q);
  }

  private marking(q: string) {
    this.app.state.query = R.folded(q.trim());
    this.app.view.invalidate();
  }

  /** The count, the line that nothing has `q`, and the arrows. */
  private say(q: string) {
    const n = this.matches.length;
    this.$("#find .count").textContent = !q.trim() ? "" : this.index < 0 ? `${n}` : `${this.index + 1}/${n}`;
    this.sayNone(n ? "" : q.trim());
    for (const act of ["prev", "next"]) this.$<HTMLButtonElement>(`#find [data-act="${act}"]`).disabled = !n;
  }

  /** Says below the bar that nothing has `q`; "" says nothing. */
  private sayNone(q: string) {
    const typed = Object.assign(document.createElement("span"), { textContent: q });
    this.$("#find-none").replaceChildren(...(q ? ["No card or lane on this board has “", typed, "”."] : []));
  }

  step(d: number) {
    const n = this.matches.length;
    if (!n) return;
    const from = this.index >= 0 ? this.index : d > 0 ? this.after - 1 : this.after;
    this.index = (from + d + n) % n;
    this.$("#find .count").textContent = `${this.index + 1}/${n}`;
    this.app.reveal(this.matches[this.index]);
  }
}
