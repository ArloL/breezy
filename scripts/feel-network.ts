// The requests Chrome itself failed, from a page's Network events over CDP, for scripts/feel.ts: the app's flight says
// only "unreachable", and one such push had been answered 200 in the server's log (#352).

type Params = {
  requestId: string;
  /** Seconds on Chrome's monotonic clock; `wallTime` the same moment in seconds since 1970, on a request's sending. */
  timestamp: number;
  wallTime?: number;
  type?: string;
  request?: { url: string; method: string };
  response?: { status: number };
  errorText?: string;
  canceled?: boolean;
  blockedReason?: string;
  corsErrorStatus?: { corsError: string };
};

export type Failure = {
  /** When it failed, in ms since 1970, as a flight's `origin + t` is. */
  at: number;
  method: string | null;
  url: string | null;
  /** How long after it was sent. */
  ms: number | null;
  /** The answer's status, when its headers came before it failed. */
  status: number | null;
  type: string | null;
  errorText: string;
  /** Whether the page gave it up itself: a navigation, or the app's own abort of a request that stalled. */
  canceled: boolean;
  blockedReason: string | null;
  corsError: string | null;
};

/** Takes a page's CDP events; gives each request's failure as Chrome tells it, once. */
export function networkFailures() {
  const open = new Map<string, { url: string; method: string; sent: number; wall: number; status: number | null }>();
  return (m: { method?: string; params?: object }): Failure | undefined => {
    const p = m.params as Params;
    if (m.method === "Network.requestWillBeSent") open.set(p.requestId, { ...p.request!, sent: p.timestamp, wall: p.wallTime!, status: null });
    else if (m.method === "Network.responseReceived") { const r = open.get(p.requestId); if (r) r.status = p.response!.status; }
    else if (m.method === "Network.loadingFinished") open.delete(p.requestId);
    else if (m.method === "Network.loadingFailed") {
      // one sent before Network.enable has no request here
      const r = open.get(p.requestId);
      open.delete(p.requestId);
      return {
        at: Math.round(r ? (r.wall + p.timestamp - r.sent) * 1000 : Date.now()),
        method: r?.method ?? null,
        url: r?.url ?? null,
        ms: r ? Math.round((p.timestamp - r.sent) * 1000) : null,
        status: r?.status ?? null,
        type: p.type ?? null,
        errorText: p.errorText ?? "",
        canceled: p.canceled ?? false,
        blockedReason: p.blockedReason ?? null,
        corsError: p.corsErrorStatus?.corsError ?? null,
      };
    }
  };
}

/** Runs each function at the time `at` gives as it comes, in the order they came: a timer each does not, as a
 * millisecond that passes between reading the time and setting the second makes it 39 ms to the first's 40, and Node
 * fires it first. */
export function delayLine(at: () => number) {
  const queue: (() => unknown)[] = [];
  let due = 0;
  return (fn: () => unknown) => {
    due = Math.max(due, at());
    queue.push(fn);
    setTimeout(() => queue.shift()!(), due - Date.now());
  };
}
