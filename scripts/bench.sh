#!/bin/sh
# Runs the benchmark on copies of the given boards: scripts/bench.sh LABEL RUNS BOARD...
# Appends one JSON line per run to $BENCH_OUT, build/bench.jsonl by default, of the Release build in $BENCH_BUILD,
# build by default.
set -e
app=${BENCH_BUILD:-build}/Build/Products/Release/Breezy.app/Contents/MacOS/Breezy
out=${BENCH_OUT:-build/bench.jsonl}
label=$1 runs=$2
shift 2
for board in "$@"; do
  name=$(basename "$board")
  name=${name%.*}
  for _ in $(seq "$runs"); do
    dir=$(mktemp -d)
    cp "$board" "$dir/run.breezy"
    # the display must be awake for rendering to cost what it costs; a stuck run still ends
    caffeinate -u -t 45 >/dev/null 2>&1 &
    sleep 1
    ( sleep 90; pkill -f "BreezyBench $dir" ) >/dev/null 2>&1 &
    "$app" -ApplePersistenceIgnoreState YES -NSAutomaticSpellingCorrectionEnabled NO -BreezyBoard "$dir/run.breezy" -BreezyBench "$dir/out.json" 2>/dev/null
    # nothing is drawn in a window behind a full screen app, and a zoom costs half
    if ! jq --exit-status 'del(.hidden) | [.[] | objects | select(has("visible")) | .visible] | all' "$dir/out.json" >/dev/null; then
      echo "$label on $name ran in a window not on screen: show its desktop, not a full screen app" >&2
      rm -rf "$dir"
      exit 1
    fi
    echo "{\"label\":\"$label\",\"board\":\"$name\",\"r\":$(cat "$dir/out.json")}" >> "$out"
    rm -rf "$dir"
  done
done
