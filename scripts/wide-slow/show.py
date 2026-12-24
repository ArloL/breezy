# show.py [prefix]: the runs kept in build/ws/runs.jsonl, one line each. frames: the coast's display frames that hold a
# delta (the proof's measure), their median gap and the share of gaps over 12 ms; taken: scroll events the app took.
import json, sys, os
ws = os.path.abspath(os.path.dirname(os.path.abspath(__file__)) + '/../../build/ws'); pre = sys.argv[1] if len(sys.argv) > 1 else ''
r = lambda v: '-' if v is None else round(v, 1)
print('when     label                  zoom  taken/posted | coast frames: n, p50 gap, share >12 ms | coast events taken: p50 gap, mean | warp p50/p90 ms | late')
for l in open(ws + '/runs.jsonl'):
    j = json.loads(l)
    if not j['label'].startswith(pre): continue
    fm = []; f = f"{ws}/{j['label']}.json"
    if os.path.exists(f) and 'REF' not in j['opts']:
        lm = None
        for row in json.load(open(f))['frames']['rows']:
            if not ((row[16] or 0) or (row[17] or 0)): continue
            if row[19] in (1, 4, 8):
                if lm and row[0] - lm < 60: fm.append(row[0] - lm)
                lm = row[0]
            else: lm = None
    ev = []; w = f"{ws}/{j['label']}.wheel.log"
    if os.path.exists(w):
        m = [[float(x) for x in l.split()] for l in open(w)]; m = [x for x in m if x[5] == 4 and (x[2] or x[3])]
        ev = [b[0] - a[0] for a, b in zip(m, m[1:]) if b[0] - a[0] < 60]
    fs = f"{len(fm):3} {sorted(fm)[len(fm) // 2]:4.1f} {100 * sum(1 for g in fm if g > 12) / len(fm):3.0f} %" if fm else '  -    -    -'
    es = f"{sorted(ev)[len(ev) // 2]:4.1f} {sum(ev) / len(ev):4.1f}" if ev else '   -    -'
    o = ' '.join(f'{k}={os.path.basename(v)}' for k, v in j['opts'].items())
    print(f"{j['when']} {j['label']:22} {j['zoom']:<5} {j['taken_moving']:3}/{j['posted_moving']} | {fs} | {es} | {j['warp_ms_p50']:.2f}/{j['warp_ms_p90']:.2f} | {' '.join(j['late'])} | {o}")
