"""
Fit the real car-ball impulse law from capture data via least squares.

Hypotheses for the contact normal direction:
  n1: closest point on the car OBB -> ball centre (geometry normal)
  n2: car centre -> ball centre (center-to-center)
Model candidates (linear in features, so we can LSQ-fit):
  features = [ (vrel.n1)*n1 , (vrel.n2)*n2 ]  (6 components)
A least-squares fit reveals which hypothesis explains the recorded dv_ball.
"""
import glob
import json
import math
import os
import sys

import numpy as np

DT = 1 / 120
G = -650.0
BALL_R = 91.25
HB = (118.0073738 / 2, 84.19999695 / 2, 36.15999603 / 2)
HB_OFFSET = (13.28, 0.0, 0.0)

CAPTURE_DIR = os.path.join(os.path.dirname(__file__), "..", "captures")


def car_axes(rot):
    yaw, pitch, roll = rot
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cr, sr = math.cos(roll), math.sin(roll)
    f = [cp * cy, cp * sy, -sp]
    r = [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, cp * sr]
    u = [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp]
    return np.array(f), np.array(r), np.array(u)


def contact_info(car_pos, car_rot, ball_pos):
    f, r, u = car_axes(car_rot)
    centre = np.array(car_pos) + np.array(HB_OFFSET) * f
    rel = np.array(ball_pos) - centre
    local = np.array([rel @ f, rel @ r, rel @ u])
    clamped = np.clip(local, -np.array(HB), np.array(HB))
    closest = centre + clamped[0] * f + clamped[1] * r + clamped[2] * u
    d = np.array(ball_pos) - closest
    dist = np.linalg.norm(d)
    n1 = d / dist if dist > 1e-6 else None
    n2v = np.array(ball_pos) - np.array(car_pos)
    n2 = n2v / np.linalg.norm(n2v)
    return n1, dist, n2


def load(path):
    return [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]


def build_dataset(ticks):
    """Find recorded impulses: big ball velocity jumps while near a car."""
    rows = []
    for i in range(2, len(ticks) - 35):
        t = ticks[i]
        if t.get("phase") != "Active" or not t.get("ball"):
            continue
        ball = t["ball"]
        ball_prev = ticks[i - 1].get("ball")
        if not ball_prev:
            continue
        dv = np.array(ball["v"]) - np.array(ball_prev["v"])
        dv[2] -= G * DT
        speed_jump = np.linalg.norm(dv)
        if speed_jump < 300:
            continue
        # which car is near the ball at the jump?
        best = None
        for ci, car in enumerate(t.get("cars", [])):
            n1, dist, n2 = contact_info(car["p"], car["rot"], ball["p"])
            if dist < BALL_R + 40:
                if best is None or dist < best[1]:
                    best = (ci, dist, n1, n2, car)
        if not best:
            continue
        ci, dist, n1, n2, car = best
        # only the nearest car, no other car within 250 of the ball
        clean = True
        for cj, other in enumerate(t.get("cars", [])):
            if cj == ci:
                continue
            if np.linalg.norm(np.array(other["p"]) - np.array(ball["p"])) < 250:
                clean = False
        if not clean or n1 is None:
            continue
        vrel = np.array(ball["v"]) - np.array(car["v"])
        # extra data for spin-aware features
        n1v, dist, n2v = contact_info(car["p"], car["rot"], ball["p"])
        closest = np.array(ball["p"]) - n1v * max(0.0, dist)
        rc = closest - np.array(ball["p"])  # contact offset from ball centre
        extra = {"wball": ball.get("av", [0, 0, 0]), "rc": rc}
        rows.append((dv, vrel, n1, n2, dist, extra))
    return rows


def fit(rows):
    # features:
    #  0-2:  (vrel.n2)*n2      linear response (center-to-center)
    #  3-5:  (vrel.n1)*n1      geometry-normal response
    #  6-8:  (vsurf.n2)*n2     surface-velocity response (spin-aware)
    #  9-11: tangential(vsurf) tangential surface response
    X = np.zeros((len(rows), 12))
    y = np.zeros((len(rows), 3))
    for idx, (dv, vrel, n1, n2, dist, extra) in enumerate(rows):
        vrel = np.asarray(vrel)
        wball = np.asarray(extra.get("wball", [0, 0, 0]))
        rc = np.asarray(extra.get("rc", [0, 0, 0]))
        vsurf = vrel + np.cross(wball, rc)
        vr2 = float(vrel @ n2)
        vs2 = float(vsurf @ n2)
        vtan = vsurf - vs2 * n2
        X[idx, 0:3] = vr2 * n2
        X[idx, 3:6] = (float(vrel @ n1)) * np.asarray(n1)
        X[idx, 6:9] = vs2 * n2
        X[idx, 9:12] = vtan
        y[idx] = dv
    coef, _, _, _ = np.linalg.lstsq(X, y, rcond=None)
    pred = X @ coef
    err = np.linalg.norm(pred - y, axis=1)
    return coef, err


def report(coef, err, labels):
    print("\nrich model coefficients (3-vector per feature):")
    for i, lab in enumerate(labels):
        print(f"  {lab:38s} {np.round(coef[i], 3)}")
    print(f"  residual: mean {err.mean():.0f} uu/s | median {np.median(err):.0f} uu/s")


def main():
    if len(sys.argv) > 1:
        path = sys.argv[1]
    else:
        files = sorted(glob.glob(os.path.join(CAPTURE_DIR, "*.ndjson")), key=os.path.getmtime)
        path = files[-1]
    ticks = load(path)
    print(f"capture: {os.path.basename(path)}")
    rows = build_dataset(ticks)
    print(f"impulse samples: {len(rows)}")
    if not rows:
        return
    coef, err = fit(rows)
    report(coef, err, [
        "(vrel.n2)*n2   (linear c2c response)",
        "(vrel.n1)*n1   (geometry-normal response)",
        "(vsurf.n2)*n2  (spin-aware surface response)",
        "tangential(vsurf) (tangential surface response)",
    ])

    # single-coefficient check: pure n2 model
    X2 = np.zeros((len(rows), 3))
    for idx, (dv, vrel, n1, n2, dist, extra) in enumerate(rows):
        X2[idx] = (np.asarray(vrel) @ n2) * n2
    coef2, _, _, _ = np.linalg.lstsq(X2, np.array([r[0] for r in rows]), rcond=None)
    err2 = np.linalg.norm(X2 @ coef2 - np.array([r[0] for r in rows]), axis=1)
    print(f"\npure center-to-center model: residual mean {err2.mean():.0f} uu/s")

    X1 = np.zeros((len(rows), 3))
    for idx, (dv, vrel, n1, n2, dist, extra) in enumerate(rows):
        X1[idx] = (np.asarray(vrel) @ n1) * n1
    coef1, _, _, _ = np.linalg.lstsq(X1, np.array([r[0] for r in rows]), rcond=None)
    err1 = np.linalg.norm(X1 @ coef1 - np.array([r[0] for r in rows]), axis=1)
    print(f"pure geometry-normal model: residual mean {err1.mean():.0f} uu/s")


if __name__ == "__main__":
    main()
