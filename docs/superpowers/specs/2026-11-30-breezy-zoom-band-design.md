# Breezy: the trackpad pinch's zoom band on the web

**Why.** The owner pinched past 25 % and 200 % in Firefox on the Mac and the zoom stopped dead. AppKit stretches the same strokes to 23.9 % and 213 % and springs back (d4518d9). The goal is native feel, with AppKit's replays of the owner's strokes as the reference.

**Today.** Firefox and Chrome send a trackpad pinch as ⌃-wheel events, in camera mode and in native panning. Both go through `wheelOnCamera`, then `BoardCamera.zoomAround`, then `clampZoom`. Safari's `gesturechange` takes the same clamp. Only the touch pinch in camera mode stretches (`Camera.stretchZoom`, UIKit's band, up to about 1.5×).

## Goals

- A ⌃-wheel pinch past a limit stretches with AppKit's stiffness and springs back around the pointer once the stream rests. This works in camera mode and native panning, in Firefox and Chrome.
- The owner's `pinch-in-past-max-*` and fast pinch-out strokes come closer to AppKit's at the level 2 replays (`web/test/web-core-strokes.test.ts`). The `curve` findings in `web-core-strokes-known.json` shrink, and none are added.

## Non-goals

- iOS's native-mode touch pinch (`web/native/touch-wiring.ts`), which gets its own PR with UIKit's band.
- Safari's gesture events. They share `zoomAround`, so they may come along, but they are not judged here.
- Changing the camera-mode touch pinch's band.

## Anti-goals

- A mouse's notched ⌘-scroll or ⌃-wheel that bounces. A delta at `MAX_ZOOM_DELTA` or in line or page mode stays clamped.
- A stretch that jumps when the stream resumes during its spring-back. The spring is taken up where it stands, as `WheelPan` does for a pan.

## Constraints

- Firefox and Chrome send no end to a ⌃-wheel pinch, so fingers held still cannot be told from fingers lifted. The spring-back starts after the stream rests (`WHEEL_REST`, 120 ms), so a pinch held still past a limit springs back where AppKit holds the stretch until the fingers lift. This is a known limit, as the owner decided (#350): none of the owner's strokes holds still past a limit, and none is recorded for it. Safari's gesture events do mark a pinch's end, and its pinch holds the stretch until `gestureend` (`BoardCamera.pinchZoom` and `pinchEnd`, #349).
- Level 2 is held to Firefox's real-input captures of the strokes (`feel-levels.test.ts`), and those captures come from one build. Changing the zoom's path means capturing again (Playwright's Firefox, about 3 minutes), in the same PR.

## Approaches

- **A. A zoom stream beside `WheelPan` in `web/wheel.ts` (chosen).** It keeps the raw zoom the deltas ask for, shows it banded, and settles on rest through `Camera.settle`. It is pure and replayable in Node, and follows how the wheel's pan already works.
- **B. Turn ⌃-wheel bursts into `Input`'s touch pinch.** That reuses the stretch and the settle, but the code is built around pointers, returns early in native mode, and carries UIKit's 1.5× band.

## Left to the builder

- The band's stiffness, fitted to AppKit's replays of the past-limit strokes (about 6 % past the limit at full pull), and the spring-back's rate (`APPKIT_REBOUND` or a fit).
- Whether native panning's layout needs to be skipped while the zoom is stretched.
- A test at the lowest level that shows the stop, first red against today's clamp.
