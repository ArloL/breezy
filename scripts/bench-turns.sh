#!/bin/sh
# The benchmark of this Release build on the stress board in turns with itself without BREEZY_PLANT, judged by gate.ts, as
# scripts/plants.ts shows that the gate finds a plant, on MEASURE alone when given: scripts/bench-turns.sh TURNS [MEASURE]
set -e
tmp=$(mktemp -d)
python3 scripts/make-stress-board.py "$tmp/stress.breezy"
for _ in $(seq "$1"); do
  env -u BREEZY_PLANT BENCH_OUT="$tmp/ref.jsonl" scripts/bench.sh ref 1 "$tmp/stress.breezy"
  BENCH_OUT="$tmp/run.jsonl" scripts/bench.sh run 1 "$tmp/stress.breezy"
done
cat "$tmp/ref.jsonl" "$tmp/run.jsonl"
node scripts/gate.ts --on "${2:-}" "$tmp/run.jsonl" "$tmp/ref.jsonl"
