Verdict: done as asked, in both cores by one rule; a lane's corner stops 24 pt short of the next lane, the size is limited, the lane never moved.
- Rule: from the size it has, widen as far as it may at its length, then lengthen at that width; the side that met a lane first stays the stopped one.
- Diagonal choice: one step that meets a neighbour's corner both ways goes on above it, widening, and stops lengthening. No jump while the pointer is in the blocked area.
- One jump is left, and no rule without memory can avoid it: when the pointer itself comes round the neighbour's corner into free space, the lane follows it there at once.
- Old boards: a lane on another, or nearer than 24 pt, is unchanged by a touch, always gets smaller, grows no further either way; once made clear it stops at the gap.
- Drawn size (the float others are sent) is limited too: what shows while held is what is there after; undo one step, grid, least size, other lanes and cards as before.
- Tests: 23 shared cases and 4800 random resizes with one checksum on both cores; 240 parity seed runs agree; a planted wrong gap turns 6 of 20 new seeds red.
- Open: 3 questions below (lengthening beside a too-near lane; no row in docs/escapes.md; code is on the session's branch, not `lane-stop`).
- Not checked: the real Mac app, a finger, any browser or device; only the cores, on Linux.
- Branch `claude/lane-corner-stop-resize-2w631e`, head e8656b15cee0d0c0b57c38c94a374882fec376f7, 5 commits on 60d1f0c, no pull request.

## Questions for the owner
1. A lane nearer than 24 pt to a lane beside it (old board) cannot be lengthened either, though nothing is below it, until it is narrowed clear. Simplest rule that never adds overlap. The other choice, "lanes it is already near do not count", would let it grow onto them. Keep?
2. Such a lane, made smaller in a drag, does not grow back in the same drag (undo does). Keep, or allow back to the size the drag began with?
3. No row added to `docs/escapes.md`: this is a decided change, not an escape; row #719's "what is left: a lane made larger over another by its corner" is now closed by it. Add a row or amend that one?
4. Branch: the session may push only to its own branch, so the code is there and not on `lane-stop`.

## The rule, exactly
`resizeLane` (`web/rules.ts`, `BreezyKit/Sources/BreezyKit/Edits.swift`), with `laneRoom` beside `clearLane`:
- wanted size snapped to the grid, at least 96;
- a lane is in the way of widening if it overlaps the rows of the resized lane grown by 24 pt and is not wholly left of it; the stop is the grid line 24 pt before it, and never less than the present size; the same for lengthening, at the new width;
- repeated while the size changes, as a lane made shorter may widen past what stopped it;
- others' lanes count where they are drawn (`lanesBeside`), as for a dropped lane;
- it returns the size to draw, off the grid, limited the same way, width first; `web/input.ts` and `CanvasCore.swift` take the float from it.
The lane's place, other lanes and all cards are untouched by the rule. The lane growing for its cards at the drag's end is left as it was, and may still reach over a lane.

## Why some jump must stay
With a neighbour at the lower right, the free sizes form an L. A rule that only stops one side maps a pointer in the blocked area to "left of it" or "above it"; near the two edges the answers differ, so a rule without memory flips somewhere inside. Going by the size the lane has (sliding) never flips inside. It leaves the catch-up when the pointer leaves the blocked area on the other side, where following the pointer is what was asked.
The result depends on the pointer's path, so one large step and many small ones can end differently; both end clear.

## Tests
- `BreezyKit/Tests/Fixtures/lane-resize.json`: 23 cases, played by `web/test/rules.test.ts` and `EditsTests.swift`.
- Random: 400 boards x 12 resizes in each core, same generator: nothing else moves, no lane newly near, never past the pointer, smaller as before, stopped only where 24 pt more would be near a lane, drawn size near nothing new, a second ask changes nothing; one checksum (26969243) in both.
- Gesture level: 3 tests each in `web/test/input.test.ts` and `CanvasCoreTests.swift`: drawn size while held and after, what the other is sent, undo, touch on an overlapping lane, another's lane where drawn. They replace "a lane made larger over another by its corner stays".
- `scenarios/parity.test.ts`: drawn corner drags on lanes that partly overlap, seeds 1-20 on push, with the nightly's seeds.
- Red first: the web tests failed without the change (22 rules, 3 input). The Swift tests were not run red: they do not compile against the old signature.

## Runs (about 11 of the 15 minutes)
- `swift test --package-path BreezyKit`: 556 tests, only `aMoveThatCannotBeWrittenLeavesTheBoardWhereItWas` red (known, root).
- `npm run check`: clean. `npm test`: 1695 pass, 2 red, both of this machine: the adb one (known), and "every escape row is well formed", which needs commit 332ff3a that this shallow clone lacks.
- Parity and conformance: 56 pass; seeds 21-140: 241 pass.
- `scenarios/cases.test.ts`, `scenarios/rules.test.ts`: 225 pass.
- `scripts/fuzz.ts --seeds 1-10 --steps 200`: all ok (in two runs; the first was cut by my bound after seed 8).

## Not run, not checked
- The Mac app: not built; `Breezy/Support/Bench.swift` and the view call the changed functions with unchanged arguments, unverified.
- Browsers (`pages`), Android, iOS, real devices, a finger, the nightly, mutation, relay and server tests.
- Two people resizing at the same moment: accepted as told, not tested.
- `scripts/lanes-on-lanes.ts` was not run to count before and after.
- README's lane row and TESTING.md's L2 row were changed to fit.

Usage by cclogged: start 5h 23 %, 7d 94 %; end 5h 30 %, 7d 95 %.
