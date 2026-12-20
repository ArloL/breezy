# Testing

Bugs used to reach the owner first, by hand, some long after they were made. Here each kind of bug Breezy has had is a class, each class has levels that own it, and a level owns a class only once it is shown to fail on a bug of that class planted on purpose. `docs/escapes.md` counts what still gets through. The design behind this is `docs/superpowers/specs/2026-10-25-breezy-testing-strategy-design.md`.

## The quality goals, and what measures each

`docs/quality-goals.md` sets the goals; this is what holds each scenario today. A gap is a goal nothing fails for.

| Goal | Measured by | Gap |
|---|---|---|
| 1a first use from the invite | the case "the invite link followed on a phone joins the space and opens the board…", by touch and keys, on Android's browsers | putting it on the Home Screen; whether a question stops her |
| 1b touch: drag, pan, pinch | the touch cases on the hub's phone, Chrome and Firefox on the Android emulator, and the iPhone; `lost-release` (L1); the trackpad at the board's edge against AppKit's NSScrollView, the owner's strokes replayed into both, `web/test/appkit-edge.test.ts` (L1), built by `scripts/reference-batch.ts` | whether a gesture surprises her; WheelPan matches AppKit on 29 of the 35 strokes' 140 measures, and holds a resting finger's stretch on none: each other gap is held where it is by `web/test/appkit-edge-known.json` |
| 1c writing: the keyboard never covers the line | the sight check after every step (B1), on the hub's iPhones, as the Home Screen app and in a Safari tab, and Android, each held to its phone by `scenarios/phone-contract.e2e.ts`, and on the emulator and the iPhone; Android keyboards' platform rows (L5, L6) | her keyboard through DevTools in the cases, not Android's own |
| 1d finding my new card ≤ 10 s | — | everything |
| 1e updates never interrupt an edit | `web/test/update.test.ts`, `web/test/owner.test.ts` (L1); a version deployed during an edit, with the real service worker, `scenarios/platform/update.test.ts` (L5) | no case on a phone; the page is told it was hidden, and for how long |
| 2a drag, p95 frame ≤ 16.7 ms on Android | `scripts/bench.sh`, on the Mac | Android |
| 2b key to glyph ≤ 50 ms on Android | `scripts/feel.ts`, in desktop Chromium | Android |
| 2c launch ≤ 1.5 s | `scripts/launch.ts` nightly: a warm launch of a 500-card board in Chromium at a phone's size with its CPU slowed 4×, at most 1.5 s and no worse than the reference build; `uncached-heights` (L7) | the iPhone's and Android's own launch |
| 2d no measure worse than its baseline | `scripts/gate.ts` nightly | plants show it for launch, a recolour on the other screen and the Mac's zoom alone (L7) |
| 3a both offline edits shown ≤ 10 s after | the offline cases on real devices, one of which has both editing offline; the fuzzer's partitions | the Mac offline, and the iPhone |
| 3b both edits to a card survive | the fuzzer's merge probes; `merge-local` (L1, L4) | |
| 3c fuzzer seeds and scenarios pass | Main | |
| 4a my card shows ≤ 5 s after her launch | the case "a card made while the other device was away shows on it within 5 s of its launch", on the browsers and Android; `late-pull` (L6) | an hour away, for which its app closed for a moment stands in |
| 4b boards open and edit offline | the offline case on real devices; `no-snapshot` (L6) | the iPhone cannot go offline here |
| 4c sync.php or the relay down | the case "a card dragged into a lane while the servers are down…" on real devices, the iPhone among them, which stops both; the fuzzer's faults: captive portals, relay restarts; `outage-unsaid` (L6) | the Mac acting in it, as the case drags by touch |

## Bug classes

Drawn from the fixes in Breezy's history; `docs/escapes.md` lists them by class.

