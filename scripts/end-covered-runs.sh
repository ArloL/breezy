#!/bin/bash
# Ends the older runs of Main on main that only wait for one of GitHub's Macs, for main.yaml's covered-runs job, so that
# the Macs go to the newest commit and to pull requests. Never fails: whatever it cannot tell, it leaves alone.
set -uo pipefail

# a run may be ended once deploy and relay are listed, and release too unless macos-build still waits, so that no job
# that publishes is yet to be created, and every job not completed is queued for a Mac with no runner; a run with a red job is
# left to read, a re-run to whoever asked for it
# shellcheck disable=SC2016
waiting='.total_count == (.jobs | length)
  and (["deploy", "relay"] - [.jobs[].name] == [])
  and any(.jobs[]; .name == "release" or (.name == "macos-build" and .status == "queued"))
  and ([.jobs[] | select(.status != "completed")] | length > 0 and all(
    .status == "queued" and (.runner_id // 0) == 0 and any(.labels[]; startswith("macos"))))
  and all(.jobs[] | select(.status == "completed"); .conclusion == "success" or .conclusion == "skipped")'
# so that commits coming faster than Macs still get a release and a desktop run: after this many ended in a row, the next
# is left to its Macs. One, so every second run keeps them: with more, releases may lie four Mac waits apart
limit=1

api() { timeout 30 gh api "repos/${GITHUB_REPOSITORY}/$1" "${@:2}"; }

runs=$(api 'actions/workflows/main.yaml/runs?branch=main&event=push&per_page=50' \
  | jq -r --argjson own "$GITHUB_RUN_NUMBER" '.workflow_runs | map(select(.run_number < $own)) | sort_by(.run_number)[] | [.id, .head_sha, .status, .conclusion // "-", .run_attempt] | @tsv') \
  || exit 0

ended=0
while read -r id sha state conclusion attempt; do
  [ -n "$id" ] || continue
  if [ "$state" = completed ]; then
    if [ "$conclusion" = cancelled ]; then ended=$((ended + 1)); else ended=0; fi
    continue
  fi
  if [ "$ended" -ge "$limit" ] || [ "$attempt" != 1 ] \
    || ! api "actions/runs/${id}/jobs?per_page=100" | jq --exit-status "$waiting" > /dev/null \
    || [ "$(api "compare/${sha}...${GITHUB_SHA}?per_page=1" | jq -r .status)" != ahead ]; then
    ended=0
    continue
  fi
  # asked last, right before the run is ended: a newer commit's run does this itself
  [ "$(api git/ref/heads/main | jq -r .object.sha)" = "$GITHUB_SHA" ] || exit 0
  # forced, or its required check runs all the same and is red; nothing of it has started that would need to clean up
  if api "actions/runs/${id}/force-cancel" --method POST > /dev/null; then
    ended=$((ended + 1))
    echo "::notice::ended run ${id} of ${sha}, which waited for a Mac: this run covers it"
  fi
done <<< "$runs"
