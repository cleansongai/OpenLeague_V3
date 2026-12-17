"""
Touch residual structure analysis: WHY does the touch model miss?
Per recorded touch impulse: compute the model's prediction (c2c + speed table)
and the residual, then bin residuals by:
  - car flipping (has_flip) at touch
  - car supersonic
  - contact duration (ticks with OBB dist <= R)
  - ball spin change |d|av|| across the touch
Usage: python tools/analyze_touch_structure.py [capture.ndjson]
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
C2C_CONTACT = 108.0

TOUCH_TABLE = [[0, 2.6, 1.9], [500, 2.6, 1.9], [1000, 1.42, 1.15],
               [2000, 1.41, 1.21], [3000, 1.08, 0.5], [6000, 1.08, 0.5]]


def car_axes_np(rot):
    yaw, pitch, roll = rot
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cr, sr = math.cos(roll), math.sin(roll)
    f = np.array([cp * cy, cp * sy, -sp])
    r = np.array([sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, cp * sr])
    u = np.array([cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp])
    return f, r, u


def obb_contact_np(car_pos, car_rot, ball_pos):
    f, r, u = car_axes_np(car_rot)
    centre = np.array(car_pos) + HB_OFFSET * f
    rel = np.array(ball_pos) - centre
    local = np.array([rel @ f, rel @ r, rel @ u])
    clamped = np.clip(local, -HB, HB)
    closest = centre + clamped[0] * f + clamped[1] * r + clamped[2] * u
    d = np.array(ball_pos) - closest
    dist = np.linalg.norm(d)
    if dist < 1e-6:
        return None, dist
    return d / dist, dist


def response(speed):
    for i in range(1, len(TOUCH_TABLE)):
        if speed <= TOUCH_TABLE[i][0]:
            v0, kh0, kz0 = TOUCH_TABLE[i - 1]
            v1, kh1, kz1 = TOUCH_TABLE[i]
            t = (speed - v0) / ((v1 - v0) or 1)
            return kh0 + t * (kh1 - kh0), kz0 + t * (kz1 - kz0)
    return TOUCH_TABLE[-1][1], TOUCH_TABLE[-1][2]


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else None
    if not path:
        files = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "captures", "*.ndjson")),
                       key=os.path.getmtime)
        path = files[-1]
    ticks = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    print(f"capture: {os.path.basename(path)} ({len(ticks)} ticks)")

    rows = []
    for i in range(1, len(ticks) - 40):
        t0, t1 = ticks[i - 1], ticks[i]
        if t0.get("phase") != "Active" or not t0.get("ball") or not t1.get("ball"):
            continue
        b0, b1 = t0["ball"], t1["ball"]
        dv = np.array(b1["v"]) - np.array(b0["v"])
        dv[2] -= G * DT
        if np.linalg.norm(dv) < 250:
            continue
        # nearest car at pre-impulse tick (c2c within 108+40)
        best = None
        for car in t0.get("cars", []):
            d2 = np.linalg.norm(np.array(car["p"]) - np.array(b0["p"]))
            if d2 < C2C_CONTACT + 40 and (best is None or d2 < best[0]):
                best = (d2, car)
        if not best:
            continue
        _, car = best
        # clean: no other car near ball
        if any(o is not car and np.linalg.norm(np.array(o["p"]) - np.array(b0["p"])) < 250
               for o in t0.get("cars", [])):
            continue

        # model prediction (c2c normal at pre-impulse tick)
        n = np.array(b0["p"]) - np.array(car["p"])
        n = n / np.linalg.norm(n)
        vrel = np.array(b0["v"]) - np.array(car["v"])
        vrelN = float(vrel @ n)
        if vrelN >= -50:
            continue
        speed = float(np.linalg.norm(vrel))
        kh, kz = response(speed)
        pred = np.array([n[0] * (-vrelN) * kh, n[1] * (-vrelN) * kh, n[2] * (-vrelN) * kz])
        residual = np.linalg.norm(dv - pred)

        # context factors
        ball_spin0 = np.array(b0.get("av", [0, 0, 0]))
        ball_spin1 = np.array(b1.get("av", [0, 0, 0]))
        dspin = float(np.linalg.norm(ball_spin1 - ball_spin0))

        # contact duration: ticks forward with OBB dist <= R
        dur = 0
        for k in range(i, min(i + 30, len(ticks))):
            nn, dd = obb_contact_np(ticks[k]["cars"][ticks[i]["cars"].index(car)]["p"] if False else car["p"],
                                    car["rot"], ticks[k]["ball"]["p"])
            if dd <= BALL_R + 5:
                dur += 1
            else:
                break

        rows.append({
            "residual": float(residual), "speed": speed, "vrelN": vrelN,
            "flipping": bool(car.get("has_flip")), "supersonic": bool(car.get("supersonic")),
            "grounded": car["p"][2] < 50, "dspin": dspin, "dur": dur,
            "dv": dv, "pred": pred,
        })

    print(f"analysed impulses: {len(rows)}")
    res = np.array([r["residual"] for r in rows])
    print(f"model residual: mean {res.mean():.0f} | median {np.median(res):.0f} uu/s")

    def binstat(name, key):
        groups = defaultdict(list)
        for r in rows:
            groups[key(r)].append(r["residual"])
        print(f"\nresidual by {name}:")
        for k in sorted(groups):
            v = np.array(groups[k])
            print(f"  {k}: n={len(v):4d} | mean {v.mean():6.0f} | median {np.median(v):6.0f} uu/s")

    binstat("car flipping (has_flip)", lambda r: r["flipping"])
    binstat("car supersonic", lambda r: r["supersonic"])
    binstat("car grounded", lambda r: r["grounded"])
    binstat("contact duration (ticks)", lambda r: min(r["dur"], 5))
    binstat("ball spin change", lambda r: "0-2" if r["dspin"] < 2 else "2-6" if r["dspin"] < 6 else "6+")
    binstat("approach speed bin", lambda r: int(r["speed"] // 500) * 500)


if __name__ == "__main__":
    main()
