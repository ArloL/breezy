// The fuzzer's discrete-event simulation: devices of both kinds, the real sync.php, the relay's Durable Object and
// direct channels, joined by simulated networks on virtual time. See the convergence fuzzing design.
import { createHash } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import * as V from "./virtual.ts";
import { Rng } from "./rng.ts";
import { Relay } from "./relay.ts";
import { Server } from "./server.ts";
import { Link } from "./links.ts";
import { PAGE_SIZE } from "../../web/sync/engine.ts";
import { WebDevices } from "./web-device.ts";
import { Account, type Sight } from "./account.ts";
import { SwiftDevices } from "./swift-devices.ts";
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
import type { Screen } from "../../web/test/fakes.ts";
import type { Cam } from "../../web/types.ts";
import type { ServerSocket } from "./cloudflare-shim.ts";
import type { Attachment } from "./relay.ts";
import type { Dest, State as LinkState } from "./links.ts";
import type { Invite } from "../../web/sync/crypto.ts";

export interface Me {
  device: string;
  name: string;
}

/** Where a click goes: the `n`th card's middle, the `n`th lane's header or corner, or a spot clear of everything. */
export type Target = "card" | "header" | "corner" | "empty";

/** A mouse or finger event at a screen point: down, move, up or cancel. */
export interface Pointer {
  op: "pointer";
  phase: "down" | "move" | "up" | "cancel";
  x: number;
  y: number;
  /** A mouse by default. */
  kind?: "mouse" | "touch";
  /** Which finger, for touches. */
  finger?: number;
  shift?: boolean;
  option?: boolean;
  /** 2 for the second press of a double-click. */
  clicks?: number;
}

export type Op =
  | { op: "newSpace"; server: string; name: string }
  | { op: "createBoard"; title: string }
  | { op: "deleteBoard"; board: string }
  | { op: "open"; board: string }
  | { op: "join"; invite: Invite }
  | { op: "show"; visible: boolean }
  | { op: "retry"; changed: boolean }
  | { op: "resync" | "release" | "cancel" | "undo" | "redo" }
  | { op: "cursor"; x: number | null; y: number | null }
  | { op: "addCard" | "addLane"; x: number; y: number }
  | { op: "color"; n: number; count: number; color: number }
  /** The selected cards, as picked in the menu. */
  | { op: "colour"; color: number }
  | { op: "delete"; n: number; count: number }
  | { op: "type"; n: number; text: string; back?: boolean }
  | { op: "newCard"; x: number; y: number; text: string }
  /** `edit` opens card `n`, unless a card is open, and types `text` on at its end; the edit stays open until `done`. */
  | { op: "edit"; n: number; text: string }
  | { op: "done" }
  | { op: "laneTitle"; n: number; text: string }
  | { op: "resize"; n: number; dw: number; dh: number }
  | { op: "press"; n: number; count: number; lane: boolean; empty?: boolean }
  | { op: "click"; target: Target; n: number; shift?: boolean }
  | { op: "drag"; dx: number; dy: number }
  | Pointer
  | { op: "key"; key: string; meta?: boolean; shift?: boolean }
  | { op: "text"; text: string };

interface Replies {
  newSpace: { invite: Invite };
  createBoard: { board: string };
  open: { opened: boolean } | null;
}
type ReplyOf<O extends Op> = O["op"] extends keyof Replies ? Replies[O["op"]] : unknown;

export interface Candidate {
  candidate: string;
  mid: string;
  index: number;
}

/** What reaches a device from the network. */
export type Message =
  | { cmd: "http"; req: number; status?: number; body?: string | null; error?: string }
  | { cmd: "ws-open"; sock: number }
  | { cmd: "ws-msg"; sock: number; text?: string; bytes?: string }
  | { cmd: "ws-close"; sock: number; code: number }
  | { cmd: "peer-done"; call: number; value: unknown }
  | { cmd: "peer-state"; peer: string; state: "open" | "closed" | "failed" }
  | { cmd: "peer-msg"; peer: string; text?: string; bytes?: string }
  | { cmd: "peer-candidate"; peer: string; candidate: Candidate | null };

export type DeviceCommand = Message | { cmd: "op"; op: Op } | { cmd: "fire" } | { cmd: "state" } | { cmd: "news" } | { cmd: "scene" } | { cmd: "sight-cards" } | { cmd: "new"; me: Me; seed: number }
  // web devices only, for scenarios: a phone's screen, what of it shows the edited card, whether it stands still, and
  // its camera set, for the cores' conformance at the Swift core's
  | { cmd: "screen"; screen: Screen } | { cmd: "sight" } | { cmd: "still" } | { cmd: "flight" } | { cmd: "camera"; cam: Cam };

export type Command = (DeviceCommand & { dev: number }) | { cmd: "time"; t: number; skew: Record<string, number> };

export interface PeerEvent {
  ev: "peer-create" | "peer-offer" | "peer-answer" | "peer-accept" | "peer-add" | "peer-send" | "peer-close";
  peer: string;
  call?: number;
  restart?: boolean;
  sdp?: unknown;
  candidate?: unknown;
  text?: string;
  bytes?: string;
}

/** What a device keeps as new, and the records it had as deleted; the sides of cards, as "id text", it keeps as changed,
 * and by its simulator's own account should; and texts by its name that it never wrote. */
export interface News {
  unseen: string[];
  gone: string[];
  changed: string[];
  due: string[];
  misnamed: string[];
}

/** What a device sends out. */
export type Event = { dev: number } & (
  | { ev: "http"; req: number; method: string; url: string; headers: Record<string, string>; body: string | null }
  | { ev: "http-cancel"; req: number }
  | { ev: "ws-connect"; sock: number; url: string }
  | { ev: "ws-send"; sock: number; text?: string; bytes?: string }
  | { ev: "ws-close"; sock: number }
  | PeerEvent
);

export interface Reply {
  out?: Event[];
  next?: Record<string, number | null>;
  reply?: unknown;
  error?: string;
}

export interface Backend {
  command(c: Command): Promise<Reply>;
}

export interface CardSnapshot {
  id: string;
  x: number;
  y: number;
  w: number;
  text: string;
  notes: string;
  color: number;
}

export interface LaneSnapshot {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
}

export interface Snapshot {
  boards: Record<string, { title: string; cards: CardSnapshot[]; lanes: LaneSnapshot[] }>;
  /** Who each board and card is by. */
  makers: Record<string, unknown>;
  /** Who last wrote each card's front and back, by "id textBy" and "id notesBy"; null for nobody since it was made. */
  writers: Record<string, unknown>;
  pending: number;
  overlays: Record<string, number>;
  mine: number;
  connected: boolean;
  seen: string[];
  status: string;
  /** The open board at rest: whether it shows its store's content; where its cards are and how tall its lanes, as stacked
   * here (`places`) and stacked once more (`again`); whether two of its lanes `overlap`. */
  shown?: { board: string; same: boolean; places: [string, number][]; again: [string, number][]; overlap: boolean } | null;
}

export interface Device {
  i: number;
  kind: "web" | "swift";
  backend: Backend;
  next: number | null;
  frozen: boolean;
  inbox: Message[];
  skew: number;
  me: Me;
  board: string | null;
  opened: boolean;
  gesture: boolean | null;
  hidden: boolean;
  link: Link;
  joined: boolean;
  /** The records its first pull brought. */
  known: Set<string>;
  /** That pull while it lasts: its requests under way, and the epoch of the pages so far. */
  first: { reqs: Set<number>; epoch: string | null } | null;
  gestureAt?: number;
  thawedAt?: number;
}

interface ConnBase {
  dev: number;
  dead: boolean;
  cancelled?: boolean;
  lastDown?: number;
  lastUp?: number;
}

