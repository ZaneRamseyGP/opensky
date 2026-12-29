"""One fresh, selected PNG on stdin. No screen access or input control."""
import argparse
import json
import os
import re
import struct
import sys

os.environ.update(OMP_THREAD_LIMIT="1", OPENBLAS_NUM_THREADS="1")
from dimensions import text_size


def read_input(reader, cv2, np, match_label):
    if sys.argv[1:] == ["--stdin"]:
        # The single-use worker starts without a target. Only the main process
        # can provide the request and PNG after verifying the selected window.
        header = sys.stdin.buffer.readline(1024)
        if not header.endswith(b"\n"):
            return
        request = json.loads(header)
        if not isinstance(request, list) or len(request) != 2:
            return
        region, label = request
    else:
        # Existing isolated OCR fixtures supply a PNG with arguments.
        parser = argparse.ArgumentParser()
        parser.add_argument("--region", required=True)
        parser.add_argument("--label", required=True)
        args = parser.parse_args()
        region, label = args.region, args.label
    if not isinstance(region, str) or not isinstance(label, str):
        return
    match = re.fullmatch(r"(-?\d{1,6}),(-?\d{1,6}) (\d{1,5})x(\d{1,5})", region)
    if not match or not label.strip() or len(label) > 100:
        return
    rect = tuple(map(int, match.groups()))
    _, _, w, h = rect
    if not (4 <= w <= 8192 and 4 <= h <= 8192):
        return

    limit = 32 * 1024 * 1024
    blob = sys.stdin.buffer.read(limit + 1)
    if (
        not 33 <= len(blob) <= limit
        or not blob.startswith(b"\x89PNG\r\n\x1a\n")
        or blob[12:16] != b"IHDR"
    ):
        return
    pw, ph = struct.unpack_from(">II", blob, 16)
    if (
        not pw
        or not ph
        or pw * ph > 16777216
        or not (1 <= pw / w <= 4 and 1 <= ph / h <= 4)
        or abs(pw / w - ph / h) > 0.02
    ):
        return
    raw = cv2.imdecode(
        np.frombuffer(blob, np.uint8),
        cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION,
    )
    if raw is None or raw.shape[:2] != (ph, pw):
        return
    rgb = cv2.cvtColor(
        cv2.resize(raw, text_size(w, h), interpolation=cv2.INTER_LINEAR),
        cv2.COLOR_BGR2RGB,
    )
    _, words = reader.read(rgb, rect)
    return match_label(words, label)


def verify():
    import cv2
    import numpy as np
    from labels import LabelReader, match_label

    # Initialize during the focus handoff, before waiting on the private pipe.
    cv2.setNumThreads(1)
    reader = LabelReader()
    try:
        return read_input(reader, cv2, np, match_label)
    finally:
        reader.close()


if __name__ == "__main__":
    try:
        box = verify()
    except Exception:
        box = None
    print(json.dumps(dict(box=box)), flush=True)
    if sys.argv[1:] == ["--stdin"]:
        # This private pipe has one request. verify() has closed the OCR
        # reader, and a failed write or flush raises before this point.
        # The parent still waits for EOF and a successful process exit.
        # Skip Python's shutdown of imported modules in this worker only.
        os._exit(0)