| # | Class | Why it is quiet |
|---|---|---|
| B1 | **Out of sight**: what was just made, edited, found or selected is not on screen, or the keyboard covers it | the data is right; only eyes catch it |
| B2 | **Platform input mangled**: an input method, emoji, autocorrect, paste or focus leaving ends or corrupts an edit | one platform, one keyboard |
| B3 | **Gesture misread**: a tap, hold, drag or pinch does the wrong thing, or a stale one acts later | timing and load dependent |
| B4 | **Edit lost or undone across devices** | shows later, elsewhere |
| B5 | **Board won't open, or opens stale**: storage, service worker, second tab, update | only after the browser froze, cleared or updated something |
| B6 | **Feel regressed**: frames, key-to-glyph, launch | nothing fails; it gets worse |
| B7 | **Deploy broke production** | nobody sees it until they open the app |
| B8 | **Visual glitch**: flicker, cross-fade, wrong weight or ring | pixels only |

## Levels

| Level | What | Runs | Owns |
|---|---|---|---|
| L1 Core units | `web/test`, `BreezyKit/Tests`, `relay/test`, `server/test` | push | B3 rules, B4 merge and codecs, B5 store logic |
| L2 Conformance and contracts | `scenarios/conformance.test.ts`: the Swift and the web core play the same gestures to the same scene, by the same input and transitions, as their recorders have them, each recording of `web/flight.ts`'s shape (`scenarios/parity/core.ts`), and step after step drawn from seeds 1–20 by `scenarios/parity.test.ts`, 500 fresh seeds nightly; `scenarios/contracts/field.ts`: the hub's field and each browser's keep one contract; `scenarios/chord.test.ts`: the keys the driver sends a desktop browser for ⌘ do what the board makes of them; `server/test/contract.test.mjs`: the unit tests' FakeServer, web and Swift, answers seeded random calls as `sync.php` does through the app's own transport; `scenarios/phone-contract.e2e.ts`: the hub's phones measured against the iPhone 17's and the 13 mini's Home Screen app and Safari tab, by hand; `scenarios/fake-parity.test.ts`: the hub's web fake held by `scripts/parity.ts` to what Chromium decided in one case | push | honesty of the Swift mirror and of fakes |
| L3 Hub cases on fakes | `scenarios/cases.test.ts`: `scenarios/cases.ts` on the fuzzer's virtual time | push | B1, B3, B4 across devices |
| L4 Convergence fuzzer | `scripts/fuzz.ts`: seeds 1–10 on push, 120 new nightly | push, nightly | B4, B5's sync side |
| L5 Platform replays | `scenarios/platform/`: recorded traces replayed into each browser; the rows headless browsers answer (`scenarios/platform/page.ts`); the rows on Android's own keyboards | push; the Android rows nightly | B2 |
| L6 Real devices | `scenarios/browsers.e2e.ts`: Chromium, WebKit, Firefox, the Mac app, Chrome and Firefox on the Android emulator; Safari on the iOS Simulator, as an iPhone 17 and as the owner's iPhone 13 mini, acting with one finger through `scripts/sim-finger.m`, which stamps each touch for when it was meant, and with iOS's own keyboard through idb (`scripts/sim-hid.py`) and read through an agent in its page (`scenarios/agent.ts`), nightly in `.github/workflows/nightly.yaml`; and as the app added to the Home Screen (`ios-home`, added by `node scripts/ios.ts --home`), nightly too, on an iPhone 17 on iOS 27, whose share sheet's buttons it taps by where they are; and in Safari its own panning under Breezy's pinch, holds and drags (`scenarios/native-ios.e2e.ts`, `?pan=native`), nightly. The iPhone skips cases with two fingers, going offline or a busy phone, and those a case marks `notOnIphone` | push: the smoke cases on Chromium → the Mac app and on Chrome on the emulator → Chromium; nightly: every case on every pair | B1, B2, B3, B5 as each platform really does them |
| L7 Long runs and measures | `scripts/feel.ts`, `scripts/launch.ts`, `scripts/bench.sh` and `scripts/gate.ts` nightly; `scripts/ios-chaos.ts` and `scripts/selftest.sh` by hand | nightly, by hand | B3 under load, B5 through the page's lifecycle, B6, B8 |
| L8 Production | `scripts/deploy.py`'s check of the site and `scripts/relay-check.ts`, after each deploy in `.github/workflows/main.yaml` | each deploy | B7 |
| Hand | the owner | always | whatever escapes, logged in `docs/escapes.md` |

