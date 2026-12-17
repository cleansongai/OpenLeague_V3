"""
Car-ball touch analyzer: measures how the real game changes the ball's
velocity when a car touches it (no inputs needed).

For each clean touch (one car near the ball, no other car nearby):
  - finds the contact interval (ball-car distance < threshold)
  - measures dvBall = v_after - v_before across the whole contact
  - computes the contact normal from the car's oriented hitbox (OBB)
  - decomposes dvBall into normal/tangential components
  - compares against the car's velocity contribution (relative normal vel)

Run: python tools/analyze_ballcar.py [capture.ndjson]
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
# Octane hitbox (uu): length x width x height, center offset forward
HB = (118.0073738, 84.19999695, 36.15999603)
HB_OFFSET = (13.28, 0.0, 0.0)  # forward offset of hitbox centre from car pos


def car_axes(rot):
    yaw, pitch, roll = rot
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cr, sr = math.cos(roll), math.sin(roll)
    f = [cp * cy, cp * sy, -sp]
    r = [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, cp * sr]
    u = [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp]
    return f, r, u


def sub(a, b):
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def contact_normal(car):
    """Direction from the closest point on the car OBB to the ball centre."""
    f, r, u = car_axes(car["rot"])
    ball = car["ball"]
    # ball centre in car-local (hitbox-centred) frame
    centre = [
        car["p"][0] + HB_OFFSET[0] * f[0],
        car["p"][1] + HB_OFFSET[1] * f[1],
        car["p"][2] + HB_OFFSET[2] * f[2],
    ]
    rel = sub(ball["p"], centre)
    local = [dot(rel, f), dot(rel, r), dot(rel, u)]
    half = (HB[0] / 2, HB[1] / 2, HB[2] / 2)
    clamped = [max(-half[i], min(half[i], local[i])) for i in range(3)]
    closest_local = [clamped[i] for i in range(3)]
    # back to world
    closest = [
        centre[0] + closest_local[0] * f[0] + closest_local[1] * r[0] + closest_local[2] * u[0],
        centre[1] + closest_local[1] * f[1] + closest_local[1] * r[1] + closest_local[2] * u[1],
        centre[2] + closest_local[2] * f[2] + closest_local[1] * r[2] + closest_local[2] * u[2],
    ]
    n = sub(ball["p"], closest)
    dist = math.hypot(*n) if n else 0
    if dist < 1e-6:
        return None, None
    n = [n[0] / dist, n[1] / dist, n[2] / dist]
    return n, dist


def percentile(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(p * len(v)))]


def analyze(path):
    ticks = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    print(f"capture: {os.path.basename(path)} ({len(ticks)} ticks)")

    # identify touches per car: intervals where ball distance to OBB < ~15uu gap
    CONTACT_GAP = 20.0
    events = []
    for ci in range(len(ticks[0].get("cars", []))):
        in_touch = False
        start = None
        last = None
        for i, t in enumerate(ticks):
            if t.get("phase") != "Active":
                continue
            car = t["cars"][ci] if ci < len(t.get("cars", [])) else None
            ball = t.get("ball")
            if not car or not ball or car.get("demolished") or not car.get("input"):
                in_touch = False
                continue
            fake = dict(car)
            fake["ball"] = ball
            n, dist = contact_normal(fake)
            touching = dist is not None and dist < BALL_R + CONTACT_GAP
            if touching and not in_touch:
                in_touch = True
                start = i - 1  # one tick before
            elif not touching and in_touch:
                in_touch = False
                last = i  # first tick after
                if last - start <= 40:
                    events.append((ci, start, last))
                start = None
    print(f"touch events found: {len(events)}")

    dvn = []      # dvBall along contact normal
    dvt = []      # tangential magnitude
    dvrel = []    # |dvBall| total
    vr_n = []     # relative normal velocity before contact
    norm_vs_extra = []

    for ci, s, e in events:
        b0 = ticks[s].get("ball")
        b1 = ticks[e].get("ball")
        c0 = ticks[s]["cars"][ci]
        if not b0 or not b1:
            continue
        # other cars must be far from the ball the whole time
        clean = True
        for k in range(s, e + 1):
            t = ticks[k]
            for cj, other in enumerate(t.get("cars", [])):
                if cj == ci or not t.get("ball"):
                    continue
                d = math.hypot(other["p"][0] - t["ball"]["p"][0],
                               other["p"][1] - t["ball"]["p"][1],
                               other["p"][2] - t["ball"]["p"][2])
                if d < 250:
                    clean = False
            # ball must not touch ground/walls mid-contact
            if t.get("ball") and t["ball"]["p"][2] < BALL_R + 2:
                clean = False
        if not clean:
            continue

        fake = dict(c0)
        fake["ball"] = b0
        n, dist = contact_normal(fake)
        if n is None:
            continue

        dv = sub(b1["v"], b0["v"])
        # remove gravity contribution over the contact span
        span = (e - s) * DT
        dv[2] -= G * span

        vn = dot(dv, n)
        vt = math.sqrt(max(0.0, dot(dv, dv) - vn * vn))
        vrel_n = dot(sub(b0["v"], c0["v"]), n)

        dvn.append(vn)
        dvt.append(vt)
        dvrel.append(math.hypot(*dv))
        vr_n.append(vrel_n)

    print(f"clean analysed touches: {len(dvn)}")
    if dvn:
        print("dvBall normal comp (uu/s):  median %.0f | p25 %.0f | p75 %.0f" % (
            percentile(dvn, 0.5), percentile(dvn, 0.25), percentile(dvn, 0.75)))
        print("dvBall tangential |.|:     median %.0f | p25 %.0f | p75 %.0f" % (
            percentile(dvt, 0.5), percentile(dvt, 0.25), percentile(dvt, 0.75)))
        print("dvBall total |.|:          median %.0f" % percentile(dvrel, 0.5))
        print("rel normal vel before:     median %.0f | p25 %.0f | p75 %.0f" % (
            percentile(vr_n, 0.5), percentile(vr_n, 0.25), percentile(vr_n, 0.75)))
        # ratio dv_n / vrel_n where vrel_n clearly negative (approaching)
        pairs = [(vn / v) for vn, v in zip(dvn, vr_n) if v < -100]
        if pairs:
            print("dv_n / vrel_n (approaching): median %.3f | p25 %.3f | p75 %.3f" % (
                percentile(pairs, 0.5), percentile(pairs, 0.25), percentile(pairs, 0.75)))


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
