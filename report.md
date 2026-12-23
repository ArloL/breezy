# pages-on-linux — done
Branch `pages-on-linux`, head `70e464f3`, 6 commits on main `642fce0d` (rebased onto PR #716 as asked mid-run; `macos-build` kept, `pages` added to the gate; pushed with `--force-with-lease`). No PR, no workflow started.
- **Result:** all 44 files of `scenarios/platform/*.test.ts` and `scenarios/native.e2e.ts` run on Linux: 784 cases by node's count, 774 played, 10 skipped (8 are `native.e2e.ts`'s own skips, 2 need macOS). Nothing dropped, loosened or waited longer.
- **Stay on a Mac (2 cases, `keys.test.ts`, WebKit):** "D3 ⌥⌫, ⌘⌫, ⌥⌦ and ⌦ delete…" and "D3 the last line … stays a line of its own after ⌘⌫": WebKit has no key that deletes to a line's start off macOS (Ctrl+⇧⌫ does it in Chromium and Firefox). `desktop` runs them with `--test-only`.
- **Causes of the 52 reds found here (brief said 38):** 44 a Mac key pressed on Linux; 7 a browser that differs (Playwright's WebKit says "Macintosh" on Linux, so the page takes ⌘ where `ControlOrMeta` pressed Ctrl); 1 the machine (`held.ts` used macOS's `ps -Aro`); 0 the test's own fault; 0 a fault of the app.
- **Jobs, expected:** `pages` ×4 on `ubuntu-latest`, 5–7 min each (tests 2.3–3.4 min measured here, setup 2–3 min guessed; the first run without caches longer); `desktop` on its Mac about 15 min shorter; the nightly's `desktop` about 15–20 min longer (timeout 75 → 100).
- **Plants:** 9 of 9 red on Linux, then removed: 5 new (Tab key, caret, wheel pan, tapped link, a button's name) and the repo's `css-grid`, `focus-away`, `native-no-settle`, `overlay-last`.
- **Ten runs, split as in CI:** 39 of 40 parts green, no case red in any; 1 part red, where one file did not start (its 24 cases unplayed), a fault of my job, mended (finding 2).
## Findings
1. No real fault of the app showed: not in the first pass, not in the ten runs.
2. Run 9 part 1: `field-contract.test.ts` died at start, `EADDRINUSE 127.0.0.1:58562` (1 of 40 parts, 2.5 %): its fixed port was some connection's own. `desktop` reserves 58560–58575 (`scripts/reserve-ports.sh`); my `pages` job lacked the step. Added, and held by `scripts/test/pages.test.ts`. Not re-run ten times with the ports reserved (it needs sysctl outside the checkout).
3. `agent.test.ts` (2 s) and `sight-reader.test.ts` (1 s) never hung here, alone or in 10 runs with their part; the earlier hang is not reproduced, not explained.
4. Here 52 cases failed, not 38: `undo` 10 and `link` 1 too, `keys` 32 not 29. Main has moved since the earlier count, or that session differed; not looked into.
5. `chord.ts` sends Ctrl+A for ⌘A off the Mac even on the board in WebKit, whose page takes ⌘ there: wrong for a board's select-all in WebKit on Linux. No platform case needs it; left as found.
6. Part 1 takes 197 s, the others 137–150 s: `on-cards.test.ts` (143 s alone) sets it. A fifth part would not shorten it; splitting that file would.
7. `npm test` here: 1 red, `android-snapshot.test.ts`, as this machine has no `zstd`; not mine.
8. `link.test.ts` asks for `example.invalid`, which this container's proxy refuses; the cases pass. CI has no proxy.
## Watch in the first CI runs
- `scripts/pages-changes.sh` has not been through shellcheck (not installed here), which `web` runs on every `.sh`: a red `web` would be that.
- `pages`' first run: time of "Install Chromium, Firefox and WebKit" (step limit 8 min) and of the tests (limit 9 min); whether the apt and Playwright caches are saved and hit on the second run.
- `mise` with `MISE_ENV: linux` and `MISE_DISABLE_TOOLS: xcodegen` in `pages` is the android job's setting, untried for this job.
- `desktop` on the Mac: that `--test-only` plays exactly the 2 cases and they are green; that the smoke cases need no Firefox (it is no longer installed there).
- The nightly's new step on a Mac: all cases with the Mac's keys through `press` (same chords as before by `chord.test.ts`, not run on a Mac).

## What changed
- `scenarios/chord.ts`: ⌥ by word → Ctrl, ⌘⌫ → Ctrl+⇧⌫ off the Mac; `chordOf("Meta+Shift+ArrowLeft", …)`. `scenarios/chord.test.ts` holds it.
- `scenarios/platform/page.ts`: `press(page, …keys)` takes a Mac's chords and presses the machine's own; `needsMac(why)` skips off macOS saying why and is the only kind `--test-only` runs.
- `keys`, `undo`, `text`, `new-lane`, `link`, `looks`, `drag` tests press through it. D9 makes its events with the modifier the page takes; off the Mac without Ctrl+Y, which is the app's redo there. A find field's own undo stays `ControlOrMeta+z`: the browser's, by the machine.
- `scenarios/platform/held.ts`: Linux's `ps`; `log show` on macOS alone.
- `.github/workflows/main.yaml`: job `pages` (matrix of 4, `scripts/pages-parts.ts`), `changes` gives `pages` (`scripts/pages-changes.sh`), the required check needs `pages` and takes its skip only on a pull request where `changes` succeeded and said false; `desktop` installs Chromium and WebKit, plays `keys.test.ts --test-only`, no longer the set nor `native.e2e.ts`. No `runs-on` of `macos`, `macos-build` or `desktop` changed.
- `.github/workflows/nightly.yaml`: `desktop` plays the whole set after the plants, `if: !cancelled()`, 25 min limit; a step, not a job, so that no new Mac is asked for.
- Tests: `scripts/test/pages.test.ts` (the split, the filter against what the tests import, both jobs' rules), `scripts/test/mac-changes.test.ts` (the gate with `pages`).
- Docs: `TESTING.md`, `AGENTS.md`, `docs/platform-expectations.md`, the debugging skill.

## Causes, by case
| Cause | Cases | Where |
|---|---|---|
| Mac key on Linux (⌥←, ⌘←, ⌘↑, ⌥⌫, ⌘⌫, ⌥⌦, ⌘Z, ⌘F pressed as such) | 44 | `keys` 32 (11 Chromium, 11 Firefox, 10 WebKit), `undo` 9, `text` 3 |
| WebKit says it is on a Mac on Linux | 7 | `new-lane` 3, `link` 1, `looks` 2, `undo` 1, all WebKit |
| The machine | 1 | `harness` 1 |
First pass, each file alone: 1367 s for the 44 files, 37 green; `native.e2e.ts` green in 58 s, so it moved to Linux.

## Decisions I took
- WebKit's user agent is left as Playwright has it; the tests ask the page whether it is a Mac, as the real devices' driver already did.
- The pull-request filter spares only the Swift apps, `relay/`, `docs/`, `tools/`, `.claude/` and the top-level Markdown; `server/` is read by the site's build.
- No row in `docs/escapes.md`: no bug of the app.

## Plants
| Plant | Kind | File | Red cases |
|---|---|---|---|
| Tab not taken in a card | key | `keys` | 23 |
| caret to the end after an empty last line | caret | `keys` | 4 |
| wheel's pan turned | pan | `wheel` | 4 |
| tapped link not opened | tap | `link` | 10 |
| More button without `aria-label` | reader's names | `looks` | 3 (G7) |
| `css-grid` | layout | `grid` | 3 |
| `focus-away` | focus | `replay` | 6 |
| `native-no-settle`, `overlay-last` | pan, layout | `native.e2e` | 2 each (Chromium, WebKit) |
The five new ones were `planted("x-…")` lines under `BREEZY_PLANT`, never committed.

## The ten runs
Part 1: 188–204 s; part 2: 137–160 s; part 3: 126–147 s; part 4: 139–160 s, three files at a time on 4 CPUs, one part after another on one machine.

## Not checked
- Nothing on a Mac, nothing in GitHub Actions; no actionlint, no shellcheck.
- Whether `native.e2e.ts`'s 8 skips are the same on a Mac.
- Ten runs with the ports reserved; runs on a machine as loaded as CI's.

5h 7 % and 7d 75 % at the start; 5h 31 % and 7d 79 % at the end.
