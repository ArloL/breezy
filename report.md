# Second look at `live-lane` 3c3fa19d (#635): one thing must change first, then merge

**Verdict: not yet. `follow` pulls one back to one's card after one has scrolled away from it (finding 1). One line cures it. The `raw` commit is good as it is.**

"Old" = be12e408, "full review" = 6ab5577b. "Week" = would one of two people meet it in a normal week.

1. **MUST CHANGE. Scrolled to the board's top or bottom while one's card is open, any merge that moves that card throws the view back to it**, 910 to 1980 px. Certain: 10 of 10, Chromium, Firefox, WebKit, both sizes. Full review and old: 0 of 4. Week: yes.
2. **Same cause: scrolled away but not at an edge, each merge shifts what one is reading in other lanes** by as much as one's card moved (54 or 72 px a merge). Certain: 3 of 3. Full review: no; old: not run. Week: yes. The same line cures it.
3. `raw` does what it says: card dragged, then written in, the other moves, moves back, deletes above, 15 s cut off: right on 3c3fa19d, wrong on full review and old (once each in real pages). Hub: wrong order in 6 % of the rounds with a clear meaning, 9 % on full review, 16 % on old (web/web).
4. Boards never ended apart, no text was lost: 0 of about 1,200 random rounds, web/web, web/Swift, Swift/web, Swift/Swift; the same in every real-page run.
5. Question 2's case is gone: 3 of 3 browsers right, old wrong. Of 125 single moves, 10 still end wrong (old: 25), the same 10 in all four pairings.
6. Left over, 9 of those 10: dropping a card just across the open one does nothing, it springs back on the mover's own screen. Certain. Full review and old: too. Week: yes, but one sees it and does it again after Done.
7. Left over, **new since old, from the reviewed part**: A writes in the lane's second-to-last card, B moves the last card two places up; A's card ends one place too high. Certain (hub and pages). Full review: yes; old: no. Week: perhaps once. Not a reason to wait.
8. Left over: A writes in a card just made, B moves the lane's first card down and back (or undoes it); A's card ends at the lane's top. 3c3fa19d 4 of 5 (the one with a cut was right). Full review: yes; old: wrong too, by one place. Week: unlikely.
9. While a card is held, the mover's screen may show it on the wrong side of a neighbour until Done. Certain. Full review and old: too. Week: yes, harmless.
10. Phone: a merge that arrives in the half second before a card opens can leave it half under the key bar (24 px of 48), also after a key. 3c3fa19d 6 of 10, full review 2 of 3, old 2 of 2. Week: unlikely.
11. The camera otherwise: one's own card did not move by a pixel (0 px a frame) in any merge, all three browsers, both sizes, notes and Done included. Full review: up to 90 px each time.
12. `follow` is nearly minimal: every spring line is needed, shown in real pages. But the tests stay green without the loop over `view.els`; that wants a test. The coast check I could not show in a page, only its unit test needs it.
13. Trial merge with 9d5b97c1: questions 1 and 2 hold, same figures. **A second conflict, not in your list: `web/binding.ts`, the fields**; keep `under`, `shown` and one `raw`.
14. Suites: green but for the known root one and two that this machine causes. `docs/escapes.md:277` still says `#PR-NUMBER`.

To look at on a Mac or phone, and what I did not check: at the end.

## 1 and 2. The camera pulls one back

What one does: open a card, scroll away to read something, without closing it. The other deletes, adds or moves a card above it.

| 3c3fa19d, one's card off screen | camera y before → after |
|---|---|
| Chromium 1200 × 800, scrolled to the top | 895 → -52 |
| Chromium 1200 × 800, to the bottom | -1463 → -178 |
| Chromium 390 × 780, to the bottom | -2238 → -262 |
| Firefox 1200 × 800, top / bottom | 895 → -52 / -1463 → -178 |
| WebKit 1200 × 800, top / bottom | 895 → -18 / -1463 → -183 |
| Firefox, WebKit 390 × 780, bottom | -2238 → -262 / -2207 → -259 |
| 6ab5577b and be12e408, Chromium, top and bottom | unchanged |

The tenth run is `?pan=native` on the phone size, to the bottom: also pulled back.

Cause: at the edge the camera cannot go the whole way, so `follow` ends in `revealEditing()`, which shows the card wherever it is. Away from the edge the camera moves along with a card nobody is looking at.

The cure I tried in a scratch copy, before `const along` in `follow` (`web/app.ts:356`); nothing of it is pushed:

```ts
const a = view.area(), top = cam.y + was.y * cam.zoom;
if (top > a.bottom || top + view.rectOf(c).h * cam.zoom < a.top) return;
```

With it: camera unchanged at the top, the bottom and in between (Chromium, 4 of 4 runs), one's own card still at 0 px when it is in view, and 153 of 153 tests in the six files around it pass, "at the board's edge" included. It looks at up and down only; a card scrolled off sideways needs the same. `revealEditing()` itself must stay: without it that unit test fails. It wants a test: scrolled away, a merge, camera unchanged.

A merge while one is still scrolling does not pull back: the wheel's 480 px arrived whole in Chromium, WebKit and Firefox (2 of 3; in the third, on an overloaded machine, Firefox's camera went 264 px of 480; I could not get it again).

## 3 to 9. Order

**Hub, random steps.** The repository's own relay and sync.php in virtual time. A opens, makes or drags a card, types, takes it back, brings it back; B does 1 to 4 of move, move back, out, in, delete above, lengthen, make; a third of the rounds with about 15 s cut off. The final order is compared with the order the drops meant. "Clear" = both had the same order before B acted.

