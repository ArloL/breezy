# #704, second mend: branch `let-go-2`, head 0b3bb5ea (6 commits on `origin/let-go` 06a86b00)
Result: items 1 and 2 mended with tests on both cores, pushed; item 3 left, as `scenarios/rules.ts` is not in the branch. No PR, no comment, no workflow.
1. **Item 1, Mac, card to card: mended in BreezyKit's `Collab`.** Test red before (other sees 2 cards held, server lacks the text: 2 expectations failed), green after; the web held it already (test added, green before and after).
2. **Item 2, card dropped into a lane dragged at once: the review's rule taken as it is, on both cores.** Test on each core red before (server had the card at 1464, its lane at 960), green after; a second test on each fails without `dropped`.
3. **Item 3 not done:** #707 is not in `origin/main` (the PR is open, not merged), so no rebase; `scenarios/rules.ts` is on main only. The branch holds #707's 4 commits beneath my 6.
4. Finding: my first mend of item 1 (df3a88a1, tell the end inside `model.begin`) would have run the Mac app's `liveChanged` after the press had read the cards' places; a merge landing there could start a drag from a stale place. Replaced in 0b3bb5ea; both commits are in the history, squash if wanted. Normal week: no, it never shipped.
5. Finding: with item 2 a card dropped into a lane that is dragged at once reaches the others' stores only at the drag's end; until then they see it held and carried live. Normal week: rarely, it needs drop and lane press within one sync.
6. Finding: `scripts/open-edits.ts` gives the same counts run for run on 06a86b00 and on my head, so it shows no harm but does not reach either mend; only the unit tests show them.
7. Finding: a gesture that held nothing and ends in the turn the next one begins is still pushed only at that next one's end. By reading only; every gesture of the apps holds while the relay is there. Normal week: no.
8. Finding: the same head is also on `claude/let-go-2-or18r4`, the branch the session was set up to push to; delete that one when done. Normal week: no.
9. Escapes: the row of #704 is extended (tests and the two cases), platforms "web, mac" now true; no row added, so it is still the table's last, as it was.
10. Checks on the head: `npm run check` clean; `npm test` 1611 of 1612 (red: the `zstd` one); fuzz tests 12 of 12; scenario tests 312 of 312; `swift test` 538 of 539 (red: `aMoveThatCannotBeWrittenLeavesTheBoardWhereItWas`, as root); `RULES_SEEDS` not run, the file is absent.
11. Two devices, 300 runs each, modes write, drag, both (and giveup before the last Swift change): web/web and web/Swift, 0 ended apart, 0 with another problem at the end.
12. App code: Swift +32 −5 (`Collab.swift` +29 −5, `BoardModel.swift` +3), web +3 −2 (`collab.ts`); `Breezy/` untouched. Tests: Swift +145, web +86.
13. Not checked: the Mac app (not buildable here), real server and relay, phones, the review's 16-of-16 measure for item 2 end to end, `scenarios/rules.ts` at 0 ms.
14. Question: should item 3 follow in its own change off main once #707 is merged? I left it, as told.

## Item 1: the Mac, straight from one card to the next
Cause: as the issue says. `mouseDown` ends the edit and begins the next gesture in one turn; `BoardBinding` tells the end by `schedule(0)`, when the model is in the next gesture. `Session.edited()` then saw "in a gesture" before and after and never finished the first: its card stayed in `held`, joined with the next gesture's, and its text waited behind `holdBack`.

Mend: `BoardModel` counts the gestures begun (`begun`). `Session` keeps the count at its last edit in a gesture; `hold()` and `edited()` call `next()`, which, when the model is in another gesture than at the last edit, finishes the one before at once: its holds go to `dropped`, `GestureHolds.finish` pushes and then lets go of all but what the open gesture holds. The end told a turn later then finds the count equal and only sends live. `BoardBinding` is unchanged, so the app's own `afterGesture` handling runs when it did.

Not cut in two: a hold widened, a card turned over (`switchSide`), and the late end told inside the next gesture leave the count as it is (`begin` counts only when no gesture is open). Undo: nothing in the undo path is touched; both new tests undo twice and find no third step.

Tests (`CollabTests.swift`):
- `anEditEndedInTheTurnTheNextGestureBeginsIsPushedAndItsCardLetGoWhileThatOneIsOpen`: before, the other had both cards as taken and the server's text was "t"; after, only the dragged card is taken and the server has "typed".
- `aGestureBegunInTheTurnTheOneBeforeEndedStaysOneThoughItsHoldWidensAndThatEndIsToldWithinIt`: both cards held to the end, no push in between, two undo steps.
- Web, "an edit ended in the turn the next gesture begins…" (`web/test/collab.test.ts`): passes without any change, as the web's model tells the end at once (`Model.end` calls `onChange`).

