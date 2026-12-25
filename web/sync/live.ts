// A space's live layer over its relay: who is here and where, what they hold, and their edits as they happen, as
// BreezyKit's Live; see the multiplayer and lean sync designs. Bodies are sealed with the space key, so the relay reads
// none of them; a version 2 channel carries compact bodies unsealed.
import { steadyClock } from "./steady.ts";
import { encode, decode } from "./base64.ts";
import { LIVE_FIELDS } from "./overlay.ts";
import type { Caret, Fields, LiveItem, LiveItems, Starts } from "./overlay.ts";
import { Track } from "./track.ts";
import { Direct } from "./direct.ts";
import type { PeerTransport } from "./direct.ts";
import { RTCTransport } from "./rtc.ts";
import { CursorEncoder, LiveEncoder, LiveDecoder, isCompact } from "./compact.ts";
import type { CursorBody, LiveBody, Stamp } from "./compact.ts";
import { relayFrame, parseRelayFrame } from "./frames.ts";
import type { SpaceKeys } from "./crypto.ts";
import type { Pushed, Sealed } from "./engine.ts";

/** A WebSocket, or a stand-in for one. */
export interface Socket {
  binaryType: BinaryType;
  readonly readyState: number;
  onopen: ((e: Event) => void) | null;
  onmessage: ((e: MessageEvent) => void) | null;
  onclose: ((e: CloseEvent) => void) | null;
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(): void;
}
/** This device as others see it. */
export interface Me {
  device: string;
  name: string;
}
export interface Person extends Me {
  colour: string;
}
export interface BoardPoint {
  board: string;
  x: number;
  y: number;
}
/** Where this device is: its board, every board it shows, and what it selected. */
export interface Presence {
  board: string | null;
  boards: string[];
  selection: string[];
}
/** What another connection said about itself, and what it does. */
interface Peer {
  person: Person | null;
  v?: number;
  /** Its keyframes and JSON bodies name all it still tells, and it tells on what it finished and still holds (#720):
   * its presence says version 3. One from before leaves out of them what it finished. */
  whole?: boolean;
  board: string | null;
  boards?: string[] | null;
  selection: string[];
  cursor: BoardPoint | null;
  cursorAt: number;
  heard: number;
  overlay: Map<string, Fields>;
  overlayBoard: string | null;
  caret: Caret | null;
  /** A pushed version, since `awaitingAt`. */
  awaiting: number;
  awaitingAt: number;
  pushedSeq: number;
  cursorTrack: Track | null;
  motion: Map<string, Track>;
  seqs: { cursor?: number; live?: number };
  /** Overlay or caret id → `{at, seq}` of its last live body that came while its sender did not hold it. */
  unheld: Map<string, { at: number; seq: number }>;
}
/** The live body of this device's gesture, or of an edit outside one (`once`). */
interface LastLive {
  board: string;
  items: LiveItems;
  caret: Caret | null;
  starts: Starts;
  once?: boolean;
}
/** A body off the wire, unchecked. */
type Body = { [k: string]: unknown };

export const PALETTE = ["#e5484d", "#f76b15", "#12a594", "#8e4ec6", "#3e63dd", "#e93d82", "#ad7f58", "#00a2c7"];
export const SEND_MS = 25;
export const DIRECT_SEND_MS = 8;
export const HEARTBEAT_MS = 5_000;
export const CURSOR_REPEAT_MS = 100;
export const PRESENCE_MS = 15_000;
export const GONE_MS = 30_000;
export const HOLD_GRACE_MS = 1_000;
/** How long overlays wait at most for the pull of a version their sender pushed, past a slow network's retries: should it
 * never come, they would stay for good. */
export const PUSHED_WAIT_MS = 60_000;
/** How long a hidden app's live layer stays open at most for a push under way, as the push may never be answered. */
export const LEAVE_MS = 2_000;
let leaves = 0;
export const IDLE_CURSOR_MS = 60_000;
export const MAX_BACKOFF_MS = 30_000;
export const PING_MS = 5_000;
export const PONG_TIMEOUT_MS = 3_000;
/** While another holds something, its bodies come every SEND_MS at most, so a relay quiet this long is asked sooner, and
 * must answer within HELD_PONG_MS. A holder standing still sends nothing, so quiet alone does not drop the socket. */
export const HELD_PING_MS = 1_000;
export const HELD_PONG_MS = 1_500;
/** The most one connection may hold: the relay refuses a hold past it whole (relay/src/holds.js). */
export const MAX_HELD = 500;
/** Sending after hearing nothing from the relay this long asks it to answer, so that a socket a network change left
 * dead is found while someone is busy. */
export const QUIET_MS = 2_000;
/** A socket the relay has not welcomed this long after opening is given up on, as one opened while the network went
 * may never open or close. */
export const WELCOME_MS = 5_000;
/** A connection that worked this long is opened again at once when it drops. */
export const QUICK_RETRY_MS = 5_000;
const MAX_FRAME = 65_536;
const MAX_PUSHED = 60_000;
const enc = new TextEncoder(), dec = new TextDecoder();

/** The live fields that move, played back through a track. */
const MOVING = ["pos", "size", "w"] as const;
/** Coordinates kept this close to 0, so that playing back between two stays finite. */
const LIMIT = 1e7;
const clamp = (v: number) => Math.min(LIMIT, Math.max(-LIMIT, v));
const round = (v: number, by: number) => Math.round(v * by) / by;
/** `items` with their moving fields clamped, and rounded to `by` when given. */
const trimmed = (items: LiveItems, by?: number): LiveItems => Object.fromEntries(Object.entries(items).map(([id, f]) => {
  const out: LiveItem = { ...f };
  for (const k of MOVING) {
    const fit = (v: unknown) => (Number.isFinite(v) ? (by ? round(clamp(v as number), by) : clamp(v as number)) : v);
    if (k in f) (out as Fields)[k] = Array.isArray(f[k]) ? f[k].map(fit) : fit(f[k]);
  }
  return [id, out];
}));
/** Whether peer `p`'s presence shows `board`. */
const shows = (p: Peer, board: string) => (p.boards ? p.boards.includes(board) : p.board === board);
/** The relay's number for connection `id`; null for one it does not name with digits. */
const connNumber = (id: string) => (/^\d{1,10}$/.test(id) ? Number(id) : null);
/** How long `bytes` are as base64url. */
const b64Length = (bytes: Uint8Array) => Math.ceil((bytes.length * 4) / 3);
const numbers = (v: unknown): number[] | null => (Number.isFinite(v) ? [clamp(v as number)] : Array.isArray(v) && v.length && v.every(Number.isFinite) ? v.map(clamp) : null);
/** Whether `v` is a whole number that BreezyKit reads exactly, within ±2^53. */
const integral = (v: unknown): v is number => Number.isInteger(v) && Math.abs(v as number) <= 2 ** 53;

