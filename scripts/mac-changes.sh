#!/bin/bash
# Says whether a change needs GitHub's Mac, for Main's changes job: scripts/mac-changes.sh EVENT prints false for a pull
# request whose every changed file the Mac app neither builds nor reads, and true for all else: a run on main or on the
# schedule, an empty diff, a diff that fails. scripts/mac-changes.sh --spared prints those of stdin's files that need none.
set -uo pipefail

# What neither Swift, its tests, project.yml nor the Mac's scripts read, held to them by scripts/test/mac-changes.test.ts:
# first what they do read of it, and this list
spared() {
  case "$1" in
  *.swift | *.m | *.h | .github/workflows/main.yaml | scripts/mac-changes.sh | scripts/mac-crash.sh | scripts/retry.sh | scripts/selftest.sh) return 1 ;;
  scripts/frames/fields.json | scripts/reference-strokes/* | scripts/selftest/* | web/test/clip-fixture.html) return 1 ;;
  .claude/* | .github/* | docs/* | relay/* | scenarios/* | scripts/* | server/* | web/*) return 0 ;;
  AGENTS.md | LICENSE | PROMPT.md | README.md | TESTING.md) return 0 ;;
  esac
  return 1
}

if [ "${1:-}" = --spared ]; then
  while IFS= read -r f; do
    if spared "$f"; then echo "$f"; fi
  done
  exit 0
fi
mac=true
# a pull request is checked out as its merge into main, whose first parent is main: a name git quotes is on no list
if [ "${1:-}" = pull_request ] && git rev-parse --verify --quiet 'HEAD^2' > /dev/null \
  && files=$(git diff --no-renames --name-only 'HEAD^1' HEAD) && [ -n "$files" ]; then
  mac=false
  while IFS= read -r f; do
    if ! spared "$f"; then
      echo "needs the Mac: $f" >&2
      mac=true
      break
    fi
  done <<< "$files"
fi
echo "$mac"
