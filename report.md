# Camera and a merge while the open card is out of view (#635): done
Result: head of `live-lane` is 5c8241c, one commit on 3c3fa19, pushed without force. App code: `web/app.ts` +5 −2 (2 of the 5 are comment).
Checks: `npm run check` passes; `web/test` 1026 of 1026 (1013 before, 13 new). Two real pages in Chromium: both cases as wanted, at both sizes.
Failed before, passes now: 11 new tests (8 scrolled away: up, down, left, right, each at the edge and not; camera on its way to the card; on its way elsewhere; behind the keyboard).
Loop over `view.els`: a new test passes before and after, and fails with the loop taken out ("a jumped -54 pt").
Real pages, card out of view: camera moved 0.00 px in 12 of 12; on 3c3fa19 it moved in 12 of 12, 18 to 2238 px.
Real pages, card in view: the card moved 0.00 px on the screen, on both versions, at 1200 × 800 and 390 × 780.
1. "In view" is `R.intersects` of the card where it was and `seenFrom(cam, view.area())`, both already there; one pixel in the area counts as in view.
2. A camera under way with the card out of view now: it is not jumped. If it is going to where the card shows, `revealEditing` sends it on to the card's new place; else it goes where it went.
3. Such a camera need not be an edit's opening: a rebound at the edge, or a zoom, that ends with a strip of the card in view brings all of the card into view if a merge comes meanwhile. Read from the code, not measured.
4. A card behind the phone's keyboard is out of view to a merge, and the next key brings it back (fake phone only).
5. "In view" goes by the card's place on the board, not its drawn one: with two merges within one spring, a card still springing into view counts as there already. Read from the code, not measured.
6. With the camera left alone, cards one reads in the same lane still spring to their new places (18 px at 75 %, one line added).
7. `docs/escapes.md` has no row for this, though AGENTS.md asks for one per bug found by hand: the brief said web only. Whoever opens the PR should add it.
8. The step that seemed to ask: I saw no approval question. The run stood still for about 3 h around one shell command, which wrote the page script and started it; its quoting was broken, so parts of the script ran as shell commands. Which part asked, if any, I can't tell. Written as a file and run again, it went through.
Not checked: Firefox, WebKit, any phone or real keyboard, native panning, touch; the zoom as an edit opens in a real page (unit test only); the 72 px jump without the loop in a real page; `scenarios/` and `scripts/test` tests; the Swift app.

## Real pages
Local servers only (`RealWorld` of `scenarios/browser.ts`: site, sync server, relay), Playwright's preinstalled Chromium, motion not reduced, mouse and wheel. Three pages share a space: one at 1200 × 800 (zoom 2, so that the board is wide enough to scroll the card off either side) and one at 390 × 780 (zoom 0.75) each write in a card of their own, the third adds a line to the lane's top card, which moves both by 24 pt. The camera and the card were read on every animation frame, about 112 per case, one run per version. The script is not committed.

### 5c8241c
```
1200x800 in view         card IN  at 40,400, board y 240px -> 264px | camera moved 48.00 | card on screen moved 0.00 | card above, largest step 0.0 | 113 frames
390x780 in view         card IN  at 40,390, board y 312px -> 336px | camera moved 18.00 | card on screen moved 0.00 | card above, largest step 0.0 | 113 frames
1200x800 above view      card OUT at 40,-900, board y 264px -> 288px | camera moved 0.00 | card on screen moved 48.00 | card above, largest step 4.7 | 112 frames
390x780 above view      card OUT at 40,-421, board y 336px -> 360px | camera moved 0.00 | card on screen moved 18.00 | card above, largest step 1.7 | 113 frames
1200x800 below view      card OUT at 40,1500, board y 288px -> 312px | camera moved 0.00 | card on screen moved 48.00 | card above, largest step 4.5 | 111 frames
390x780 below view      card OUT at 40,1148, board y 360px -> 384px | camera moved 0.00 | card on screen moved 18.00 | card above, largest step 1.7 | 112 frames
1200x800 left of view    card OUT at -1260,400, board y 312px -> 336px | camera moved 0.00 | card on screen moved 48.00 | card above, largest step 4.3 | 112 frames
390x780 left of view    card OUT at -703,390, board y 384px -> 408px | camera moved 0.00 | card on screen moved 18.00 | card above, largest step 7.0 | 112 frames
1200x800 right of view   card OUT at 1640,409, board y 408px -> 432px | camera moved 0.00 | card on screen moved 48.00 | card above, largest step 4.3 | 112 frames
390x780 right of view   card OUT at 914,386, board y 336px -> 360px | camera moved 0.00 | card on screen moved 18.00 | card above, largest step 1.7 | 112 frames
1200x800 at bottom edge  card OUT at 40,-2212, board y 432px -> 456px | camera moved 0.00 | card on screen moved 48.00 | card above, largest step 4.5 | 112 frames
390x780 at bottom edge  card OUT at 40,-403, board y 360px -> 384px | camera moved 0.00 | card on screen moved 18.00 | card above, largest step 1.7 | 112 frames
1200x800 at top edge     card OUT at 40,3252, board y 456px -> 480px | camera moved 0.00 | card on screen moved 48.00 | card above, largest step 18.1 | 112 frames
390x780 at top edge     card OUT at 40,1166, board y 384px -> 408px | camera moved 0.00 | card on screen moved 18.00 | card above, largest step 1.7 | 112 frames
```

