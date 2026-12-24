#!/bin/bash
# plant.sh name file...  : applies plants/name.patch, runs the files in all browsers and npm test, takes it back
name=$1; shift
[ -z "$(git status --short web)" ] || { echo "web/ is dirty"; exit 1; }
git apply plants/$name.patch || exit 1
trap 'git apply -R plants/'$name'.patch' EXIT
rm -rf build/pp/p-$name; mkdir -p build/pp/p-$name
if [ -z "$NOUNIT" ]; then (timeout -k 5 150 npm test > build/pp/p-$name/npmtest.txt 2>&1) & fi
build/pp/run.sh p-$name "$@" > /dev/null
wait
node build/pp/sum.ts p-$name --fails
echo "npm test reds:"; grep "^✖" build/pp/p-$name/npmtest.txt 2>/dev/null | sort -u | grep -v "AVD packed\|failing tests" | cut -c1-200