export const colourOf = (device: string): string => PALETTE[(decode(device)?.[0] ?? 0) % PALETTE.length];

/** One or two letters for avatars. */
export function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0].toUpperCase()).join("") || "?";
}

const personOf = (device: string, name: string): Person => ({ device, name, colour: colourOf(device) });
const pointOf = (c: Body | null | undefined): BoardPoint | null => (c && typeof c.board === "string" && Number.isFinite(c.x) && Number.isFinite(c.y) ? { board: c.board, x: clamp(c.x as number), y: clamp(c.y as number) } : null);
const caretOf = (c: Body | null | undefined): Caret | null =>
  c && typeof c.id === "string" && typeof c.back === "boolean" && integral(c.at) && c.at >= 0 ? { id: c.id, back: c.back, at: c.at } : null;
const pick = (f: Body): Fields => Object.fromEntries(Object.entries(f).filter(([k]) => k === "kind" || (k === "gone" && f.gone === true) || LIVE_FIELDS.includes(k)));
const holdsFrom = (h: unknown) => new Map(Object.entries((h ?? {}) as Body).filter(([, ids]) => Array.isArray(ids)).map(([k, ids]) => [k, new Set(ids as string[])]));

/** Runs `go` at most every `ms`: once the calls made meanwhile are done when it may, else once when it may again. */
class Gate {
  declare live: Live;
  declare ms: number;
  declare go: () => void;
  sent: number;
  queued: boolean;

  constructor(live: Live, ms: number, go: () => void) {
    Object.assign(this, { live, ms, go });
    this.sent = -Infinity;
    this.queued = false;
  }

  run() {
    if (this.queued) return;
    this.queued = true;
    const fire = () => {
      this.queued = false;
      this.sent = this.live.now();
      this.go();
    };
    const wait = this.ms - (this.live.now() - this.sent);
    // a cursor and a live edit from one event go as one body
    if (wait <= 0) queueMicrotask(fire);
    else this.live.schedule(wait, fire);
  }
}

/** One way out, the open channels or the relay: its gate, its compact encoders, and what waits to go. */
class Pipe {
  declare direct: boolean;
  declare encoders: { cursor: CursorEncoder; live: LiveEncoder };
  gate: Gate;
  /** Who each encoder last sent to; another set starts from a keyframe. */
  to: { cursor: string | null; live: string | null };
  cursor: boolean;
  /** The cursor waiting is the channels' resend of the last one. */
  repeat: boolean;
  live: boolean;
  /** The next cursor goes to everyone: this device's cursor moved to another board. */
  everyone: boolean;

  constructor(live: Live, direct: boolean, ms: number) {
    Object.assign(this, { direct, encoders: { cursor: new CursorEncoder(), live: new LiveEncoder() } });
    this.gate = new Gate(live, ms, () => live.flush(this));
    this.to = { cursor: null, live: null };
    this.cursor = false;
    this.repeat = false;
    this.live = false;
    this.everyone = false;
  }

  /** `body` as compact bytes for `ids`, null when it cannot be put so. */
  compact(kind: "cursor" | "live", ids: string[], body: CursorBody | LiveBody, stamp: Stamp): Uint8Array<ArrayBuffer> | null {
    const key = ids.join(" ");
    if (key !== this.to[kind]) this.encoders[kind].reset();
    this.to[kind] = key;
    try {
      return this.encoders[kind].encode(body as CursorBody & LiveBody, stamp);
    } catch (e) {
      if (e instanceof RangeError) return null;
      throw e;
    }
  }

  /** The next live body starts a gesture. */
  restart(): void {
    this.encoders.live.reset();
    this.to.live = null;
  }
}

export class Live {
  declare relay: string;
  declare space: string;
  declare keys: SpaceKeys;
  declare me: Me;
  declare makeSocket: (url: string) => Socket;
  declare now: () => number;
  declare clock: () => number;
  declare schedule: (ms: number, fn: () => void) => unknown;
  /** What `at` in this device's bodies counts from. */
  started: number;
  seq: number;
  ws: Socket | null;
  id: string | null;
  /** The last connection this layer had, which the next one replaces. */
  lastId: string | null;
  wanted: boolean;
  /** Which `closeAfter` is waiting to close, 0 for none. */
  leaving = 0;
  failures: number;
  retrying: boolean;
  /** Counts back-offs, so that one overtaken by an earlier reconnect does nothing. */
  retries: number;
  /** After the relay refused the token: this layer stays closed. A new one comes when the server names another relay,
   * or at the next launch. */
  stopped: boolean;
  /** When the relay last said anything, and last welcomed this layer. */
  heardAt: number;
  welcomedAt: number;
  /** When a ping went out that nothing has answered yet, and how long it has to be answered. */
  pingWaiting: number | null;
  pongTimeout: number;
  /** Connection id → what it said and does. */
  peers: Map<string, Peer>;
  /** Connection id → its compact bodies' decoders, one per pipe. */
  decoders: Map<string, { direct: LiveDecoder; relay: LiveDecoder }>;
  /** Connection id → the ids it holds. */
  holds: Map<string, Set<string>>;
  /** What this connection holds, or has asked to. */
  mine: Set<string>;
  /** What gestures that ended, and edits outside one, changed of items still held, and on which board. */
  carried = new Map<string, { board: string; fields: LiveItem }>();
  /** Pulled since the relay welcomed it: what others did while it was away is in. */
  current = false;
  presence: Presence;
  cursor: BoardPoint | null;
  cursorBoard: string;
  presenceSent: number;
  /** Cursors the channels have sent, which a later one keeps from being sent again. */
  cursorSends: number;
  lastLive: LastLive | null;
  /** The last seq sent when the push under way began. */
  pushSeq: number;
  channels: Pipe;
  relayPipe: Pipe;
  /** When a frame last reached the relay, which keeps this connection's holds there while it hears from it. */
  relaySent: number;
  storeCursor: number;
  out: Promise<unknown>;
  in: Promise<unknown>;
  onChange: () => void;
  onPushed: (version: number, extra: { epoch: unknown; records: Sealed[] } | null) => unknown;
  onRefused: (ids: Set<string>) => void;
  onUnauthorized: () => void;
  /** After the relay welcomed this connection: the network works, and pushes announced meanwhile were missed. */
  onWelcome: () => void;
  /** For the app's recorder: what the relay said, and the changes this layer sent and took, never a cursor. */
  note: (what: string, data?: { [k: string]: number | string | boolean }) => void;
  /** The other connections in the space, as the relay names them → when each joined or was last heard. */
  roster: Map<string, number>;
  direct: Direct | null;
  declare openedAt: number;
  declare storeEpoch: string | null | undefined;
  declare pushWaits: LastLive | null;

