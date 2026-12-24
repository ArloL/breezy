#!/bin/bash
# Runs a command that only needs the network, up to TRIES times: each try ended after LIMIT seconds, the Nth failed one
# followed by N times WAIT seconds. Exits as the last try did, 124 when it was ended.
# RETRY_CLEAN, if set, is run by bash before each further try, to remove what the last one left half done.
# scripts/retry.sh TRIES LIMIT WAIT COMMAND…  (the Mac has no timeout, and bash 3.2)
set -uo pipefail
tries=$1 limit=$2 wait=$3
shift 3

# a group of its own for each command, so that what it started ends with it
set -m
pid='' dog=''
over=$(mktemp -u)
trap 'kill -KILL -- ${pid:+-$pid} ${dog:+-$dog} 2>/dev/null; exit 143' INT TERM

for ((try = 1; ; try++)); do
  "$@" &
  pid=$!
  (sleep "$limit"; : > "$over"; kill -TERM -- "-$pid"; sleep 5; kill -KILL -- "-$pid") > /dev/null 2>&1 &
  dog=$!
  wait "$pid"
  rc=$?
  kill -KILL -- "-$dog" 2>/dev/null
  wait "$dog" 2>/dev/null
  if [ -e "$over" ]; then
    kill -KILL -- "-$pid" 2>/dev/null
    rm -f "$over"
    rc=124
  fi
  [ "$rc" = 0 ] && exit 0
  if [ "$try" -ge "$tries" ]; then
    echo "::error::try $try of $tries failed with $rc: $*"
    exit "$rc"
  fi
  echo "::warning::try $try of $tries failed with $rc, again in $((try * wait)) s: $*"
  sleep $((try * wait))
  [ -z "${RETRY_CLEAN:-}" ] || bash -c "$RETRY_CLEAN"
done
