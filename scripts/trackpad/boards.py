"""The boards a household has, as .breezy files: python3 scripts/trackpad/boards.py <dir>. Prints each one's cards' box."""
import json, sys, os

def lane(i, x, y, w, h, n, title):
    cards = [{"id": f"{title}{k}", "x": x + 24, "y": y + 72 + k * 150, "w": 240, "text": f"{title} {k}", "color": k % 5,
              **({"notes": "back"} if k == 0 else {})} for k in range(n)]
    return {"id": f"l{i}", "x": x, "y": y, "w": w, "h": h, "title": title}, cards

def board(lanes):
    ls, cs = [], []
    for i, a in enumerate(lanes):
        l, c = lane(i, *a)
        ls.append(l); cs += c
    return {"format": 1, "lanes": ls, "cards": cs}

BOARDS = {
    # smaller than the window, about its size, wide of many lanes, tall
    "small": [(0, 0, 480, 600, 3, "Doing")],
    "fit": [(0, 0, 480, 900, 5, "Soon"), (504, 0, 480, 900, 4, "Doing"), (1008, 0, 480, 900, 2, "Done")],
    "wide": [(k * 504, 0, 480, 900, 2 + k % 4, f"Lane{k}") for k in range(14)],
    "tall": [(0, 0, 480, 5200, 30, "Everything"), (504, 0, 480, 2400, 12, "Later")],
}

def box(b):
    xs = [l["x"] for l in b["lanes"]] + [c["x"] for c in b["cards"]]
    ys = [l["y"] for l in b["lanes"]] + [c["y"] for c in b["cards"]]
    x1 = [l["x"] + l["w"] for l in b["lanes"]]; y1 = [l["y"] + l["h"] for l in b["lanes"]]
    return [min(xs), min(ys), max(x1) - min(xs), max(y1) - min(ys)]

if __name__ == "__main__":
    os.makedirs(sys.argv[1], exist_ok=True)
    for name, lanes in BOARDS.items():
        b = board(lanes)
        json.dump(b, open(f"{sys.argv[1]}/{name}.breezy", "w"))
        print(name, box(b))
