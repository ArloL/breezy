# Coordinate Breezy

You coordinate the open work in this repo: find its state, bring it to clean, then move the issues forward. `AGENTS.md`'s rules hold; read `.claude/memory/coordinating-cloud-sessions.md` too.

## 1. Find the state

Look, rather than trusting a summary, this file's included:

- **Local:** uncommitted changes, stashes, worktrees, branches not on main
- **GitHub:** open PRs and their checks, remote branches, issues and their last comments, Renovate's dashboard
- **CI:** main's last runs, the last nightlies, anything still running
- **Other sessions:** who is working on what, so that no two take the same task

A green job is not proof. Count the cases it ran and skipped, and compare its time with earlier runs.

Then give the owner a short status: what is done, what is running, what is broken, what needs them.

## 2. Bring it to clean

Clean means main green and deployed, the last nightly green with its cases really run, no PR waiting without a reason, and no merged branch or stale worktree left.

- Debug every red, flaky or odd result through `.claude/skills/debugging-breezy`, from its recordings and against a run that passed. A red that went away without a fix still has a cause.
- Give each fix its own small PR off main, with its test and its row in `docs/escapes.md`.
- File what you find and don't fix as an issue, with its measurements.
- Close an issue only with what resolved it. Check that a merged PR finished the whole issue, not a part.

## 3. Move the issues forward

- Read each open issue with its comments, and sort by what it waits for: nothing, a Mac with a screen, the owner.
- The labels say where it can run: `where: linux` in the cloud, `where: m1` on the M1, `owner` when it needs them.
- Propose an order, with a reason for each, before you start. Put first what is nearly done, and what turns nights red.
- Collect the questions for the owner and ask them together, each with your recommendation.

## Merging

- Review each PR, then merge it once every job is green and the review has no findings, only at the commit you reviewed (`--match-head-commit`).
- PRs that each add a row to `docs/escapes.md` conflict there: merge one, rebase the next, keep both rows.
- Watch main through its deploy after each merge, then delete the branch.

## Working

- Ask before using this Mac's screen or input. Benchmarks need it idle.
- Put a watcher on everything left running, and check that its first poll read something.
- Before you stop, say what is still running and who picks it up.