`docs/superpowers/specs/2026-10-11-breezy-testability-design.md` says how scenarios drive every kind of device, `docs/platform-expectations.md` which platform input is tested where, and `docs/quality-goals.md` what all of it protects.

### Feel, at four levels

The owner's 41 reference strokes are judged by the rules over frames (`scripts/frames/`) against AppKit's replay of each, at four levels, each held to the one above it. The cheaper levels are trusted only while they match real input for the same stroke in the same panning mode: their zoom within 0.12, or the stroke's repeat spread where that is wider (3 of the 41), and their rest within a point or two (`web/test/feel-levels.test.ts`, and level 3's calibration in `scenarios/strokes.e2e.ts`). The captures are of one build, so the web core in Node finds a change to the replay or to the web's zoom and pan paths since then, not a browser's own change, which only a new capture shows.

| Level | What runs | When | Holds to |
|---|---|---|---|
| Frozen tracks | `scripts/test/mac-pinch.test.ts` and `scripts/test/web-pinch.test.ts`, over recorded fixtures | every push | — |
| The web core in Node | `web/test/web-core-strokes.test.ts`: each camera-mode capture replayed through `BoardCamera` on a fake clock, in a fifth of a second | every push | real input, camera mode: zoom within 0.12, rest within 1 pt |
| Browsers | `scenarios/strokes.e2e.ts`: Chromium, WebKit and Firefox headless, native panning, synthetic input on the capture's schedule | against AppKit on the owner's Mac (`scenarios/strokes-known/mac`); nightly, Firefox against its own real-input captures only | Firefox's real input, native: zoom within 0.12 allowing two of the browser's own frames' timing, rest within 2 pt |
| Real input | `scripts/web-fixture.ts`: the strokes posted as OS events into a Firefox Playwright launches, about 3 minutes a pass | by hand on the owner's Mac, when strokes are recorded or a calibration drifts (`--list`) | AppKit's reference |

On the iPhone, `scripts/uikit-fixture.ts` plays synthetic touch strokes (`scripts/touch-strokes.ts`) into UIKit's scroll view (`ReferenceIOS/`) and into Safari, on the same Simulator. `scripts/uikit-score.ts` compares them, its tolerances set by how far UIKit's own repeats part. By hand, when touch feel changes; every push judges the kept tracks in `scripts/test/uikit.test.ts`.

