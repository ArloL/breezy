# Review of #604, a board opens on its cards (2b0c2532, against main 70045338)

**Fix first.** One blocking finding (1), with a one-line fix that I tried. The rest holds: I could not make the view
move after a touch, and no list shows before a board. Findings 2 and 3 are worth a decision; neither blocks.

`uname -a`: `Linux vm 6.18.44-fc-v4990 #1 SMP PREEMPT_DYNAMIC @0 x86_64 x86_64 x86_64 GNU/Linux`

How: both builds on localhost, headless Chromium, Firefox and WebKit through Playwright 1.66 (Chromium is the preinstalled
one, not 1.66's own), a fake sync server that I could hold, delay or fail. "All three" means those browsers.

## Findings

1. **A board that was empty when opened loses its place when one comes back. Blocks.**
   - Steps, 1200 x 800: New Board, name it; + then Lane, type, Enter, Escape; the same again; do not pan or zoom; back to
     the list; open the board. The lanes go from 484,128 and 718,128 (216 wide) to 355,97 and 610,97 (235 wide).
   - Two lanes: moved 15 of 15 (5 per browser). One lane, both pan modes: 6 of 6. One card by a double-click, left at 75 %
     at 304,308: reopened at 100 % at 480,367, 5 of 5 (in the sixth, Firefox, my double-click made no card).
   - A reload after that keeps the new view, so it moves once per board. A reload straight from the filled board takes the
     same path, but I did not try that on its own.
   - Main: 0 of 15, 0 of 6 and 0 of 6. At 375 x 812 two lanes did not move, 0 of 15: there the camera had moved by itself.
     A card made with + is not affected either (0 of 6), as editing it zooms, and so its place is kept.
   - Cause: `open` in `web/library.ts` keeps a first place only if `opened.seen`, false for an empty board. `keepPlace` then
     never writes one, as the camera has not moved. On main this did no harm: a board with no place opened at the same corner.
   - Fix tried in a scratch copy: `if (!at && (this.opened.seen || !left)) this.left.keepPlace(...)`. One lane, a double-click
     and a card by + then all stayed (18 of 18, all three, both pan modes; two lanes not run again), and `left.test.ts`
     passed in all three. It needs a test: fill a new board, leave, come back.

2. **A tall board on a desktop opens too small to read, and past 25 % with its top cut off. Does not block; the owner's call.**
   - One lane at 1200 x 800, cards 72 pt apart: 10 cards open at 73 %, 15 at 52 %, 20 at 41 %, 30 at 28 %. Main shows up to
     13 of them at 75 %. All three, 1 try each.
   - One lane 4000 pt tall with 40 cards: 25 %, centred. The lane's title and first cards are above the window, the text is a
     few pixels high. All three, both pan modes. Main shows the title and tasks 1 to 13, readable.
   - This follows the Mac's `fit`, and is meant. But at the 25 % floor "all of it" is no longer true, and the phone's rule
     (first card with its lane, 75 %) would serve better there. Eight lanes side by side (44 %) do read as an overview.

3. **On a phone, one stray card up or left of the rest is all one sees. Does not block.**
   - Two lanes at 0,0 with 12 cards, and one card at -3000,-200; 375 x 812 or 412 x 915: opens on the stray card alone, 1 of
     13 in sight. Main happens to show 12 of 13. All three, both pan modes, 1 try each.
   - Three cards 8000 pt or more apart open on one card alone at every size, desktop too (main: none). Nothing says there are more.

4. **The zoom capsule does show when the cards come with the first sync. Does not block.** The PR says it stays hidden.
   - Open a board whose cards are not here yet, touch nothing, let the sync in: the view goes to the cards and the capsule
     shows. 30 of 30 (untouched, hovered, resized, reloaded, list and back; both pan modes, all three). On main nothing moves.
   - Cause: `view.ready` is already true in `arrived`. Setting it false before that `openAt` should do; not tried.

5. **After the update, a board never panned on main opens fitted, once. Expected; worth knowing.** Main kept no place for it.
   Seen by swapping the build under one origin: 3 of 3 moved. Panned on main: 3 of 3 stayed.

6. **A double-click on a board's row counts as a touch. Does not block.** Its second press comes after the board has opened,
   so cards that arrive later stay out of sight: 3 of 3. On main they do too.

7. **On main too, not this PR's: a pan made just before the tab is left can be lost.** 0.2 s after a pan, "Use Here" in a
   second tab lost it in Chromium, and leaving the page and going Back lost it in WebKit; 1 of 1 each on both builds.

## The start

- What is painted, 14 reloads per case and browser: paper, then the board with its cards, or paper, then the list. No list
  before a board in 84 of 84. Main shows empty bars, then mostly an empty list for a frame or more, then the board.
- **The bars for one frame:** between the paper and the cards of a small board, 2 of 14 in Firefox, 1 of 14 in WebKit, 0 of
  14 in Chromium; none with 500 cards. `open` shows the board at once, its cards are drawn in the next frame, and at times
  a frame falls between. One would not notice it. Main has it too (seen in WebKit).
- Storage 0.9 s late: paper, then the board. 6.5 s late: paper for 5 s, then the question to reload, then the board. Storage
  that fails: the list, empty, as on main. Another tab has the boards: paper with the question over it. 1 try per browser each.
- No network, the built site with its service worker: 3 of 3 reloads per browser opened the board on its card.
- **Speed,** ms from navigation to the cards or the list, median of 14:

| | Chromium PR / main | Firefox PR / main | WebKit PR / main |
|---|---|---|---|
| a small board | 229 / 217 | 343 / 333 | 118 / 147 |
| 500 cards | 281 / 309 | 438 / 421 | 243 / 236 |
| the list | 223 / 215 | 330 / 311 | 116 / 136 |

  No difference beyond the spread. The first paint of anything is later, medians of 116 to 485 ms against 17 to 112, as
  nothing is drawn before the boards are read. That is the price of no flash, and a fair one.

## What held

- First sync held at a gate, then let in, 1 try per case, both pan modes, all three: after a wheel, ⌃-wheel, click, press and
  drag, key, or a new card being typed, the view stayed. Untouched, only hovered, resized, reloaded, or after the list and
  back, it went to the cards. (An early run seemed to jump after a wheel; that wheel had come after the cards.)
- A first sync that fails and works seconds later: goes to the cards then. Cards moved away by another after it: no move.
- Another moves a card away while one drags: the view stays, 3 of 3.
- A kept place wins after a pan, list and back, reload, main's data, a phone turned and turned back. With a kept place but no
  cards here yet, it goes to the cards.
- The open board deleted, before the start or by the first sync: the list. An invite link: the list and its question, and the
  new board then opens on its card. A board moved to another space opens on its card.
- One card, two lanes, empty lanes alone, eight lanes and an empty board, at all three sizes and in both pan modes.
- **Tests:** `left.test.ts` passes in all three, `place.test.ts` and `npm run check` pass. `npm test`: 1141 of 1142, the one
  failure for want of `zstd` here, on main too. In Chromium only: against main's `web/`, 12 of 21 of `left.test.ts` fail;
  without the touch listener 4 fail, without the capsule's condition 2, with the page starting on the list 2.
- **Smaller?** Barely. `opened.seen` is, as far as I can read it, just "the board was not empty", and could say so.

## Not checked

- Real phones, a real on-screen keyboard, Safari's trackpad pinch, touch gestures (only mouse, wheel and keys), the relay's
  live edits, a first sync of more than one page or one that adds to cards already here, display scales other than 1.
- CI: `desktop` and `macos` were still queued when I looked, the other jobs green or skipped.
