"""Synthetic test of the recorder's auto-compress-on-close behaviour."""
import os
import sys
import time

sys.path.insert(0, r"C:\Users\Olse498\Downloads\New_OpenLeague\bridge")
# import the bridge module without running main
import importlib.util

spec = importlib.util.spec_from_file_location(
    "rlbot_bridge", r"C:\Users\Olse498\Downloads\New_OpenLeague\bridge\rlbot_bridge.py"
)
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)

CAPTURE_DIR = r"C:\Users\Olse498\Downloads\New_OpenLeague\captures"

# feed synthetic states: 300 active ticks, then wait past the 2s grace, then inactive
for i in range(300):
    state = {
        "type": "state", "frame": i, "time": i / 120, "time_left": 300,
        "overtime": False, "unlimited_time": False, "phase": "Active",
        "gravity_z": -650, "ball": {"p": [0, 0, 93], "v": [0, 0, 0], "av": [0, 0, 0], "r": 91.25},
        "cars": [], "teams": [], "pads": [], "server_time": time.time(),
    }
    bridge.RECORDER.record(state)
time.sleep(3)  # recorder closes captures 2 s after gameplay stops
for i in range(5):
    state = dict(state, phase="Inactive")
    bridge.RECORDER.record(state)

# recorder writes to its own thread; wait for compression to finish
deadline = time.time() + 10
while time.time() < deadline:
    gz = [f for f in os.listdir(CAPTURE_DIR) if f.startswith("cap_") and f.endswith(".ndjson.gz")
          and os.path.getmtime(os.path.join(CAPTURE_DIR, f)) > time.time() - 30]
    nd = [f for f in os.listdir(CAPTURE_DIR) if f.startswith("cap_") and f.endswith(".ndjson")
          and os.path.getmtime(os.path.join(CAPTURE_DIR, f)) > time.time() - 30]
    if gz and not nd:
        for f in gz:
            p = os.path.join(CAPTURE_DIR, f)
            print(f"compressed: {f} ({os.path.getsize(p) / 1e6:.2f} MB)")
        print("AUTO-COMPRESS TEST: OK")
        break
    time.sleep(0.2)
else:
    print("AUTO-COMPRESS TEST: TIMEOUT — check manually")