  constructor({ relay, space, keys, me, socket = (url) => new WebSocket(url), now = steadyClock(), clock = () => performance.now(), schedule = (ms, fn) => setTimeout(fn, ms), peerTransport = typeof RTCPeerConnection === "function" ? () => new RTCTransport() : null }: {
    relay: string;
    space: string;
    keys: SpaceKeys;
    me: Me;
    socket?: (url: string) => Socket;
    now?: () => number;
    clock?: () => number;
    schedule?: (ms: number, fn: () => void) => unknown;
    peerTransport?: (() => PeerTransport) | null;
  }) {
    Object.assign(this, { relay, space, keys, me, makeSocket: socket, now, clock, schedule });
    this.started = clock();
    this.seq = 0;
    this.ws = null;
    this.id = null;
    this.lastId = null;
    this.wanted = false;
    this.failures = 0;
    this.retrying = false;
    this.retries = 0;
    this.stopped = false;
    this.heardAt = -Infinity;
    this.welcomedAt = Infinity;
    this.pingWaiting = null;
    this.pongTimeout = PONG_TIMEOUT_MS;
    this.peers = new Map();
    this.decoders = new Map();
    this.holds = new Map();
    this.mine = new Set();
    this.presence = { board: null, boards: [], selection: [] };
    this.cursor = null;
    this.cursorBoard = "";
    this.presenceSent = -Infinity;
    this.cursorSends = 0;
    this.lastLive = null;
    this.pushSeq = 0;
    this.channels = new Pipe(this, true, DIRECT_SEND_MS);
    this.relayPipe = new Pipe(this, false, SEND_MS);
    this.relaySent = -Infinity;
    this.storeCursor = 0;
    this.out = Promise.resolve();
    this.in = Promise.resolve();
    this.onChange = () => {};
    this.onPushed = () => {};
    this.onRefused = () => {};
    this.onUnauthorized = () => {};
    this.onWelcome = () => {};
    this.note = () => {};
    this.roster = new Map();
    this.direct = peerTransport && new Direct(peerTransport(), {
      now,
      relay: (to, body) => this.send(body, to),
      message: (from, data) => (this.in = this.in.then(() => (typeof data === "string" ? this.opened(from, decode(data), "direct") : this.take(from, data, "direct", true))).catch(() => {})),
      change: () => {
        // a channel opened or closed: a peer moved between pipes, so each pipe's next body is a keyframe
        for (const p of this.pipes) p.to = { cursor: null, live: null };
        this.onChange();
      },
      // the relay socket often shares the network that went
      lost: () => this.probe(),
    });
  }

  get connected(): boolean {
    return this.id !== null;
  }

  /** Opens unless open already, waiting to retry, or refused for good. */
  connect(): void {
    this.wanted = true;
    if (!this.ws && !this.retrying && !this.stopped) this.open();
  }

  /** The network may have changed, as when the app shows again: a socket open now must answer within PONG_TIMEOUT_MS,
   * and one waiting to retry opens now. When it did change (`changed`), as when it comes back, a socket open now is
   * replaced at once: it was on the network that went. */
  check(changed = false): void {
    if (!this.wanted || this.stopped) return;
    if (this.connected && !changed) return this.probe();
    if (this.connected) {
      const ws = this.ws;
      this.reset();
      this.ws = null;
      ws!.close();
    }
    // just opened, as when the app shows again; one opened before the network came back may never open
    if (this.ws && !changed && this.now() - this.openedAt < PONG_TIMEOUT_MS) return;
    if (this.ws) {
      // still opening, maybe over the network that went
      const ws = this.ws;
      this.ws = null;
      ws.close();
    }
    this.retrying = false;
    this.retries++;
    this.failures = 0;
    this.open();
  }

  /** Asks the relay to answer, unless it was asked already; a socket that does not answer in time is given up on. */
  probe(): void {
    if (!this.connected || this.pingWaiting !== null || this.ws!.readyState !== 1) return;
    const sent = (this.pingWaiting = this.now());
    this.pongTimeout = this.taken().size ? HELD_PONG_MS : PONG_TIMEOUT_MS;
    this.ws!.send("ping");
    this.schedule(this.pongTimeout, () => this.pingWaiting === sent && this.unanswered());
  }

  probeIfQuiet(): void {
    if (this.now() - this.heardAt >= QUIET_MS) this.probe();
  }

  /** Whether the socket left a ping unanswered too long, and so was dropped. */
  unanswered(): boolean {
    if (!this.connected || this.pingWaiting === null || this.now() - this.pingWaiting < this.pongTimeout) return false;
    const ws = this.ws;
    this.dropped(1006);
    ws?.close();
    return true;
  }

  /** Closes: the relay drops what it held, and `connect` asks again for what a gesture still under way holds. */
  close(): void {
    if (this.ws) this.note("relay closed", { holding: this.mine.size });
    this.wanted = false;
    this.leaving = 0;
    // opening again, as when the app shows again, need not wait out a back-off
    this.retrying = false;
    this.retries++;
    this.lastLive = null;
    for (const p of this.pipes) p.restart();
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.reset();
  }

  /** Closes as the app is hidden: once `busy`, the sync cycle that pushes what was just written, has settled and what
   * it announced has gone, LEAVE_MS from now at most, unless `connect` asks for the socket again meanwhile. Closing at
   * once took the text off others' boards until their next poll, the `pushed` that brings it told to nobody (#578). */
  closeAfter(busy: Promise<unknown> | null): void {
    if (this.leaving && !this.wanted) return;
    if (!busy || !this.connected) return this.close();
    this.wanted = false;
    const n = (this.leaving = ++leaves);
    const end = () => n === this.leaving && (this.wanted ? (this.leaving = 0) : this.close());
    this.schedule(LEAVE_MS, end);
    busy.catch(() => {}).then(() => this.out).then(end);
  }

