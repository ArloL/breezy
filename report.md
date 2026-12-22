**Done: #628, web only. Branch `back-list`, head `4d3a90b12aeb1b638fa088a8716191a6cc6cd20e`, two commits on 2b7792fb. No PR, no comments.**
App code: 40 lines added, 3 removed (50 with comments), in `web/library.ts` and `web/ui.ts`; that is right at your limit of 40.
Tests: `scenarios/platform/back.test.ts` (L5), 37 of 37 pass in Chromium, Firefox and WebKit, twice in its final form. With the old app code the same tests fail in all three, but for the deleted board's (finding 3).
`npm run check` passes. Tests around it: 107 fail, the same 107 on the base (no Swift here, keys only macOS has); none is new. `npm test`: 1145 pass, 2 fail for this container (details).
1. An entry added as the app starts on a board is not enough: the real Back of Firefox and WebKit skipped it and left Breezy. It is now added at the first tap, click or key. Seen with the browsers' own Back in a window (Xvfb), all three engines.
2. So one case stays: started right on a board and nothing pressed, only a wheel or nothing at all, the toolbar's Back leaves at once. WebKit did so with the entry added at start too; Firefox also skipped it then.
3. The deleted board left no trail before either, as there were no entries; its test fails once the app's own way back is taken out.
4. iOS, reasoned and NOT tried on a device: with the camera's panning (the default) the board prevents touches, so a pan from the edge should stay the board's, and the swipe not work there. With native panning iOS gets the touch: a pan begun at the left edge becomes Back to the list, in the Home Screen app too, where nothing was behind the board before.
5. iOS, the right edge: on a board there is normally nothing ahead, so panning there is free. On the list, a swipe from the right edge returns to the board. Worth trying both on your phone, in both panning modes.
6. An invite link followed in a tab where Breezy was already open did nothing before; with entries it would have left a trail, so it now asks to join there. Some 7 of the 40 lines.
7. Switching the panning left a duplicate entry when the address had `?pan=`; fixed. Left as is: the list's entry keeps its `?pan=`, so reloading the list later brings that panning back.
8. A sheet that is open (Your Name, New Board) stays open over the other screen after Back or Forward; it still works. Left as is, the smaller change.
9. Not from this change: `scripts/test/docs.test.ts` checks only the first table of `docs/escapes.md`, up to line 103. Later rows, the new one with `#PR-NUMBER` among them, are checked by nothing.
Trial merges: no conflicts with `links`, `done-deselects`, `keyboard-tap`, `lane-naming`, `find-lane-name` or main (0dbaf25), and `tsc -p web` passes on each; `claude/board-opens-on-cards` is the base itself. With `links` merged, the 37 tests pass too.
Not checked: iPhone, Android, the Mac's Safari, a real space's deletion from another device, a drag under way as Back is pressed. More below.

## How it works

The list has an entry and the open board has one on top of it, with the board's id in its state; the address does not change.
- The app's button, a deleted board and leaving a space go back from the board's entry rather than add one.
- A board opened from the list adds its entry. A board that comes in another's place takes that entry over.
- Back and Forward open what the entry names, at the place already kept for each board.
- A reload keeps the entry. A Forward to a deleted board gives the list.

## Which test holds what

| Point | Test in `back.test.ts` | Before |
|---|---|---|
| Back to the list, then out; Forward to the board at its place, also after the list was reloaded | "Back goes from a board to the list…" | failed |
| the app's button, other boards, reloads | "the app's button to the list…", "a board loaded again…" | failed |
| button and board pressed in the same moment | "the list's button and a board picked…" | failed |
| a board made while another was reopened by Forward | "Forward returns to the board made…" | failed |
| start on the last board; by a tap on a phone's screen (Chromium, WebKit, both pannings) | "an app that starts on the board…", "a tap on a phone…" | failed |
| typed text kept | "what is being typed…" | failed |
| menu or Find open | "Back with a menu or Find open…" | failed |
| panning switched | "the panning switched…" | failed |
| deleted board | "a board deleted while it is open…" | passed; fails with the way back removed |
| invite link | "an invite link asks…" | failed |

"Before" is the final tests with `web/` as on 2b7792fb, in all three browsers, in two runs, as failing by timeouts takes longer than the file's deadline. One test, the app's button, at first passed on the old code: its click opened the + menu; the second commit mends the test, no app code. The trial merges were made with the first commit.
Parts taken out in turn also failed a test: the wait for the app's own way back, taking over an entry, closing the menu, the reload in place of `location.replace`, waiting for a press.

L5 is the lowest level that shows this: `Library` needs a page, and a fake history would only repeat what the code assumes.

## The browsers' own Back, by hand

Headed under Xvfb, a page before Breezy, then Breezy starting on the board last open. Alt+Left in Chromium and Firefox, the toolbar's button in WebKit.

| | entry at the first press (branch) | entry at start |
|---|---|---|
| Chromium, a click first | list, then out | list, then out |
| Firefox, a click first | list, then out | out at once |
| WebKit, a click first | list, then out | out at once |
| Chromium, wheel only | list, then out (Alt counts as a key) | list, then out |
| Firefox, wheel only | list, then out (Alt counts as a key) | out at once |
| WebKit, wheel only | out at once | out at once |

Playwright's Back is `history.back()`, which skips nothing, so no automated test shows this difference. The test holds only that the entry waits for a press.

## Tests run

- Around it: `left`, `update`, `notice`, `grid`, `lane-name`, `new-lane`, `found`, `silent`, `swipe`, `keys`, `looks` of `scenarios/platform`, and `smoke`, `open`, `cases` of `scenarios`: 219 pass, 107 fail, by name the same on 2b7792fb.
- `npm test`: the two failures are `zstd` missing here, and a commit the shallow clone lacked; with the history fetched the second passes.
- Playwright 1.66 wants a newer Chromium than this container has; its Chromium (build 1243) stood in for 1259. Firefox 162 and WebKit 27.2 are Playwright's own.
- Not run: the other platform tests (they use `?demo`, which has no list), the real-device cases, the fuzzer, plants and mutation floors.

## Docs

README (`web/` opens on the list or the last board, Back goes to the list), `docs/platform-expectations.md` E7, and a row in `docs/escapes.md` 26 rows above its end, between two harness rows.
