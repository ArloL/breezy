# The written card slides when another makes a card above it: mended on the web

1. Verdict: shown, cause seen, mended on the web; branch `written-slides`, head fa08a8ed (3 commits, red test first). No pull request.
2. Cause: `App.stay` (web/app.ts) goes by what changed since it last looked, and looked first when others' edits changed. The other's hold and its new card shown in one frame were then its starting point: no camera move, the card springs 72 pt down.
3. Shown on localhost, two Chromiums: 1 of 10 by itself, 4 of 10 with the desk's page busy 0.5 s as the card comes; 54 px = 72 pt at zoom 0.75, over about 0.5 s.
4. With the change: 10 of 10 held by + → Card, 10 of 10 by a double-click into a gap above, busy desk included. A card made below: no move, 3 of 3. Nobody writing: the view stays and the card goes down with the board, 3 of 3. Order and places the same on both screens, and as before the change.
5. Not #734's: the four tests are red on its parent 322e44d1 too (Node level only, no browser run there). The line came with 7ef3926 on 2026-12-23 (#645).
6. Same cause also moved the card when the other added lines to an old card above as the first change since the edit began: an existing test turned red once the fake showed what came in once a frame, green now.
7. Mac app: not the same cause by reading. `CanvasView.staying` measures the card before and after each change and keeps no such state; `Rect.followShift` is stateless. Not run: no Swift here. Nothing changed in Swift.
8. The two rare misses among finished changes: maybe the same (a card written in a second time started from the first time's push); not shown.
9. Open: Firefox and WebKit not run (only Chromium here), no phone-sized screen, no touch; the 73 hub cases with a Swift device not run (`breezy-sim` missing); the new `follow` note may show in the night report's counts.
10. Fix is 3 lines in `beginEdit` plus a helper; a `follow` decision is now in the web's flight, as on the Mac; row in `docs/escapes.md`.

## What was seen

- Desk's flight at the glide: `relay live in` for the new card, no merge before it, no decision. The glide began with the live card, a second before its record was pushed.
- A trace of `App.stay` in the Node fake: its first call since the edit began set `pushed` from `{"", 0}` to the card with the push it found, and moved nothing. `before = pushed.id === id ? pushed.by : now.by`: with another id, "before" is "now".
- The fake (`web/test/other-grows.test.ts`, `two()`) called `stay` on every live message, the hold before the card's fields, so its first look saw no push and it was green. The Library shows what came in the next frame (`liveChanged` → `showPresence`), and holds the card only when what others hold or select changed. The fake does so now.
- Why not every time: a hold and its fields in two frames give `stay` a first look without the push. In ten trials in a row on one world only the first slid; with the desk busy, 4 of 10.

## The change

- `web/app.ts`: `beginEdit` sets `pushed` to how far the card is drawn below its place then (`pushedBy`), so `stay` starts from the edit's beginning, and a second edit of a card no longer starts from the first one's push.
- `stay` notes `decision follow {id, by, went}` where it moves the camera.
- Untouched: where + puts a card, #734's order rules, `stay`'s guards for a drag, a pinch, a wheel and a coast, and a card out of view.

## Tests

- New, red without the change (288 !== 216, 72 pt): "the card one writes in stays where it is on the screen as another makes a card above it, writes in it and saves it", and "… at its place …"; "the card one writes in again stays …".
- Run and green: `web/test/` other-grows, follow, flight-app, new-card, live-lane, binding, both-write, long-card, leave-edit, overlay, sight-watch (245); `npm run check`; `scenarios/cases.test.ts`, `fake-parity`, `sight`: 77 pass, 73 fail, all 73 with a Swift device, `BreezyKit/.build/debug/breezy-sim is missing`.
- Not run: the rest of `npm test`, the platform tests, any Swift test, the nightly, real devices. The scroll or pinch moment was not tried in a browser: `follow.test.ts` covers it and is green.
- Browser trials were a scratch script on `RealWorld` with two Chromiums (1200×800, mouse, motion not reduced), not committed. "The other way round" is the same code path there: both sides were the same engine with a mouse. Testing took about 11 of the 15 minutes.

## Notes

- The escapes row names "this PR" as its commit: there is none yet.
- The relay's `wrangler dev` could not reach workers.cloudflare.com (refused by the network policy); the worlds ran all the same.
- Pushed to `written-slides` as the brief named it, not to the session's default branch.

Usage by `~/.local/bin/cclogged`: start 5h 43 %, 7d 98 %; end 5h 48 %, 7d 98 %.