interface HttpConn extends ConnBase {
  kind: "http";
  req: number;
}

interface WsConn extends ConnBase {
  kind: "ws";
  sock: number;
  open: boolean;
  closing?: boolean;
  server?: ServerSocket<WsConn>;
  idleHolds?: number | null;
}

type Conn = HttpConn | WsConn;

interface Endpoint {
  dev: number;
  peer: string;
  other: string | null;
  open: boolean;
  silent: boolean;
  gen: number;
}

type ReplayEntry = Extract<Entry, { kind: "op" | "fault" | "link" }>;
type Phase = "setup" | "run" | "heal" | "done";
type HttpFault = "lostResponse" | "serverError" | "portal" | "truncated" | "failFast";
type Fault = keyof typeof FAULTS;

interface FaultBase {
  kind: "fault";
  dev?: number;
  peer?: string;
}

type FaultEntry = FaultBase &
  (
    | { fault: HttpFault | "relayRestart" | "relayEvict" | "relayDrop" | "directClose" | "directSilent" }
    | { fault: "skew"; skew: number }
    | { fault: "freeze" | "directFail" | "absence"; ms: number }
    | { fault: "outage"; dest: "server" | "relay"; ms: number }
    | { fault: "restore"; backup: boolean }
  );

/** A trace's entry, as replay reads it. */
export type Entry = { t: number; phase: Phase; derived?: boolean } & (
  | { kind: "op"; dev: number; op: Op; boardIndex?: number }
  | { kind: "link"; dev: number; to: string; state?: LinkState; until?: number; kills: boolean; keeps?: boolean; toldOffline?: boolean }
  | FaultEntry
  | { kind: "hit" | "violation" | "heal"; dev?: number }
);

export interface Problem {
  dev?: number;
  problem: string;
  diff?: Diff | null;
}

type Diff = { path: string; want: unknown; got: unknown } | { path: string; missing: unknown[]; extra: unknown[] };

export interface HubOptions {
  seed: number;
  steps?: number;
  web?: number;
  swift?: number;
  profile?: string;
  restore?: boolean;
  faults?: boolean;
  plant?: string | null;
  log?: (...a: unknown[]) => void;
  replay?: Entry[];
  faultMean?: number;
  /** The weight of a drag of a lane's corner among the operations, in place of `OPS`'s. */
  resize?: number;
  faultWeights?: Partial<Record<Fault, number>>;
  probes?: number;
}

export interface Result {
  ok: boolean;
  problems: Problem[];
  hash: string;
  trace: Entry[];
  stats: Hub["stats"];
  cards: number;
}

const RELAY = "ws://127.0.0.1:9/";
/** How long after the last operation the hub lets everything settle before it checks. */
const HEAL_MS = Number(process.env.HEAL_MS ?? 90_000);
const OP_MEAN_MS = 700;
const FAULT_MEAN_MS = 6_000;

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const unb64 = (s: string | null | undefined) => (s == null ? null : Buffer.from(s, "base64url"));

/** Operation weights; a gesture is press, drags, then release or cancel. */
const OPS = { addCard: 10, type: 10, color: 6, delete: 3, addLane: 2, drag: 12, dragLane: 3, undo: 4, redo: 2, hide: 3, retry: 1, resync: 0.5, bulk: 0.4, board: 0.5, cursor: 6, newCard: 6, laneTitle: 1.5, resize: 1.5, click: 6, key: 5, box: 1.5 };
/** The board's keys a person presses, through each app's own key handling. */
const KEYS: { key: string; meta?: boolean; shift?: boolean }[] = [
  { key: "Backspace" }, { key: " " }, { key: "Escape" },
  { key: "z", meta: true }, { key: "z", meta: true, shift: true },
];
const FAULTS = {
  lostResponse: 3, serverError: 2, portal: 2, truncated: 1, failFast: 1, relayDrop: 2, relayRestart: 1, relayEvict: 1,
  directClose: 2, directSilent: 2, directFail: 1, skew: 1, freeze: 2, outage: 2, restore: 0.3, absence: 0.3,
};

export class Hub {
  opts: HubOptions & Required<Pick<HubOptions, "steps" | "web" | "swift" | "profile" | "restore" | "faults" | "plant" | "log">>;
  rng: Rng;
  rngOps: Rng;
  rngNet: Rng;
  rngFault: Rng;
  rngEpoch: Rng;
  queue: { t: number; seq: number; what: string; fn: () => unknown }[];
  seq: number;
  trace: Entry[];
  conns: Map<string, Conn>;
  peers: Map<string, Endpoint>;
  devices: Device[];
  stats: { requests: number; frames: number; channelMessages: number; faults: Partial<Record<Fault, number>>; ops: Partial<Record<Op["op"], number>>; recovery: { sync: number[]; relay: number[] } };
  back: Map<number, { at: number; sync: boolean; relay: boolean }>;
  declare phase: Phase;
  declare server: Server;
  declare relayCtx: V.Context;
  declare relay: Relay<WsConn>;
  declare web: WebDevices;
  declare swift: SwiftDevices | null;
  declare boards: string[];
  declare invite: Invite;
  declare opsLeft: number;
  declare gestures: number;
  declare httpFault: string | null | undefined;
  declare epochMap: Map<string, string>;
  declare healing: boolean | undefined;
  declare directFails: boolean | undefined;
  declare backedUp: boolean | undefined;
  declare violations: Map<string, Problem>;
  declare probes: number | undefined;
  /** What the run's people made and let go; none in a scenario. */
  account: Account | null = null;

  constructor(opts: HubOptions) {
    this.opts = { steps: 300, web: 2, swift: 2, profile: "mixed", restore: true, faults: true, plant: null, log: () => {}, ...opts };
    this.rng = new Rng(this.opts.seed);
    this.rngOps = new Rng(this.rng.fork());
    this.rngNet = new Rng(this.rng.fork());
    this.rngFault = new Rng(this.rng.fork());
    this.rngEpoch = new Rng(this.rng.fork());
    this.queue = [];
    this.seq = 0;
    this.trace = [];
    this.conns = new Map();
    this.peers = new Map();
    this.devices = [];
    this.stats = { requests: 0, frames: 0, channelMessages: 0, faults: {}, ops: {}, recovery: { sync: [], relay: [] } };
    /** Device → when its network came back after a tunnel or a dead upstream, until it syncs and is welcomed. */
    this.back = new Map();
  }

  log(...a: unknown[]) {
    this.opts.log(`[${(V.now / 1000).toFixed(3)}]`, ...a);
  }

  note(kind: Entry["kind"], detail: object) {
    // the server's port changes from run to run
    const entry = JSON.parse(JSON.stringify({ t: Math.round(V.now * 1000) / 1000, kind, phase: this.phase, ...detail }).replaceAll(this.server?.url ?? "\0", "SERVER"));
    this.trace.push(entry);
  }

  at(t: number, what: string, fn: () => unknown) {
    this.queue.push({ t: Math.max(t, V.now), seq: ++this.seq, what, fn });
  }

