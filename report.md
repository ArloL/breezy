**Verdict: merge after changes** — one change (F1), five lines in each core, tried below. The rest is sound: cores agree, boards converge, undo is exact.
- **F1, new, weekly for whoever has such lanes:** a lane nearer than 24 pt to another *on any side* can grow neither way, not even away from it. With the near lane left of or above it, narrowing doesn't help either: every bit it is made smaller is lost until undo. The app still makes such lanes. A person would call it a bug.
- **F2, new, rarely:** a lane near or on another, dragged smaller and back in one drag, doesn't come back to its size (2000 of 2000 nudges of 13 pt; F1's rule leaves 1268 of 2000 for near lanes, all 2000 for lanes on another).
- **F3, new, rarely:** a neighbour the other person holds elsewhere, has moved or has deleted still stops the corner at its old place until one lets go: an invisible wall. A second drag passes.
- **F4, new, hardly ever:** coming round a neighbour's corner the lane jumps, up to 738 pt in one step (40 of 2000 drags between clear lanes). Follows from the rule; no change asked.
- **F5, on main too, hardly ever:** at the drop a lane can still grow over the one below, for its cards (13 of 2124 drags; main 11).
- **F6, docs:** README's "as far as a grid short of the next lane that way" is untrue for F1's lanes until F1 is fixed. TESTING.md is right.
- **Open, for the owner:** may a lane go back, within one drag, to the size it began with, even where that lies on another (F2)? The branch's fixture says no.

## 1. Lanes with less than 24 pt between them

It is so in both cores, and worse than the author says. Lane 288 × 720, its corner dragged 240 pt one way through the web app's mouse. Gaps of 0, 12 and 23 pt gave the same result:

| Near lane is | Widen: branch | Widen: F1's rule | Lengthen: branch | Lengthen: F1's rule | 96 × 120 smaller and back: branch | Same: F1's rule |
|---|---|---|---|---|---|---|
| right | 288 | 288 | **720** | 960 | 264 × 720 | 264 × 720 |
| left | **288** | 528 | **720** | 960 | **192 × 600** | 288 × 720 |
| above | **288** | 528 | **720** | 960 | **192 × 600** | 288 × 720 |
| below | **288** | 528 | 720 | 720 | 288 × 696 | 288 × 696 |

At exactly 24 pt all is well: only the side facing the neighbour is stopped, and smaller and back is exact.

The limit is "under 24 pt", so on the grid it means a gap of 0. These are not only old boards. The app still makes them:
- A lane let go flush beside another stays there, as `clearLane` moves it only when it overlaps. Of 121 pointer places within 60 pt of the proper gap, 24 leave a gap of 0. After that neither lane could be lengthened, nor the right one widened.
- A lane that grows for its cards reaches the lane below it. With a sixth card a lane went from a gap of 24 to 0, and then neither lane could be widened.

"Weekly" is my estimate from these two ways, not counted on the real board.

**Cause.** `laneRoom` widens the lane by a grid on every side when it asks what is in the way. A lane already inside that margin then counts as in the way in both directions, also when it is beside or behind.

**Smallest rule:** a lane already nearer than a grid, but not on this one, is in the way only straight ahead. All others keep the 24 pt.

`web/rules.ts`, in `laneRoom`:

```ts
for (const t of taken) {
  // one nearer than a grid already, though not on it, is in the way only straight ahead
  const g = intersects(t, { x: l.x - GRID, y: l.y - GRID, w: l.w + 2 * GRID, h: l.h + 2 * GRID }) && !intersects(t, l) ? 0 : GRID;
  if (t[across] < l[across] + other + g && t[across] + t[span] > l[across] - g && t[at] + t[size] > l[at] - g)
    most = Math.min(most, Math.floor((t[at] - GRID - l[at]) / GRID) * GRID);
}
```

`Edits.swift`, in `laneRoom` (its `g` is the grid already):

```swift
// one nearer than a grid already, though not on it, is in the way only straight ahead
let m = t.intersects(Rect(x: l.x - g, y: l.y - g, w: l.w + 2 * g, h: l.h + 2 * g)) && !t.intersects(l) ? 0 : g
if across < lAcross + other + m && across + span > lAcross - m && at + size > lAt - m {
```

Tried on both cores:
- All 23 cases of `lane-resize.json` pass unchanged, and so do the three gesture tests in each core.
- Of the random-drag test only the final sum changes: 26969243 becomes **27463011**, the same on both cores. All its other assertions hold.
- 120,000 generated steps, a third of the boards off the grid, some with others' lanes: overlap was never added, held or on the grid, and the cores never differed.

To go with it:
- Cases in `lane-resize.json` for a near lane on each of the four sides, lengthened and widened. The branch has only one, on the right, widened toward it.
- The comment's "nearer than a grid to it, it grows no further that way" to say "toward it".

## 2. How the drag feels

2000 random drags for each kind of board, in 6 pt steps, out and back by the same line, on the rule itself:

