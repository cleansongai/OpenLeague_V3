"""
Decompress a captured capture file so the analysis tools can read it.
(Tools work on .ndjson; the recorder auto-compresses finished files to .gz.)

Usage:
  python tools/decompress_capture.py            # lists compressed captures
  python tools/decompress_capture.py cap_NAME   # decompresses that capture
"""
import glob
import gzip
import os
import shutil
import sys

CAPTURE_DIR = os.path.join(os.path.dirname(__file__), "..", "captures")


def main():
    gz_files = sorted(glob.glob(os.path.join(CAPTURE_DIR, "*.ndjson.gz")))
    if not gz_files:
        print("No compressed captures found.")
        return
    print("compressed captures:")
    for p in gz_files:
        print(f"  {os.path.basename(p)} ({os.path.getsize(p) / 1e6:.1f} MB)")

    if len(sys.argv) < 2:
        print("\nrun: python tools/decompress_capture.py <capture-name-without-.ndjson.gz>")
        return

    name = sys.argv[1]
    src = os.path.join(CAPTURE_DIR, name if name.endswith(".gz") else name + ".ndjson.gz")
    if not os.path.exists(src):
        print(f"not found: {src}")
        return
    dst = src[:-3]
    with gzip.open(src, "rb") as f_in, open(dst, "wb") as f_out:
        shutil.copyfileobj(f_in, f_out, 1 << 20)
    print(f"decompressed -> {os.path.basename(dst)} ({os.path.getsize(dst) / 1e6:.1f} MB)")
    print("(tools can now read it; delete the .ndjson again afterwards if you want the space)")


if __name__ == "__main__":
    main()
