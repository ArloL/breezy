"""Replays composed strokes into a Release Breezy.app, each in a fresh store, and keeps each recording:
  python3 scripts/trackpad/run.py --plan odd|arlo|grid|more|resize [--app <Breezy binary>] [--reference, for plain AppKit] [--only <regex>] [--reps n] [--minutes m] [--out build/tp/runs]
Before each run the Mac must have been idle 120 s (a replay does not reset the idle time); it waits up to 15 min, then stops.
Needs build/tp/compose (see compose.swift) and build/tp/boards (boards.py)."""
import argparse, json, os, re, shutil, subprocess, sys, tempfile, threading, time
sys.path.insert(0, os.path.dirname(__file__))
from boards import BOARDS, board, box

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
APP = f"{REPO}/build/Build/Products/Release/Breezy.app/Contents/MacOS/Breezy"
S = f"{REPO}/scripts/reference-strokes/"
VIEW, MARGIN, ORIGIN = (1495, 866), 6048, [0, 66]
F1, F2, F3, F4, F6, DG = (S + f"pans/pan-{k}.json" for k in ("flick-1", "flick-2", "flick-3", "flick-4", "flick-6", "diagonal-3"))
ST, ST2, ST4, ST5 = (S + f"pans/pan-straight-{k}.json" for k in (1, 2, 4, 5))
PI, PO, PF = S + "pinches/pinch-in-past-max-1.json", S + "pinches/pinch-out-slow-1.json", S + "pinches/pinch-out-fast-6.json"
EH, EP = S + "edges/edge-hold-1.json", S + "edges/edge-pull-back-1.json"
# the owner's strokes that go towards each edge, as recorded: a flick and a slow pan (the flick to the right goes up as well)
TOWARDS = {"mid": (F2, ST), "left": (F2, ST), "right": (F4, ST2), "top": (F1, ST4), "bottom": (F3, ST5)}

def start(b, z, where, inset=300):
    """The view's top left from the board's, in world pt: over the cards' middle, or `inset` view pt inside an edge."""
    bx = box(board(BOARDS[b]))
    W, H, vw, vh = bx[2] + 2 * MARGIN, bx[3] + 2 * MARGIN, VIEW[0] / z, VIEW[1] / z
    x, y = W / 2 - vw / 2, H / 2 - vh / 2
    if where == "left": x = inset / z
    if where == "right": x = W - vw - inset / z
    if where == "top": y = inset / z
    if where == "bottom": y = H - vh - inset / z
    return [x, y]

def view(b, z, at, world):
    """Where a world point of the board's file is in the view, in view pt."""
    return [(world[0] + MARGIN - at[0]) * z, (world[1] + MARGIN - at[1]) * z]

def case(name, b, z, at, parts, args=()):
    return {"case": name, "board": b, "args": list(args), "spec": {"name": "edge-tp-" + name, "zoom": z, "at": at, "origin": ORIGIN, "parts": parts}}

def grid():
    out = []
    for b in BOARDS:
        for z in (0.25, 0.5, 1, 2):
            for w in ("mid", "left", "right", "top", "bottom"):
                at, (flick, slow) = start(b, z, w), TOWARDS[w]
                def c(k, parts): out.append(case(f"g-{b}-{int(z * 100)}-{w}-{k}", b, z, at, parts))
                c("flick", [{"stroke": flick}])
                c("slow", [{"stroke": slow}])
                c("in", [{"stroke": PI}])
                c("out", [{"stroke": PO}])
                if w == "mid":
                    c("hard", [{"stroke": F6}])
                    c("diag", [{"stroke": DG}])
                    c("outfast", [{"stroke": PF}])
                if w == "left":
                    c("hold", [{"stroke": EH}])
                    c("pull", [{"stroke": EP}])
    return out

def arlo():
    out = []
    for b in BOARDS:
        for k in ("flicks", "pinches", "quarter"):
            f = S + f"looked-off/edge-looked-{k}-1.json"
            out.append({"case": f"a-{b}-own-{k}", "board": b, "args": [], "stroke": f})
            for z in (0.25, 0.5, 1, 2):
                out.append(case(f"a-{b}-{int(z * 100)}-{k}", b, z, start(b, z, "mid"), [{"stroke": f}]))
    return out

