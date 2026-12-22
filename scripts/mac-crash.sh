#!/bin/bash
# Keeps what this Mac has of the app's end in DIR, for a UI test it was gone from: scripts/mac-crash.sh DIR [MINUTES].
# Its crash reports, what the system logged by and of it in the last MINUTES, 20 by default, and the tests' result
# bundle, unless that is over 200 MB.
set -uo pipefail
out=$1
mkdir -p "$out/reports"
# a report is written some seconds after the crash
sleep "${REPORT_WAIT:-10}"
find ~/Library/Logs/DiagnosticReports /Library/Logs/DiagnosticReports -type f -mmin "-${2:-20}" -exec cp {} "$out/reports/" \; 2> "$out/reports.err"
log show --last "${2:-20}m" --info --style compact \
  --predicate 'process == "Breezy" OR eventMessage CONTAINS "local.breezy.debug" OR process == "ReportCrash"' \
  2> "$out/log.err" | gzip > "$out/app.log.gz"
for r in build/Logs/Test/*.xcresult; do
  [ -d "$r" ] || continue
  mb=$(du -sm "$r" | cut -f1)
  if [ "$mb" -le 200 ]; then ditto -c -k --keepParent "$r" "$out/$(basename "$r").zip"; else echo "$r is $mb MB" > "$out/xcresult-left-out.txt"; fi
done
ls -l "$out" "$out/reports"
