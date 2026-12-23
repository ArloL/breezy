#!/bin/bash
# Says whether a change needs Main's pages job, the browser tests on Linux: scripts/pages-changes.sh EVENT prints false
# for a pull request whose every changed file they neither build nor read, and true for all else: a run on main or on
# the schedule, an empty diff, a diff that fails. scripts/pages-changes.sh --spared prints those of stdin's files that
# need none.
set -uo pipefail

# What neither the web app's build (scripts/build-site.sh, which copies the server's sync.php), the tests under
# scenarios/ nor the job itself read, held to them by scripts/test/pages-changes.test.ts: the Swift apps, the relay,
# the docs and the instructions. All else needs it: web, scenarios, scripts, server, the workflows, the tools' pins
spared() {
  case "$1" in
  .github/* | mise*.toml | package*.json | tsconfig*.json | web/* | scenarios/* | scripts/* | server/*) return 1 ;;
  *.swift | *.m | *.h | *.xcassets/* | *.entitlements | *.plist | project.yml) return 0 ;;
  .claude/* | Breezy/* | BreezyKit/* | BreezyUITests/* | Reference/* | ReferenceIOS/* | ReferenceIOSTests/* | ReferenceTests/* | docs/* | relay/* | tools/*) return 0 ;;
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
pages=true
# a pull request is checked out as its merge into main, whose first parent is main: a name git quotes is on no list
if [ "${1:-}" = pull_request ] && git rev-parse --verify --quiet 'HEAD^2' > /dev/null \
  && files=$(git diff --no-renames --name-only 'HEAD^1' HEAD) && [ -n "$files" ]; then
  pages=false
  while IFS= read -r f; do
    if ! spared "$f"; then
      echo "needs the pages: $f" >&2
      pages=true
      break
    fi
  done <<< "$files"
fi
echo "$pages"
