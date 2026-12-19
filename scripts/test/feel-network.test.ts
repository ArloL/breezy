// What feel.ts keeps of a request Chrome failed (#352), from events as headless Chromium 156 sent them for a server
// that took a POST and closed without an answer, one that closed mid-body, and a fetch the page gave up; the blocked
// one is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { delayLine, networkFailures } from "../feel-network.ts";

const sent = (requestId: string, method: string, url: string, timestamp: number, wallTime: number) =>
  ({ method: "Network.requestWillBeSent", params: { requestId, request: { url, method }, timestamp, wallTime, type: "Fetch" } });

test("a push whose answer was lost is kept with Chrome's error, its request and when", () => {
  const take = networkFailures();
  assert.equal(take(sent("48699.3", "POST", "http://127.0.0.1:58571/sync.php", 127998.382616, 1796067094.919648)), undefined);
  const failed = take({ method: "Network.loadingFailed", params: { requestId: "48699.3", timestamp: 127998.467616, type: "Fetch", errorText: "net::ERR_EMPTY_RESPONSE", canceled: false } });
  assert.deepEqual(failed, {
    at: 1796067095005, method: "POST", url: "http://127.0.0.1:58571/sync.php", ms: 85, status: null, type: "Fetch",
    errorText: "net::ERR_EMPTY_RESPONSE", canceled: false, blockedReason: null, corsError: null,
  });
});

test("an answer cut short keeps its status, and a blocked request why", () => {
  const take = networkFailures();
  take(sent("1", "GET", "http://127.0.0.1:58567/sync.php", 10, 1000));
  take({ method: "Network.responseReceived", params: { requestId: "1", timestamp: 10.04, response: { status: 200 } } });
  const cut = take({ method: "Network.loadingFailed", params: { requestId: "1", timestamp: 10.053, type: "Fetch", errorText: "net::ERR_CONTENT_LENGTH_MISMATCH", canceled: false } });
  assert.deepEqual([cut?.status, cut?.ms, cut?.errorText], [200, 53, "net::ERR_CONTENT_LENGTH_MISMATCH"]);
  take(sent("2", "GET", "http://127.0.0.1:58567/sync.php", 11, 1001));
  const blocked = take({ method: "Network.loadingFailed", params: { requestId: "2", timestamp: 11.001, type: "Fetch", errorText: "net::ERR_FAILED", canceled: false, blockedReason: "mixed-content", corsErrorStatus: { corsError: "MissingAllowOriginHeader", failedParameter: "" } } });
  assert.deepEqual([blocked?.blockedReason, blocked?.corsError], ["mixed-content", "MissingAllowOriginHeader"]);
});

test("a request that loaded is no failure, one the page gave up is marked, and one sent before listening has no request", () => {
  const take = networkFailures();
  take(sent("1", "GET", "http://localhost:58565/", 10, 1000));
  assert.equal(take({ method: "Network.loadingFinished", params: { requestId: "1", timestamp: 10.01 } }), undefined);
  take(sent("2", "GET", "http://127.0.0.1:58567/sync.php", 11, 1001));
  assert.equal(take({ method: "Network.loadingFailed", params: { requestId: "2", timestamp: 11.102, type: "Fetch", errorText: "net::ERR_ABORTED", canceled: true } })?.canceled, true);
  const unknown = take({ method: "Network.loadingFailed", params: { requestId: "0", timestamp: 12, type: "Fetch", errorText: "net::ERR_ABORTED", canceled: true } });
  assert.deepEqual([unknown?.url, unknown?.method, unknown?.ms], [null, null, null]);
  assert.equal(take({ method: "Page.loadEventFired", params: { timestamp: 13 } }), undefined);
});

test("feel.ts listens on each page from its start, and keeps what failed beside its flight", () => {
  const src = readFileSync(new URL("../feel.ts", import.meta.url), "utf8");
  assert.ok(src.indexOf('await send("Network.enable")') < src.indexOf('await send("Page.addScriptToEvaluateOnNewDocument"'));
  assert.equal(src.split('"Network.enable"').length, 2);
  assert.match(src, /\["network\.json", async \(\) => `\$\{JSON\.stringify\(p\.failures\)\}\\n`\]/);
});

test("what a delay line takes in one millisecond goes in order, though the clock turns as the second is timed", async () => {
  const real = Date.now, clock = [0, 0, 0, 1];
  Date.now = () => clock.shift()!;
  const out: string[] = [];
  let done = Promise.resolve();
  try {
    const line = delayLine(() => Date.now() + 40);
    done = new Promise((r) => {
      for (const part of ["headers", "body"]) line(() => out.push(part) === 2 && r());
    });
  } finally {
    Date.now = real;
  }
  await done;
  assert.deepEqual(out, ["headers", "body"]);
});