The comparison with AppKit tells feel work on the Mac where the web parts from AppKit; it is no regression check on CI, where a different stroke crossed its line each run, and where, planted, a zoom 10 % slow went unseen against AppKit, most strokes already apart from it. Firefox against its own captures caught that and a camera read 5 % short of the native scroll (`zoom-slow`, `native-scroll-scale`). The owner's strokes come in three sets (`scripts/frames/sets.ts`): the 41 pinches, 16 pans recorded on 2026-11-26, straight, diagonal and flicks, with the reference app's axes free as Breezy's are (`scripts/test/mac-pans.test.ts`), and 22 strokes past a board's edge, made from 2026-11-10's recordings, which only the Mac app plays so far (`scripts/test/mac-edges.test.ts`). Levels 1, 2 and 4 play the first two, the pans on a board as wide as the reference app's (`?wide`, `scripts/test/fixtures/mac-pans/board.breezy`). The rule `path` follows a pan's travel against AppKit's, which no rule did when the Mac app held the owner's diagonal pans to one axis (#327); a flick's coast replays up to 12 % short in AppKit itself, so a stroke's own tolerance is twice that noise. `curve` and `coverage` count each track from its first moving input, not from AppKit's fingers resting before a pinch, scrolls in phase only that no browser hands a page, which put five pinches 0.27 to 0.66 of zoom from AppKit's at every level (#385). `path` counts each track from its first delta, so a stroke whose first events reach the page late and at once reads as ahead of AppKit's to its end: the poster (`scripts/post-stroke.swift`) sent them so, 23 to 41 ms late, its first event made cold, which was taken for Firefox holding a gesture's first 50 ms and put pan-straight-1, pan-diagonal-2 and pan-diagonal-4 102 to 157 pt from AppKit's in camera mode, where warmed up they come within 15 to 59 (#353). A capture keeps when its first moving scroll was posted (`posted`), the poster says how late it ran, and `path` counts from the posting when asked (`check.ts --posted`), which leaves what AppKit's own frames add: its view shows a delta a frame or two after it is due, 8 to 26 pt at the straight and diagonal pans' speed. The captures in the repo were taken again warm on 2026-12-01, each of its own build, and levels 1 and 2 count a pan's `path` from the posting: from the first delta, how much of the stroke Firefox's first frame held put three camera-mode pans either side of their lines from one repeat to the next, 22 to 59 pt, where from the posting all three repeats came within 21 to 28. The cold captures' zoom parted from AppKit's on 14 more pinches in camera mode and 13 more in native panning; warm, those come within 0.02 to 0.11 of it. Level 3 plays the pinches only: synthetic input in Firefox did not come to rest where its real-input captures of the pans did, 0.5 to 92 pt from them, so it is not calibrated for pans. AppKit coasts by its own law from the finger's speed at the lift and ignores the trackpad's momentum events, and coasts 10 to 21 pt on after a pan the OS gave none; no browser marks the lift, and Firefox's own scrolling applies every momentum delta. Since #400 WheelPan tells the lift where macOS hands momentum to one axis, on straight strokes; where it does not, on diagonals and slow lifts, and after a pan with no momentum, the page cannot tell it, and the owner holds level 2's `path` on pan-flick-4 and pan-straight-3 as the platform's (#386). So are the four left since the coast is AppKit's (#402): given the lift and AppKit's start speed, which no page is, pan-flick-5 comes within 8 pt (29 without, 22 allowed) and pan-flick-2 within 66 (187, 36 allowed), the rest being the frame later AppKit shows each delta at 5 pt/ms; pan-flick-1's second flick has momentum on both axes, as pan-flick-4, and its first stays within 49 of 99 pt; and pan-diagonal-2, with no momentum, is that frame alone, 45 pt for a moment mid-drag (42 allowed) and 13 at rest. A native pan that never settles, which the strokes missed when planted on 2026-11-26, shows in `scenarios/native.e2e.ts`: the board keeps what a zoom out showed past it (`native-no-settle`, L6); not in Firefox, which headless tells no `scrollend` of a synthetic wheel.

The web's zoom holds at 100 % as AppKit's does, measured with made-up pinches (`web/test/appkit-hold.json`, held by `web/test/wheel.test.ts`).

## The gate and the nightly

The checks on a pull request are the gate: every job of `.github/workflows/main.yaml` is required, it is done within ten minutes, and it is red only for a bug. It holds the type check, the unit tests, the hub's cases and the conformance test, fuzz seeds 1–10, the platform replays, the Mac app's tests, and the smoke cases: the few marked `smoke` in `scenarios/cases.ts` (`scenarios/smoke.ts`, held to five to eight by `scenarios/smoke.test.ts`), in Chromium with the Mac app watching and with Chrome on the Android emulator acting, each run once. A smoke case that fails is fixed, or loses its mark; nothing is run again into green, and nothing is quarantined. The iPhone is never in the gate, and no real-device job joins it beyond the smoke cases: when they all gated, every change took 8–15 h of CI re-runs to merge.

The nightly (`.github/workflows/nightly.yaml`) discovers: every case on every pair of real devices, the iPhone among them, the measures, 120 fresh fuzz seeds, 500 fresh seeds of drawn steps on both cores and the real devices' plants, summed up in one place, each failure set beside a run of its case that passed, where their recordings part (`scripts/controls.ts`), each device's count of each decision, transition and gesture held to the night before's (`scripts/nights.ts`, a report and no gate: it holds a night to the one before, so a change meant to change what a device does would turn the night red with no bug, and on each of the six nights from 2026-11-23 to 2026-11-30 that ran the commit the night before had, it named 1 to 19 cases, by the Mac's `board rest`, Chromium's `input hold` and `hold cancel` and Firefox's `input press` and `release` moving by one or two with the runner), and the hub's fakes held to the real devices they stand for by the decisions each took in the same case (`scripts/parity.ts`, which turns the night red: on each of the 15 nights to 2026-12-01 it named the same two decisions and nothing else, the page's `key` and the Mac's `board rest`, which are noted outside the core, by the page's key listener and the Mac's view, where the hub's devices have neither, and are now explained in `scripts/parity-known.json`), with an issue labelled `nightly` for as long as a night is red. A red night is a bug of its level, fixed before new features through "When a bug escapes" below. `gh workflow run nightly.yaml --ref <branch>` tries a branch on real devices; `--field video=failures` films the browsers' and the iPhones' screens, not the emulator's, which it slowed by a third and failed, and keeps a failing case's films beside its record (`SCENARIO_VIDEO=1`), once a night with films and one without show they cost that part's runners nothing (`node scripts/scenario-times.ts` on each, held together by `scripts/gate.ts`), every night: the desktop browsers since 2026-10-28.

