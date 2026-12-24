#!/bin/bash
# Runs main's macos-build once more, on another Mac, where its runner stopped answering: for rerun-hung-build.yaml.
# scripts/rerun-hung-build.sh RUN_ID SHA
# A hung runner overruns the job's limit and never reports how its step ended; a build or test that hangs on a live
# runner is ended with every step reported, and stays red, as does every other failure.
set -euo pipefail
run=$1 sha=$2

api() { timeout 30 gh api "repos/${GITHUB_REPOSITORY}/$1" "${@:2}"; }

job=$(api "actions/runs/${run}/jobs?per_page=100" --jq '.jobs[]
  | select(.name == "macos-build" and .conclusion == "cancelled" and any(.steps[]; .status != "completed")) | .id')
[ -n "$job" ] || { echo "macos-build was not lost with its runner"; exit 0; }
api "check-runs/${job}/annotations" --jq '.[].message' | grep --quiet '^The job has exceeded the maximum execution time' \
  || { echo "macos-build was not ended for running too long"; exit 0; }
# a newer commit's run releases this one's changes, and an older release after it would take its place
head=$(api git/ref/heads/main --jq .object.sha)
[ "$head" = "$sha" ] || { echo "::notice::main has moved on to ${head}, whose run releases"; exit 0; }
api "actions/jobs/${job}/rerun" --method POST > /dev/null
echo "::notice::macos-build of run ${run} lost its runner: run again"
