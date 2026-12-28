// Web devices in the hub's process, answering the same commands as breezy-sim: each is the web app's Spaces, model,
// binding and Collab with its I/O carried by the hub, on virtual time.
import * as V from "./virtual.ts";
import { Spaces } from "../../web/sync/spaces.ts";
import { GestureHolds } from "../../web/sync/gesture-holds.ts";
import { Collab } from "../../web/sync/collab.ts";
import { App } from "../../web/app.ts";
import { Mouse } from "../../web/mouse.ts";
import { Gestures, HOLD_MS } from "../../web/gestures.ts";
import { command, perform } from "../../web/keys.ts";
import { clipText, pasted } from "../../web/clip.ts";
import { DESKTOP, FakeView, fakeHeight, fakePorts, type Screen } from "../../web/test/fakes.ts";
import type { Person } from "../../web/presence.ts";
import { Histories, type Model } from "../../web/model.ts";
import { Binding } from "../../web/binding.ts";
import * as R from "../../web/rules.ts";
import type { Board, Clip } from "../../web/types.ts";
import { encode, decode } from "../../web/sync/base64.ts";
import { planted } from "../../web/sync/plant.ts";
import { TEXTS, type Side } from "../../web/sync/merge.ts";
import type { Ice, LinkState, PeerTransport } from "../../web/sync/direct.ts";
import type { Command, DeviceCommand, Event, Me, News, Op, Pointer, Reply, Snapshot, Target } from "./hub.ts";
import type { Sight } from "./account.ts";

type Group = Spaces["spaces"][number];
type Session = ReturnType<Collab["open"]>;
type Payload<E> = E extends unknown ? Omit<E, "dev"> : never;

/** Card heights as both device kinds measure them here: restacking stays local, so they need only be stable. */
export const heightOf = (text: string | null | undefined) => fakeHeight(text ?? undefined);

const bytesOf = (data: Uint8Array | ArrayBuffer) => (data instanceof Uint8Array ? data : new Uint8Array(data));

class Socket {
  declare device: WebDevice;
  declare sock: number;
  declare url: string;
  declare readyState: 0 | 1 | 2 | 3;
  declare binaryType: BinaryType;
  declare onopen: ((e: object) => void) | null;
  declare onmessage: ((e: { data: string | ArrayBuffer }) => void) | null;
  declare onclose: ((e: { code: number }) => void) | null;

  constructor(device: WebDevice, sock: number, url: string) {
    Object.assign(this, { device, sock, url, readyState: 0, binaryType: "blob", onopen: null, onmessage: null, onclose: null });
  }

  send(data: Parameters<WebSocket["send"]>[0]) {
    if (this.readyState !== 1) return;
    this.device.emit(typeof data === "string" ? { ev: "ws-send", sock: this.sock, text: data } : { ev: "ws-send", sock: this.sock, bytes: encode(bytesOf(data as Uint8Array | ArrayBuffer)) });
  }

  close() {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.device.emit({ ev: "ws-close", sock: this.sock });
  }
}

/** Direct's transport, with the channels the hub simulates. */
class Peer implements PeerTransport {
  device: WebDevice;
  open: Set<string>;
  calls: Map<number, unknown>;
  onCandidate: PeerTransport["onCandidate"];
  onState: PeerTransport["onState"];
  onMessage: PeerTransport["onMessage"];

  constructor(device: WebDevice) {
    this.device = device;
    this.open = new Set();
    this.calls = new Map();
    this.onCandidate = () => {};
    this.onState = () => {};
    this.onMessage = () => {};
  }

  call<T>(ev: "peer-offer" | "peer-answer" | "peer-accept", peer: string, extra: { restart?: boolean; sdp?: string }) {
    const call = ++this.device.calls;
    this.device.emit({ ev, peer, call, ...extra });
    return new Promise<T>((resolve) => this.device.peerCalls.set(call, resolve as (v: unknown) => void));
  }

  create(peer: string) {
    this.open.delete(peer);
    this.device.emit({ ev: "peer-create", peer });
  }

  offer(peer: string, restart: boolean) {
    return this.call<string>("peer-offer", peer, { restart: !!restart });
  }

  answer(peer: string, sdp: string) {
    return this.call<string>("peer-answer", peer, { sdp });
  }

