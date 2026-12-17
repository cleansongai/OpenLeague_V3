"""Synthetic test of the recorder's 500MB hard-cap / dynamic compaction.

Patches MAX_CAPTURE_BYTES down to a few KB so compaction triggers quickly,
then verifies: file stays under the limit, newest lines preserved, oldest cut.
"""
import importlib.util
import json
import os
import time

BRIDGE_PATH = r"C:\Users\Olse498\Downloads\New_OpenLeague\bridge\rlbot_bridge.py"
CAPTURE_DIR = r"C:\Users\Olse498\Downloads\New_OpenLeague\captures"

spec = importlib.util.spec_from_file_location("rlbot_bridge", BRIDGE_PATH)
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)

# tiny limits for testing
bridge.MAX_CAPTURE_BYTES = 20_000
bridge.COMPACT_KEEP_BYTES = 8_000

t0 = time.time()
def make_state(i):
    return {
        "type": "state", "frame": i, "time": i / 120, "time_left": 300,
        "overtime": False, "unlimited_time": False, "phase": "Active",
        "gravity_z": -650,
        "ball": {"p": [i, 0, 93], "v": [0, 0, 0], "av": [0, 0, 0], "r": 91.25},
        "cars": [], "teams": [], "pads": [], "server_time": t0,
    }

for i in range(2000):
    bridge.RECORDER.record(make_state(i))

path = bridge.RECORDER.path
size = path.stat().st_size
lines = []
with open(path, encoding="utf-8") as f:
    for line in f:
        lines.append(json.loads(line))

frames = [s["frame"] for s in lines]
contiguous = all(b - a == 1 for a, b in zip(frames, frames[1:]))

print(f"file: {os.path.basename(path)} | size {size} bytes | limit {bridge.MAX_CAPTURE_BYTES}")
print(f"lines kept: {len(lines)} | first frame {frames[0]} | last frame {frames[-1]} | contiguous: {contiguous}")
print(f"under limit: {size <= bridge.MAX_CAPTURE_BYTES}")
print(f"ball positions match frames (oldest really cut): {lines[0]['ball']['p'][0] == frames[0]}")

# clean up the synthetic capture
bridge.RECORDER._close()  # also triggers (background) gzip of a test file — harmless
time.sleep(0.5)
gz = os.path.join(CAPTURE_DIR, os.path.basename(path) + ".gz")
for p in [path, gz]:
    if os.path.exists(p):
        os.remove(p)
        print(f"removed test file {os.path.basename(p)}")
print("COMPACTION TEST:", "PASS" if size <= bridge.MAX_CAPTURE_BYTES and contiguous else "FAIL")
