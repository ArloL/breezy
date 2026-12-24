// Main's Mac jobs. A pull request waits for a Mac, an Intel one, only where it touches what the Mac app builds or reads
// (scripts/mac-changes.sh), and never for the arm64 jobs, macos and desktop; the required check takes those skips, and the
// pages job's where the change touches nothing the browsers' tests read (scripts/test/pages.test.ts), and no other. On
// main the Intel job builds the release, which waits for no arm64 Mac.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

/** scripts/mac-changes.sh's answer for `event` on a pull request's merge that changes `changed`, or on what `at` makes. */
function answer(event: string, changed: string[], at: "merge" | "branch" | "nothing" = "merge"): string {
  const dir = mkdtempSync(join(tmpdir(), "breezy-mac-changes-"));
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

test("a push to main and the schedule need the Mac, whatever changed", () => {
  for (const event of ["push", "schedule", ""]) assert.equal(answer(event, ["docs/a.md"]), "true", event);
});

/** The job `name` of Main, from its key to the next job's. */
const job = (name: string, yaml = main) => new RegExp(`^  ${name}:\\n(?:(?:    .*)?\\n)+`, "m").exec(yaml)?.[0] ?? "";

test("the changes job asks the script, on the merge commit and its parents", () => {
  const changes = job("changes");
  assert.match(changes, /^    runs-on: ubuntu-slim$/m);
  assert.match(changes, /^    outputs:\n      mac: \$\{\{ steps\.mac\.outputs\.mac \}\}$/m);
  assert.match(changes, /^        fetch-depth: 2$/m);
  assert.match(changes, /^    - id: mac\n      env:\n        EVENT: \$\{\{ github\.event_name \}\}\n      run: echo "mac=\$\(scripts\/mac-changes\.sh "\$EVENT"\)" >> "\$\{GITHUB_OUTPUT\}"$/m);
});

/** The step of the job `text` named `name`, or the one that uses the action `name`. */
const step = (text: string, name: string) => text.split(/^(?=    - )/m).find((s) => s.startsWith(`    - name: ${name}\n`) || s.startsWith(`    - uses: ${name}@`)) ?? "";

test("a pull request builds on an Intel Mac unless the changes job said false, and no arm64 job runs on one", () => {
  const build = job("macos-build");
  assert.match(build, /^    needs:\n    - changes\n    - version$/m);
  assert.match(build, /^    if: \$\{\{ !cancelled\(\) && \(github\.event_name == 'pull_request' && needs\.changes\.outputs\.mac != 'false' \|\| github\.event_name != 'pull_request' && needs\.version\.result == 'success'\) \}\}$/m);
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
  // !cancelled(), as a red changes job would skip them otherwise, and so each needed job's result by name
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