  async accept(peer: string, sdp: string) {
    await this.call("peer-accept", peer, { sdp });
  }

  add(peer: string, candidate: Ice) {
    this.device.emit({ ev: "peer-add", peer, candidate });
  }

  send(peer: string, text: string) {
    if (!this.open.has(peer)) return false;
    this.device.emit({ ev: "peer-send", peer, text });
    return true;
  }

  sendBytes(peer: string, bytes: Uint8Array<ArrayBuffer>) {
    if (!this.open.has(peer)) return false;
    this.device.emit({ ev: "peer-send", peer, bytes: encode(bytesOf(bytes)) });
    return true;
  }

  close(peer: string) {
    this.open.delete(peer);
    this.device.emit({ ev: "peer-close", peer });
  }
}

class WebDevice {
  index: number;
  ctx: V.Context;
  out: Event[];
  requests: Map<number, { resolve: (r: Response) => void; reject: (e: unknown) => void; done: () => void }>;
  sockets: Map<number, Socket>;
  peerCalls: Map<number, (v: unknown) => void>;
  calls: number;
  nextReq: number;
  nextSock: number;
  visible: boolean;
  peer: Peer | null;
  open: { id: string; app: App; model: Model; binding: Binding; session: Session; mouse: Mouse; gestures: Gestures } | null;
  holds: GestureHolds;
  /** Each board's undo steps, which outlast its being closed, as web/library.ts keeps them. */
  histories = new Histories();
  declare spaces: Spaces;
  declare collabOf: Group | undefined;
  declare _collab: Collab;
  /** Where the fuzzer's press went down. */
  pressedAt: { x: number; y: number } | null = null;
  /** What ⌘C or ⌘X last took: text, and the cards when from the board. */
  clip: { text: string; cards: Clip | null } | null = null;
  /** The time a mouse event carries, which tells a double-click from two clicks. */
  clicks = 0;
  merges = 0;
  /** The records it had as deleted: none of them is news. */
  gone = new Set<string>();
  /** Each side of a card as last looked through here, and as it was when this device last wrote it or first had it: by
   * its own account, to hold the store's to. */
  last = new Map<string, string>();
  had = new Map<string, string>();
  /** The texts it wrote, and those that came to it by its name though it never did. */
  wrote = new Set<string>();
  misnamed: string[] = [];
  /** Its screen: a desktop's, or a phone's that a scenario asks for. */
  screen: Screen = DESKTOP;

  constructor(index: number, me: Me, seed: number) {
    this.index = index;
    this.ctx = new V.Context(index, seed);
    this.out = [];
    this.requests = new Map();
    this.sockets = new Map();
    this.peerCalls = new Map();
    this.calls = 0;
    this.nextReq = 0;
    this.nextSock = 0;
    this.visible = true;
    this.peer = null;
    this.open = null;
    this.holds = new GestureHolds();
    const storage = { loadAll: async () => ({}), save: async () => {}, remove: async () => {} };
    V.run(this.ctx, () => {
      this.spaces = new Spaces(storage, { me }, {
        socket: (url: string) => {
          const s = new Socket(this, ++this.nextSock, url);
          this.sockets.set(s.sock, s);
          this.emit({ ev: "ws-connect", sock: s.sock, url });
          return s;
        },
        peerTransport: () => (this.peer = new Peer(this)),
      });
      this.spaces.onLive = () => {
        this.open?.binding.held();
        this.open?.app.stay();
        this.updateLive();
      };
      this.spaces.onRefused = (_, ids) => this.open?.app.refused(ids);
      this.spaces.onChange = (g, boards, remote) => {
        this.noteTexts(g, remote);
        if (this.open && g === this.group && boards.has(this.open.id)) {
          if (g.store.title(this.open.id) === null) this.close();
          else if (remote) this.open.binding.pull();
        }
        this.markGone(g);
        // as web/library.ts: what was typed on a board deleted elsewhere goes to one of its own
        for (const b of boards) g.store.rescue(b);
        if (remote && planted("lost-card")) this.lose(g);
        this.histories.prune((id) => this.spaces.groupOf(id) !== null);
      };
      this.spaces.flushLocal = () => this.open?.binding.flush();
      setInterval(() => this.collab?.tick(), 1000);
      setInterval(() => this.spaces.syncAll({ polling: true }), 5000);
    });
  }

