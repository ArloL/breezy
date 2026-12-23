**Verdict: merge.** Nothing found is worse for good than on main. Three questions stay open: 5, 6 and 8.
Measured: 550 runs on 991a35a and the same 550 seeds on main (1397e41); 250 web/web, 150 web/Swift, 150 web/web/web.

1. One order at the end: 0 of 550 apart at the end, stores equal, nothing pending or held; main 0 of 550. Sure for what was run.
2. Rests with nobody dragging where screens show different orders: 19 of 3,440, main 39. All had ended by the end of the run. Two people can meet it, less often than on main.
3. In web/Swift alone it is 10 such rests of 918, main 8 (2 more cut off, seeds 1-15). Too few to tell from chance; I did not look into them.
4. Cards on each other: 9 of 3,440 rests and 9 of 550 ends, main 9 and 9, in the same seeds at the same moments. The first review's 3 against 0 did not come back. Not caused by the correction; rare in a normal week (5 of the 9 ends with a new card, 4 with lanes changed).
5. OPEN: `held()`'s `pull()` while I write: my card's place on screen differed right after the call in 17 of 668 calls (24 to 96 pt where I looked). Main has no such call; its merges do the same in 6 of 912. I measured before `app.stay()`, which follows and may put it right; whether a person sees it is not settled. All 17 were with someone cut off, closed, undoing or moving lanes.
6. OPEN: a hold that ends before its last change has arrived: not measured. The mode is written (slow server, push without records) but was never run. By reading only: the card itself stays under the live overlay until the push is pulled, but its neighbours may be stacked from the old store for that moment.
7. `held()`'s `pull()` never took typed text, ended an edit or changed the undo steps: 0 of 668 calls while writing, 402 while dragging, 3,200 at rest; a dragged card never moved, 0 of 402. Web only: the Swift core was not watched inside.
8. OPEN: whether the test fails without the correction: I did not run it. I am not sure of any needless line, so I name none.
9. Finished texts: none lost, main none. Twice on the board: 15 texts, main the same 15; only in runs with someone cut off or closed. Probably the copies kept when two wrote one card; not traced.

## The runs
`scripts/open-edits.ts` from `trial-open-edits`, extended with a mode of all devices acting at once: writing, dragging, growing, making and deleting cards, letting go in either order 0 to 300 ms apart. 10 steps a run.

| | runs per tree | other orders, fix | main |
|---|---|---|---|
| web/web | 250 | 4 | 12 |
| web/Swift | 150 | 10 | 8 |
| web/web/web | 150 | 5 | 19 |

Each row has five equal parts: undo and redo; that with lanes moved, resized and deleted; the holder cut off 3 to 25 s (the relay ends a hold after 10 s); the holder closed in mid-edit; cut off with undo. In all, 196 cut off and 97 closed per tree, the same on both.

Lost and doubled texts were checked only in runs without an undo or redo: 1,247 texts per tree.

"Closed" is a new app from what was saved on the web, and a suspended app in Swift, not a killed one.

Rests while someone was away (2,060 per tree) are not in the counts above; nor are those under a drag (other orders 216, main 222; lying 228, main 227).

## Earlier runs, not counted
370 more per tree, partly the same seeds. 3 of 25 web/Swift runs with closing and undo ended with a hold left or boards apart, on both trees alike. My script was wrong: it forgot the gesture of a suspended device. I mended that before the 550, but did not run closing together with undo again.

## Not checked
- 5, 6 and 8 above.
- A lane being renamed or resized while a hold ends: no run had one open then.
- Closing together with undo, with the mended script.
- A Swift app killed in mid-edit.
- The causes of the 19 rests in 2 and of the 15 texts in 9.

The orchestrator asked at 17:30 UTC to finish with what was there, so I started nothing more. Nothing waited for approval. The extended script is in this session's checkout only, as only the report was to be pushed.

cclogged: start 5h 1%, 7d 68%; end 5h 23%, 7d 71%
