// Main's Mac jobs. A pull request waits for a Mac, an Intel one, only where it touches what the Mac app builds or reads
// (scripts/mac-changes.sh), and never for the arm64 jobs, macos and desktop; the required check takes those skips, and the
// pages job's where the change touches nothing the browsers' tests read (scripts/test/pages.test.ts), and no other. On
// main the Intel job builds the release, which waits for no arm64 Mac, and only where the push differs in such a file
// from the release that is out: macos and desktop run on every push all the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts/mac-changes.sh");
const main = readFileSync(join(root, ".github/workflows/main.yaml"), "utf8");
setTimeout(() => { console.error("mac-changes ran past 60 s"); process.exit(1); }, 60_000).unref();

const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", timeout: 10_000 }).split("\n").filter(Boolean);
const sparedOf = (files: string[]) => execFileSync(script, ["--spared"], { input: files.join("\n") + "\n", encoding: "utf8", timeout: 10_000 }).split("\n").filter(Boolean);
const spared = sparedOf(tracked);

/** What reads files for the Mac: Swift and Objective-C wherever they are, the project, the tools' pins and its scripts. */
const reader = (f: string) => /\.(swift|m|h)$/.test(f) || ["project.yml", "mise.toml", "scripts/mac-crash.sh", "scripts/retry.sh", "scripts/selftest.sh"].includes(f);

/** The paths `text` of the file `name` names: a Swift string's parts between its interpolations, a script's words. */
export function named(name: string, text: string): string[] {
  const out: string[] = [];
  if (/\.(swift|m|h)$/.test(name)) {
    for (const m of text.matchAll(/(appendingPathComponent\(|appending\((?:path|component): )?"((?:[^"\\\n]|\\.)*)"/g)) {
      for (const part of m[2]!.split(/\\\([^)]*\)/)) {
        const p = part.replace(/^(\.{0,2}\/)+/, "");
        // a single name is a path where it is appended to one
        if (p.includes("/") || (m[1] && p)) out.push(p);
      }
    }
    return out;
  }
  const code = text.split("\n").filter((l) => !/^\s*#/.test(l));
  for (const m of code.join("\n").matchAll(/[\w.@*-]+(?:\/[\w.@*-]+)+\/?/g)) out.push(m[0].replace(/^(\.{0,2}\/)+/, ""));
  // XcodeGen's sources and packages, a folder each
  if (name === "project.yml") for (const l of code.filter((l) => /^\s*(sources|path):/.test(l))) out.push(...(l.replace(/^[^:]*:/, "").match(/[\w.-]+/g) ?? []));
  return out;
}

/** Those of `files` that a reader of `texts` names: the file, a folder it is in or a pattern it fits, from the repository or from the reader's own folder. */
export function read(files: string[], texts: Record<string, string>): string[] {
  const hits = new Set<string>();
  for (const [name, text] of Object.entries(texts)) {
    for (const p of named(name, text)) {
      for (const at of [p, normalize(join(dirname(name), p))]) {
        const star = at.indexOf("*"), stem = (star < 0 ? at : at.slice(0, star)).replace(/\/$/, "");
        if (!stem) continue;
        for (const f of files) if (f === stem || f.startsWith(stem + "/") || (star >= 0 && f.startsWith(stem))) hits.add(`${f} (${name})`);
      }
    }
  }
  return [...hits].sort();
}

