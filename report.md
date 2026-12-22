**Verdict: the rule itself is right in both cores and needs no code change. Not mergeable as it stands: two chores first (1, 2). Then merge.**

Must change first:
1. `docs/escapes.md:273` still says `#PR-NUMBER`. Certain. No test catches it: `docs.test.ts` passes with it. New here.
2. The branch is stacked on 7 commits that are not on main (`6ce32e3`…`be12e40`). Certain. Cherry-picked alone onto main it applies without conflict, but `npm run check` fails: `web/test/rules.test.ts(344,28): Cannot find name 'readFileSync'`. With that one import added, check and the rules tests pass (48/48). So land `card-inside-lane` first and rebase, or add the import. New here.

Not blocking, for the owner to know:
3. With two people, several cards can now land exactly on other cards, one hidden under the other. be12e408 did not do this for several cards (0 of 12), but does it for a single card with clear space around it (7 of 7). Certain, 17 of 17 here:
   - a) cut on A, pasted on B, then A undoes its cut: every card is there twice, exactly stacked (6 of 6; old 0 of 4)
   - b) B, offline, moves a card onto the place, A pastes, B comes back (5 of 5; old 0 of 4)
   - c) B is still holding a card over the place as A pastes, then drops it (6 of 6; old 0 of 4)
4. ⌘C, ⌫, ⌘V now also goes back home (3 of 3; old: a block nearby, 1 of 1). The clip does not say whether it was cut, only that the originals are gone. Certain. "Copies stay as they were" read strictly forbids it; lane cards already work this way. **Question to the owner: is that fine?** I would keep it. README and spec say only "cut".
5. Unchanged, by the rule's wording: a card that hung over a lane's edge, or lay on a card that was not cut, does not go home (3 of 3 and 2 of 2; old 1 of 1 each), as its place is not free. One such card in a selection sends all its loose cards away as a block. be12e408 does it too.

Your four questions: (1) yes, in Chromium, Firefox and WebKit, all six situations. (2) findings 3 and 4, nothing else found. (3) the cores agree on the new rule; no disagreement traced to it in 160,000 random boards. (4) yes: 5 of the 10 new cases fail without the change, on both cores; check and all suites pass.

Not checked: the Mac app, phones, real system clipboards, a paste between Mac and web.

## 1. Does it do what is wanted

Ran: a script on the repository's own `RealWorld` (`scenarios/browser.ts`), so the built site, `sync.php` and the relay on localhost, two pages on one board, real clicks and Ctrl/⌘ keys. Chromium was the preinstalled build, not the one Playwright 1.66 pins; Firefox and WebKit were Playwright's own. Each row ran on f0dc45e5; be12e408 ran in Chromium only.

| Case | Chromium | Firefox | WebKit | be12e408 |
|---|---|---|---|---|
| one card of a row of three | home | home | home, 2 of 2 | home |
| two, one between | home | home | home, 2 of 2 | 72 pt up |
| undo paste, undo cut, redo both | right at each step | same | same, 2 of 2 | right, but not home |
| pasted after scrolling away | home, and shown | same | same | not home |
| cut, undo, paste | copies beside, no overlap | same | same | same |
| ⌘C, ⌘V | copies beside | same | same | same |
| another board | middle of the view | same | same | not run (script error) |
| place taken by a new card of the other person | block beside, no overlap | same | same | same |
| place taken by a card the other person moved | block beside, no overlap | same | same | same |
| lane cards with a loose one, then two undos | home, then as before | same | same | same |
| two cards lying on each other, both cut | home | home | home | home |

The other page showed the same board each time it was compared.

WebKit needed help from my script: after its select-all/delete/zoom clean-up between cases, clicks selected nothing. I gave each case a fresh board and repeated a click that selected nothing. I took this for the driver, not the change, but did not run be12e408 in WebKit to prove it.

## 2. What it makes worse

- Finding 3: `paste` asks only this device's board whether the place is free. Undo and a late sync put cards back without asking. The old block paste usually landed elsewhere because its box had to be a grid clear of everything, so the clash was avoided by luck. Counts are over all engines: Chromium 4 each, Firefox 1 each, WebKit 1 for (a) and (c). The one-card baselines on be12e408: (a) 3 of 3, (b) 2 of 2, (c) 2 of 2.
- Both people pasting the same cut at once gives exact doubles in both versions (1 of 1 each).
- The other person types offline in a card that is cut and pasted: their text survives in a copy 24 pt down and right. Before, it was clear of the pasted card; now it partly covers it, both visible (1 of 1 each).
- Finding 4: from the clip alone a cut and a copy whose originals were deleted cannot be told apart.
- Cards cut from a lane that is then deleted count as loose and go back exactly where they stood, by the code and in the random boards; not tried in a page.

## 3. Do the two cores agree

Ran: my own generator (2 to 11 cards, 0 to 2 lanes, touching and overlapping cards, heights with fractions, some off the grid; cut, copy or partly deleted; cards and lanes made, moved or removed meanwhile; 8% another board; 20% pasted twice). The same boards went through `web/rules.ts` and BreezyKit (Swift 6.3.2, Linux), on both commits.

| Seed, boards | Cores part, be12e408 | Cores part, f0dc45e5 | Only on f0dc45e5 |
|---|---|---|---|
| 11, 60,000 | 10 | 11 | 1 |
| 12, 60,000 | 10 | 10 | 0 |
| 7, 40,000 | 37 | 41 | 5 (and 1 gone) |

- The one of seed 11 is the known fault in the block paste: on the second paste two spots are exactly equally far (d² = 288,000 both) and the cores pick differently. One of seed 7's is the same (d² = 127,296).
- Seed 7's other four have coordinates like 1/3 or 7.3, which my Swift side read from JSON with a different last digit, so cards that just touch overlapped there. I take this for my harness (likely, not proven). With exactly representable coordinates (seeds 11 and 12) it did not recur. The app snaps cards to the grid.
- Against my own reading of the rule: on 19,428 boards where every cut card's place was free, all went home on the web core, 0 misses. I looked at 6 of the 16 changed boards my checker could not classify; all were right (lane cards in the clip).

## 4. Tests

| Ran | f0dc45e5 | be12e408 |
|---|---|---|
| new web cases | pass | 5 of 10 fail |
| new Swift cases | pass | the same count, 5, fail |
| `npm run check` | pass | not run |
| `npm test` | 1199 pass | not run in full |
| `swift test` | 480 pass | 1 other test fails as root, as on f0dc45e5 |
| `scripts/fuzz/test` | 12 pass | 10 pass, 2 skipped |
| `scenarios/*.test.ts` | 308 pass | not comparable: no `breezy-sim` built there |

Three first-run failures were this container's, not the change's: no `zstd`, a shallow clone (escape rows name old commits), and a Swift test of an unwritable folder that cannot fail as root. With `zstd`, full history and a normal user they pass. Swift 6.2 cannot build the pinned swift-crypto (`@nonexhaustive`); 6.3.2 can.

## Not checked

- The Mac app (`Breezy/`), iOS, Android and the phone's Paste button.
- The system clipboard; each headless browser has its own. Cut on one device and pasted on another was done by putting the first page's clipboard HTML on the second's.
- Web and Mac measuring the same card at different heights.
- The branch rebased onto main beyond check, web tests and `docs.test.ts`; Swift was not built there.
