import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const server = fileURLToPath(new URL("..", import.meta.url));
const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

test("only the deploy's token creates the missing tables, and doing so again changes nothing", { timeout: 30_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "breezy-schema-")), db = join(dir, "sync.db"), config = join(dir, "config.php"), port = await freePort();
  const deployToken = randomBytes(32), sql = readFileSync(join(server, "schema.sql"), "utf8");
  writeFileSync(config, `<?php return ['dsn' => 'sqlite:${db}', 'schema' => ['hash' => '${createHash("sha256").update(deployToken).digest("hex")}',
    'sql' => base64_decode('${Buffer.from(sql).toString("base64")}')]];`);
  const php = spawn("php", ["-S", `127.0.0.1:${port}`, "-t", server], { env: { ...process.env, BREEZY_CONFIG: config }, stdio: "ignore" });
  t.after(() => { php.kill(); rmSync(dir, { recursive: true, force: true }); });
  const pull = async (token) => (await fetch(`http://127.0.0.1:${port}/sync.php?space=${randomBytes(16).toString("base64url")}`,
    { headers: { Authorization: `Bearer ${token.toString("base64url")}` } })).status;
  for (let i = 0; !(await pull(randomBytes(32)).catch(() => 0)); i++) {
    assert.ok(i < 100, "php did not start");
    await new Promise((r) => setTimeout(r, 50));
  }
  const names = () => execFileSync("php", ["-r", `echo implode(" ", (new PDO("sqlite:" . $argv[1]))->query("SELECT name FROM sqlite_master
    WHERE sql IS NOT NULL ORDER BY name")->fetchAll(PDO::FETCH_COLUMN));`, db], { encoding: "utf8" });
  assert.equal(await pull(randomBytes(32)), 500);
  assert.equal(names(), "");
  assert.equal(await pull(deployToken), 200);
  assert.equal(names(), "diagnostics records records_by_version spaces");
  assert.equal(await pull(deployToken), 200);
  assert.equal(await pull(randomBytes(32)), 200);
});
