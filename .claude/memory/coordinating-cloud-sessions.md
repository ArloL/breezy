---
name: coordinating-cloud-sessions
description: "When coordinating breezy work across cloud sessions, review and merge their PRs yourself; escalate only what needs the owner"
metadata:
  node_type: memory
  type: feedback
  originSessionId: c99283f2-2834-434d-a75b-08e377036229
  modified: 2026-12-02T09:28:32.168Z
---

When I coordinate work across Claude Code on the web sessions (2026-12-02), the owner wants me to review each PR they open, merge it (rebase, the only method allowed) once every job is green and the review has no findings, and bring only the PRs that need them to their attention. I may comment on PRs and answer sessions' questions where that's reasonable.

**Why:** the owner answers session questions in chat "to their best ability", without the other sessions' PRs in view. Two sessions contradicted each other (#400 built a lift detector, and #401 recorded that a page can't find the lift "as the owner ruled").

**How to apply:**
- Cloud sessions open their PRs as drafts: `gh pr ready` them before `gh pr merge`.
- Sessions keep pushing after review (rebases, follow-ups). Merge only the SHA you reviewed (`gh pr merge --match-head-commit`), and range-diff a moved head before merging it.
- Check new PRs against each other's claims, not only against main.
- Route work by label: `where: linux` (cloud), `where: m1` (needs the M1's screen or devices), `owner`. The M5's screen is in use, so UI work goes to the M1.
- Related: [[ci-probe-economy]].
