"""
Impulse-law residual comparison: OLD law (center velocity + old speed table)
vs NEW law (surface velocity + surface-fitted table).
Usage: python tools/compare_touch_laws.py [capture.ndjson]
"""
import glob
import json
import math
import os
import sys
from collections import defaultdict

import numpy as np

DT = 1 / 120
G = -650.0
BALL_R = 91.25
HB = np.array([118.0073738 / 2, 84.19999695 / 2, 36.15999603 / 2])
HB_OFFSET = np.array([13.28, 0.0, 0.0])

OLD_TABLE = [[0, 2.6, 1.9], [500, 2.6, 1.9], [1000, 1.42, 1.15], [2000, 1.41, 1.21], [3000, 1.08, 0.5], [6000, 1.08, 0.5]]
NEW_TABLE = [[0, 1.51, 1.48], [500, 1.63, 1.34], [1000, 1.52, 1.34], [1500, 1.39, 1.13], [2000, 1.35, 1.1], [2500, 1.26, 0.89], [3000, 1.04, 0.46], [6000, 1.04, 0.46]]


def car_axes_np(rot):
    yaw, pitch, roll = rot
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cr, sr = math.cos(roll), math.sin(roll)
    f = np.array([cp * cy, cp * sy, -sp])
    r = np.array([sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, cp * sr])
    u = np.array([cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp])
    return f, r, u


def table_lookup(table, speed):
    for i in range(1, len(table)):
        if speed <= table[i][0]:
            v0, kh0, kz0 = table[i - 1]
            v1, kh1, kz1 = table[i]
            t = (speed - v0) / ((v1 - v0) or 1)
            return kh0 + t * (kh1 - kh0), kz0 + t * (kz1 - kz0)
    return table[-1][1], table[-1][2]


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else None
    if not path:
        files = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "captures", "*.ndjson")),
                       key=os.path.getmtime)
        path = files[-1]
    ticks = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    print(f"capture: {os.path.basename(path)} ({len(ticks)} ticks)")

    old_res, new_res = [], []
    for i in range(1, len(ticks) - 1):
        t0, t1 = ticks[i - 1], ticks[i]
        if t0.get("phase") != "Active" or not t0.get("ball") or not t1.get("ball"):
            continue
        b0, b1 = t0["ball"], t1["ball"]
        dv = np.array(b1["v"]) - np.array(b0["v"])
        dv[2] -= G * DT
        if np.linalg.norm(dv) < 250:
            continue
        best = None
        for car in t0.get("cars", []):
            d2 = np.linalg.norm(np.array(car["p"]) - np.array(b0["p"]))
            if d2 < 150 and (best is None or d2 < best[0]):
                best = (d2, car)
        if not best:
            continue
        _, car = best
        if any(o is not car and np.linalg.norm(np.array(o["p"]) - np.array(b0["p"])) < 250
               for o in t0.get("cars", [])):
            continue

        f, r, u = car_axes_np(car["rot"])
        centre = np.array(car["p"]) + HB_OFFSET * f
        rel = np.array(b0["p"]) - centre
        local = np.array([rel @ f, rel @ r, rel @ u])
        clamped = np.clip(local, -HB, HB)
        contact = centre + clamped[0] * f + clamped[1] * r + clamped[2] * u
        rc = contact - np.array(car["p"])
        rb = contact - np.array(b0["p"])
        wc = np.array(car.get("av", [0, 0, 0]))
        wb = np.array(b0.get("av", [0, 0, 0]))
        v_surf = (np.array(b0["v"]) + np.cross(wb, rb)) - (np.array(car["v"]) + np.cross(wc, rc))

        n2v = np.array(b0["p"]) - np.array(car["p"])
        n = n2v / np.linalg.norm(n2v)

        # OLD law: center velocity, old table
        vrelN_c = float(np.array(vrel := (np.array(b0["v"]) - np.array(car["v"]))) @ n)
        if vrelN_c < -50:
            kh, kz = table_lookup(OLD_TABLE, float(np.linalg.norm(vrel)))
            pred_old = n * (-vrelN_c) * kh * np.array([1, 1, kz / kh])
            old_res.append(float(np.linalg.norm(dv - pred_old)))

        # NEW law: surface velocity, new table
        vrelN_s = float(v_surf @ n)
        if vrelN_s < -50:
            kh, kz = table_lookup(NEW_TABLE, float(np.linalg.norm(v_surf)))
            pred_new = n * (-vrelN_s) * kh * np.array([1, 1, kz / kh])
            new_res.append(float(np.linalg.norm(dv - pred_new)))

    old_res, new_res = np.array(old_res), np.array(new_res)
    print(f"OLD law (centre velocity + centre table):  n={len(old_res)} | residual mean {old_res.mean():.0f} | median {np.median(old_res):.0f} uu/s")
    print(f"NEW law (surface velocity + surface table): n={len(new_res)} | residual mean {new_res.mean():.0f} | median {np.median(new_res):.0f} uu/s")


if __name__ == "__main__":
    main()
