// Main's pages job: the browsers' tests on Linux before the merge, split over its runners (scripts/pages-parts.ts), on a
// pull request unless it touches nothing they build or read (scripts/pages-changes.sh); what only macOS can play stays
// in the desktop job, and the whole set runs on a Mac each night.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { files, parts } from "../pages-parts.ts";
import { browsersOf, FEWER } from "../../scenarios/platform/browsers.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/pages-changes.sh");
const main = readFileSync(join(root, ".github/workflows/main.yaml"), "utf8"), nightly = readFileSync(join(root, ".github/workflows/nightly.yaml"), "utf8");
setTimeout(() => { console.error("pages ran past 60 s"); process.exit(1); }, 60_000).unref();

/** The job `name` of `yaml`, from its key to the next job's. */
const job = (name: string, yaml = main) => new RegExp(`^  ${name}:\\n(?:(?:    .*)?\\n)+`, "m").exec(yaml)?.[0] ?? "";
const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", timeout: 10_000 }).split("\n").filter(Boolean);
const sparedOf = (list: string[]) => execFileSync(script, ["--spared"], { input: list.join("\n") + "\n", encoding: "utf8", timeout: 10_000 }).split("\n").filter(Boolean);

test("the set is every platform test file and native panning, each in one part, the parts about as long", () => {
  const all = files();
  assert.deepEqual(all.filter((f) => !existsSync(join(root, f))), []);
  assert.deepEqual(tracked.filter((f) => /^scenarios\/platform\/[^/]+\.test\.ts$/.test(f) && !all.includes(f)), []);
  assert.ok(all.includes("scenarios/native.e2e.ts"));
  for (const n of [1, 2, 4, 6]) {
    const split = parts(all, n);
    assert.equal(split.length, n);
    assert.deepEqual(split.flat().sort(), [...all].sort(), `${n} parts`);
    assert.ok(split.every((p) => p.length > 0), `${n} parts`);
  }
  // a file nobody has timed runs too
  assert.deepEqual(parts([...all, "scenarios/platform/new.test.ts"], 4).flat().filter((f) => f.endsWith("/new.test.ts")).length, 1);
  // and none holds the short files alone: no part has over three times another's files
  const sizes = parts(all, 4).map((p) => p.length);
  assert.ok(Math.max(...sizes) <= 3 * Math.min(...sizes), `${sizes}`);
});

/** What `file` imports from the repository, and what those import. */
function imported(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const m of readFileSync(join(root, file), "utf8").matchAll(/(?:from|import\()\s*"(\.{1,2}\/[^"]+)"/g)) {
    const to = normalize(join(dirname(file), m[1]!));
    if (existsSync(join(root, to))) imported(to, seen);
  }
  return seen;
}

test("no file a pull request may change without the pages job is one its tests import, the site's build reads or the job runs", () => {
  const read = new Set<string>();
  for (const f of files()) imported(f, read);
  const spared = sparedOf(tracked);
  assert.deepEqual(spared.filter((f) => read.has(f)), []);
  assert.deepEqual(spared.filter((f) => /^(web|scenarios|scripts|server|\.github)\/|^(package(-lock)?\.json|tsconfig\.base\.json|mise[^/]*\.toml)$/.test(f)), []);
  // what the build copies beside the web app's own
  for (const m of readFileSync(join(root, "scripts/build-site.sh"), "utf8").matchAll(/\bserver\/[\w.]+/g)) assert.deepEqual(sparedOf([m[0]]), [], m[0]);
  // a file of no known kind needs the job, and the Swift apps', the relay's and the docs' need none
  assert.deepEqual(sparedOf(["new.txt", "web/app.ts", "scenarios/platform/keys.test.ts", "scripts/build-web.ts", "server/sync.php", ".github/workflows/main.yaml", "package-lock.json",
    "Breezy/App.swift", "BreezyKit/Sources/BreezyKit/Flight.swift", "relay/src/index.ts", "docs/escapes.md", "TESTING.md", "\"docs/\\303\\244.md\""]),
    ["Breezy/App.swift", "BreezyKit/Sources/BreezyKit/Flight.swift", "relay/src/index.ts", "docs/escapes.md", "TESTING.md"]);
});

