**Merge after changes.** Both cases are mended as described, on both cores, but `keepPlace`'s new end rule brings one new fault, and it is stored.
1. NEW, rarely: A has a new card open at the lane's end, B adds a line or more to a card above, then writes in the last old card e; A is done. e jumps below A's new card while B writes, and that order is saved for both. Branch 192 of 192, main 0 of 192; both cores, and on the hub.
2. NEW, hardly ever: the same rule puts a written last card below another's in random seeds 6940 and 8179 (one card dropped right below it, one made at the end).
3. LEFT, weekly: two new cards at the end, the first grows by a line after the second is made: on the first maker's screen it covers the second until one is done. 48 of 96, main 54. So "neither on the other while both are written" holds only while the first does not grow.
4. NEW, rarely: a loose card some 100 px under a full lane is covered on the first maker's screen by the second new card until that is done (22 of 210 places; on main none of these 22 was as bad).
5. No test pins commit 1be4aede: without it all 42 shared cases pass on both cores. It is needed all the same (21 of 2,000 random runs worse than main without it, 2 with it).
6. The cores do the same: 432 of 432 generated cases on each. Nothing lost, no boards ended apart that main's did not. For one person alone nothing changed (440 of 440).
Not checked: the real Mac app, phones, browsers; a relay that is down; the author's 1,000 seeds in full; two Swift writers on the hub (the sim cannot keep an edit open).

Suggested: give the end room only if the last other card is not stored below the written one; it cuts finding 1 from 192 to 64 of 192 (below). Add finding 1 to `both-write.json`.
Start 5h 46%, 7d 90%; end 5h 0% (its window was reset meanwhile), 7d 91%.

## 1. Finding 1 in full
Plain steps for `both-write.json`; main passes on web and Swift, the branch fails on both:

    {"name":"…","steps":["A new n 440 New","B write d /2/3","B done","B write e +","A done","B write e +","B done"],
     "want":["a a","b b","c c","d d/2/3","e e++","n New"]}

The branch ends `… d n e` on all three boards, with nobody having moved either card. On the hub, web beside web, a full and a roomy lane, 2 of 2:

    A done   A: d@288 e@408 new@480   B: d@288 new@408 e@480   screens differ
    B done   both: d@288 new@408 e@480

