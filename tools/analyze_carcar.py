"""
Car-vs-car interaction analyzer: bumps + demolitions from captures.

Bump events: two cars within contact range (c2c < ~150uu), measure dv of BOTH
cars across the contact interval -> fit impulse split rules.
Demo events: a car's demolished flag flips -> record both cars' speeds to
learn the demolition conditions.

Reads .ndjson or .ndjson.gz directly.
Usage: python tools/analyze_carcar.py [capture.ndjson[.gz]]
"""
import glob
import gzip
import json
import math
import os
import sys
from collections import defaultdict

DT = 1 / 120
G = -650.0
BALL_R = 91.25


def load_ticks(path):
    if path.endswith(".gz"):
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return [json.loads(l) for l in f if l.strip()]
    return [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]


def norm(a):
    return math.hypot(a[0], a[1], a[2])


def sub(a, b):
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def percentile(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(p * len(v)))]


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else None
    if not path:
        files = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "captures", "*.ndjson*")),
                       key=os.path.getmtime)
        path = files[-1]
    ticks = load_ticks(path)
    print(f"capture: {os.path.basename(path)} ({len(ticks)} ticks)")

    bump_dv_fast = []     # dv of the FASTER car along the normal
    bump_dv_slow = []     # dv of the SLOWER car along the normal
    bump_speeds = []      # relative speed at contact
    fast_ratio = []       # |dv_fast| / |dv_slow| (dominance)
    demos = []            # (speed of demolished car, speed of other car, relative speed)

    # track pairs across ticks
    for i in range(1, len(ticks) - 40):
        t0, t1 = ticks[i - 1], ticks[i]
        if t0.get("phase") != "Active" or len(t0.get("cars", [])) < 2:
            continue
        c0, c1 = t0["cars"][0], t0["cars"][1]
        if c0.get("demolished") or c1.get("demolished"):
            continue
        d0 = math.hypot(c1["p"][0] - c0["p"][0], c1["p"][1] - c0["p"][1], c1["p"][2] - c0["p"][2])

        # demolition transitions
        n0, n1 = ticks[i]["cars"][0], ticks[i]["cars"][1]
        if not c0["demolished"] and n0.get("demolished"):
            demos.append((math.hypot(*c0["v"]), math.hypot(*c1["v"]), abs(dot(sub(c1["v"], c0["v"]), [1, 0, 0]))))
        if not c1["demolished"] and n1.get("demolished"):
            demos.append((math.hypot(*c1["v"]), math.hypot(*c0["v"]), abs(dot(sub(c0["v"], c1["v"]), [1, 0, 0]))))

        # bump contact: centres closer than ~150 and closing
        if d0 > 150:
            continue
        n = sub(c1["p"], c0["p"])
        dist = norm(n)
        if dist < 1e-6:
            continue
        n = [x / dist for x in n]
        vrel = sub(c1["v"], c0["v"])
        vrelN = dot(vrel, n)
        if vrelN >= 0:  # separating
            continue
        # measure dv over the next few ticks (contact may span several)
        dv0 = sub(ticks[i + 2]["cars"][0]["v"], c0["v"]) if i + 2 < len(ticks) else [0, 0, 0]
        dv1 = sub(ticks[i + 2]["cars"][1]["v"], c1["v"]) if i + 2 < len(ticks) else [0, 0, 0]
        # skip if either car teleports (demo/respawn)
        if norm(dv0) > 2500 or norm(dv1) > 2500:
            continue
        relspeed = -vrelN
        dv0n = dot(dv0, n)
        dv1n = dot(dv1, n)
        # speed along normal before: c0 moving +n at -vrelN, c1 moving -n
        s0 = -vrelN  # c0's approach speed
        s1 = -s0
        if s0 >= s1:
            fast_dv, slow_dv = dv0n, dv1n
        else:
            fast_dv, slow_dv = dv1n, dv0n
        if abs(slow_dv) < 1e-6:
            continue
        bump_dv_fast.append(fast_dv)
        bump_dv_slow.append(slow_dv)
        bump_speeds.append(relspeed)
        fast_ratio.append(abs(fast_dv) / max(1e-6, abs(slow_dv)))

    print(f"\n=== BUMPS: {len(bump_speeds)} events ===")
    if bump_speeds:
        print(f"relative approach speed: median {percentile(bump_speeds, 0.5):.0f} uu/s")
        print(f"dv of faster car (along n):  median {percentile(bump_dv_fast, 0.5):7.0f} (p25 {percentile(bump_dv_fast, 0.25):.0f} / p75 {percentile(bump_dv_fast, 0.75):.0f})")
        print(f"dv of slower car (along n):  median {percentile(bump_dv_slow, 0.5):7.0f} (p25 {percentile(bump_dv_slow, 0.25):.0f} / p75 {percentile(bump_dv_slow, 0.75):.0f})")
        print(f"dominance ratio |dv_fast/dv_slow|: median {percentile(fast_ratio, 0.5):.2f} (0.5 = equal split, <1 = fast car barely slowed)")

    print(f"\n=== DEMOS: {len(demos)} events ===")
    if demos:
        sp_victim = [d[0] for d in demos]
        sp_other = [d[1] for d in demos]
        print(f"demolished car speed: median {percentile(sp_victim, 0.5):.0f} | max {max(sp_victim):.0f}")
        print(f"other car speed:      median {percentile(sp_other, 0.5):.0f} | min {min(sp_other):.0f}")


if __name__ == "__main__":
    main()
