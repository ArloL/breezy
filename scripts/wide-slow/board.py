# board.py <label>: each change of the board in a run's frames, and where the view was
import json, sys, os
ws = os.path.abspath(os.path.dirname(os.path.abspath(__file__)) + '/../../build/ws')
R = json.load(open(f'{ws}/{sys.argv[1]}.json'))['frames']['rows']; last = None; t0 = R[0][0]; lo = [1e9, 1e9]; hi = [-1e9, -1e9]
for i, r in enumerate(R):
    b = tuple(r[6:10])
    if b != last or i == len(R) - 1 or (i and r[0] - R[i - 1][0] > 300):
        print(f"t {r[0] - t0:6.0f} ms z {r[1]:.3f} view {r[2]:.0f},{r[3]:.0f} to {r[2] + r[4] / r[1]:.0f},{r[3] + r[5] / r[1]:.0f} | board {b[0]:.0f},{b[1]:.0f} to {b[0] + b[2]:.0f},{b[1] + b[3]:.0f} ({b[2]:.0f} x {b[3]:.0f}) phase {r[18]:.0f} momentum {r[19]:.0f}")
    last = b
    if i: lo = [min(lo[0], r[2] - b[0]), min(lo[1], r[3] - b[1])]; hi = [max(hi[0], r[2] + r[4] / r[1] - b[0] - b[2]), max(hi[1], r[3] + r[5] / r[1] - b[1] - b[3])]
print(f"view past the board at most, in board pt: left {-lo[0]:.0f} top {-lo[1]:.0f} right {hi[0]:.0f} bottom {hi[1]:.0f} (negative: never reached)")
