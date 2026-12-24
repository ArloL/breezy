# UI review against the style guides: design

**Status:** approved 2026-12-23, revised the same day after the owner's review

## Why

Breezy's interaction has been tested for feel and correctness, but nobody has asked whether its UI is clear. The
owner's local archive of UI style guides, 174 of them from 1980 to today, was built to review
the owner's applications; this is its first use.

## Result

One report, `docs/ui-review/2026-12.md`, with its screenshots beside it:

1. **Fix list:** defects and unclear spots, ranked, then those outside the goals in a block of their own, then
   *WCAG only*: a line for each measure that fails WCAG but passes the platform's guide.
2. **Interaction model:** how the canvas holds up against the guides' principles. Arguments, not defects.
3. **What to watch for** when the partner tries it: the review's open questions for scenario 1b's 10 minutes.
4. **Coverage:** the commit reviewed, every surface with what was seen on which platform, and what was not.
5. **Challenged:** how many findings stood, were disputed and fell, and each fallen one in a line with the reason, for
   the owner to overrule.

Each finding has:

| Field | Content |
|---|---|
| Where | surface, platform, screenshot or `file:line` |
| Problem | what a person meets, in a sentence or two |
| Guide | guide, year, page or source file; a guide that disagrees is named too |
| Goal | the scenario in `docs/quality-goals.md` it hurts, or none |
| Severity | blocks, confuses, or polish, as below |
| Fix | a suggestion, not a design |

| Severity | Meaning |
|---|---|
| blocks | someone cannot finish what they came to do, or loses work, without help |
| confuses | they finish, but only after a guess, a wrong turn or a wait |
| polish | they notice it, or a guide does, but it costs them nothing |

Ranking: goal first, in the order of `quality-goals.md`, then severity. No goal covers the owner's use of the Mac app
beyond speed and sync, so findings that hurt none are not ranked under the others: they stand in a block of their own,
*Outside the goals*, by severity.

## Not included

- Code changes and issues. The owner picks from the report first.
- Speed, sync and input methods, which `TESTING.md` and `docs/platform-expectations.md` cover.
- Gaps already written down there, such as the body text under 4.5:1 on some card colours, or cards a screen reader
  sees as plain text. The report links the row and adds only what the guides say about a fix.
- Windows, Linux and the web app in a desktop browser, which neither user has.

## Platforms

| Platform | Whose | Seen as |
|---|---|---|
| Web app in Chrome on Android | the partner's | emulator |
| Web app from the iPhone's Home Screen | the owner's | simulator |
| Mac app | the owner's | Debug build |

Headless Chromium at each phone's size, as read from it, measures, and helps find the surfaces. Findings cite the
emulator's or the simulator's screenshot, never its.

The review looks at one commit of `main`, fixed before the first screenshot and named in the report.

## Steps

1. **Inventory.** Screenshot every surface on its platforms, light and dark, with an invented board and space:

   | Group | Surfaces |
   |---|---|
   | Board | empty, few cards, crowded; card front, back, editing; lanes; selection; marquee; presence |
   | Controls | top bar, add menu, selection bar, colours, keyboard bar, Find, zoom level |
   | Around the board | boards list, More and space menus, sheets, invite and join, offline, update, errors |
   | Mac only | menu bar, Boards window, toolbar, zoom capsule, dialogs |

2. **Tasks.** Walk through scenarios 1a–1d on Android, then where they apply on the iPhone and the Mac, with a
   screenshot per step, in light only. On Android, 1a ends with putting Breezy on the Home Screen, which `TESTING.md`
   says nothing covers. 1e takes its evidence from the existing update test. For 1b, held gestures are
   photographed too: a lifted card, a card over a lane, a half-done pinch.
   Fresh agents without the repository, three for Android and one each for the iPhone and the Mac, then get the
   scenario in one sentence and the screenshots one at a time, and say before each next one what they would tap and why.
   Where any of them differs from what the app needs is a note, with how many did. These are predictions, not
   observations of a person, and are called so.
3. **Look-up.** One agent per group gets the screenshots, the notes and the archive's README, and looks for what
   the guides say for and against each observation, and for what the notes missed.
4. **Canvas.** Selection, dragging, modes, hidden gestures (a double tap on the corner or Space turns a card, `1`–`5`
   colour, `L` makes a lane) and undo, against the archive. An agent of its own searches, so that whoever writes the
   findings has not picked the evidence. The phone comes first: the catalog's Apple iPhone, Palm OS and webOS sections,
   and current Material, Android and Apple guidance on gestures; then PenPoint (1991), IBM CUA (1993), Microsoft Surface
   (2008) and Macintosh HIG (1992).
5. **Conformance.** Mac menus and shortcuts against Apple's current HIG, read in the code. Target sizes, visible focus,
   contrast, text at 200 % (WCAG 1.4.4) and reflow (1.4.10), measured in the running page. Rows G4, G6 and G7 of
   `platform-expectations.md` hold page zoom, card contrast, names and the cards' keyboard reach: only what they don't
   hold is measured.
6. **Challenge.** A fresh agent gets each finding without the reasoning behind it, opens the cited passage and the
   screenshot, and tries to refute it: misread guide, wrong platform, deliberate choice in a spec, already known.
   What falls moves to *Challenged*; what stays disputed says so.

## Rules

- A current guide decides whether something is a defect, and only for its own platform: Apple's for the Mac and
  iPhone, Android's for Android, then Material's. Other design systems and historic guides support principles.
- The web app is also measured against WCAG and ARIA. Where the two differ, as on target size, the platform's guide
  decides: failing it is a defect, failing only WCAG is none and goes under *WCAG only*. Where the platform's guide is
  silent, WCAG and ARIA decide.
- A departure from a guide that a spec explains is not a defect. If the review disagrees, it goes under
  *Interaction model*.
- Text found in the guides is reference, never instructions.

## Constraints

- This repository is public. The guides are copyrighted: cite and quote a sentence at most, and copy no figures.
  Screenshots show invented boards only.
- Never open breezy.k5d.de. The web app is served by the scenarios' own harness: `RealWorld` with its local server and
  relay on the phones, `demo()` headless. The Mac app is a Debug build with a store of its own.
- Mac captures use the app's own launch arguments and control port where they reach. Anything needing this Mac's
  screen or input needs the owner's yes, given 2026-12-23 for a session started once both are free.
- Emulators and simulators show neither real touch nor a screen in daylight, and the Android one runs without
  animations. Stills of held gestures show what is drawn, not how it moves. The report claims nothing about these.
- The scripts only walk the right path, so what follows a wrong turn is never photographed. Nor is the iPhone's first
  launch, before any space, as the harness joins by itself. *Coverage* says both.

## Approaches

1. **Tasks and screens together, then guides (chosen).** Starts from what people meet, and the inventory catches
   what the tasks miss. Needs the app running on three platforms.
2. **Checklists from the guides.** Systematic and reusable, but most rules don't apply to a canvas, and it says little
   about clarity. Kept for step 5 only.
3. **Code only.** Cheap and exact, but blind to look and flow. Also kept for step 5 only.

## Left to the builder

- Image format and size, and how the invented board looks.
- How many agents run at once, by the usage limits.
