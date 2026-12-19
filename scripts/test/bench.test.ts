// scripts/bench.sh on an app that only writes what Breezy's benchmark would.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bench = new URL("../bench.sh", import.meta.url).pathname;

/** bench.sh's run of an app whose window is on screen while zooming, or not, and the lines it kept. */
function run(visible: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "breezy-bench-test-"));
  try {
    const macos = join(dir, "Build/Products/Release/Breezy.app/Contents/MacOS"), board = join(dir, "b.breezy"), out = join(dir, "out.jsonl");
    mkdirSync(macos, { recursive: true });
    writeFileSync(board, "{}");
    const said = JSON.stringify({ launch_ms: 1, zoom: { p95_ms: 6, visible }, hidden: { p95_ms: 0, visible: false } });
    // the benchmark's last argument is where it writes
    writeFileSync(join(macos, "Breezy"), `#!/bin/sh\nfor out; do :; done\necho '${said}' > "$out"\n`, { mode: 0o755 });
    const r = spawnSync("sh", [bench, "label", "1", board], { encoding: "utf8", env: { ...process.env, BENCH_BUILD: dir, BENCH_OUT: out }, timeout: 20_000 });
    return { code: r.status, said: r.stderr, kept: existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").length : 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a run in a window on screen is kept, though the hidden phase hides it", () => {
  assert.deepEqual(run(true), { code: 0, said: "", kept: 1 });
});

test("a run in a window not on screen fails, and is not kept", () => {
  const r = run(false);
  assert.equal(r.code, 1);
  assert.match(r.said, /not on screen/);
  assert.equal(r.kept, 0);
});
