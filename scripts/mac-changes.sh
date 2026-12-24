#!/bin/bash
# Says whether a change needs GitHub's Mac, for Main's changes job: scripts/mac-changes.sh EVENT prints false for a pull
# request whose every changed file the Mac app neither builds nor reads, and for a push to main where every file that
# differs from the latest release's commit is such a one, or is Main changed only in jobs no release comes of, so that
# no release goes out with the app as it was. True for
# all else: the schedule, a run started again, a release that cannot be told or fetched, an empty diff, a diff that fails.
# scripts/mac-changes.sh --spared prints those of stdin's files that need none.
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

# What makes the release beside the app, and needs no Mac on a pull request: the script of its feed
releases() {
  [ "$1" = scripts/appcast.ts ]
}

if [ "${1:-}" = --spared ]; then
  while IFS= read -r f; do
    if spared "$f"; then echo "$f"; fi
  done
  exit 0
fi

# The commit of the release that is out, the one Sparkle's feed is read from, with its feed and its app: not the newest
# tag, which a push gets whether or not its release follows, so a release that failed, was cancelled or was skipped is
# made up for by the next push. Its tree is all that is compared, so the clone may be shallow
released() {
  local tag
  tag=$(timeout 30 gh api "repos/${GITHUB_REPOSITORY:-}/releases/latest" | jq --raw-output --exit-status '
    select(.draft == false and .prerelease == false and ([.assets[] | select(.state == "uploaded") | .name]
      | index("appcast.xml") != null and any(endswith("-macos.zip")))) | .tag_name') || return 1
  [[ "$tag" =~ ^v[0-9]+(\.[0-9]+)*$ ]] || return 1
  timeout 60 git fetch --quiet --no-tags --depth=1 origin "+refs/tags/${tag}:refs/released" || return 1
  git rev-parse --verify --quiet 'refs/released^{commit}'
}

# Main's text the release comes of, at the commit $1: all above its jobs, and the release job, each job it needs and
# theirs, as scripts/test/mac-changes.test.ts holds them; a comment above the job after one of them counts as its own
releasing() {
  git show "${1}:.github/workflows/main.yaml" \
    | awk '/^jobs:/ { jobs = 1; next } !jobs { print; next } /^  [A-Za-z0-9_-]+:/ { keep = ($1 ~ /^(changes|version|macos-build|appcast|release):$/) } keep'
}
# whether the release that is out came of Main's text as it is now: only then a push's change to Main needs no Mac
released_alike() {
  local was now
  was=$(releasing "$1") && now=$(releasing HEAD) && [ -n "$now" ] && [ "$was" = "$now" ]
}

mac=true
base=
# a pull request is checked out as its merge into main, whose first parent is main
if [ "${1:-}" = pull_request ] && git rev-parse --verify --quiet 'HEAD^2' > /dev/null; then
  base='HEAD^1'
# a run started again is a person asking for the release
elif [ "${1:-}" = push ] && [ "${GITHUB_RUN_ATTEMPT:-}" = 1 ]; then
  base=$(released) || base=
fi
# a name git quotes is on no list
if [ -n "$base" ] && files=$(git diff --no-renames --name-only "$base" HEAD) && [ -n "$files" ]; then
  mac=false
  while IFS= read -r f; do
    if [ "$f" = .github/workflows/main.yaml ] && [ "$1" = push ] && released_alike "$base"; then continue; fi
    if ! spared "$f" || { [ "$1" = push ] && releases "$f"; }; then
      echo "needs the Mac: $f" >&2
      mac=true
      break
    fi
  done <<< "$files"
fi
echo "$mac"
