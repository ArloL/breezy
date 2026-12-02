// The hub's web fake held to a real Chromium's recording of the same case by scripts/parity.ts, as the nightly holds
// every fake to its real device (TESTING.md): the plant tall-fake-cards, a fake that measures each card 60 lines taller
// than a browser draws it, must be named. The recording is Chromium 158's, of a run on 2026-12-02 (scenarios/fake-parity).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cases } from "./cases.ts";
import { World } from "./world.ts";
import { report } from "../scripts/parity.ts";

const REAL = fileURLToPath(new URL("fake-parity", import.meta.url));
const NAME = "⌘V in a card being edited pastes the copied card's front as text, not a copy of the card";

test("the hub's web fake decides as Chromium did in the same case", { timeout: 60_000 }, async () => {
  const hub = mkdtempSync(join(tmpdir(), "parity-hub-")), w = await World.start(["web", "web"]);
  try {
    await cases.find((c) => c.name === NAME)!.run({ devices: w.devices, settle: () => w.settle() });
    writeFileSync(join(hub, "case.json"), JSON.stringify({ case: NAME, pair: ["web", "web"], verdict: "passed" }));
    for (const [i, d] of w.devices.entries()) writeFileSync(join(hub, `d${i} ${d.kind} flight.json`), JSON.stringify(await d.flight()));
  } finally {
    w.stop();
  }
  assert.equal(report(REAL, hub), "");
});