Every run keeps what each device's app recorded (`web/flight.ts`, and in the same format the Mac app's, `BreezyKit/Sources/BreezyKit/Flight.swift`): its decisions, transitions, gestures, geometry, sync and errors, never a card's words, in `flight.json` beside `timeline.txt`, and in the timeline itself, at no cost the launch measure can tell, as it checks nightly against the same build recording nothing (`node scripts/launch.ts --ref-without-recorder`); a failing hub case keeps its fakes' under build/hub. `node scripts/wireframe.ts` draws a recording as what its screen showed, frame by frame: the bar, the board, the keyboard, the edited card and its caret. The design is `docs/superpowers/specs/2026-10-28-breezy-facts-first-design.md`.

`scripts/test/discipline.test.ts` keeps the cases to conditions rather than fixed waits, each wait they keep listed with why, and to driving devices only through `scenarios/device.ts`.

## How each level is proven

| Level | Proven by | Runs |
|---|---|---|
| L1 | plants (`scripts/plants.ts`), and a mutation score per module of the web core and of BreezyKit held to its floor in `scripts/mutation-floors.json` (`scripts/mutate.ts`, which keeps the survivors under build/mutation) | weekly, `.github/workflows/plants.yaml` and `.github/workflows/mutation.yaml` |
| L2 | the hub's field drifted on purpose, its keys telling the app nothing, fails its contract (`scenarios/field-contract.test.ts`); the drawn steps fail on the plant `stale-hover` (`scripts/plants.ts`); the hub's web fake measuring each card 60 lines taller than a browser draws it decides otherwise than Chromium (`tall-fake-cards`) | push, weekly |
| L3, L4 | plants | weekly, `.github/workflows/plants.yaml` |
| L5 | plants, in Chromium, WebKit and Firefox | nightly, `.github/workflows/nightly.yaml` |
| L6 | plants, in Chromium, the native board's in WebKit too | nightly, `.github/workflows/nightly.yaml` |
| L8 | `scripts/deploy-check.ts` runs the checks after a deploy against the site as built, served here with PHP; plants | weekly |
| L7 | the same build unplanted in turns with the planted one: the launch measure (`uncached-heights`), feel's gate (`edit-after-push`) and the Mac's bench (`layout-each-move`) | nightly, `.github/workflows/nightly.yaml` |

## Matrix