/** scripts/pages-changes.sh's answer for `event` on a pull request's merge that changes `changed`, or on what `at` makes. */
function answer(event: string, changed: string[], at: "merge" | "branch" | "nothing" = "merge"): string {
  const dir = mkdtempSync(join(tmpdir(), "breezy-pages-changes-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir, timeout: 10_000, stdio: "pipe" });
  if (at !== "nothing") {
    git("init", "--quiet", "--initial-branch=main");
    git("commit", "--quiet", "--allow-empty", "--message", "base");
    git("checkout", "--quiet", "-b", "pr");
    for (const f of changed) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), "x"); }
    git("add", "--all");
    git("commit", "--quiet", "--allow-empty", "--message", "change");
    if (at === "merge") { git("checkout", "--quiet", "main"); git("merge", "--quiet", "--no-ff", "--message", "merge", "pr"); }
  }
  const r = spawnSync(script, [event], { cwd: dir, encoding: "utf8", timeout: 10_000, env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test("a pull request needs the pages job unless every file it changes is on the list; unsure, it does; and main always", () => {
  assert.equal(answer("pull_request", ["docs/a.md", "Breezy/App.swift", "relay/src/a.ts"]), "false");
  assert.equal(answer("pull_request", ["docs/a.md", "web/app.ts"]), "true");
  assert.equal(answer("pull_request", ["scenarios/platform/a.test.ts"]), "true");
  assert.equal(answer("pull_request", ["docs/ä.md"]), "true", "a name git quotes");
  assert.equal(answer("pull_request", []), "true", "an empty diff");
  assert.equal(answer("pull_request", ["docs/a.md"], "branch"), "true", "no merge commit");
  assert.equal(answer("pull_request", [], "nothing"), "true", "a diff that fails");
  for (const event of ["push", "schedule", ""]) assert.equal(answer(event, ["docs/a.md"]), "true", event);
});

test("the pages job plays its part of the set on Linux, as many parts as its matrix has, each bounded", () => {
  const pages = job("pages");
  assert.match(job("changes"), /^      pages: \$\{\{ steps\.pages\.outputs\.pages \}\}$/m);
  assert.match(job("changes"), /^    - id: pages\n      env:\n        EVENT: \$\{\{ github\.event_name \}\}\n      run: echo "pages=\$\(scripts\/pages-changes\.sh "\$EVENT"\)" >> "\$\{GITHUB_OUTPUT\}"$/m);
  assert.match(pages, /^    runs-on: ubuntu-latest\n    timeout-minutes: \d+$/m);
  const matrix = /^        part: \[([\d, ]+)\]$/m.exec(pages)?.[1]?.split(", ").map(Number) ?? [], count = Number(/^      PARTS: (\d+)$/m.exec(pages)?.[1]);
  assert.deepEqual(matrix, Array.from({ length: count }, (_, i) => i + 1));
  assert.match(pages, /^      fail-fast: false$/m);
  assert.match(pages, /^      timeout-minutes: \d+\n      env:\n        PART: \$\{\{ matrix\.part \}\}\n(?:        #.*\n)*        TMPDIR: \/dev\/shm\n      run: node scripts\/pages-parts\.ts "\$PART\/\$PARTS" \| xargs node --test --test-force-exit$/m);
  assert.match(pages, /npx playwright-core install --with-deps chromium firefox webkit$/m);
  assert.doesNotMatch(pages, /--test-only|test-name-pattern|test-skip-pattern/);
  // some of the files serve on fixed ports, which a connection must not have taken
  assert.ok(pages.indexOf("      run: scripts/reserve-ports.sh\n") > 0 && pages.indexOf("      run: scripts/reserve-ports.sh\n") < pages.indexOf("xargs node --test"));
});

test("the desktop job plays on its Mac the cases only macOS can play, from each file that marks one, and the night the whole set", () => {
  const marked = tracked.filter((f) => /^scenarios\/platform\/[^/]+\.test\.ts$/.test(f) && /\bneedsMac\(/.test(readFileSync(join(root, f), "utf8")));
  assert.ok(marked.length > 0);
  const run = /^      run: scripts\/play-mac-only.sh (.+)$/m.exec(job("desktop"))?.[1]?.split(" ") ?? [];
  assert.deepEqual(run.sort(), marked.sort());
  assert.match(job("desktop"), /^    runs-on: macos-/m);
  assert.doesNotMatch(job("desktop"), /scenarios\/platform\/\*|native\.e2e/);
  const night = job("desktop", nightly);
  assert.match(night, /^    runs-on: macos-/m);
  assert.match(night, /^      timeout-minutes: \d+\n      run: node --test --test-force-exit scenarios\/platform\/\*\.test\.ts scenarios\/native\.e2e\.ts$/m);
});

test("the pages job plays some files in fewer browsers, each a file there is; a new file, and every file elsewhere, plays in all three", () => {
  assert.match(job("pages"), /^      BREEZY_FEWER_BROWSERS: 1$/m);
  for (const [name, yaml] of [["desktop", main], ["desktop", nightly]] as const) assert.doesNotMatch(job(name, yaml), /BREEZY_FEWER_BROWSERS/);
  const names = files().map((f) => f.replace(/^.*\//, "").replace(/(\.test)?\.ts$/, ""));
  assert.deepEqual(Object.keys(FEWER).filter((n) => !names.includes(n)), []);
  // a file with no browser plays nothing and hangs to its deadline
  assert.deepEqual(Object.keys(FEWER).filter((n) => !FEWER[n]!.length), []);
  assert.deepEqual(browsersOf("scenarios/platform/new.test.ts", true), ["chromium", "firefox", "webkit"]);
  assert.deepEqual(browsersOf("scenarios/native.e2e.ts", true), ["chromium", "webkit"]);
  assert.deepEqual(browsersOf("scenarios/native.e2e.ts", false), ["chromium", "firefox", "webkit"]);
});