  /** The plant `lost-card`: from the 20th merge on, one card with words goes with it, as if deleted, on every device alike. */
  lose(g: Group) {
    const [id] = Object.entries(g.store.current()).find(([, r]) => r.kind === "card" && !r.deleted && r.text) ?? [];
    if (this.index === 0 && id && ++this.merges === 20) g.store.apply({ [id]: { deleted: "card" } });
  }

  emit(e: Payload<Event>) {
    this.out.push({ ...e, dev: this.index });
  }

  get group() {
    return this.spaces.spaces[0] ?? null;
  }

  markGone(g: Group) {
    const { records } = g.store.state;
    for (const id in records) if (records[id].current.deleted === true) this.gone.add(id);
  }

  /** Notes what a change here, or a `remote` one, left on each side of each card. */
  noteTexts(g: Group, remote: boolean) {
    const { records, first } = g.store.state;
    for (const [id, { current: r }] of Object.entries(records)) for (const side of r.kind === "card" ? TEXTS : []) {
      const key = `${id} ${side}`, was = this.last.get(key), text = String(r[side] ?? "").trimEnd(), mine = r[`${side}By`] === this.spaces.me.name;
      if (r.deleted === true) {
        this.last.delete(key);
        this.had.delete(key);
        continue;
      }
      this.last.set(key, text);
      // one kept here over another's counts as written here
      if (was === text ? mine : !remote) this.wrote.add(`${key} ${text}`);
      else if (mine && !this.wrote.has(`${key} ${text}`)) this.misnamed.push(`${key} ${text}`);
      if (mine || was === undefined || first || (was !== text && !remote)) this.had.set(key, text);
    }
  }

  /** Has what a pull brings looked through too, as a marker for a card it never had changes no board. */
  noteGone(g: Group) {
    const pulled = g.engine.onPulled;
    g.engine.onPulled = (cursor) => {
      this.markGone(g);
      pulled(cursor);
    };
  }

  /** What it keeps as new and as changed, but for what a deleted board left behind; what it had as deleted; and which sides
   * have another text by another than when it last wrote or first had them. */
  news(): News {
    const g = this.group;
    if (!g) return { unseen: [], gone: [], changed: [], due: [], misnamed: [] };
    const { unseen, changed, records } = g.store.state;
    const left = (id: string) => records[id]?.current.kind === "card" && records[id].current.deleted !== true && g.store.title(records[id].current.board!) === null;
    const due = [...this.last].filter(([key, text]) => {
      const [id, side] = key.split(" ") as [string, Side];
      const by = records[id].current[`${side}By`];
      // by nobody where an undo brought back a card from before anyone wrote there, unaware of what was written since
      return !unseen[id] && !left(id) && text !== this.had.get(key) && by !== undefined && by !== this.spaces.me.name;
    }).map(([key]) => key);
    return {
      unseen: Object.keys(unseen).filter((id) => !left(id)), gone: [...this.gone],
      changed: Object.entries(changed).filter(([id]) => !left(id)).flatMap(([id, sides]) => Object.keys(sides).map((side) => `${id} ${side}`)), due, misnamed: this.misnamed,
    };
  }

