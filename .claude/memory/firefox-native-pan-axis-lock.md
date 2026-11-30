---
name: firefox-native-pan-axis-lock
description: Why native panning in Firefox travels less than its wheel deltas (APZ axis lock), and that a replayed gesture's first ~50 ms arriving at once was the poster's cold start, not Firefox; measured 2026-11-30
metadata:
  node_type: memory
  type: project
  originSessionId: 8db6dca5-0770-427f-aefe-8b7e684ef113
  modified: 2026-11-30T17:09:35.095Z
---

Measured 2026-11-30 (#331, closed) in Playwright's Firefox 157 on macOS 27.2.1, with every wheel event logged:

- **Firefox drops no wheel deltas.** The page's deltas always sum to what was posted, momentum included; camera mode travels exactly that.
- **Native panning loses each gesture's minor axis to Firefox's APZ axis lock** (11 of 16 owner pans; `pinch-pan-13` y −49 of −117). `apz.axis_lock.mode=0` makes every pan travel exactly its deltas; mode 2 (sticky) is the default's behaviour. Main's code loses it too: not Breezy's.
- **Firefox does not hold a gesture's first ~50 ms** (corrected 2026-11-30, #353, Firefox 159): the "first events gathered into one" were `scripts/post-stroke.swift`'s, its first event made cold and posted 23–41 ms late, those due meanwhile at once after it. Warmed up, the page gets a pan's first delta 0–15 ms after its posting. Captures taken before still carry it; the poster's `late by` and a capture's `posted` show it.
- **Synthetic wheel input in headless Firefox goes the whole way**, so level 3 holds a pan to its own deltas (`travelGap`, #338), not to a real capture's rest.

**Why:** a day went into suspecting macOS 27.2, the harness and Breezy's code before toggling the pref proved it.
**How to apply:** a native-pan travel gap in Firefox is axis lock until shown otherwise; check `apz.axis_lock.mode=0` first. Whether native panning should keep Firefox's axis lock is an open owner decision (the Mac app frees AppKit's, #327). Related: [[appkit-edge-findings]], [[native-feel-reference-testing]].
