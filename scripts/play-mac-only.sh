#!/bin/bash
# Plays the cases marked needsMac (scenarios/platform/page.ts) of the files given, and fails unless one at least was
# played on macOS and passed: with no mark left, or elsewhere, where they are skipped, node --test --test-only passes
# having played none.
set -euo pipefail
tap=$(mktemp)
trap 'rm -f "$tap"' EXIT
node --test --test-only --test-force-exit --test-reporter=spec --test-reporter-destination=stdout \
  --test-reporter=tap --test-reporter-destination="$tap" "$@"
# a case's own line, not a file's, which node counts as a pass where it played nothing
if ! grep -E '^ *ok [0-9]+ - ' "$tap" | grep -vE '# (SKIP|TODO)|\.ts$' >/dev/null; then
  echo "no case marked needsMac was played: $*" >&2
  exit 1
fi
