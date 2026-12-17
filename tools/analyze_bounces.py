"""
Bounce analyzer: measures the REAL ball-floor bounce properties from a capture.

A bounce event = consecutive ticks where the ball is at ground level, no car
within 300uu, and vz flips from clearly-negative to clearly-positive.

We then measure, per event:
  - restitution e  = -vz_after / (vz_before*drag + gravity*dt)
  - horizontal velocity ratio f = |v_h_after| / |v_h_before|  (our model divides
    tangential velocity by friction each bounce)
  - spin (angular velocity) changes

Run: python tools/analyze_bounces.py [capture.ndjson]
"""
import glob
import json
import math
import os
import sys
from collections import Counter

CAPTURE_DIR = os.path.join(os.path.dirname(__file__), "..", "captures")


def load_ticks(path):
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def nearest_car_dist(t):
    b = t.get("ball")
    if b is None:
        return 1e9
    return min(
        (math.hypot(c["p"][0] - b["p"][0], c["p"][1] - b["p"][1], c["p"][2] - b["p"][2])
         for c in t.get("cars", [])),
        default=1e9,
    )


def analyze(path):
    ticks = load_ticks(path)
    print(f"capture: {os.path.basename(path)} ({len(ticks)} ticks)")
    phases = Counter(t.get("phase") for t in ticks)
    print("phases:", dict(phases))

    R = 91.25
    GRAVITY = -650.0
    DRAG = 0.0305
    dt = 1 / 120

    restitutions = []
    h_ratios = []
    spin_changes = []

    for i in range(1, len(ticks)):
        t0, t1 = ticks[i - 1], ticks[i]
        if t0.get("phase") != "Active" or t1.get("phase") != "Active":
            continue
        b0, b1 = t0.get("ball"), t1.get("ball")
        if not b0 or not b1:
            continue
        # both ticks at ground level, falling then rising -> floor bounce
        if not (b0["p"][2] < R + 2 and b1["p"][2] < R + 2):
            continue
        if not (b0["v"][2] < -30 and b1["v"][2] > 10):
            continue
        # keep it clean: no car influence on either tick
        if nearest_car_dist(t0) < 300 or nearest_car_dist(t1) < 300:
            continue

        # model: v' = v0*drag + g*dt, then bounce flips vz and scales tangential
        vz_in = b0["v"][2] * math.exp(-DRAG * dt) + GRAVITY * dt
        vz_out = b1["v"][2]
        e = -vz_out / vz_in
        vh0 = math.hypot(b0["v"][0], b0["v"][1])
        vh1 = math.hypot(b1["v"][0], b1["v"][1])
        f = vh1 / vh0 if vh0 > 5 else None

        av0, av1 = b0.get("av", [0, 0, 0]), b1.get("av", [0, 0, 0])
        dspin = math.hypot(av1[0] - av0[0], av1[1] - av0[1], av1[2] - av0[2])

        restitutions.append(e)
        if f is not None:
            h_ratios.append(f)
        spin_changes.append(dspin)

    def stats(name, values, unit):
        if not values:
            print(f"{name}: no events")
            return
        v = sorted(values)
        n = len(v)
        mean = sum(v) / n
        med = v[n // 2]
        p10, p90 = v[int(0.1 * n)], v[int(0.9 * n)]
        print(f"{name}: n={n} | median {med:.4f} | mean {mean:.4f} | "
              f"p10 {p10:.4f} | p90 {p90:.4f} ({unit})")

    print(f"\nbounce events found: {len(restitutions)}")
    stats("restitution (vz_out/|vz_in|)", restitutions, "")
    stats("horizontal velocity ratio (after/before)", h_ratios, "")
    stats("spin change magnitude (rad/s)", spin_changes, "")

    # look for spin-dependence: horizontal ratio vs incoming spin
    if h_ratios:
        strong_spin = [f for f, s in zip(h_ratios, spin_changes) if s > 5]
        weak_spin = [f for f, s in zip(h_ratios, spin_changes) if s <= 5]
        if strong_spin and weak_spin:
            stats("h_ratio when spin change > 5", strong_spin, "")
            stats("h_ratio when spin change <= 5", weak_spin, "")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        analyze(sys.argv[1])
    else:
        files = sorted(glob.glob(os.path.join(CAPTURE_DIR, "*.ndjson")), key=os.path.getmtime)
        if not files:
            print("No captures found.")
            sys.exit(1)
        analyze(files[-1])
