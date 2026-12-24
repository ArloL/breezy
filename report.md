# Review of drop-sight-red (PR #735)

**Merge after changes.** The test change works; the stated cause is wrong.
1. The `docs/escapes.md` row's cause is false: every pan stop the old case accepted is followed (26-58 pt hidden, step 24).
2. So the CI red is unexplained: the board stood about 14 pt or more past any accepted stop; an app fault is not ruled out.
3. The mend adds margin and a better wait, but is not shown to remove the cause.
4. It still catches #679's follow: off, 20 pt short, 300 ms or more late. 50 ms late passes natively only.
5. No case reads a springing card under reduced motion (0 of 468 waits); without it, 22 of 156 did.
6. 20 runs each, 3 engines, both pannings: 160 of 160 green.

Not checked: CI's `flight.json` (artifact host blocked), let-go's "500 ms, 5 of 5", `TESTING.md`'s levels, a real Mac or device.
No question to decide. Change asked: rewrite the row's cause (and the PR text) as unknown, or find it in CI's flight.

## 1. Cause
By the code: `followDrop` stays if the card at rest is hidden by less than `GRID` (24) more than where let go (0 here).
`panTo` accepts the card's top within 16 pt of 12 under the bar, so -4 to 28. The drop lands the card 54 pt higher
than it started (-72 world at 0.75; card heights 36 pt, as in CI's failure). So it is hidden 54 - o = 26 to 58 pt: always followed.
Staying needs o > 30. CI's card at top 46.5, bar 58 (-11.5), needs o = 42.5.

Made to happen (a throwaway copy of the case, pan stop set by wheel):
- o from -28 to 28 in steps of 4: followed 60 of 60 (chromium camera and native, firefox, webkit).
- o = 28, 29.5, 31 (31.5 native): followed 6 of 6. (At o just over 30, hidden is still 23-24: the view moved, as measured.)
- o = 42.5: card at -11.5, view unmoved, red, 2 of 2 (chromium camera, native). The symptom, but not a stop `panTo` returns.
- Old case, native, CPU 20x: stops -3.5 to 27.5, card at finger-down equal to the stop, followed 15 of 15. New case likewise 15 of 15.
- Holding 450-1600 ms (edge auto-scroll, as the old grab at top+20 is in the 32 pt zone): board did not scroll into failure, all followed.

So something moved the board between `panTo`'s read and the landing. Unproven guess: the old `still` wanted no
frame, and returned before a native scroll had ended. `page.ts`'s `still` is better, but `let-go.test.ts` itself says
it may see a native coast stand, and `panTo` awaits no `scrollend`. The new target tolerates a shift of about 26-58 pt
(old: 2-34) before the follow is lost. CI's `flight.json` should show it: run 51508338148, artifact 17736511612 (2 KB).

## 2. Still catches (`drop-sight.test.ts`, the "above the screen" case; chromium camera and native, firefox, webkit)
| app change | red |
|---|---|
| `followDrop` not called | 4 of 4 |
| view 20 pt short (card at -4) | 4 of 4 |
| 50 ms late | 3 of 4 (native green) |
| 300 ms late | 4 of 4 |
| 1000 ms late | 4 of 4 |

The "in sight" case stayed green, as it should.

## 3. Waits
The pages set `reducedMotion: "reduce"` (`page.ts`, `demo`): cards are placed, not sprung; CSS transitions are off.
Both files, every `still` followed by a second look at all card, lane and world rects 700 ms later (156 waits a run):
- reduce, unloaded: 0 moved; chromium CPU 20x: 0; 8 busy loops on 4 cores: 0. 29 of 29 tests pass each.
- no-preference, unloaded: 22 of 156 moved (tests still 29 of 29).

So the new wait relies on reduced motion for cards; fine for these two files.

## 4. Repeats
`drop-sight.test.ts`, 20 runs: chromium camera and native, firefox camera, webkit camera, 2 cases each: 160 of 160.
Native panning exists only in chromium. Both files together: 29 of 29. Playwright 1.66, Linux, browsers inside the
checkout (WebKit's missing libraries unpacked there too).

## 5. The row
- "Where the card lands hangs on where within 16 pt the pan stops ... so some stops left the drop just short of the bar": **false** (section 1).
  Its own numbers show it: a top of 83.5 is o = 25.5, still 28.5 pt hidden. "(Application: none)" is therefore unproven.
- Card 11.5 pt under, view stayed: true (CI log). `followDrop`'s step rule: true.
- Red with the follow taken out: true. "9 of 9 with the pan stopped elsewhere": only outside the accepted range (I: 2 of 2 at o = 42.5).
- Old `still` read a card held from its place: true for drop-sight with frames held 500 ms: chromium 10 of 10 red, new 10 of 10 green
  (camera and native, 5 each). Firefox and webkit passed with both.
- "the flight had no `reveal` decision": not checked.
- Same overclaim in commit 32d7a2c's subject. The new test comment is true, but it was as true of the old target.

## Usage
By `~/.local/bin/cclogged`, start and end: see the last line.

5h 48% -> 9% (window reset 04:50), 7d 90% -> 92%.
