"""
Speed-binned touch impulse analysis: does K (dv/vrelN) change with approach
speed? Fast shots vs slow dribbles. Uses single-tick impulse detection
(clean dv measurement) + center-to-center normal.
"""
import glob
import json
import math
import os
import sys
from collections import defaultdict

DT = 1 / 120
G = -650.0
BALL_R = 91.25


def contact_normal_c2c(car_pos, ball_pos):
    d = [ball_pos[0] - car_pos[0], ball_pos[1] - car_pos[1], ball_pos[2] - car_pos[2]]
    dist = math.hypot(*d)
    if dist < 1e-6:
        return None, 0
    return [x / dist for x in d], dist


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def percentile(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(p * len(v)))]


def analyze(path):
    ticks = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    bins = defaultdict(lambda: {"Kh": [], "Kz": [], "ratio": []})
    dbg = {"jumps": 0, "nearcar": 0, "clean": 0, "approach": 0}

    for i in range(1, len(ticks) - 1):
        t0, t1 = ticks[i - 1], ticks[i]
        if t0.get("phase") != "Active" or not t0.get("ball") or not t1.get("ball"):
            continue
        b0, b1 = t0["ball"], t1["ball"]
        dv = [b1["v"][k] - b0["v"][k] for k in range(3)]
        dv[2] -= G * DT
        jump = math.hypot(*dv)
        if jump < 250:
            continue
        dbg["jumps"] += 1
        # nearest car within contact range at the PRE-impulse tick (fast shots
        # leave contact within one tick, so the car is only near before)
        best = None
        for car in t0.get("cars", []):
            n, dist = contact_normal_c2c(car["p"], b0["p"])
            if dist < BALL_R + 40:
                if best is None or dist < best[2]:
                    best = (n, dist, dist, car)
        if not best:
            continue
        dbg["nearcar"] += 1
        n, dist, _, car = best
        # no other car near the ball
        clean = all(
            math.hypot(o["p"][0] - b0["p"][0], o["p"][1] - b0["p"][1], o["p"][2] - b0["p"][2]) > 250
            for o in t0.get("cars", []) if o is not car)
        if not clean:
            continue
        dbg["clean"] += 1
        vrel = [b0["v"][k] - car["v"][k] for k in range(3)]
        vrelN = dot(vrel, n)
        if vrelN > -50:  # must be approaching
            continue
        dbg["approach"] += 1
        dvn = dot(dv, n)
        Kh = dvn / vrelN            # horizontal-n response (n mostly horizontal?)
        # vertical response: dv_z / (vrelN * n_z)
        if abs(n[2]) > 0.15:
            Kz = dv[2] / (vrelN * n[2])
        else:
            Kz = None
        speed = math.hypot(*vrel)
        bin_key = int(speed // 500) * 500
        bins[bin_key]["Kh"].append(Kh)
        if Kz is not None:
            bins[bin_key]["Kz"].append(Kz)
        bins[bin_key]["ratio"].append(speed / 1000)

    print("approach-speed bin | n | Kh median (p25/p75) | Kz median | note")
    print("debug:", dbg)
    for b in sorted(bins):
        d = bins[b]
        kh = percentile(d["Kh"], 0.5)
        khp, khp75 = percentile(d["Kh"], 0.25), percentile(d["Kh"], 0.75)
        kz = percentile(d["Kz"], 0.5) if d["Kz"] else None
        print(f"  {b:4d}-{b + 500:4d} uu/s | {len(d['Kh']):3d} | "
              f"{kh:6.2f} ({khp:.2f}..{khp75:.2f}) | "
              f"{('%.2f' % kz) if kz is not None else '--'}")


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else None
    if not path:
        files = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "captures", "*.ndjson")),
                       key=os.path.getmtime)
        if not files:
            print("No captures found.")
            sys.exit(1)
        path = files[-1]
    analyze(path)
