---
name: macos-runner-capacity
description: a desktop/macos job cancelled with no runner is GitHub's arm64 capacity; rerun-unstarted.yaml asks again once — don't race it
metadata:
  type: project
---

On 2026-11-30 and 2026-12-01, `desktop`, `macos` and nightly jobs (`macos-latest`) sat queued for hours and many were cancelled with no runner. The annotations said "The job was not acquired by Runner of type hosted even after multiple attempts" and "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times". At the time only 3 macOS jobs were running account-wide, and scheduled runs started up to 13 h late.

**Why:** that is GitHub's capacity, not breezy's. `.github/workflows/rerun-unstarted.yaml` already reruns a failed run's never-started jobs, once, on attempt 1. On 2026-12-01 three manual `gh run rerun --failed`, sent seconds after the run completed, beat it, and it failed with "cannot be rerun; This workflow is already running".

**How to apply:** read a cancelled job's annotations (`gh api repos/ArloL/breezy/check-runs/<job>/annotations`) before treating it as a failure. Leave attempt 1's rerun to the workflow. Rerun by hand only when attempt 2 or later also never started. A watcher must not take attempt 1's cancelled job as the run's end. Ask before cancelling other repos' runs to free runners. Superseded main runs may be cancelled with the owner's OK. See [[ci-probe-economy]].