| Board | Back to its size | Not back | Drags with a jump over 24 pt | Largest jump | One big step ends otherwise than many small |
|---|---|---|---|---|---|
| all lanes 24 pt clear | 2000 | 0 | 40 | 738 pt | 59 |
| near another, branch | 1133 | 867 | 202 | 734 pt | 0 |
| near another, F1's rule | 1598 | 402 | 62 | 581 pt | 22 |
| on another, branch | 1137 | 863 | 114 | 903 pt | 0 |
| on another, F1's rule | 1137 | 863 | 127 | 789 pt | 0 |

- Between clear lanes it feels right: it stops, slides along, and always comes back exactly.
- The jump (F4) is where the pointer comes round a neighbour's corner and the lane catches up. Any rule that never moves the lane has it.
- Fast and slow drags can end differently at a corner (59 of 2000). The branch says so on purpose: the side that met a lane first stays stopped.
- F2's cause is that the limit is the size *now*, not the size at the press. The remedy, not tried: a size no larger than the drag began with is always allowed. It would contradict the fixture "made clear of the lane it lay on, stops a grid short of it from then on", hence the question above.

## 3. Cards

2124 drags through the web app, with up to 8 cards of 1 to 5 lines, in the lane and loose, and a lane beyond:

| | Branch | Main |
|---|---|---|
| The lane grew at the drop, for its cards | 185 | 193 |
| It then lay on the next lane, though not while held | 13 | 11 |
| Its width changed at the drop | 0 | 0 |
| The other lane moved | 0 | 0 |
| One undo did not restore the whole board exactly | 0 | 0 |

- So what one sees while dragging is what stays, but where cards need more height (F5). It is the stacking at the drop, unchanged by this branch.
- A loose card between two lanes: main widened over the card and the next lane, the branch stops short of the lane. The card did not move.
- Narrowed from two columns to one: the cards of the second column stay where they were, loose, as on main.
- A card held or typed in by the other person, in the lane being resized: 20 runs set out to do it, no jump at the drop, boards the same. Fewer really did, as some lanes had no card and the simulated Mac can't type; I did not count them, so this is thin. Such a card in the *neighbour's* lane I did not run.

## 4. Two people

120 simulated runs (web and Mac core, Mac and web, web and web) on the hub's virtual network, one resizing in 16 steps while the other acts. In 40 of them both let go at about the same time.

- Boards the same at the end: 120 of 120. Lanes drawn the same: 120 of 120.
- The dragged lane never changed size at its drop.
- Overlap at the end only where the other *made* a lane (14 runs). That is the simulator, which puts a lane at a given point; the app picks a clear spot. In the 40 runs of moving toward the lane: none.
- When the neighbour moves at one's own drop, it is the other person's change coming in, which waits for the gesture's end, as on main.
- F3, seen in the web app: B held the neighbour 600 pt further right and A saw it there, but A's lane stopped at 408 against the old place. It still did after B let go. By the code a deleted neighbour does the same.
- F3's cause: `resizeLane` counts the board's own lanes *and* `also`, the lanes as drawn. `clearLane` on main does the same on purpose. It can stay; the remedy would be to count only the lanes as drawn.
- On the Mac core the simulator's scene does not show the other's live drags, so what the Mac *shows* meanwhile is not checked, only where it ends.

## 5. The two cores, and the tests

- Read line by line: the same rule, the same order of steps, the same loop.
- 120,000 generated steps on the branch: 0 differences in size or drawn size. The boards were on and off the grid, with negative places, quarter-point sizes and others' lanes.
- 17 changes to the web's rule and its call, one at a time, each turned a test red. Three are held only by the random-drag test (the margin behind on each axis, the nearest of several lanes), one only by a fixture case (the drawn length by the drawn width).
- I did not run such changes on Swift. It plays the same fixture, the same draws with the same sum, and the same three gesture tests.

## 6. How far it reaches

- Callers of `resizeLane`: the corner drag in each core, the fuzzer's web device, `SimDevice.swift`, tests. The last two pass no `also`, both alike.
- Not touched: undo, paste, new lanes, moving a lane. The Mac's self-tests and UI tests drag no lane's corner; the bench's `resize` is the window's.
- Fuzz seeds 1–6 converge. Seed 3 takes 84 s, on main 86 s, so that is not the branch.
- The nightly parity run draws 500 more seeds, about 150 s more at the speed here.

## 7. README and TESTING.md

README is true for lanes at least 24 pt apart, and for the rest once F1 is in. TESTING.md is true.

## What ran

- Green: all of `web/test` (1458), `npm run check`, `parity` and `conformance` (56), the hub cases naming lanes or undo (34), `scenarios/rules.test.ts` (101), fuzz seeds 1–6.
- BreezyKit with Swift 6.3.1 on Linux: 557 tests, one of them mine, red only in the known `aMoveThatCannotBeWrittenLeavesTheBoardWhereItWas`.

## Not checked

- Real browsers, phones and touch; the Mac app itself, its self-tests, UI tests and bench.
- The other hub cases, `scripts/test`, relay and server tests, fuzz seeds 7–10.
- With F1's rule: only the tests named in section 1 and `input.test.ts`, not the whole suites, nor two people.
- The real board, so how many flush lanes it has.

cclogged, start: 5h 31%, 7d 96%; end: 5h 35% 7d 96% 
