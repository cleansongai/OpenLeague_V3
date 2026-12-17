import json
import math
import sys

path = r"C:\Users\Olse498\Downloads\New_OpenLeague\captures\cap_20261214_141621.ndjson"
ticks = [json.loads(l) for l in open(path, encoding="utf-8")]

FRAME = int(sys.argv[1]) if len(sys.argv) > 1 else 569
try:
    IDX = next(i for i, t in enumerate(ticks) if t["frame"] == FRAME)
except StopIteration:
    print(f"frame {FRAME} not found")
    raise SystemExit
print(f"frame {FRAME} is at index {IDX}")

print("idx | frame | phase     | ball                                       | cars")
for k in range(IDX - 3, IDX + 45, 2):
    t = ticks[k]
    b = t["ball"]
    if b is None:
        bstr = "NULL"
    else:
        speed = math.hypot(*b["v"])
        bstr = f"({b['p'][0]:7.1f},{b['p'][1]:7.1f},{b['p'][2]:6.1f}) v=({b['v'][0]:6.0f},{b['v'][1]:6.0f},{b['v'][2]:6.0f}) |v|={speed:5.0f}"
    cars = "; ".join(
        f"{c['name'][:10]}({c['p'][0]:6.0f},{c['p'][1]:6.0f},{c['p'][2]:5.0f})" for c in t["cars"]
    )
    print(f"{k:4d} | {t['frame']:5d} | {t['phase']:9s} | {bstr:74s} | {cars}")