  async start() {
    if (this.opts.plant) process.env.BREEZY_PLANT = this.opts.plant;
    else delete process.env.BREEZY_PLANT;
    globalThis.__breezyPlant = this.opts.plant ?? undefined;
    V.reset();
    this.server = await Server.start(RELAY);
    this.relayCtx = new V.Context("relay", this.rng.fork());
    this.relay = new Relay(this.relayCtx, {
      toClient: (conn, data) => this.down(conn, typeof data === "string" ? { text: data } : { bytes: b64(new Uint8Array(data)) }),
      closeClient: (conn, code) => this.down(conn, { close: code }),
    });
    this.web = new WebDevices();
    this.web.log = (...a) => this.log(...a);
    this.swift = this.opts.swift > 0 ? await SwiftDevices.start() : null;
    // the kinds interleave, so that the first two differ when both run
    const order: ("web" | "swift")[] = [];
    for (let i = 0; order.length < this.opts.web + this.opts.swift; i++) {
      if (i < this.opts.web) order.push("web");
      if (i < this.opts.swift) order.push("swift");
    }
    for (const [i, kind] of order.entries()) {
      const d: Device = {
        i, kind, backend: kind === "web" ? this.web : this.swift!, next: null, frozen: false, inbox: [], skew: 0,
        me: { device: b64(this.rng.bytes(16)), name: `d${i}` }, board: null, opened: false, gesture: null, hidden: false,
        link: new Link(new Rng(this.rng.fork()), this.opts.profile), joined: false, known: new Set(), first: null,
      };
      this.devices.push(d);
      await this.command(d, { cmd: "new", me: d.me, seed: Number(this.rng.next64() & 0xffffffffn) });
    }
  }

  stop() {
    this.server?.stop();
    this.swift?.stop();
  }

  // MARK: devices

  /** Sends a command to `d`'s backend and takes what it emitted. */
  async command(d: Device, c: { cmd: "state" }): Promise<Snapshot>;
  async command(d: Device, c: { cmd: "sight-cards" }): Promise<Sight | null>;
  async command(d: Device, c: DeviceCommand): Promise<unknown>;
  async command(d: Device, c: DeviceCommand) {
    if (c.cmd === "http") this.firstPull(d, c);
    if (c.cmd === "op" && c.op.op === "join") d.first = { reqs: new Set(), epoch: null };
    const r = await d.backend.command({ ...c, dev: d.i });
    if (r.error) throw new Error(`device ${d.i} (${d.kind}): ${r.error}`);
    for (const [i, t] of Object.entries(r.next ?? {})) {
      const x = this.devices[Number(i)];
      if (x && x.backend === d.backend) x.next = t;
    }
    for (const e of r.out ?? []) this.emitted(e);
    return r.reply ?? null;
  }

  /** Notes what the answer `c` tells a device that has just joined, up to its first pull's end. By the server's answers
   * alone: asked for its own word, a device that ends its first pull too late or too soon would be believed. */
  firstPull(d: Device, c: Extract<Message, { cmd: "http" }>) {
    // one it gave up, frozen meanwhile, it doesn't read
    if (!d.first?.reqs.delete(c.req) || c.status !== 200) return;
    let page: { records?: { id: string }[]; epoch: string | null };
    try {
      page = JSON.parse(unb64(c.body)!.toString());
    } catch {
      return;
    }
    if (!page.records) return;
    const { epoch } = d.first;
    d.first.epoch = page.epoch;
    // the server was restored: it starts over
    if (epoch !== null && page.epoch !== epoch) return;
    for (const { id } of page.records) d.known.add(id);
    if (page.records.length < PAGE_SIZE) d.first = null;
  }

  /** Something for device `d` arrives: now, or when it thaws. */
  async deliver(d: Device, c: Message) {
    if (d.frozen) return d.inbox.push(c);
    const back = this.back.get(d.i);
    if (back && !this.healing) {
      if (!back.sync && c.cmd === "http" && c.status === 200) {
        back.sync = true;
        this.stats.recovery.sync.push(V.now - back.at);
      }
      if (!back.relay && c.cmd === "ws-msg" && c.text?.includes('"t":"welcome"')) {
        back.relay = true;
        this.stats.recovery.relay.push(V.now - back.at);
      }
      if (back.sync && back.relay) this.back.delete(d.i);
    }
    await this.command(d, c);
  }

  async op<O extends Op>(d: Device, o: O, extra = {}): Promise<ReplyOf<O>> {
    this.stats.ops[o.op] = (this.stats.ops[o.op] ?? 0) + 1;
    if (["press", "drag", "release", "cancel", "type", "newCard", "laneTitle", "resize"].includes(o.op)) d.gestureAt = V.now;
    this.note("op", { dev: d.i, op: o, ...extra });
    const account = Account.concerns(o) ? this.account : null;
    const before = account && (await this.command(d, { cmd: "sight-cards" }));
    const reply = (await this.command(d, { cmd: "op", op: o })) as ReplyOf<O>;
    account?.did(d.i, o, before, await this.command(d, { cmd: "sight-cards" }), (reply as { id?: string } | null)?.id ?? null, V.now);
    if (this.phase === "run") this.stacked(d, await this.command(d, { cmd: "state" }));
    return reply;
  }

  /** Every change has stacked the board, so at rest, stacked once more, nothing moves: an undo once left a hole until
   * the next pull closed it (#586), which the end of a run does not see. Not where two lanes overlap, which stack
   * otherwise the second time. */
  stacked(d: Device, s: Snapshot) {
    if (!s.shown || s.shown.overlap || stable(byId(s.shown.again)) === stable(byId(s.shown.places))) return;
    this.violation(d.i, "stack", `stacking the open board once more moves it: ${JSON.stringify(firstDiff(byId(s.shown.places), byId(s.shown.again)))}`);
  }

  // MARK: network

  /** When a message `d` sends to `dest` now on `conn` arrives, or null when it is lost. */
  transit(d: Device, dest: Dest | "peer", conn?: Conn) {
    if (conn?.dead) return null;
    const link = d.link;
    let ms = link.latency(dest, dest !== "peer");
    if (ms === null && link.state === "tunnel" && link.keeps && dest !== "peer" && !link.blocked[dest]) {
      ms = link.until - V.now + this.rngNet.between(0, 1000);
    }
    if (ms === null) return null;
    let t = V.now + ms;
    // a connection keeps its order each way
    if (conn) {
      const key = dest === "client" ? "lastDown" : "lastUp";
      t = Math.max(t, (conn[key] ?? 0) + 0.01);
      conn[key] = t;
    }
    return t;
  }

  emitted(e: Event) {
    const d = this.devices[e.dev];
    switch (e.ev) {
      case "http":
        if (e.method === "GET") d.first?.reqs.add(e.req);
        return this.http(d, e);
      case "http-cancel": {
        d.first?.reqs.delete(e.req);
        const c = this.conns.get(`http ${d.i} ${e.req}`);
        if (c) c.cancelled = true;
        return;
      }
      case "ws-connect":
        return this.wsConnect(d, e);
      case "ws-send":
      case "ws-close":
        return this.wsUp(d, e);
      default:
        if (e.ev.startsWith("peer-")) return this.peer(d, e);
        throw new Error(`unknown event ${e.ev}`);
    }
  }

  http(d: Device, e: Extract<Event, { ev: "http" }>) {
    this.stats.requests++;
    const conn: HttpConn = { kind: "http", dev: d.i, req: e.req, dead: false };
    this.conns.set(`http ${d.i} ${e.req}`, conn);
    const answer = (t: number, a: { status?: number; body?: string | null; error?: string }) => this.at(t, "http answer", async () => {
      this.conns.delete(`http ${d.i} ${e.req}`);
      if (conn.dead || conn.cancelled) return;
      await this.deliver(d, { cmd: "http", req: e.req, ...a });
    });
    if (d.link.toldOffline) return answer(V.now + 1, { error: "offline" });
    const t = this.transit(d, "server", conn);
    if (t === null) return;
    this.at(t, "http request", async () => {
      if (conn.dead) return;
      const fault = this.httpFault;
      this.httpFault = null;
      if (fault) {
        this.note("hit", { fault, dev: d.i });
        if (fault === "serverError") return answer(this.transit(d, "client", conn) ?? Infinity, { status: 503, body: null });
        if (fault === "portal") return answer(this.transit(d, "client", conn) ?? Infinity, { status: 200, body: b64(Buffer.from("<html><body>Log in to continue</body></html>")) });
        if (fault === "failFast") return answer(V.now + 1, { error: "unreachable" });
      }
      const res = await this.server.send({ method: e.method, url: e.url, headers: e.headers, body: this.epochs(unb64(e.body), e.headers, false) });
      res.body = this.epochs(res.body, res.headers, true);
      if (fault === "lostResponse") return;
      let body = res.body;
      if (fault === "truncated") body = body.subarray(0, Math.floor(body.length / 2));
      const back = this.transit(d, "client", conn);
      if (back !== null) answer(back, { status: res.status, body: b64(body) });
    });
  }

