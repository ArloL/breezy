---
name: native-feel-reference-testing
description: "Breezy's pan/zoom/bounce measured against native NSScrollView reference apps, and native panning beside the camera: Mac and web done by 2026-11-30, the iPhone's UIKit twin not begun"
metadata:
  node_type: memory
  type: project
  originSessionId: a7f3b882-e6ff-4486-a48c-c78deacb57b8
  modified: 2026-12-02T12:00:00.000Z
---

The owner wants panning and zooming to feel like a native iOS/Mac app, "whatever it takes": recorded native behaviour as ground truth, the same input replayed into Breezy, compared frame by frame.

**Why:** tuning by feel loops ("feels off", "too slow"); the owner suggested recording native behaviour and replaying it.

**Where it stands (2026-12-02):** every plan of it so far is finished on main, each with a Status section saying what merged and where main differs:
- `docs/superpowers/plans/2026-11-10-breezy-native-reference.md`: the reference app, replay helper and the trackpad's edge against AppKit (#275).
- `docs/superpowers/plans/2026-11-10-breezy-native-panning.md`: native panning (#277, #278), opt-in by `?pan=native` or the menu; the camera is still every platform's default. Its Task 7 (screen tracker, experimental coast) is superseded by the rules over frames.
- `docs/superpowers/plans/2026-11-11-breezy-native-reference-2.md`: frames, That Looked Off and the rules over frames on the Mac, up to the Mac's plants (Task 10, 90499db, #311). Its Step 3, the iPhone's UIKit twin and Android, has no plan yet.
- `docs/superpowers/plans/2026-11-26-breezy-native-reference-2-web.md`, `2026-11-26-breezy-feel-levels.md` and `2026-11-30-breezy-zoom-band.md`: the web's frames, the owner's strokes judged at four levels (`TESTING.md`, "Feel, at four levels"), and the trackpad's zoom band.

**Still the owner's call:** Firefox on the Mac with a trackpad, native by default? From the camera's and native panning's findings in `scripts/test/web-pinch-known.json`, and the owner's feel. The iPhone's mode waits for the UIKit twin; Android keeps the camera.

**Gone:** the branches `spike/native-pan` (at 8e5c150d3cdd8374f8850cc11b5f24a02173d5a5) and `try/bounded-canvas` (at fbcfad039b223661bfc88fb7beff7f0b111c2759, the 2026-11-10 flight recordings and reference runs) were deleted on 2026-12-02; while GitHub holds the commits, `git push origin <sha>:refs/heads/<name>` brings one back. The `.superpowers/sdd` ledgers are gone too: the plans' Status sections replace them.

**Learned on the way:**
- Posted CGEvents never zoom NSScrollView, so pinches replay inside the apps (`Reference/RawReplay.swift`, Breezy's `-BreezyReplay`).
- Recorders take events from `NSApplication.nextEvent`: monitors miss what NSScrollView pulls itself (fast pinch ends), and a CGEventTap sees about 8× what AppKit applies.
- A reference app that draws a board starves live pinches (4–14 fps): it draws nothing (#302).
- The owner's strokes are kept in `scripts/reference-strokes/` (the 41 pinches in `pinches/`), not `build/`.

**How to apply:** follow the plans and the rules over frames, not more heuristic tuning. Measured facts are in docs/superpowers/specs/2026-10-07-breezy-touch-native-feel-design.md and the native reference specs; trackpad traces in web/test/trackpad-edge.json. See [[appkit-edge-findings]], [[ios-native-scroll-quirks]], [[trackpad-edge-findings]].
