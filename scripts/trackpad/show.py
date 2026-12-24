"""Prints a recording's frames, times from the replay's start: python3 scripts/trackpad/show.py <rec.json> [<from ms> <to ms>]"""
import json, sys
j = json.load(open(sys.argv[1])); F = j["frames"]["fields"]; R = j["frames"]["rows"]
h = next((e[3] for e in j["entries"] if e[2] == "replay handed"), None)
t0 = h["start"] if h else R[0][0]
lo, hi = (float(sys.argv[2]), float(sys.argv[3])) if len(sys.argv) > 3 else (-1e9, 1e9)
g = lambda r, k: r[F.index(k)] or 0
print("t dt zoom camX camY | wheel dx dy phase momentum | magnify gesture | knobH@ knobV@ | past | px py")
prev = None
for r in R:
    t = r[0] - t0
    if lo <= t <= hi:
        z = g(r, "zoom")
        past = max(g(r, "boardX") - g(r, "camX"), g(r, "boardY") - g(r, "camY"), g(r, "camX") + g(r, "viewW") / z - g(r, "boardX") - g(r, "boardW"), g(r, "camY") + g(r, "viewH") / z - g(r, "boardY") - g(r, "boardH")) * z
        print(f"{t:8.1f} {t - (prev or t):5.1f} {z:.4f} {g(r,'camX'):9.1f} {g(r,'camY'):9.1f} | {g(r,'wheelDX'):6.1f} {g(r,'wheelDY'):6.1f} {g(r,'wheelPhase'):3.0f} {g(r,'momentumPhase'):2.0f} | {g(r,'magnify'):7.4f} {g(r,'gesture'):.0f} | {g(r,'knobH'):.3f}@{g(r,'knobHAt'):.3f} {g(r,'knobV'):.3f}@{g(r,'knobVAt'):.3f} | {past:7.1f} | {g(r,'px'):.0f} {g(r,'py'):.0f}")
    prev = t
for e in j["entries"]:
    if e[2] != "replay handed": print(round(e[0] - t0, 1), e[1:])
