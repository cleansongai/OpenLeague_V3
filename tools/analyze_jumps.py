"""
Jump & dodge analyzer: measures the REAL car air physics from a capture.

Detects (per car, active play only):
  1. jump impulse      - vz discontinuity when leaving the ground with jump held
  2. jump-hold accel   - vz slope while jump is held in the first 0.2 s
  3. double-jump       - second vz impulse in air with no directional input
  4. dodge impulse     - horizontal velocity jump projected on car axes when
                         the second jump is pressed with directional input
  5. flip torque       - |angVel| after a dodge

Run: python tools/analyze_jumps.py [capture.ndjson]
"""
import glob
import json
import math
import os
import sys
from collections import defaultdict

DT = 1 / 120
G = -650.0


def wrap(a):
    while a > math.pi:
        a -= 2 * math.pi
    while a < -math.pi:
        a += 2 * math.pi
    return a


def on_ground(c):
    return c["p"][2] < 50 and abs(c["v"][2]) < 60


def percentile(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(p * len(v)))]


def car_axes(rot):
    yaw, pitch, roll = rot
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cr, sr = math.cos(roll), math.sin(roll)
    f = [cp * cy, cp * sy, -sp]
    r = [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, cp * sr]
    return f, r


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def analyze(path):
    ticks = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    print(f"capture: {os.path.basename(path)} ({len(ticks)} ticks)")

    per_car = defaultdict(list)
    for t in ticks:
        if t.get("phase") != "Active":
            continue
        for car in t.get("cars", []):
            if car.get("input"):
                per_car[car["player_id"]].append(car)

    jump_impulses = []       # vz discontinuity at takeoff
    hold_accels = []         # vz slope during hold
    double_jumps = []        # vz impulse in air, no direction
    dodge_forward = []       # forward component of dodge dv
    dodge_side = []          # lateral component
    dodge_vz = []            # vz change during dodge
    flip_rates = []          # |angVel| after dodge

    for car_id, seq in per_car.items():
        for i in range(1, len(seq)):
            a, b = seq[i - 1], seq[i]
            ia, ib = a["input"], b["input"]

            # 1) takeoff impulse: on ground, vz jumps up while jump held
            if on_ground(a) and (b["v"][2] - a["v"][2]) > 150 and ib["j"] > 0.5:
                jump_impulses.append(b["v"][2] - a["v"][2])

            # airborne transitions
            if not on_ground(a) and not on_ground(b):
                # 2) hold accel: early in jump, j held, measure vz slope
                if a["p"][2] < 200 and ib["j"] > 0.5 and b["v"][2] > 0:
                    hold_accels.append((b["v"][2] - a["v"][2]) / DT - G)

                # 3/4) second jump press in air = double jump or dodge
                if ia["j"] < 0.5 and ib["j"] > 0.5:
                    dv = [(b["v"][k] - a["v"][k]) for k in range(3)]
                    dv[2] -= G * DT  # remove gravity
                    f, r = car_axes(a["rot"])
                    dforward = dot(dv, f)
                    dside = dot(dv, r)
                    dvh = math.hypot(dv[0], dv[1])
                    has_dir = abs(ia["t"]) > 0.2 or abs(ia["s"]) > 0.2
                    if has_dir and dvh > 100:
                        dodge_forward.append(dforward)
                        dodge_side.append(dside)
                        dodge_vz.append(dv[2])
                        spin_b = math.hypot(*b["av"]) if b.get("av") else 0
                        spin_a = math.hypot(*a["av"]) if a.get("av") else 0
                        flip_rates.append(max(spin_b - spin_a, 0))
                    elif dvh < 100:
                        double_jumps.append(dv[2])

    def stats(name, v, unit=""):
        if not v:
            print(f"{name}: no events")
            return
        print(f"{name}: n={len(v)} | median {percentile(v, 0.5):.1f} | "
              f"p25 {percentile(v, 0.25):.1f} | p75 {percentile(v, 0.75):.1f} ({unit})")

    print()
    stats("takeoff vz impulse", jump_impulses, "uu/s")
    stats("jump-hold accel (upward)", hold_accels, "uu/s^2")
    stats("double-jump vz impulse", double_jumps, "uu/s")
    stats("dodge impulse: forward comp", dodge_forward, "uu/s")
    stats("dodge impulse: side comp", dodge_side, "uu/s")
    stats("dodge vz change", dodge_vz, "uu/s")
    stats("flip spin gained", flip_rates, "rad/s")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        analyze(sys.argv[1])
    else:
        files = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "captures", "*.ndjson")),
                       key=os.path.getmtime)
        if not files:
            print("No captures found.")
            sys.exit(1)
        analyze(files[-1])