  wsConnect(d: Device, e: Extract<Event, { ev: "ws-connect" }>) {
    const conn: WsConn = { kind: "ws", dev: d.i, sock: e.sock, dead: false, open: false };
    this.conns.set(`ws ${d.i} ${e.sock}`, conn);
    if (d.link.toldOffline) return this.at(V.now + 1, "ws refused", () => this.deliver(d, { cmd: "ws-close", sock: e.sock, code: 1006 }));
    const t = this.transit(d, "relay", conn);
    if (t === null) return;
    this.at(t, "ws accept", async () => {
      if (conn.dead) return;
      conn.open = true;
      await this.relay.open(conn);
      const back = this.transit(d, "client", conn);
      if (back !== null) this.at(back, "ws open", () => this.deliver(d, { cmd: "ws-open", sock: e.sock }));
    });
  }

  /** `body` with the server's epochs, which come from real random bytes, as seeded stand-ins on the way to a device
   * (`out`) and back on the way to the server, so that a seed replays alike: they are compared only for equality, but
   * they change the size of a deflated request, which a stall's timeout counts. */
  epochs(body: Buffer, headers: OutgoingHttpHeaders | IncomingHttpHeaders, out: boolean): Buffer;
  epochs(body: Buffer | null, headers: OutgoingHttpHeaders | IncomingHttpHeaders, out: boolean): Buffer | null;
  epochs(body: Buffer | null, headers: OutgoingHttpHeaders | IncomingHttpHeaders, out: boolean) {
    if (!body?.length) return body;
    const deflated = Object.entries(headers ?? {}).some(([k, v]) => k.toLowerCase() === "content-encoding" && /deflate/.test(String(v)));
    let text = (deflated ? inflateRawSync(body) : body).toString();
    this.epochMap ??= new Map();
    if (out) {
      text = text.replace(/"epoch":"([A-Za-z0-9_-]{22})"/g, (_, real: string) => {
        if (!this.epochMap.has(real)) this.epochMap.set(real, b64(this.rngEpoch.bytes(16)));
        return `"epoch":"${this.epochMap.get(real)}"`;
      });
    } else {
      for (const [real, fake] of this.epochMap) text = text.replaceAll(`"epoch":"${fake}"`, `"epoch":"${real}"`);
    }
    const bytes = Buffer.from(text);
    return deflated ? deflateRawSync(bytes) : bytes;
  }

  /** A frame or a close from a device's socket to the relay. */
  wsUp(d: Device, e: Extract<Event, { ev: "ws-send" | "ws-close" }>) {
    const conn = this.conns.get(`ws ${d.i} ${e.sock}`) as WsConn | undefined;
    if (!conn) return;
    if (e.ev === "ws-close") conn.closing = true;
    const t = this.transit(d, "relay", conn);
    if (t === null) return;
    this.stats.frames++;
    this.at(t, e.ev, async () => {
      if (conn.dead || !conn.open) return;
      if (e.ev === "ws-close") {
        await this.relay.closed(conn);
        this.conns.delete(`ws ${d.i} ${e.sock}`);
        const back = this.transit(d, "client", conn);
        if (back !== null) this.at(back, "ws closed", () => this.deliver(d, { cmd: "ws-close", sock: e.sock, code: 1000 }));
        return;
      }
      await this.relay.message(conn, e.text ?? new Uint8Array(unb64(e.bytes)!));
    });
  }

  /** The relay sends `conn`'s device a frame or a close. */
  down(conn: WsConn, m: { text?: string; bytes?: string; close?: number }) {
    const d = this.devices[conn.dev];
    const t = this.transit(d, "client", conn);
    if (t === null) return;
    this.at(t, "ws down", async () => {
      if (conn.dead) return;
      if (m.close !== undefined) {
        // the device answers the close, after which the relay lets the socket go
        await this.deliver(d, { cmd: "ws-close", sock: conn.sock, code: m.close });
        const up = this.transit(d, "relay", conn);
        if (up !== null) this.at(up, "ws close ack", () => this.relay.closed(conn));
        this.conns.delete(`ws ${d.i} ${conn.sock}`);
        return;
      }
      await this.deliver(d, { cmd: "ws-msg", sock: conn.sock, ...m });
    });
  }

  /** `d` lost its connections without a word, as on a network change: a dead socket stays at the relay until TCP
   * gives up on it. */
  kill(d: Device) {
    for (const [k, c] of this.conns) {
      if (c.dev !== d.i || c.dead) continue;
      c.dead = true;
      this.conns.delete(k);
      if (c.kind === "ws" && c.open) this.at(V.now + this.rngNet.between(30_000, 120_000), "tcp gives up", () => this.relay.closed(c));
    }
    for (const ep of this.peers.values()) if (ep.dev === d.i && ep.open) this.silence(ep);
  }

  // MARK: direct channels

  endpoint(d: Device, peer: string): Endpoint {
    const k = `${d.i} ${peer}`;
    if (!this.peers.has(k)) this.peers.set(k, { dev: d.i, peer, other: null, open: false, silent: false, gen: 0 });
    return this.peers.get(k)!;
  }

  peer(d: Device, e: PeerEvent) {
    const ep = this.endpoint(d, e.peer);
    const soon = () => V.now + this.rngNet.between(1, 20);
    const done = (value: unknown) => this.at(soon(), "peer done", () => this.deliver(d, { cmd: "peer-done", call: e.call!, value }));
    const candidates = () =>
      this.at(soon(), "candidates", async () => {
        await this.deliver(d, { cmd: "peer-candidate", peer: e.peer, candidate: { candidate: `candidate:sim ${d.i}`, mid: "0", index: 0 } });
        await this.deliver(d, { cmd: "peer-candidate", peer: e.peer, candidate: null });
      });
    switch (e.ev) {
      case "peer-create":
        this.closeChannel(ep, false);
        ep.gen++;
        return;
      case "peer-offer":
        candidates();
        return done(`sim ${d.i} ${e.peer} ${ep.gen}`);
      case "peer-answer": {
        const [, dev, peer] = String(e.sdp).split(" ");
        ep.other = `${dev} ${peer}`;
        candidates();
        return done(`sim ${d.i} ${e.peer} ${ep.gen}`);
      }
      case "peer-accept": {
        const [, dev, peer] = String(e.sdp).split(" ");
        ep.other = `${dev} ${peer}`;
        done(true);
        return this.tryOpen(ep);
      }
      case "peer-add":
        return;
      case "peer-send":
        return this.channelSend(ep, e);
      case "peer-close":
        return this.closeChannel(ep, true);
    }
  }

  tryOpen(a: Endpoint) {
    const b = this.peers.get(a.other!);
    if (!b || b.other !== `${a.dev} ${a.peer}`) return;
    const da = this.devices[a.dev], db = this.devices[b.dev];
    if (this.directFails || !da.link.up || !db.link.up) return;
    const t = V.now + this.rngNet.between(50, 500);
    const gens = [a.gen, b.gen];
    this.at(t, "channel open", async () => {
      if (a.gen !== gens[0] || b.gen !== gens[1]) return;
      a.open = b.open = true;
      a.silent = b.silent = false;
      await this.deliver(da, { cmd: "peer-state", peer: a.peer, state: "open" });
      await this.deliver(db, { cmd: "peer-state", peer: b.peer, state: "open" });
    });
  }