| 300 rounds each | wrong at the end | of these clear (of about 205) |
|---|---|---|
| 3c3fa19d web/web | 23 | 12 |
| 3c3fa19d Swift/Swift | 30 | 19 |
| 3c3fa19d Swift/web | 29 | 14 |
| 3c3fa19d web/Swift | 31 | 15 |
| 6ab5577b web/web, Swift/Swift | 29, 34 | 18, 23 |
| be12e408 web/web, Swift/Swift | 77, 80 | 33, 38 |
| trial merge web/web, Swift/Swift, Swift/web, web/Swift | 22, 30, 31, 31 | 12, 19, 16, 15 |

Swift/Swift against web/web are different random courses on the same seeds, not a difference between the cores: the exhaustive moves below end the same in all pairings.

**Hub, every single move.** Five cards, each one open in turn, each other card moved to each place, out, or in from outside.

| ends wrong | 3c3fa19d | 6ab5577b | be12e408 | trial |
|---|---|---|---|---|
| open, type / back / back and again (125) | 10 | 10 | 25 | same as 3c3fa19d |
| dragged first (113) | 5 | 5 | 33 | 5 |

The ten: eight drops across the open card, one from outside right above an open last card, and finding 7 (`abcde`, d open, e dropped after b: ends `abdec`, meant `abecd`). Finding 7 comes from `keepPlace` in `web/rebase.ts`, which seems to treat the lane's end as always full; that cause is read from the code, not proven.

**Real pages** (6 cards in the lane):

| case | 3c3fa19d | 6ab5577b | be12e408 | trial |
|---|---|---|---|---|
| Q2: a move within and one out while A types, takes back, brings back | right (Chromium, Firefox, WebKit) | right | **lost** | right |
| Q1: dragged, written in, B moves 1 down, up, down, deletes 2 | right | right | wrong | not run |
| the same with about 15 s cut | right | **wrong** | wrong | not run |
| card just made, B moves 1 down and back, deletes, moves 6 | wrong (finding 8) | wrong | wrong | wrong |
| the same with about 15 s cut | right | not run | not run | not run |
| finding 7 | wrong | wrong | right | not run |

For the trial merge, the dragged case in pages did not count: my drag did not take. The hub covers it.

In finding 8's state the open card covers B's first card on B's screen; B's click and Backspace on that card then did nothing.

## 10 and 11. Camera, the rest

Read once per frame in the page: where every card is on the screen.

- **Writing while the other works.** 14 changes (above, below, other lanes, loose, text, new, deleted), about 30 s instead of half an hour. Quiet hands: 0 px in Chromium, Firefox and WebKit. While typing on the phone size the card moves up only as its own text grows by a line.
- **Quick succession**, 16 undo/redo 180 ms apart and three more changes: 0 px. The camera ends right.
- **During the opening zoom** (phone, 0.75 → 1): the zoom always arrives, never goes back, but takes about 1.2 s instead of 0.6 s under constant merges. A single merge does not slow it visibly.
- **Deleted by the other:** a held card cannot be deleted. Deleted while cut off: A's card stays open, still, and is back on both boards after Done.
- **Its notes, a loose card, a lane's name:** 0 px; the name's text stays whole, its camera is left alone.
- **Done 0, 60 and 200 ms after a merge:** 0 px, three browsers.
- **How it looks around:** one's card stands, and the other lanes glide past by the card's move and settle, 10 px a frame at most on the phone size in Chromium. The dots do not jump, since cards move by whole grid steps; that I conclude from the code. Firefox and WebKit dropped frames here (software drawing), so their glide says nothing.

Finding 10 came when the merge began to show 0.1 to 0.5 s before the edit opened, not when earlier or later; the keyboard was simulated.

## 12. Is `follow` the simplest?

Each part left out in a copy; the tests are the six files around it, `follow`'s own included:

| left out | real page | tests |
|---|---|---|
| the loop over `view.els` | every card and lane, one's own too, jumps 72 px in one frame | **all pass** |
| `Object.assign(… key, NaN)`, or only the NaN | the other lanes do not settle, they stay displaced | **all pass** |
| `setCamera(goal, true)` | the zoom stops at 0.80 | one fails |
| `revealEditing()` | nothing I could show | one fails |
| the coast check | not tried | one fails |

So the lines on the springs are not guards against nothing; keep them, and add a test that sees them.

## 13. Trial merge

Resolved as you said in `BoardBinding.swift`, plus the fields in `web/binding.ts`. Web types and 1030 web tests pass; 481 Swift tests, only the known one fails. Nothing pushed.

## 14. Suites on 3c3fa19d

- `npm run check`: clean.
- `npm test`: 1219 of 1221. The two: `zstd` is missing here, and an old commit named in `docs/escapes.md` is missing in this shallow clone (be12e408 fails it too).
- BreezyKit: 479 tests, only `aMoveThatCannotBeWrittenLeavesTheBoardWhereItWas` fails.

## To look at on a real device

- iPhone, real keyboard: finding 1 after a flick, and finding 10.
- Safari on a Mac with a trackpad: a merge during a flick's run-out, and the glide of the lanes around one's card.
- Mac and iPhone apps: the second commit is web only, so there one's card still moves with a merge.

## Not checked

- A true half hour; it was compressed to about 30 s a run.
- A real touch keyboard, real trackpad momentum, 120 Hz.
- `?pan=native` beyond four short runs on the phone size in Chromium: one's card stood still there, finding 1 shows too.
- Swift in real windows; only its core, on the hub.
- More than two people; reduced motion.
