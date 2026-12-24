Measuring only, for the job wide-slow (2026-12-24): why v2612.0.270 took scroll events at half the rate below 40 %.
  swiftc -O scripts/wide-slow/post-timed.swift -o build/ws/post-timed
  python3 -I scripts/wide-slow/run.py 0.25 <label> [BREEZY_PLANT=hidden-replicator] [BREEZY_REP=once|small|shown] [NOWARP=1] [BOARD=..] [APP=..]
  python3 -I scripts/wide-slow/show.py [label prefix]
The app needs a Release build of this branch: BREEZY_WHEELLOG (BreezyApplication) and the plant (GridView) are on it only.