  channelSend(a: Endpoint, e: PeerEvent) {
    const b = this.peers.get(a.other!);
    if (!a.open || !b?.open || a.silent) return;
    const da = this.devices[a.dev], db = this.devices[b.dev];
    const up = da.link.latency("peer", false), down = db.link.latency("peer", false);
    if (up === null || down === null) return;
    this.stats.channelMessages++;
    const gen = b.gen;
    this.at(V.now + up + down, "channel message", () => b.gen === gen && b.open && this.deliver(db, { cmd: "peer-msg", peer: b.peer, text: e.text, bytes: e.bytes }));
  }

  /** `ep`'s channel closes; the other end hears of it only when `tell`. */
  closeChannel(ep: Endpoint, tell: boolean) {
    const other = ep.other ? this.peers.get(ep.other) : null;
    ep.open = false;
    if (tell && other?.open) {
      other.open = false;
      const d = this.devices[other.dev];
      const gen = other.gen;
      this.at(V.now + this.rngNet.between(5, 100), "channel closed", () => other.gen === gen && this.deliver(d, { cmd: "peer-state", peer: other.peer, state: "closed" }));
    }
  }

  /** The channel stops carrying anything; ICE notices a few seconds on and both ends close. */
  silence(ep: Endpoint) {
    const other = ep.other ? this.peers.get(ep.other) : null;
    if (!ep.open || !other) return;
    ep.silent = other.silent = true;
    const gens = [ep.gen, other.gen];
    this.at(V.now + this.rngNet.between(5_000, 30_000), "ice gives up", async () => {
      for (const [x, g] of [[ep, gens[0]], [other, gens[1]]] as const) {
        if (x.gen !== g || !x.open) continue;
        x.open = false;
        await this.deliver(this.devices[x.dev], { cmd: "peer-state", peer: x.peer, state: "failed" });
      }
    });
  }

  // MARK: the run

  /** Moves to `t`, then runs whatever is due there: queued events, device timers and the relay's. */
  async advance(t: number) {
    V.setTime(t);
    const skew = Object.fromEntries(this.devices.map((d) => [d.i, d.skew]));
    await this.web.command({ cmd: "time", t, skew });
    if (this.swift) await this.swift.command({ cmd: "time", t, skew });
    for (;;) {
      this.queue.sort((a, b) => a.t - b.t || a.seq - b.seq);
      if (this.queue.length && this.queue[0].t <= t) {
        const e = this.queue.shift()!;
        await e.fn();
        continue;
      }
      const d = this.devices.find((x) => !x.frozen && x.next !== null && x.next <= t);
      if (d) {
        await this.command(d, { cmd: "fire" });
        continue;
      }
      const r = V.next(this.relayCtx);
      if (r !== null && r <= t) {
        V.fire(this.relayCtx);
        await V.settle();
        continue;
      }
      return;
    }
  }

  nextTime() {
    let t = Infinity;
    for (const e of this.queue) t = Math.min(t, e.t);
    for (const d of this.devices) if (!d.frozen && d.next !== null) t = Math.min(t, d.next);
    const r = V.next(this.relayCtx);
    if (r !== null) t = Math.min(t, r);
    return t;
  }

  async runUntil(end: number) {
    for (;;) {
      const t = this.nextTime();
      if (t > end) break;
      await this.advance(Math.max(t, V.now));
    }
    await this.advance(end);
  }

  async run() {
    try {
      this.phase = "setup";
      this.account = new Account();
      await this.start();
      await this.setUp();
      this.phase = "run";
      this.watch();
      if (this.opts.replay) this.scheduleReplay(this.opts.replay);
      else {
        this.scheduleOps();
        if (this.opts.faults) {
          this.scheduleFaults();
          for (const d of this.devices) this.scheduleLink(d);
        }
      }
      // a replay may lack a gesture's end, which healing gives it
      while (this.opsLeft > 0 || (this.gestures > 0 && !this.opts.replay)) {
        await this.runUntil(V.now + 1000);
        if (V.now > 3_600_000 * 48) throw new Error("ran over 48 virtual hours");
      }
      await this.heal();
      if (!this.opts.replay) for (let i = 0; i < (this.opts.probes ?? 4); i++) await this.probe(i % 2 === 0);
      return await this.check();
    } finally {
      this.stop();
    }
  }

  async setUp() {
    const [first, ...others] = this.devices;
    const { invite } = await this.op(first, { op: "newSpace", server: this.server.url, name: "Fuzz" });
    const { board } = await this.op(first, { op: "createBoard", title: "Board" });
    this.boards = [board];
    first.joined = true;
    await this.openBoard(first);
    this.invite = invite;
    // the others join at random times, some after edits exist
    if (this.opts.replay) return;
    for (const d of others) this.at(V.now + this.rngOps.between(0, 20_000), "join", async () => {
      this.phase = "run";
      d.joined = true;
      await this.op(d, { op: "join", invite });
    });
  }

  async openBoard(d: Device, index = this.rngOps.int(this.boards.length)) {
    const board = this.boards[index];
    if (!board) return;
    const r = await this.op(d, { op: "open", board }, { boardIndex: index });
    d.opened = !!r?.opened;
    d.board = d.opened ? board : null;
  }

  scheduleOps() {
    this.opsLeft = this.opts.steps;
    this.gestures = 0;
    for (const d of this.devices) this.nextOp(d);
  }

  nextOp(d: Device) {
    if (this.opsLeft <= 0) return;
    this.at(V.now + this.rngOps.between(0, 2 * OP_MEAN_MS), "op", async () => {
      if (this.opsLeft <= 0) return;
      if (!d.frozen && d.joined && !d.gesture) {
        this.opsLeft--;
        await this.randomOp(d);
      }
      this.nextOp(d);
    });
  }

