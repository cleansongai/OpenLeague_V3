"""
Touch response refit with SURFACE-relative velocities.

For each recorded impulse: build the true surface velocities at the contact
point (ball: v + w_b x r_b; car: v + w_c x r_c; r = contact - centre), then
measure K_h / K_z binned by surface approach speed. This gives the impulse
table for the surface-aware model in physics/ballcar.js.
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


def car_axes_np(rot):
    yaw, pitch, roll = rot
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cr, sr = math.cos(roll), math.sin(roll)
    f = np.array([cp * cy, cp * sy, -sp])
    r = np.array([sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, cp * sr])
    u = np.array([cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp])
    return f, r, u


def obb_point(car_pos, car_rot, ball_pos):
    f, r, u = car_axes_np(car_rot)
    centre = np.array(car_pos) + HB_OFFSET * f
    rel = np.array(ball_pos) - centre
    local = np.array([rel @ f, rel @ r, rel @ u])
    clamped = np.clip(local, -HB, HB)
    return centre + clamped[0] * f + clamped[1] * r + clamped[2] * u


def cross(a, b):
    return np.cross(a, b)


def percentile(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(p * len(v)))]


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else None
    if not path:
        files = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "captures", "*.ndjson")),
                       key=os.path.getmtime)
        if not files:
            print("no captures")
            return
        path = files[-1]
    ticks = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    print(f"capture: {os.path.basename(path)} ({len(ticks)} ticks)")

    bins = defaultdict(lambda: {"Kh": [], "Kz": [], "surf": [], "nn_h": []})

    for i in range(1, len(ticks) - 1):
        t0, t1 = ticks[i - 1], ticks[i]
        if t0.get("phase") != "Active" or not t0.get("ball") or not t1.get("ball"):
            continue
        b0, b1 = t0["ball"], t1["ball"]
        dv = np.array(b1["v"]) - np.array(b0["v"])
        dv[2] -= G * DT
        if np.linalg.norm(dv) < 250:
            continue
        # nearest car at pre-impulse tick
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

        # surface velocities at the OBB contact point
        contact = obb_point(car["p"], car["rot"], b0["p"])
        rc = contact - np.array(car["p"])
        rb = contact - np.array(b0["p"])
        wc = np.array(car.get("av", [0, 0, 0]))
        wb = np.array(b0.get("av", [0, 0, 0]))
        v_surf = (np.array(b0["v"]) + cross(wb, rb)) - (np.array(car["v"]) + cross(wc, rc))
        speed = float(np.linalg.norm(v_surf))

        # normal: centre-to-centre (the fitted winner) and OBB geometry
        n_c2c = np.array(b0["p"]) - np.array(car["p"])
        n_c2c = n_c2c / np.linalg.norm(n_c2c)
        n_obb = np.array(b0["p"]) - contact
        n_obb = n_obb / np.linalg.norm(n_obb)

        for name, n in (("c2c", n_c2c), ("obb", n_obb)):
            vrelN = float(v_surf @ n)
            if vrelN > -50:
                continue
            dvn = float(dv @ n)
            Kh = dvn / vrelN
            Kz = float(dv[2] / (vrelN * n[2])) if abs(n[2]) > 0.15 else None
            bins[(name, int(speed // 500) * 500)][ "Kh"].append(Kh)
            if Kz is not None:
                bins[(name, int(speed // 500) * 500)]["Kz"].append(Kz)

    for key in sorted(bins, key=lambda k: (k[0], k[1])):
        mode, b = key
        d = bins[key]
        kh = percentile(d["Kh"], 0.5)
        khp = percentile(d["Kh"], 0.25)
        khp75 = percentile(d["Kh"], 0.75)
        kz = percentile(d["Kz"], 0.5) if d["Kz"] else float("nan")
        print(f"{mode:4s} {b:4d}-{b + 500:4d} | n={len(d['Kh']):3d} | "
              f"Kh {kh:6.2f} ({khp:6.2f}..{khp75:6.2f}) | Kz {kz:6.2f}")


if __name__ == "__main__":
    main()
