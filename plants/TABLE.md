| File | There for | Cases (skipped) | s Cr / Fx / Wk (other) | Mended without a bug (inferred from `git log`) | Plant(s) | Verdict |
|---|---|---|---|---|---|---|
| found | Find's hit drawn over a card that covers it; hit in long cards, lanes' names, ⇧↩ (#549) | 40 | 35 / 43 / 46 | 1 (716df9e1 sped up) | found-front, found-over, found-back, found-turn; found-line, found-press, found-lane | here only: front (3), over (3), back (3), turn (3 "line's start and wrap"); here and web/test/found.test.ts etc.: line (16 page cases, 17 unit), press (9, 2 unit), lane (6, 2 unit). Every red alike in Cr, Fx, Wk |
| on-cards | a board first opened, or opened empty, shows its cards (216e0a3d, b5b4bc8a, 8a8a11ad) | 36 | 29 / 52 / 36 | 2 (300 s deadline, split twice) | open-fitted, open-touched, open-kept | here only (npm test green); every kind red alike in 3 browsers × 2 pannings, but "filled where it opened empty" under open-touched red in Wk alone |
| back-caret | the board follows the caret on a card's back, whatever nodes hold its lines, keyboard up (#654) | 24 | 32 / 41 / 38 | 0 | back-caret-node, back-caret-newline | here only; node: 17 of 24 red in all three; newline: red in Fx and Wk only, Cr green. Front cases (6) red under neither |
| left | the app opens on the board it had open, where that was left | 37 | 23 / 41 / 31 | 2 (0ce1e51a; outgrew 300 s) | open-left, open-fitted, open-bar | here only; alike in 3 browsers × 2 pannings; not red under any plant: "shows no list before it", "nothing where it was left", invite's link, two tabs |
| replay | recorded platform traces (Firefox/Mac, Android, iOS input) replayed against their rows; plant focus-away | 76 | 20 / 41 / 19 | 0 (2 never-ending cases, #479) | focus-away, ime-keys, cr-kept | focus-away: here only, 2 traces, alike in 3 browsers. ime-keys (d0b2795, what A2-enter/-escape stand for): green here, 5 unit tests red — the Firefox trace's keys read "Process", which no key rule sees. cr-kept: green (android/B2-paste) |
| long-card | a card taller than a phone's screen opens with the caret where it was double-tapped (#625) | 46 | 17 / 31 / 27 | 2 (cd6ebbd0, b75d9ff3) | long-card-caret, long-card-top | caret: here (34 of 46) and 8 unit tests; top: here only (6). Alike in 3 browsers × 2 pannings × 2 phones |
| scrolled | typing faster than the camera follows leaves the board's box and the page unscrolled, on a phone | 18 | 22 / 27 / 24 | 0 | scrolled-page, scrolled-box | here only. page: 6, alike. box: lane case on the iPhone's size in all three, 25-lines case in Wk alone |
| first-sync | a board open as its first sync comes goes to the cards (split off on-cards) | 24 | 18 / 28 / 21 | 0 | open-fitted, open-touched (open-arrived: wrong plant, the check is doubled by a listener) | here only; alike in 3 browsers × 2 pannings |
| let-go | a card a finger dropped or duplicated is deselected, so a swipe on it scrolls (#629) | 21 | 22 / 25 / 20 | 2 (d101e618, c573d0b2) | let-go-drop, let-go-copies | here and unit (6 and 4 tests of web/test); alike in 3 browsers × 2 pannings. The four Duplicate-tapped kinds (12 cases, 43 s) red under neither |
| native.e2e | ?pan=native: wheel, ⌘-scroll zoom, find's glide, touch pinch stretch and spring back, board covers the window; plants overlay-last, still-pinch, native-no-settle | 43 (8) | 19 / 14 / 31 | 7 (waits and retries, 2026-11-11 to 12-20) | overlay-last, still-pinch, native-no-settle, native-scroll-scale, native-no-spring, native-anchor (creeping-hold: unit's, green here by design) | here only: overlay-last, still-pinch, scroll-scale, no-spring (touch cases Cr+Wk, Fx has no touch); here and unit: no-settle, anchor. Fx red under 1 plant of 6 (wheel during glide). Never red: ⌘-scroll zoom, ⌃-wheel stretch, find's two glides, lift unheard, held still, 25 % covers, larger window |
| grid | the dot grid makes no background change under a zoom (iOS flicker, 1dd075e); plant css-grid | 9 | 17 / 21 / 24 | 0 | css-grid, grid-sized | here only; css-grid: the zoom case ×3; grid-sized: the new-board case panning by camera ×3, by native green (28 s) |
| back | Back and Forward between a board and the list of boards (#628) | 37 | 14 / 25 / 20 | 0 | back-replace, back-activation | here only, one kind each, alike in 3 browsers |
| lane-name | a renamed lane's long name shows from its first letter (#527); header above a phone's keyboard | 15 | 14 / 20 / 18 | 2 (a91a8b49, 8d8141d0) | lane-name-scroll, lane-name-reveal | scroll: here only (9); reveal: here (6) and 1 unit test; alike in 3 browsers |
| undo | ⌘Z in an open card takes back typing first (D5) | 37 | 14 / 19 / 19 | 0 | undo-typing, undo-menu (undo-asked: caught nowhere) | typing: here (31 of 37) and 16 unit tests; menu: here only (3). The guard against WebKit asking twice (undo-asked) is held by nothing on Linux |
| keys | keys in a card and on the board (D1, D3, D9, D10, D13): Firefox's emptied last line, Tab, word deletes | 38 (2) | 12 / 24 / 15 | 0 | keys-tab, keys-last-line | tab: here and 1 unit test; last-line (db6ee2ec): here only and in Fx alone (5 cases) |
| looks | browser zoom, dark colours, less motion, names for a screen reader (G4, G6, G7) | 27 | 9 / 18 / 20 | 1 (d01bdf83) |  |  |
| link | links in a card: where drawn, what opens on click/tap, a card with one drawn as without | 22 | 15 / 15 / 14 | 4 (b03fd240, 889b9694, 2bbe2ae0, cea23af8) |  |  |
| done | Done on a phone deselects the card, so a swipe on it scrolls the board (#610) | 21 | 12 / 13 / 10 | 0 | done-leave, done-mouse | here and unit (5 and 2 tests); alike in 3 browsers |
| paste | pasted and inserted lines stay lines; a lane's title stays one line (B1–B4) | 27 | 5 / 18 / 10 | 0 | cr-kept | here only, in Fx alone (4 cases): Firefox keeps a pasted carriage return |
| new-lane | a new lane opens with its name ready to type, shortcuts' letters typed into it (#553) | 27 | 6 / 13 / 9 | 0 |  |  |
| grow | a card grows in the frame its text grows | 6 | 7 / 10 / 10 | 0 |  |  |
| silent | a page whose database never opens loads again (#419), Chromium only | 3 | 0 / 0 / 0 (23) | 0 |  |  |
| drop-sight | a card dropped below a lane's cards, the lane's top off screen: the view goes with it | 8 | 11 / 6 / 5 | 0 |  |  |
| text | zero-width spaces kept, right-to-left lines set from the right, long words (C1, C4, C5, C7) | 16 | 4 / 8 / 6 | 0 |  |  |
| click | double-click on a title opens the card in WebKit; clicks on text (D6, E6) | 22 | 3 / 7 / 5 (2) | 1 (9b6f6cbc) |  |  |
| drag | words dragged inside a card are kept; files and links dropped on the page (B6) | 13 | 4 / 6 / 4 | 0 |  |  |
| killed | what was typed outlasts a killed browser (F3) | 3 | 2 / 8 / 3 | 1 (a6c34c47, CI's disk) |  |  |
| drop | a dropped card stays over the others until it rests | 4 | 3 / 4 / 3 | 0 |  |  |
| field-contract | DomField held to the field contract the hub's FakeField is held to | 24 | 2 / 5 / 2 | 0 (port taken once, 1 of 40) |  |  |
| notice | notices with only OK close on Enter and Escape (#550) | 7 | 1 / 4 / 3 (1) | 0 |  |  |
| update | a version deployed during an edit waits for its end (goal 1e), real service worker | 3 | 2 / 5 / 2 | 0 |  |  |
| hidden | a page hidden in mid-edit ends the edit as the field does (#578) | 6 | 2 / 4 / 2 | 0 |  |  |
| swipe | overscroll-behavior that keeps Firefox from swiping back a page (E7) | 3 | 1 / 2 / 4 | 0 |  |  |
| taken | a card the other person drags is drawn over the resting ones until it rests (#647) | 3 | 2 / 3 / 2 | 0 |  |  |
| wheel | a wheel pans; ⇧-wheel sideways off the Mac in Firefox (E2) | 4 | 1 / 3 / 3 | 0 |  |  |
| pointer-name | the name at another's pointer does not cover the card they write in | 3 | 1 / 3 / 1 | 0 |  |  |
| harness | the harness: recording a row's run, a case that never ends is ended and logged | 5 | 0 / 0 / 0 (4) | — |  |  |
| agent | the scenarios' agent that reads an iPhone's page; Chromium posing as an iPhone | 6 | 0 / 0 / 0 (1) | — |  |  |
| rows | the rows' list itself (no browser) | 11 | 0 / 0 / 0 | — |  |  |
| sight-reader | the sight check's reader of a caret with no box (Chrome on Android), Chromium | 3 | 0 / 0 / 0 | — |  |  |