  async randomOp(d: Device) {
    const r = this.rngOps;
    if (!d.opened) return this.openBoard(d);
    const kind = r.weighted(this.opts.resize === undefined ? OPS : { ...OPS, resize: this.opts.resize });
    const n = r.int(1000);
    switch (kind) {
      case "addCard":
        return this.op(d, { op: "addCard", x: r.int(40) * 24, y: r.int(30) * 24 });
      case "addLane":
        return this.op(d, { op: "addLane", x: r.int(10) * 480, y: 0 });
      case "type":
        return this.op(d, { op: "type", n, back: r.chance(0.25), text: r.chance(0.1) ? "" : `${d.me.name} ${r.int(1e6)}${r.chance(0.2) ? "\nmore  " : ""}` });
      case "newCard":
        // now and then left empty, which takes it away again as editing ends
        return this.op(d, { op: "newCard", x: r.int(40) * 24, y: r.int(30) * 24, text: r.chance(0.15) ? "" : `${d.me.name} new ${r.int(1e6)}` });
      case "laneTitle":
        return this.op(d, { op: "laneTitle", n, text: `${d.me.name} lane ${r.int(1000)}` });
      case "resize":
        return this.op(d, { op: "resize", n, dw: (r.int(9) - 4) * 24, dh: (r.int(9) - 4) * 24 });
      case "color":
        return this.op(d, { op: "color", n, count: r.chance(0.8) ? 1 : 1 + r.int(5), color: 1 + r.int(5) });
      case "delete":
        return this.op(d, { op: "delete", n, count: 1 });
      case "undo":
      case "redo":
        return this.op(d, { op: kind });
      case "retry":
        return this.op(d, { op: "retry", changed: r.chance(0.5) });
      case "resync":
        return this.op(d, { op: "resync" });
      case "hide": {
        if (d.hidden) return;
        d.hidden = true;
        await this.op(d, { op: "show", visible: false });
        this.at(V.now + r.between(1000, 20_000), "show", async () => {
          d.hidden = false;
          if (!d.frozen) await this.op(d, { op: "show", visible: true });
        });
        return;
      }
      case "board": {
        if (d.i === 0 && this.boards.length < 3 && r.chance(0.5)) {
          const { board } = await this.op(d, { op: "createBoard", title: `Board ${this.boards.length + 1}` });
          this.boards.push(board);
        }
        return this.openBoard(d);
      }
      case "bulk": {
        // many cards at once, then a bulk move, recolour or delete whose live body passes the relay's 64 KB
        const count = 50 + r.int(250);
        for (let i = 0; i < count; i++) await this.op(d, { op: "addCard", x: (i % 20) * 264, y: Math.floor(i / 20) * 120 });
        const what = r.pick(["drag", "color", "delete", "none"]);
        if (what === "color") return this.op(d, { op: "color", n, count, color: 1 + r.int(5) });
        if (what === "delete") return this.op(d, { op: "delete", n, count });
        if (what === "drag") return this.gesture(d, { op: "press", n, count, lane: false });
        return;
      }
      case "drag":
        return this.gesture(d, { op: "press", n, count: r.chance(0.85) ? 1 : 2 + r.int(4), lane: false });
      case "cursor": {
        let t = V.now, x = r.int(1000), y = r.int(800);
        for (let i = 0; i < 1 + r.int(20); i++) {
          t += r.between(8, 40);
          x += r.int(41) - 20;
          y += r.int(41) - 20;
          const [cx, cy] = [x, y];
          this.at(t, "cursor", () => !d.frozen && this.op(d, { op: "cursor", x: cx, y: cy }));
        }
        if (r.chance(0.2)) this.at(t + 50, "cursor", () => !d.frozen && this.op(d, { op: "cursor", x: null, y: null }));
        return;
      }
      case "dragLane":
        return this.gesture(d, { op: "press", n, count: 1, lane: true });
      case "click":
        return this.op(d, { op: "click", target: r.pick(["card", "card", "card", "header", "corner", "empty"] as const), n, shift: r.chance(0.15) });
      case "key":
        return this.op(d, { op: "key", ...r.pick(KEYS) });
      case "box":
        return this.gesture(d, { op: "press", n, count: 1, lane: false, empty: true });
    }
  }

  /** A press, moves every 16–80 ms, then a release, or now and then a cancel. */
  async gesture(d: Device, press: Extract<Op, { op: "press" }>) {
    const r = this.rngOps;
    d.gesture = true;
    this.gestures++;
    await this.op(d, press);
    const moves = 1 + r.int(30);
    let dx = 0, dy = 0, t = V.now;
    for (let i = 0; i < moves; i++) {
      dx += (r.int(5) - 2) * 12;
      dy += (r.int(5) - 2) * 12;
      t += r.between(16, 80);
      const [x, y] = [dx, dy];
      this.at(t, "drag", async () => {
        if (!d.gesture || d.frozen) return;
        await this.op(d, { op: "drag", dx: x, dy: y });
        await this.op(d, { op: "cursor", x: 500 + x, y: 400 + y });
      });
    }
    this.at(t + r.between(16, 200), "release", async () => {
      if (!d.gesture) return;
      d.gesture = false;
      this.gestures--;
      await this.op(d, { op: r.chance(0.9) ? "release" : "cancel" });
    });
  }

  // MARK: faults and links

  scheduleFaults() {
    const next = () =>
      this.at(V.now + this.rngFault.between(0, 2 * (this.opts.faultMean ?? FAULT_MEAN_MS)), "fault", async () => {
        if (this.opsLeft <= 0) return;
        await this.fault();
        next();
      });
    next();
  }

  async fault() {
    const r = this.rngFault;
    const weights = { ...FAULTS, ...this.opts.faultWeights };
    if (!this.opts.restore) weights.restore = 0;
    const f = r.weighted(weights)!;
    const d = r.pick(this.devices);
    this.stats.faults[f] = (this.stats.faults[f] ?? 0) + 1;
    switch (f) {
      case "lostResponse":
      case "serverError":
      case "portal":
      case "truncated":
      case "failFast":
        // the next request to reach the server meets it
        this.note("fault", { fault: f });
        this.httpFault = f;
        return;
      case "relayDrop": {
        this.note("fault", { fault: f, dev: d.i });
        for (const c of this.conns.values()) if (c.dev === d.i && c.kind === "ws" && c.server && !c.dead) c.server.close(1011);
        return;
      }
      case "relayRestart":
        this.note("fault", { fault: f });
        return this.relay.restart();
      case "relayEvict":
        this.note("fault", { fault: f });
        return this.relay.evict();
      case "directClose": {
        const eps = [...this.peers.values()].filter((e) => e.open);
        if (!eps.length) return;
        const ep = r.pick(eps);
        this.note("fault", { fault: f, dev: ep.dev, peer: ep.peer });
        return this.directClose(ep);
      }
      case "directSilent": {
        const eps = [...this.peers.values()].filter((e) => e.open && !e.silent);
        if (!eps.length) return;
        const ep = r.pick(eps);
        this.note("fault", { fault: f, dev: ep.dev, peer: ep.peer });
        return this.silence(ep);
      }
      case "skew":
        d.skew = r.chance(0.5) ? 0 : Math.round(r.between(-300_000, 300_000));
        this.note("fault", { fault: f, dev: d.i, skew: d.skew });
        return;
      case "freeze":
        return this.freeze(d, r.chance(0.7) ? r.between(5_000, 60_000) : r.between(60_000, 8 * 3_600_000));
      case "outage": {
        const dest = r.pick(["server", "relay"] as const);
        const ms = r.between(10_000, 60_000);
        this.note("fault", { fault: f, dev: d.i, dest, ms: Math.round(ms) });
        return this.outage(d, dest, ms);
      }
      case "restore":
        this.note("fault", { fault: f, backup: !this.backedUp });
        return this.restore(!this.backedUp);
      case "directFail": {
        const ms = r.between(10_000, 60_000);
        this.note("fault", { fault: f, ms: Math.round(ms) });
        return this.directFail(ms);
      }
      case "absence": {
        // one device is away while another adds more than a page of records, which it pages through on its return
        const ms = r.between(10 * 60_000, 30 * 60_000);
        const other = this.devices.find((x) => x !== d && x.joined && !x.frozen && x.opened);
        if (!other || !d.joined) return;
        this.note("fault", { fault: f, dev: d.i, ms: Math.round(ms) });
        this.outage(d, "server", ms);
        this.outage(d, "relay", ms);
        this.at(V.now + r.between(60_000, ms / 2), "absence bulk", async () => {
          // healing makes no more edits, so that the checks see the network settle
          if (this.healing) return;
          for (let i = 0; i < 520 + r.int(200); i++) await this.op(other, { op: "addCard", x: (i % 30) * 264, y: 2400 + Math.floor(i / 30) * 120 });
        });
        return;
      }
    }
  }

  async directClose(ep: Endpoint) {
    await this.deliver(this.devices[ep.dev], { cmd: "peer-state", peer: ep.peer, state: "closed" });
    this.closeChannel(ep, true);
  }

  directFail(ms: number) {
    this.directFails = true;
    this.at(V.now + ms, "direct works", () => {
      this.directFails = false;
    });
  }

  outage(d: Device, dest: "server" | "relay", ms: number) {
    d.link.blocked[dest] = true;
    this.at(V.now + ms, "outage ends", () => {
      d.link.blocked[dest] = !this.healing && d.link.profile.relayBlocked && dest === "relay";
    });
  }

