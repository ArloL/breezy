---
name: macos-runner-capacity
description: a desktop/macos job cancelled with no runner is GitHub's arm64 capacity; nothing reruns it, so rerun it by hand
metadata:
  type: project
---

On 2026-11-30 and 2026-12-01, `desktop`, `macos` and nightly jobs (`macos-latest`) sat queued for hours and many were cancelled with no runner. The annotations said "The job was not acquired by Runner of type hosted even after multiple attempts" and "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times". At the time only 3 macOS jobs were running account-wide, and scheduled runs started up to 13 h late.

**Why:** that is GitHub's capacity, not breezy's. `rerun-unstarted.yaml`, which reran such jobs once, was removed on 2026-12-23.

**How to apply:** read a cancelled job's annotations (`gh api repos/ArloL/breezy/check-runs/<job>/annotations`) before treating it as a failure. Rerun it by hand with `gh run rerun <run> --failed`, unless the run is superseded. Ask before cancelling other repos' runs to free runners. Superseded main runs may be cancelled with the owner's OK. See [[ci-probe-economy]].