  open(): void {
    const url = new URL(this.relay);
    url.searchParams.set("space", this.space);
    const ws = this.makeSocket(url.href);
    this.openedAt = this.now();
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => ws === this.ws && this.frame({ t: "auth", token: encode(this.keys.relayToken), v: 2, ...(this.lastId && { replaces: this.lastId }) });
    ws.onmessage = ({ data }) => {
      if (ws !== this.ws) return;
      // anything from the relay shows the socket is alive
      this.pingWaiting = null;
      this.heardAt = this.now();
      this.in = this.in.then(() => (typeof data === "string" ? this.received(data) : this.receivedFrame(new Uint8Array(data)))).catch(() => {});
    };
    ws.onclose = (e) => ws === this.ws && this.dropped(e.code);
  }

  /** The socket closed with `code`, or was given up on: reconnects after a back-off, unless the token was refused. */
  dropped(code: number): void {
    this.note("relay dropped", { code, wanted: this.wanted });
    this.ws = null;
    this.reset();
    if (code === 4001) {
      this.stopped = true;
      return this.onUnauthorized();
    }
    if (!this.wanted) return;
    // at once after a connection that worked a while, as one a network change ended; else after a back-off
    const quick = this.failures === 0 && this.now() - this.welcomedAt >= QUICK_RETRY_MS;
    const delay = quick ? 0 : Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.failures);
    this.failures++;
    this.note("relay again", { wait: delay, failures: this.failures });
    const n = ++this.retries;
    this.retrying = true;
    this.schedule(delay, () => {
      if (n !== this.retries) return;
      this.retrying = false;
      if (this.wanted && !this.ws && !this.stopped) this.open();
    });
  }

  reset(): void {
    const had = this.connected || this.peers.size || this.holds.size;
    // the relay may not know yet that this connection is gone: the next one names it
    if (this.id !== null) this.lastId = this.id;
    this.id = null;
    this.current = false;
    this.pingWaiting = null;
    this.peers.clear();
    this.decoders.clear();
    this.holds.clear();
    this.roster.clear();
    this.direct?.reset();
    if (had) this.onChange();
  }

  /** A frame to the relay, after everything sent before it. */
  frame(f: object): void {
    const ws = this.ws;
    this.out = this.out.then(() => {
      if (ws !== this.ws || ws!.readyState !== 1) return;
      ws!.send(JSON.stringify(f));
      this.relaySent = this.now();
      this.probeIfQuiet();
    });
  }

  get pipes(): Pipe[] {
    return [this.channels, this.relayPipe];
  }

  /** `plain` sealed; null when too big to send. */
  async seal(plain: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
    const sealed = await this.keys.sealLive(plain);
    return b64Length(sealed) > MAX_FRAME - 100 ? null : sealed;
  }

  /** Sealed `plain` through the relay to connection `to`, or to everyone else when null, after everything sent before it;
   * resolves to whether it went out. A relay that names connections without digits predates binary frames, so it gets
   * `{to?, body}` as JSON. */
  post(plain: Uint8Array<ArrayBuffer>, to: string | null, fallback?: Uint8Array<ArrayBuffer>): Promise<boolean> {
    if (!this.connected) return Promise.resolve(false);
    const ws = this.ws;
    const binary = connNumber(this.id!) !== null;
    const conn = to === null ? null : connNumber(to);
    if (binary && to !== null && conn === null) return Promise.resolve(false);
    const sent = this.out.then(async () => {
      let sealed = await this.seal(plain);
      if (fallback && (!sealed || b64Length(sealed) > MAX_PUSHED)) sealed = await this.seal(fallback);
      if (!sealed || ws !== this.ws || ws!.readyState !== 1) return false;
      ws!.send(binary ? relayFrame(conn, sealed) : JSON.stringify(to === null ? { body: encode(sealed) } : { to, body: encode(sealed) }));
      this.relaySent = this.now();
      this.probeIfQuiet();
      return true;
    }).catch(() => false);
    this.out = sent;
    return sent;
  }

  /** A JSON body to everyone else, or to connection `to`, or `fallback` instead if that is over MAX_PUSHED. */
  send(body: object, to?: string | null, fallback?: object): Promise<boolean> {
    const json = (b: object) => enc.encode(JSON.stringify(b));
    return this.post(json(body), to ?? null, fallback && json(fallback));
  }

  /** Roster connections that see `board`, or all of them for null: by their `boards`, else their `board`, and any not
   * heard from yet. */
  recipients(board: string | null): string[] {
    return [...this.roster.keys()].filter((id) => {
      const p = this.peers.get(id);
      return board === null || !p?.person || shows(p, board);
    });
  }

  /** Whether peer `p` sees this device's cursor board, and the board of its gesture under way. */
  watches(p: Peer): { cursor: boolean; live: boolean } {
    return {
      cursor: Boolean(p.person && this.cursorBoard && shows(p, this.cursorBoard)),
      live: Boolean(p.person && this.mine.size && this.lastLive && shows(p, this.lastLive.board)),
    };
  }

  /** Peer `p` came to see this device's cursor or gesture, which `was` says it did not: they go again as they are now.
   * A keyframe when it was not among its pipe's last recipients; a peer without presence was, so it gets a delta on
   * what it was sent before. */
  caughtUp(p: Peer, was: { cursor: boolean; live: boolean }): void {
    const now = this.watches(p);
    for (const pipe of this.pipes) {
      if (now.cursor && !was.cursor) pipe.cursor = true;
      if (now.live && !was.live) pipe.live = true;
      if (pipe.cursor || pipe.live) pipe.gate.run();
    }
  }

  stamp(): Stamp {
    return { seq: ++this.seq, at: this.clock() - this.started, now: this.now() };
  }

  /** What waits on `pipe`: the latest live body for its board, with the cursor inside for compact recipients during a
   * gesture, then the latest cursor for whom that did not reach. */
  flush(pipe: Pipe): void {
    if (!this.connected) return;
    const live = pipe.live ? this.lastLive : null, cursor = pipe.cursor, everyone = cursor && pipe.everyone;
    const repeat = pipe.repeat;
    pipe.live = pipe.cursor = pipe.repeat = false;
    if (cursor) pipe.everyone = false;
    // the channels never resend, so the last cursor, maybe a hide, goes once more, to the same people, when the
    // pointer is still
    if (cursor && pipe.direct && !repeat) {
      const n = ++this.cursorSends;
      this.schedule(CURSOR_REPEAT_MS, () => {
        if (n !== this.cursorSends || pipe.cursor) return;
        [pipe.cursor, pipe.repeat] = [true, true];
        if (everyone) pipe.everyone = true;
        pipe.gate.run();
      });
    }
    const c = this.cursor;
    const fold = cursor && !everyone && live && this.mine.size && c?.board === live.board ? [c.x, c.y] : null;
    let folded: string[] = [];
    if (live) {
      const items = this.withCarried(live.board, live.items);
      const json = { t: "live", board: live.board, items: trimmed(items, 100), caret: live.caret };
      folded = this.emit(pipe, "live", this.recipients(live.board), { ...live, items, cursor: fold }, json);
      if (live.once) {
        // the next body starts afresh, and nothing repeats this one
        pipe.restart();
        if (!this.pipes.some((p) => p.live)) {
          // a push that began while it waited holds it
          if (this.pushWaits === live) [this.pushSeq, this.pushWaits] = [this.seq, null];
          if (this.lastLive === live) this.lastLive = null;
        }
      }
    }
    if (!cursor) return;
    const ids = this.recipients(everyone ? null : this.cursorBoard);
    const json = { t: "cursor", board: this.cursorBoard, x: c ? round(c.x, 100) : null, y: c ? round(c.y, 100) : null };
    this.emit(pipe, "cursor", ids, { board: this.cursorBoard, x: c?.x ?? null, y: c?.y ?? null }, json, fold ? folded : []);
  }

  /** A cursor or live body to those of `ids` on `pipe`, but `folded`, which had it inside the live body: compact where
   * they read it, else JSON; → who got it compact. */
  emit(pipe: Pipe, kind: "cursor" | "live", ids: string[], body: CursorBody | LiveBody, json: object, folded: string[] = []): string[] {
    ids = ids.filter((id) => (this.direct?.isOpen(id) ?? false) === pipe.direct && !folded.includes(id));
    // whoever this pipe's encoder last sent to missed this body, unless it came inside the live body
    if (!ids.length && !folded.length) pipe.to[kind] = null;
    if (!ids.length) return [];
    const stamp = this.stamp();
    const plain = () => enc.encode(JSON.stringify({ ...json, at: round(stamp.at, 10), seq: stamp.seq }));
    if (pipe.direct) {
      const v2 = ids.filter((id) => this.direct!.version(id) === 2), v1 = ids.filter((id) => !v2.includes(id));
      if (!v2.length && !folded.length) pipe.to[kind] = null;
      const bytes = v2.length ? pipe.compact(kind, v2, body, stamp) : null;
      if (bytes) for (const id of v2) this.direct!.sendBytes(id, bytes);
      if (v1.length) {
        const text = plain();
        this.out = this.out.then(async () => {
          const sealed = await this.seal(text);
          if (sealed) for (const id of v1) this.direct!.send(id, encode(sealed));
        }).catch(() => {});
      }
      return bytes ? v2 : [];
    }
    const to = ids.length === 1 ? ids[0] : null;
    if (ids.every((id) => this.peers.get(id)?.v === 2)) {
      const bytes = pipe.compact(kind, ids, body, stamp);
      if (bytes) this.post(bytes, to);
      return bytes ? ids : [];
    }
    // its compact encoder's last body did not reach these
    pipe.to[kind] = null;
    this.post(plain(), to);
    return [];
  }

  async received(text: string): Promise<void> {
    if (text === "pong") return;
    let m: Body | null;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    switch (m?.t) {
      case "welcome":
        this.id = m.id as string;
        this.failures = 0;
        this.welcomedAt = this.now();
        this.heardAt = this.now();
        this.holds = holdsFrom(m.holds);
        this.roster = new Map((Array.isArray(m.peers) ? m.peers.filter((p) => typeof p === "string") : []).map((p) => [p, this.now()]));
        this.direct?.welcome([...this.roster.keys()]);
        this.note("relay welcome", { id: this.id, peers: this.roster.size });
        this.sendPresence();
        if (this.mine.size && this.mine.size <= MAX_HELD) this.frame({ t: "hold", ids: [...this.mine].sort() });
        // what this device pushed while its last socket was dead, as after a network change, was announced to nobody
        if (this.storeCursor > 0) this.send({ t: "pushed", version: this.storeCursor });
        this.onWelcome();
        return this.onChange();
      case "join":
        this.note("relay join", { id: m.id as string });
        this.roster.set(m.id as string, this.now());
        return this.sendPresence(m.id as string);
      case "leave":
        this.note("relay leave", { id: m.id as string });
        this.peers.delete(m.id as string);
        this.decoders.delete(m.id as string);
        this.holds.delete(m.id as string);
        this.roster.delete(m.id as string);
        this.direct?.leave(m.id as string);
        return this.onChange();
      case "holds":
        this.holds = holdsFrom(m.holds);
        this.dropReleased();
        return this.onChange();
      case "refused":
        if (Array.isArray(m.ids) && m.ids.length) {
          this.note("relay refused", { items: m.ids.length });
          this.onRefused(new Set(m.ids));
        }
        return;
    }
    if (typeof m?.from === "string" && typeof m.body === "string") await this.opened(m.from, decode(m.body), "relay");
  }

  /** A binary frame from the relay: the sender's number, then the sealed body. */
  async receivedFrame(bytes: Uint8Array): Promise<void> {
    const f = parseRelayFrame(bytes);
    if (f) await this.opened(String(f.from), f.body, "relay");
  }

  /** A sealed body from connection `from`, through `pipe`. */
  async opened(from: string, sealed: Uint8Array | null, pipe: "direct" | "relay"): Promise<void> {
    let plain;
    try {
      plain = await this.keys.openLive(sealed!);
    } catch {
      return;
    }
    this.take(from, plain, pipe);
  }

  /** A body from connection `from`, compact or JSON; a channel carries only cursors and live edits, and a version 2
   * channel only compact ones. */
  take(from: string, plain: Uint8Array, pipe: "direct" | "relay", compactOnly = false): unknown {
    if (!this.connected) return;
    let b: Body | null = null;
    if (isCompact(plain)) {
      if (!this.decoders.has(from)) this.decoders.set(from, { direct: new LiveDecoder(), relay: new LiveDecoder() });
      b = this.decoders.get(from)![pipe].decode(plain, this.peers.get(from)?.overlay);
    } else if (!compactOnly) {
      try {
        b = JSON.parse(dec.decode(plain));
      } catch {}
      // a JSON body is never one of changes
      if (b?.t === "live") b.whole = true;
    }
    if (!b) return;
    this.roster.set(from, this.now());
    if (["offer", "answer", "ice"].includes(b.t as string)) return pipe === "direct" || this.direct?.heard(from, b);
    if (pipe === "direct" && b.t !== "cursor" && b.t !== "live") return;
    this.heard(from, b);
  }

  heard(from: string, b: Body): void {
    const now = this.now();
    const p = this.peers.get(from) ?? ({ person: null, board: null, selection: [], cursor: null, cursorAt: 0, overlay: new Map(), overlayBoard: null, caret: null, awaiting: 0, awaitingAt: 0, pushedSeq: 0, cursorTrack: null, motion: new Map(), seqs: {}, unheld: new Map() } as Omit<Peer, "heard"> as Peer);
    p.heard = now;
    const arrival = this.clock();
    const at = Number.isFinite(b?.at) ? (b.at as number) : arrival;
    // a body older than one already taken from this connection, over either pipe, is dropped
    if ((b?.t === "cursor" || b?.t === "live") && integral(b.seq)) {
      if (b.seq <= (p.seqs[b.t] ?? 0)) return;
      p.seqs[b.t] = b.seq;
    }
    switch (b?.t) {
      case "presence": {
        if (decode(b.device)?.length !== 16) return;
        const was = this.watches(p);
        p.person = personOf(b.device as string, String(b.name ?? "").slice(0, 100));
        p.v = typeof b.v === "number" && b.v >= 2 ? 2 : 1;
        p.whole = typeof b.v === "number" && b.v >= 3;
        p.board = typeof b.board === "string" ? b.board : null;
        p.boards = Array.isArray(b.boards) ? b.boards.filter((x) => typeof x === "string") : null;
        p.selection = Array.isArray(b.selection) ? b.selection.filter((x) => typeof x === "string") : [];
        // a cursor not heard yet, as a newcomer gets it; later ones come as cursor messages, so a faded one stays faded
        if ("cursor" in b && !p.cursorAt) [p.cursor, p.cursorAt] = [pointOf(b.cursor as Body | null), now];
        this.caughtUp(p, was);
        break;
      }
      case "cursor":
        this.moved(p, pointOf(b), at, arrival);
        break;
      case "live": {
        const board = typeof b.board === "string" ? b.board : null;
        if (board !== p.overlayBoard) p.motion.clear();
        // an item's first body, not every frame of its gesture
        const fresh = Object.keys((b.items ?? {}) as object).filter((id) => board !== p.overlayBoard || !p.overlay.has(id));
        if (fresh.length) this.note("relay live in", { from, board: board ?? "none", items: fresh.join(" ") });
        p.overlayBoard = board;
        const items = (b.items ?? {}) as { [id: string]: Body | null };
        // a whole body names all its sender still tells: what it leaves out of what that one holds is told no longer
        const whole = b.whole === true && p.whole === true, named = (id: string) => !!items[id] && typeof items[id] === "object";
        if (whole) for (const id of this.holds.get(from) ?? []) if (!named(id) && p.overlay.delete(id)) p.unheld.delete(id);
        for (const [id, f] of Object.entries(items)) {
          if (!f || typeof f !== "object") continue;
          p.overlay.set(id, { ...(whole ? null : p.overlay.get(id)), ...pick(f) });
          if (whole) for (const k of MOVING) if (!(k in f)) p.motion.delete(`${id} ${k}`);
          if (this.holds.get(from)?.has(id)) p.unheld.delete(id);
          else p.unheld.set(id, { at: now, seq: integral(b.seq) ? b.seq : Infinity });
          for (const k of MOVING) {
            const v = numbers(f[k]);
            if (!v) continue;
            const key = `${id} ${k}`;
            if (!p.motion.has(key)) p.motion.set(key, new Track());
            const t = p.motion.get(key)!;
            // a value of another length than the track's cannot be played back with it
            if (t.samples.length && t.samples.at(-1)!.value.length !== v.length) continue;
            t.push(at, arrival, v);
          }
        }
        p.caret = caretOf(b.caret as Body | null);
        // its card's hold may come after it too
        if (p.caret && !this.holds.get(from)?.has(p.caret.id)) p.unheld.set(p.caret.id, { at: now, seq: integral(b.seq) ? b.seq : Infinity });
        // a cursor inside a live body counts as a cursor body with its seq
        const c = Array.isArray(b.cursor) && pointOf({ board, x: b.cursor[0], y: b.cursor[1] });
        if (c && integral(b.seq) && b.seq > (p.seqs.cursor ?? 0)) {
          p.seqs.cursor = b.seq;
          this.moved(p, c, at, arrival);
        }
        break;
      }
      case "pushed":
        if (!integral(b.version) || b.version < 0) return;
        this.note("relay pushed in", { from, version: b.version, records: Array.isArray(b.records) ? b.records.length : "none" });
        if (b.version > p.awaiting) p.awaitingAt = now;
        p.awaiting = Math.max(p.awaiting, b.version);
        // the push holds every edit this sender sent up to seq
        if (integral(b.seq)) p.pushedSeq = Math.max(p.pushedSeq, b.seq);
        break;
      default:
        return;
    }
    this.peers.set(from, p);
    if (b.t === "pushed") {
      const ok = Array.isArray(b.records) && b.records.every((r) => r && typeof r.id === "string" && typeof r.blob === "string" && integral(r.version));
      this.onPushed(b.version as number, ok ? { epoch: b.epoch, records: b.records as Sealed[] } : null);
    }
    this.dropReleased();
    this.onChange();
  }

  /** Peer `p`'s cursor is at `c`, or hidden for null, as of its sender's `at`. */
  moved(p: Peer, c: BoardPoint | null, at: number, arrival: number): void {
    if (!c || c.board !== p.cursor?.board) p.cursorTrack = null;
    if (c) (p.cursorTrack ??= new Track()).push(at, arrival, [c.x, c.y]);
    [p.cursor, p.cursorAt] = [c, this.now()];
  }

  /** Overlays of items no longer held go, unless their holder pushed a version not pulled yet. One not held yet stays
   * HOLD_GRACE_MS after its last live body, as that may come direct before the relay says it is held, unless a push
   * that holds it is in. */
  dropReleased(): void {
    const now = this.now();
    for (const [conn, p] of this.peers) {
      if (p.awaiting > this.storeCursor && now - p.awaitingAt < PUSHED_WAIT_MS) continue;
      p.awaiting = 0;
      const held = this.holds.get(conn) ?? new Set();
      for (const id of new Set([...p.overlay.keys(), ...p.unheld.keys()])) {
        const u = p.unheld.get(id);
        if (held.has(id)) p.unheld.delete(id);
        // one shown ahead of a push this device now has, as for an edit outside a gesture, goes at once
        else if (!u || now - u.at >= HOLD_GRACE_MS || u.seq <= p.pushedSeq) {
          p.overlay.delete(id);
          p.unheld.delete(id);
        }
      }
      for (const key of [...p.motion.keys()]) if (!p.overlay.has(key.slice(0, key.indexOf(" ")))) p.motion.delete(key);
      if (!held.size && !p.unheld.size) p.caret = null;
    }
  }

  /** The store pulled up to `cursor` in `epoch`: overlays waiting for it can go. A new epoch, as after a restore from a
   * backup, sets versions back: those announced before it may never come. */
  noteCursor(cursor: number, epoch?: string | null): void {
    if (epoch !== this.storeEpoch) {
      if (this.storeEpoch !== undefined) for (const p of this.peers.values()) p.awaiting = 0;
      this.storeEpoch = epoch;
      this.storeCursor = cursor;
    } else this.storeCursor = Math.max(this.storeCursor, cursor);
    this.current = this.connected;
    this.dropReleased();
    this.onChange();
  }

  /** About once a second: forgets the silent, fades still cursors, repeats presence, tells the relay a holder is still
   * here, and checks that the relay still answers. */
  tick(): void {
    const now = this.now();
    if (this.unanswered()) return;
    if (this.ws && !this.connected && now - this.openedAt >= WELCOME_MS) {
      const ws = this.ws;
      this.dropped(1006);
      return ws.close();
    }
    if (this.connected && now - this.heardAt >= (this.taken().size ? HELD_PING_MS : PING_MS)) this.probe();
    this.direct?.tick();
    let changed = false;
    // a connection that never speaks, such as one in another space with this one's token, would keep every cursor on
    // the relay
    for (const [id, heard] of this.roster) {
      if (now - heard < GONE_MS) continue;
      this.roster.delete(id);
      this.direct?.leave(id);
      changed = true;
    }
    for (const [conn, p] of this.peers) {
      if (now - p.heard > GONE_MS) {
        this.peers.delete(conn);
        this.decoders.delete(conn);
        changed = true;
      } else if (p.cursor && now - p.cursorAt > IDLE_CURSOR_MS) {
        p.cursor = null;
        changed = true;
      }
    }
    // a holder the relay has not heard from lately, as live edits may go only direct, keeps its holds there
    if (this.connected && this.mine.size && now - this.relaySent >= HEARTBEAT_MS) {
      this.relaySent = now;
      this.frame({ t: "alive" });
    }
    if ([...this.peers.values()].some((p) => p.unheld.size || p.awaiting)) {
      this.dropReleased();
      changed = true;
    }
    if (this.connected && now - this.presenceSent >= PRESENCE_MS) this.sendPresence();
    if (changed) this.onChange();
  }

  setMe(me: Me): void {
    if (me.device === this.me.device && me.name === this.me.name) return;
    this.me = me;
    this.sendPresence();
  }

  /** Where this device is: `board`, every board it shows (`boards`, `board` alone by default), and what it selected. */
  setPresence({ board, boards = board ? [board] : [], selection }: { board: string | null; boards?: string[]; selection: string[] }): void {
    const next = { board, boards, selection };
    if (JSON.stringify(next) === JSON.stringify(this.presence)) return;
    this.presence = next;
    this.sendPresence();
  }

  sendPresence(to?: string): void {
    if (!this.connected) return;
    if (!to) this.presenceSent = this.now();
    const { device, name } = this.me;
    const c = this.cursor && { board: this.cursor.board, x: round(this.cursor.x, 100), y: round(this.cursor.y, 100) };
    this.send({ t: "presence", v: 3, device, name, ...this.presence, cursor: c }, to);
  }

  /** This device's pointer on `board`; null x and y hide it. Each pipe sends the latest when its gate lets it; none while
   * nobody else is here, as a newcomer gets it with the presence sent when it joins. */
  sendCursor(board: string, x: number | null, y: number | null): void {
    this.cursor = Number.isFinite(x) && Number.isFinite(y) ? { board, x: clamp(x!), y: clamp(y!) } : null;
    if (board !== this.cursorBoard) for (const p of this.pipes) p.everyone = true;
    this.cursorBoard = board;
    if (!this.roster.size) return;
    for (const p of this.pipes) {
      [p.cursor, p.repeat] = [true, false];
      p.gate.run();
    }
  }

  /** Asks the relay for `ids`; `onRefused` tells if someone else has any. Asked again after a reconnect. Starts a
   * gesture, whose first live body is a keyframe. Past MAX_HELD it asks for none, as the relay would refuse them all and
   * end the gesture: one that big goes unguarded, live all the same. */
  hold(ids: Iterable<string>): void {
    for (const p of this.pipes) p.restart();
    const fresh = [...ids].filter((id) => !this.mine.has(id));
    if (!fresh.length) return;
    for (const id of fresh) this.mine.add(id);
    if (this.connected && this.mine.size <= MAX_HELD) this.frame({ t: "hold", ids: fresh.sort() });
  }

  /** Lets go of all it holds but `keep`, which a gesture still open holds: that one's live bodies go on. */
  release(keep: ReadonlySet<string> = new Set()): void {
    const ids = [...this.mine].filter((id) => !keep.has(id)).sort();
    // the pushes of the gestures that ended are answered: of what one still open keeps, only that one tells now, so
    // its body goes once more, without them
    const told = [...this.carried.keys()].some((id) => keep.has(id));
    this.carried.clear();
    if (told && this.lastLive && !this.lastLive.once && this.roster.size) {
      for (const p of this.pipes) {
        p.live = true;
        p.gate.run();
      }
    }
    if (!ids.length) return;
    for (const id of ids) this.mine.delete(id);
    if (this.mine.size) return void (this.connected && this.frame({ t: "release", ids }));
    this.lastLive = null;
    for (const p of this.pipes) p.restart();
    if (this.connected) this.frame({ t: "release" });
  }

  /** What the gesture under way changed of what it holds, and where the held items were when it began (`starts`, as
   * `{id: [x, y]}`); each pipe sends the latest when its gate lets it. */
  sendLive(board: string, items: LiveItems, caret: Caret | null = null, starts: Starts = {}): void {
    this.noteOut(board, items, false);
    this.lastLive = { board, items: trimmed(items), caret, starts };
    if (!this.roster.size) return;
    for (const p of this.pipes) {
      p.live = true;
      p.gate.run();
    }
  }

  /** A gesture on `board` has ended, or an edit outside one was made, having changed `items`: of those this device
   * still holds, as until the gesture's push is answered, every body tells these fields on. A keyframe, as of the next
   * gesture or edit, says all its sender still tells, and others would take what it left out from their screens before
   * the push is in. */
  finished(board: string, items: LiveItems): void {
    for (const [id, fields] of Object.entries(trimmed(items))) if (this.mine.has(id)) this.carried.set(id, { board, fields: { ...this.carried.get(id)?.fields, ...fields } });
  }

  /** `items` with what is carried of `board`, under what `items` says. */
  withCarried(board: string, items: LiveItems): LiveItems {
    const out = { ...items };
    for (const [id, c] of this.carried) if (c.board === board) out[id] = { ...c.fields, ...items[id] };
    return out;
  }

  /** What an edit outside a gesture changed of items on `board`, such as a recolour, so that others show it at once
   * rather than after its push: one keyframe, holding nothing. */
  sendEdit(board: string, items: LiveItems): void {
    if (Object.keys(items).length) this.noteOut(board, items, true);
    if (!this.roster.size || !Object.keys(items).length) return;
    for (const p of this.pipes) p.restart();
    this.lastLive = { board, items: trimmed(items), caret: null, starts: {}, once: true };
    for (const p of this.pipes) {
      p.live = true;
      p.gate.run();
    }
  }

  /** "Direct with 1 of 2 people", for the status lines, while anyone else is here. */
  directStatus(): string | null {
    const people = [...this.roster.keys()];
    if (!people.length) return null;
    const open = people.filter((id) => this.direct?.isOpen(id)).length;
    return `Direct with ${open} of ${people.length} ${people.length === 1 ? "person" : "people"}`;
  }

  /** Notes the items of a live body or an edit that the last one sent did not name, as one gesture sends a body a frame. */
  noteOut(board: string, items: LiveItems, edit: boolean): void {
    const was = this.lastLive?.board === board && !this.lastLive.once ? this.lastLive.items : {};
    const fresh = Object.keys(items).filter((id) => edit || !(id in was));
    if (fresh.length) this.note("relay live out", { board, items: fresh.join(" "), peers: this.roster.size, edit });
  }

  /** Announces a push with its records, or without them when they would not fit a frame. */
  sendPushed({ version, epoch, records }: Pick<Pushed, "version"> & Partial<Pushed>): Promise<boolean> {
    this.note("relay pushed out", { version, records: records?.length ?? "none", peers: this.roster.size });
    const seq = this.pushSeq;
    return this.send({ t: "pushed", version, epoch, records, seq }, undefined, { t: "pushed", version, seq });
  }

  /** A push is about to go with what the store has now, which holds every edit sent so far. */
  pushing(): void {
    this.pushSeq = this.seq;
    // an edit waiting for its pipe's gate gets its seq later
    this.pushWaits = this.lastLive?.once && this.pipes.some((p) => p.live) ? this.lastLive : null;
  }

  /** Ids another connection holds. */
  taken(): Set<string> {
    const out = new Set<string>();
    for (const [conn, ids] of this.holds) if (conn !== this.id) for (const id of ids) out.add(id);
    return out;
  }

  /** Who holds `id`, if another connection does. */
  holderOf(id: string): Person | null {
    for (const [conn, ids] of this.holds) if (conn !== this.id && ids.has(id)) return this.peers.get(conn)?.person ?? personOf("", "");
    return null;
  }

  /** Others' live fields on `board` as they play back now, leaving out what this device holds: its own gesture draws
   * from its model. */
  overlay(board: string): Map<string, Fields> {
    const now = this.clock();
    const out = new Map<string, Fields>();
    for (const p of this.peers.values()) {
      if (p.overlayBoard !== board) continue;
      for (const [id, f] of p.overlay) {
        if (this.mine.has(id)) continue;
        const shown = { ...f };
        for (const k of MOVING) {
          const t = p.motion.get(`${id} ${k}`);
          if (t && k in f) shown[k] = k === "w" ? t.sample(now)[0] : t.sample(now);
        }
        out.set(id, shown);
      }
    }
    return out;
  }

  cursors(board: string): { key: string; person: Person; x: number; y: number }[] {
    const now = this.clock();
    return [...this.peers].filter(([, p]) => p.person && p.cursor?.board === board).map(([key, p]) => {
      const [x, y] = p.cursorTrack?.sample(now) ?? [p.cursor!.x, p.cursor!.y];
      return { key, person: p.person!, x, y };
    });
  }

  /** Whether any cursor or live edit on `board` is still playing back, so that it draws again next frame. */
  animating(board: string): boolean {
    const now = this.clock();
    for (const p of this.peers.values()) {
      if (p.cursor?.board === board && p.cursorTrack?.playing(now)) return true;
      if (p.overlayBoard === board) for (const t of p.motion.values()) if (t.playing(now)) return true;
    }
    return false;
  }

  carets(board: string): ({ key: string; person: Person } & Caret)[] {
    return [...this.peers].filter(([, p]) => p.person && p.caret && p.overlayBoard === board).map(([key, p]) => ({ key, person: p.person!, ...p.caret! }));
  }

  /** The people on `board`, once each and not this device's, by name. */
  people(board: string): Person[] {
    const byDevice = new Map<string, Person>();
    for (const p of this.peers.values()) if (p.person && p.board === board && p.person.device !== this.me.device) byDevice.set(p.person.device, p.person);
    return [...byDevice.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Who else is on `board`, as a sentence ahead of a question about it, or nothing. */
  othersOn(board: string): string {
    const names = this.people(board).map((p) => p.name || "Someone");
    return names.length ? `${names.join(" and ")} ${names.length > 1 ? "are" : "is"} on it. ` : "";
  }

  /** What the people on `board` have selected, and who. */
  selections(board: string): Map<string, Person> {
    const out = new Map<string, Person>();
    for (const p of this.peers.values()) if (p.person && p.board === board) for (const id of p.selection) out.set(id, p.person);
    return out;
  }
}
