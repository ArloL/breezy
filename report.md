**Result: e0a73540 does not start at all, because two waiting fixes don't fit together. With that one name swapped in a scratch build, the evening's work held up and no text was lost; one more find comes from a waiting fix (2), the rest are on main too.**

1. **The app stays blank.** `web/place.ts` (#604) imports `containsCentre`, which the fix for #606 (6cc0891a) replaced with `inLane` in `web/rules.ts`. Every start, Firefox; `npm run check` fails too. Main: no. Everyone, at once, if merged so.
2. **A double-click on an address opens it as well as the card.** 3 of 3 Firefox, 3 of 3 Chromium. Main: 0 of 3, from #602. Weekly.
3. **Find by a lane's name shows the lane's middle, its name far above the window.** 6 of 6 long lanes, Firefox and Chromium. Main: same. Weekly with long lanes.
4. **⇧↩ in Find goes forward, not back.** 2 of 2 in each browser. Main: same. Weekly for who uses it.
5. **Quick ⌘+ / ⌘− lose part of each step.** Three presses 0.2 s apart zoom out to 57 %, not 51 %. Firefox and Chromium. Main: same. Weekly, hardly noticed.
6. **Cards cut and pasted on the same board don't go back to their free places,** but up to 1700 pt away. 5 of 5 sets of loose cards. Main: same. Rarely. Perhaps meant (README: "nearest clear space").
7. **Undo is gone after a visit to the list of boards.** 1 of 1 in each browser. Main: same. Rarely. Perhaps meant.
8. **The browser's Back leaves Breezy instead of going to the list.** 2 of 2 Firefox, 2 of 2 Chromium. Main: same in Firefox. Weekly in a tab, never in the Home Screen app. Perhaps meant.
9. **Esc during a drag doesn't cancel it.** 3 of 3 Firefox, 1 of 1 Chromium. Main: same, 3 of 3. Rarely.
10. **After Esc in Find nothing marks the found card.** 2 of 2 Firefox. Main: same, 1 of 1. Weekly, small.
11. **A long card's last line lies under the toolbar after Esc.** 3 of 3 Firefox. Main: same. Weekly, small.
12. **Firefox: typing over a line break just made keeps the break.** 3 of 3; Chromium 0 of 3. Main: same. Hardly ever; close to #603's third point.

Question: are 6, 7 and 8 meant so? I found no word on 7 and 8 in the docs.

Pictures of 3 and 6: branch `claude/search-03-desk`, `pictures/`.

## The finds in detail

**1.** Page error: "The requested module 'rules.js' doesn't provide an export named: 'containsCentre'". `web/test/place.test.ts` fails on the same import, so CI on the combined branch would show it; each PR alone can be green. *All that follows was done on a scratch build outside the repository in which `place.js` says `inLane` instead.* Nothing in the repository was changed. I did not check that `inLane` is the right replacement.

**2.** Double-click the address in a card that is only an address, to change it. The first click already opens a tab, then the card opens too. In these runs both clicks reached the page; in a real browser the new tab comes to the front, so the second click may not reach the card at all (not tried). Expected: a double-click edits and opens nothing. A way round is to double-click beside the text.

**3.** At 100 %, ⌘F, type a lane's name. The count says 1/1, the board moves, and the lane's name is 440 to 1120 px above the window's top (lanes 2016 to 3288 pt tall). One sees a column of cards and no highlight. Expected: the lane's name in sight. Cards are found and centred properly, also from under the find bar.

**4.** 8 hits: typing shows 1/8, ↩ 2/8, ⇧↩ 3/8. ⇧⌘G does go back.

**5.** Each press seems to start from where the zoom animation stands, not from where it is going. Zoom after three ⌘− from 100 % (51 % expected), then three ⌘+ (100 % expected), Firefox:

| Between presses | out | back in |
|---|---|---|
| 60 ms | 69 % | 95 % |
| 120 ms | 68 % | 106 % |
| 200 ms | 57 % | 102 % |
| 300 ms | 53 % | 99 % |
| 500 ms | 51 % | 100 % |

**6.** ⇧-click two or three loose cards with others between them, ⌘X, ⌘V. They come back as a block where their whole bounding box is clear: 1704 pt up, 1008 pt up, 288 pt left. Expected: their own places, which are free. The view follows, nothing is covered, and two ⌘Z put all back. Cards from lanes do go back to their places.

**7.** Write a card, go to the list, open the board again: undo is grey and ⌘Z does nothing.

**8.** List, board and other boards share one entry in the browser's history. Forward brings the board back, and what was being typed is kept.

**9.** Press Esc with the button down, move on, let go: the card drops where it is let go. ⌘Z takes it back.

**11.** 25 lines in a 1000 px high window: the card ends 18 px below the toolbar's upper edge.

**12.** End of the title, ↩, ⇧→, type "-": "Titel ⏎ - ⏎ zwei" instead of "Titel ⏎ -zwei". In an empty line that was there when the card opened it is right, 9 cases 3 of 3 each; a plain editable field in Firefox gets it right too.

## What I did, and what held up

Headless Firefox (Playwright 1.66), 1600×1000, mouse and keyboard, Ctrl for ⌘ as on Linux. A board of 139 cards made by hand in six lanes and loose piles: long texts, addresses, emoji, Arabic, Hebrew, Hindi, Japanese, Russian. I served both builds with a small static server instead of `npm run dev`; main was 87117c8. Then the main paths in Chromium.

- **Board undo:** random new cards, edits, deletes, colours, drags, piles, lanes, copies and cuts; 6 runs of 16 to 26 acts in Firefox, 1 in Chromium. All undone gave the start, all redone the end, and a reload the same.
- **Typing in long texts:** 260 random keys a run against a text model, 2 whole runs in Firefox and 1 in Chromium without a difference; a third Firefox run differed at key 182, typing over a just-made line break, which looks like find 12 but wasn't pinned down. Two runs in a Hebrew card stopped early: my model doesn't know right-to-left arrows. Undo in the card back to the start and forward to the end, every time.
- **Text:** arrows over wraps and family emoji, double and triple click, dragging a word, copy, cut and paste, paste from a web page, cards pasted as text, both sides with Tab.
- **Cards and lanes:** copies in lanes and beside them without overlaps, cards to another board, piles between lanes, a card put into a lane, lanes moved, resized, renamed, deleted and brought back.
- **Many cards at once:** 8 in a row typed right after the double-click, 10 in a lane, none lost.
- **Boards, tabs, reload:** a reload or Back in mid-typing kept the text, the place and zoom came back, a second tab asked and took over, and so did the first again.
- **Looks:** dark mode, menus, a 520 and a 560 px wide window: nothing but the wrapped "Delete Board" (#530).

Seen again: #530. Not taken further: a lane widened over its neighbour (#569).

## Not checked

- A space with a server and a relay, or a second person: all boards were on this device only.
- A real Firefox or Mac, ⌘ and the Mac's own keys, trackpad gestures, an input method, spell checking.
- What addresses really load: the network was closed to them, I counted the tabs.
- Right-click menus, printing, the browser's own zoom, very large boards, Space and report menu items beyond their looks.
- Finds 5, 6, 7, 9 and 11 were not tried on main in Chromium; 10 and 11 not in Chromium at all.
