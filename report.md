# pages-on-linux: in progress (not done)

## 1. Why they fail on Linux (first pass, each file by itself, main d4096bf1, Ubuntu 24.04, 4 CPUs)

44 files, 733 cases, 1367 s one after another; 37 files green; 52 cases red in 7 files; no file hung
(`agent.test.ts` 2 s, `sight-reader.test.ts` 1 s).

| Cause | Cases | Where |
|---|---|---|
| A Mac key pressed on Linux: the test presses the Mac's own text chords (⌥←, ⌘←, ⌘↑, ⌥⌫, ⌘⌫, ⌥⌦) or ⌘ for a command, where Linux edits with Ctrl+←, Home, Ctrl+Home, Ctrl+⌫, Ctrl+⇧⌫ and the page takes Ctrl | 44 | `keys` 32 (11 Chromium, 11 Firefox, 10 WebKit), `undo` 9 (D5 stretches ×6, D5 "takes it all back" ×3), `text` 3 (C1 emoji) |
| B a browser that differs: Playwright's WebKit says "Macintosh" in its user agent on Linux too, so the page takes ⌘ where the test's `ControlOrMeta` presses Ctrl | 7 | WebKit only: `new-lane` 3, `link` 1, `looks` 2 (faint icon, G7), `undo` 1 (lane's name) |
| C the machine: `held.ts` keeps what a hung case's machine did with macOS's `ps -Aro` and `log show` | 1 | `harness` 1 |
| D the test's own fault | 0 | |
| E a real fault of the app | 0 | |

Known to need a Mac so far: ⌘⌫ (delete to the line's start) in WebKit, which has no key for it on Linux
(Ctrl+⇧⌫ gives `deleteSoftLineBackward` in Chromium and Firefox, nothing in WebKit): 2 cases of `keys`.
19:59 pushed the key mend: keys, undo, text, new-lane, link, looks green on Linux; harness next
19:59 all 7 red files green on Linux and pushed; now native.e2e.ts on Linux and the jobs
20:01 writing the pages job: split script done, timing a part
20:08 pushed the pages job (4 parts on ubuntu-latest), its filter, split and tests; docs next, then plants and ten runs
20:09 docs pushed; planting faults next
20:14 plants: 5 new ones red on Linux; running the repo's css-grid, focus-away, native-no-settle
20:16 plants done: 9 red on Linux, removed; starting the ten runs (40 parts of ~3.5 min)
20:19 ten runs: run 1 part 1 done, exit 0
20:22 ten runs: run 1 part 2 done, exit 0
20:24 rebased onto main 642fce0d (macos-build kept, pages added to the gate), pushed; ten runs go on
20:26 ten runs: run 1 part 3 done, exit 0
20:28 ten runs: run 1 part 4 done, exit 0
20:32 ten runs: run 2 part 1 done, exit 0
20:34 ten runs: run 2 part 2 done, exit 0
20:37 ten runs: run 2 part 3 done, exit 0
20:39 ten runs: run 2 part 4 done, exit 0
20:43 ten runs: run 3 part 1 done, exit 0
20:46 ten runs: run 3 part 2 done, exit 0
20:48 ten runs: run 3 part 3 done, exit 0
20:50 ten runs: run 3 part 4 done, exit 0
20:54 ten runs: run 4 part 1 done, exit 0
20:56 ten runs: run 4 part 2 done, exit 0
20:58 ten runs: run 4 part 3 done, exit 0
21:01 ten runs: run 4 part 4 done, exit 0
21:04 ten runs: run 5 part 1 done, exit 0
21:07 ten runs: run 5 part 2 done, exit 0
21:09 ten runs: run 5 part 3 done, exit 0
21:12 ten runs: run 5 part 4 done, exit 0
21:15 ten runs: run 6 part 1 done, exit 0
21:18 ten runs: run 6 part 2 done, exit 0
21:20 ten runs: run 6 part 3 done, exit 0
21:23 ten runs: run 6 part 4 done, exit 0
21:26 ten runs: run 7 part 1 done, exit 0
21:28 ten runs: run 7 part 2 done, exit 0
21:31 ten runs: run 7 part 3 done, exit 0
21:33 ten runs: run 7 part 4 done, exit 0
21:36 ten runs: run 8 part 1 done, exit 0
21:39 ten runs: run 8 part 2 done, exit 0
21:41 ten runs: run 8 part 3 done, exit 0
21:44 ten runs: run 8 part 4 done, exit 0
21:47 ten runs: run 9 part 1 done, exit 123
21:50 ten runs: run 9 part 2 done, exit 0
21:52 ten runs: run 9 part 3 done, exit 0
21:54 ten runs: run 9 part 4 done, exit 0
21:58 ten runs: run 10 part 1 done, exit 0
22:01 ten runs: run 10 part 2 done, exit 0
22:03 ten runs: run 10 part 3 done, exit 0
22:05 ten runs: run 10 part 4 done, exit 0
