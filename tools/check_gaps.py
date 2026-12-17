import json

path = r"C:\Users\Olse498\Downloads\New_OpenLeague\captures\cap_20261214_141621.ndjson"
ticks = [json.loads(l) for l in open(path, encoding="utf-8")]
frames = [t["frame"] for t in ticks]
gaps = [(i, frames[i], frames[i + 1]) for i in range(len(frames) - 1) if frames[i + 1] - frames[i] != 1]
print("total ticks:", len(ticks))
print("frame discontinuities:", len(gaps))
for i, a, b in gaps[:20]:
    print(f"  idx {i}: frame {a} -> {b} (skip {b - a - 1})")

for idx in [569, 1169, 9663, 13018, 13090, 20680, 26249, 27549]:
    lo = max(0, idx - 2)
    hi = min(len(frames), idx + 63)
    sub = frames[lo:hi]
    skips = [sub[j + 1] - sub[j] for j in range(len(sub) - 1) if sub[j + 1] - sub[j] != 1]
    label = "none" if not skips else str(skips)
    print(f"event idx {idx}: frame skips in window: {label}")