def odd():
    out, b = [], "fit"
    def c(name, z, parts, where="mid", args=(), bd=b):
        out.append(case(f"o-{name}-{int(z * 100)}", bd, z, start(bd, z, where), parts, args))
    cut = {"out": {"stroke": PO, "until": 600}, "in": {"stroke": PI, "until": 600}}
    for z in (0.5, 1):
        at = start(b, z, "mid")
        for p in ("out", "in"):
            # a pinch right after a flick has come to rest, and in its coast
            for gap in (30, 150, 600): c(f"after-flick-{gap}-{p}", z, [{"stroke": F2}, {**cut[p], "gap": gap}])
            for until in (400, 600, 900): c(f"in-flick-{until}-{p}", z, [{"stroke": F2, "until": until}, {**cut[p], "gap": 16}])
            for gap in (30, 120): c(f"two-{p}-{gap}", z, [cut[p], {**cut["in" if p == "out" else "out"], "gap": gap}])
            c(f"twice-{p}-40", z, [cut[p], {**cut[p], "gap": 40}])
        c("pinch-then-flick", z, [cut["out"], {"stroke": F2, "gap": 20}])
        c("flick-then-flick", z, [{"stroke": F2, "until": 500}, {"stroke": F4, "gap": 16}])
        for arg in ("Edit", "Turn"):
            for k, s in (("flick", F2), ("slow", ST), ("out", PO), ("in", PI)): c(f"{arg.lower()}-{k}", z, [{"stroke": s}], args=(f"-Breezy{arg}", "any"))
        places = {"card": view(b, z, at, [120, 110]), "header": view(b, z, at, [200, 24]), "lane": view(b, z, at, [700, 700]),
                  "scrollerV": [1503, 400], "scrollerH": [700, 874], "toolbar": [700, -30]}
        for where, p in places.items():
            for k, s in (("flick", F2), ("slow", ST), ("out", PO)): c(f"on-{where}-{k}", z, [{"stroke": s, "pointer": p}])
        card = view(b, z, at, [120, 110])
        for k, to, hold in (("to-edge", [1485, 400], 2500), ("past-window", [1700, 400], 2500), ("past-top", [700, -200], 2500), ("inside", [900, 600], 0)):
            c(f"drag-{k}", z, [{"drag": [card, to], "ms": 500, "hold": hold}, {"wait": 300}, {"stroke": ST, "gap": 200}])
        c("drag-held-pinch", z, [{"drag": [card, [900, 600]], "ms": 400, "hold": 200, "keep": True}, {"stroke": PO, "until": 600, "gap": 30}, {"drag": [[900, 600], [800, 500]], "ms": 200, "gap": 100}])
        c("drag-held-flick", z, [{"drag": [card, [900, 600]], "ms": 400, "hold": 200, "keep": True}, {"stroke": F2, "gap": 30}, {"drag": [[900, 600], [800, 500]], "ms": 200, "gap": 100}])
    for z in (0.25, 1, 2):
        for k, parts in (("down", [{"wheel": [0, -3], "n": 8, "every": 80}]), ("up", [{"wheel": [0, 3], "n": 8, "every": 80}]),
                         ("across", [{"wheel": [-3, 0], "n": 8, "every": 80}]), ("fast", [{"wheel": [0, -5], "n": 30, "every": 12}]),
                         ("shift", [{"wheel": [0, -3], "n": 8, "every": 80, "flags": "shift"}]), ("shift-x", [{"wheel": [-3, 0], "n": 8, "every": 80, "flags": "shift"}]),
                         ("cmd-in", [{"wheel": [0, 1], "n": 8, "every": 80, "flags": "cmd"}]), ("cmd-out", [{"wheel": [0, -1], "n": 8, "every": 80, "flags": "cmd"}]),
                         ("cmd-trackpad", [{"stroke": ST4, "flags": "cmd"}]), ("cmd-flick", [{"stroke": F1, "flags": "cmd"}]),
                         ("shift-flick", [{"stroke": F2, "flags": "shift"}])):
            c(f"wheel-{k}", z, parts)
        c("limit-out", z, [{"stroke": PO}]); c("limit-in", z, [{"stroke": PI}])
        c("limit-out-twice", z, [{"stroke": PO}, {"stroke": PO, "gap": 60}]); c("limit-in-twice", z, [{"stroke": PI}, {"stroke": PI, "gap": 60}])
    # a card carried to the board's own edge: the view begins 100 view pt from it, zoomed out so the card shows
    z = 0.25
    for w, to in (("left", [4, 400]), ("top", [700, 4])):
        at = start(b, z, w, inset=100)
        out.append(case(f"o-drag-board-{w}-25", b, z, at, [{"drag": [view(b, z, at, [120, 110]), to], "ms": 500, "hold": 6000}, {"wait": 1500}, {"stroke": ST, "gap": 0}]))
    return out

