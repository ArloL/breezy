---
name: appkit-edge-findings
description: What replaying the owner's trackpad strokes into AppKit, Firefox and WheelPan showed, and the setup quirks that took rounds to find
metadata:
  type: project
---

Measured 2026-11-10, macOS 27.0.1, Firefox 159, MacBook trackpad:

- AppKit's rubber band is far stiffer than UIKit's: 1,092 pt pushed past the edge stretched 50 pt. WheelPan (UIKit band, c = 0.5) stretches 4–8× as far.
- AppKit runs its own coast and stops short of the momentum deltas (545 pt of deltas moved 261); browsers and WheelPan apply them 1:1. A stock NSScrollView does the same, so it isn't the reference's doing.
- Firefox's native scrolling matches AppKit's stretch within ~15 % and holds it under a resting finger; flick impacts match neither.
- Setup: NSScrollView takes a gesture's events after the first on a background thread (responsive scrolling); override scrollWheel to see them. A held finger sends no events; Firefox and AppKit merge events (check delta sums, not counts); a browser's deltaX = −scrollingDeltaX.
- AppKit zooms a pinch about the cursor, not its events' location; replayed NSEvents have no window (location on screen). RawReplay warps the cursor per event (2026-11-24).
- Zoomed out, AppKit's bounce springs back short of the edge and stays: 4 px at 25–35 % on 2x, 4–10 px below 100 % on 1x (CI's runners are 1x). Reproduce CI's 1x here: copy the .app, add NSHighResolutionCapable false to its Info.plist, `codesign --force --deep --sign -` (2026-11-26).
- A probe NSScrollView ignores directly called scrollWheel(with:) unless a subclass overrides it (responsive scrolling).
- Accessibility and Screen Recording are granted to Visual Studio Code (the host app), so the replay helper and screencapture run from the session itself. Automation over System Events too, since 2026-11-30 (web-fixture.ts fronts Playwright's Firefox with it; without it, -1743). On macOS 27 the owner found it in System Settings by the Automation pane's URL: `open "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"`; don't guess its menu names.
- AppKit springs a stretch back from momentum on Chromium's curve, (x0 + 0.31·v·t)·e^(−12.5·t), with v the finger's speed over its last 50 ms (a time, not a count of events: Firefox can hand a page a flick's first 169 pt in one frame), not momentum's deltas: 0.5–4.3 pt rms on the 12 edge strokes whose momentum began stretched; a coast meeting the edge does the same from its own speed (2026-12-02, #389).
- macOS hands a straight stroke's momentum to one axis (the other delta exactly 0, where the finger's had ±1–3): WheelPan tells momentum by it 10–27 ms after the lift, where a run of falling deltas took 44–120. Where the lift is not told (diagonal momentum, a pan with no momentum events, whose end AppKit still coasts 10–21 pt past) the owner holds AppKit's coast as the platform's (#386); where it is, level 2's flicks still part on 2026-12-02: the three telling events are applied before the coast (34–558 pt) and the coast starts at 1.4–2× the finger's speed.
- **AppKit's coast (2026-12-19, #426):** the cube root of its speed falls evenly, 0.0794 each 50 ms at any speed, so it rests after ∛v / 0.00159 ms and v × that / 4 pt. No fixed share per ms fits. It holds on the edge set's two open coasts too. The start speed is the finger's only to about 13 %: AppKit's own replays vary by up to 20 %.
- **Browsers hand wheel events over late and merged:** replay a WheelPan change with its events shifted a few ms before trusting one capture. Two captures of one build rested pan-flick-3 at 3,925 and 2,564 pt, over one event in the same ms as the next.
- A change to WheelPan's pan path drifts level 2's calibration (web/test/feel-levels.test.ts) from the pans' camera-mode captures: captures keep each wheel event (`wheels`), which level 2 replays at its own time, as a frame's sum hides what WheelPan reads; they are taken again on the Mac with `node scripts/web-fixture.ts --build pans-<sha> --pan camera --strokes scripts/reference-strokes/pans --wide --repeats 3`.

**Why:** these took several failed batches to find; they decide the next step for the trackpad feel.
**How to apply:** start from the spec's "Spike verdict"; re-run with `node scripts/reference-batch.ts` (helper: `swift scripts/replay-helper.swift`, dev server up, one Firefox tab). Related: [[native-feel-reference-testing]], [[trackpad-edge-findings]].
