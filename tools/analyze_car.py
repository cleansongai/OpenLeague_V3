"""
Car behavior analyzer: measures real driving physics from a capture
(no inputs needed for most measurements).

Measures, for cars on the ground (z < 50, vz ~ 0):
  1. Boost detection via boost-meter drop (33.33/s while boosting)
  2. Throttle/boost acceleration (dv/dt) vs speed
  3. Full-lock turning curvature k(v) = yaw_rate / speed, binned by speed
  4. Speed ceilings (throttle cap, supersonic cap)

Run: python tools/analyze_car.py [capture.ndjson]
"""
import glob
import json
import math
import os
import sys
from collections import defaultdict

CAPTURE_DIR = os.path.join(os.path.dirname(__file__), "..", "captures")
DT = 1 / 120


def wrap_angle(a):
    while a > math.pi:
        a -= 2 * math.pi
    while a < -math.pi:
        a += 2 * math.pi
    return a


def on_ground(car):
    return car["p"][2] < 50 and abs(car["v"][2]) < 60


def percentile(values, p):
    v = sorted(values)
    return v[min(len(v) - 1, int(p * len(v)))]


def analyze(path):
    ticks = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    print(f"capture: {os.path.basename(path)} ({len(ticks)} ticks)")

    # group ticks per car
    per_car = defaultdict(list)  # player_id -> list of (tick_index, car)
    for i, t in enumerate(ticks):
        if t.get("phase") != "Active":
            continue
        for car in t.get("cars", []):
            per_car[car["player_id"]].append((i, car))

    boost_accel_samples = []     # (speed, dv/dt) while boosting on ground
    coast_decel_samples = []     # (speed, dv/dt) not boosting, no throttle info
    curvature_bins = defaultdict(list)  # speed bin -> yaw rates
    max_speeds = []
    supersonic_speeds = []
    boost_use_rate = []

    for car_id, entries in per_car.items():
        for (i, car), (i2, prev) in zip(entries[1:], entries[:-1]):
            if not (on_ground(car) and on_ground(prev)):
                continue
            # teleport / respawn filter
            jump = math.hypot(car["p"][0] - prev["p"][0], car["p"][1] - prev["p"][1])
            if jump > 100:
                continue

            speed = math.hypot(car["v"][0], car["v"][1])
            dv = (speed - math.hypot(prev["v"][0], prev["v"][1])) / DT
            max_speeds.append(speed)
            if car.get("supersonic"):
                supersonic_speeds.append(speed)

            # boost active = boost meter dropping at consumption rate
            boosting = (car["boost"] < prev["boost"] - 0.2) and car["boost"] > 0
            if boosting:
                boost_accel_samples.append((speed, dv))
                boost_use_rate.append(prev["boost"] - car["boost"])

            # turning: yaw rate & curvature
            dyaw = wrap_angle(car["rot"][0] - prev["rot"][0]) / DT
            if abs(dyaw) > 0.3 and speed > 150:  # actively turning
                curvature_bins[int(speed // 250) * 250].append(abs(dyaw) / speed)

    print("\n--- speed ceilings ---")
    print(f"max speed overall: p50 {percentile(max_speeds, 0.5):.0f} | p99 {percentile(max_speeds, 0.99):.0f} | max {max(max_speeds):.0f}")
    if supersonic_speeds:
        print(f"speed when flagged supersonic: min {min(supersonic_speeds):.0f} | p05 {percentile(supersonic_speeds, 0.05):.0f}")

    print("\n--- boost ---")
    if boost_use_rate:
        per_tick = sorted(boost_use_rate)
        print(f"boost usage per tick: median {percentile(boost_use_rate, 0.5):.4f} "
              f"(expected 0.2778 = 33.33/s)")
    if boost_accel_samples:
        by_speed = defaultdict(list)
        for speed, dv in boost_accel_samples:
            if speed < 2250:
                by_speed[int(speed // 250) * 250].append(dv)
        print("boost acceleration (dv/dt) by speed:")
        for b in sorted(by_speed):
            v = by_speed[b]
            print(f"  speed {b:4d}-{b + 250:4d}: median {percentile(v, 0.5):7.0f} uu/s² (n={len(v)})")

    print("\n--- turning curvature k = |yaw_rate| / speed ---")
    print("speed_bin   k(p50)     k(p95)    radius(p95)   n")
    for b in sorted(curvature_bins):
        v = curvature_bins[b]
        k50 = percentile(v, 0.5)
        k95 = percentile(v, 0.95)
        print(f"  {b:4d}-{b + 250:4d}   {k50:.6f}   {k95:.6f}   {1 / k95 if k95 > 0 else 0:8.0f}      {len(v)}")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        analyze(sys.argv[1])
    else:
        files = sorted(glob.glob(os.path.join(CAPTURE_DIR, "*.ndjson")), key=os.path.getmtime)
        if not files:
            print("No captures found.")
            sys.exit(1)
        analyze(files[-1])
