**Done.** All three points and both extras are cured on `find-long-card-2`, head `dcba25bf` (two commits on `b1e82137`; `find-long-card` untouched).
App code: 24 lines added, 17 removed, net **+7** (`app.ts` +12 −8, `rules.ts` +5 −5, `view.ts` +7 −4).
Browsers: Chromium (the container's build), Firefox 162.0, WebKit 27.2, headless on Linux, 390 × 780 with touch at 100, 160 and 200 %.
`npm run check` passes. `scenarios/platform/found.test.ts`: 39 of 39. `npm test`: 1173 of 1175; the other two are this container's doing and failed on `b1e82137` too (finding 5).

| Point | On `b1e82137` | Now |
|---|---|---|
| 1 coast | unit test fails; real flick, Chromium: hit runs on 361 → 327 (camera), 359 → 301 (native) | passes; hit stays at 361 and 357 |
| 2 left edge, height | unit test fails; hit's left edge down to −106 in Chromium and Firefox; WebKit was right already | passes in all three |
| 3 turn | unit test fails; board went 216 where 0 was needed, in all three | 0; and 204 of 204 needed on the way back |
| extra: `startOf` only for the match shown | (no failing test: it is a cost, not a fault) | done |
| extra: hit found where it is now | unit test fails, hit at 1012 on a 762 screen | passes |

Findings:
1. The reviewer's cures for 1 and 2 work as proposed. For 3 the turn no longer pans by itself when Find turns the card.
2. New, cured: a turning face is drawn 12 pt lower than it rests, so turning back panned 12 px too far at 100 % (216 for 204). 3 lines in `view.ts`.
3. The earlier session's odd first turn at 160 % (hit 96 pt off) did not show, in 3 engines and both panning modes. Its cause is unknown.
4. Changed recording: a card Find turns no longer notes the flight decision `reveal` with path `back`; the `turn` transition is still noted.
5. The two `npm test` failures: "every escape row is well formed" needs commits a shallow clone lacks, and passes since the history was fetched; the AVD test needs `zstd`, not installed here.
6. Not cured, from reading only: on a card wider than the window, a right-to-left hit is shown from its first letter on, so its rest, to the left, may be cut off.

Not checked: iPhone, Android, Safari, the Mac app; a coast in Firefox or WebKit; the rest of `scenarios/`. No question is open.

## How each is cured
- **Coast:** `revealLine` sends the camera to its own goal before measuring. A coast's goal is where the board is, so it stops; a spring keeps its goal but starts again from rest, as `centreOn` always made it. In native panning this writes the scroll position, which ended Chromium's fling.
- **First character:** `caretRect` takes a fourth argument, `char`, and then measures the character at the offset with the existing `charRect`. Only Find passes it; editing and others' carets measure as before.
- **Turn:** `turn(id, show = true)`; Find passes `false`, as its own pan always follows.
- **Extras:** a match carries the folded query `q` in place of `at`, and `revealLine` calls `R.startOf` on the card's text as it is. If the text no longer holds the query, the side's start is shown.

## Tests
- `web/test/found.test.ts`: 5 new. Four failed on `b1e82137`; the fifth guards that a spring under way still gets where it was going, and passed before too.
- `web/test/rules.test.ts`: the matches' expected values changed from `at` to `q`; the test of where a match is calls `startOf`.
- `scenarios/platform/found.test.ts`: 1 new per engine, 22 to 25 s each: hits at line starts and at wraps, front and back, near the card's top and bottom, at the three zooms, and a turn each way. It failed in all three engines on `b1e82137`, in WebKit for the turn alone. An earlier, longer form also passed with native panning in all three; the committed one uses camera panning only, to stay clear of the 60 s limit.
- The flick was a throwaway probe with real touch events through Chromium's DevTools, one run per case, ⌃G right after the lift; it is not in the repository. Without the key the hit went on to 327 (camera) and 174 (native).
- `docs/escapes.md`: the change's own row now names these three faults; `#PR-NUMBER` stays.

## Notes
- Chromium was the container's own, not the build Playwright 1.66.0 pins.
- Two commits, not one: the first was pushed once the unit tests passed, the second added without force, as asked.
- No pull request, no comments; nothing left running.