test("no file a pull request may change without the Mac is one Swift, its tests, the project or the Mac's scripts read", () => {
  const texts = Object.fromEntries(tracked.filter(reader).map((f) => [f, readFileSync(join(root, f), "utf8")]));
  assert.deepEqual(read(spared, texts), []);
  assert.deepEqual(spared.filter((f) => reader(f) || /^(Breezy|Reference)[^/]*\//.test(f)), []);
  // each file known to be read from outside the app's folders
  const known = ["scripts/frames/fields.json", "web/test/clip-fixture.html", "scripts/reference-strokes/flick-1.json", "scripts/selftest/gesture-marks.json",
    "scripts/mac-crash.sh", "scripts/retry.sh", "project.yml", "mise.toml", ".github/workflows/main.yaml", "scripts/mac-changes.sh", "BreezyKit/Package.swift", "Breezy/Info.plist"];
  assert.deepEqual(known.filter((f) => !tracked.includes(f)), []);
  assert.deepEqual(sparedOf(known), []);
  // a file of no known kind needs the Mac, and the web app's, the server's and the docs' need none
  assert.deepEqual(sparedOf(["new.txt", "web/app.ts", "server/sync.php", "docs/escapes.md", "scripts/test/gate.test.ts", "\"docs/\\303\\244.md\""]),
    ["web/app.ts", "server/sync.php", "docs/escapes.md", "scripts/test/gate.test.ts"]);
});

test("a path is found in a Swift string, whole, climbed to, put together at run time or as its folder, and in a script's pattern", () => {
  const files = ["web/app.ts", "docs/a.md", "scenarios/cases.ts", "scripts/fuzz/run.ts", "scripts/feel.ts", "scripts/baselines/a.breezy", "relay/x.ts"];
  const swift = (s: string) => read(files, { "BreezyKit/Tests/BreezyKitTests/T.swift": s }).map((h) => h.split(" ")[0]);
  assert.deepEqual(swift('root.appendingPathComponent("web/app.ts")'), ["web/app.ts"]);
  assert.deepEqual(swift('URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../scripts/feel.ts")'), ["scripts/feel.ts"]);
  assert.deepEqual(swift('root.appendingPathComponent("docs").appendingPathComponent(name)'), ["docs/a.md"]);
  assert.deepEqual(swift('root.appending(path: "relay")'), ["relay/x.ts"]);
  assert.deepEqual(swift('let dir = "scripts/fuzz/"'), ["scripts/fuzz/run.ts"]);
  assert.deepEqual(swift('try Data(contentsOf: URL(fileURLWithPath: "\\(repo)/scenarios/\\(name).ts"))'), ["scenarios/cases.ts"]);
  assert.deepEqual(swift('let o = ["server": "x", "docs": "y"]; let s = "Spaces/local.json"'), []);
  assert.deepEqual(read(files, { "scripts/selftest.sh": 'for f in "$(dirname "$0")"/baselines/*.breezy; do :; done\n# scripts/feel.ts\n' }), ["scripts/baselines/a.breezy (scripts/selftest.sh)"]);
  assert.deepEqual(read(files, { "project.yml": "    sources: [Breezy, web]\n" }), ["web/app.ts (project.yml)"]);
});

// The repositories' git, the script's too: no config of the machine's, and no fsync, which of these git's steps only a
// clone's pack gets and which outlasted 10 s on CI (docs/escapes.md)
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsync", GIT_CONFIG_VALUE_0: "none", GIT_CONFIG_KEY_1: "maintenance.auto", GIT_CONFIG_VALUE_1: "false" });
const git = (cwd: string, args: string[], input?: string) => execFileSync("git", args, { cwd, input, timeout: 30_000, stdio: "pipe" });

type Commit = { files: [string, string][]; from?: number; merge?: number; branch?: string; tag?: string };
/** A repository at `dir` of `commits`, numbered from 1, by one git process rather than three a commit. */
function repository(dir: string, commits: Commit[]): void {
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  git(dir, ["init", "--quiet", "--initial-branch=main", "--template="]);
  git(dir, ["fast-import", "--quiet"], commits.map(({ files, from, merge, branch = "main", tag }, i) =>
    `commit refs/heads/${branch}\nmark :${i + 1}\ncommitter t <t@example.invalid> ${i + 1} +0000\n${data(`${i}`)}`
    + (from ? `from :${from}\n` : "") + (merge ? `merge :${merge}\n` : "")
    + files.map(([f, text]) => `M 100644 inline ${f}\n${data(text)}`).join("")
    + (tag ? `reset refs/tags/${tag}\nfrom :${i + 1}\n` : "")).join(""));
}

/** scripts/mac-changes.sh's answer for `event` on a pull request's merge that changes `changed`, or on what `at` makes. */
function answer(event: string, changed: string[], at: "merge" | "branch" | "nothing" = "merge"): string {
  const dir = mkdtempSync(join(tmpdir(), "breezy-mac-changes-"));
  if (at !== "nothing") {
    const files = changed.map((f): [string, string] => [f, "x"]);
    repository(dir, [{ files: [] }, ...(at === "branch" ? [{ files }] : [{ files, from: 1, branch: "pr" }, { files, from: 1, merge: 2 }])]);
  }
  const r = spawnSync(script, [event], { cwd: dir, encoding: "utf8", timeout: 30_000, env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test("a pull request needs the Mac unless every file it changes is on the list; unsure, it does", () => {
  assert.equal(answer("pull_request", ["docs/a.md", "web/app.ts", "scripts/test/a.test.ts"]), "false");
  assert.equal(answer("pull_request", ["docs/a.md", "Breezy/App.swift"]), "true");
  assert.equal(answer("pull_request", ["docs/a.md", "scripts/frames/fields.json"]), "true");
  assert.equal(answer("pull_request", ["web/test/clip-fixture.html"]), "true");
  assert.equal(answer("pull_request", ["docs/ä.md"]), "true", "a name git quotes");
  assert.equal(answer("pull_request", []), "true", "an empty diff");
  assert.equal(answer("pull_request", ["docs/a.md"], "branch"), "true", "no merge commit");
  assert.equal(answer("pull_request", [], "nothing"), "true", "a diff that fails");
});

test("the schedule needs the Mac, whatever changed", () => {
  for (const event of ["schedule", ""]) assert.equal(answer(event, ["docs/a.md"]), "true", event);
});

type Release = { tag_name: string; draft: boolean; prerelease: boolean; assets: { name: string; state: string }[] };
/** The latest release as GitHub answers it, with the feed and the app. */
const out = (tag: string, over: Partial<Release> = {}): Release => ({
  tag_name: tag, draft: false, prerelease: false, assets: [{ name: "appcast.xml", state: "uploaded" }, { name: "breezy-macos.zip", state: "uploaded" }], ...over,
});
type World = { event?: string; attempt?: string; origin?: boolean; depth?: number };

const clones = new Map<string, string>();
/** A clone of `depth` of main's history, made once for the cases that share it. */
function cloned(commits: (string[] | Record<string, string>)[], depth: number): string {
  const key = JSON.stringify([commits, depth]);
  let clone = clones.get(key);
  if (!clone) {
    const dir = mkdtempSync(join(tmpdir(), "breezy-mac-changes-"));
    const from = join(dir, "origin");
    mkdirSync(from);
    repository(from, [{ "Breezy/App.swift": "released", "docs/a.md": "released", ".github/workflows/main.yaml": main }, ...commits]
      .map((commit, i) => ({ files: Array.isArray(commit) ? commit.map((f): [string, string] => [f, `${i}`]) : Object.entries(commit), tag: `v${i + 1}` })));
    clone = join(dir, "clone");
    git(dir, ["clone", "--quiet", "--no-tags", `--depth=${depth}`, `file://${from}`, clone]);
    clones.set(key, clone);
  }
  return clone;
}

/**
 * scripts/mac-changes.sh's answer for a push to main, in a shallow clone as the changes job's: main is a first commit
 * tagged v1 and then `commits`, each the files it changes, or their contents, tagged v2 and on; `latest` is what gh
 * answers for the latest release, null for none.
 */
function pushed(commits: (string[] | Record<string, string>)[], latest: unknown, { event = "push", attempt = "1", origin = true, depth = 2 }: World = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "breezy-mac-changes-"));
  const clone = join(dir, "clone"), bin = join(dir, "bin");
  // a copy, as the script fetches into it
  cpSync(cloned(commits, depth), clone, { recursive: true });
  mkdirSync(bin);
  if (!origin) git(clone, ["remote", "set-url", "origin", `file://${dir}/gone`]);
  writeFileSync(join(bin, "gh"), `#!/bin/bash
[ "$*" = "api repos/o/r/releases/latest" ] || { echo "asked: $*" >&2; exit 2; }
[ -f "${dir}/latest" ] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
cat "${dir}/latest"
`);
  chmodSync(join(bin, "gh"), 0o755);
  if (latest !== null) writeFileSync(join(dir, "latest"), typeof latest === "string" ? latest : JSON.stringify(latest));
  const r = spawnSync(script, [event], { cwd: clone, encoding: "utf8", timeout: 30_000,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ATTEMPT: attempt, GIT_CEILING_DIRECTORIES: tmpdir() } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test("a push to main needs no Mac where every file that differs from the release that is out is on the list", () => {
  assert.equal(pushed([["web/app.ts"]], out("v1")), "false", "only the web");
  assert.equal(pushed([["docs/a.md", "README.md"]], out("v1")), "false", "only the docs");
  assert.equal(pushed([[".github/workflows/nightly.yaml", "scripts/end-covered-runs.sh", "scripts/test/gate.test.ts"]], out("v1")), "false", "only CI");
  assert.equal(pushed([["relay/package.json", "relay/package-lock.json"]], out("v1")), "false", "the relay's packages");
  // pushes since the release, none with the app
  assert.equal(pushed([["web/app.ts"], ["docs/a.md"], ["server/sync.php"], ["scenarios/cases.ts"]], out("v1")), "false");
  assert.equal(pushed([["web/app.ts"], ["docs/a.md"], ["server/sync.php"]], out("v3")), "false");
  // the app as it was released, after a change taken back
  assert.equal(pushed([{ "Breezy/App.swift": "changed" }, { "Breezy/App.swift": "released", "web/app.ts": "new" }], out("v1")), "false");
});

test("a push to main needs the Mac for the app, BreezyKit, the project and a package's version", () => {
  assert.equal(pushed([["Breezy/App.swift"]], out("v1")), "true", "the app");
  assert.equal(pushed([["docs/a.md", "BreezyKit/Sources/BreezyKit/CanvasCore.swift"]], out("v1")), "true", "BreezyKit");
  assert.equal(pushed([["project.yml"]], out("v1")), "true", "the project, which pins Sparkle");
  assert.equal(pushed([["BreezyKit/Package.swift"]], out("v1")), "true", "BreezyKit's packages");
  assert.equal(pushed([["mise.toml"]], out("v1")), "true", "XcodeGen's and Xcode's version");
  assert.equal(pushed([["Breezy/Info.plist"]], out("v1")), "true");
  assert.equal(pushed([[".github/workflows/main.yaml"]], out("v1")), "true", "what builds the release");
  assert.equal(pushed([["Breezy/New.swift"], ["web/app.ts"]], out("v1")), "true", "a new file, a push ago");
  assert.equal(pushed([{ "Breezy/App.swift": "changed" }, { "Breezy/App.swift": "released" }], out("v2")), "true", "taken back since a release with it");
  assert.equal(pushed([["new.txt"]], out("v1")), "true", "a file of no known kind");
  assert.equal(pushed([["docs/ä.md"]], out("v1")), "true", "a name git quotes");
});

/** The job `name` of Main, from its key to the next job's. */
const job = (name: string, yaml = main) => new RegExp(`^  ${name}:\\n(?:(?:    .*)?\\n)+`, "m").exec(yaml)?.[0] ?? "";
/** Main with a line more at the end of its job `name`. */
const edited = (name: string) => ({ ".github/workflows/main.yaml": main.replace(job(name), job(name) + "    # a line more\n") });
/** The jobs `name` needs, and theirs. */
const needed = (name: string): string[] => {
  const needs = /^    needs:(?: ([\w-]+)\n|\n((?:    - [\w-]+\n)+))/m.exec(job(name));
  const names = needs ? (needs[1] ? [needs[1]] : [...needs[2]!.matchAll(/- ([\w-]+)/g)].map((m) => m[1]!)) : [];
  return [...new Set([name, ...names.flatMap(needed)])];
};

test("a push to main that changes Main needs the Mac where the change is above the jobs or in one the release comes of", () => {
  const jobs = [...main.matchAll(/^  ([\w-]+):\n/gm)].map((m) => m[1]!).slice(main.slice(0, main.indexOf("\njobs:\n")).match(/^  [\w-]+:\n/gm)?.length ?? 0);
  const releasing = needed("release").sort();
  assert.deepEqual(releasing, ["appcast", "changes", "macos-build", "release", "version"]);
  // the script names them
  assert.deepEqual(/keep = \(\$1 ~ \/\^\(([\w|-]+)\):\$\/\)/.exec(readFileSync(script, "utf8"))?.[1]?.split("|").sort(), releasing);
  for (const name of jobs) {
    assert.notEqual(edited(name)[".github/workflows/main.yaml"], main, name);
    assert.equal(pushed([edited(name)], out("v1")), `${releasing.includes(name)}`, name);
  }
  assert.ok(jobs.length > releasing.length + 5);
  assert.equal(pushed([edited("web"), ["docs/a.md"], edited("android")], out("v1")), "false", "over pushes");
  assert.equal(pushed([edited("web"), ["docs/a.md"], edited("appcast")], out("v1")), "true", "over pushes");
  const text = (yaml: string) => ({ ".github/workflows/main.yaml": yaml });
  assert.equal(pushed([text(main.replace("  ARTIFACT: breezy\n", "  ARTIFACT: breezy2\n"))], out("v1")), "true", "above the jobs");
  assert.equal(pushed([text(main.replace("\n  macos:\n", "\n  # of macos\n  macos:\n"))], out("v1")), "true", "a comment right after macos-build");
  assert.equal(pushed([text(main + "  more:\n    runs-on: ubuntu-slim\n")], out("v1")), "false", "a job more");
  assert.equal(pushed([text(main.replace(job("appcast"), ""))], out("v1")), "true", "a job less");
  assert.equal(pushed([text("")], out("v1")), "true", "emptied");
  assert.equal(pushed([text("jobs:\n")], out("v1")), "true", "no job left");
  // each script the jobs that build, sign and publish the release run makes one, the feed's too, which no pull request
  // needs a Mac for
  const run = [...new Set(["macos-build", "appcast", "release"].flatMap((name) => [...job(name).matchAll(/\bscripts\/[\w.\/-]+/g)].map((m) => m[0])))].sort();
  assert.deepEqual(run, ["scripts/appcast.ts", "scripts/retry.sh"]);
  for (const f of run) assert.equal(pushed([[f]], out("v1")), "true", f);
  assert.equal(answer("pull_request", ["scripts/appcast.ts"]), "false");
  // and a pull request's change to it needs the Mac wherever it is
  assert.equal(answer("pull_request", [".github/workflows/main.yaml"]), "true");
});

test("a push without the app makes up for a release with it that never came out", () => {
  // v2 changed the app and was tagged, and its release failed, was cancelled or was skipped: v1 is still the latest
  assert.equal(pushed([["Breezy/App.swift"], ["docs/a.md"]], out("v1")), "true");
  assert.equal(pushed([["Breezy/App.swift"], ["docs/a.md"], ["web/app.ts"], ["docs/a.md"]], out("v1"), { depth: 1 }), "true", "pushes later, in a clone of one commit");
  // and once it is out, the next push without the app needs none
  assert.equal(pushed([["Breezy/App.swift"], ["docs/a.md"]], out("v2")), "false");
  assert.equal(pushed([["Breezy/App.swift"], ["docs/a.md"], ["web/app.ts"]], out("v3")), "false");
});

test("a push to main needs the Mac wherever the release that is out cannot be told", () => {
  const docs = [["docs/a.md"]];
  assert.equal(pushed(docs, out("v1")), "false");
  assert.equal(pushed(docs, null), "true", "no release, or no answer");
  assert.equal(pushed(docs, ""), "true", "an empty answer");
  assert.equal(pushed(docs, "<html>502</html>"), "true", "no JSON");
  assert.equal(pushed(docs, {}), "true", "no tag");
  assert.equal(pushed(docs, out("")), "true", "an empty tag");
  assert.equal(pushed(docs, out("v9")), "true", "a tag the repository lacks");
  assert.equal(pushed(docs, out("main")), "true", "a branch for a tag");
  assert.equal(pushed(docs, out("--upload-pack=x")), "true", "an option for a tag");
  assert.equal(pushed(docs, out("v1", { draft: true })), "true", "a draft");
  assert.equal(pushed(docs, out("v1", { prerelease: true })), "true", "a prerelease");
  assert.equal(pushed(docs, out("v1", { assets: [] })), "true", "a release with no app");
  assert.equal(pushed(docs, out("v1", { assets: [{ name: "breezy-macos.zip", state: "uploaded" }] })), "true", "a release with no feed");
  assert.equal(pushed(docs, out("v1", { assets: [{ name: "appcast.xml", state: "uploaded" }, { name: "breezy-macos.zip", state: "new" }] })), "true", "an app half uploaded");
  assert.equal(pushed(docs, out("v1"), { origin: false }), "true", "a fetch that fails");
  assert.equal(pushed(docs, out("v2")), "true", "nothing differs: the release is of this commit");
  assert.equal(pushed([[]], out("v1")), "true", "nothing differs: an empty commit");
  // asked for by hand, as a run started again releases today
  assert.equal(pushed(docs, out("v1"), { attempt: "2" }), "true", "a run started again");
  assert.equal(pushed(docs, out("v1"), { attempt: "" }), "true", "no attempt's number");
  assert.equal(pushed(docs, out("v1"), { event: "schedule" }), "true", "the schedule");
});

test("the changes job asks the script, on the merge commit and its parents, and may ask for the latest release", () => {
  const changes = job("changes");
  assert.match(changes, /^    runs-on: ubuntu-slim$/m);
  assert.match(changes, /^    outputs:\n      mac: \$\{\{ steps\.mac\.outputs\.mac \}\}$/m);
  assert.match(changes, /^        fetch-depth: 2$/m);
  assert.match(changes, /^    permissions:\n      contents: read$/m);
  assert.match(changes, /^    - id: mac\n      env:\n        EVENT: \$\{\{ github\.event_name \}\}\n        GH_TOKEN: \$\{\{ github\.token \}\}\n      run: echo "mac=\$\(scripts\/mac-changes\.sh "\$EVENT"\)" >> "\$\{GITHUB_OUTPUT\}"$/m);
});

/** The step of the job `text` named `name`, or the one that uses the action `name`. */
const step = (text: string, name: string) => text.split(/^(?=    - )/m).find((s) => s.startsWith(`    - name: ${name}\n`) || s.startsWith(`    - uses: ${name}@`)) ?? "";

test("a pull request, and a run on main with a version, build on an Intel Mac unless the changes job said false, and no arm64 job runs on a pull request", () => {
  const build = job("macos-build");
  assert.match(build, /^    needs:\n    - changes\n    - version$/m);
  assert.match(build, /^    if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.mac != 'false' && \(github\.event_name == 'pull_request' \|\| needs\.version\.result == 'success'\) \}\}$/m);
  assert.match(build, /^    runs-on: macos-26-intel$/m);
  assert.match(step(build, "Test BreezyKit"), /^      run: swift test --package-path BreezyKit$/m);
  assert.doesNotMatch(step(build, "Test BreezyKit"), /if:/);
  const tests = step(build, "Build the app and its tests");
  assert.match(tests, /^      if: \$\{\{ github\.event_name == 'pull_request' \}\}$/m);
  assert.match(tests, /\bbuild-for-testing$/m);
  for (const name of ["macos", "desktop"]) {
    assert.match(job(name), /^    if: \$\{\{ github\.event_name != 'pull_request' \}\}$/m, name);
    assert.match(job(name), /^    runs-on: macos-latest$/m, name);
  }
});

test("on main the Intel job releases the app it builds for arm64, and the release waits for no arm64 Mac", () => {
  const build = job("macos-build");
  for (const name of ["Build the release", "Package", "actions/upload-artifact"])
    assert.match(step(build, name), /^      if: \$\{\{ github\.event_name != 'pull_request' \}\}$/m, name);
  const release = step(build, "Build the release");
  assert.match(release, /^          -configuration Release \\$/m);
  assert.match(release, /^          -destination generic\/platform=macOS \\$/m);
  assert.match(release, /^          ARCHS=arm64 \\$/m);
  assert.match(release, /MARKETING_VERSION="\$\{NEW_VERSION\}"/);
  // the built app has the version and the update feed, or the step is red
  const pack = step(build, "Package");
  assert.match(pack, /^        NEW_VERSION: \$\{\{ needs\.version\.outputs\.new_version \}\}$/m);
  assert.match(pack, /for key in CFBundleVersion CFBundleShortVersionString; do\n.*plutil -extract "\$key" raw .*Breezy\.app\/Contents\/Info\.plist\) \|\| got=\n +if \[ -z "\$got" \] \|\| \[ "\$got" != "\$NEW_VERSION" \]; then\n +echo .*\n +exit 1\n +fi\n +done$/m);
  assert.match(pack, /for key in SUFeedURL SUPublicEDKey; do\n.*plutil -extract "\$key" raw .*Breezy\.app\/Contents\/Info\.plist\) \|\| got=\n +\[ -n "\$got" \] \|\| \{ .*; exit 1; \}\n +done$/m);
  assert.match(step(build, "Package"), /codesign --verify --deep --strict/);
  assert.match(step(build, "Package"), /lipo -archs .*\)" = arm64 \]$/m);
  // the name the appcast and release jobs take, which no other job uploads
  assert.match(step(build, "actions/upload-artifact"), /^        name: \$\{\{ env\.ARTIFACT \}\}-macos$/m);
  assert.doesNotMatch(job("macos"), /ARTIFACT|Release|needs:/);
  for (const name of ["appcast", "release"]) {
    assert.match(job(name), /^    needs:\n    - version\n    - macos-build\n/m, name);
    assert.doesNotMatch(job(name), /- macos\n/, name);
  }
  // !cancelled(), as a red changes job would skip them otherwise, and so each needed job's result by name: a skipped
  // macos-build, where the app is as released, skips both
  const released = "!cancelled\\(\\) && needs\\.version\\.result == 'success' && needs\\.version\\.outputs\\.newest == 'true' && needs\\.macos-build\\.result == 'success'";
  assert.match(job("appcast"), new RegExp(`^    if: \\$\\{\\{ ${released} \\}\\}$`, "m"));
  assert.match(job("release"), new RegExp(`^    if: \\$\\{\\{ ${released} && needs\\.appcast\\.result == 'success' \\}\\}$`, "m"));
  assert.match(job("release"), /^    needs:\n    - version\n    - macos-build\n    - appcast$/m);
  // newest is set on main alone, so no pull request releases or deploys
  assert.match(step(job("version"), "See whether this is main's newest commit"), /^      if: \$\{\{ github\.ref == 'refs\/heads\/main' \}\}$/m);
  // no status function in their condition, so a red or skipped web job skips them
  for (const name of ["deploy", "relay"]) assert.match(job(name), /^    if: \$\{\{ needs\.version\.outputs\.newest == 'true' \}\}$/m, name);
  for (const name of ["deploy", "relay"]) assert.doesNotMatch(job(name), /macos/, name);
  // and nothing else of the release waits on the list
  for (const name of ["web", "sync", "android", "version"]) assert.doesNotMatch(job(name), /^    if:|changes/m, name);
  // nor on a Mac: the pages job plays the browsers on Linux, and waits for the changes job alone
  assert.match(job("pages"), /^    needs: changes\n(?:    #.*\n)*    if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.pages != 'false' \}\}\n    runs-on: ubuntu-latest$/m);
});

const gate = job("required-status-check");
const filter = /jq --exit-status --arg event "\$EVENT" '([^']+)'/.exec(gate)?.[1] ?? "false";
type Needs = Record<string, { result: string; outputs?: Record<string, string> }>;
const passes = (event: string, needs: Needs, jq = filter) => spawnSync("jq", ["--exit-status", "--arg", "event", event, jq], { input: JSON.stringify(needs), timeout: 10_000 }).status === 0;
const green = (over: Needs = {}): Needs => ({
  changes: { result: "success", outputs: { mac: "true", pages: "true" } }, macos: { result: "success" }, web: { result: "success" }, sync: { result: "success" },
  "macos-build": { result: "success" }, pages: { result: "success" }, desktop: { result: "success" }, android: { result: "success" }, ...over,
});
// what a pull request and a run on main skip
const skip = { result: "skipped" };
const pr: Needs = { macos: skip, desktop: skip };
const spare: Needs = { ...pr, changes: { result: "success", outputs: { mac: "false", pages: "true" } }, "macos-build": skip };
const sparePages: Needs = { ...pr, changes: { result: "success", outputs: { mac: "true", pages: "false" } }, pages: skip };

test("the required check keeps its name, needs every job and runs whatever they did", () => {
  assert.match(gate, /^    name: main\.required-status-check$/m);
  assert.match(gate, /^    needs:\n    - changes\n    - macos-build\n    - macos\n    - web\n    - sync\n    - pages\n    - desktop\n    - android\n/m);
  assert.match(gate, /^    if: always\(\)$/m);
  assert.match(gate, /^        EVENT: \$\{\{ github\.event_name \}\}\n        RESULTS: \$\{\{ toJSON\(needs\) \}\}$/m);
});

test("the required check is green on a pull request with macos and desktop skipped, and macos-build where changes said false, and elsewhere with nothing skipped", () => {
  assert.ok(passes("pull_request", green(pr)));
  assert.ok(passes("pull_request", green(spare)));
  // and pages where changes said false of it, with the Mac's build or without
  assert.ok(passes("pull_request", green(sparePages)));
  assert.ok(passes("pull_request", green({ ...spare, ...sparePages, changes: { result: "success", outputs: { mac: "false", pages: "false" } } })));
  for (const event of ["push", "schedule"]) assert.ok(passes(event, green()), event);
});

// a push to main with the app as it was released
const unbuilt: Needs = { changes: { result: "success", outputs: { mac: "false", pages: "true" } }, "macos-build": skip };

test("the required check is green on main with macos-build skipped where changes said false, and with no other job skipped", () => {
  assert.ok(passes("push", green(unbuilt)));
  for (const name of ["macos", "desktop", "pages", "web", "sync", "android", "changes"]) assert.ok(!passes("push", green({ ...unbuilt, [name]: skip })), `${name} skipped`);
  for (const name of Object.keys(green())) for (const result of ["failure", "cancelled"]) assert.ok(!passes("push", green({ ...unbuilt, [name]: { result } })), `${name} ${result}`);
  // with no answer, with the pages' answer alone, or with the changes job red
  assert.ok(!passes("push", green({ ...unbuilt, changes: { result: "success", outputs: {} } })));
  assert.ok(!passes("push", green({ ...unbuilt, changes: { result: "success", outputs: { pages: "false" } } })));
  assert.ok(!passes("push", green({ ...unbuilt, changes: { result: "failure", outputs: { mac: "false" } } })));
  // pages' answer is a pull request's alone
  assert.ok(!passes("push", green({ ...unbuilt, changes: { result: "success", outputs: { mac: "false", pages: "false" } }, pages: skip })));
});

test("the required check is red for a red, cancelled or missing job, and for any other skip", () => {
  for (const name of Object.keys(green())) {
    for (const result of ["failure", "cancelled"]) {
      for (const event of ["push", "pull_request"]) assert.ok(!passes(event, green({ ...(event === "push" ? {} : pr), [name]: { result } })), `${name} ${result} on ${event}`);
      assert.ok(!passes("pull_request", green({ ...spare, [name]: { result } })), `${name} ${result}, no Mac`);
    }
    const { [name]: _, ...rest } = green(pr);
    assert.ok(!passes("pull_request", rest), `${name} missing`);
  }
  for (const name of ["changes", "web", "sync", "android", "pages"]) assert.ok(!passes("pull_request", green({ ...spare, [name]: skip })), `${name} skipped`);
  // pages skipped on main, with no answer, with the Mac's answer alone, or with the changes job red
  for (const event of ["push", "schedule"]) assert.ok(!passes(event, green({ pages: skip })), `pages skipped on ${event}`);
  assert.ok(!passes("pull_request", green({ ...sparePages, changes: { result: "success", outputs: {} } })));
  assert.ok(!passes("pull_request", green({ ...pr, changes: { result: "success", outputs: { mac: "false" } }, "macos-build": skip, pages: skip })));
  assert.ok(!passes("pull_request", green({ ...sparePages, changes: { result: "failure", outputs: { pages: "false" } } })));
  for (const event of ["push", "schedule"]) for (const name of ["macos-build", "macos", "desktop"]) assert.ok(!passes(event, green({ [name]: skip })), `${name} skipped on ${event}`);
  // macos-build skipped with the Mac asked for, with no answer, or with the changes job red
  assert.ok(!passes("pull_request", green({ ...pr, "macos-build": skip })));
  assert.ok(!passes("pull_request", green({ ...spare, changes: { result: "success", outputs: {} } })));
  assert.ok(!passes("pull_request", green({ ...spare, changes: { result: "failure", outputs: { mac: "false" } } })));
});
