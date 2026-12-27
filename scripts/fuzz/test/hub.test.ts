import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { Hub, type Device, type Event } from "../hub.ts";
import { BINARY } from "../swift-devices.ts";
import * as V from "../virtual.ts";

test("web devices converge, and a seed replays to the same trace", async () => {
  const run = () => new Hub({ seed: 3, web: 3, swift: 0, steps: 150 }).run();
  const [a, b] = [await run(), await run()];
  assert.deepEqual(a.problems, []);
  assert.equal(a.hash, b.hash);
});

test("web and Swift devices converge, and a seed replays to the same trace", { skip: !existsSync(BINARY) && "breezy-sim is not built" }, async () => {
  const run = () => new Hub({ seed: 4, web: 1, swift: 1, steps: 150 }).run();
  const [a, b] = [await run(), await run()];
  assert.deepEqual(a.problems, []);
  assert.equal(a.hash, b.hash);
});

/** The second device writes as it joins, and its first push fails; the first adds a card before its next cycle. */
class FirstPushFails extends Hub {
  failed = false;

  override async setUp() {
    await super.setUp();
    const d = this.devices[1];
    d.joined = true;
    await this.op(d, { op: "join", invite: this.invite });
    await this.op(d, { op: "createBoard", title: "Own" });
  }

  override http(d: Device, e: Extract<Event, { ev: "http" }>) {
    if (this.failed || d.i !== 1 || !e.body) return super.http(d, e);
    this.failed = true;
    this.at(V.now + 1, "http answer", () => this.deliver(d, { cmd: "http", req: e.req, error: "unreachable" }));
    this.at(V.now + 2, "op", () => this.op(this.devices[0], { op: "addCard", x: 0, y: 0 }));
  }
}

for (const kind of ["web", "swift"] as const) {
  const skip = kind === "swift" && !existsSync(BINARY) && "breezy-sim is not built";
  test(`what comes between a ${kind} device's first pull and its next cycle, its first push failed, is news to it`, { skip, timeout: 60_000 }, async () => {
    const hub = new FirstPushFails({ seed: 1, web: kind === "web" ? 2 : 1, swift: kind === "web" ? 0 : 1, faults: false, replay: [] });
    const { problems } = await hub.run();
    assert.ok(hub.failed);
    assert.deepEqual(problems, []);
  });
}