def more():
    """What the first plans left: a card held while the board is scrolled under it, pictures of it and of a card open."""
    out, b = [], "fit"
    for z in (0.5, 1):
        at = start(b, z, "mid"); card = view(b, z, at, [120, 110])
        held = {"drag": [card, [900, 600]], "ms": 400, "hold": 200, "keep": True}
        let_go = {"drag": [[900, 600], [904, 604]], "ms": 100, "resume": True}
        for k, part in (("wheel", {"wheel": [0, -3], "n": 8, "every": 80, "gap": 100, "pointer": [900, 600]}), ("flick", {"stroke": F2, "gap": 100, "pointer": [900, 600]}),
                        ("pinch", {"stroke": PO, "until": 600, "gap": 100, "pointer": [900, 600]})):
            c = case(f"m-held-{k}-{int(z * 100)}", b, z, at, [held, part, {"wait": 1500}, let_go])
            c["shots"] = [0.9, 2.8, 3.6]  # s into the stroke: held, scrolled under it, moved again
            out.append(c)
        for arg in ("Edit", "Turn"):
            c = case(f"m-{arg.lower()}-pan-{int(z * 100)}", b, z, at, [{"stroke": ST}, {"wait": 600}, {"stroke": PO, "until": 500}], (f"-Breezy{arg}", "any"))
            c["shots"] = [0.1, 2.6, 3.9]
            out.append(c)
    return out

def resize():
    """The window made smaller, or full screen, between two strokes and in a coast: needs a build with resize-plant.patch."""
    out, b, p = [], "fit", [400, 500]
    for z in (0.25, 0.5, 1):
        for to in ("1000x700", "700x500", "full"):
            for where in ("mid", "right", "bottom"):
                at = start(b, z, where)
                def c(k, parts, when): 
                    x = case(f"r-{k}-{to}-{where}-{int(z * 100)}", b, z, at, parts)
                    x["spec"]["context"] = {"resizeAt": str(when), "resizeTo": to}
                    out.append(x)
                c("between", [{"stroke": ST, "pointer": p}, {"wait": 2300}, {"stroke": ST2, "pointer": p}, {"stroke": PO, "until": 500, "gap": 700, "pointer": p}, {"stroke": F2, "gap": 600, "pointer": p}], 2700)
                if where == "mid": c("coast", [{"stroke": F3, "pointer": p}, {"wait": 1500}, {"stroke": PI, "until": 500, "pointer": p}], 500)
    return out

def creep():
    """A flick or a pan that goes two ways at once into one edge, where the coast along the edge crept on at 25 %."""
    out, b = [], "fit"
    D2, D4, D5 = (S + f"pans/pan-diagonal-{k}.json" for k in (2, 4, 5))
    for z in (0.25, 0.3, 0.35, 0.4, 0.5, 1):
        for k, where, inset, stroke in (("right-flick", "right", 300, F4), ("top-flick", "top", 100, F4), ("left-flick", "left", 100, F1), ("right-pan", "right", 100, DG),
                                        ("left-pan", "left", 100, D2), ("bottom-pan", "bottom", 100, D4), ("mid-flick", "mid", 0, F4)):
            out.append(case(f"c-{k}-{int(z * 100)}", b, z, start(b, z, where, inset), [{"stroke": stroke}]))
    for z in (0.25, 0.5):
        out.append(case(f"c-in-{int(z * 100)}", b, z, start(b, z, "mid"), [{"stroke": PI}]))
        out.append(case(f"c-out-left-{int(z * 100)}", b, 1, start(b, 1, "left"), [{"stroke": PO}]))
        out.append(case(f"c-arlo-flicks-{int(z * 100)}", b, z, start(b, z, "mid"), [{"stroke": S + "looked-off/edge-looked-flicks-1.json"}]))
    return out