  /** What the hub's `fetch` does for this device: the request goes out, its answer comes with an `http` command. */
  fetch(url: string | URL | Request, init: RequestInit = {}) {
    this.ctx.online = true;
    const req = ++this.nextReq;
    const body = init.body == null ? null : encode(typeof init.body === "string" ? new TextEncoder().encode(init.body) : bytesOf(init.body as Uint8Array | ArrayBuffer));
    this.emit({ ev: "http", req, method: init.method ?? "GET", url: String(url), headers: (init.headers ?? {}) as Record<string, string>, body });
    return new Promise<Response>((resolve, reject) => {
      const signal = init.signal;
      const abort = () => {
        if (!this.requests.delete(req)) return;
        this.emit({ ev: "http-cancel", req });
        reject(new DOMException("aborted", "AbortError"));
      };
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort);
      this.requests.set(req, { resolve, reject, done: () => signal?.removeEventListener("abort", abort) });
    });
  }

  updateLive() {
    const g = this.group;
    if (!g?.live) return;
    if (this.visible) g.live.connect();
    else this.collab!.hidden();
    const board = this.open?.id ?? null;
    g.live.setPresence({ board, boards: board ? [board] : [], selection: [] });
  }

  get collab() {
    const g = this.group;
    if (!g) return null;
    if (this.collabOf !== g) {
      this.collabOf = g;
      this._collab = new Collab(g, this.holds);
    }
    return this._collab;
  }

  taken() {
    return this.group?.live?.taken() ?? new Set();
  }

  restack(b: Board) {
    R.gravity(b, (id) => heightOf(R.card(b, id)?.text), this.open?.model.beside);
  }

  openBoard(id: string | null | undefined) {
    this.close();
    const g = this.group;
    if (!g || id == null || g.store.title(id) === null) return;
    const b = g.store.board(id);
    this.restack(b);
    // the app's core, drawn by fakes: input goes through it as in a browser, and it opens the board as web/library.ts
    // does the first time, an empty one at ×0.75, but goes to no cards the first sync brings
    const app = new App({ cards: [], lanes: [] }, fakePorts);
    (app.view as FakeView).screen = this.screen;
    app.load(b, null, this.histories.of(id));
    const model = app.model;
    const binding = new Binding(g.store, model, id, (x) => this.restack(x));
    binding.taken = () => g.live?.taken() ?? new Set();
    const session = this.collab!.open(id, model, binding);
    app.overlay = () => session.overlay();
    app.space = { hold: (ids) => session.hold(new Set(ids)), edited: () => session.edited() };
    const drawn = model.onChange;
    model.onChange = () => {
      drawn();
      binding.changed();
      session.edited();
    };
    binding.editing = () => app.state.editing?.id ?? null;
    binding.blocked = (b, kept) => app.blocked(b, kept);
    binding.under = (was, began) => app.follow(was, began);
    this.open = { id, app, model, binding, session, mouse: new Mouse(app), gestures: new Gestures(app.input) };
    this.updateLive();
    g.engine.sync();
  }

  close() {
    if (!this.open) return;
    this.open.binding.flush();
    this.open.session.close();
    this.open = null;
    this.pressedAt = null;
    this.updateLive();
  }

  /** `count` of the open board's items of `kind`, from item `n` on, in id order. */
  items(kind: "cards" | "lanes", n: number, count = 1) {
    const ids = this.open!.model.board[kind].map((x) => x.id).sort();
    if (!ids.length) return [];
    return Array.from({ length: Math.min(count, ids.length) }, (_, i) => ids[(n + i) % ids.length]);
  }

  /** Whether card or lane `id` is on the screen: another's live delete takes it off before the board loses it, and a
   * person taps only what is there. */
  drawn(id: string) {
    const b = this.open!.app.view.shown();
    return !!(R.card(b, id) || R.lane(b, id));
  }

  op(o: Op) {
    const g = this.group;
    const m = this.open?.model;
    switch (o.op) {
      case "newSpace": {
        const ng = this.spaces.newSpace(o.server, o.name);
        this.noteGone(ng);
        ng.engine.sync();
        return { invite: ng.store.invite };
      }
      case "join": {
        const jg = this.spaces.join(o.invite);
        this.noteGone(jg);
        jg.engine.sync();
        return null;
      }
      case "createBoard":
        return { board: g.store.createBoard(o.title) };
      case "deleteBoard":
        g.store.deleteBoard(o.board);
        return null;
      case "open":
        this.openBoard(o.board);
        return { opened: this.open !== null };
      case "show":
        this.visible = o.visible;
        // as web/field.ts ends an edit once its page is hidden
        if (!o.visible) (this.open?.app.view as FakeView | undefined)?.focused?.on?.done();
        this.updateLive();
        if (o.visible) this.spaces.retryAll();
        return null;
      case "retry":
        return this.spaces.retryAll(o.changed);
      case "resync":
        g?.engine.reset();
        g?.engine.sync();
        return null;
    }
    if (!m) return null;
    switch (o.op) {
      case "cursor":
        return g?.live?.sendCursor(this.open!.id, o.x, o.y);
      case "addCard":
      case "addLane": {
        let id = "";
        m.perform(o.op === "addCard" ? "New Card" : "New Lane", (b) => (id = (o.op === "addCard" ? R.addCard : R.addLane)(b, o.x, o.y)));
        return { id };
      }
      case "color":
        return m.perform("Colour", (b) => R.setColor(b, new Set(this.items("cards", o.n, o.count)), o.color));
      case "delete":
        return m.perform("Delete", (b) => R.remove(b, new Set(this.items("cards", o.n, o.count))));
      case "type": {
        // as a person edits through the app: the side wanted turned up, its text typed over, then finished
        const [id] = this.items("cards", o.n);
        const a = this.open!.app;
        if (!id || m.inGesture || !this.drawn(id)) return null;
        this.noteTaken();
        a.turn(o.back ? id : null);
        a.beginEdit(id);
        return this.typeAndFinish(o.text);
      }
      case "newCard": {
        // as a double-click makes one: its top left where the pointer is, typed into, then finished
        if (m.inGesture) return null;
        this.noteTaken();
        this.open!.app.newCard({ x: o.x, y: o.y }, "corner");
        return this.typeAndFinish(o.text);
      }
      case "edit": {
        const a = this.open!.app;
        if (!a.state.editing) {
          const [id] = this.items("cards", o.n);
          if (!id || m.inGesture || !this.drawn(id)) return null;
          this.noteTaken();
          a.beginEdit(id);
        }
        return a.state.editing ? (a.view as FakeView).focused!.type(o.text) : null;
      }
      case "done":
        return this.open!.app.state.editing ? this.finish() : null;
      case "laneTitle": {
        // as a person renames one through the app: its title typed over, then Return
        const [lid] = this.items("lanes", o.n);
        if (!lid || m.inGesture || !this.drawn(lid)) return null;
        const a = this.open!.app;
        this.noteTaken();
        a.beginRename(lid);
        const f = (a.view as FakeView).focused;
        if (a.state.renaming !== lid || !f) return null;
        f.key("a", true);
        f.type(o.text);
        f.key("Enter", false);
        return null;
      }
      case "resize": {
        const [lid] = this.items("lanes", o.n);
        if (!lid || m.inGesture || this.taken().has(lid)) return null;
        const l = R.lane(m.board, lid)!;
        // with the cards it has, as the app's drag of its corner takes them along
        const carried = R.carry(m.board, lid, l.w, (id) => heightOf(R.card(m.board, id)?.text), this.taken());
        m.begin();
        this.open!.session.hold(new Set([lid, ...carried.cards.map((c) => c.id)]));
        m.update((b) => R.resizeLane(b, lid, l.w + o.dw, l.h + o.dh, [], carried));
        m.end("Resize Lane");
        return null;
      }
      case "click": {
        const p = this.spot(o.target, o.n);
        if (!p || m.inGesture) return null;
        this.pointer({ phase: "down", ...p, shift: o.shift });
        return this.pointer({ phase: "up", ...p });
      }
      case "press": {
        // as a mouse does it: the press goes where the item is drawn on the screen, and the app decides what it hits; at
        // its place on the board it missed the item wherever the camera had moved, and 4 of 5 drags moved nothing
        if (m.inGesture) return null;
        const o0 = this.open!;
        const b = m.board;
        let p: { x: number; y: number };
        if (o.empty) {
          const s = this.spot("empty", o.n);
          if (!s) return null;
          p = s;
        } else if (o.lane) {
          const [lid] = this.items("lanes", o.n);
          const l = lid && R.lane(b, lid);
          if (!l) return null;
          p = o0.app.view.toScreen({ x: l.x + R.GRID, y: l.y + R.GRID });
        } else {
          const ids = this.items("cards", o.n, o.count);
          const c = ids[0] && R.card(b, ids[0]);
          if (!c) return null;
          o0.app.select(ids);
          const r = o0.app.view.rectOf(c);
          p = o0.app.view.toScreen({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
        }
        this.pressedAt = p;
        return this.pointer({ phase: "down", ...p });
      }
      case "drag": {
        const p = this.pressedAt;
        return p ? this.pointer({ phase: "move", x: p.x + o.dx, y: p.y + o.dy }) : null;
      }
      case "release":
      case "cancel": {
        const p = this.pressedAt;
        this.pressedAt = null;
        return this.pointer({ phase: o.op === "release" ? "up" : "cancel", x: p?.x ?? 0, y: p?.y ?? 0 });
      }
      case "pointer":
        return this.pointer(o);
      case "text": {
        const f = (this.open!.app.view as FakeView).focused;
        if (!f) throw new Error("nothing has the keyboard");
        return f.type(o.text);
      }
      case "colour":
        return this.open!.app.colour(o.color);
      case "key": {
        // as main.ts hands a key to the app, on a Mac
        const a = this.open!.app;
        // the page has heard what others hold before a key comes
        this.noteTaken();
        const f = (a.view as FakeView).focused;
        if (o.meta && (o.key === "c" || o.key === "x" || o.key === "v")) {
          // the field with the keyboard copies and pastes its text, as the focused element does in a browser; the board,
          // the cards as cards and as their fronts
          if (f && o.key === "v") this.clip && f.type(this.clip.text);
          else if (f) {
            const text = f.copy(o.key === "x");
            if (text !== null) this.clip = { text, cards: null };
          }
          else if (o.key === "v") {
            // a field's text is one card's, as main.ts has it
            const p = this.clip && (this.clip.cards ?? pasted("", this.clip.text)), centre = { x: DESKTOP.w / 2, y: DESKTOP.h / 2 };
            if (typeof p === "string") a.pasteText(p, centre);
            else if (p) a.paste(p, centre);
          }
          else {
            const c = o.key === "c" ? a.copySelection() : a.cutSelection();
            if (c) this.clip = { text: clipText(c), cards: c };
          }
          return null;
        }
        // the field with the keyboard takes its keys first, as the focused element does in a browser
        if (f?.key(o.key, !!o.meta)) return null;
        const e = { key: o.key, code: o.key === "0" ? "Digit0" : "", metaKey: !!o.meta, shiftKey: !!o.shift, ctrlKey: false, altKey: false, isComposing: false, keyCode: 0 };
        const cmd = command(e, { mac: true, typing: a.typing, chosen: a.chosen });
        return cmd && perform(a, cmd, this.open!.mouse);
      }
      case "undo":
        return m.undo();
      case "redo":
        return m.redo();
    }
    throw new Error(`unknown op ${o.op}`);
  }

  /** A screen point for `target`, as breezy-sim's `spot` finds one; null when there is none. */
  spot(target: Target, n: number): { x: number; y: number } | null {
    const a = this.open!.app, b = a.model.board, v = a.view;
    if (target === "card") {
      const [id] = this.items("cards", n);
      const c = id && R.card(b, id);
      if (!c) return null;
      const r = v.rectOf(c);
      return v.toScreen({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    }
    if (target === "header" || target === "corner") {
      const [id] = this.items("lanes", n);
      const l = id && R.lane(b, id);
      if (!l) return null;
      return v.toScreen(target === "header" ? { x: l.x + l.w / 2, y: l.y + 12 } : { x: l.x + l.w - 6, y: l.y + l.h - 6 });
    }
    // a grid of points from the `n`th on, the first that hits nothing
    for (let i = 0; i < 400; i++) {
      const k = (n + i) % 400;
      const w = { x: (k % 20) * 60 + 30, y: Math.floor(k / 20) * 40 + 20 };
      if (a.input.hit(v.toScreen(w), false).kind === "empty") return v.toScreen(w);
    }
    return null;
  }

  /** What others hold, as library.ts gives it to the app. */
  noteTaken() {
    const live = this.group?.live;
    const a = this.open!.app;
    a.others(new Map<string, Person>([...(live?.taken() ?? [])].map((id) => [id, live!.holderOf(id)!])), a.state.seen);
  }

  /** Types `text` key by key over what the field with the keyboard holds, then ends the edit; nothing when no edit began. */
  typeAndFinish(text: string) {
    const a = this.open!.app;
    const f = (a.view as FakeView).focused;
    if (!a.state.editing || !f) return null;
    f.value = "";
    f.type(text);
    return this.finish();
  }

  /** Ends the edit as Done on a phone's keys bar does, which deselects the card after a finger and before the first mouse press (#610). */
  finish() {
    this.open!.app.leaveEditing();
    return null;
  }

  /** A mouse or finger event at screen point (x, y), as main.ts hands it to the app. */
  pointer(e: Omit<Pointer, "op">) {
    const o = this.open;
    if (!o) return null;
    this.noteTaken();
    const p = { x: e.x, y: e.y };
    const t = performance.now();
    if (e.kind === "touch") {
      const id = e.finger ?? 0;
      if (e.phase === "down") {
        o.app.touching = true;
        o.app.input.touchStart(p);
        o.gestures.down(id, p.x, p.y, t);
        setTimeout(() => this.open?.gestures.tick(performance.now()), HOLD_MS + 10);
        return null;
      }
      if (e.phase === "move") return o.gestures.move(id, p.x, p.y, t);
      if (e.phase === "up") return o.gestures.up(id, p.x, p.y, t);
      return o.gestures.cancel(id);
    }
    o.app.touching = false;
    if (e.phase === "down") {
      // a second click comes at once, a first long after the last
      this.clicks += e.clicks === 2 ? 1 : 10_000;
      return o.mouse.down({ ...p, shiftKey: !!e.shift, altKey: !!e.option }, this.clicks);
    }
    if (e.phase === "move") return o.mouse.move(p);
    if (e.phase === "up") return o.mouse.up(p);
    return o.mouse.cancel();
  }

  scene() {
    return this.open ? (this.open.app.view as FakeView).scene() : null;
  }

  sightCards(): Sight | null {
    const o = this.open;
    return o && { board: o.id, cards: o.model.board.cards.map((c) => ({ id: c.id, text: c.text, notes: c.notes ?? "" })), selection: [...o.app.state.selection] };
  }

  handle(c: DeviceCommand) {
    switch (c.cmd) {
      case "op":
        return this.op(c.op);
      case "fire":
        return V.fire(this.ctx);
      case "http": {
        const r = this.requests.get(c.req);
        if (!r) return;
        this.requests.delete(c.req);
        r.done();
        // HttpTransport tells offline from unreachable by navigator.onLine, read as it catches
        this.ctx.online = c.error !== "offline";
        if (c.error) return r.reject(new TypeError(`fetch failed: ${c.error}`));
        return r.resolve(new Response(c.body ? decode(c.body) : null, { status: c.status }));
      }
      case "ws-open": {
        const s = this.sockets.get(c.sock);
        if (!s || s.readyState !== 0) return;
        s.readyState = 1;
        return s.onopen?.({});
      }
      case "ws-msg": {
        const s = this.sockets.get(c.sock);
        if (!s || s.readyState !== 1) return;
        return s.onmessage?.({ data: c.text ?? decode(c.bytes)!.buffer });
      }
      case "ws-close": {
        const s = this.sockets.get(c.sock);
        if (!s || s.readyState === 3) return;
        s.readyState = 3;
        this.sockets.delete(c.sock);
        return s.onclose?.({ code: c.code });
      }
      case "peer-done": {
        const resolve = this.peerCalls.get(c.call);
        this.peerCalls.delete(c.call);
        return resolve?.(c.value);
      }
      case "peer-state":
        if (!this.peer) return;
        if (c.state === "open") this.peer.open.add(c.peer);
        else this.peer.open.delete(c.peer);
        return this.peer.onState(c.peer, c.state);
      case "peer-msg":
        return this.peer?.open.has(c.peer) && this.peer.onMessage(c.peer, c.text ?? decode(c.bytes)!);
      case "peer-candidate":
        return this.peer?.onCandidate(c.peer, c.candidate);
      case "state":
        return this.snapshot();
      case "news":
        return this.news();
      case "scene":
        return this.scene();
      case "sight-cards":
        return this.sightCards();
      case "screen":
        this.screen = c.screen;
        if (this.open) (this.open.app.view as FakeView).screen = c.screen;
        return null;
      case "sight":
        return this.open ? (this.open.app.view as FakeView).sight() : null;
      case "still":
        return !this.open || (this.open.app.view as FakeView).still();
      case "camera":
        this.open?.app.view.setCamera(c.cam);
        return null;
      case "flight":
        return this.open?.app.flight.recording() ?? null;
    }
    throw new Error(`unknown command ${c.cmd}`);
  }

  snapshot(): Snapshot {
    const g = this.group;
    if (!g) return { boards: {}, makers: {}, writers: {}, pending: 0, overlays: {}, mine: 0, connected: false, seen: [], status: "local" };
    const boards: Snapshot["boards"] = {}, overlays: Snapshot["overlays"] = {}, makers: Snapshot["makers"] = {}, writers: Snapshot["writers"] = {};
    for (const { id, title } of g.store.boards()) {
      const b = g.store.board(id);
      boards[id] = {
        title,
        cards: b.cards.map((c) => ({ id: c.id, x: c.x, y: c.y, w: c.w, text: c.text ?? "", notes: c.notes ?? "", color: c.color })),
        lanes: b.lanes.map((l) => ({ id: l.id, x: l.x, y: l.y, w: l.w, h: l.h, title: l.title ?? "" })),
      };
      for (const r of [id, ...b.cards.map((c) => c.id)]) makers[r] = g.store.state.records[r].current.by ?? null;
      for (const { id: c } of b.cards) for (const k of ["textBy", "notesBy"]) writers[`${c} ${k}`] = g.store.state.records[c].current[k] ?? null;
      overlays[id] = g.live?.overlay(id).size ?? 0;
    }
    const seen = [...new Set([...(g.live?.peers.values() ?? [])].map((p) => p.person?.device).filter(Boolean) as string[])].sort();
    // what the open board shows: its store's
    let shown: Snapshot["shown"] = null;
    if (this.open && !this.open.model.inGesture) {
      // but for where stacking puts cards and how tall lanes grow, which stay local, and lanes' order, which a pull sets
      const content = (b: Board) => JSON.stringify([...b.cards.map((c) => [c.id, c.x, c.w, c.color, c.text, c.notes ?? ""]), ...[...b.lanes].sort((x, y) => (x.id < y.id ? -1 : 1)).map((l) => [l.id, l.x, l.y, l.w, l.title])]);
      // and where it stacked them, which every device showing these cards and lanes does alike; stacked once more,
      // nothing moves, but where two lanes overlap, which stack otherwise the second time
      const places = (b: Board) => [...b.cards.map((c) => [c.id, c.y]), ...b.lanes.map((l) => [l.id, l.h])] as [string, number][];
      const now = this.open.model.board, again = structuredClone(now);
      this.restack(again);
      const overlap = now.lanes.some((l, i) => now.lanes.some((m, j) => i < j && R.intersects(l, m)));
      shown = { board: this.open.id, same: content(g.store.board(this.open.id)) === content(now), places: places(now), again: places(again), overlap };
    }
    return { boards, makers, writers, pending: g.store.pending().length, overlays, mine: g.live?.mine.size ?? 0, connected: !!g.live?.connected, seen, status: g.engine.status.state, shown };
  }
}

/** The run's web devices: `fetch` and warnings under a device's context go to it. */
let active: WebDevices | null = null;
let hooked = false;

function hook() {
  if (hooked) return;
  hooked = true;
  V.install();
  // devices' warnings, such as a captive portal's page failing to parse, go to the hub's log
  const warn = console.warn;
  console.warn = (...a) => (V.current() && active ? active.log(`device ${V.current()!.name}:`, ...a) : warn(...a));
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url: string | URL | Request, init?: RequestInit) => {
    const ctx = V.current();
    const d = ctx && active?.devices.get(ctx.name);
    return d ? d.fetch(url, init) : realFetch(url, init);
  };
}

/** The web devices, behind the interface breezy-sim has; one run's at a time. */
export class WebDevices {
  devices: Map<V.Context["name"], WebDevice>;
  log: (...a: unknown[]) => void;

  constructor() {
    hook();
    active = this;
    this.devices = new Map();
    this.log = () => {};
  }

  /** A command; answers once every web device is idle. */
  async command(c: Command): Promise<Reply> {
    if (c.cmd === "time") {
      V.setTime(c.t);
      for (const [i, d] of this.devices) d.ctx.skew = c.skew?.[i] ?? 0;
      return { out: [], next: this.next() };
    }
    if (c.cmd === "new") {
      this.devices.set(c.dev, new WebDevice(c.dev, c.me, c.seed));
      await V.settle();
      return { out: this.drain(), next: this.next() };
    }
    const d = this.devices.get(c.dev)!;
    let reply: unknown;
    V.run(d.ctx, () => (reply = d.handle(c)));
    await V.settle();
    return { out: this.drain(), next: this.next(), reply: reply ?? null };
  }

  drain() {
    const out: Event[] = [];
    for (const d of this.devices.values()) out.push(...d.out.splice(0));
    return out;
  }

  next() {
    return Object.fromEntries([...this.devices].map(([i, d]) => [i, V.next(d.ctx)]));
  }
}