### 3c3fa19, the same script
```
1200x800 in view         card IN  at 40,400, board y 240px -> 264px | camera moved 48.00 | card on screen moved 0.00 | card above, largest step 0.0 | 112 frames
390x780 in view         card IN  at 40,390, board y 312px -> 336px | camera moved 18.00 | card on screen moved 0.00 | card above, largest step 0.0 | 113 frames
1200x800 above view      card OUT at 40,-900, board y 264px -> 288px | camera moved 48.00 | card on screen moved 0.00 | card above, largest step 0.0 | 112 frames
390x780 above view      card OUT at 40,-421, board y 336px -> 360px | camera moved 477.50 | card on screen moved 495.50 | card above, largest step 48.1 | 112 frames
1200x800 below view      card OUT at 40,1500, board y 288px -> 312px | camera moved 48.00 | card on screen moved 0.00 | card above, largest step 0.0 | 112 frames
390x780 below view      card OUT at 40,1148, board y 360px -> 384px | camera moved 18.00 | card on screen moved 0.00 | card above, largest step 0.0 | 112 frames
1200x800 left of view    card OUT at -1260,400, board y 312px -> 336px | camera moved 48.00 | card on screen moved 0.00 | card above, largest step 0.0 | 112 frames
390x780 left of view    card OUT at -703,390, board y 384px -> 408px | camera moved 18.00 | card on screen moved 0.00 | card above, largest step 5.0 | 113 frames
1200x800 right of view   card OUT at 1640,409, board y 408px -> 432px | camera moved 48.00 | card on screen moved 0.00 | card above, largest step 0.0 | 112 frames
390x780 right of view   card OUT at 914,384, board y 336px -> 360px | camera moved 18.00 | card on screen moved 0.00 | card above, largest step 0.0 | 113 frames
1200x800 at bottom edge  card OUT at 40,-2212, board y 432px -> 456px | camera moved 2238.00 | card on screen moved 2286.00 | card above, largest step 220.9 | 112 frames
390x780 at bottom edge  card OUT at 40,-403, board y 360px -> 384px | camera moved 459.50 | card on screen moved 477.50 | card above, largest step 46.5 | 113 frames
1200x800 at top edge     card OUT at 40,3252, board y 456px -> 480px | camera moved 48.00 | card on screen moved 0.00 | card above, largest step 13.4 | 112 frames
390x780 at top edge     card OUT at 40,1166, board y 384px -> 408px | camera moved 18.00 | card on screen moved 0.00 | card above, largest step 0.0 | 113 frames
```

In "at top edge" on 3c3fa19 the camera went with the card and was not thrown back: that merge moved the card down, and the camera had room that way.

## Tests
- Each scrolled-away test runs all five kinds of merge the file has: adds, lengthens, deletes, moves away, moves in.
- "a card of which a strip shows, on any side" passes before and after: it holds the in-view side of the rule.
- With the `revealEditing` of finding 2 taken out, only "a camera on its way to the card…" fails.
- The fake view has no drawn cards, so the loop had nothing to loop over; the new test gives it three, with the app's own motion values.