Why (read, and seen in a print of each place's cost for seed 6940): A's new card is stored where it stood when it was made, before d grew. That place is now too near e's, so the place above the new card counts as full (cost 1). The new card is not in `was`, so nothing is crossed at the end, and the end, now free, costs 0 and wins. On main the end cost 1 as well, and the tie kept e first.

This breaks "the card I write in stays where it is on my own screen". Matrix: full and roomy, card a to d lengthened by 1 to 3 lines, 2 places, 1 or 2 lines in the new card, e written with and without a new line: 192 of 192 on the branch, 0 of 192 on main; with no new line above, 0 of 64 on either. The stored order was wrong in 48 of 48 on the branch, 0 of 48 on main.

The weak spot is older than the branch: if B *makes* a card of two or three lines above instead, the order is wrong in 72 of 72 on main and branch alike, and with a one-line card in 0 of 36. The branch widens it to plain typing, and with a third person watching also to that one-line card.

Tried in a scratch copy, web only: the end also counts as full if the last other card's stored `y` is greater than the written card's.
- 42 of 42 shared cases and 432 of 432 generated ones pass; finding 1 falls from 192 to 64 of 192.
- What is left is the exact tie, where the lane grew by just the height that makes the two stored places equal; a card dropped right above e is stored at e's own place too, so the places cannot tell the two apart.
- 2,000 random runs: 2,640 rests differ, against 2,623 on the branch and 2,764 on main.

## 2. Question 1: does it do what it says
Cases of my own, on the cores wired as `both-write.test.ts` does it:

| | cases | main | branch |
|---|---|---|---|
| a: card dropped at each of 6 places in a lane of five, roomy and full, new, loose or from another lane, each of the five cards written | 360 | 12 with differing screens and a wrong end | 0 |
| b: second card made after the first has its text | 96 | 24 drawn on each other, 5 differ | 0 and 0 |
| b: first card grows after the second is made | 96 | 54 drawn on each other, 5 differ | 48 (finding 3), 0 differ |

- In a, all 12 on main are the place right above the written last card; a card from another lane has the fault too, which the PR does not say (4 of 24).
- b, both made at the same moment, neither having seen the other's: in the lane, each maker sees their own first until one is done; the second below the lane's end is drawn on the first on its maker's screen until the first is done. Same on main. Hardly ever.
- Swift beside web on the hub, Swift making or dropping above the web's written card, roomy and full: main 4 of 4 differ, branch 0 of 4. Swift making the second card below the web's open one: right, 2 of 2.
- In a, a *new* card and the lines typed meanwhile can be drawn on each other on the writer's screen: 32 of 120 on both trees, so not this branch's.

## 3. Question 2: what relied on the old way
- Alone: 440 of 440 places equal to main's, by double-click and by +.
- Another's drag to the end, under the lane, or given up: 990 of 990 equal; another's long edit of the last card: 440 of 440 equal. By reading, `placeCard` looks only at cards this board lacks, so neither can matter.
- Another's unfinished lane name: 333 of 880 comparisons differ, the first of them with the card far left of the lane. The one I looked at step by step (440 px, full lane) had all cards at the same places. My lane ids are random and ties go by id, so I take these for noise; not proved.
- A lane right below (24 to 120 px): a card made inside it landed in the upper lane 0 of 800 times. In the gap or just at the lower lane's top, with 48 px between, the card still ends in the lower lane, but the upper one is left 72 px or more taller. Hardly ever.
- Another's *loose* open card right under the lane looks the same as one at the lane's end, so a card made by it now goes into the lane. On main such a loose card is taken into the lane too, as soon as any change arrives while it is open (`keep` in `binding.ts` moves it in). Hardly ever.
- 10,290 places in 7 layouts: no boards ended apart, on either tree.

## 4. Question 3: random runs
The hub, steps drawn by `scenarios/rules.ts`, 40 a run, new seeds from 5001 on, never stopped at a broken rule:

| devices | runs | rests | differ, main | differ, branch | cards on another, main / branch |
|---|---|---|---|---|---|
| web + Android | 1,200 | 33,181 | 360 | 228 | 436 / 435 |
| web + web, no undo | 400 | 11,911 | 102 | 70 | 131 / 131 |
| Swift + web, no undo | 400 | 11,918 | 65 | 28 | 128 / 128 |
| web + Swift | 400 | 11,097 | 75 | 63 | 141 / 141 |

- Runs that ended apart: 0 of 2,400 on either.
- Text lost: 0 in the 400 web + web runs. In Swift + web my count is unusable (the sim types over cards, and 615 pieces were missing on both trees alike).
- Worse than main: 3 seeds. 6940 and 8179 are finding 2; 6133 (4 to 5 rests) I did not explain.
- The author's seeds 1 to 200, by my count: 59 to 43 rests, seed 45 worse, as the row says. I did not repeat 269 to 169 over 1,000.

These steps never leave a *new* card open, so they do not test the second case. I therefore wrote runs of the cores that do, with full lanes, 24 steps:

| | runs | rests | differ, main / branch | on another, main / branch | seeds worse / better in order |
|---|---|---|---|---|---|
| two people | 2,000 | 45,902 | 2,764 / 2,623 | 3,457 / 3,388 | 2 / 44 |
| two, no undo | 1,500 | 34,115 | 1,978 / 1,858 | 2,837 / 2,794 | 3 / 33 |
| three people | 1,000 | 21,685 | 3,579 / 3,490 | 5,036 / 4,949 | 13 / 36 |

- Cut to their shortest, 1911, 50879, 58, 635 and 842 are all finding 1's rule. Seed 60 is not: there the branch is right where main was wrong, and the runs then go on differently. I did not cut the other 12.
- Runs ended apart on the same number of seeds on both trees (33, 2, 16). In the first set 30 of the 33 are runs my script broke off; 111, 129 and 1070 are real and on main too, as are 51146 and 51275.
- Pieces of text missing: 561 on both trees; my script counts words it refused to type into a held card, so this shows only that the branch is no worse.

## 5. Question 4: the two cores
Compared line by line: `keepPlace`'s cost, `unsent` and its two callers, and `placeCard`'s loop are the same; nothing is missing on either side. The 432 generated cases, with the web's results as what is wanted: 432 of 432 on each core on the branch; on main the web fails 25. Finding 1 and finding 3 are the same on both.

Suites on the branch: web 1,426 of 1,426; BreezyKit 551 of 552, the known one as root; `tsc` of `web` and `web/test` clean. The gate was green when I looked; `fuzz`, `feel` and `android` were still running.

## 6. Question 5: tests and commits
Shared cases (42) red with parts taken out, the same ones on web and Swift:

| taken out | red |
|---|---|
| everything | 6: the five new, and "two new cards past a full lane's end, on their own" |
| f172512c and 1be4aede | 3 |
| e56e30ce | 3 |
| 1be4aede alone | 0 |
| `unsent` | 1 ("the first deleted, and that undone") |

- All three commits are needed; 1be4aede wants a test.
- Simpler rules tried: without `unsent`, one old case is red. Taking the lane's end as this screen draws it, instead of `placeCard`'s loop, leaves the same 3 red, as the lane is not drawn taller there. I found nothing simpler that does as much.

## 7. Question 6: what is written
- "These 4 of 42 failed before on each core": true. The fifth, "not run in Swift on main", I ran: red there too. A sixth is red as well, since it is now held to the new rule.
- "In 16 of 1,000 random runs … parted": not repeated; my runs agree in kind (21 of 2,000 worse without that commit).
- "Two seeds are worse, neither by these two cases": 45 seen, 1000 not run. But the row and the PR do not know finding 1, which comes from the new rule.
- PR, "Both now see it above" and the case name "neither on the other while both are written": true only without finding 3.
- `keepPlace`'s "made here and on no other board yet": by reading, true only while the live layer is up, as `holdBack` in `collab.ts` needs it. Without it the open card is sent and `unsent` stays set, which is main's behaviour, so harmless.
- What had to stay: the diff touches no record, store or undo code, so no new field and nothing new sent. "The card I write in stays" is broken by finding 1.

## How it was run
Node 26.15.0, Swift 6.3.2 on Linux, full history, main a962c7df, branch ca572751. Everything was done in scratch copies inside the checkout; no branch but this report's was changed.

5h and 7d by cclogged: start 46% and 90%, end 0% (its window was reset meanwhile) and 91%.
