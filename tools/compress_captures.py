import gzip
import glob
import json
import os
import sys

CAPTURE_DIR = r"C:\Users\Olse498\Downloads\New_OpenLeague\captures"

total_before = 0
total_after = 0

for path in sorted(glob.glob(os.path.join(CAPTURE_DIR, "*.ndjson"))):
    out_path = path + ".gz"
    with open(path, "rb") as f_in:
        original_lines = sum(1 for _ in f_in)
    with open(path, "rb") as f_in, gzip.open(out_path, "wb", compresslevel=6) as f_out:
        while True:
            chunk = f_in.read(1 << 20)
            if not chunk:
                break
            f_out.write(chunk)

    # verify: decompress and count lines
    with gzip.open(out_path, "rt", encoding="utf-8") as f:
        decompressed_lines = sum(1 for _ in f)
    with gzip.open(out_path, "rt", encoding="utf-8") as f:
        first = json.loads(f.readline())

    ok = original_lines == decompressed_lines
    size_in = os.path.getsize(path) / 1e6
    size_out = os.path.getsize(out_path) / 1e6
    total_before += size_in
    total_after += size_out
    print(f"{os.path.basename(path)}: {size_in:.1f} MB -> {size_out:.1f} MB | "
          f"lines {original_lines}=={decompressed_lines}: {'OK' if ok else 'MISMATCH!'} | "
          f"first line phase={first.get('phase')}")
    if ok:
        os.remove(path)

print(f"\ntotal: {total_before:.1f} MB -> {total_after:.1f} MB "
      f"({total_before / total_after:.1f}x smaller)")
