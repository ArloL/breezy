# Mutation #633: not green yet — two modules cannot reach their floor by tests alone

Branch `mutation-633` (pushed, no PR). `npm run check`, web + script unit tests (1504) and `swift test` (518) pass.

## Floors: already lowered on `mutation-633` by a later commit (Rebase 88, Edits 93; PR #666)

## Findings
- Rebase.swift: at most 60 of 67 catchable on boards the app makes; floor 98 predates `stepBack`/`keepPlace`, as far as I can tell (not verified).
- Edits.swift: at most 46 of 49 catchable with lanes on the grid; floor needs 47.
- Red, now green: web/mouse.ts, Geometry, BoardModel, Collab, BoardBinding, CanvasCore.
- Correction: two Rebase survivors come from #596 (a card centred on a lane edge), which my step-back cases had pinned; a later commit removed those cases.

## Scores

| module | before | after | floor |
|---|---|---|---|
| web/mouse.ts | 97.7 | 100 | 98 |
| Geometry | 87.9 | 91.2 | 89 |
| BoardModel | 94.7 | 100 | 98 |
| Collab | 76.2 | 92.9 | 83 |
| BoardBinding | 83.8 | 89.2 | 88 |
| CanvasCore | 97.7 | 98.8 | 98 |
| **Rebase** | 71.6 | **89.6** | 98 |
| **Edits** | 87.8 | **93.9** | 95 |
| web/rules.ts | 85.7 | – | 65.6 |
| web/gestures.ts | 79.1 | – | 72.9 |
| web/keys.ts | 87.7 | – | 82.5 |
| web/model.ts | 100 | – | 100 |
| Direct | 92.3 | – | 89 |
| Live | 75.7 | – | 75 |
| Search | 83.3 | – | 81 |
| Stacking | 88.9 | – | 86 |

"–": green on first measure, not measured again (tests were only added).

## Survivors no test can catch (on boards the app makes)
Rebase.swift:
- :83 `<`→`<=` (both): the two cards share a column of one lane, which stacking never leaves at the same y.
- :102 `<`→`<=`: it sorts a column whose y's all differ.
- :107 `>`→`>=`: it compares the places of different cards, which are never equal.
- :117 `>`→`>=`, `<`→`<=`: `at` is the written card's place, and that card is not among `others`.
- :117 `false`→`true`: a card not in `was` adds the same amount to every candidate's cost, so the cheapest stays.

Edits.swift:
- :32 `<`→`<=`, `+`→`-`: with lanes on the grid, `beside` is never used for a pointer at or right of the lane's left edge (only a lane off the grid, say from a hand-written file, would tell; no test written for that).
- :123 `<`→`<=`: it sorts distinct points.

CanvasCore.swift (green): :57 `false`→`true`: `Hit.corner` is read only when a lane was hit, which sets it.

## Setup differences from CI
- Swift 6.3.3 from download.swift.org; the runner's version may differ, and CanvasCore and Live pass by under one point.
- As root, `aMoveThatCannotBeWrittenLeavesTheBoardWhereItWas` fails (and so would mutate's unchanged run), so Swift ran under `setpriv --bounding-set=-dac_override,-dac_read_search`.
- Needed here: `zstd` and full git history for two script tests.

## Not checked
- Modules unchanged since 87117c8f.
- The workflow on GitHub, any macOS/iOS build, any nightly scenario.
- Survivors of green modules.
- Commits that reached main after I branched from 13a1cb6.
