"""Single-pass English OCR for RGB screen regions. No desktop or input access."""
import ctypes as C
import os

os.environ.setdefault("OMP_THREAD_LIMIT", "1")

import cv2
import numpy as np


def match_label(words, label):
    """Return one unambiguous whole-word phrase box, preserving case and punctuation."""
    if not isinstance(label, str) or not label.strip() or len(label.splitlines()) != 1:
        return None
    pattern = label.split()
    found = None
    for i in range(len(words) - len(pattern) + 1):
        if words[i]["text"] != pattern[0]:
            continue
        group = words[i:i+len(pattern)]
        if any(w["line"] != group[0]["line"] or w["text"] != token
               for w, token in zip(group, pattern)):
            continue
        if found is not None:
            return None
        boxes = [w["box"] for w in group]
        left, top = min(b[0] for b in boxes), min(b[1] for b in boxes)
        right = max(b[0]+b[2] for b in boxes)
        bottom = max(b[1]+b[3] for b in boxes)
        found = [left, top, right-left, bottom-top]
    return found


def _buttons(gray, ink, rgb):
    """Separate light labels from filled controls in mixed-polarity panels."""
    # Include saturated fills even when close to a dark panel's background.
    color = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    saturated = cv2.inRange(color,(0,90,72),(179,255,255))
    for mask in (saturated, ink):
        for contour in cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
            x,y,w,h = cv2.boundingRect(contour)
            if h < 20 or w < 1.25*h or w*h > gray.size*.7:
                continue
            if cv2.contourArea(contour) < .85*w*h:
                continue
            block = gray[y:y+h,x:x+w]
            if np.count_nonzero(mask[y:y+h,x:x+w]) < w*h*.55:
                continue
            inset = max(3,h//8)
            interior = block[inset:-inset,inset:-inset]
            base = float(np.median(interior))
            if base > 245:
                continue
            delta = cv2.absdiff(interior,base)
            if delta.max() < 35:
                continue
            block.fill(255)
            interior[:] = 255-cv2.convertScaleAbs(delta,alpha=255/float(delta.max()))


def _parse(tsv, width, height, region):
    x, y, rw, rh = region
    words, lines = [], []
    previous = None
    for row in tsv.splitlines():
        fields = row.split("\t", 11)
        if len(fields) != 12 or fields[0] != "5" or not fields[-1].strip():
            continue
        key = fields[1:5]
        u, v, w, h = map(int, fields[6:10])
        if w <= 0 or h <= 0:
            continue
        # Round outwards so small text retains a nonzero logical extent.
        left, top = max(0, u*rw//width), max(0, v*rh//height)
        right = min(rw, ((u+w)*rw+width-1)//width)
        bottom = min(rh, ((v+h)*rh+height-1)//height)
        if left >= right or top >= bottom:
            continue
        box = [x+left, y+top, right-left, bottom-top]
        if key != previous:
            lines.append([])
        elif words:
            px, _, pw, ph = words[-1]["box"]
            if box[0]-(px+pw) > 1.75*max(ph, box[3]):
                # Separate neighboring controls, even on the same baseline.
                lines.append([])
        previous = key
        token = fields[-1].strip()
        words.append(dict(text=token, box=box, line=len(lines)-1))
        lines[-1].append(token)
    return "\n".join(" ".join(line) for line in lines), words


class LabelReader:
    """Reuse one reader on a single thread. read returns (text, words)."""
    def __init__(self):
        lib = C.CDLL("libtesseract.so.5")
        V, I, S = C.c_void_p, C.c_int, C.c_char_p

        def bind(name, result, *args):
            fn = getattr(lib, name)
            fn.restype, fn.argtypes = result, args
            return fn

        self._seg = bind("TessBaseAPISetPageSegMode", None, V, I)
        self._delete = bind("TessBaseAPIDelete", None, V)
        self._set = bind("TessBaseAPISetImage", None, V, V, I, I, I, I)
        self._get = bind("TessBaseAPIGetTsvText", V, V, I)
        self._free = bind("TessDeleteText", None, V)
        self.handle = bind("TessBaseAPICreate", V)()
        if not self.handle or bind("TessBaseAPIInit3", I, V, S, S)(self.handle, None, b"eng"):
            self.close()
            raise RuntimeError("English OCR is unavailable.")

    def close(self):
        if getattr(self, "handle", None):
            self._delete(self.handle)
            self.handle = None

    def __del__(self):
        self.close()

    def __call__(self, rgb):
        return self.read(rgb)[0]

    def read(self, rgb, region=None):
        if not self.handle:
            raise RuntimeError("LabelReader is closed.")
        if rgb.dtype != np.uint8 or rgb.ndim != 3 or rgb.shape[2] != 3 or not rgb.size:
            raise ValueError("Expected a nonempty RGB uint8 image.")
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
        h, w = gray.shape
        if region is None:
            region = (0, 0, w, h)
        else:
            region = tuple(map(int, region))
            if len(region) != 4 or min(region[2:]) <= 0:
                raise ValueError("Expected logical x, y, width, height.")
        if gray.std() < 2:
            return "", []
        if gray.mean() < 128:
            gray = cv2.bitwise_not(gray)
        _, ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
        if h >= 100 or cv2.countNonZero(ink) > .25*w*h:
            _buttons(gray, ink, rgb)
            _, ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
        active = np.count_nonzero(ink, axis=1) >= max(2, w//250)
        edges = np.flatnonzero(np.diff(np.r_[False, active, False].astype(np.int8)))
        bands = [b-a for a,b in zip(edges[::2], edges[1::2]) if b-a >= 5]
        # Small UI fonts benefit from upsampling; preserve the fast line path.
        if bands and np.median(bands) < 17 and max(h,w) <= 1100:
            gray = cv2.resize(gray, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
            h,w = gray.shape
        layout = 7 if len(bands) <= 1 else (11 if h >= 240 else 6)
        self._seg(self.handle, layout)
        self._set(self.handle, gray.ctypes.data, w, h, 1, w)
        ptr = self._get(self.handle, 0)
        if not ptr:
            return "", []
        try:
            return _parse(C.string_at(ptr).decode("utf8", "replace"), w, h, region)
        finally:
            self._free(ptr)
