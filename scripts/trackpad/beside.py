"""The app beside plain AppKit, one line a case both replayed: python3 scripts/trackpad/beside.py <app runs dir> <reference runs dir>
How long and how far the view went on after the last input, the largest step of one frame, how far past the board it
came, where it rests, and a pinch's slip. The reference's frames are on a clock of their own, so each is read from its
first input."""
import glob, json, os, sys
def read(p):
    j = json.load(open(p)); F = j["frames"]["fields"]; R = j["frames"]["rows"]
    g = lambda r, k: (r[F.index(k)] or 0) if k in F else 0
    inp = lambda r: g(r, "wheelDX") or g(r, "wheelDY") or g(r, "magnify") or g(r, "gesture") or g(r, "wheelPhase") in (1, 2, 4)
    i0 = next(i for i, r in enumerate(R) if inp(r)); R = R[max(0, i0 - 1):]
    li = max(i for i, r in enumerate(R) if inp(r))
    past = lambda r: max(g(r, "boardX") - g(r, "camX"), g(r, "boardY") - g(r, "camY"), g(r, "camX") + g(r, "viewW") / g(r, "zoom") - g(r, "boardX") - g(r, "boardW"),
                         g(r, "camY") + g(r, "viewH") / g(r, "zoom") - g(r, "boardY") - g(r, "boardH")) * g(r, "zoom")
    d = lambda a, b: ((g(a, "camX") - g(b, "camX")) ** 2 + (g(a, "camY") - g(b, "camY")) ** 2) ** 0.5 * g(a, "zoom")
    lm = max([i for i in range(1, len(R)) if d(R[i], R[i - 1]) > 0.05] or [0])
    step = max(d(R[i], R[i - 1]) for i in range(1, len(R)) if R[i][0] - R[i - 1][0] < 34)
    slip, anchor = 0, None
    for r in R:
        z = g(r, "zoom"); w = (g(r, "camX") + g(r, "px") / z, g(r, "camY") + g(r, "py") / z)
        if g(r, "gesture") == 1: anchor = w
        if g(r, "gesture") == 0: anchor = None
        if anchor and g(r, "gesture") != 3: slip = max(slip, ((w[0] - anchor[0]) ** 2 + (w[1] - anchor[1]) ** 2) ** 0.5 * z)
    return f"went on {max(0, R[lm][0] - R[li][0]) / 1000:5.1f} s and {d(R[-1], R[li]):5.0f} pt, largest step {step:5.0f} pt, furthest past {max(past(r) for r in R):5.1f}, rests {past(R[-1]):5.1f} past, slip {slip:4.1f}"
for p in sorted(glob.glob(sys.argv[1] + "/*.0.rec.json")):
    q = os.path.join(sys.argv[2], os.path.basename(p))
    if os.path.exists(q): print(f"{os.path.basename(p)[:-11]:18} app:    {read(p)}\n{'':18} AppKit: {read(q)}")
