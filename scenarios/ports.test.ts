// A run waits for its ports before it starts its servers (#535).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { free } from "./browser.ts";

test("a port with a server on it is taken, whichever address it listens on", { timeout: 20_000 }, async () => {
  for (const host of ["::", "0.0.0.0", "::1", "127.0.0.1"]) {
    const server = createServer().listen(0, host);
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    try {
      await assert.rejects(free([port], 0), /is taken/, host);
    } finally {
      server.close();
    }
  }
});