  restore(backup: boolean) {
    if (backup) {
      this.server.backup();
      this.backedUp = true;
    } else if (this.backedUp) this.server.restore();
  }

  async freeze(d: Device, ms: number) {
    if (d.frozen) return;
    this.note("fault", { fault: "freeze", dev: d.i, ms: Math.round(ms) });
    d.frozen = true;
    // a long suspension ends the sockets: the OS lets them go, and nobody tells the other end
    if (ms > 30_000) this.at(V.now + 30_000, "suspended", () => d.frozen && this.kill(d));
    this.at(V.now + ms, "thaw", () => this.thaw(d));
  }

  async thaw(d: Device) {
    if (!d.frozen) return;
    d.frozen = false;
    d.thawedAt = V.now;
    const inbox = d.inbox.splice(0);
    for (const c of inbox) await this.command(d, c);
    // the app shows again, or the Mac wakes: both check the network; a replayed freeze thaws again itself
    await this.op(d, { op: "retry", changed: d.kind === "swift" }, { derived: true });
    if (!d.hidden) await this.op(d, { op: "show", visible: true }, { derived: true });
  }

  scheduleLink(d: Device) {
    const step = () => {
      if (this.healing) return;
      const s = d.link.step(V.now);
      this.note("link", { dev: d.i, to: s.to, state: d.link.state, until: s.until, kills: s.kills, keeps: d.link.keeps, toldOffline: d.link.toldOffline });
      if (s.kills) this.kill(d);
      if ((s.from === "tunnel" || s.from === "dead") && d.link.up) this.back.set(d.i, { at: V.now, sync: false, relay: false });
      if (s.to === "flapping") this.flap(d, s.until);
      if (s.tell) this.at(V.now + this.rngNet.between(0, 2000), "network event", () => !d.frozen && this.op(d, { op: "retry", changed: true }));
      this.at(Math.max(s.until, V.now + 1), "link", step);
    };
    this.at(V.now + this.rngNet.between(0, 10_000), "link", step);
  }

  flap(d: Device, until: number) {
    const t = V.now + this.rngNet.between(200, 2000);
    if (t >= until) return;
    this.at(t, "flap", async () => {
      if (this.healing) return;
      this.note("link", { dev: d.i, to: "flap", kills: true });
      this.kill(d);
      if (!d.frozen && this.rngNet.chance(0.7)) await this.op(d, { op: "retry", changed: true });
      this.flap(d, until);
    });
  }

  // MARK: checks along the way

  /** Every 15 s: a board at rest that is not stacked, as after each operation; and holds no gesture explains, which keep the others from editing those items. A finish holds until its push
   * returns, which a dead network can take a while over, hence the margins. */
  watch() {
    this.violations ??= new Map();
    this.at(V.now + 15_000, "watch", async () => {
      const mine = new Map();
      for (const d of this.devices) {
        const s = await this.command(d, { cmd: "state" });
        mine.set(d.i, s.mine);
        this.stacked(d, s);
        // frozen, a finish waits for its push as long, so time counts from the thaw
        if (!d.frozen && s.mine > 0 && !d.gesture && V.now - Math.max(d.gestureAt ?? 0, d.thawedAt ?? 0) > 120_000) {
          this.violation(d.i, "holds", `holds ${s.mine} items 120 s after its last gesture`);
        }
      }
      for (const ws of this.relay.state.sockets) {
        const a = ws.deserializeAttachment() as Attachment | null;
        if (!a?.authed || a.left || !a.holds.length || mine.get(ws.conn.dev) > 0) {
          if (ws.conn) ws.conn.idleHolds = null;
          continue;
        }
        ws.conn.idleHolds ??= V.now;
        if (V.now - ws.conn.idleHolds > 45_000) this.violation(ws.conn.dev, "relay", `the relay keeps ${a.holds.length} holds 45 s after the device let go`);
      }
      if (this.phase !== "done") this.watch();
    });
  }

  violation(dev: number, kind: string, problem: string) {
    const k = `${dev} ${kind}`;
    if (this.violations.has(k)) return;
    this.violations.set(k, { dev, problem: `${problem} (at ${(V.now / 1000).toFixed(1)} s)` });
    this.note("violation", { dev, problem });
  }

  // MARK: replay

  /** Runs the run phase's entries of a trace at their times instead of drawing operations, faults and links. */
  scheduleReplay(trace: Entry[]) {
    const entries = trace.filter((e): e is ReplayEntry => e.phase === "run" && !e.derived && ["op", "fault", "link"].includes(e.kind));
    this.opsLeft = entries.length;
    this.gestures = 0;
    for (const e of entries) this.at(e.t, "replay", async () => {
      this.opsLeft--;
      await this.replayEntry(e);
    });
  }

  async replayEntry(e: ReplayEntry) {
    const d = this.devices[e.dev!];
    if (e.kind === "link") {
      if (e.to === "flap") return this.kill(d);
      Object.assign(d.link, { state: e.state, until: e.until, keeps: e.keeps, toldOffline: e.toldOffline });
      if (e.kills) this.kill(d);
      return;
    }
    if (e.kind === "fault") {
      const ep = () => this.peers.get(`${e.dev} ${e.peer}`);
      switch (e.fault) {
        case "relayDrop":
          for (const c of this.conns.values()) if (c.dev === d.i && c.kind === "ws" && c.server && !c.dead) c.server.close(1011);
          return;
        case "relayRestart":
          return this.relay.restart();
        case "relayEvict":
          return this.relay.evict();
        case "directClose":
          return ep()?.open && this.directClose(ep()!);
        case "directSilent":
          return ep()?.open && this.silence(ep()!);
        case "skew":
          d.skew = e.skew;
          return;
        case "freeze":
          return this.freeze(d, e.ms);
        case "outage":
          return this.outage(d, e.dest, e.ms);
        case "restore":
          return this.restore(e.backup);
        case "directFail":
          return this.directFail(e.ms);
        case "absence":
          this.outage(d, "server", e.ms);
          return this.outage(d, "relay", e.ms);
        default:
          this.httpFault = e.fault;
          return;
      }
    }
    const o = e.op;
    if (d.frozen && !["show", "retry"].includes(o.op)) return;
    switch (o.op) {
      case "open":
        return this.openBoard(d, e.boardIndex);
      case "join":
        d.joined = true;
        return this.op(d, { op: "join", invite: this.invite });
      case "createBoard": {
        const { board } = await this.op(d, o);
        this.boards.push(board);
        return;
      }
      case "press":
        if (d.gesture) return;
        d.gesture = true;
        this.gestures++;
        return this.op(d, o);
      case "release":
      case "cancel":
        if (!d.gesture) return;
        d.gesture = false;
        this.gestures--;
        return this.op(d, o);
      case "show":
        d.hidden = !o.visible;
        return this.op(d, o);
      default:
        return this.op(d, o);
    }
  }

  // MARK: healing and checks

  async heal() {
    this.phase = "heal";
    this.healing = true;
    this.httpFault = null;
    this.directFails = false;
    this.note("heal", {});
    for (const d of this.devices) {
      d.link.state = d.link.profile.base === "lan" ? "lan" : "good";
      d.link.blocked = { server: false, relay: false };
      d.link.toldOffline = false;
      d.skew = 0;
    }
    // what the queue still holds for the healed network keeps its times; whatever was lost stays lost
    for (const d of this.devices) {
      if (d.frozen) await this.thaw(d);
      if (d.gesture) {
        d.gesture = false;
        this.gestures--;
        await this.op(d, { op: "release" });
      }
      if (!d.joined) {
        d.joined = true;
        await this.op(d, { op: "join", invite: this.invite });
      }
      d.hidden = false;
      await this.op(d, { op: "show", visible: true });
      await this.op(d, { op: "retry", changed: true });
      if (!d.opened) await this.openBoard(d);
    }
    await this.runUntil(V.now + HEAL_MS);
  }

