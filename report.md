Verdict: done in both cores by one rule, tests green; not run on a Mac, in a browser or on a phone. No pull request opened.
- Shown on main (6e0ec3a3), two web devices on the hub: lane 288 → 336, old cards 24 pt in, made and dropped ones 48 (36 at 312, 0 at 240); same on the other device; 3 undos bring all back.
- Cause: `resizeLane` moved only the lane; a card is centred in its column only when made or let go (`column`), by the lane's width then. Same code in the Swift core.
- Not new: 5c25abc2 does the same for a dropped card; a made one stood at the pointer there, in no column at all.
- Rule chosen: the cards a lane has when its corner's drag begins go along, each centred in the column under where it stood; one undo step; back at the starting width they stand where they stood.
- Ragged boards: a lane is straight after its next drag across; lengthened alone it stays as it is. A card can jump up to half the lane's surplus width then.
- Loose cards grown over, half outside: another cause (gravity takes them in at their place, never columned); left. Such a card joins the column at that lane's next drag across.
- Open: a card another holds or writes in stays, so it is out of column afterwards (question 1); 3 older tests per core changed (they held "the card stays"); escapes row names commit 4e1e5d00, to become the PR's number; main is 1 commits ahead of the branch's base.
- Branch `claude/ragged-column-acbluw` (the session may push nowhere else; it is the asked `ragged-column`), head e0741949.

## What was seen
- Probe on main, hub, web → web: `lane 336x960: old 24, old 24, made 48, dropped 48`, the other device the same; at 312: 36; at 240: 0. A reload could not be played there ("web devices cannot launch again"); the places are in the store, which a reload reads (test below).
- Rule level, main and 5c25abc2 (2026-12-22): after 288 → 336 a dropped card lands at 48 beside the old one at 24 on both; a made card at 48 on main, at 168 (the pointer) on 5c25abc2.
- README says a dragged-in card "lands centred in its column"; no document or test said what a resize does with the cards, but three tests per core held a widened lane's card at its old place as a by-product of #738's "nothing else moves".

## The rule, and why
- `resizeLane(…, carried)` in `web/rules.ts` and `Edits.swift`: each carried card gets `column(lane, where it stood)`, or its old x at the starting width. Path-independent within one drag, so widening and coming back moves nothing.
- The drag (`web/input.ts`, `CanvasCore.swift`) carries the lane's cards as on the board the gesture began on, others' changes since included, and holds them with the lane: the other person sees them go during the drag and cannot take one meanwhile.
- Chosen over "later cards join the column that is there" because that keeps the column off-centre for good and README says centred; and the cards move only while their lane's corner is in hand, undone with it.
- Columns: by position, so two columns narrowed to one merge and are stacked by their tops as the drag ends; one column widened to two stays in the first. Narrowing no longer leaves cards outside the lane.
- Cards go by half grid steps during the drag (the lane floats under the pointer, the cards do not): cosmetic, left.
- Also: `floated` (web) no longer gives a held card a `size`; `tallOf`/`tall` treat cards moved under a lane's resize as going with it, as under a lane's move.

## Questions
1. A card the other person holds or writes in while its lane is dragged across stays where it is (as asked), so it is 12 or 24 pt out of column until that lane's next drag across. The alternative is refusing the drag, as a lane's move does. Which?
2. Should a loose card a lane grows over be columned too? It would move a card nobody touched; left as it is.

## Tests
- Red first (f57a0ba9): 10 new cases of `lane-resize.json` and 6 of `web/test/lane-column.test.ts` failed on main's rule; the Swift ones did not compile before the rule (no `Carried`), so Swift's red is the older test holding a card at 24 in a 312 lane.
- Shared: `BreezyKit/Tests/Fixtures/lane-resize.json` (12 cases with cards: even and odd, wider and narrower, ragged, two columns, loose cards), played by `rules.test.ts` and `EditsTests.swift`.
- Random, rule level: 300 lanes × 6 drags, same generator in both cores, same sum (54831942); red on the old rule. Checks: only the lane's cards move, only across; a card let go on any lands in its column.
- App level: `web/test/lane-column.test.ts` (10) and 3 in `CanvasCoreTests.swift`: during the drag, after, undo as one step, redo, a made and a dropped card, a taken card, cancel, merged columns' order, what a reload reads.
- Two devices: 4 new cases in `scenarios/cases.ts` on swift/web pairs, 16 green; "while held" is checked on web watchers only, as the Swift core's `scene` is its model without others' live edits.
- Core parity: new `drawColumns`, seeds 1–20 × 12 steps, green. Fuzz, 1 web + 1 Swift device, seeds 1–8 × 200 steps: 8 of 8 converged; its `resize` step carries the cards now.
- Whole suites once: `npm test` 1727 of 1729 (the adb one known; the escapes format one red only on a shallow clone, green after fetching history, and it was red on main for "this PR", now #743); `swift test` 560, only `aMoveThatCannotBeWrittenLeavesTheBoardWhereItWas` red (known, as root); `npm run check` clean.
- Changed expectations (web `input.test.ts`, Swift `CanvasCoreTests.swift`): "let go … widened over a loose card" (a: 24 → 30), "widened … stops a grid short" (24 → 36), "lies on another … made smaller" (24 → 72).

## Not checked
- The Mac app (not built: no Xcode), any real browser, a phone, `scenarios/platform`, `browsers.e2e`, the nightly; all hub cases other than the corner's; `scenarios/rules.test.ts`; fuzz profiles other than the default.
- The hub case red without the change (the same assertion was red at unit level and in the probe).
- A partner's change arriving in the middle of the corner's drag: carried cards are read from the gesture's start board each step, but no test plays it.
- Swift ran in `swift:6.3.1` in Docker; `breezy-sim` on the host with that image's runtime libraries. About 5 of the 15 minutes of testing used, 92 model calls.

5h 5 % and 7d 1 % at the start, 5h 18 % and 7d 3 % at the end (cclogged).
