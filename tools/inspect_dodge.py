import glob
import json
import math
import os
import sys

DT = 1 / 120
G = -650.0


def car_axes(rot):
    yaw, pitch, roll = rot
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    f = [cp * cy, cp * sy, -sp]
    return f


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


path = sorted(glob.glob(os.path.join(os.path.dirname(__file__), "..", "captures", "*.ndjson")),
              key=os.path.getmtime)[-1]
ticks = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]

# find a strong forward dodge: airborne, j pressed, big forward dv
for i in range(1, len(ticks) - 90):
    t0, t1 = ticks[i], ticks[i + 1]
    if t0.get("phase") != "Active" or t1.get("phase") != "Active":
        continue
    if not (t0["cars"] and t1["cars"]):
        continue
    a, b = t0["cars"][0], t1["cars"][0]
    if not (a.get("input") and b.get("input")):
        continue
    if a["p"][2] < 60 or a["input"]["j"] > 0.5 or b["input"]["j"] < 0.5:
        continue
    dv = [b["v"][k] - a["v"][k] for k in range(3)]
    dv[2] -= G * DT
    dvh = math.hypot(dv[0], dv[1])
    if dvh < 350:
        continue
    f = car_axes(a["rot"])
    dforward = dot(dv, f)
    if dforward < 300:  # want a clean forward dodge
        continue

    print(f"dodge found at frame {t0['frame']} (idx {i}), dvh={dvh:.0f}, dforward={dforward:.0f}")
    print("tick | frame | z     | vz    | vx,vy           | av x,y,z            | rot(yaw,pitch,roll)      | j,b,t,s")
    for k in range(i - 3, i + 40):
        t = ticks[k]
        c = t["cars"][0]
        inp = c["input"]
        av = c.get("av") or [0, 0, 0]
        print(f"{k:4d} | {t['frame']:5d} | {c['p'][2]:5.1f} | {c['v'][2]:6.1f} | "
              f"{c['v'][0]:6.0f},{c['v'][1]:6.0f} | {av[0]:6.2f},{av[1]:6.2f},{av[2]:6.2f} | "
              f"{c['rot'][0]:6.2f},{c['rot'][1]:6.2f},{c['rot'][2]:5.2f} | "
              f"{inp['j']:.0f},{inp['b']:.0f},{inp['t']:+.1f},{inp['s']:+.1f}")
    break