  /** Two devices edit one card while both are cut off, then come back: a recolour on one and text on the other must
   * both stay (`disjoint`); text on both must stay, the second in a copy, as merging promises. Converging is not enough:
   * a merge that drops one side's change converges too. */
  async probe(disjoint: boolean) {
    const r = this.rngOps;
    const snaps = await Promise.all(this.devices.map((d) => this.command(d, { cmd: "state" })));
    const open = this.devices.filter((d, i) => snaps[i].shown?.same && snaps[i].shown.board);
    const board = open[0] && snaps[open[0].i].shown!.board;
    const pair = open.filter((d) => snaps[d.i].shown!.board === board);
    if (pair.length < 2) return;
    const [a, b] = [r.pick(pair), r.pick(pair.filter((d) => d !== pair[0]))].sort((x, y) => x.i - y.i);
    if (a === b) return;
    const cards = snaps[a.i].boards[board]?.cards ?? [];
    if (!cards.length) return;
    const ids = cards.map((c) => c.id).sort();
    const n = r.int(ids.length), id = ids[n], card = cards.find((c) => c.id === id)!;
    const color = 1 + ((card.color ?? 1) % 5), ta = `probe a ${r.int(1e6)}`, tb = `probe b ${r.int(1e6)}`;
    for (const d of [a, b]) d.link.blocked = { server: true, relay: true };
    await this.op(a, disjoint ? { op: "color", n, count: 1, color } : { op: "type", n, text: ta });
    await this.op(b, { op: "type", n, text: tb });
    await this.runUntil(V.now + 2000);
    for (const d of [a, b]) {
      d.link.blocked = { server: false, relay: false };
      await this.op(d, { op: "retry", changed: true });
    }
    await this.runUntil(V.now + 60_000);
    const after = (await this.command(this.devices[0], { cmd: "state" })).boards[board];
    const got = after?.cards.find((c) => c.id === id);
    const texts = new Set(after?.cards.map((c) => c.text));
    const lost = disjoint ? (got?.color !== color ? "the recolour" : got?.text !== tb ? "the text" : null) : !texts.has(ta) || !texts.has(tb) ? "a text" : null;
    if (lost) this.violation(a.i, `probe ${this.probes = (this.probes ?? 0) + 1}`, `${lost} edited alongside device ${b.i} was lost in the merge`);
  }

  async check() {
    this.phase = "done";
    const snaps = [];
    for (const d of this.devices) snaps.push(await this.command(d, { cmd: "state" }));
    const problems: Problem[] = [];
    const canon = (s: Snapshot) => stable(s.boards);
    const want = canon(snaps[0]);
    const ids = this.devices.map((d) => d.me.device), names = this.devices.map((d) => d.me.name);
    for (const [id, by] of Object.entries(snaps[0].makers)) if (!names.includes(by as string)) problems.push({ dev: 0, problem: `${id} is by ${by}, none of the devices` });
    for (const [i, s] of snaps.entries()) {
      const d = this.devices[i];
      if (canon(s) !== want) problems.push({ dev: i, problem: "boards differ from device 0's", diff: firstDiff(snaps[0].boards, s.boards) });
      if (stable(s.makers) !== stable(snaps[0].makers)) problems.push({ dev: i, problem: "cards are by others than on device 0", diff: firstDiff(snaps[0].makers, s.makers) });
      if (stable(s.writers) !== stable(snaps[0].writers)) problems.push({ dev: i, problem: "cards' sides are by others than on device 0", diff: firstDiff(snaps[0].writers, s.writers) });
      // nothing is seen in a run: new is all the others added since this device's first pull
      const { unseen, gone, changed, due: rewritten, misnamed } = (await this.command(d, { cmd: "news" })) as News, before = new Set([...d.known, ...gone]), got = new Set(unseen);
      const due = new Set(Object.entries(s.makers).filter(([id, by]) => by !== d.me.name && !before.has(id)).map(([id]) => id));
      const missed = [...due].filter((id) => !got.has(id)), extra = unseen.filter((id) => !due.has(id));
      if (missed.length || extra.length) problems.push({ dev: i, problem: "keeps other cards as new than the others added since its first pull", diff: { path: "", missing: missed, extra } });
      // and changed is each side another wrote since this device did, or first had the card, but on a card that is new
      const unmarked = rewritten.filter((k) => !changed.includes(k)), marked = changed.filter((k) => !rewritten.includes(k));
      if (unmarked.length || marked.length) problems.push({ dev: i, problem: "keeps other sides as changed than the others wrote since", diff: { path: "", missing: unmarked, extra: marked } });
      if (misnamed.length) problems.push({ dev: i, problem: "is named for texts it never wrote", diff: { path: "", missing: [], extra: misnamed } });
      if (s.pending) problems.push({ dev: i, problem: `${s.pending} records pending` });
      if (s.shown && !s.shown.same) problems.push({ dev: i, problem: "the open board shows other than its store" });
      // each stacks for itself, and all measure alike here: what one shows of a board, the others do
      const first = snaps.findIndex((x) => x.shown?.board === s.shown?.board);
      const [here, there] = [s, snaps[first]].map((x) => x.shown && byId(x.shown.places));
      if (stable(here) !== stable(there)) problems.push({ dev: i, problem: `shows cards' places or lanes' heights other than device ${first}`, diff: firstDiff(there, here) });
      for (const [b, n] of Object.entries(s.overlays)) if (n) problems.push({ dev: i, problem: `${n} overlaid items on ${b}` });
      if (s.mine) problems.push({ dev: i, problem: `holds ${s.mine} items` });
      if (!s.connected) problems.push({ dev: i, problem: "live layer not connected" });
      if (s.status !== "synced") problems.push({ dev: i, problem: `status ${s.status}` });
      const others = ids.filter((x) => x !== d.me.device).sort();
      const missing = others.filter((x) => !s.seen.includes(x));
      if (missing.length) problems.push({ dev: i, problem: `does not see ${missing.length} of the others` });
    }
    const lost = this.account?.lost(snaps.flatMap((s) => Object.values(s.boards)));
    for (const c of lost?.cards ?? []) problems.push({ dev: c.by, problem: "a card nobody let go is gone from every device", diff: { path: c.card, want: `made at ${(c.at / 1000).toFixed(1)} s`, got: null } });
    for (const w of lost?.words ?? []) problems.push({ dev: w.by, problem: "words nobody let go are gone from every device", diff: { path: w.card, want: `${JSON.stringify(w.text)}, written at ${(w.at / 1000).toFixed(1)} s`, got: null } });
    for (const v of this.violations?.values() ?? []) problems.push(v);
    const held = this.relay.holds();
    if (Object.keys(held).length) problems.push({ problem: `relay holds ${JSON.stringify(held)}` });
    const hash = createHash("sha256").update(JSON.stringify(this.trace)).update(want).digest("hex").slice(0, 16);
    return { ok: problems.length === 0, problems, hash, trace: this.trace, stats: this.stats, cards: Object.values(snaps[0].boards).reduce((n, b) => n + b.cards.length, 0) };
  }
}

/** JSON with every object's keys sorted, as the two kinds of device order them differently. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/** A card's top or a lane's height by its id. */
const byId = (places: [string, number][]) => Object.fromEntries(places);

function firstDiff(a: unknown, b: unknown, path = ""): Diff | null {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return { path, want: a, got: b };
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) {
    const ka = new Set(a.map((x) => x?.id)), kb = new Set(b.map((x) => x?.id));
    return { path, missing: [...ka].filter((x) => !kb.has(x)), extra: [...kb].filter((x) => !ka.has(x)) };
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}/${k}`);
    if (d) return d;
  }
  return null;
}