## Item 2: a card dropped into a lane that is dragged at once
Cause: `withheld` let every dropped id through, also one the open gesture had taken up again together with more. The lane's drag writes the card's carried place to the store; the card was pushed, its lane held back.

Judgment of the review's rule: it only ever withholds more than before, never less, so nothing can be pushed that was not; a gesture's items now go all or none. A card taken up again alone (opened at once) is still pushed. The cost is finding 5.

Web: `group.engine.withheld = (id) => guarded() && [...this.sessions].some((s) => s.held?.has(id) && [...s.held].some((x) => !this.dropped.has(x)));`
Swift: `sessions.contains { $0.held.map { $0.contains(id) && !$0.isSubset(of: self.dropped) } ?? false }` under `guarded`.

Tests, the same on each core, with a sync held at its push while the drop ends:
- "a card dropped into a lane that is dragged at once is pushed with its lane, at the drag's end": before, server card x 1464 and lane x 960; after, 0 and 960 during the drag, 1464 and 1440 at its end.
- "a card dropped and opened at once is pushed where it was dropped while its edit is open": green with the old and the new rule, red (x 0 instead of 24) with `dropped` taken out of `withheld`, tried on both cores.

## Item 3
`git merge-base --is-ancestor origin/let-go origin/main` fails; the PR's state is open. `scenarios/rules.ts` and `rules.test.ts` are on `origin/main`, not on `let-go`. Left as told.

## Two devices, `scripts/open-edits.ts` (commit 6a2ea045 picked onto the head in a side worktree, not pushed)
Seeds 1–300, per pair and mode: ended apart / rests in other orders / with another problem at the end.

| | write | drag | both | giveup |
|---|---|---|---|---|
| web/web | 0 / 201 of 2400 / 0 | 0 / 122 of 2100 / 0 | 0 / 0 of 2400 / 0 | 0 / 171 of 2400 / 0 |
| web/Swift | 0 / 287 of 2400 / 0 | 0 / 539 of 2100 / 0 | 0 / 0 of 2400 / 0 | 0 / 271 of 2400 / 0 |

The same numbers on 06a86b00. web/Swift giveup was run on the commit before the last (9d1374fe plus the row), not again on the head. The rests in other orders are the trial's own measure of open edits, equal before and after.

## What to try in the Mac app
Two people on one board, the Mac and any second device B; watch B.
1. On the Mac double-click card A and type a word. Without Return or Esc, press on card B and keep the button down, dragging slowly for 5 s. On the other screen, within about a second: A shows the word and is no longer marked as held; only B is. Before: A stayed marked, with its old text, until B was dropped.
2. Drop B. Both free. ⌘Z once takes the move back, once more the word; a third does nothing new.
3. As 1, but from the edit press on B and let go at once, without moving. A free with its word; B free; ⌘Z takes back the word alone.
4. Double-click A, type, then choose New Lane while the edit is open and leave the lane's name field open. A free and its word there while the name is being typed.
5. Double-click A, type, Tab to turn it over, type on the back, click the empty board. On the other screen A stays held throughout, never free in between; one ⌘Z takes back both sides.
6. Drag a card into a lane, drop it and at once (within half a second, best on a slow connection) press the lane's header and drag the lane about. The other screen shows the card moving with the lane, never left outside it; after the drop both are free and in place.
7. Drag a card a little, drop it and double-click it at once; leave the edit open. The other screen has the card where it was dropped, held.
8. During 1, have the second person finish a move of a third card just as the Mac presses on B: B must start its drag from where it is drawn, with no jump.
9. Close the board's window in the middle of an edit: the card is free on the other screen within two seconds.

## Not checked
- The Mac app was neither built nor run; `Breezy/` was only read.
- Nothing against the real `sync.php` or relay, no browser pages by hand, no phone.
- The review's measure for item 2 (16 of 16 before, 0 after) was not repeated end to end; I found no script for it. The unit tests stand for it.
- `RULES_SEEDS=1:300`: the file is not in the branch.
- Finding 7 is from reading, not from a test.
- `BreezyKit/Package.resolved` appeared untracked and is not committed. Swift 6.3.1 for Linux, unpacked under `.toolchain/` in the checkout, ignored locally.

5h and 7d by `cclogged`: start 30 % and 73 %, end 3 % (the 5h window reset at 18:50 UTC) and 75 %.
