# Trackpad zoom band on the web: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A ⌃-wheel pinch past 25 % or 200 % stretches as AppKit's does and springs back around the pointer once the stream rests.

**Architecture:** A `WheelZoom` stream in `web/wheel.ts`, beside `WheelPan`, keeps the raw zoom the deltas ask for and shows it banded. `BoardCamera.wheelZoom` drives it and arms the same `WHEEL_REST` timer the pan uses. When the timer fires, the zoom springs back with AppKit's critically damped rebound. `wheelOnCamera` routes ⌃-wheel there, so the page and level 2's Node replay take the same path.

**Tech Stack:** TypeScript, `node --test`, Playwright's Firefox for the captures.

**Spec:** `docs/superpowers/specs/2026-11-30-breezy-zoom-band-design.md`

## Status (2026-12-02): finished

Every task has merged, in #338 on 2026-11-30, with a spring back for a board left resting past a limit. Main differs from the plan in these ways; the tasks below are as written:
- **Scope:** Safari's gesture pinch (#357) and the native touch pinch (#360, `TOUCH_ZOOM_BAND`) stretch past the limits too now, which this plan left alone.
- **Task 2:** the fit gave `TRACKPAD_ZOOM_BAND = { reach: 0.26, c: 0.053, w: 24 }`, one band for in and out, on 29 strokes. There is no `TRACKPAD_ZOOM_REBOUND`: the spring's rate is the band's `w`.
- **Task 3:** the captures are `zoom-band-3c61c2d-camera` and `-native` (`3c61c2d` was Task 2's commit before the rebase; on main it is 8c61c61), taken again warm under the same names on 2026-12-01 (#375). `main-ae48c1b-*` is deleted, and the `zoom-band` branch with it.

## Global Constraints

- Limits stay `MIN_ZOOM = 0.25` and `MAX_ZOOM = 2`. Only ⌃-wheel and ⌘-scroll from a trackpad stretch.
- A notch never stretches: `deltaMode !== 0`, or `|deltaY · unit| >= MAX_ZOOM_DELTA` (25).
- Keep the camera-mode touch pinch's `stretchZoom` and `ZOOM_STRETCH` unchanged. Leave Safari's `gesturechange` and `web/native/touch-wiring.ts` alone.
- AppKit's replays (`scripts/test/fixtures/mac-pinch/reference-replay/`) peak at 2.078–2.132 on `pinch-in-past-max-*`, with the magnifications summing to 4.9–7.9×. They reach 0.220–0.250 on the pinch-outs, with the magnifications going down to 0.012–0.17×. Every one ends at the limit.
- Ratchet files (`web-core-strokes-known.json`, `scenarios/strokes-known/mac/*.json`) only lose findings in this work. A new finding is a regression to fix, not to record.
- Commits end with the session's `Claude-Session:` line.

## Review Focus

1. A two-finger pan begun while the zoom is stretched, inside `WHEEL_REST`, should settle the zoom. It must never leave the zoom stuck past a limit.
2. A pinch resumed during the spring-back should pick the zoom up where the spring has it, without a jump.
3. A pinch that turns back while stretched should come back through the limit continuously.
4. A mouse ⌘-scroll notch at the limit should stay clamped, and it should also settle a stretch it interrupts.
5. ⌘+, ⌘−, the zoom buttons or find's glide while the zoom is stretched or springing back should leave it within the limits. The zoom label already shows `clampZoom`'s value.

---

### Task 1: The zoom stream

**Files:**
- Modify: `web/camera.ts`: the band functions and a zoom rebound.
- Modify: `web/wheel.ts`: `wheelAction`'s `notch`, the `WheelZoom` class, and `wheelOnCamera`'s route.
- Modify: `web/board-camera.ts`: `wheelZoom`, and `wheelPan` settling a stretch.
- Modify: `web/view.ts`: `wheelZoom`, delegating to `core`, beside `zoomAround` at `:274`.
- Test: `web/test/wheel.test.ts`, `web/test/board-camera.test.ts`.

**Interfaces:**
- Produces, in `web/camera.ts`:
  - `export interface ZoomBand { reach: number; c: number }`. `reach` is the most the band can stretch, in natural-log units. `c` is `rubber`'s stiffness.
  - `export const TRACKPAD_ZOOM_BAND: ZoomBand`. Use the provisional `{ reach: 0.15, c: 0.09 }` here; Task 2 fits it.
  - `export const TRACKPAD_ZOOM_REBOUND: number`. Start it at `APPKIT_REBOUND`; Task 2 fits it.
  - `export function bandZoom(raw: number, band: ZoomBand): number`. Within the limits it returns `raw`. Past one it returns `limit · e^rubber(ln(raw/limit), reach, c)`.
  - `export function unbandZoom(shown: number, band: ZoomBand): number`. This is its inverse, through `unrubber`.
  - `Camera.reboundZoom(focus: Point, w: number): void`. It moves the zoom back to `clampZoom(zoom)` with `rebound` axes at rate `w`, with z in log space. x and y follow so that the world point under `focus` stays there, then they are clamped with `inside(…, this.limits?.(z))` as `settle` does. With the zoom already within the limits, it does nothing.
- Produces, in `web/wheel.ts`:
  - `wheelAction` returns `{ zoom: number; notch: boolean }` for ⌃ and ⌘.
  - `export class WheelZoom`:
    - `constructor(camera: Camera)`
    - `get active(): boolean`
    - `step(c: Point, factor: number): Cam`. It returns the camera to show. The raw zoom is the shown zoom unbanded at the first step and after `end()`, then multiplied by `factor`. The shown zoom is `bandZoom(raw)`. The world point under `c` stays under `c`.
    - `idle(): void`. It ends the stream and calls `reboundZoom(lastFocus, TRACKPAD_ZOOM_REBOUND)`.
    - `end(): void`. It forgets the raw zoom.
  - `wheelOnCamera`'s `view` takes `wheelZoom(c: Point, factor: number, notch: boolean): void` in place of `zoomAround`. Keep the `zoom-slow` plant on `factor`.
- Produces, in `web/board-camera.ts`:
  - `readonly zoom: WheelZoom`
  - `wheelZoom(c: Point, factor: number, notch: boolean): void`
    - Not a notch: it ends `wheel`, takes `zoom.step`, calls `takeIn` and `camera.set` with the result, and re-arms `wheelRest`. That timer calls `zoom.idle()` if the zoom is active, else `wheel.idle()`.
    - A notch: if `zoom.active`, it calls `zoom.end()` first. It then clamps through `zoomAround`, as today.
  - `wheelPan` calls `zoom.idle()` first while `zoom.active`.
  - `camera.onRest` rests only when neither stream is active.

- [x] **Step 1: Write the failing tests**

In `web/test/wheel.test.ts`:
- `"a pinch's ⌃-wheel is no notch; a mouse's is"`
  - Assert `wheelAction({ deltaY: -3, deltaMode: 0, ctrlKey: true, … }).notch === false`.
  - Assert `.notch === true` for `deltaY: -100` in mode 0, and for `deltaY: -3` in mode 1.

In `web/test/board-camera.test.ts`, using `setup`, a view of 1000 × 800 and focus `{ x: 500, y: 400 }`:
- `"a ⌃-wheel pinch past 200 % stretches, never as far as it is pushed, and springs back to 200 % around the pointer once the stream rests"`
  - From zoom 1, take 60 steps of factor 1.05 at 8 ms each, then `tick(8, 200)`.
  - While pushing, assert `cam.zoom > 2` and `< 2 · e^0.15`.
  - At the end, assert `cam.zoom === 2`. Assert the world point first under the focus is still under it, within 0.5 pt.
- `"a pinch out past 25 % stretches below it and springs back to 25 %"`
  - Mirror the test above with factor 1/1.05.
  - Assert `cam.zoom` goes below 0.25 but stays above `0.25 · e^−0.15`, and ends at 0.25.
- `"a pinch taken up again mid-spring does not jump"`
  - Stretch past 200 %, then tick past `WHEEL_REST` plus 3 frames.
  - Take one step of factor 1.0001.
  - Assert the zoom moved less than 0.005.
- `"a pinch turned back while stretched comes back through 200 % without a jump"`
  - Stretch with 40 steps of 1.05, then take 80 steps of 1/1.05.
  - Assert no frame's zoom changes by more than 0.06, and the zoom ends below 2.
- `"a pan begun while the zoom is stretched settles the zoom"`
  - Stretch past 200 %, then call `wheelPan` 10 times at 8 ms each, inside `WHEEL_REST`.
  - After `tick(8, 200)`, assert `cam.zoom === 2`.
- `"a mouse's ⌘-scroll notch stays clamped at 200 %, and ends a stretch"`
  - Two cases. From zoom 1.9, call `wheelZoom(focus, 1.25, true)` and assert the zoom is 2. Then stretch first, notch, tick, and assert the zoom is 2.
- `"⌘+ while stretched leaves the zoom within the limits"`
  - Stretch, then call `zoomAround(focus, 2.5, true)` and `tick(8, 200)`. Assert the zoom is 2.

- [x] **Step 2: Run the tests and see them fail**

Run: `node --test web/test/wheel.test.ts web/test/board-camera.test.ts`

Expected: the new tests fail, `notch` undefined and `wheelZoom` not a function. The old tests pass.

- [x] **Step 3: Implement the interfaces above**

`zoomAround` keeps its `clampZoom` and still ends `wheel`. It also ends `zoom`.

- [x] **Step 4: Run the tests and see them pass**

Run: `node --test web/test/wheel.test.ts web/test/board-camera.test.ts web/test/camera.test.ts`

Expected: all pass.

- [x] **Step 5: Run the whole Node suite**

Run: `npm test`

Expected:
- `web-core-strokes.test.ts` fails, its findings on the past-limit strokes changed. Task 2 settles them.
- `feel-levels.test.ts` fails on the strokes that pass a limit. Task 3 settles those.
- Nothing else fails.

- [x] **Step 6: Commit**

Use the repo's commit style: a sentence of what changed and why, with the numbers.

### Task 2: AppKit's band and spring-back, fitted

**Files:**
- Create: `scripts/fit-zoom-band.ts`. It reads AppKit's replays and level 2's replays of the camera captures, and prints the error for each candidate.
- Modify: `web/camera.ts`: the values of `TRACKPAD_ZOOM_BAND` and `TRACKPAD_ZOOM_REBOUND`, with a one-line comment giving what they fit and how closely.
- Modify: `web/test/web-core-strokes-known.json`.
- Test: `web/test/board-camera.test.ts`.

**Interfaces:**
- Consumes: Task 1's `ZoomBand`, `bandZoom`, `TRACKPAD_ZOOM_BAND` and `TRACKPAD_ZOOM_REBOUND`, and `replayCapture` (`web/test/helpers/stroke-replay.ts`).

- [x] **Step 1: Write the fit script**

For each stroke in `scripts/test/fixtures/web-pinch/main-ae48c1b-camera/` that passes a limit in AppKit's replay (there are 30):
- Replay it through `replayCapture`, with the band and rate overridden through a module-level setter. Keep the setter out of the page's code path, as `planted` is.
- Score each stroke by the largest per-frame zoom gap, using `zoomGap` (`scripts/frames/gaps.ts`), against `mac-pinch/reference-replay/<stroke>.json`.
- Grid: `reach` from 0.05 to 0.30 by 0.01, `c` from 0.02 to 0.6 in 15 log steps, and `w` (1/s) from 8 to 30 by 1.
- Print the best 5 by the worst stroke's gap, then by the mean.

- [x] **Step 2: Run it and pick the values**

Run: `node scripts/fit-zoom-band.ts`

Expected: a table. Pick the best by worst stroke. Fit a stiffer band for zooming out than for zooming in only if one band leaves `pinch-out-fast-*` more than 0.05 worse than `pinch-in-past-max-*`. If you do, `ZoomBand` grows `{ in: …, out: … }` and Task 1's tests stay as they are.

- [x] **Step 3: Pin the fit in a test**

Add `"a trackpad pinch stretches past 200 % as far as AppKit's did on the owner's pinch-in-past-max-1: 213 %"` to `web/test/board-camera.test.ts`.
- Replay `mac-pinch/reference-replay/pinch-in-past-max-1.json`'s magnifications as ⌃-wheel steps.
- Assert the peak zoom is within 0.03 of 2.132.

- [x] **Step 4: Run level 2**

Run: `node --test web/test/web-core-strokes.test.ts`

Expected: it fails only because findings are gone. Remove the gone strokes from `main-ae48c1b-camera`'s lists in `web-core-strokes-known.json`, then run it again.

Expected: it passes. Record in the commit how many `curve` findings went, from 30.

- [x] **Step 5: Commit**

### Task 3: Captures of the new zoom, and the browsers' ratchets

**Files:**
- Create: `scripts/test/fixtures/web-pinch/<build>-camera/` and `<build>-native/`, with their `-spread.json` files. `<build>` is `zoom-band-<short sha of Task 2's commit>`.
- Modify:
  - `web/test/feel-levels.test.ts:17` (`BUILDS[0]`), and its header comment's build name.
  - `web/test/web-core-strokes-known.json`: rename the key to the new camera build and re-derive its findings.
  - `scenarios/strokes.e2e.ts:28`: the default `STROKES_FROM`, and its comment at `:27`.
  - `scenarios/strokes-known/mac/{chromium,firefox,webkit}.json`.
  - `TESTING.md`, if it names the capture build.
- Delete: `scripts/test/fixtures/web-pinch/main-ae48c1b-*`, once nothing reads them (`git grep main-ae48c1b`, outside `docs/superpowers/plans`).

The pans' captures (`pans-2ba8656-*`) stay, as no pan zooms.

- [x] **Step 1: Capture in camera mode**

Leave the Mac alone while this runs. It takes about 10 minutes.

```bash
node scripts/web-fixture.ts \
  --build zoom-band-<sha> --pan camera --repeats 3
```

Expected: 41 files in `…/zoom-band-<sha>-camera/`, and a spread file in which no stroke is above 0.2.

- [x] **Step 2: Capture in native panning**

```bash
node scripts/web-fixture.ts \
  --build zoom-band-<sha> --pan native --repeats 3
```

Expected: the same, in `…-native/`.

- [x] **Step 3: Check that the captures show the band**

`pinch-in-past-max-1`'s camera capture should peak above 2.05 and end at 2.

If not, the page didn't take the new path. Debug it through `.claude/skills/debugging-breezy` before going on.

- [x] **Step 4: Point level 2 and its calibration at the new build**

Run: `node --test web/test/feel-levels.test.ts web/test/web-core-strokes.test.ts`

Expected: calibration passes. The ratchet's findings for the new build are no more than Task 2's, stroke for stroke. Write them in.

- [x] **Step 5: Run level 3 on this Mac and update its ratchets**

```bash
STROKES_WRITE=1 \
  node --test scenarios/strokes.e2e.ts
```

Expected:
- Each browser's `curve` findings shrink, and no stroke gains a rule.
- Diff each `strokes-known/mac/*.json` against main's, every rule, before committing.
- A stroke that gains a rule is a regression: stop and debug it.

- [x] **Step 6: Run the whole Node suite and the plants**

Run: `npm test && node scripts/plants.ts --level L1`, then `node scripts/plants.ts --level L6 --where strokes`

Expected: all pass. `zoom-slow` and `native-scroll-scale` read `caught`.

- [x] **Step 7: Commit, push and open the PR**

Run the strokes job on the branch:

```bash
gh workflow run nightly.yaml \
  --ref zoom-band --field only=strokes
```

Watch it as `AGENTS.md` requires, with a watcher that wakes on the first failed job.