| Class | L1 | L2 | L3 | L4 | L5 | L6 | L7 | L8 |
|---|---|---|---|---|---|---|---|---|
| B1 | — | plant: tall-fake-cards | plant: reveal-current | — | — | claimed | — | — |
| B2 | plant: ime-keys | — | — | — | plant: focus-away | claimed | — | — |
| B3 | plant: lost-release | plant: stale-hover | claimed | — | — | claimed | claimed | — |
| B4 | plant: merge-local | — | claimed | plant: pushed-skip, merge-local, order-all | — | plant: outage-unsaid | — | — |
| B5 | plant: half-deploy | — | — | claimed | — | plant: no-snapshot, late-pull | claimed | — |
| B6 | plant: zoom-slow | — | — | — | — | plant: native-scroll-scale, native-no-settle | plant: uncached-heights, edit-after-push, layout-each-move | — |
| B7 | — | — | — | — | — | — | — | plant: half-uploaded |
| B8 | plant: creeping-hold | — | — | — | plant: css-grid | plant: overlay-last, still-pinch | plant: cross-fade, editor-shift | — |

The Mac's B8 plants are judged over what SelfTest strokes drew on the clean build and on the planted one, kept in `scripts/test/fixtures/mac-plants/` and made again on a Mac when the stroke or its rule changes (`scripts/test/mac-plants.test.ts` says how). The iPhone's four B8 reports are planted at the lowest level that catches each. `scenarios/native-ios.e2e.ts`, run nightly without a plant, also fails on `overlay-last`, `still-pinch` and `creeping-hold` on the iOS Simulator (`BREEZY_PLANT=overlay-last node --test …`). The Simulator does not flicker on `css-grid`, so L5 holds its cause: no background of the board changes with the zoom. A cell is owned only when it names a plant that `node scripts/plants.ts` shows the level failing on, and passing without. `lost-release` puts back the half of `b3003b1` that a press ends a drag left open; the other half, a move with the button up, stays. `ime-keys` survives the replays (L5): their traces carry Esc and Enter only as Firefox on the Mac sends them while composing, as Process keys, and the bug it puts back was Chrome's and Safari's. The fixes of 6cc419a and 332ff3a undone survive them too: no trace composes into an empty title, or presses Return in notes. `reveal-current` fails the iPhone in this Mac's simulator, but not on CI's, whose keyboard comes late enough to reveal the card again, nor in Chromium, so B1's L6 cell is claimed. `claimed` means the level has tests for the class but nothing shows they fail on it; `—` that it has none. B1 is checked after every step of every case (`scenarios/sight.ts`), and by the app itself wherever it runs, the owner's and partner's phones among them, once the board stands still after an edit and unless its user moved the board, with the same code (`web/sight.ts`): what it finds is noted as `sight broken` and sent to the space's server, at most once in 10 minutes. once the board stands still, the card being edited shows whole, or of one too tall to, its caret's line. The scenarios also check, after each step, that the search match shows whole, or of one too big to, some of it, as the app centres it, and that some of what the step selected shows: the app reveals a paste's copies, but not what its user picks, as a lane whose header they pressed reaching under the bottom bar; the app's own check is of the edited card alone. The Mac checks neither, and reads its whole view as the board's.

## When a bug escapes

A bug found by hand, or by a nightly run, is debugged from its recordings and a control before its code is read, as `.claude/skills/debugging-breezy/SKILL.md` says, descending `docs/layers.md` for facts no recording has; and fixed with:

1. a test at the lowest level that shows it, asserting the signal that was reported;
2. if a fake was wrong, the fake taught;
3. a row in `docs/escapes.md`.

## Adding a plant

A plant is a past bug put back by name where it was fixed: `planted("name")` (`web/sync/plant.ts`, `BreezyKit/Sources/BreezyKit/Plant.swift`). `BREEZY_PLANT` sets it for Node, the hub's devices and the replays' pages, `SCENARIO_PLANT` for real devices once their board is open, and for their service worker, as the scenarios' server serves it. Add the plant, a row in `scripts/plants.ts` with the run of each level it proves, and the plant's name in those cells above; `node scripts/plants.ts` requires each run to pass without it and fail with it, weekly in `.github/workflows/plants.yaml`.
