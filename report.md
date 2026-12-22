# Find's long card: the three faults are mended
Head: `6ea272c27712cb8e0c8acc95730feabb1ecd7b48` on `find-long-card`, one commit on b1e82137, pushed without force. No PR, no comments.
App code: 17 lines added, 12 removed, net +5 (`web/app.ts`, `web/view.ts`, `web/rules.ts`). Both extras are in.
1. Coast: mended. 2 unit tests failed on b1e82137, pass now. Camera panning, Chromium: 6 of 6 simulated flicks stop where Enter found them.
2. Left edge and height: mended. The browser test failed on b1e82137 at 100, 160 and 200 % in Chromium and Firefox, passes now in both. WebKit passed before and after.
3. Turn: mended front to back; its unit test failed before, passes now. Back to front passed before too: I did not reproduce the reviewer's 84 px.
4. Extras: `startOf` runs only for the match shown; a step after the text changed finds the hit where it is now (unit test failed before, passes now).
5. OPEN, native panning: the browser's own momentum can go on after Enter. One idea tried, no better, left out.
6. OPEN, older: text typed in a card still turning scrolls the card's `.sheet` (Chromium, Firefox). The next turn then put the hit 86 to 120 px below the foot at 160 and 200 %. Also on b1e82137; sibling of the `scrollTop` line in #623.
7. OPEN, older: a hit found as its card turns is measured up to 12 board points off, as the faces are drawn shifted then. All such hits showed.
8. Changed expectations: 2 tests in `web/test/rules.test.ts`, as a match now carries the folded query `q`, not a position `at`.
9. `docs/escapes.md`: one phrase corrected ("measured by its first character"); `#PR-NUMBER` stays.
Tests: `npm run check` passes. `found.test.ts` in browsers: 45 of 45 (36 of the branch's, 9 new) in 3 engines.
`npm test`: 1174 of 1176. The 2 failures are this container's and fail on b1e82137 too: no `zstd` (android-snapshot), a shallow clone without commit 332ff3a (docs).
Waited for: a command was interrupted with an instruction to stop, so I stopped and asked in chat until told to go on. No permission was missing.
Not checked: real devices, a real trackpad, right-to-left text, a query starting with an emoji, native flicks outside Chromium, CI.

## The cures
- `App.reveal` notes `camera.goal()` before the turn. If the card turned, or the camera is not on a spring, it sends the camera there before measuring. That ends a coast and undoes the turn's own reveal. A glide under way keeps its speed (a unit test holds this; it passed before too).
- `caretRect` has a 4th argument, `char`: it measures the character at the offset, through the `charRect` already there for empty lines. Other callers are unchanged.
- `search` returns the folded query with each match; `revealLine` asks `startOf` for its place in the text as it is now.

## 2, in numbers (390 x 780, touch, hits at line starts and wraps, both sides)
| | b1e82137 | now |
|---|---|---|
| Chromium, wrap, front, 160 / 200 %: left edge | -16 / -106 | 16 / 16 |
| Firefox, line start, front, 200 %: left edge | -97 and -91 | 16 |
| Hit coming in at the foot, 200 %: space below it | 0 | 48 |

At 100 % only the height was wrong: 24 px below the hit instead of 48. WebKit measured a caret at these places correctly.

## 5, native panning
Simulated touch flicks in Chromium, 8 each, Enter 16 to 90 ms after the lift. The hit moved more than 100 px after Enter in 4 of 8 on b1e82137 and 1 of 8 now, but the flicks varied from run to run, so this does not show an improvement. It ended in view each time.
Likely cause, from the code: the momentum's scroll event sets the camera and so ends the spring (`web/native/surface.ts`, `scrolled`).
Tried: writing the scroll position at once instead of by the spring. 4 of 8 still moved.

## 6, typing during a turn
Chromium at 160 %: `.sheet` had `scrollTop` 96 as the card turned, and the hit landed 154 px (96 x 1.6) too low. With a wait for the turn before typing, all three engines agree. The new browser test waits so.

## 7, the turn's shift
`renderCard` shifts the faces by 8 and 12 points while they cross-fade. At 200 % a hit's left edge ended at 0 (back to front) or 32 (front to back) instead of 16.
