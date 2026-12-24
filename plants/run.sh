#!/bin/bash
# usage: run.sh label file...  ; runs each file not yet done, P at once, logs TAP to build/pp/<label>/
label=$1; shift
mkdir -p build/pp/$label
export TMPDIR=/dev/shm label PATTERN T
for f in "$@"; do
  n=$(basename $f .ts); n=${n%.test}
  [ -e build/pp/$label/$n.done ] || echo $f
done | xargs -r -P ${P:-3} -I{} bash -c 'n=$(basename {} .ts); n=${n%.test}; s=$(date +%s.%N); timeout -k 5 ${T:-270} node --test --test-force-exit --test-reporter=tap ${PATTERN:+"--test-name-pattern=$PATTERN"} {} > build/pp/$label/$n.log 2>&1; rc=$?; e=$(date +%s.%N); if [ $rc -ne 124 ] && [ $rc -ne 137 ] && [ $rc -ne 143 ]; then echo "$rc $(echo "$e - $s" | bc)" > build/pp/$label/$n.done; else echo "TIMEOUT $n"; fi'
cd build/pp/$label && for d in *.done; do echo "${d%.done} $(cat $d) pass=$(grep -c '^ok \|^    ok \|^        ok ' ${d%.done}.log) fail=$(grep -c '^ *not ok ' ${d%.done}.log)"; done
