# run.py <zoom> <label> [KEY=VALUE ...]: pan-flick-2 and -3 posted through the window server into a test copy at that
# zoom; each scroll event's time as the app took it from its queue (BREEZY_WHEELLOG), and the poster's own times.
# KEY=VALUE goes to the app's environment, but: BOARD=<file>, APP=<Breezy.app>, NOWARP=1 and TAP=session (the poster's),
# START=centre (over the cards), FLICKS=<n> (pan-flick-3 n times, 0.8 s apart, instead),
# REF=<WxH> (BreezyReference --edge --board instead of the app), SAMPLE=1 (sample the app during the second flick).
# Measuring only.
import json, subprocess, sys, time, os, tempfile, shutil, collections, statistics
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.abspath(here + '/../..'); ws = root + '/build/ws'
z = float(sys.argv[1]); label = sys.argv[2]; opts = dict(a.split('=', 1) for a in sys.argv[3:])
idle = int(subprocess.run("ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {print int($NF/1000000000); exit}'", shell=True, capture_output=True, text=True).stdout)
last = float(open(ws + '/lastpost').read()) if os.path.exists(ws + '/lastpost') else 0
if idle < 120 and abs((time.time() - last) - idle) > 6: sys.exit(f'owner active: idle {idle} s, my last post {time.time() - last:.0f} s ago')
d = tempfile.mkdtemp(prefix='ws-run.')
env = dict(os.environ); penv = dict(os.environ)
for k in ('BOARD', 'APP', 'REF', 'SAMPLE'): opts.setdefault(k, '')
for k, v in opts.items():
    if k in ('NOWARP', 'TAP'): penv[k] = v
    elif k not in ('BOARD', 'APP', 'REF', 'SAMPLE', 'START', 'FLICKS'): env[k] = v
env['BREEZY_WHEELLOG'] = d + '/wheel.log'; penv['TIMES'] = d + '/times.log'
out = f'{ws}/{label}.json'
if opts['REF']:
    w, h = [float(x) for x in opts['REF'].split('x')]
    s = json.load(open(here + '/hold.json')); s['start'] = [z, w / 2 - 1495 / z / 2, h / 2 - 932 / z / 2]
    json.dump(s, open(d + '/s.json', 'w'))
    app = (opts['APP'] or root + '/build/Build/Products/Release/BreezyReference.app') + '/Contents/MacOS/BreezyReference'
    cmd = [app, '--edge', '--board', opts['REF'], '--stage', '1512x883', '--name', 'replay', '--out', d, '--replay', d + '/s.json']
else:
    s = json.load(open(here + '/hold.json')); s['start'] = [z, 1000 - 1495 / z / 2, 1000 - 932 / z / 2]
    # START=centre: over the middle of the board, as Replay.start reads a start (against the reference's 40,032 pt
    # board); the default above puts the view some 20,000 pt from the cards, which the board then reaches
    if opts.get('START') == 'centre': s['start'] = [z, 40032 / 2 - 1512 / z / 2, 40032 / 2 - 883 / z / 2]
    if opts.get('FLICKS'): s['raw'][1][0] = str(4000 * int(opts['FLICKS']) + 3000)
    json.dump(s, open(d + '/s.json', 'w')); shutil.copy(opts['BOARD'] or here + '/far.breezy', d + '/board.breezy')
    app = (opts['APP'] or root + '/build/Build/Products/Release/Breezy.app') + '/Contents/MacOS/Breezy'
    cmd = [app, '-ApplePersistenceIgnoreState', 'YES', '-BreezyStore', d + '/store', '-BreezyBoard', d + '/board.breezy', '-BreezyReplay', d + '/s.json', '-BreezyReplayOut', out]
p = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
time.sleep(3.2)
posts = []; sm = None
strokes = ['pan-flick-2', 'pan-flick-3'] if not opts.get('FLICKS') else ['pan-flick-3'] * int(opts['FLICKS'])
for n, st in enumerate(strokes):
    if n: time.sleep(0.8)
    if opts['SAMPLE'] and st == 'pan-flick-3':
        sm = subprocess.Popen(['sample', str(p.pid), '2', '1', '-file', f'{ws}/{label}.sample.txt'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    penv['TIMES'] = f'{d}/times-{n}.log'
    r = subprocess.run([ws + '/post-timed', f'{root}/scripts/reference-strokes/pans/{st}.json', '0', '0'], capture_output=True, text=True, timeout=15, env=penv)
    posts.append(r.stdout.strip().split('late by')[-1].strip())
open(ws + '/lastpost', 'w').write(str(time.time()))
if sm: sm.wait(timeout=20)
try: p.wait(timeout=12 if not opts.get('FLICKS') else 20)
except subprocess.TimeoutExpired:
    p.terminate()
    try: p.wait(timeout=5)
    except subprocess.TimeoutExpired: p.kill()
q = lambda a, f: sorted(a)[int(f * (len(a) - 1))] if a else None
hist = lambda g: ' '.join(f"{k:.0f}:{v}" for k, v in sorted(collections.Counter(round(x / 4.17) * 4.17 for x in g).items()))
W = [[float(x) for x in l.split()] for l in open(d + '/wheel.log')] if os.path.exists(d + '/wheel.log') else []
T = [[float(x) for x in l.split()] for n in range(len(strokes)) for l in open(f'{d}/times-{n}.log')]
shutil.copy(d + '/wheel.log', f'{ws}/{label}.wheel.log') if W else None
with open(f'{ws}/{label}.times.log', 'w') as f:
    for n in range(len(strokes)): f.write(open(f'{d}/times-{n}.log').read())
shutil.rmtree(d, ignore_errors=True)
mom = [w for w in W if w[5] == 4 and (w[2] or w[3])]; fin = [w for w in W if w[4] == 4 and (w[2] or w[3])]
def gaps(E, i): return [b[i] - a[i] for a, b in zip(E, E[1:]) if b[i] - a[i] < 60]
ga, gt, gf = gaps(mom, 0), gaps(mom, 1), gaps(fin, 0)
res = dict(label=label, zoom=z, opts={k: v for k, v in opts.items() if v}, posted_moving=sum(1 for t in T if t[4]), taken_moving=len([w for w in W if w[2] or w[3]]),
           sum_taken=round(sum(abs(w[2]) + abs(w[3]) for w in W)), coast_n=len(mom), coast_gap_p50=q(ga, .5), coast_gap_p90=q(ga, .9), coast_stamp_gap_p50=q(gt, .5),
           finger_gap_p50=q(gf, .5), post_ms_p50=q([t[3] for t in T], .5), post_ms_p90=q([t[3] for t in T], .9), post_ms_max=max(t[3] for t in T),
           warp_ms_p50=q([t[2] for t in T], .5), warp_ms_p90=q([t[2] for t in T], .9), late=posts, when=time.strftime('%H:%M:%S'))
if not opts['REF'] and os.path.exists(out):
    # the proof's measure: gaps between a coast's display frames that hold a delta
    R = json.load(open(out))['frames']['rows']; fm = []; lm = None
    for r in R:
        if not ((r[16] or 0) or (r[17] or 0)): continue
        if r[19] in (1, 4, 8):
            if lm and r[0] - lm < 60: fm.append(r[0] - lm)
            lm = r[0]
        else: lm = None
    res['frame_gap_p50'] = q(fm, .5); res['frame_gap_hist'] = hist(fm)
open(ws + '/runs.jsonl', 'a').write(json.dumps(res) + '\n')
print(json.dumps(res)); print('  coast arrival gaps', hist(ga)); print('  coast stamp gaps  ', hist(gt)); print('  finger gaps', hist(gf))