def idle():
    o = subprocess.run("ioreg -c IOHIDSystem | awk '/HIDIdleTime/{print $NF/1e9; exit}'", shell=True, capture_output=True, text=True).stdout
    return float(o or 0)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--plan", required=True); ap.add_argument("--only", default=""); ap.add_argument("--reps", type=int, default=1)
    ap.add_argument("--minutes", type=float, default=60); ap.add_argument("--out", default=f"{REPO}/build/tp/runs"); ap.add_argument("--list", action="store_true"); ap.add_argument("--app", default=APP); ap.add_argument("--reference", action="store_true")
    a = ap.parse_args()
    cases = [c for p in a.plan.split(",") for c in {"grid": grid, "arlo": arlo, "odd": odd, "more": more, "resize": resize, "creep": creep}[p]() if re.search(a.only, c["case"])]
    if a.list: return print("\n".join(c["case"] for c in cases), len(cases))
    os.makedirs(a.out, exist_ok=True)
    end, log = time.time() + a.minutes * 60, open(f"{a.out}/runs.jsonl", "a")
    for rep in range(a.reps):
        for c in cases:
            n = 0
            while os.path.exists(f"{a.out}/{c['case']}.{n}.rec.json") or os.path.exists(f"{a.out}/{c['case']}.{n}.fail"): n += 1
            if n > rep and a.reps == 1 and not a.only: continue  # taken already: a plan run again goes on where it stopped
            if time.time() > end: return print("deadline: stopped before", c["case"])
            waited = time.time()
            while idle() < 120:
                if time.time() - waited > 900: return print("someone is at the Mac: stopped before", c["case"])
                time.sleep(10)
            base, tmp = f"{a.out}/{c['case']}.{n}", tempfile.mkdtemp(prefix="tp-")
            stroke = c.get("stroke")
            if not stroke:
                json.dump(c["spec"], open(base + ".spec.json", "w"))
                stroke = tmp + "/stroke.json"
                subprocess.run([f"{REPO}/build/tp/compose", base + ".spec.json", stroke], check=True, cwd=REPO)
            if a.reference:
                # plain AppKit: a document of the board's size, the view where the stroke has it
                bx = box(board(BOARDS[c["board"]]))
                cmd = [f"{REPO}/build/Build/Products/Release/BreezyReference.app/Contents/MacOS/BreezyReference", "--edge", "--board", f"{bx[2] + 2 * MARGIN}x{bx[3] + 2 * MARGIN}",
                       "--stage", "1512x949", "--name", "ref", "--out", tmp, "--replay", stroke]
            else: cmd = [a.app, "-ApplePersistenceIgnoreState", "YES", "-BreezyStore", tmp + "/store", "-BreezyBoard", f"{REPO}/build/tp/boards/{c['board']}.breezy",
                   "-BreezyReplay", stroke, "-BreezyReplayOut", base + ".rec.json", *c["args"]]
            t0 = time.time()
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            # pictures of the screen's top left, where the window opens: the stroke begins 1.5 s after the app's start
            for i, at in enumerate(c.get("shots", [])):
                threading.Timer(1.75 + at, lambda i=i: subprocess.run(["screencapture", "-x", "-R0,0,1512,982", f"{base}.shot{i}.png"])).start()
            try:
                said, code = p.communicate(timeout=60)[0], p.returncode
            except subprocess.TimeoutExpired:
                p.kill(); said, code = p.communicate()[0], "timeout"
            if a.reference:
                kept = [l for l in said.split("\n") if l.endswith(".json")]
                if kept and os.path.exists(kept[-1]): shutil.copy(kept[-1], base + ".rec.json")
            if not os.path.exists(base + ".rec.json"): open(base + ".fail", "w").write(f"{code}\n{said}")
            if "drag" in c["case"] and os.path.isdir(tmp + "/store"): shutil.copytree(tmp + "/store", base + ".store")
            shutil.rmtree(tmp, ignore_errors=True)
            log.write(json.dumps({"case": c["case"], "n": n, "board": c["board"], "exit": code, "said": said.strip().split("\n"), "s": round(time.time() - t0, 1), "at": time.strftime("%H:%M:%S")}) + "\n"); log.flush()
    print("done", len(cases) * a.reps)

main()
